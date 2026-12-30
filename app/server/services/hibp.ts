import { z } from "zod";
import type { Deps } from "../context.js";
import { readCapped, safeFetchNoRedirect } from "../lib/outbound.js";

/** Client of the Have I Been Pwned API (https://haveibeenpwned.com/API/v3). */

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
export type Breach = z.infer<typeof Catalogue>[number];

/** The public page of a breach. */
export const breachUrl = (name: string) => `https://haveibeenpwned.com/Breach/${encodeURIComponent(name)}`;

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

/** The public list of breaches. Needs no key, and nothing is sent. */
export async function breachCatalogue(deps: Deps): Promise<Breach[]> {
  const { status, body } = await call(deps, "/breaches");
  if (status !== 200) throw new Error(`Have I Been Pwned answered HTTP ${status}`);
  return Catalogue.parse(body).filter((b) => !b.IsFabricated && !b.IsRetired);
}

/** Names of the breaches of each local part found, for the domains that could be searched (verified on the key's account). */
export async function searchDomains(deps: Deps, key: string, domains: string[], pauseMs = PAUSE_MS) {
  const searched = new Map<string, Map<string, string[]>>();
  const errors: string[] = [];
  for (const [i, domain] of domains.entries()) {
    if (i) await new Promise((r) => setTimeout(r, pauseMs));
    const { status, body } = await call(deps, `/breachedDomain/${encodeURIComponent(domain)}`, key);
    if (status === 200) {
      const hits = z.record(z.string(), z.array(z.string())).parse(body);
      searched.set(domain, new Map(Object.entries(hits).map(([alias, names]) => [alias.toLowerCase(), names])));
    } else if (status === 404) searched.set(domain, new Map());
    else {
      errors.push(`${domain}: ${status === 403 ? "not verified on Have I Been Pwned, or too large for the plan" : `HTTP ${status}`}`);
      // A wrong key or too many requests: the next ones would fail too.
      if (status === 401 || status === 429) break;
    }
  }
  return { searched, errors };
}
