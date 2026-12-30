import type { Attachment } from "postal-mime";
import { and, eq } from "drizzle-orm";
import type { Deps } from "../context.js";
import { agendaItems, type Address } from "../db/schema.js";
import { newId } from "../lib/crypto.js";
import { parseIcs } from "../lib/ics.js";
import { DAY } from "../lib/time.js";
import { userZone } from "./agenda.js";

const MAX_ICS_BYTES = 256 * 1024;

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
