import { createHmac } from "node:crypto";
import { and, eq } from "drizzle-orm";
import MailComposer from "nodemailer/lib/mail-composer/index.js";
import type { Deps } from "../context.js";
import { addresses, categories, domains, heldNotifications, notifyTargets, users, type NotifyTarget } from "../db/schema.js";
import type { AppEvent } from "./events.js";
import { newId } from "../lib/crypto.js";
import { safeFetchNoRedirect } from "../lib/outbound.js";
import { parseList } from "../lib/senders.js";
import { metrics } from "./metrics.js";
import { enqueueWebhooks } from "./webhooks.js";
import { pushPayload, webPushRequest } from "./webpush.js";
import { render, serviceRequest, type Rendered } from "./notify-format.js";
import { relaySettings } from "./replies.js";
import { relayTransport } from "./transport.js";

export const NOTIFY_EVENTS = [
  "message.received",
  "code.received",
  "leak.detected",
  "message.reminder",
  "deadline.soon",
  "breach.found",
  "address.expiring",
  "address.burned",
  "system.alert",
  "message.sent",
  // Mostly for automation webhooks (n8n, Zapier, Home Assistant...); push targets may subscribe too.
  "address.created",
  "address.deleted",
  "address.expired",
  "address.rotated",
  "message.blocked",
  "forward.failed",
] as const;
export type NotifyEventType = (typeof NOTIFY_EVENTS)[number];

export interface NotifyEvent {
  type: NotifyEventType;
  title: string;
  body: string;
  /** Link into the web UI. */
  url?: string;
  /** Extra fields sent as-is to webhooks. */
  data?: Record<string, unknown>;
}

export function webhookSignature(secret: string, ts: string, body: string) {
  return createHmac("sha256", secret).update(`${ts}.${body}`).digest("hex");
}

/** E-mail target: a short plain-text mail through the app's outbound transport (SMTP_RELAY_URL or Cloudflare). */
async function sendEmail(deps: Deps, t: NotifyTarget, r: Rendered) {
  const relay = relayTransport(deps, relaySettings(deps.config.SMTP_RELAY_URL));
  if (!relay) throw new Error("No outbound transport: an admin must set SMTP_RELAY_URL or OUTBOUND_TRANSPORT=cloudflare");
  const from = deps.config.SMTP_RELAY_FROM ?? `notifications@${new URL(deps.config.APP_URL).hostname}`;
  const loud = r.level === "high" || r.level === "urgent";
  const raw = await new MailComposer({
    from: { name: "Throwaway Mail", address: from },
    to: t.url!,
    subject: r.title,
    text: `${r.body}${r.url ? `\n\n${r.url}` : ""}\n`,
    headers: { "Auto-Submitted": "auto-generated", ...(loud ? { "X-Priority": "1", Importance: "high" } : {}) },
  })
    .compile()
    .build();
  await relay.send({ from, to: [t.url!] }, new Uint8Array(raw));
}

/** Sends one event to one target; records the outcome. */
export async function sendTo(deps: Deps, t: NotifyTarget, e: NotifyEvent): Promise<{ ok: boolean; error?: string }> {
  if (t.kind === "webhook") {
    const [res] = (await enqueueWebhooks(deps, [t], e)) as Array<{ ok: boolean; error?: string } | null>;
    return res ?? { ok: false, error: t.pausedAt ? "paused after repeated failures" : "not sent" };
  }
  try {
    const r = render(t, e);
    if (t.kind === "email") {
      await sendEmail(deps, t, r);
      deps.db.update(notifyTargets).set({ lastOkAt: deps.now(), lastError: null }).where(eq(notifyTargets.id, t.id)).run();
      metrics.notify.inc({ kind: t.kind, result: "ok" });
      return { ok: true };
    }
    const { url, init } =
      t.kind === "webpush"
        ? webPushRequest(deps, t, { ...pushPayload(e), title: r.title, body: r.body }, r.level === "high" || r.level === "urgent")
        : serviceRequest(t, r, e.type);
    // Re-checked at every send: the target's DNS may have changed since it was saved.
    const owner = deps.db.select({ role: users.role }).from(users).where(eq(users.id, t.userId)).get();
    const res = await safeFetchNoRedirect(deps, url, init, { allowPrivate: owner?.role === "admin", timeoutMs: 8000 });
    await res.body?.cancel().catch(() => {});
    if (!res.ok) {
      // The browser unsubscribed (or the subscription expired): stop sending to it.
      if (t.kind === "webpush" && (res.status === 404 || res.status === 410))
        deps.db.update(notifyTargets).set({ enabled: false }).where(eq(notifyTargets.id, t.id)).run();
      throw new Error(`HTTP ${res.status}`);
    }
    deps.db.update(notifyTargets).set({ lastOkAt: deps.now(), lastError: null }).where(eq(notifyTargets.id, t.id)).run();
    metrics.notify.inc({ kind: t.kind, result: "ok" });
    return { ok: true };
  } catch (err) {
    const error = (err as Error).message.slice(0, 300);
    deps.db.update(notifyTargets).set({ lastError: error }).where(eq(notifyTargets.id, t.id)).run();
    metrics.notify.inc({ kind: t.kind, result: "error" });
    deps.logger.warn("notification failed", { target: t.id, kind: t.kind, err: error });
    return { ok: false, error };
  }
}

/** Per address / category choice of channels: muted, or only some channels (null: follow the channels' own scope). */
export type NotifyOverride = { mode: "mute" } | { mode: "only"; target_ids: string[] };

export function parseOverride(json: string | null | undefined): NotifyOverride | null {
  if (!json) return null;
  try {
    const o = JSON.parse(json) as NotifyOverride;
    if (o.mode === "mute") return o;
    if (o.mode === "only" && Array.isArray(o.target_ids)) return o;
  } catch {
    // Unreadable: no override.
  }
  return null;
}

export interface TargetScope {
  category_ids?: string[];
  address_ids?: string[];
}

export function parseScope(json: string | null | undefined): TargetScope | null {
  if (!json) return null;
  try {
    return JSON.parse(json) as TargetScope;
  } catch {
    return null;
  }
}

export interface QuietHours {
  enabled: boolean;
  /** "HH:MM", local time of `tz`. */
  start: string;
  end: string;
  tz: string;
  /** One summary per channel when they end, instead of dropping what was held back. On unless turned off. */
  summary?: boolean;
}

/** Events that get through quiet hours: a code is awaited now, leaks and instance problems are urgent, a
 * reminder comes at the time the user chose. */
export const QUIET_EXEMPT = new Set(["code.received", "leak.detected", "message.reminder", "system.alert"]);

export function inQuietHours(q: QuietHours | null, now: number): boolean {
  if (!q?.enabled) return false;
  const toMin = (hm: string) => {
    const [h, m] = hm.split(":").map(Number);
    return (h ?? 0) * 60 + (m ?? 0);
  };
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat("en-GB", { timeZone: q.tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
  } catch {
    return false;
  }
  const local = Number(parts.find((p) => p.type === "hour")?.value) * 60 + Number(parts.find((p) => p.type === "minute")?.value);
  const start = toMin(q.start);
  const end = toMin(q.end);
  if (start === end) return false;
  return start < end ? local >= start && local < end : local >= start || local < end;
}

export function quietHoursOf(deps: Pick<Deps, "db">, userId: string): QuietHours | null {
  const row = deps.db.select({ q: users.quietHoursJson }).from(users).where(eq(users.id, userId)).get();
  if (!row?.q) return null;
  try {
    return JSON.parse(row.q) as QuietHours;
  } catch {
    return null;
  }
}

/** Remembers what quiet hours held back on these channels, for the summary. */
function hold(deps: Deps, userId: string, targets: NotifyTarget[], e: NotifyEvent) {
  if (!targets.length) return;
  const site = typeof e.data?.site === "string" ? e.data.site : null;
  deps.db
    .insert(heldNotifications)
    .values(targets.map((t) => ({ id: newId("hld"), userId, targetId: t.id, type: e.type, site, at: deps.now() })))
    .run();
}

/** "Shop (3), Forum, Bank and 2 more" */
function siteList(sites: (string | null)[]): string {
  const counts = new Map<string, number>();
  for (const s of sites) if (s) counts.set(s, (counts.get(s) ?? 0) + 1);
  const sorted = [...counts].sort((a, b) => b[1] - a[1]);
  const shown = sorted.slice(0, 5).map(([s, n]) => (n > 1 ? `${s} (${n})` : s));
  return shown.join(", ") + (sorted.length > 5 ? ` and ${sorted.length - 5} more` : "");
}

/** Sends the summary of every user whose quiet hours are over. Returns the number of notifications sent. */
export async function sendQuietSummaries(deps: Deps): Promise<number> {
  const waiting = deps.db.selectDistinct({ id: heldNotifications.userId }).from(heldNotifications).all();
  const jobs: Promise<unknown>[] = [];
  for (const { id: userId } of waiting) {
    const quiet = quietHoursOf(deps, userId);
    if (inQuietHours(quiet, deps.now())) continue;
    // Removed first: a crash while sending loses a summary rather than sending it again every minute.
    const held = deps.db.delete(heldNotifications).where(eq(heldNotifications.userId, userId)).returning().all();
    if (quiet?.summary === false) continue;
    const targets = deps.db
      .select({ t: notifyTargets })
      .from(notifyTargets)
      .innerJoin(users, eq(users.id, notifyTargets.userId))
      .where(and(eq(notifyTargets.userId, userId), eq(notifyTargets.enabled, true), eq(users.disabled, false)))
      .all();
    for (const { t } of targets) {
      const mine = held.filter((h) => h.targetId === t.id);
      if (!mine.length || t.pausedAt) continue;
      const count = mine.length;
      const what = mine.every((h) => h.type === "message.received") ? "mail" : "notification";
      // The channel's own texts are written for one event: the summary keeps the built-in one.
      const plain = { ...t, titleTemplate: null, bodyTemplate: null };
      jobs.push(
        sendTo(deps, plain, {
          type: "message.received",
          title: `${count} ${what}${count === 1 ? "" : "s"} during quiet hours`,
          body: siteList(mine.map((h) => h.site)) || "Open the app to see them.",
          url: deps.config.APP_URL.replace(/\/$/, "") + "/",
          data: { count },
        }),
      );
    }
  }
  await Promise.all(jobs);
  return jobs.length;
}

/** Does `t` cover mail for this address? Address choice, else its category's, else the channel's scope. */
function routedTo(t: NotifyTarget, addressId: string, categoryId: string | null, override: NotifyOverride | null): boolean {
  if (override && t.kind !== "webhook") return override.mode === "only" && override.target_ids.includes(t.id);
  const scope = parseScope(t.scopeJson);
  if (!scope) return true;
  return (scope.address_ids ?? []).includes(addressId) || (!!categoryId && (scope.category_ids ?? []).includes(categoryId));
}

// Grouping: several "every mail" notifications for one address on one channel within its window become one.
interface Group {
  lastSent: number;
  pending: number;
  last: NotifyEvent | null;
  timer?: ReturnType<typeof setTimeout>;
}
const groupsByDb = new WeakMap<object, Map<string, Group>>();
const groupsOf = (deps: Deps) => groupsByDb.get(deps.db) ?? groupsByDb.set(deps.db, new Map()).get(deps.db)!;

/** True when the event joins a group to be sent later as one summary. */
function absorbed(deps: Deps, t: NotifyTarget, e: NotifyEvent, addressId: string | undefined): boolean {
  if (e.type !== "message.received" || !t.groupSeconds || !addressId || t.kind === "webhook") return false;
  const groups = groupsOf(deps);
  const key = `${t.id}|${addressId}`;
  const now = deps.now();
  const win = t.groupSeconds * 1000;
  const g = groups.get(key);
  if (!g || now - g.lastSent >= win) {
    if (g?.timer) clearTimeout(g.timer);
    groups.set(key, { lastSent: now, pending: 0, last: null });
    return false;
  }
  g.pending++;
  g.last = e;
  if (!g.timer) {
    g.timer = setTimeout(() => void flushGroup(deps, key), Math.max(0, g.lastSent + win - now));
    g.timer.unref?.();
  }
  return true;
}

async function flushGroup(deps: Deps, key: string) {
  const g = groupsOf(deps).get(key);
  if (!g) return;
  if (g.timer) clearTimeout(g.timer);
  g.timer = undefined;
  if (!g.pending || !g.last) return;
  const t = deps.db
    .select()
    .from(notifyTargets)
    .where(eq(notifyTargets.id, key.split("|")[0]!))
    .get();
  const last = g.last;
  const count = g.pending;
  g.pending = 0;
  g.last = null;
  g.lastSent = deps.now();
  if (!t?.enabled || t.pausedAt) return;
  const site = String(last.data?.site ?? "");
  await sendTo(deps, t, {
    ...last,
    title: count === 1 ? `1 more mail for ${site}` : `${count} more mails for ${site}`,
    body: `Latest: ${last.body}`,
    data: { ...last.data, count },
  });
}

/** Sends every pending group now (tests, shutdown). */
export async function flushNotificationGroups(deps: Deps) {
  await Promise.all([...groupsOf(deps).keys()].map((k) => flushGroup(deps, k)));
}

export interface NotifyOptions {
  /** Channels a rule asked for: they get the event even when the address is muted or out of their scope. */
  force?: string[];
}

/**
 * Fan-out of one event to the user's enabled channels. A disabled user gets nothing. Mail events (data.address_id)
 * follow the address / category choice, else each channel's scope; "codes only" channels skip "every mail"; quiet
 * hours hold back everything but codes, leaks and system alerts (summed up when they end, see sendQuietSummaries); close "every mail" notifications are grouped.
 * Webhooks (automation) only follow their own scope.
 */
export function notify(deps: Deps, userId: string, e: NotifyEvent, opts: NotifyOptions = {}): Promise<unknown> {
  const force = new Set(opts.force ?? []);
  const all = deps.db
    .select({ t: notifyTargets })
    .from(notifyTargets)
    .innerJoin(users, eq(users.id, notifyTargets.userId))
    .where(and(eq(notifyTargets.userId, userId), eq(notifyTargets.enabled, true), eq(users.disabled, false)))
    .all()
    .map((r) => r.t)
    .filter((t) => !t.pausedAt);
  const addressId = typeof e.data?.address_id === "string" ? e.data.address_id : undefined;
  let categoryId: string | null = null;
  let override: NotifyOverride | null = null;
  if (addressId) {
    const row = deps.db
      .select({ a: addresses.notifyJson, cat: addresses.categoryId, catNotify: categories.notifyJson })
      .from(addresses)
      .leftJoin(categories, eq(categories.id, addresses.categoryId))
      .where(eq(addresses.id, addressId))
      .get();
    categoryId = row?.cat ?? null;
    override = parseOverride(row?.a) ?? parseOverride(row?.catNotify);
  }
  const quietHours = quietHoursOf(deps, userId);
  const quiet = !QUIET_EXEMPT.has(e.type) && inQuietHours(quietHours, deps.now());
  const wanted = all.filter((t) => {
    if (force.has(t.id)) return true;
    if (!parseList(t.eventsJson).includes(e.type)) return false;
    if (t.codesOnly && e.type === "message.received") return false;
    if (addressId && !routedTo(t, addressId, categoryId, override)) return false;
    return true;
  });
  const held = quiet ? wanted.filter((t) => t.kind !== "webhook") : [];
  if (held.length && quietHours?.summary !== false) hold(deps, userId, held, e);
  const targets = wanted.filter((t) => !held.includes(t));
  const hooks = targets.filter((t) => t.kind === "webhook");
  const others = targets.filter((t) => t.kind !== "webhook" && !absorbed(deps, t, e, addressId));
  return Promise.all([enqueueWebhooks(deps, hooks, e), ...others.map((t) => sendTo(deps, t, e))]);
}

/** Instance problems (failed backup, failed end-to-end probe): every active admin's targets subscribed to system.alert. */
export function notifyAdmins(deps: Deps, e: Omit<NotifyEvent, "type">): Promise<unknown> {
  const admins = deps.db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.role, "admin"), eq(users.disabled, false)))
    .all();
  return Promise.all(admins.map((a) => notify(deps, a.id, { ...e, type: "system.alert" })));
}

/** Turns live address events into address.created / address.deleted notifications (webhooks for automation). */
export function relayAddressEvents(deps: Deps, userId: string, e: AppEvent) {
  if ((e.type !== "address.created" && e.type !== "address.deleted") || !e.address_id) return;
  const link = `${deps.config.APP_URL.replace(/\/$/, "")}/addresses/${e.address_id}`;
  if (e.type === "address.deleted") {
    void notify(deps, userId, {
      type: "address.deleted",
      title: "Address deleted",
      body: `Address ${e.address_id} was deleted.`,
      data: { address_id: e.address_id },
    }).catch(() => {});
    return;
  }
  const row = deps.db
    .select({ a: addresses, domain: domains.name })
    .from(addresses)
    .innerJoin(domains, eq(domains.id, addresses.domainId))
    .where(eq(addresses.id, e.address_id))
    .get();
  if (!row) return;
  const email = `${row.a.localPart}@${row.domain}`;
  void notify(deps, userId, {
    type: "address.created",
    title: `New address for ${row.a.siteName}`,
    body: email,
    url: link,
    data: {
      address_id: row.a.id,
      address: email,
      site: row.a.siteName,
      site_url: row.a.siteUrl,
      label: row.a.label,
      expires_at: row.a.expiresAt,
      auto_created: row.a.label === "auto-created",
    },
  }).catch(() => {});
}
