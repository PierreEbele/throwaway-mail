import { and, eq, isNull, ne } from "drizzle-orm";
import type { Deps } from "../context.js";
import { addresses, agendaItems, domains, users, type Address } from "../db/schema.js";
import { newId } from "../lib/crypto.js";
import { dayIn, zonedToUtc } from "../lib/ics.js";
import { addressUrl, appUrl } from "../lib/links.js";
import { DAY, HOUR } from "../lib/time.js";
import { extractDeadlines } from "../parser/deadlines.js";
import { userZone } from "./agenda.js";
import { notify } from "./notify.js";

const DEADLINE_TITLES = { trial_end: "Trial ends", renewal: "Subscription renews or ends" } as const;

/** Remembers the end of a trial or the next renewal found in a stored mail. No confirmation needed: it can be dismissed. */
export function recordDeadlines(
  deps: Deps,
  m: {
    address: Address;
    messageId: string;
    subject: string | null;
    text: string;
    sender: string | null;
    bulk: boolean;
  },
): void {
  const { userId } = m.address;
  const now = deps.now();
  const today = dayIn(now, userZone(deps, userId));
  for (const { kind, day } of extractDeadlines({ subject: m.subject, text: m.text, bulk: m.bulk, today })) {
    deps.db
      .insert(agendaItems)
      .values({
        id: newId("agd"),
        userId,
        addressId: m.address.id,
        messageId: m.messageId,
        kind,
        uid: day,
        sender: m.sender?.toLowerCase() ?? null,
        title: `${DEADLINE_TITLES[kind]}: ${m.address.siteName}`,
        startsAt: Date.parse(day),
        day,
        status: "added",
        createdAt: now,
        updatedAt: now,
      })
      // Already known, maybe dismissed: left as it is.
      .onConflictDoNothing()
      .run();
  }
}

/** Sends the reminder of the deadlines that are near, at 9 in the morning where the user lives. Returns the count. */
export function remindDeadlines(deps: Deps): number {
  const now = deps.now();
  const rows = deps.db
    .select({
      e: agendaItems,
      site: addresses.siteName,
      local: addresses.localPart,
      domain: domains.name,
      days: users.deadlineReminderDays,
    })
    .from(agendaItems)
    .innerJoin(addresses, eq(addresses.id, agendaItems.addressId))
    .innerJoin(domains, eq(domains.id, addresses.domainId))
    .innerJoin(users, eq(users.id, agendaItems.userId))
    .where(and(ne(agendaItems.kind, "event"), eq(agendaItems.status, "added"), isNull(agendaItems.remindedAt)))
    .all();
  let sent = 0;
  for (const { e, site, local, domain, days } of rows) {
    if (!days || !e.day) continue;
    const tz = userZone(deps, e.userId);
    // Not right after the mail that announced it.
    const due = Math.max(zonedToUtc(e.startsAt - days * DAY + 9 * HOUR, tz), e.createdAt + 20 * HOUR);
    const left = Math.round((e.startsAt - Date.parse(dayIn(now, tz))) / DAY);
    if (now < due || left < 0) continue;
    deps.db.update(agendaItems).set({ remindedAt: now }).where(eq(agendaItems.id, e.id)).run();
    sent++;
    void notify(deps, e.userId, {
      type: "deadline.soon",
      title: e.title,
      body: `${left === 0 ? "Today" : left === 1 ? "Tomorrow" : `In ${left} days`} (${e.day})`,
      url: e.messageId ? addressUrl(deps, e.addressId, e.messageId) : `${appUrl(deps)}/agenda`,
      data: {
        address_id: e.addressId,
        address: `${local}@${domain}`,
        site,
        message_id: e.messageId,
        kind: e.kind,
        day: e.day,
        days_left: left,
      },
    }).catch(() => {});
  }
  return sent;
}
