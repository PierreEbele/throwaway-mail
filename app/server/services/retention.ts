import { and, eq, inArray, isNotNull, isNull, lt, sql } from "drizzle-orm";
import type { Deps } from "../context.js";
import { addresses, categories, messageRaw, messages, sessions, shareVisits } from "../db/schema.js";
import { expireAttachments } from "./attachments.js";
import { pruneAgenda } from "./agenda.js";
import { pruneParcels } from "./parcels.js";
import { VISIT_KEEP_MS } from "./share-access.js";

/** Delete messages older than RETENTION_DAYS (or their category's own limit) and expired sessions. Returns number of messages deleted. */
export function runRetention(deps: Deps): number {
  const now = deps.now();
  // Mail put off for later stays until it comes back, then counts as received that day.
  const older = (cutoff: number) =>
    and(isNull(messages.snoozedUntil), lt(sql`coalesce(${messages.remindedAt}, ${messages.receivedAt})`, cutoff));
  let deleted = 0;
  if (deps.config.RETENTION_DAYS > 0) {
    const cutoff = now - deps.config.RETENTION_DAYS * 86400_000;
    deleted = deps.db.delete(messages).where(older(cutoff)).run().changes;
  }
  for (const cat of deps.db.select().from(categories).where(isNotNull(categories.retentionDays)).all()) {
    const ids = deps.db
      .select({ id: addresses.id })
      .from(addresses)
      .where(eq(addresses.categoryId, cat.id))
      .all()
      .map((x) => x.id);
    if (!ids.length) continue;
    const cutoff = now - cat.retentionDays! * 86400_000;
    deleted += deps.db
      .delete(messages)
      .where(and(inArray(messages.addressId, ids), older(cutoff)))
      .run().changes;
  }
  deps.db.delete(sessions).where(lt(sessions.expiresAt, now)).run();
  deps.db
    .delete(shareVisits)
    .where(lt(shareVisits.at, now - VISIT_KEEP_MS))
    .run();
  pruneParcels(deps);
  pruneAgenda(deps);
  expireAttachments(deps);
  // Raw copies kept for retries of failed forwards (quarantined mail has no keep_until and stays).
  deps.db.delete(messageRaw).where(lt(messageRaw.keepUntil, now)).run();
  if (deleted) deps.logger.info("retention: deleted old messages", { count: deleted, days: deps.config.RETENTION_DAYS });
  return deleted;
}
