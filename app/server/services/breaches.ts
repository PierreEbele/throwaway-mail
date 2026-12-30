import { and, eq, inArray, ne } from "drizzle-orm";
import { z } from "zod";
import type { Deps } from "../context.js";
import { addresses, breaches, domains } from "../db/schema.js";
import { newId } from "../lib/crypto.js";
import { readCapped, safeFetchNoRedirect } from "../lib/outbound.js";
import { baseDomain, hostOf } from "../lib/senders.js";
import { notify } from "./notify.js";
import { addressUrl } from "../lib/links.js";

const API = "https://haveibeenpwned.com/api/v3";
/** The lowest paid plan allows 10 requests a minute. */
const PAUSE_MS = 7000;

const Catalogue = z.array(
  z.object({
    Name: z.string().max(200),
    Title: z.string().max(300),
    Domain: z.string(),
    BreachDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    DataClasses: z.array(z.string()).default([]),
    IsFabricated: z.boolean().default(false),
    IsRetired: z.boolean().default(false),
    IsSpamList: z.boolean().default(false),
  }),
);
type Breach = z.infer<typeof Catalogue>[number];

/** The public page of a breach. */
export const breachUrl = (name: string) => `https://haveibeenpwned.com/Breach/${encodeURIComponent(name)}`;
export const breachChecks = (deps: Pick<Deps, "config">) => deps.config.HIBP_CHECK || !!deps.config.HIBP_API_KEY;

async function call(deps: Deps, path: string, key?: string): Promise<{ status: number; body: unknown }> {
  const headers: Record<string, string> = { "user-agent": "ThrowawayMail", accept: "application/json" };
  if (key) headers["hibp-api-key"] = key;
  const res = await safeFetchNoRedirect(deps, `${API}${path}`, { headers }, { timeoutMs: 30_000 });
  if (res.status !== 200) {
    await res.body?.cancel().catch(() => {});
    return { status: res.status, body: null };
  }
  return { status: 200, body: JSON.parse(await readCapped(res, 32 * 1024 * 1024)) };
}

/**
 * Compares the addresses with Have I Been Pwned. Without an API key only its public list of breaches is downloaded, and
 * nothing is sent: a breach of an address's site after the address was created is a possible one. With a key, the
 * domains verified there are searched, which tells exactly which addresses were found.
 */
export async function checkBreaches(deps: Deps, pauseMs = PAUSE_MS): Promise<{ found: number; errors: string[] }> {
  const { HIBP_API_KEY: key } = deps.config;
  const list = await call(deps, "/breaches");
  if (list.status !== 200) throw new Error(`Have I Been Pwned answered HTTP ${list.status}`);
  const all = Catalogue.parse(list.body).filter((b) => !b.IsFabricated && !b.IsRetired);
  const byName = new Map(all.map((b) => [b.Name, b]));
  const byDomain = new Map<string, Breach[]>();
  for (const b of all) {
    if (!b.Domain || b.IsSpamList) continue;
    const d = baseDomain(b.Domain);
    byDomain.set(d, [...(byDomain.get(d) ?? []), b]);
  }

  const rows = deps.db
    .select({ a: addresses, domain: domains.name })
    .from(addresses)
    .innerJoin(domains, eq(domains.id, addresses.domainId))
    .where(ne(addresses.status, "archived"))
    .all();
  const errors: string[] = [];
  /** Domain to the breaches of each of its local parts. */
  const searched = new Map<string, Map<string, string[]>>();
  const names = key ? [...new Set(rows.map((r) => r.domain))] : [];
  for (const [i, domain] of names.entries()) {
    if (i) await new Promise((r) => setTimeout(r, pauseMs));
    const r = await call(deps, `/breachedDomain/${encodeURIComponent(domain)}`, key);
    if (r.status === 200) {
      const hits = z.record(z.string(), z.array(z.string())).parse(r.body);
      searched.set(domain, new Map(Object.entries(hits).map(([alias, b]) => [alias.toLowerCase(), b])));
    } else if (r.status === 404) searched.set(domain, new Map());
    else {
      errors.push(`${domain}: ${r.status === 403 ? "not verified on Have I Been Pwned, or too large for the plan" : `HTTP ${r.status}`}`);
      // A wrong key or too many requests: the next ones would fail too.
      if (r.status === 401 || r.status === 429) break;
    }
  }

  const known = new Map(
    deps.db
      .select()
      .from(breaches)
      .all()
      .map((b) => [`${b.addressId} ${b.name}`, b]),
  );
  /** New ones, per user and breach: one notification each. */
  const fresh = new Map<string, { userId: string; breach: Breach; confirmed: boolean; hits: typeof rows }>();
  for (const row of rows) {
    const { a, domain } = row;
    const exact = searched.get(domain);
    const site = hostOf(a.siteUrl);
    const created = new Date(a.createdAt).toISOString().slice(0, 10);
    const found = exact
      ? (exact.get(a.localPart.toLowerCase()) ?? []).flatMap((n) => byName.get(n) ?? [])
      : site && !a.isUnassigned
        ? (byDomain.get(baseDomain(site)) ?? []).filter((b) => b.BreachDate >= created)
        : [];
    for (const breach of found) {
      const old = known.get(`${a.id} ${breach.Name}`);
      if (old) {
        if (exact && !old.confirmed) deps.db.update(breaches).set({ confirmed: true }).where(eq(breaches.id, old.id)).run();
        continue;
      }
      deps.db
        .insert(breaches)
        .values({
          id: newId("bre"),
          userId: a.userId,
          addressId: a.id,
          name: breach.Name,
          title: breach.Title,
          breachDate: breach.BreachDate,
          dataJson: JSON.stringify(breach.DataClasses.slice(0, 50)),
          confirmed: !!exact,
          foundAt: deps.now(),
        })
        .onConflictDoNothing()
        .run();
      const k = `${a.userId} ${breach.Name} ${!!exact}`;
      const group = fresh.get(k) ?? { userId: a.userId, breach, confirmed: !!exact, hits: [] };
      group.hits.push(row);
      fresh.set(k, group);
    }
    // The search now covers this domain: guesses it does not confirm are dropped.
    if (exact) {
      const real = new Set(found.map((b) => b.Name));
      const wrong = [...known.values()].filter((b) => b.addressId === a.id && !b.confirmed && !real.has(b.name)).map((b) => b.id);
      if (wrong.length)
        deps.db
          .delete(breaches)
          .where(and(eq(breaches.addressId, a.id), inArray(breaches.id, wrong)))
          .run();
    }
  }
  for (const { userId, breach, confirmed, hits } of fresh.values()) {
    const [first] = hits;
    const emails = hits.map((h) => `${h.a.localPart}@${h.domain}`);
    void notify(deps, userId, {
      type: "breach.found",
      title: `Data breach: ${breach.Title}`,
      body: `${breach.BreachDate}. ${confirmed ? "Found in it" : "May be in it"}: ${emails.slice(0, 3).join(", ")}${emails.length > 3 ? `, and ${emails.length - 3} more` : ""}`,
      url: addressUrl(deps, first!.a.id),
      data: {
        address_id: first!.a.id,
        address: emails[0],
        addresses: emails,
        site: first!.a.siteName,
        breach: breach.Name,
        breach_date: breach.BreachDate,
        breach_url: breachUrl(breach.Name),
        confirmed,
      },
    }).catch(() => {});
  }
  return { found: [...fresh.values()].reduce((n, f) => n + f.hits.length, 0), errors };
}
