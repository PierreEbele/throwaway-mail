import type { Attachment } from "postal-mime";
import { and, eq, isNull, lt, ne } from "drizzle-orm";
import type { Deps } from "../context.js";
import { addresses, agendaItems, domains, users, type Address, type AgendaItem } from "../db/schema.js";
import { newId } from "../lib/crypto.js";
import { dayIn, parseIcs, zonedToUtc } from "../lib/ics.js";
import { bodyText } from "../parser/index.js";
import { extractDeadlines } from "../parser/deadlines.js";
import { notify, quietHoursOf } from "./notify.js";
import { addressUrl, appUrl } from "../lib/links.js";

const DAY = 86400_000;
const MAX_ICS_BYTES = 256 * 1024;
/** Past entries are forgotten after this long. */
export const KEEP_PAST_MS = 30 * DAY;

/** The user's time zone: the one of their quiet hours, else the server's. */
export const userZone = (deps: Pick<Deps, "db">, userId: string) => quietHoursOf(deps, userId)?.tz ?? (process.env.TZ || "UTC");

const isCalendar = (a: Attachment) => /^(?:text\/calendar|application\/ics)$/i.test(a.mimeType) || /\.ics$/i.test(a.filename ?? "");

/**
 * Remembers the invitations of a stored mail. They are only proposed: anyone can send one, so the user adds them.
 * A later version from the same sender updates the entry, or cancels it.
 */
export function recordInvitations(
  deps: Deps,
  m: { address: Address; messageId: string; subject: string | null; sender: string | null; attachments: Attachment[] },
): void {
  const files = m.attachments
    .filter(isCalendar)
    .map((a) => (typeof a.content === "string" ? Buffer.from(a.content) : Buffer.from(a.content as ArrayBuffer)))
    .filter((b) => b.byteLength <= MAX_ICS_BYTES);
  if (!files.length) return;
  const { userId } = m.address;
  const now = deps.now();
  const sender = m.sender?.toLowerCase() ?? null;
  // Mails often carry the same invitation twice, as a part and as a file.
  const events = new Map(files.flatMap((f) => parseIcs(f.toString("utf8"), userZone(deps, userId))).map((e) => [e.uid, e]));
  for (const e of events.values()) {
    const known = deps.db
      .select()
      .from(agendaItems)
      .where(and(eq(agendaItems.addressId, m.address.id), eq(agendaItems.kind, "event"), eq(agendaItems.uid, e.uid)))
      .get();
    const details = {
      messageId: m.messageId,
      title: e.title || m.subject?.slice(0, 200) || "Event",
      location: e.location,
      startsAt: e.startsAt,
      endsAt: e.endsAt,
      day: e.day,
      tz: e.tz,
      rrule: e.rrule,
      sequence: e.sequence,
      updatedAt: now,
    };
    if (known) {
      if (known.sender !== sender || e.sequence < known.sequence) continue;
      deps.db
        .update(agendaItems)
        .set(e.cancelled ? { status: "cancelled", messageId: m.messageId, sequence: e.sequence, updatedAt: now } : details)
        .where(eq(agendaItems.id, known.id))
        .run();
    } else if (!e.cancelled && (e.rrule || (e.endsAt ?? e.startsAt) > now - DAY)) {
      deps.db
        .insert(agendaItems)
        .values({
          id: newId("agd"),
          userId,
          addressId: m.address.id,
          kind: "event",
          uid: e.uid,
          sender,
          status: "proposed",
          createdAt: now,
          ...details,
        })
        .run();
    }
  }
}

const DEADLINE_TITLES = { trial_end: "Trial ends", renewal: "Subscription renews or ends" } as const;

/** Remembers the end of a trial or the next renewal found in a stored mail. No confirmation needed: it can be dismissed. */
export function recordDeadlines(
  deps: Deps,
  m: {
    address: Address;
    messageId: string;
    subject: string | null;
    text: string | null;
    html: string | null;
    sender: string | null;
    bulk: boolean;
  },
): void {
  const { userId } = m.address;
  const now = deps.now();
  const today = dayIn(now, userZone(deps, userId));
  for (const { kind, day } of extractDeadlines({ subject: m.subject, text: bodyText(m), bulk: m.bulk, today })) {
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
    const due = Math.max(zonedToUtc(e.startsAt - days * DAY + 9 * 3600_000, tz), e.createdAt + 20 * 3600_000);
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

/** Whether an entry is still ahead (or repeats). */
export function isAhead(e: Pick<AgendaItem, "startsAt" | "endsAt" | "day" | "rrule">, now: number): boolean {
  if (e.rrule) {
    const until = /UNTIL=(\d{4})(\d{2})(\d{2})/.exec(e.rrule);
    return !until || Date.UTC(+until[1]!, +until[2]! - 1, +until[3]! + 1) > now;
  }
  // An all-day entry lasts until the end of its day everywhere on Earth.
  return (e.endsAt ?? e.startsAt) + (e.day ? 1.5 * DAY : 0) > now;
}

/** Forgets past entries. Returns the count. */
export function pruneAgenda(deps: Deps): number {
  return deps.db
    .delete(agendaItems)
    .where(and(isNull(agendaItems.rrule), lt(agendaItems.startsAt, deps.now() - KEEP_PAST_MS)))
    .run().changes;
}
