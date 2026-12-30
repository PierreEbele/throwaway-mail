import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import type { ApiRouter, Ctx } from "../lib/http.js";
import { clientIp } from "../lib/http.js";
import type { Deps } from "../context.js";
import { addresses, domains, paperlessAccounts, paperlessAddresses, systemState } from "../db/schema.js";
import { badRequest, conflict } from "../lib/errors.js";
import { encryptSecret } from "../lib/secrets.js";
import { ownedAddress } from "../services/addresses.js";
import { audit } from "../services/audit.js";
import { accountToken, paperlessUrl } from "../services/paperless.js";
import { setState } from "../services/state.js";

const TIMEOUT_MS = 10_000;

/** GET on the Paperless API with a user's token. Throws a readable 400 when the server cannot be reached. */
async function paperlessGet(deps: Deps, token: string, path: string): Promise<Response> {
  try {
    return await deps.fetch(`${paperlessUrl(deps)}${path}`, {
      headers: { authorization: `Token ${token}`, accept: "application/json" },
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    throw badRequest(`Paperless cannot be reached: ${(e as Error).message}`);
  }
}

function settingsOut(deps: Deps, c: Ctx) {
  const user = c.get("user")!;
  const url = paperlessUrl(deps);
  const own = deps.db
    .select({ id: addresses.id, local: addresses.localPart, domain: domains.name, site: addresses.siteName, p: paperlessAddresses })
    .from(addresses)
    .innerJoin(domains, eq(domains.id, addresses.domainId))
    .leftJoin(paperlessAddresses, eq(paperlessAddresses.addressId, addresses.id))
    .where(and(eq(addresses.userId, user.id), eq(addresses.isUnassigned, false)))
    .orderBy(asc(addresses.siteName))
    .all();
  return {
    /** A server is set, by PAPERLESS_URL or by an admin. */
    available: !!url,
    /** Only admins see where it is. */
    url: user.role === "admin" ? url : null,
    /** PAPERLESS_URL is set: the server cannot be changed in the app. */
    url_locked: !!deps.config.PAPERLESS_URL,
    /** Tokens are stored encrypted: APP_SECRET is needed. */
    can_store_token: !!deps.config.APP_SECRET,
    connected: !!accountToken(deps, user.id),
    addresses: own.flatMap((x) => {
      const email = `${x.local}@${x.domain}`;
      const env = deps.config.paperlessRoutes.find((r) => r.address === email);
      const base = { address_id: x.id, email, site_name: x.site };
      // `locked`: from PAPERLESS_ROUTES, which wins over the app's own setting.
      if (env) return [{ ...base, tags: env.tags, content: env.content, locked: true }];
      return x.p ? [{ ...base, tags: JSON.parse(x.p.tagsJson) as number[], content: x.p.content, locked: false }] : [];
    }),
  };
}

/** Paperless-ngx settings: the server (admins), each user's token, and the addresses whose mail is filed. */
export function registerPaperless(r: ApiRouter) {
  r.add(
    { method: "get", path: "/v1/paperless", summary: "Paperless-ngx settings and filed addresses", tags: ["paperless"], auth: "user" },
    (c) => c.json({ paperless: settingsOut(c.get("deps"), c) }),
  );

  r.add(
    {
      method: "put",
      path: "/v1/admin/paperless",
      summary: "Set the Paperless-ngx server of this instance (null: none)",
      description: "Refused with 409 when PAPERLESS_URL is set. Private addresses are allowed: the server is usually on the same network.",
      tags: ["paperless"],
      auth: "admin",
      body: z.object({
        url: z
          .url({ protocol: /^https?$/ })
          .max(300)
          .nullable(),
      }),
    },
    (c, { body }) => {
      const d = c.get("deps");
      if (d.config.PAPERLESS_URL) throw conflict("PAPERLESS_URL is set: change it there");
      if (body.url) setState(d, "paperless", { url: body.url });
      else d.db.delete(systemState).where(eq(systemState.key, "paperless")).run();
      audit(d, c.get("user")!.id, "paperless.server", null, { url: body.url }, clientIp(c));
      return c.json({ paperless: settingsOut(d, c) });
    },
  );

  r.add(
    {
      method: "put",
      path: "/v1/paperless/account",
      summary: "Save own Paperless-ngx API token (checked first, stored encrypted, never returned)",
      tags: ["paperless"],
      auth: "user",
      body: z.object({
        token: z
          .string()
          .trim()
          .min(1)
          .max(200)
          .regex(/^[\x21-\x7e]+$/, "Not a token"),
      }),
    },
    async (c, { body }) => {
      const d = c.get("deps");
      const user = c.get("user")!;
      if (!paperlessUrl(d)) throw badRequest("No Paperless server is set");
      if (!d.config.APP_SECRET) throw badRequest("APP_SECRET is not set: tokens cannot be stored");
      const res = await paperlessGet(d, body.token, "/api/tags/?page_size=1");
      await res.body?.cancel().catch(() => {});
      if (res.status === 401) throw badRequest("Paperless refused this token");
      // 403: a valid token that may only add documents, which is all that is needed.
      if (!res.ok && res.status !== 403) throw badRequest(`Paperless answered HTTP ${res.status}`);
      const values = { tokenEnc: encryptSecret(d.config.APP_SECRET, body.token), updatedAt: d.now() };
      d.db
        .insert(paperlessAccounts)
        .values({ userId: user.id, ...values })
        .onConflictDoUpdate({ target: paperlessAccounts.userId, set: values })
        .run();
      audit(d, user.id, "paperless.connected", null, {}, clientIp(c));
      return c.json({ paperless: settingsOut(d, c) });
    },
  );

  r.add(
    {
      method: "delete",
      path: "/v1/paperless/account",
      summary: "Forget own Paperless-ngx token (nothing is filed with it any more)",
      tags: ["paperless"],
      auth: "user",
    },
    (c) => {
      const d = c.get("deps");
      const user = c.get("user")!;
      d.db.delete(paperlessAccounts).where(eq(paperlessAccounts.userId, user.id)).run();
      audit(d, user.id, "paperless.disconnected", null, {}, clientIp(c));
      return c.json({ paperless: settingsOut(d, c) });
    },
  );

  r.add(
    {
      method: "get",
      path: "/v1/paperless/tags",
      summary: "Tags of the Paperless-ngx server that own token can see",
      description: "`readable` is false when the token may not list tags (they can still be given by id).",
      tags: ["paperless"],
      auth: "user",
    },
    async (c) => {
      const d = c.get("deps");
      const token = accountToken(d, c.get("user")!.id);
      if (!token || !paperlessUrl(d)) throw badRequest("Paperless is not connected");
      const res = await paperlessGet(d, token, "/api/tags/?page_size=1000&ordering=name");
      if (res.status === 403) return c.json({ readable: false, tags: [] });
      if (!res.ok) throw badRequest(`Paperless answered HTTP ${res.status}`);
      const parsed = z
        .object({ results: z.array(z.object({ id: z.number().int(), name: z.string() })) })
        .safeParse(await res.json().catch(() => null));
      if (!parsed.success) throw badRequest("Paperless sent an unexpected answer");
      return c.json({ readable: true, tags: parsed.data.results });
    },
  );

  r.add(
    {
      method: "put",
      path: "/v1/paperless/addresses/:id",
      summary: "File the mail of an address in Paperless-ngx",
      tags: ["paperless"],
      auth: "user",
      body: z.object({
        tags: z.array(z.number().int().positive()).max(50).default([]),
        content: z.enum(["attachments", "mail", "both"]).default("attachments"),
      }),
    },
    (c, { body }) => {
      const d = c.get("deps");
      const { a, domain } = ownedAddress(d, c.get("user")!, c.req.param("id")!);
      if (d.config.paperlessRoutes.some((x) => x.address === `${a.localPart}@${domain}`))
        throw conflict("This address is set in PAPERLESS_ROUTES: change it there");
      if (!accountToken(d, a.userId)) throw badRequest("Paperless is not connected");
      const values = { tagsJson: JSON.stringify(body.tags), content: body.content };
      d.db
        .insert(paperlessAddresses)
        .values({ addressId: a.id, ...values })
        .onConflictDoUpdate({ target: paperlessAddresses.addressId, set: values })
        .run();
      d.bus.publish(a.userId, { type: "address.updated", address_id: a.id });
      return c.json({ paperless: settingsOut(d, c) });
    },
  );

  r.add(
    {
      method: "delete",
      path: "/v1/paperless/addresses/:id",
      summary: "Stop filing the mail of an address",
      tags: ["paperless"],
      auth: "user",
    },
    (c) => {
      const d = c.get("deps");
      const { a } = ownedAddress(d, c.get("user")!, c.req.param("id")!);
      d.db.delete(paperlessAddresses).where(eq(paperlessAddresses.addressId, a.id)).run();
      d.bus.publish(a.userId, { type: "address.updated", address_id: a.id });
      return c.json({ paperless: settingsOut(d, c) });
    },
  );
}
