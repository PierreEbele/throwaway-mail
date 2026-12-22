import { and, desc, eq, sql, type SQL } from "drizzle-orm";
import type { Deps } from "../context.js";
import { addresses, domains, messages } from "../db/schema.js";

/** The index stores groups of 3 characters: shorter words are looked up in the mail itself. */
const MIN_INDEXED = 3;
const MAX_WORDS = 12;

const words = (q: string) => q.trim().split(/\s+/).filter(Boolean).slice(0, MAX_WORDS);
const isIndexed = (w: string) => [...w].length >= MIN_INDEXED;
const escapeLike = (s: string) => s.replace(/[\\%_]/g, "\\$&");

/** FTS5 query matching every indexed word, each quoted so that nothing in it is read as an operator. */
const ftsQuery = (list: string[]) => list.map((w) => `"${w.replace(/"/g, '""')}"`).join(" ");

/** Condition on `messages`: the sender, subject and text contain every word of `q`, in any order. */
export function mailMatches(q: string): SQL {
  const all = words(q);
  const indexed = all.filter(isIndexed);
  const conds = all
    .filter((w) => !isIndexed(w))
    .map(
      (w) =>
        sql`(coalesce(${messages.subject}, '') || ' ' || coalesce(${messages.fromName}, '') || ' ' || coalesce(${messages.fromAddr}, '') || ' ' || coalesce(${messages.text}, '')) like ${`%${escapeLike(w)}%`} escape '\\'`,
    );
  if (indexed.length)
    conds.push(
      sql`${messages.id} in (select message_id from message_search_ids where id in (select rowid from message_search where message_search match ${ftsQuery(indexed)}))`,
    );
  return conds.length ? and(...conds)! : sql`0`;
}

/** The user's mail matching `q`, newest first, with the address it was sent to. */
export function searchMail(d: Pick<Deps, "db">, userId: string, q: string, limit: number) {
  return d.db
    .select({ m: messages, local: addresses.localPart, domain: domains.name, site: addresses.siteName })
    .from(messages)
    .innerJoin(addresses, eq(addresses.id, messages.addressId))
    .innerJoin(domains, eq(domains.id, addresses.domainId))
    .where(and(eq(messages.userId, userId), eq(addresses.isUnassigned, false), mailMatches(q)))
    .orderBy(desc(messages.receivedAt))
    .limit(limit)
    .all();
}
