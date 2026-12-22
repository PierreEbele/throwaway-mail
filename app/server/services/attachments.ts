import { asc, eq, inArray, lt, sql } from "drizzle-orm";
import type { Attachment } from "postal-mime";
import type { Deps } from "../context.js";
import { messageAttachments } from "../db/schema.js";
import { newId } from "../lib/crypto.js";
import { DAY } from "../lib/time.js";

const MB = 1024 * 1024;
/** Attachments described (and possibly kept) per mail. */
export const MAX_ATTACHMENTS = 50;

const bytesOf = (a: Attachment): Buffer =>
  typeof a.content === "string"
    ? Buffer.from(a.content)
    : a.content instanceof Uint8Array
      ? Buffer.from(a.content.buffer, a.content.byteOffset, a.content.byteLength)
      : Buffer.from(a.content);

/**
 * Keeps a mail's attachments when the server is set to (ATTACHMENTS_KEEP_DAYS): images shown inside the mail are left
 * out, as is what goes over ATTACHMENTS_MAX_MB for the mail.
 */
export function attachmentRows(deps: Pick<Deps, "config">, messageId: string, attachments: Attachment[], at: number) {
  if (!deps.config.ATTACHMENTS_KEEP_DAYS) return [];
  let room = deps.config.ATTACHMENTS_MAX_MB * MB;
  const rows: (typeof messageAttachments.$inferInsert)[] = [];
  attachments.slice(0, MAX_ATTACHMENTS).forEach((a, position) => {
    if (a.disposition === "inline") return;
    const content = bytesOf(a);
    if (content.length > room) return;
    room -= content.length;
    rows.push({ id: newId("att"), messageId, position, size: content.length, at, content });
  });
  return rows;
}

/** Over ATTACHMENTS_TOTAL_MB for the whole server: the oldest go first. */
export function trimAttachments(deps: Pick<Deps, "db" | "config" | "logger">): number {
  const total = deps.db
    .select({ n: sql<number>`coalesce(sum(${messageAttachments.size}), 0)` })
    .from(messageAttachments)
    .get()!.n;
  let over = total - deps.config.ATTACHMENTS_TOTAL_MB * MB;
  if (over <= 0) return 0;
  const drop: string[] = [];
  const oldest = deps.db
    .select({ id: messageAttachments.id, size: messageAttachments.size })
    .from(messageAttachments)
    .orderBy(asc(messageAttachments.at), asc(messageAttachments.position))
    .all();
  for (const a of oldest) {
    if (over <= 0) break;
    drop.push(a.id);
    over -= a.size;
  }
  for (let i = 0; i < drop.length; i += 500)
    deps.db
      .delete(messageAttachments)
      .where(inArray(messageAttachments.id, drop.slice(i, i + 500)))
      .run();
  deps.logger.info("attachments: storage limit reached, oldest removed", { count: drop.length });
  return drop.length;
}

/** Deletes attachments past ATTACHMENTS_KEEP_DAYS (all of them once the setting is back to 0); the mail stays. */
export function expireAttachments(deps: Pick<Deps, "db" | "config" | "now">): number {
  const cutoff = deps.now() - deps.config.ATTACHMENTS_KEEP_DAYS * DAY;
  return deps.db.delete(messageAttachments).where(lt(messageAttachments.at, cutoff)).run().changes;
}

/** Position in the mail's attachment list → id of the kept content. */
export function keptAttachments(deps: Pick<Deps, "db">, messageId: string): Map<number, string> {
  return new Map(
    deps.db
      .select({ id: messageAttachments.id, position: messageAttachments.position })
      .from(messageAttachments)
      .where(eq(messageAttachments.messageId, messageId))
      .all()
      .map((r) => [r.position, r.id]),
  );
}

/** Content-Disposition for a name chosen by the sender: plain ASCII fallback plus the RFC 5987 form. */
export function attachmentDisposition(filename: string | null): string {
  // Path separators, control characters and broken surrogates never reach the browser's save dialog.
  const name = (filename ?? "").slice(0, 150).replace(/[\p{Cc}\p{Cf}\p{Cs}\\/:*?"<>|]/gu, "_") || "attachment";
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/%/g, "_");
  const encoded = encodeURIComponent(name).replace(/['()*]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}
