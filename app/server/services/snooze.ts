import { and, eq, isNotNull, lte } from "drizzle-orm";
import type { Deps } from "../context.js";
import { addresses, messages } from "../db/schema.js";
import { notify } from "./notify.js";

/** A mail can be put off for this long at most. */
export const MAX_SNOOZE_MS = 366 * 86400_000;

/** Brings back the mail whose time has come: unread in its inbox again, with a notification. Returns the count. */
export function wakeSnoozed(deps: Deps): number {
  const now = deps.now();
  const rows = deps.db
    .select({ id: messages.id, subject: messages.subject, from: messages.fromAddr, to: messages.envelopeTo, a: addresses })
    .from(messages)
    .innerJoin(addresses, eq(addresses.id, messages.addressId))
    .where(and(isNotNull(messages.snoozedUntil), lte(messages.snoozedUntil, now)))
    .all();
  for (const m of rows) {
    deps.db.update(messages).set({ snoozedUntil: null, remindedAt: now, readAt: null }).where(eq(messages.id, m.id)).run();
    deps.bus.publish(m.a.userId, { type: "address.updated", address_id: m.a.id });
    void notify(deps, m.a.userId, {
      type: "message.reminder",
      title: `Reminder: ${m.subject ?? "(no subject)"}`,
      body: `${m.a.siteName} · ${m.from ?? "?"}`,
      url: `${deps.config.APP_URL.replace(/\/$/, "")}/addresses/${m.a.id}?message=${m.id}`,
      data: { address_id: m.a.id, address: m.to, site: m.a.siteName, message_id: m.id, from: m.from, subject: m.subject },
    }).catch(() => {});
  }
  return rows.length;
}
