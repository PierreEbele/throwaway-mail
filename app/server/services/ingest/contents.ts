import type { Email } from "postal-mime";
import type { Deps } from "../../context.js";
import type { Address } from "../../db/schema.js";
import { bodyText } from "../../parser/index.js";
import { recordDeadlines } from "../deadlines.js";
import { recordInvitations } from "../invitations.js";
import { recordParcels } from "../parcels.js";

/** Reads what a stored mail is about: invitations, deadlines, parcels. One that fails does not stop the others. */
export function recordContents(
  deps: Deps,
  m: {
    address: Address;
    messageId: string;
    email: Email;
    body: { text?: string | null; html?: string | null };
    sender: string | null;
    bulk: boolean;
  },
): void {
  const mail = {
    address: m.address,
    messageId: m.messageId,
    subject: m.email.subject ?? null,
    text: bodyText(m.body),
    html: m.body.html ?? null,
    sender: m.sender,
  };
  const readers = {
    invitations: () => recordInvitations(deps, { ...mail, attachments: m.email.attachments }),
    deadlines: () => recordDeadlines(deps, { ...mail, bulk: m.bulk }),
    parcels: () => recordParcels(deps, mail),
  };
  for (const [what, read] of Object.entries(readers)) {
    try {
      read();
    } catch (e) {
      deps.logger.error(`reading ${what} failed`, { message_id: m.messageId, err: e as Error });
    }
  }
}
