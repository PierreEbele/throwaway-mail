import { and, eq, isNotNull, lt, or } from "drizzle-orm";
import type { Deps } from "../context.js";
import { parcels, type Address } from "../db/schema.js";
import { newId } from "../lib/crypto.js";
import { extractParcels, saysDelivered } from "../parser/parcels.js";
import { bodyText } from "../parser/index.js";

const DAY = 86400_000;
/** Delivered parcels are forgotten after a month, silent ones after three. */
export const KEEP_DELIVERED_MS = 30 * DAY;
export const KEEP_SILENT_MS = 90 * DAY;

export interface ParcelMail {
  address: Address;
  messageId: string;
  subject: string | null;
  text: string | null;
  html: string | null;
  sender: string | null;
}

/** Remembers the parcels a stored mail talks about. A later mail about the same parcel updates it. */
export function recordParcels(deps: Deps, m: ParcelMail): number {
  const found = extractParcels({ subject: m.subject, text: bodyText(m), html: m.html, sender: m.sender });
  if (!found.length) return 0;
  const now = deps.now();
  // "Delivered" says which parcel only when the mail is about a single one.
  const delivered = found.length === 1 && saysDelivered(m.subject);
  for (const p of found) {
    const { userId } = m.address;
    const known = deps.db
      .select()
      .from(parcels)
      .where(and(eq(parcels.userId, userId), eq(parcels.number, p.number)))
      .get();
    if (known)
      deps.db
        .update(parcels)
        .set({
          messageId: m.messageId,
          lastAt: now,
          carrier: known.carrier === "other" ? p.carrier : known.carrier,
          deliveredAt: known.deliveredAt ?? (delivered ? now : null),
        })
        .where(eq(parcels.id, known.id))
        .run();
    else
      deps.db
        .insert(parcels)
        .values({
          id: newId("pcl"),
          userId,
          addressId: m.address.id,
          messageId: m.messageId,
          carrier: p.carrier,
          number: p.number,
          firstAt: now,
          lastAt: now,
          deliveredAt: delivered ? now : null,
        })
        .run();
  }
  return found.length;
}

/** Forgets old parcels. Returns the count. */
export function pruneParcels(deps: Deps): number {
  const now = deps.now();
  return deps.db
    .delete(parcels)
    .where(
      or(lt(parcels.lastAt, now - KEEP_SILENT_MS), and(isNotNull(parcels.deliveredAt), lt(parcels.deliveredAt, now - KEEP_DELIVERED_MS))),
    )
    .run().changes;
}
