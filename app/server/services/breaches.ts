import { eq, inArray, ne } from "drizzle-orm";
import type { Deps } from "../context.js";
import { addresses, breaches, domains, type Address } from "../db/schema.js";
import { newId } from "../lib/crypto.js";
import { addressUrl } from "../lib/links.js";
import { baseDomain, hostOf } from "../lib/senders.js";
import { breachCatalogue, breachUrl, searchDomains, type Breach } from "./hibp.js";
import { notify } from "./notify.js";

export const breachChecks = (deps: Pick<Deps, "config">) => deps.config.HIBP_CHECK || !!deps.config.HIBP_API_KEY;

interface Row {
  a: Address;
  domain: string;
}
/** New ones, per user and breach. */
interface Finding {
  breach: Breach;
  confirmed: boolean;
  hits: Row[];
}

/** Breaches of an address's site since the address was created. */
function siteBreaches(a: Address, byDomain: Map<string, Breach[]>): Breach[] {
  const site = a.isUnassigned ? null : hostOf(a.siteUrl);
  if (!site) return [];
  const created = new Date(a.createdAt).toISOString().slice(0, 10);
  return (byDomain.get(baseDomain(site)) ?? []).filter((b) => b.BreachDate >= created);
}

/** Stores the breaches of an address and returns the new ones. A search (`confirmed`) replaces earlier guesses. */
function saveBreaches(deps: Deps, a: Address, found: Breach[], confirmed: boolean): Breach[] {
  const known = deps.db.select().from(breaches).where(eq(breaches.addressId, a.id)).all();
  if (confirmed) {
    const real = new Set(found.map((b) => b.Name));
    const ids = (keep: boolean) => known.filter((b) => !b.confirmed && real.has(b.name) === keep).map((b) => b.id);
    deps.db
      .update(breaches)
      .set({ confirmed: true })
      .where(inArray(breaches.id, ids(true)))
      .run();
    deps.db
      .delete(breaches)
      .where(inArray(breaches.id, ids(false)))
      .run();
  }
  const names = new Set(known.map((b) => b.name));
  const fresh = found.filter((b) => !names.has(b.Name));
  for (const b of fresh)
    deps.db
      .insert(breaches)
      .values({
        id: newId("bre"),
        userId: a.userId,
        addressId: a.id,
        name: b.Name,
        title: b.Title,
        breachDate: b.BreachDate,
        dataJson: JSON.stringify(b.DataClasses.slice(0, 50)),
        confirmed,
        foundAt: deps.now(),
      })
      .onConflictDoNothing()
      .run();
  return fresh;
}

function tell(deps: Deps, { breach, confirmed, hits }: Finding) {
  const { a } = hits[0]!;
  const emails = hits.map((h) => `${h.a.localPart}@${h.domain}`);
  const more = emails.length > 3 ? `, and ${emails.length - 3} more` : "";
  void notify(deps, a.userId, {
    type: "breach.found",
    title: `Data breach: ${breach.Title}`,
    body: `${breach.BreachDate}. ${confirmed ? "Found in it" : "May be in it"}: ${emails.slice(0, 3).join(", ")}${more}`,
    url: addressUrl(deps, a.id),
    data: {
      address_id: a.id,
      address: emails[0],
      addresses: emails,
      site: a.siteName,
      breach: breach.Name,
      breach_date: breach.BreachDate,
      breach_url: breachUrl(breach.Name),
      confirmed,
    },
  }).catch(() => {});
}

/**
 * Compares the addresses with Have I Been Pwned. Without an API key only its public list of breaches is downloaded, and
 * nothing is sent: a breach of an address's site after the address was created is a possible one. With a key, the
 * domains verified there are searched, which tells exactly which addresses were found.
 */
export async function checkBreaches(deps: Deps): Promise<{ found: number; errors: string[] }> {
  const catalogue = await breachCatalogue(deps);
  const byName = new Map(catalogue.map((b) => [b.Name, b]));
  const byDomain = new Map<string, Breach[]>();
  for (const b of catalogue) {
    if (!b.Domain || b.IsSpamList) continue;
    const site = baseDomain(b.Domain);
    byDomain.set(site, [...(byDomain.get(site) ?? []), b]);
  }
  const rows = deps.db
    .select({ a: addresses, domain: domains.name })
    .from(addresses)
    .innerJoin(domains, eq(domains.id, addresses.domainId))
    .where(ne(addresses.status, "archived"))
    .all();
  const key = deps.config.HIBP_API_KEY;
  const { searched, errors } = key
    ? await searchDomains(deps, key, [...new Set(rows.map((r) => r.domain))])
    : { searched: new Map<string, Map<string, string[]>>(), errors: [] };

  const findings = new Map<string, Finding>();
  let count = 0;
  for (const row of rows) {
    const { a, domain } = row;
    const exact = searched.get(domain);
    const found = exact ? (exact.get(a.localPart.toLowerCase()) ?? []).flatMap((n) => byName.get(n) ?? []) : siteBreaches(a, byDomain);
    for (const breach of saveBreaches(deps, a, found, !!exact)) {
      const id = `${a.userId} ${breach.Name} ${!!exact}`;
      const finding = findings.get(id) ?? { breach, confirmed: !!exact, hits: [] };
      finding.hits.push(row);
      findings.set(id, finding);
      count++;
    }
  }
  for (const f of findings.values()) tell(deps, f);
  return { found: count, errors };
}
