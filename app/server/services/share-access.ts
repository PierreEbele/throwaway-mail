import { and, desc, eq, gte, inArray, isNotNull, isNull, lt, lte, or, sql, type SQL } from "drizzle-orm";
import type { Deps } from "../context.js";
import { extractedItems, messages, shareAddresses, shares, shareVisits, users, type Address, type Share } from "../db/schema.js";
import { newId } from "../lib/crypto.js";
import { DAY } from "../lib/time.js";
import { getState } from "./state.js";

export const SHARING_STATE_KEY = "sharing";
/** A single-use share stays readable this long after its code arrived, so the visitor has time to copy it. */
export const SINGLE_USE_GRACE_MS = 15 * 60_000;
export const VISIT_KEEP_MS = 90 * DAY;
const MAX_VISITS = 200;
/** Reads without a key (links without a password) count as one visit per browser within this time. */
const VISIT_WINDOW_MS = 12 * 3600_000;

/** Instance-wide switch, off by default: an admin turns sharing on. Off, every link answers 404 (shares are kept). */
export function sharingEnabled(d: Pick<Deps, "db">): boolean {
  return getState<{ enabled: boolean }>(d, SHARING_STATE_KEY)?.enabled ?? false;
}

/** When the link stops working: its expiry, or shortly after a single-use share got its code. */
export function shareClosesAt(s: Share): number | null {
  const used = s.usedAt === null ? null : s.usedAt + SINGLE_USE_GRACE_MS;
  if (used === null) return s.expiresAt;
  return s.expiresAt === null ? used : Math.min(used, s.expiresAt);
}

export function shareIsLive(s: Share, now: number): boolean {
  const end = shareClosesAt(s);
  return end === null || end > now;
}

/** What a visitor may see of the shared addresses' mail. */
export function visibleTo(s: Share): SQL[] {
  const conds: SQL[] = [isNull(messages.archivedAt), isNull(messages.quarantinedAt)];
  if (s.singleUseSince !== null) conds.push(gte(messages.receivedAt, s.singleUseSince));
  if (s.usedAt !== null) conds.push(lte(messages.receivedAt, s.usedAt));
  if (s.codesOnly)
    conds.push(
      sql`exists (select 1 from ${extractedItems} where ${extractedItems.messageId} = ${messages.id} and ${extractedItems.kind} = 'code' and ${extractedItems.rank} = 0)`,
    );
  return conds;
}

/** Every share (live or not) that includes this address, of an owner whose account is enabled. */
export function sharesCovering(deps: Pick<Deps, "db">, address: Address): Share[] {
  return deps.db
    .selectDistinct({ s: shares })
    .from(shares)
    .innerJoin(users, eq(users.id, shares.userId))
    .leftJoin(shareAddresses, eq(shareAddresses.shareId, shares.id))
    .where(
      and(
        eq(shares.userId, address.userId),
        eq(users.disabled, false),
        or(
          eq(shareAddresses.addressId, address.id),
          eq(shares.domainId, address.domainId),
          address.categoryId ? eq(shares.categoryId, address.categoryId) : undefined,
        ),
      ),
    )
    .all()
    .map((r) => r.s);
}

/** A code arrived for this address: the single-use shares waiting for one are used up. */
export function useUpShares(deps: Pick<Deps, "db">, address: Address, at: number) {
  if (address.isUnassigned) return;
  const ids = sharesCovering(deps, address)
    .filter((s) => s.singleUseSince !== null && s.usedAt === null && shareIsLive(s, at))
    .map((s) => s.id);
  if (ids.length) deps.db.update(shares).set({ usedAt: at }).where(inArray(shares.id, ids)).run();
}

export interface Visitor {
  ip: string;
  userAgent: string | null;
}

/** Keeps an opening of the link for the owner. `once`: not again for the same browser within a few hours. */
export function recordVisit(deps: Deps, s: Share, v: Visitor, outcome: "ok" | "wrong_password", once = false) {
  const now = deps.now();
  const userAgent = v.userAgent?.slice(0, 300) ?? null;
  if (once) {
    const seen = deps.db
      .select({ id: shareVisits.id })
      .from(shareVisits)
      .where(
        and(
          eq(shareVisits.shareId, s.id),
          eq(shareVisits.outcome, "ok"),
          eq(shareVisits.ip, v.ip),
          userAgent === null ? isNull(shareVisits.userAgent) : eq(shareVisits.userAgent, userAgent),
          gte(shareVisits.at, now - VISIT_WINDOW_MS),
        ),
      )
      .get();
    if (seen) return;
  }
  deps.db
    .insert(shareVisits)
    .values({ id: newId("vis"), shareId: s.id, at: now, outcome, ip: v.ip, userAgent })
    .run();
  const oldest = deps.db
    .select({ at: shareVisits.at })
    .from(shareVisits)
    .where(eq(shareVisits.shareId, s.id))
    .orderBy(desc(shareVisits.at))
    .limit(1)
    .offset(MAX_VISITS - 1)
    .get();
  if (oldest)
    deps.db
      .delete(shareVisits)
      .where(and(eq(shareVisits.shareId, s.id), lt(shareVisits.at, oldest.at)))
      .run();
}

export function visitTotals(deps: Pick<Deps, "db">, shareId: string): { count: number; last_at: number | null } {
  const r = deps.db
    .select({ n: sql<number>`count(*)`, last: sql<number | null>`max(${shareVisits.at})` })
    .from(shareVisits)
    .where(and(eq(shareVisits.shareId, shareId), eq(shareVisits.outcome, "ok"), isNotNull(shareVisits.at)))
    .get()!;
  return { count: r.n, last_at: r.last };
}
