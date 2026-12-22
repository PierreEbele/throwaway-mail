import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { addDomain, ingest, loginAs, makeTestApp, setupAdmin, simpleEml, type TestApp } from "../helpers.js";
import { domains, messages, users } from "../../app/server/db/schema.js";

async function setup() {
  const t = makeTestApp();
  const admin = await setupAdmin(t);
  await addDomain(admin, "mail.example.test");
  expect((await admin.put("/v1/admin/sharing", { enabled: true })).status).toBe(200);
  const user = loginAs(t, "u@example.org");
  const a = (await user.post("/v1/addresses", { site_name: "Shop" })).json.address;
  const b = (await user.post("/v1/addresses", { site_name: "Forum" })).json.address;
  const hidden = (await user.post("/v1/addresses", { site_name: "Bank" })).json.address;
  await ingest(t, a.email, simpleEml({ subject: "Your code", text: "Your verification code is 482913" }));
  await ingest(t, b.email, simpleEml({ subject: "Welcome", text: "Hello there" }));
  await ingest(t, hidden.email, simpleEml({ subject: "Secret", text: "Not shared" }));
  return { t, admin, user, a, b, hidden };
}

/** Anonymous visitor: no cookie, no API key, only the token and the key from /shared/unlock. */
async function visit(t: TestApp, method: string, url: string, opts: { token?: string; key?: string; body?: unknown } = {}) {
  const headers: Record<string, string> = {};
  if (opts.token) headers["x-share-token"] = opts.token;
  if (opts.key) headers["x-share-key"] = opts.key;
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  const res = await t.app.request(url, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
  return { status: res.status, json: (await res.json()) as any, headers: res.headers };
}

const unlock = (t: TestApp, token: string, password?: string) => visit(t, "POST", "/shared/unlock", { body: { token, password } });

describe("shares", () => {
  it("is off until an admin turns it on; off, links look unknown and shares are kept", async () => {
    const { t, admin, user, a } = await setup();
    const share = (await user.post("/v1/shares", { address_ids: [a.id] })).json.share;
    expect((await user.put("/v1/admin/sharing", { enabled: false })).status).toBe(403);
    expect((await admin.put("/v1/admin/sharing", { enabled: false })).json.enabled).toBe(false);

    expect((await user.get("/v1/shares")).json).toMatchObject({ enabled: false, shares: [{ id: share.id }] });
    expect((await unlock(t, share.token)).status).toBe(404);
    expect((await visit(t, "GET", "/shared/inbox", { token: share.token })).status).toBe(404);
    const refused = await user.post("/v1/shares", { address_ids: [a.id] });
    expect(refused.status).toBe(403);
    expect(refused.json.error.code).toBe("sharing_disabled");
    expect((await user.patch(`/v1/shares/${share.id}`, { name: "x" })).status).toBe(403);
    // Stopping a share still works.
    expect((await user.del(`/v1/shares/${share.id}`)).status).toBe(200);

    await admin.put("/v1/admin/sharing", { enabled: true });
    const again = (await user.post("/v1/shares", { address_ids: [a.id] })).json.share;
    expect((await visit(t, "GET", "/shared/inbox", { token: again.token })).status).toBe(200);

    // A fresh server starts with sharing off.
    const fresh = makeTestApp();
    expect((await loginAs(fresh, "x@example.org").get("/v1/shares")).json.enabled).toBe(false);
  });

  it("shares chosen addresses through a link without a password, read-only and without other mail", async () => {
    const { t, user, a, b, hidden } = await setup();
    const created = await user.post("/v1/shares", { name: "Family", address_ids: [a.id, b.id] });
    expect(created.status).toBe(201);
    const share = created.json.share;
    expect(share).toMatchObject({ name: "Family", has_password: false, category_id: null, expires_at: null });
    expect(share.address_ids.sort()).toEqual([a.id, b.id].sort());
    // The secret is in the fragment: never sent to the server, never in its logs.
    expect(share.url).toBe(`http://localhost:3000/s#${share.token}`);

    const u = await unlock(t, share.token);
    expect(u.status).toBe(200);
    const key = u.json.key;

    const inbox = await visit(t, "GET", "/shared/inbox", { token: share.token });
    expect(inbox.status).toBe(200);
    expect(inbox.headers.get("cache-control")).toBe("no-store");
    expect(inbox.headers.get("x-robots-tag")).toContain("noindex");
    expect(inbox.json.name).toBe("Family");
    expect(inbox.json.addresses.map((x: any) => x.email).sort()).toEqual([a.email, b.email].sort());
    expect(JSON.stringify(inbox.json)).not.toContain("u@example.org");

    const list = await visit(t, "GET", "/shared/messages", { token: share.token, key });
    expect(list.json.messages.map((m: any) => m.subject).sort()).toEqual(["Welcome", "Your code"]);
    const coded = list.json.messages.find((m: any) => m.subject === "Your code");
    expect(coded.code).toBe("482913");
    // Nothing about the owner's routing.
    expect(coded).not.toHaveProperty("forward_to");
    expect(coded).not.toHaveProperty("matched_rules");

    const one = await visit(t, "GET", `/shared/messages?address_id=${b.id}`, { token: share.token });
    expect(one.json.messages.map((m: any) => m.subject)).toEqual(["Welcome"]);
    expect((await visit(t, "GET", `/shared/messages?address_id=${hidden.id}`, { token: share.token })).status).toBe(404);

    const full = await visit(t, "GET", `/shared/messages/${coded.id}`, { token: share.token });
    expect(full.json.message.text).toContain("482913");
    expect(full.json.message).not.toHaveProperty("headers");
    expect(full.json.message).not.toHaveProperty("raw_headers");
    expect(full.json.message).not.toHaveProperty("envelope_to");

    const secret = t.deps.db.select().from(messages).where(eq(messages.subject, "Secret")).get()!;
    expect((await visit(t, "GET", `/shared/messages/${secret.id}`, { token: share.token })).status).toBe(404);

    // Visitors cannot reach the owner's API.
    expect((await visit(t, "GET", `/v1/messages/${coded.id}`, { token: share.token, key })).status).toBe(401);
  });

  it("asks for the password, rejects a wrong one, and a new password signs visitors out", async () => {
    const { t, user, a } = await setup();
    const share = (await user.post("/v1/shares", { address_ids: [a.id], password: "correct horse" })).json.share;
    expect(share.has_password).toBe(true);
    expect(JSON.stringify(share)).not.toContain("correct horse");

    expect((await unlock(t, share.token)).json.error.code).toBe("password_required");
    const wrong = await unlock(t, share.token, "nope nope");
    expect(wrong.status).toBe(401);
    expect(wrong.json.error.code).toBe("wrong_password");

    expect((await visit(t, "GET", "/shared/inbox", { token: share.token })).status).toBe(401);
    expect((await visit(t, "GET", "/shared/inbox", { token: share.token, key: "123.abc" })).status).toBe(401);
    const ok = await unlock(t, share.token, "correct horse");
    expect(ok.status).toBe(200);
    expect(ok.json.expires_at).toBeGreaterThan(Date.now());
    expect((await visit(t, "GET", "/shared/inbox", { token: share.token, key: ok.json.key })).status).toBe(200);

    await user.patch(`/v1/shares/${share.id}`, { password: "another secret" });
    expect((await visit(t, "GET", "/shared/inbox", { token: share.token, key: ok.json.key })).status).toBe(401);
    expect((await unlock(t, share.token, "another secret")).status).toBe(200);

    // Removing the password opens it to anyone with the link.
    await user.patch(`/v1/shares/${share.id}`, { password: null });
    expect((await visit(t, "GET", "/shared/inbox", { token: share.token })).status).toBe(200);
  });

  it("locks a share after repeated wrong passwords", async () => {
    const { t, user, a } = await setup();
    const share = (await user.post("/v1/shares", { address_ids: [a.id], password: "correct horse" })).json.share;
    let last = 0;
    for (let i = 0; i < 15; i++) last = (await unlock(t, share.token, `wrong-${i}`)).status;
    expect(last).toBe(429);
    expect((await unlock(t, share.token, "correct horse")).status).toBe(429);
  });

  it("a category share follows the category", async () => {
    const { t, user, a, b } = await setup();
    const cat = (await user.post("/v1/categories", { name: "Team" })).json.category;
    await user.patch(`/v1/addresses/${a.id}`, { category_id: cat.id });
    const share = (await user.post("/v1/shares", { category_id: cat.id })).json.share;
    expect(share.address_ids).toBeNull();
    const emails = async () => (await visit(t, "GET", "/shared/inbox", { token: share.token })).json.addresses.map((x: any) => x.email);
    expect((await visit(t, "GET", "/shared/inbox", { token: share.token })).json.name).toBe("Team");
    expect(await emails()).toEqual([a.email]);
    await user.patch(`/v1/addresses/${b.id}`, { category_id: cat.id });
    expect((await emails()).sort()).toEqual([a.email, b.email].sort());
    await user.patch(`/v1/addresses/${a.id}`, { category_id: null });
    expect(await emails()).toEqual([b.email]);
    // Deleting the category ends the share.
    await user.del(`/v1/categories/${cat.id}`);
    expect((await visit(t, "GET", "/shared/inbox", { token: share.token })).status).toBe(404);
  });

  it("leaves archived mail out", async () => {
    const { t, user, a } = await setup();
    const share = (await user.post("/v1/shares", { address_ids: [a.id] })).json.share;
    t.deps.db.update(messages).set({ archivedAt: Date.now() }).where(eq(messages.subject, "Your code")).run();
    expect((await visit(t, "GET", "/shared/messages", { token: share.token })).json.messages).toEqual([]);
  });

  it("only shares the owner's own addresses and categories", async () => {
    const { t, a } = await setup();
    const other = loginAs(t, "other@example.org");
    expect((await other.post("/v1/shares", { address_ids: [a.id] })).status).toBe(404);
    expect((await other.post("/v1/shares", {})).status).toBe(400);
    const mine = (await other.post("/v1/addresses", { site_name: "Mine" })).json.address;
    const share = (await other.post("/v1/shares", { address_ids: [mine.id] })).json.share;
    expect((await other.patch(`/v1/shares/${share.id}`, { address_ids: [a.id] })).status).toBe(404);
    const owner = loginAs(t, "u@example.org");
    expect((await owner.get("/v1/shares")).json.shares).toEqual([]);
    expect((await owner.del(`/v1/shares/${share.id}`)).status).toBe(404);
  });

  it("stops with expiry, deletion, a new link, or a disabled owner", async () => {
    const { t, user, a } = await setup();
    const share = (await user.post("/v1/shares", { address_ids: [a.id], expires_in_days: 1 })).json.share;
    expect(share.expires_at).toBeGreaterThan(Date.now());
    expect((await visit(t, "GET", "/shared/inbox", { token: share.token })).status).toBe(200);

    const realNow = t.deps.now;
    t.deps.now = () => realNow() + 2 * 86_400_000;
    expect((await visit(t, "GET", "/shared/inbox", { token: share.token })).status).toBe(404);
    t.deps.now = realNow;

    const renewed = (await user.patch(`/v1/shares/${share.id}`, { new_link: true })).json.share;
    expect(renewed.token).not.toBe(share.token);
    expect((await visit(t, "GET", "/shared/inbox", { token: share.token })).status).toBe(404);
    expect((await visit(t, "GET", "/shared/inbox", { token: renewed.token })).status).toBe(200);

    t.deps.db.update(users).set({ disabled: true }).where(eq(users.email, "u@example.org")).run();
    expect((await visit(t, "GET", "/shared/inbox", { token: renewed.token })).status).toBe(404);
    t.deps.db.update(users).set({ disabled: false }).where(eq(users.email, "u@example.org")).run();

    expect((await user.del(`/v1/shares/${share.id}`)).status).toBe(200);
    expect((await visit(t, "GET", "/shared/inbox", { token: renewed.token })).status).toBe(404);
    expect((await visit(t, "GET", "/shared/inbox", { token: "malformed" })).status).toBe(404);
    expect((await visit(t, "GET", "/shared/inbox")).status).toBe(404);
  });

  it("keeps the visits for the owner: openings, wrong passwords, and reads without unlocking (once per browser)", async () => {
    const { t, user, a } = await setup();
    const locked = (await user.post("/v1/shares", { address_ids: [a.id], password: "correct horse" })).json.share;
    expect(locked.visits).toEqual({ count: 0, last_at: null });
    await unlock(t, locked.token); // asked for the password: not a visit yet
    await unlock(t, locked.token, "nope nope");
    const key = (await unlock(t, locked.token, "correct horse")).json.key;
    await visit(t, "GET", "/shared/inbox", { token: locked.token, key });
    const visits = (await user.get(`/v1/shares/${locked.id}/visits`)).json.visits;
    expect(visits.map((v: any) => v.outcome).sort()).toEqual(["ok", "wrong_password"]);
    const listed = (await user.get("/v1/shares")).json.shares[0];
    expect(listed.visits.count).toBe(1);
    expect(listed.visits.last_at).toBeGreaterThan(0);

    // A link without a password can be read directly: seen too, once.
    const open = (await user.post("/v1/shares", { address_ids: [a.id] })).json.share;
    for (let i = 0; i < 3; i++) await visit(t, "GET", "/shared/inbox", { token: open.token });
    expect((await user.get(`/v1/shares/${open.id}/visits`)).json.visits).toHaveLength(1);

    // Only the owner reads them.
    expect((await loginAs(t, "other@example.org").get(`/v1/shares/${open.id}/visits`)).status).toBe(404);
  });

  it("codes only: visitors get the code, never the mail", async () => {
    const { t, user, a, b } = await setup();
    const share = (await user.post("/v1/shares", { address_ids: [a.id, b.id], codes_only: true })).json.share;
    expect(share.codes_only).toBe(true);
    const inbox = (await visit(t, "GET", "/shared/inbox", { token: share.token })).json;
    expect(inbox.codes_only).toBe(true);
    expect(inbox.addresses.find((x: any) => x.id === b.id).message_count).toBe(0);
    const list = (await visit(t, "GET", "/shared/messages", { token: share.token })).json.messages;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ code: "482913", subject: null, preview: "", attachments: [] });
    const one = (await visit(t, "GET", `/shared/messages/${list[0].id}`, { token: share.token })).json.message;
    expect(one).toMatchObject({ text: null, html: null, extracted: { code: { value: "482913" }, alternatives: [], links: [] } });
    expect(JSON.stringify([list, one])).not.toMatch(/Your code|verification code is/);
    // Mail without a code cannot be reached, even by id.
    const welcome = t.deps.db.select().from(messages).where(eq(messages.subject, "Welcome")).get()!;
    expect((await visit(t, "GET", `/shared/messages/${welcome.id}`, { token: share.token })).status).toBe(404);

    await user.patch(`/v1/shares/${share.id}`, { codes_only: false });
    expect((await visit(t, "GET", "/shared/messages", { token: share.token })).json.messages).toHaveLength(2);
  });

  it("single use: only new mail, then closes 15 minutes after the first code", async () => {
    const { t, user, a } = await setup();
    let now = Date.now() + 60_000;
    t.deps.now = () => now;
    const share = (await user.post("/v1/shares", { address_ids: [a.id], single_use: true })).json.share;
    expect(share).toMatchObject({ single_use: true, used_at: null, closes_at: null });
    const subjects = async () =>
      (await visit(t, "GET", "/shared/messages", { token: share.token })).json.messages?.map((m: any) => m.subject) ?? "closed";
    // The code received before the share is not shown.
    expect(await subjects()).toEqual([]);
    now += 1000;
    await ingest(t, a.email, simpleEml({ subject: "Hello", text: "Hello there" }));
    expect(await subjects()).toEqual(["Hello"]);
    now += 1000;
    await ingest(t, a.email, simpleEml({ subject: "Sign in", text: "Your verification code is 771204" }));
    const usedAt = now;
    now += 1000;
    await ingest(t, a.email, simpleEml({ subject: "Second", text: "Your verification code is 118833" }));
    expect(await subjects()).toEqual(["Sign in", "Hello"]);
    const used = (await user.get("/v1/shares")).json.shares[0];
    expect(used).toMatchObject({ used_at: usedAt, closes_at: usedAt + 15 * 60_000 });
    now = usedAt + 15 * 60_000;
    expect(await subjects()).toBe("closed");
    expect((await unlock(t, share.token)).status).toBe(404);

    // Reopened for one more code: a fresh window.
    const again = (await user.patch(`/v1/shares/${share.id}`, { single_use: true })).json.share;
    expect(again.used_at).toBeNull();
    expect(await subjects()).toEqual([]);
  });

  it("shares a whole domain: all of the owner's addresses on it, future ones too, and nobody else's", async () => {
    const { t, admin, user, a, b, hidden } = await setup();
    await addDomain(admin, "other.example.test");
    const elsewhere = (await user.post("/v1/addresses", { site_name: "Elsewhere", domain: "other.example.test" })).json.address;
    const neighbour = loginAs(t, "n@example.org");
    const theirs = (await neighbour.post("/v1/addresses", { site_name: "Neighbour", domain: "mail.example.test" })).json.address;
    await ingest(t, theirs.email, simpleEml({ subject: "Private", text: "Not yours" }));
    const domain = (await user.get("/v1/domains")).json.domains.find((x: any) => x.name === "mail.example.test");

    expect((await user.post("/v1/shares", { domain_id: "dom_nope" })).status).toBe(404);
    expect((await user.post("/v1/shares", { domain_id: domain.id, address_ids: [a.id] })).status).toBe(400);
    const share = (await user.post("/v1/shares", { domain_id: domain.id })).json.share;
    expect(share).toMatchObject({ domain_id: domain.id, domain: "mail.example.test", address_ids: null, category_id: null });
    expect((await user.patch(`/v1/shares/${share.id}`, { address_ids: [a.id] })).status).toBe(400);

    const inbox = async () => (await visit(t, "GET", "/shared/inbox", { token: share.token })).json;
    const ids = async () => (await inbox()).addresses.map((x: any) => x.id).sort();
    expect((await inbox()).name).toBe("mail.example.test");
    expect(await ids()).toEqual([a.id, b.id, hidden.id].sort());
    const later = (await user.post("/v1/addresses", { site_name: "Later", domain: "mail.example.test" })).json.address;
    expect(await ids()).toEqual([a.id, b.id, hidden.id, later.id].sort());
    const subjects = (await visit(t, "GET", "/shared/messages", { token: share.token })).json.messages.map((m: any) => m.subject);
    expect(subjects).not.toContain("Private");
    for (const id of [theirs.id, elsewhere.id])
      expect((await visit(t, "GET", `/shared/messages?address_id=${id}`, { token: share.token })).status).toBe(404);

    // Single use follows the domain too; a neighbour's code does not use it up.
    await user.patch(`/v1/shares/${share.id}`, { single_use: true });
    await ingest(t, theirs.email, simpleEml({ subject: "n", text: "Your verification code is 111222" }));
    expect((await user.get("/v1/shares")).json.shares[0].used_at).toBeNull();
    await ingest(t, later.email, simpleEml({ subject: "l", text: "Your verification code is 333444" }));
    expect((await user.get("/v1/shares")).json.shares[0].used_at).not.toBeNull();

    // Deleting the domain ends the share with it.
    t.deps.db.delete(domains).where(eq(domains.id, domain.id)).run();
    expect((await user.get("/v1/shares")).json.shares).toEqual([]);
  });
});
