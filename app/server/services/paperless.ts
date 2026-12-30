import PostalMime, { type Attachment, type Email } from "postal-mime";
import { asc, eq, lte } from "drizzle-orm";
import type { Deps } from "../context.js";
import { addresses, messages, paperlessAccounts, paperlessAddresses, paperlessOutbox, type Message } from "../db/schema.js";
import { bodyText } from "../parser/index.js";
import { decryptSecret } from "../lib/secrets.js";
import type { PaperlessRoute } from "./paperless-routes.js";
import { getState } from "./state.js";
import { emitForwardFailed } from "./ingest/effects.js";
import { backoffMs } from "./webhooks.js";

/**
 * Files mail sent to chosen addresses into Paperless-ngx: the mail itself, its attachments, or both. The addresses come
 * from PAPERLESS_ROUTES, or from the app's own settings with each user's token. The original message
 * waits in paperless_outbox only until Paperless accepted every part (at most GIVE_UP_MS), so nothing is lost while
 * Paperless is down and nothing is kept afterwards.
 */

/** Shown on a mail a rule wanted filed while its owner had no usable token. */
export const NOT_CONNECTED = "Paperless is not connected (Account → Paperless-ngx)";
export const GIVE_UP_MS = 3 * 86400_000;
const TIMEOUT_MS = 60_000;
/** An attempt in flight holds the row this long (a crash releases it afterwards). */
const LEASE_MS = 10 * 60_000;
/** Images shown inside the mail are attachments too: below this size they are logos and icons, above it photos. */
export const INLINE_IMAGE_MIN = 50 * 1024;
const MAX_PARTS = 50;
/** Never documents: signatures, invitations, contact cards. */
const SKIPPED_TYPES = /^(application\/(pgp-|pkcs7-|x-pkcs7-|pgp$|ics$)|text\/(calendar|x-?vcard|vcard)|message\/(delivery|disposition)-)/i;

/** How a mail is filed: with whose token, which tags, and what is sent. */
export type Filing = Pick<PaperlessRoute, "token" | "tags" | "content">;

/** Paperless server: PAPERLESS_URL, else the one an admin entered in the app. */
export function paperlessUrl(deps: Pick<Deps, "config" | "db">): string | null {
  if (deps.config.DEMO_MODE) return null;
  return (deps.config.PAPERLESS_URL ?? getState<{ url: string }>(deps, "paperless")?.url ?? null)?.replace(/\/+$/, "") ?? null;
}

/** The user's own token, or null when they did not connect Paperless (or APP_SECRET changed since). */
export function accountToken(deps: Pick<Deps, "config" | "db">, userId: string): string | null {
  if (!deps.config.APP_SECRET) return null;
  const row = deps.db.select().from(paperlessAccounts).where(eq(paperlessAccounts.userId, userId)).get();
  if (!row) return null;
  try {
    return decryptSecret(deps.config.APP_SECRET, row.tokenEnc);
  } catch {
    return null;
  }
}

const envRoute = (deps: Pick<Deps, "config">, email: string) =>
  deps.config.paperlessRoutes.find((r) => r.address === email.toLowerCase()) ?? null;

/** How the mail of an address is filed, or null when it is not. */
export function addressFiling(deps: Pick<Deps, "config" | "db">, address: { id: string; userId: string }, email: string): Filing | null {
  if (!paperlessUrl(deps)) return null;
  const fromEnv = envRoute(deps, email);
  if (fromEnv) return fromEnv;
  const row = deps.db.select().from(paperlessAddresses).where(eq(paperlessAddresses.addressId, address.id)).get();
  const token = row && accountToken(deps, address.userId);
  return token ? { token, tags: JSON.parse(row.tagsJson) as number[], content: row.content } : null;
}

/** How a mail a rule wants filed is filed: with its owner's token, or null when they are not connected. */
export function ruleFiling(deps: Pick<Deps, "config" | "db">, userId: string, rule: Omit<Filing, "token">): Filing | null {
  const token = paperlessUrl(deps) && accountToken(deps, userId);
  return token ? { token, tags: rule.tags, content: rule.content } : null;
}

/** Whether a new mail is filed. The address's own setting comes before a rule's, so it is filed once; "failed": a rule wants it, but there is no token. */
export function planFiling(
  deps: Pick<Deps, "config" | "db">,
  address: { id: string; userId: string },
  email: string,
  rule: Omit<Filing, "token"> | null,
): { state: "pending" | "failed"; rule: Omit<Filing, "token"> | null } | null {
  if (addressFiling(deps, address, email)) return { state: "pending", rule: null };
  if (!rule) return null;
  return { state: ruleFiling(deps, address.userId, rule) ? "pending" : "failed", rule };
}

/** Which of the user's addresses are filed: e-mails from PAPERLESS_ROUTES (any owner), and ids chosen in the app. */
export function filedAddresses(deps: Pick<Deps, "config" | "db">, userId: string): { emails: string[]; ids: string[] } {
  if (!paperlessUrl(deps)) return { emails: [], ids: [] };
  const ids = accountToken(deps, userId)
    ? deps.db
        .select({ id: paperlessAddresses.addressId })
        .from(paperlessAddresses)
        .innerJoin(addresses, eq(addresses.id, paperlessAddresses.addressId))
        .where(eq(addresses.userId, userId))
        .all()
        .map((x) => x.id)
    : [];
  return { emails: deps.config.paperlessRoutes.map((x) => x.address), ids };
}

const sizeOf = (a: Attachment) => (typeof a.content === "string" ? Buffer.byteLength(a.content) : a.content.byteLength);

function isDocument(a: Attachment): boolean {
  if (SKIPPED_TYPES.test(a.mimeType) || !sizeOf(a)) return false;
  // Mail apps mark photos and PDFs as inline too, so only small images are taken for decoration.
  const inline = a.disposition === "inline" || a.related;
  return !(inline && /^image\//i.test(a.mimeType) && sizeOf(a) < INLINE_IMAGE_MIN);
}

export interface Part {
  filename: string;
  title?: string;
  content: Uint8Array;
}

/** What phones add by themselves under an empty mail. */
const PHONE_SIGNATURE =
  /^(?:(?:sent|get outlook) (?:from|for)|envoyé (?:de|depuis|à partir)|télécharger outlook|von mein\p{L}* .{1,40} gesendet|gesendet von|enviado desde|inviato da)[^\n]{0,80}$/iu;

/** Nothing to read in the mail itself: no text besides a phone's signature, and no picture loaded from the web. */
export function isEmptyMail(email: Pick<Email, "text" | "html">): boolean {
  if (/<img\b[^>]*\bsrc\s*=\s*["']?https?:/i.test(email.html ?? "")) return false;
  return bodyText({ text: email.text, html: email.html })
    .replace(/\[(?:cid|image):[^\]]*\]/gi, "")
    .replace(/[\p{Cf}\u034f]/gu, "")
    .split("\n")
    .map((l) => l.trim())
    .every((l) => /^[-_\s]*$/.test(l) || PHONE_SIGNATURE.test(l));
}

/** What is sent for one mail, always in the same order (paperless_outbox.done counts the parts already sent). */
export function mailParts(raw: Uint8Array, email: Email, content: Filing["content"]): Part[] {
  const subject = email.subject?.replace(/\s+/g, " ").trim().slice(0, 120) || "Mail";
  const safe = (name: string) => name.replace(/[\p{Cc}\p{Cf}\p{Cs}\\/:*?"<>|]/gu, "_").slice(-150);
  const files =
    content === "mail"
      ? []
      : email.attachments
          .filter(isDocument)
          .slice(0, MAX_PARTS)
          .map((a, i): Part => {
            const bytes = typeof a.content === "string" ? Buffer.from(a.content) : new Uint8Array(a.content as ArrayBuffer);
            const ext = a.mimeType.split("/")[1]?.replace(/[^a-z0-9]/gi, "") || "bin";
            return { filename: safe(a.filename?.trim() || `${subject} ${i + 1}.${ext}`), content: bytes };
          });
  // Without a subject or a text, the mail only carries its files: it would be a useless document next to them.
  if (content === "attachments" || (files.length && (!email.subject?.trim() || isEmptyMail(email)))) return files;
  return [{ filename: safe(`${subject}.eml`), title: subject, content: raw }, ...files];
}

class PaperlessError extends Error {
  constructor(
    message: string,
    /** Paperless refuses this file for good (type not supported, too large...). */
    readonly refused: boolean,
  ) {
    super(message);
  }
}

async function upload(deps: Deps, route: Filing, part: Part): Promise<void> {
  const form = new FormData();
  form.set("document", new Blob([part.content as Uint8Array<ArrayBuffer>]), part.filename);
  if (part.title) form.set("title", part.title);
  for (const t of route.tags) form.append("tags", String(t));
  const res = await deps.fetch(`${paperlessUrl(deps)}/api/documents/post_document/`, {
    method: "POST",
    headers: { authorization: `Token ${route.token}`, accept: "application/json" },
    body: form,
    redirect: "manual",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.ok) return void (await res.body?.cancel().catch(() => {}));
  const detail = (await res.text().catch(() => "")).slice(0, 200);
  throw new PaperlessError(`HTTP ${res.status} ${detail}`.trim(), [400, 413, 415].includes(res.status));
}

/** Sends the parts still missing of one mail. Returns whether nothing is left to do for it. */
export async function deliverToPaperless(deps: Deps, messageId: string): Promise<boolean> {
  const log = deps.logger.child({ component: "paperless" });
  const now = deps.now();
  const row = deps.db.transaction((tx) => {
    const r = tx.select().from(paperlessOutbox).where(eq(paperlessOutbox.messageId, messageId)).get();
    if (!r || r.nextAttemptAt > now) return null;
    tx.update(paperlessOutbox)
      .set({ nextAttemptAt: now + LEASE_MS })
      .where(eq(paperlessOutbox.messageId, messageId))
      .run();
    return r;
  });
  if (!row) return false;
  const msg = deps.db.select().from(messages).where(eq(messages.id, messageId)).get()!;
  /** Forgets the original mail and shows the outcome in the app. */
  const finish = (state: Message["paperless"], error: string | null) => {
    deps.db.transaction((tx) => {
      tx.delete(paperlessOutbox).where(eq(paperlessOutbox.messageId, messageId)).run();
      tx.update(messages).set({ paperless: state, paperlessError: error }).where(eq(messages.id, messageId)).run();
    });
    deps.bus.publish(msg.userId, { type: "address.updated", address_id: msg.addressId });
  };
  const route = row.filingJson
    ? ruleFiling(deps, msg.userId, JSON.parse(row.filingJson) as Omit<Filing, "token">)
    : addressFiling(deps, { id: msg.addressId, userId: msg.userId }, msg.envelopeTo);
  if (!route) {
    finish("failed", row.filingJson ? NOT_CONNECTED : "This address is no longer filed in Paperless");
    return true;
  }
  let done = row.done;
  let refused = msg.paperlessError;
  try {
    const parts = mailParts(row.raw, await PostalMime.parse(row.raw), route.content);
    for (const part of parts.slice(done)) {
      try {
        await upload(deps, route, part);
      } catch (e) {
        if (!(e instanceof PaperlessError && e.refused)) throw e;
        log.warn("document refused by Paperless", { message_id: messageId, err: e.message });
        const error = `${part.filename}: ${e.message}`;
        refused = refused ? `${refused}\n${error}` : error;
        deps.db.update(messages).set({ paperlessError: refused }).where(eq(messages.id, messageId)).run();
        emitForwardFailed(deps, messageId, "Paperless", error);
      }
      deps.db.update(paperlessOutbox).set({ done: ++done }).where(eq(paperlessOutbox.messageId, messageId)).run();
    }
    finish(refused ? "refused" : "sent", refused);
    log.info("mail filed in Paperless", { message_id: messageId, parts: parts.length });
    return true;
  } catch (e) {
    const error = (e as Error).message.slice(0, 300);
    const attempts = row.attempts + 1;
    if (now - row.createdAt >= GIVE_UP_MS) {
      finish("failed", error);
      log.error("mail not filed in Paperless, giving up", { message_id: messageId, attempts, err: error });
      emitForwardFailed(deps, messageId, "Paperless", error);
      return true;
    }
    deps.db
      .update(paperlessOutbox)
      .set({ attempts, lastError: error, nextAttemptAt: now + backoffMs(attempts) })
      .where(eq(paperlessOutbox.messageId, messageId))
      .run();
    log.warn("Paperless delivery failed, will retry", { message_id: messageId, attempts, err: error });
    return false;
  }
}

/** Background job: retries the mails still waiting. Returns the number attempted. */
export async function processPaperlessOutbox(deps: Deps, limit = 20): Promise<number> {
  const due = deps.db
    .select({ id: paperlessOutbox.messageId })
    .from(paperlessOutbox)
    .where(lte(paperlessOutbox.nextAttemptAt, deps.now()))
    .orderBy(asc(paperlessOutbox.nextAttemptAt))
    .limit(limit)
    .all();
  for (const { id } of due) await deliverToPaperless(deps, id);
  return due.length;
}
