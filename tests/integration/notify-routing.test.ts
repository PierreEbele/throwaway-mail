import crypto from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { addDomain, ingest, loginAs, makeTestApp, setupAdmin, simpleEml, type TestApp } from "../helpers.js";
import { flushNotificationGroups, inQuietHours, sendQuietSummaries } from "../../app/server/services/notify.js";
import { fillTemplate, render } from "../../app/server/services/notify-format.js";
import { users } from "../../app/server/db/schema.js";

type Call = { url: string; init: RequestInit };

async function setup(env: Record<string, string> = {}) {
  const t = makeTestApp(env);
  const admin = await setupAdmin(t);
  await addDomain(admin, "mail.example.test");
  const user = loginAs(t, "u@example.org");
  const calls: Call[] = [];
  t.deps.fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url: String(url), init });
    return new Response("ok");
  }) as typeof fetch;
  const flush = () => new Promise((r) => setTimeout(r, 20));
  const shop = (await user.post("/v1/addresses", { site_name: "Shop" })).json.address;
  const bank = (await user.post("/v1/addresses", { site_name: "Bank" })).json.address;
  return { t, admin, user, calls, flush, shop, bank };
}

const channel = (user: ReturnType<typeof loginAs>, body: Record<string, unknown>) =>
  user.post("/v1/notify-targets", {
    kind: "ntfy",
    name: "n",
    url: "https://ntfy.example.com/t",
    events: ["message.received", "code.received"],
    group_seconds: 0,
    ...body,
  });
const to = (calls: Call[], host: string) => calls.filter((c) => c.url.includes(host));
const mail = (t: TestApp, email: string, text = "Hello", subject = "Hi") => ingest(t, email, simpleEml({ subject, text }));

describe("notification channels", () => {
  it("renders templates with variables, and maps levels to each service's priority", async () => {
    expect(fillTemplate("Code {code} for {site} {unknown}", { code: "123", site: "Shop" })).toBe("Code 123 for Shop {unknown}");
    const e = { type: "code.received", title: "Code 1", body: "b", url: "https://x", data: { code: "1", site: "S" } };
    expect(render({ titleTemplate: "🔑 {code} · {site}", bodyTemplate: null, optionsJson: null }, e)).toMatchObject({
      title: "🔑 1 · S",
      body: "b",
      level: "high",
    });
    expect(
      render({ titleTemplate: null, bodyTemplate: null, optionsJson: JSON.stringify({ priorities: { "code.received": "min" } }) }, e).level,
    ).toBe("min");
  });

  it("sends to Pushover, Discord, Slack and Apprise with their own formats", async () => {
    const { t, user, calls, flush, shop } = await setup();
    for (const b of [
      {
        kind: "pushover",
        name: "p",
        token: "APP",
        chat_id: "USER",
        options: { sound: "cosmic", priorities: { "code.received": "urgent" } },
      },
      { kind: "discord", name: "d", url: "https://discord.com/api/webhooks/1/x" },
      { kind: "slack", name: "s", url: "https://hooks.slack.com/services/x" },
      { kind: "apprise", name: "a", url: "https://apprise.example.com/notify/key", chat_id: "phone" },
    ])
      expect((await user.post("/v1/notify-targets", { events: ["code.received"], ...b })).status).toBe(201);
    expect((await user.post("/v1/notify-targets", { kind: "pushover", name: "p" })).status).toBe(400);
    await mail(t, shop.email, "Your code is 482913");
    await flush();
    const body = (h: string) => JSON.parse(String(to(calls, h)[0]!.init.body));
    expect(body("pushover.net")).toMatchObject({ token: "APP", user: "USER", priority: 2, retry: 60, expire: 3600, sound: "cosmic" });
    expect(body("discord.com").embeds[0]).toMatchObject({ fields: [{ name: "Code", value: "`482913`" }] });
    expect(body("discord.com").allowed_mentions).toEqual({ parse: [] });
    expect(JSON.stringify(body("hooks.slack.com").blocks)).toContain("482913");
    expect(body("apprise.example.com")).toMatchObject({ type: "warning", tag: "phone" });
  });

  it("sends e-mail notifications through the outbound transport", async () => {
    const { t, user, shop } = await setup({ OUTBOUND_TRANSPORT: "cloudflare" });
    expect((await user.post("/v1/notify-targets", { kind: "email", name: "e", url: "not-an-address" })).status).toBe(400);
    const r = await user.post("/v1/notify-targets", { kind: "email", name: "e", url: "me@personal.example", events: ["code.received"] });
    expect(r.status).toBe(201);
    await mail(t, shop.email, "Your code is 482913");
    const outbox = (t.cf as unknown as { sent: Array<{ recipients: string[]; mime: string }> }).sent;
    await vi.waitFor(() => expect(outbox).toHaveLength(1));
    const sent = outbox[0]!;
    expect(sent.recipients).toEqual(["me@personal.example"]);
    expect(sent.mime).toContain("Code 482913");
    expect(sent.mime).toContain("Auto-Submitted: auto-generated");
  });

  it("refuses e-mail channels without an outbound transport", async () => {
    const { user } = await setup();
    expect((await user.post("/v1/notify-targets", { kind: "email", name: "e", url: "me@personal.example" })).json.error.message).toContain(
      "outbound transport",
    );
  });

  it("a channel's scope keeps it to some categories or addresses; codes-only drops plain mail", async () => {
    const { t, user, calls, flush, shop, bank } = await setup();
    const cat = (await user.post("/v1/categories", { name: "Money" })).json.category;
    await user.patch(`/v1/addresses/${bank.id}`, { category_id: cat.id });
    await channel(user, { url: "https://cat.example.com/t", scope: { category_ids: [cat.id] } });
    await channel(user, { url: "https://addr.example.com/t", scope: { address_ids: [shop.id] } });
    await channel(user, { url: "https://codes.example.com/t", codes_only: true });
    expect((await channel(user, { scope: { address_ids: ["adr_nope"] } })).status).toBe(400);
    await mail(t, bank.email);
    await mail(t, shop.email, "Your code is 482913");
    await flush();
    expect(to(calls, "cat.example.com").map((c) => c.init.body)).toEqual([expect.stringContaining("Hi")]);
    expect(to(calls, "addr.example.com")).toHaveLength(2); // every mail + code of Shop
    expect(to(calls, "codes.example.com").map((c) => (c.init.headers as Record<string, string>).title)).toEqual(["Code 482913"]);
  });

  it("an address can be muted or limited to some channels; its choice wins over the category's", async () => {
    const { t, user, calls, flush, shop } = await setup();
    const a = (await channel(user, { url: "https://a.example.com/t" })).json.target;
    await channel(user, { url: "https://b.example.com/t" });
    const cat = (await user.post("/v1/categories", { name: "Quiet" })).json.category;
    await user.patch(`/v1/addresses/${shop.id}`, { category_id: cat.id });
    expect((await user.put(`/v1/categories/${cat.id}/notify`, { mode: "mute" })).json.notify).toEqual({ mode: "mute" });
    await mail(t, shop.email);
    await flush();
    expect(calls).toHaveLength(0);

    expect((await user.put(`/v1/addresses/${shop.id}/notify`, { mode: "only", target_ids: [a.id] })).status).toBe(200);
    expect((await user.get(`/v1/addresses/${shop.id}`)).json.address.notify).toEqual({ mode: "only", target_ids: [a.id] });
    await mail(t, shop.email);
    await flush();
    expect(calls.map((c) => new URL(c.url).host)).toEqual(["a.example.com"]);

    expect((await user.put(`/v1/addresses/${shop.id}/notify`, { mode: "only", target_ids: [] })).status).toBe(400);
    const other = loginAs(t, "o@example.org");
    expect((await other.put(`/v1/addresses/${shop.id}/notify`, { mode: "mute" })).status).toBe(404);
  });

  it("a rule's notify action reaches a channel even for a muted address", async () => {
    const { t, user, calls, flush, shop } = await setup();
    const loud = (await channel(user, { url: "https://loud.example.com/t", events: ["leak.detected"] })).json.target;
    await user.put(`/v1/addresses/${shop.id}/notify`, { mode: "mute" });
    const rule = await user.post("/v1/rules", {
      name: "Bank alerts",
      conditions: [{ type: "subject_contains", value: "urgent" }],
      actions: [{ type: "notify", target_ids: [loud.id] }],
    });
    expect(rule.status).toBe(201);
    expect(
      (
        await user.post("/v1/rules", {
          name: "x",
          conditions: [{ type: "has_code" }],
          actions: [{ type: "notify", target_ids: ["ntf_nope"] }],
        })
      ).status,
    ).toBe(400);
    await mail(t, shop.email, "Hello", "nothing");
    await mail(t, shop.email, "Hello", "urgent: card blocked");
    await flush();
    expect(to(calls, "loud.example.com")).toHaveLength(1);
  });

  it("quiet hours hold back plain mail but let codes through", async () => {
    expect(inQuietHours({ enabled: true, start: "22:00", end: "07:00", tz: "UTC" }, Date.UTC(2026, 0, 1, 23, 30))).toBe(true);
    expect(inQuietHours({ enabled: true, start: "22:00", end: "07:00", tz: "UTC" }, Date.UTC(2026, 0, 1, 12, 0))).toBe(false);
    expect(inQuietHours({ enabled: true, start: "09:00", end: "17:00", tz: "Europe/Paris" }, Date.UTC(2026, 0, 1, 8, 30))).toBe(true);
    expect(inQuietHours({ enabled: false, start: "00:00", end: "23:59", tz: "UTC" }, Date.UTC(2026, 0, 1, 12))).toBe(false);

    const { t, user, calls, flush, shop } = await setup();
    await channel(user, {});
    expect(
      (await user.put("/v1/settings/notifications", { quiet_hours: { enabled: true, start: "00:00", end: "23:59", tz: "Mars/Olympus" } }))
        .status,
    ).toBe(400);
    // A window around the current time (UTC).
    const hm = (ms: number) => new Date(ms).toISOString().slice(11, 16);
    const quiet = { enabled: true, start: hm(Date.now() - 3600_000), end: hm(Date.now() + 3600_000), tz: "UTC" };
    const q = await user.put("/v1/settings/notifications", { quiet_hours: quiet });
    expect(q.status).toBe(200);
    expect((await user.get("/v1/settings/notifications")).json.quiet_hours.enabled).toBe(true);
    await mail(t, shop.email);
    await mail(t, shop.email, "Your code is 482913");
    await flush();
    expect(calls.map((c) => (c.init.headers as Record<string, string>).title)).toEqual(["Code 482913"]);
    expect(t.deps.db.select({ q: users.quietHoursJson }).from(users).where(eq(users.email, "u@example.org")).get()!.q).toContain('"UTC"');
  });

  it("sums up what quiet hours held back, once, when they end", async () => {
    const { t, user, calls, flush, shop, bank } = await setup();
    await channel(user, { title_template: "Mail for {site}" });
    await channel(user, { url: "https://codes.example.com/t", codes_only: true });
    let now = Date.now();
    t.deps.now = () => now;
    const hm = (ms: number) => new Date(ms).toISOString().slice(11, 16);
    const quiet = { enabled: true, start: hm(now - 3600_000), end: hm(now + 3600_000), tz: "UTC" };
    expect((await user.put("/v1/settings/notifications", { quiet_hours: quiet })).json.quiet_hours.summary).toBe(true);
    await mail(t, shop.email, "one");
    await mail(t, shop.email, "two");
    await mail(t, bank.email, "three");
    await flush();
    expect(await sendQuietSummaries(t.deps)).toBe(0); // still quiet
    expect(calls).toHaveLength(0);
    now += 2 * 3600_000;
    expect(await sendQuietSummaries(t.deps)).toBe(1); // the codes-only channel had nothing to hold
    expect((calls[0]!.init.headers as Record<string, string>).title).toBe("3 mails during quiet hours");
    expect(calls[0]!.init.body).toBe("Shop (2), Bank");
    expect(await sendQuietSummaries(t.deps)).toBe(0);

    // Turned off: held back mail is dropped.
    await user.put("/v1/settings/notifications", { quiet_hours: { ...quiet, summary: false } });
    now -= 2 * 3600_000;
    await mail(t, shop.email, "four");
    now += 2 * 3600_000;
    expect(await sendQuietSummaries(t.deps)).toBe(0);
    expect(calls).toHaveLength(1);
  });

  it("groups close mails of one address into one notification, codes stay separate", async () => {
    const { t, user, calls, flush, shop } = await setup();
    await channel(user, { group_seconds: 120 });
    let now = Date.now();
    t.deps.now = () => now;
    await mail(t, shop.email, "one");
    await mail(t, shop.email, "two");
    await mail(t, shop.email, "three");
    await mail(t, shop.email, "Your code is 482913");
    await flush();
    const titles = () => calls.map((c) => (c.init.headers as Record<string, string>).title);
    expect(titles()).toEqual(["New mail for Shop", "Code 482913"]);
    now += 130_000;
    await flushNotificationGroups(t.deps);
    expect(titles()).toEqual(["New mail for Shop", "Code 482913", "3 more mails for Shop"]);
  });

  it("share visitors subscribe to push, choose codes only, and lose it with a new link", async () => {
    const { t, admin, user, calls, flush, shop, bank } = await setup();
    await admin.put("/v1/admin/sharing", { enabled: true });
    const share = (await user.post("/v1/shares", { address_ids: [shop.id, bank.id] })).json.share;
    const ecdh = crypto.createECDH("prime256v1");
    ecdh.generateKeys();
    const sub = (endpoint: string, extra: Record<string, unknown> = {}) =>
      t.app.request("/shared/push", {
        method: "POST",
        headers: { "content-type": "application/json", "x-share-token": share.token },
        body: JSON.stringify({
          endpoint,
          keys: { p256dh: ecdh.getPublicKey().toString("base64url"), auth: crypto.randomBytes(16).toString("base64url") },
          ...extra,
        }),
      });
    expect((await sub("https://push.example.com/all")).status).toBe(200);
    expect((await sub("https://push.example.com/codes", { mode: "codes", address_ids: [shop.id] })).status).toBe(200);
    expect((await sub("https://push.example.com/bad", { address_ids: ["adr_other"] })).status).toBe(400);
    expect((await user.get("/v1/shares")).json.shares[0].subscribers).toBe(2);

    await mail(t, bank.email);
    await mail(t, shop.email, "Your code is 482913");
    await flush();
    expect(to(calls, "push.example.com/all")).toHaveLength(2);
    expect(to(calls, "push.example.com/codes")).toHaveLength(1);

    // Quarantined mail is hidden from visitors: no push either.
    const rule = {
      name: "hold",
      match: "all",
      conditions: [{ type: "subject_contains", value: "Hold" }],
      actions: [{ type: "quarantine" }],
    };
    expect((await user.post("/v1/rules", rule)).status).toBe(201);
    await mail(t, shop.email, "Your code is 771204", "Hold this");
    await flush();
    expect(to(calls, "push.example.com/")).toHaveLength(3);

    const st = await t.app.request("/shared/push/status", {
      method: "POST",
      headers: { "content-type": "application/json", "x-share-token": share.token },
      body: JSON.stringify({ endpoint: "https://push.example.com/codes" }),
    });
    expect(await st.json()).toEqual({ subscribed: true, mode: "codes", address_ids: [shop.id] });

    await user.patch(`/v1/shares/${share.id}`, { new_link: true });
    expect((await user.get("/v1/shares")).json.shares[0].subscribers).toBe(0);
  });
});
