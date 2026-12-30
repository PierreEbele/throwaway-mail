import { and, asc, desc, eq, inArray, lt, sql } from "drizzle-orm";
import { z } from "zod";
import type { Ctx, ApiRouter } from "../lib/http.js";
import { clientIp } from "../lib/http.js";
import type { Deps } from "../context.js";
import {
  addresses,
  categories,
  domains,
  messages,
  shareAddresses,
  shareSubscriptions,
  shares,
  shareVisits,
  users,
  type ExtractedItem,
  type Message,
  type Share,
} from "../db/schema.js";
import { hmacHex, newId, randomString, randomToken, safeEqual } from "../lib/crypto.js";
import { badRequest, HttpError, notFound } from "../lib/errors.js";
import { hashPassword, verifyAgainstDummy, verifyPassword } from "../auth/passwords.js";
import { RateLimiter } from "../auth/ratelimit.js";
import { ownedCategory } from "../services/categories.js";
import { itemsFor, ownedAddress } from "../services/addresses.js";
import { itemsOut } from "../services/serialize.js";
import { audit } from "../services/audit.js";
import {
  recordVisit,
  shareClosesAt,
  shareIsLive,
  SHARING_STATE_KEY,
  sharingEnabled,
  visibleTo,
  visitTotals,
} from "../services/share-access.js";
import { setState } from "../services/state.js";
import { vapidKeys } from "../services/webpush.js";
import { OutboundUrlError, checkOutboundUrl } from "../lib/outbound.js";
import { textPreview } from "../lib/preview.js";
import { appUrl } from "../lib/links.js";

/** Push subscriptions a share accepts (one per visitor browser). */
const MAX_SUBSCRIPTIONS = 200;

/** How long an unlocked visitor stays in before typing the password again. */
export const SHARE_KEY_TTL_MS = 12 * 3600_000;
const TOKEN_LEN = 32;
const MAX_ADDRESSES = 500;

function requireSharing(d: Deps) {
  if (!sharingEnabled(d)) throw new HttpError(403, "sharing_disabled", "Sharing is turned off on this server");
}

const sharePassword = z.string().min(6, "Password must be at least 6 characters").max(200);

function shareOut(d: Deps, s: Share) {
  const ids =
    s.categoryId || s.domainId
      ? null
      : d.db
          .select({ id: shareAddresses.addressId })
          .from(shareAddresses)
          .where(eq(shareAddresses.shareId, s.id))
          .all()
          .map((r) => r.id);
  return {
    id: s.id,
    name: s.name,
    token: s.token,
    url: `${appUrl(d)}/s#${s.token}`,
    category_id: s.categoryId,
    domain_id: s.domainId,
    domain: s.domainId ? (d.db.select({ name: domains.name }).from(domains).where(eq(domains.id, s.domainId)).get()?.name ?? null) : null,
    address_ids: ids,
    has_password: !!s.passwordHash,
    codes_only: s.codesOnly,
    single_use: s.singleUseSince !== null,
    /** Single-use: when its code arrived. */
    used_at: s.usedAt,
    /** When the link stops working: expires_at, or 15 minutes after a single-use share got its code. */
    closes_at: shareClosesAt(s),
    visits: visitTotals(d, s.id),
    expires_at: s.expiresAt,
    created_at: s.createdAt,
    subscribers: d.db
      .select({ n: sql<number>`count(*)` })
      .from(shareSubscriptions)
      .where(eq(shareSubscriptions.shareId, s.id))
      .get()!.n,
  };
}

function ownedShare(d: Deps, userId: string, id: string) {
  const s = d.db
    .select()
    .from(shares)
    .where(and(eq(shares.id, id), eq(shares.userId, userId)))
    .get();
  if (!s) throw notFound("Share");
  return s;
}

/** Address ids of the owner's addresses a share covers right now (an address handed to another user drops out). */
function sharedAddressIds(d: Deps, s: Share): string[] {
  const conds = [eq(addresses.userId, s.userId), eq(addresses.isUnassigned, false)];
  if (s.categoryId || s.domainId) {
    return d.db
      .select({ id: addresses.id })
      .from(addresses)
      .where(and(...conds, s.domainId ? eq(addresses.domainId, s.domainId) : eq(addresses.categoryId, s.categoryId!)))
      .all()
      .map((r) => r.id);
  }
  return d.db
    .select({ id: addresses.id })
    .from(shareAddresses)
    .innerJoin(addresses, eq(addresses.id, shareAddresses.addressId))
    .where(and(...conds, eq(shareAddresses.shareId, s.id)))
    .all()
    .map((r) => r.id);
}

const expiryFrom = (d: Deps, days: number | null | undefined) => (days ? d.now() + days * 86_400_000 : null);

/** The fields a visitor sees: no headers, envelope, forwarding target or rule details of the owner. */
function visitorSummary(s: Share, m: Message, items: ExtractedItem[]) {
  const ex = itemsOut(items);
  // Codes only: who sent it, when, and the code. The subject may say more than the owner wants to share.
  if (s.codesOnly)
    return {
      id: m.id,
      address_id: m.addressId,
      from: m.fromAddr,
      from_name: m.fromName,
      subject: null,
      received_at: m.receivedAt,
      preview: "",
      code: ex.code?.value ?? null,
      attachments: [],
      auth_warning: m.authWarning,
    };
  return {
    id: m.id,
    address_id: m.addressId,
    from: m.fromAddr,
    from_name: m.fromName,
    subject: m.subject,
    received_at: m.receivedAt,
    preview: textPreview(m.text, 160),
    code: ex.code?.value ?? null,
    attachments: m.attachmentsJson
      ? (JSON.parse(m.attachmentsJson) as Array<{ filename: string | null; mime_type: string; size: number }>).map((a) => ({
          filename: a.filename,
          mime_type: a.mime_type,
          size: a.size,
        }))
      : [],
    auth_warning: m.authWarning,
  };
}

export function registerShares(r: ApiRouter) {
  // --- Owner side --------------------------------------------------------------------------------
  r.add({ method: "get", path: "/v1/shares", summary: "List own shares", tags: ["shares"], auth: "user" }, (c) => {
    const d = c.get("deps");
    const rows = d.db
      .select()
      .from(shares)
      .where(eq(shares.userId, c.get("user")!.id))
      .orderBy(desc(shares.createdAt))
      .all();
    return c.json({ enabled: sharingEnabled(d), shares: rows.map((s) => shareOut(d, s)) });
  });

  r.add(
    {
      method: "put",
      path: "/v1/admin/sharing",
      summary: "Turn sharing on or off for the whole server",
      description:
        "Off, no share can be created or changed and every share link answers 404; shares are kept and work again once turned back on.",
      tags: ["admin", "shares"],
      auth: "admin",
      body: z.object({ enabled: z.boolean() }),
    },
    (c, { body }) => {
      const d = c.get("deps");
      setState(d, SHARING_STATE_KEY, { enabled: body.enabled });
      audit(d, c.get("user")!.id, body.enabled ? "sharing.enable" : "sharing.disable", null);
      return c.json({ enabled: body.enabled });
    },
  );

  r.add(
    {
      method: "post",
      path: "/v1/shares",
      summary: "Share addresses, a category or a whole domain through a secret link, optionally with a password",
      description:
        'Visitors need no account (their IP and user agent are logged). They read the mail (archived and quarantined mail left out) but cannot change anything. A category share follows the category: addresses moved in or out are shared or unshared. A domain share covers every address you have on the domain, including those created later (never other users\' addresses, nor the "To sort" box).',
      tags: ["shares"],
      auth: "user",
      body: z
        .object({
          name: z.string().trim().max(100).nullable().optional(),
          address_ids: z.array(z.string()).min(1).max(MAX_ADDRESSES).optional(),
          category_id: z.string().optional(),
          domain_id: z.string().optional().describe("Every address you have on this domain, now and later"),
          password: sharePassword.nullable().optional(),
          expires_in_days: z.number().int().min(1).max(3650).nullable().optional(),
          codes_only: z.boolean().default(false).describe("Visitors get the verification codes, not the mail"),
          single_use: z
            .boolean()
            .default(false)
            .describe("Only mail received from now on is shown, and the link closes 15 minutes after the first code"),
        })
        .refine((b) => [b.address_ids, b.category_id, b.domain_id].filter(Boolean).length === 1, {
          message: "Give one of address_ids, category_id or domain_id",
        }),
    },
    async (c, { body }) => {
      const d = c.get("deps");
      requireSharing(d);
      const user = c.get("user")!;
      const ids = [...new Set(body.address_ids ?? [])];
      for (const id of ids) ownedAddress(d, user, id);
      if (body.category_id) ownedCategory(d, user, body.category_id);
      if (body.domain_id && !d.db.select({ id: domains.id }).from(domains).where(eq(domains.id, body.domain_id)).get())
        throw notFound("Domain");
      const s: Share = {
        id: newId("shr"),
        userId: user.id,
        token: randomString(TOKEN_LEN),
        name: body.name || null,
        categoryId: body.category_id ?? null,
        domainId: body.domain_id ?? null,
        passwordHash: body.password ? await hashPassword(body.password) : null,
        keySecret: randomToken(),
        codesOnly: body.codes_only,
        singleUseSince: body.single_use ? d.now() : null,
        usedAt: null,
        expiresAt: expiryFrom(d, body.expires_in_days),
        createdAt: d.now(),
      };
      d.db.transaction((tx) => {
        tx.insert(shares).values(s).run();
        if (ids.length)
          tx.insert(shareAddresses)
            .values(ids.map((addressId) => ({ shareId: s.id, addressId })))
            .run();
      });
      audit(d, user.id, "share.create", s.id, {
        addresses: ids.length || null,
        category: s.categoryId,
        domain: s.domainId,
        password: !!s.passwordHash,
      });
      return c.json({ share: shareOut(d, s) }, 201);
    },
  );

  r.add(
    {
      method: "patch",
      path: "/v1/shares/:id",
      summary: "Rename a share, change its addresses, password or expiry, or give it a new link",
      description: "A new password (or removing it) and a new link both sign out every visitor.",
      tags: ["shares"],
      auth: "user",
      body: z.object({
        name: z.string().trim().max(100).nullable().optional(),
        address_ids: z.array(z.string()).min(1).max(MAX_ADDRESSES).optional(),
        password: sharePassword.nullable().optional(),
        expires_in_days: z.number().int().min(1).max(3650).nullable().optional(),
        codes_only: z.boolean().optional(),
        single_use: z.boolean().optional().describe("true also reopens a used single-use share, for one more code"),
        new_link: z.boolean().optional(),
      }),
    },
    async (c, { body }) => {
      const d = c.get("deps");
      requireSharing(d);
      const user = c.get("user")!;
      const s = ownedShare(d, user.id, c.req.param("id")!);
      if (body.address_ids && (s.categoryId || s.domainId))
        throw badRequest("This share follows a category or a domain; its addresses cannot be listed");
      const ids = body.address_ids ? [...new Set(body.address_ids)] : null;
      for (const id of ids ?? []) ownedAddress(d, user, id);
      const set: Partial<Share> = {};
      if (body.name !== undefined) set.name = body.name || null;
      if (body.expires_in_days !== undefined) set.expiresAt = expiryFrom(d, body.expires_in_days);
      if (body.password !== undefined) set.passwordHash = body.password ? await hashPassword(body.password) : null;
      if (body.codes_only !== undefined) set.codesOnly = body.codes_only;
      if (body.single_use !== undefined) {
        set.singleUseSince = body.single_use ? d.now() : null;
        set.usedAt = null;
      }
      if (body.new_link) set.token = randomString(TOKEN_LEN);
      if (body.password !== undefined || body.new_link) set.keySecret = randomToken();
      d.db.transaction((tx) => {
        if (Object.keys(set).length) tx.update(shares).set(set).where(eq(shares.id, s.id)).run();
        // A new link or password ends the visitors' push subscriptions too (their notifications would carry the link).
        if (body.password !== undefined || body.new_link) tx.delete(shareSubscriptions).where(eq(shareSubscriptions.shareId, s.id)).run();
        if (ids) {
          tx.delete(shareAddresses).where(eq(shareAddresses.shareId, s.id)).run();
          tx.insert(shareAddresses)
            .values(ids.map((addressId) => ({ shareId: s.id, addressId })))
            .run();
        }
      });
      if (body.password !== undefined || body.new_link) audit(d, user.id, "share.secret_changed", s.id);
      return c.json({ share: shareOut(d, d.db.select().from(shares).where(eq(shares.id, s.id)).get()!) });
    },
  );

  r.add({ method: "delete", path: "/v1/shares/:id", summary: "Stop a share", tags: ["shares"], auth: "user" }, (c) => {
    const d = c.get("deps");
    const user = c.get("user")!;
    const s = ownedShare(d, user.id, c.req.param("id")!);
    d.db.delete(shares).where(eq(shares.id, s.id)).run();
    audit(d, user.id, "share.delete", s.id);
    return c.json({ ok: true });
  });

  r.add(
    {
      method: "get",
      path: "/v1/shares/:id/visits",
      summary: "Who opened a share and when, newest first",
      description: "Kept 90 days, at most the last 200. Reopening the page in the same tab within 12 hours is not a new visit.",
      tags: ["shares"],
      auth: "user",
      query: z.object({ limit: z.coerce.number().int().min(1).max(200).default(100) }),
    },
    (c, { query }) => {
      const d = c.get("deps");
      const s = ownedShare(d, c.get("user")!.id, c.req.param("id")!);
      const rows = d.db
        .select()
        .from(shareVisits)
        .where(eq(shareVisits.shareId, s.id))
        .orderBy(desc(shareVisits.at))
        .limit(query.limit)
        .all();
      return c.json({ visits: rows.map((v) => ({ id: v.id, at: v.at, outcome: v.outcome, ip: v.ip, user_agent: v.userAgent })) });
    },
  );

  // --- Visitor side (no account, visits logged) ----------------------------------------------------
  // Reads per share, so one visitor cannot flood the server through a leaked link.
  const reads = new RateLimiter(240);

  /** The live share of a token; unknown, expired and disabled-owner shares all look the same. */
  const liveShare = (c: Ctx, token: string | undefined) => {
    const d = c.get("deps");
    // Turned off: indistinguishable from an unknown link.
    if (!sharingEnabled(d) || !token || !/^[a-z0-9]{32}$/.test(token)) throw notFound("Share");
    const row = d.db
      .select({ s: shares })
      .from(shares)
      .innerJoin(users, eq(users.id, shares.userId))
      .where(and(eq(shares.token, token), eq(users.disabled, false)))
      .get();
    if (!row || !shareIsLive(row.s, d.now())) throw notFound("Share");
    return row.s;
  };

  const visitorOf = (c: Ctx) => ({ ip: clientIp(c), userAgent: c.req.header("user-agent") ?? null });

  const keyFor = (s: Share, exp: number) => `${exp}.${hmacHex(s.keySecret, s.id, ".", String(exp))}`;

  /** Share of the request's X-Share-Token, checked against its X-Share-Key when it has a password. */
  const visitorShare = (c: Ctx) => {
    const d = c.get("deps");
    const s = liveShare(c, c.req.header("x-share-token"));
    const hit = reads.hit(s.id);
    if (!hit.ok) {
      c.header("retry-after", String(hit.retryAfter));
      throw new HttpError(429, "rate_limited", `Too many requests, retry in ${hit.retryAfter}s`);
    }
    const key = c.req.header("x-share-key") ?? "";
    const exp = Number(key.split(".")[0]);
    if (!Number.isInteger(exp) || exp <= d.now() || !safeEqual(key, keyFor(s, exp))) {
      if (s.passwordHash) throw new HttpError(401, "password_required", "This share is protected by a password");
      // Read straight from the link, without /shared/unlock: still a visit.
      recordVisit(d, s, visitorOf(c), "ok", true);
    }
    c.header("cache-control", "no-store");
    c.header("x-robots-tag", "noindex, nofollow");
    return s;
  };

  r.add(
    {
      method: "post",
      path: "/shared/unlock",
      summary: "Open a share (visitor): returns a key to send as X-Share-Key, with X-Share-Token, to the other /shared routes",
      description: "Without a password, or with a wrong one, a protected share answers 401 password_required / wrong_password.",
      tags: ["shares"],
      auth: "none",
      body: z.object({ token: z.string().max(64), password: z.string().max(200).optional() }),
    },
    async (c, { body }) => {
      const d = c.get("deps");
      c.header("cache-control", "no-store");
      // Per-IP budget.
      const wait = d.authLimits.ip.hit(`share:${clientIp(c)}`, d.now());
      if (wait) {
        c.header("retry-after", String(wait));
        throw new HttpError(429, "rate_limited", `Too many attempts, retry in ${wait}s`);
      }
      const s = liveShare(c, body.token);
      // Which share was opened, by whom: the request log alone has neither (the token is not in the URL).
      const logOpen = (outcome: "ok" | "wrong_password") => {
        const v = visitorOf(c);
        d.logger.info("share open", { share_id: s.id, user_id: s.userId, outcome, ip: v.ip, ua: v.userAgent });
        recordVisit(d, s, v, outcome);
      };
      const exp = d.now() + SHARE_KEY_TTL_MS;
      if (!s.passwordHash) {
        logOpen("ok");
        return c.json({ key: keyFor(s, exp), expires_at: exp });
      }
      if (!body.password) {
        await verifyAgainstDummy("");
        throw new HttpError(401, "password_required", "This share is protected by a password");
      }
      const lock = `share:${s.id}`;
      const locked = d.authLimits.account.retryAfter(lock, d.now());
      if (locked) {
        c.header("retry-after", String(locked));
        throw new HttpError(429, "rate_limited", `Too many wrong passwords, retry in ${locked}s`);
      }
      if (!(await verifyPassword(body.password, s.passwordHash))) {
        d.authLimits.account.record(lock, d.now());
        logOpen("wrong_password");
        throw new HttpError(401, "wrong_password", "Wrong password");
      }
      logOpen("ok");
      return c.json({ key: keyFor(s, exp), expires_at: exp });
    },
  );

  r.add(
    {
      method: "get",
      path: "/shared/inbox",
      summary: "Shared addresses with their message counts (visitor)",
      tags: ["shares"],
      auth: "none",
    },
    (c) => {
      const d = c.get("deps");
      const s = visitorShare(c);
      const ids = sharedAddressIds(d, s);
      const rows = ids.length
        ? d.db
            .select({ a: addresses, domain: domains.name })
            .from(addresses)
            .innerJoin(domains, eq(domains.id, addresses.domainId))
            .where(inArray(addresses.id, ids))
            .orderBy(desc(sql`coalesce(${addresses.lastMessageAt}, ${addresses.createdAt})`))
            .all()
        : [];
      const counts = new Map(
        ids.length
          ? d.db
              .select({ id: messages.addressId, n: sql<number>`count(*)` })
              .from(messages)
              .where(and(inArray(messages.addressId, ids), ...visibleTo(s)))
              .groupBy(messages.addressId)
              .all()
              .map((x) => [x.id, x.n])
          : [],
      );
      const category = s.categoryId
        ? d.db.select({ name: categories.name }).from(categories).where(eq(categories.id, s.categoryId)).get()
        : null;
      return c.json({
        name: s.name ?? category?.name ?? rows.find((x) => x.a.domainId === s.domainId)?.domain ?? null,
        expires_at: shareClosesAt(s),
        codes_only: s.codesOnly,
        single_use: s.singleUseSince !== null,
        addresses: rows
          .sort((x, y) => (y.a.pinned ? 1 : 0) - (x.a.pinned ? 1 : 0))
          .map(({ a, domain }) => ({
            id: a.id,
            email: `${a.localPart}@${domain}`,
            site_name: a.siteName,
            status: a.status,
            message_count: counts.get(a.id) ?? 0,
            last_message_at: a.lastMessageAt,
          })),
      });
    },
  );

  const sharedMessage = (c: Ctx) => {
    const d = c.get("deps");
    const s = visitorShare(c);
    const m = d.db
      .select()
      .from(messages)
      .where(and(eq(messages.id, c.req.param("id")!), ...visibleTo(s)))
      .get();
    if (!m || !sharedAddressIds(d, s).includes(m.addressId)) throw notFound("Message");
    return { s, m };
  };

  r.add(
    {
      method: "get",
      path: "/shared/messages",
      summary: "Messages of the shared addresses, newest first (visitor)",
      description: "address_id narrows to one shared address; before (epoch ms) pages back.",
      tags: ["shares"],
      auth: "none",
      query: z.object({
        address_id: z.string().optional(),
        before: z.coerce.number().int().optional(),
        limit: z.coerce.number().int().min(1).max(200).default(50),
      }),
    },
    (c, { query }) => {
      const d = c.get("deps");
      const s = visitorShare(c);
      let ids = sharedAddressIds(d, s);
      if (query.address_id) {
        if (!ids.includes(query.address_id)) throw notFound("Address");
        ids = [query.address_id];
      }
      if (!ids.length) return c.json({ messages: [] });
      const conds = [inArray(messages.addressId, ids), ...visibleTo(s)];
      if (query.before) conds.push(lt(messages.receivedAt, query.before));
      const rows = d.db
        .select()
        .from(messages)
        .where(and(...conds))
        .orderBy(desc(messages.receivedAt), asc(messages.id))
        .limit(query.limit)
        .all();
      const items = itemsFor(
        d,
        rows.map((m) => m.id),
      );
      return c.json({ messages: rows.map((m) => visitorSummary(s, m, items.get(m.id) ?? [])) });
    },
  );

  r.add({ method: "get", path: "/shared/messages/:id", summary: "One shared message (visitor)", tags: ["shares"], auth: "none" }, (c) => {
    const d = c.get("deps");
    const { s, m } = sharedMessage(c);
    const items = itemsFor(d, [m.id]).get(m.id) ?? [];
    const ex = itemsOut(items);
    return c.json({
      message: {
        ...visitorSummary(s, m, items),
        text: s.codesOnly ? null : m.text,
        html: s.codesOnly ? null : m.html,
        extracted: s.codesOnly
          ? { code: ex.code && { value: ex.code.value }, alternatives: [], links: [] }
          : { code: ex.code, alternatives: ex.alternatives, links: ex.links.map((l) => ({ url: l.url, label: l.label })) },
      },
    });
  });

  // --- Visitor push notifications (no account: the browser's push subscription is the only identity) ---------
  const Sub = z.object({
    endpoint: z.string().trim().url().max(1000),
    keys: z.object({ p256dh: z.string().min(16).max(200), auth: z.string().min(8).max(100) }),
    mode: z.enum(["all", "codes"]).default("all"),
    address_ids: z.array(z.string()).max(500).nullable().optional(),
  });

  r.add(
    {
      method: "get",
      path: "/shared/push/key",
      summary: "Public VAPID key for a visitor's push subscription",
      tags: ["shares"],
      auth: "none",
    },
    (c) => {
      visitorShare(c);
      return c.json({ public_key: vapidKeys(c.get("deps")).publicKey });
    },
  );

  r.add(
    {
      method: "post",
      path: "/shared/push",
      summary: "Tell this browser about new mail in the share (visitor)",
      description:
        "mode: all mail or only mail with a code; address_ids: only some of the shared addresses (null: all). Same endpoint again updates the choice.",
      tags: ["shares"],
      auth: "none",
      body: Sub,
    },
    async (c, { body }) => {
      const d = c.get("deps");
      const s = visitorShare(c);
      if (!body.endpoint.startsWith("https://")) throw badRequest("endpoint must be an https:// URL");
      try {
        await checkOutboundUrl(body.endpoint, { resolve: d.resolve, allowPrivate: false });
      } catch (e) {
        if (e instanceof OutboundUrlError) throw badRequest(`endpoint: ${e.message}`);
        throw e;
      }
      const shared = sharedAddressIds(d, s);
      const only = body.address_ids ? [...new Set(body.address_ids)] : null;
      if (only && (!only.length || only.some((id) => !shared.includes(id)))) throw badRequest("Choose addresses of this share");
      const values = {
        p256dh: body.keys.p256dh,
        auth: body.keys.auth,
        mode: body.mode,
        addressIdsJson: only ? JSON.stringify(only) : null,
      };
      const existing = d.db
        .select({ id: shareSubscriptions.id })
        .from(shareSubscriptions)
        .where(and(eq(shareSubscriptions.shareId, s.id), eq(shareSubscriptions.endpoint, body.endpoint)))
        .get();
      if (existing) d.db.update(shareSubscriptions).set(values).where(eq(shareSubscriptions.id, existing.id)).run();
      else {
        const count = d.db
          .select({ n: sql<number>`count(*)` })
          .from(shareSubscriptions)
          .where(eq(shareSubscriptions.shareId, s.id))
          .get()!.n;
        if (count >= MAX_SUBSCRIPTIONS) throw new HttpError(409, "too_many_subscribers", "This share has too many subscribed browsers");
        d.db
          .insert(shareSubscriptions)
          .values({ id: newId("ssb"), shareId: s.id, endpoint: body.endpoint, ...values, createdAt: d.now() })
          .run();
      }
      return c.json({ subscribed: true, mode: body.mode, address_ids: only });
    },
  );

  r.add(
    {
      method: "post",
      path: "/shared/push/status",
      summary: "Is this browser subscribed to the share? (visitor)",
      tags: ["shares"],
      auth: "none",
      body: z.object({ endpoint: z.string().max(1000) }),
    },
    (c, { body }) => {
      const d = c.get("deps");
      const s = visitorShare(c);
      const sub = d.db
        .select()
        .from(shareSubscriptions)
        .where(and(eq(shareSubscriptions.shareId, s.id), eq(shareSubscriptions.endpoint, body.endpoint)))
        .get();
      return c.json(
        sub
          ? { subscribed: true, mode: sub.mode, address_ids: sub.addressIdsJson ? (JSON.parse(sub.addressIdsJson) as string[]) : null }
          : { subscribed: false },
      );
    },
  );

  r.add(
    {
      method: "post",
      path: "/shared/push/remove",
      summary: "Stop telling this browser about the share (visitor)",
      tags: ["shares"],
      auth: "none",
      body: z.object({ endpoint: z.string().max(1000) }),
    },
    (c, { body }) => {
      const d = c.get("deps");
      const s = visitorShare(c);
      d.db
        .delete(shareSubscriptions)
        .where(and(eq(shareSubscriptions.shareId, s.id), eq(shareSubscriptions.endpoint, body.endpoint)))
        .run();
      return c.json({ subscribed: false });
    },
  );
}
