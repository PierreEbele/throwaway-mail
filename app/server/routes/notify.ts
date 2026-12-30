import { and, asc, desc, eq } from "drizzle-orm";
import { z } from "zod";
import type { ApiRouter } from "../lib/http.js";
import type { Deps } from "../context.js";
import { addresses, categories, notifyTargets, users, webhookDeliveries, type NotifyTarget, type User } from "../db/schema.js";
import { and as andOp, inArray } from "drizzle-orm";
import { LEVELS, TEMPLATE_VARS, targetOptions } from "../services/notify-format.js";
import { parseScope, type QuietHours } from "../services/notify.js";
import { relaySettings } from "../services/replies.js";
import { relayTransport } from "../services/transport.js";
import { newId, randomString } from "../lib/crypto.js";
import { badRequest, notFound } from "../lib/errors.js";
import { parseList } from "../lib/senders.js";
import { NOTIFY_EVENTS, sendTo } from "../services/notify.js";
import { vapidKeys } from "../services/webpush.js";
import { OutboundUrlError, checkOutboundUrl } from "../lib/outbound.js";
import { attempt, deliveryOut, redeliver } from "../services/webhooks.js";

/** Tokens are write-only: only a hint is returned. */
const out = (t: NotifyTarget) => ({
  id: t.id,
  kind: t.kind,
  name: t.name,
  url: t.url,
  chat_id: t.chatId,
  // Web Push: the endpoint identifies the browser, the keys stay on the server.
  has_token: !!t.token,
  secret: t.kind === "webhook" ? t.secret : null,
  events: parseList(t.eventsJson),
  title_template: t.titleTemplate,
  body_template: t.bodyTemplate,
  options: targetOptions(t),
  scope: parseScope(t.scopeJson),
  codes_only: t.codesOnly,
  group_seconds: t.groupSeconds,
  enabled: t.enabled,
  last_ok_at: t.lastOkAt,
  last_error: t.lastError,
  consecutive_failures: t.consecutiveFailures,
  paused_at: t.pausedAt,
  created_at: t.createdAt,
});

function owned(d: Deps, user: User, id: string) {
  const t = d.db
    .select()
    .from(notifyTargets)
    .where(and(eq(notifyTargets.id, id), eq(notifyTargets.userId, user.id)))
    .get();
  if (!t) throw notFound("Notification target");
  return t;
}

async function checkUrl(d: Deps, user: User, url: string | undefined) {
  if (!url) throw badRequest("url is required");
  try {
    // Only admins may point the server at its own network (Home Assistant, a LAN ntfy...).
    await checkOutboundUrl(url, { resolve: d.resolve, allowPrivate: user.role === "admin" });
  } catch (e) {
    if (e instanceof OutboundUrlError)
      throw badRequest(`url: ${e.message}${user.role !== "admin" && /private|local/.test(e.message) ? " (reserved to admins)" : ""}`);
    throw e;
  }
}

const Events = z.array(z.enum(NOTIFY_EVENTS)).min(1);
const Template = z.string().max(500).nullable().optional();
const Options = z
  .object({
    priorities: z.partialRecord(z.enum(NOTIFY_EVENTS), z.enum(LEVELS)).optional(),
    sound: z
      .string()
      .trim()
      .regex(/^[a-z0-9_-]{0,32}$/i, "Sound: a service sound name")
      .optional(),
    tags: z.string().trim().max(100).optional(),
  })
  .optional();
const Scope = z
  .object({ category_ids: z.array(z.string()).max(200).optional(), address_ids: z.array(z.string()).max(1000).optional() })
  .nullable()
  .optional();
const KINDS = ["ntfy", "gotify", "telegram", "webhook", "apprise", "discord", "slack", "pushover", "email"] as const;

/** Every id of a scope must be one of the user's categories / addresses. */
function checkScope(d: Deps, user: User, scope: z.infer<typeof Scope>) {
  if (!scope) return;
  const cats = scope.category_ids ?? [];
  const addrs = scope.address_ids ?? [];
  if (
    cats.length &&
    d.db
      .select({ id: categories.id })
      .from(categories)
      .where(andOp(eq(categories.userId, user.id), inArray(categories.id, cats)))
      .all().length !== new Set(cats).size
  )
    throw badRequest("Unknown category in scope");
  if (
    addrs.length &&
    d.db
      .select({ id: addresses.id })
      .from(addresses)
      .where(andOp(eq(addresses.userId, user.id), inArray(addresses.id, addrs)))
      .all().length !== new Set(addrs).size
  )
    throw badRequest("Unknown address in scope");
}

/** The settings shared by create and update, as columns. */
function columns(b: {
  title_template?: string | null;
  body_template?: string | null;
  options?: z.infer<typeof Options>;
  scope?: z.infer<typeof Scope>;
  codes_only?: boolean;
  group_seconds?: number;
}): Partial<NotifyTarget> {
  const set: Partial<NotifyTarget> = {};
  if (b.title_template !== undefined) set.titleTemplate = b.title_template?.trim() || null;
  if (b.body_template !== undefined) set.bodyTemplate = b.body_template?.trim() || null;
  if (b.options !== undefined) set.optionsJson = JSON.stringify(b.options);
  if (b.scope !== undefined) set.scopeJson = b.scope ? JSON.stringify(b.scope) : null;
  if (b.codes_only !== undefined) set.codesOnly = b.codes_only;
  if (b.group_seconds !== undefined) set.groupSeconds = b.group_seconds;
  return set;
}
const DEFAULT_EVENTS: (typeof NOTIFY_EVENTS)[number][] = [
  "code.received",
  "leak.detected",
  "address.expiring",
  "address.burned",
  "address.rotated",
];

export function registerNotify(r: ApiRouter) {
  // --- Quiet hours ---------------------------------------------------------------------------------
  const Quiet = z.object({
    enabled: z.boolean(),
    start: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "HH:MM"),
    end: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "HH:MM"),
    tz: z
      .string()
      .max(64)
      .refine((tz) => {
        try {
          new Intl.DateTimeFormat("en", { timeZone: tz });
          return true;
        } catch {
          return false;
        }
      }, "Unknown time zone"),
    summary: z.boolean().default(true).describe("When they end, one notification per channel sums up what was held back"),
  });
  r.add({ method: "get", path: "/v1/settings/notifications", summary: "Quiet hours", tags: ["notifications"], auth: "user" }, (c) => {
    const raw = c.get("user")!.quietHoursJson;
    const fallback: QuietHours = { enabled: false, start: "22:00", end: "07:00", tz: process.env.TZ || "UTC", summary: true };
    return c.json({ quiet_hours: raw ? { summary: true, ...(JSON.parse(raw) as QuietHours) } : fallback });
  });
  r.add(
    {
      method: "put",
      path: "/v1/settings/notifications",
      summary: "Set quiet hours",
      description:
        "During quiet hours only codes, leaks, reminders of put-off mail and system alerts are sent (webhooks are not affected).",
      tags: ["notifications"],
      auth: "user",
      body: z.object({ quiet_hours: Quiet }),
    },
    (c, { body }) => {
      const d = c.get("deps");
      d.db
        .update(users)
        .set({ quietHoursJson: JSON.stringify(body.quiet_hours) })
        .where(eq(users.id, c.get("user")!.id))
        .run();
      return c.json({ quiet_hours: body.quiet_hours });
    },
  );

  // --- Per address / category channels -----------------------------------------------------------
  const Override = z.object({ mode: z.enum(["default", "mute", "only"]), target_ids: z.array(z.string()).max(50).optional() });
  const overrideJson = (d: Deps, user: User, b: z.infer<typeof Override>) => {
    if (b.mode === "default") return null;
    if (b.mode === "mute") return JSON.stringify({ mode: "mute" });
    const ids = [...new Set(b.target_ids ?? [])];
    if (!ids.length) throw badRequest("Choose at least one channel, or mute");
    for (const id of ids) owned(d, user, id);
    return JSON.stringify({ mode: "only", target_ids: ids });
  };
  for (const [kind, table] of [
    ["addresses", addresses],
    ["categories", categories],
  ] as const) {
    r.add(
      {
        method: "put",
        path: `/v1/${kind}/:id/notify`,
        summary:
          kind === "addresses"
            ? "Choose the notification channels of an address"
            : "Choose the notification channels of a category's addresses",
        description:
          "mode: default (follow the category, then each channel's scope), mute (no notification) or only (just target_ids). An address's choice wins over its category's; a rule's notify action wins over both.",
        tags: ["notifications"],
        auth: "user",
        body: Override,
      },
      (c, { body }) => {
        const d = c.get("deps");
        const user = c.get("user")!;
        const id = c.req.param("id")!;
        const row = d.db
          .select({ id: table.id })
          .from(table)
          .where(andOp(eq(table.id, id), eq(table.userId, user.id)))
          .get();
        if (!row) throw notFound(kind === "addresses" ? "Address" : "Category");
        const json = overrideJson(d, user, body);
        d.db.update(table).set({ notifyJson: json }).where(eq(table.id, id)).run();
        d.bus.publish(user.id, kind === "addresses" ? { type: "address.updated", address_id: id } : { type: "category.changed" });
        return c.json({ notify: json ? JSON.parse(json) : { mode: "default" } });
      },
    );
  }

  r.add(
    { method: "get", path: "/v1/notify-targets", summary: "List own notification targets", tags: ["notifications"], auth: "user" },
    (c) => {
      const d = c.get("deps");
      return c.json({
        targets: d.db
          .select()
          .from(notifyTargets)
          .where(eq(notifyTargets.userId, c.get("user")!.id))
          .orderBy(asc(notifyTargets.createdAt))
          .all()
          .map(out),
      });
    },
  );

  r.add(
    {
      method: "post",
      path: "/v1/notify-targets",
      summary: "Add a notification channel (ntfy, Gotify, Telegram, Pushover, Discord, Slack, Apprise, e-mail or signed webhook)",
      description:
        "Webhooks are POSTed as JSON with x-tm-timestamp and x-tm-signature = hex HMAC-SHA256(secret, `${timestamp}.${body}`). " +
        "Pushover: token = application token, chat_id = user key. Apprise: url = the apprise-api /notify endpoint, chat_id = tags, token = service URLs (stateless). " +
        "E-mail: url = the recipient address (needs SMTP_RELAY_URL or OUTBOUND_TRANSPORT=cloudflare). " +
        `Templates may use {${TEMPLATE_VARS.join("}, {")}}. scope limits the channel to some categories / addresses; codes_only drops "every mail"; group_seconds merges close mails of one address (0: off).`,
      tags: ["notifications"],
      auth: "user",
      body: z.object({
        kind: z.enum(KINDS),
        name: z.string().trim().min(1).max(80),
        url: z.string().trim().max(500).optional(),
        token: z.string().trim().max(1000).optional(),
        chat_id: z.string().trim().max(200).optional(),
        events: Events.default(DEFAULT_EVENTS),
        title_template: Template,
        body_template: Template,
        options: Options,
        scope: Scope,
        codes_only: z.boolean().optional(),
        group_seconds: z.number().int().min(0).max(3600).optional(),
      }),
    },
    async (c, { body }) => {
      const d = c.get("deps");
      const user = c.get("user")!;
      if (body.kind === "telegram") {
        if (!body.token || !body.chat_id) throw badRequest("Telegram needs a bot token and a chat_id");
      } else if (body.kind === "pushover") {
        if (!body.token || !body.chat_id) throw badRequest("Pushover needs an application token and a user key");
      } else if (body.kind === "email") {
        if (!body.url || !z.email().safeParse(body.url).success) throw badRequest("E-mail needs a recipient address");
        if (!relayTransport(d, relaySettings(d.config.SMTP_RELAY_URL)))
          throw badRequest(
            "E-mail notifications need an outbound transport: an admin must set SMTP_RELAY_URL or OUTBOUND_TRANSPORT=cloudflare",
          );
      } else await checkUrl(d, user, body.url);
      if (body.kind === "gotify" && !body.token) throw badRequest("Gotify needs an application token");
      checkScope(d, user, body.scope);
      const row = {
        id: newId("ntf"),
        userId: user.id,
        kind: body.kind,
        name: body.name,
        url: body.kind === "telegram" || body.kind === "pushover" ? null : body.url!,
        token: body.token || null,
        chatId: body.chat_id || null,
        secret: body.kind === "webhook" ? randomString(32) : null,
        eventsJson: JSON.stringify(body.events),
        ...columns(body),
        createdAt: d.now(),
      };
      d.db.insert(notifyTargets).values(row).run();
      return c.json({ target: out(owned(d, user, row.id)) }, 201);
    },
  );

  r.add(
    {
      method: "get",
      path: "/v1/push/vapid-key",
      summary: "Public VAPID key for Web Push subscriptions",
      tags: ["notifications"],
      auth: "user",
    },
    (c) => c.json({ public_key: vapidKeys(c.get("deps")).publicKey }),
  );

  r.add(
    {
      method: "post",
      path: "/v1/push/subscriptions",
      summary: "Register this browser for Web Push notifications",
      description:
        "Body: the browser's PushSubscription (endpoint and keys). Creates a `webpush` notification target, or updates the one with the same endpoint.",
      tags: ["notifications"],
      auth: "user",
      body: z.object({
        endpoint: z.string().trim().url().max(1000),
        keys: z.object({ p256dh: z.string().min(16).max(200), auth: z.string().min(8).max(100) }),
        name: z.string().trim().min(1).max(80).default("This browser"),
        events: Events.default(DEFAULT_EVENTS),
      }),
    },
    async (c, { body }) => {
      const d = c.get("deps");
      const user = c.get("user")!;
      if (!body.endpoint.startsWith("https://")) throw badRequest("endpoint must be an https:// URL");
      try {
        // Push services are public hosts; never let a subscription point the server at its own network.
        await checkOutboundUrl(body.endpoint, { resolve: d.resolve, allowPrivate: false });
      } catch (e) {
        if (e instanceof OutboundUrlError) throw badRequest(`endpoint: ${e.message}`);
        throw e;
      }
      const token = JSON.stringify(body.keys);
      const existing = d.db
        .select()
        .from(notifyTargets)
        .where(and(eq(notifyTargets.userId, user.id), eq(notifyTargets.kind, "webpush"), eq(notifyTargets.url, body.endpoint)))
        .get();
      if (existing) {
        d.db.update(notifyTargets).set({ token, enabled: true, lastError: null }).where(eq(notifyTargets.id, existing.id)).run();
        return c.json({ target: out(owned(d, user, existing.id)) });
      }
      const id = newId("ntf");
      d.db
        .insert(notifyTargets)
        .values({
          id,
          userId: user.id,
          kind: "webpush",
          name: body.name,
          url: body.endpoint,
          token,
          eventsJson: JSON.stringify(body.events),
          createdAt: d.now(),
        })
        .run();
      return c.json({ target: out(owned(d, user, id)) }, 201);
    },
  );

  r.add(
    {
      method: "patch",
      path: "/v1/notify-targets/:id",
      summary: "Update a notification target",
      tags: ["notifications"],
      auth: "user",
      body: z.object({
        name: z.string().trim().min(1).max(80).optional(),
        url: z.string().trim().max(500).optional(),
        token: z.string().trim().max(1000).optional(),
        chat_id: z.string().trim().max(200).optional(),
        events: Events.optional(),
        enabled: z.boolean().optional(),
        title_template: Template,
        body_template: Template,
        options: Options,
        scope: Scope,
        codes_only: z.boolean().optional(),
        group_seconds: z.number().int().min(0).max(3600).optional(),
      }),
    },
    async (c, { body }) => {
      const d = c.get("deps");
      const user = c.get("user")!;
      const t = owned(d, user, c.req.param("id")!);
      const urlEditable = t.kind !== "telegram" && t.kind !== "webpush" && t.kind !== "pushover";
      if (body.url !== undefined && urlEditable) {
        if (t.kind === "email") {
          if (!z.email().safeParse(body.url).success) throw badRequest("E-mail needs a recipient address");
        } else await checkUrl(d, user, body.url);
      }
      checkScope(d, user, body.scope);
      const set: Partial<NotifyTarget> = columns(body);
      if (body.name !== undefined) set.name = body.name;
      if (body.url !== undefined && urlEditable) set.url = body.url;
      if (body.token && t.kind !== "webpush") set.token = body.token;
      if (body.chat_id !== undefined) set.chatId = body.chat_id || null;
      if (body.events) set.eventsJson = JSON.stringify(body.events);
      if (body.enabled !== undefined) set.enabled = body.enabled;
      // Enabling again also resumes a webhook paused after repeated failures.
      if (body.enabled) Object.assign(set, { pausedAt: null, consecutiveFailures: 0 });
      if (Object.keys(set).length) d.db.update(notifyTargets).set(set).where(eq(notifyTargets.id, t.id)).run();
      return c.json({ target: out(owned(d, user, t.id)) });
    },
  );

  r.add(
    { method: "delete", path: "/v1/notify-targets/:id", summary: "Remove a notification target", tags: ["notifications"], auth: "user" },
    (c) => {
      const d = c.get("deps");
      const t = owned(d, c.get("user")!, c.req.param("id")!);
      d.db.delete(notifyTargets).where(eq(notifyTargets.id, t.id)).run();
      return c.json({ ok: true });
    },
  );

  r.add(
    { method: "post", path: "/v1/notify-targets/:id/test", summary: "Send a test notification", tags: ["notifications"], auth: "user" },
    async (c) => {
      const d = c.get("deps");
      const t = owned(d, c.get("user")!, c.req.param("id")!);
      const res = await sendTo(d, t, {
        type: "code.received",
        title: "Throwaway Mail test",
        body: "Code 123456 for example.com (test)",
        url: d.config.APP_URL,
        data: { test: true },
      });
      return c.json(res);
    },
  );

  r.add(
    {
      method: "get",
      path: "/v1/notify-targets/:id/deliveries",
      summary: "Recent deliveries of a webhook (kept 14 days, newest first)",
      tags: ["notifications"],
      auth: "user",
      query: z.object({ limit: z.coerce.number().int().min(1).max(200).default(50) }),
    },
    (c, { query }) => {
      const d = c.get("deps");
      const t = owned(d, c.get("user")!, c.req.param("id")!);
      const rows = d.db
        .select()
        .from(webhookDeliveries)
        .where(eq(webhookDeliveries.targetId, t.id))
        .orderBy(desc(webhookDeliveries.createdAt))
        .limit(query.limit)
        .all();
      return c.json({ deliveries: rows.map(deliveryOut) });
    },
  );

  r.add(
    {
      method: "post",
      path: "/v1/notify-targets/:id/deliveries/:did/resend",
      summary: "Send a delivery again (same event id and body, new signature)",
      tags: ["notifications"],
      auth: "user",
    },
    async (c) => {
      const d = c.get("deps");
      const t = owned(d, c.get("user")!, c.req.param("id")!);
      const old = d.db
        .select()
        .from(webhookDeliveries)
        .where(and(eq(webhookDeliveries.id, c.req.param("did")!), eq(webhookDeliveries.targetId, t.id)))
        .get();
      if (!old) throw notFound("Delivery");
      const row = redeliver(d, old);
      const res = await attempt(d, row.id);
      const now = d.db.select().from(webhookDeliveries).where(eq(webhookDeliveries.id, row.id)).get()!;
      return c.json({
        ok: res?.ok ?? false,
        error: res?.error ?? (res ? undefined : "target paused or disabled"),
        delivery: deliveryOut(now),
      });
    },
  );

  r.add(
    {
      method: "post",
      path: "/v1/notify-targets/:id/resume",
      summary: "Resume a webhook paused after repeated failures (pending deliveries are retried)",
      tags: ["notifications"],
      auth: "user",
    },
    (c) => {
      const d = c.get("deps");
      const t = owned(d, c.get("user")!, c.req.param("id")!);
      d.db.update(notifyTargets).set({ pausedAt: null, consecutiveFailures: 0, enabled: true }).where(eq(notifyTargets.id, t.id)).run();
      return c.json({ target: out(owned(d, c.get("user")!, t.id)) });
    },
  );
}
