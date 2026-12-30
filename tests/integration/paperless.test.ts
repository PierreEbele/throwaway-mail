import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import { addDomain, ingest, loginAs, makeTestApp, setupAdmin } from "../helpers.js";
import { loadConfig } from "../../app/server/config.js";
import { messageAttachments, messageRaw, messages, paperlessOutbox } from "../../app/server/db/schema.js";
import { deliverToPaperless, GIVE_UP_MS, INLINE_IMAGE_MIN, processPaperlessOutbox } from "../../app/server/services/paperless.js";

const BOX = "papers@mail.example.test";
const ROUTES = [{ address: BOX, token: "token-1", tags: [1, 2], content: "both" }];

interface File {
  name?: string;
  content: Buffer;
  type?: string;
  disposition?: string;
}
const pdf: File = { name: "invoice.pdf", content: Buffer.from("%PDF-1.7 test") };

const mail = (id: string, files: File[], opts: { from?: string; dmarc?: string; subject?: string } = {}) =>
  [
    `Authentication-Results: mx.cloudflare.net; dmarc=${opts.dmarc ?? "pass"} header.from=example.org`,
    `From: ${opts.from ?? "alice@example.org"}`,
    `To: ${BOX}`,
    `Subject: ${opts.subject ?? "Car insurance"}`,
    `Message-ID: <${id}@example.org>`,
    "MIME-Version: 1.0",
    'Content-Type: multipart/mixed; boundary="b"',
    "",
    "--b",
    "Content-Type: text/plain",
    "",
    "See attached.",
    ...files.flatMap((f) => [
      "--b",
      `Content-Type: ${f.type ?? "application/pdf"}`,
      "Content-Transfer-Encoding: base64",
      `Content-Disposition: ${f.disposition ?? "attachment"}${f.name ? `; filename="${f.name}"` : ""}`,
      "",
      f.content.toString("base64").replace(/(.{76})/g, "$1\r\n"),
    ]),
    "--b--",
    "",
  ].join("\r\n");

async function setup(routes: unknown = ROUTES) {
  const uploads: Array<{ url: string; auth: string; name: string; title: unknown; tags: unknown[]; body: Buffer }> = [];
  let answer: (name: string) => Response | Promise<Response> = () => new Response('"task-id"');
  const fetchMock = vi.fn(async (url: any, init: any) => {
    const form = init.body as FormData;
    const file = form.get("document") as unknown as File & Blob;
    const res = await answer(file.name!);
    if (res.ok)
      uploads.push({
        url: String(url),
        auth: init.headers.authorization,
        name: file.name!,
        title: form.get("title"),
        tags: form.getAll("tags"),
        body: Buffer.from(await file.arrayBuffer()),
      });
    return res;
  });
  const t = makeTestApp({ PAPERLESS_URL: "http://paperless:8000/", PAPERLESS_ROUTES: JSON.stringify(routes) }, { fetch: fetchMock as any });
  const admin = await setupAdmin(t);
  await addDomain(admin, "mail.example.test");
  const user = loginAs(t, "u@example.org", "admin");
  const created = await user.post("/v1/addresses", { site_name: "Papers", local_part: "papers" });
  expect(created.json.address.email).toBe(BOX);
  const waiting = () => t.deps.db.select().from(paperlessOutbox).all();
  const settle = (n: number) => vi.waitFor(() => expect(waiting()).toHaveLength(n));
  const receive = async (raw: string) => {
    const r = await ingest(t, BOX, raw);
    expect(r.status).toBe(200);
    return r.json;
  };
  return { t, user, uploads, fetchMock, waiting, settle, receive, reply: (f: typeof answer) => (answer = f) };
}

describe("Paperless-ngx", () => {
  it("files the mail and its attachments with the address's token and keeps nothing", async () => {
    const { t, uploads, settle, receive } = await setup();
    const raw = mail("1", [pdf]);
    expect(await receive(raw)).toMatchObject({ action: "store_only" });
    await settle(0);
    expect(uploads.map((u) => [u.name, u.title, u.auth, u.tags])).toEqual([
      ["Car insurance.eml", "Car insurance", "Token token-1", ["1", "2"]],
      ["invoice.pdf", null, "Token token-1", ["1", "2"]],
    ]);
    expect(uploads[0]!.url).toBe("http://paperless:8000/api/documents/post_document/");
    expect(uploads[0]!.body.toString()).toBe(raw);
    expect(uploads[1]!.body).toEqual(pdf.content);
    expect(t.deps.db.select().from(messageAttachments).all()).toEqual([]);
    expect(t.deps.db.select().from(messageRaw).all()).toEqual([]);
    // The sending server delivers it again: filed once.
    expect(await receive(raw)).toMatchObject({ duplicate: true });
    await settle(0);
    expect(uploads).toHaveLength(2);
  });

  it("shows its addresses apart and the state of each mail", async () => {
    const { t, user, settle, receive, reply } = await setup();
    const shop = (await user.post("/v1/addresses", { site_name: "Shop" })).json.address;
    expect(shop.paperless).toBe(false);
    const list = async (q: string) => (await user.get(`/v1/addresses?${q}`)).json.addresses.map((a: { email: string }) => a.email);
    expect(await list("paperless=true")).toEqual([BOX]);
    expect(await list("paperless=false")).toEqual([shop.email]);
    expect(await list("")).toHaveLength(2);

    const state = async (id: string) => {
      const m = (await user.get(`/v1/messages/${id}`)).json.message;
      return [m.paperless, m.paperless_error];
    };
    let release = () => {};
    reply(() => new Promise((ok) => (release = () => ok(new Response('"id"')))));
    const a = await receive(mail("1", [], { subject: "One" }));
    expect(await state(a.message_id)).toEqual(["pending", null]);
    release();
    await settle(0);
    expect(await state(a.message_id)).toEqual(["sent", null]);
    const other = await ingest(t, shop.email, mail("2", [pdf]));
    expect(await state(other.json.message_id)).toEqual([null, null]);
  });

  it("leaves out logos, signatures and invitations, but not photos and PDFs marked as inline", async () => {
    const { uploads, settle, receive } = await setup([{ address: BOX, token: "x" }]);
    await receive(
      mail("1", [
        { name: "logo.png", content: Buffer.alloc(INLINE_IMAGE_MIN - 1, 1), type: "image/png", disposition: "inline" },
        { name: "photo.jpg", content: Buffer.alloc(INLINE_IMAGE_MIN, 1), type: "image/jpeg", disposition: "inline" },
        { ...pdf, disposition: "inline" },
        { name: "signature.asc", content: Buffer.from("x"), type: "application/pgp-signature" },
        { name: "invite.ics", content: Buffer.from("x"), type: "text/calendar" },
        { content: Buffer.from("%PDF-2"), type: "application/pdf" },
      ]),
    );
    await settle(0);
    expect(uploads.map((u) => u.name)).toEqual(["photo.jpg", "invoice.pdf", "Car insurance 3.pdf"]);
  });

  it("retries while Paperless is down, without sending a part twice, and gives up after three days", async () => {
    const { t, uploads, waiting, settle, receive, reply } = await setup();
    let now = Date.now();
    t.deps.now = () => now;
    reply((name) => (name.endsWith(".pdf") ? new Response("down", { status: 502 }) : new Response('"id"')));
    const { message_id } = await receive(mail("1", [pdf]));
    await vi.waitFor(() => expect(waiting()[0]).toMatchObject({ attempts: 1, done: 1, lastError: "HTTP 502 down" }));
    expect(await deliverToPaperless(t.deps, message_id)).toBe(false); // not due yet
    now += 31_000;
    reply(() => new Response('"id"'));
    expect(await processPaperlessOutbox(t.deps)).toBe(1);
    expect(uploads.map((u) => u.name)).toEqual(["Car insurance.eml", "invoice.pdf"]);
    await settle(0);

    reply(() => new Response("bad token", { status: 401 }));
    const lost = await receive(mail("2", [pdf]));
    await vi.waitFor(() => expect(waiting()[0]?.attempts).toBe(1));
    now += GIVE_UP_MS;
    await processPaperlessOutbox(t.deps);
    expect(waiting()).toEqual([]);
    expect(t.deps.db.select().from(messages).where(eq(messages.id, lost.message_id)).get()).toMatchObject({
      paperless: "failed",
      paperlessError: "HTTP 401 bad token",
    });
  });

  it("goes on when Paperless refuses one file for good", async () => {
    const { t, uploads, settle, receive, reply } = await setup();
    reply((name) => (name.endsWith(".zip") ? new Response("File type not supported", { status: 400 }) : new Response('"id"')));
    await receive(mail("1", [{ name: "all.zip", content: Buffer.from("PK"), type: "application/zip" }, pdf]));
    await settle(0);
    expect(t.deps.db.select().from(messages).get()).toMatchObject({
      paperless: "refused",
      paperlessError: "all.zip: HTTP 400 File type not supported",
    });
    expect(uploads.map((u) => u.name)).toEqual(["Car insurance.eml", "invoice.pdf"]);
  });

  it("does not file quarantined mail or mail for other addresses", async () => {
    const { t, user, waiting, fetchMock, receive } = await setup();
    const other = (await user.post("/v1/addresses", { site_name: "Shop" })).json.address;
    await ingest(t, other.email, mail("1", [pdf]));
    const rule = await user.post("/v1/rules", {
      name: "hold",
      conditions: [{ type: "subject_contains", value: "suspicious" }],
      actions: [{ type: "quarantine" }],
    });
    expect(rule.status).toBe(201);
    await receive(mail("2", [pdf], { subject: "suspicious" }));
    expect(waiting()).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("checks the settings without ever printing a token", () => {
    const load = (PAPERLESS_ROUTES: string, PAPERLESS_URL = "http://paperless:8000") => {
      try {
        loadConfig({ NODE_ENV: "test", PAPERLESS_ROUTES, PAPERLESS_URL });
        return "";
      } catch (e) {
        return (e as Error).message;
      }
    };
    expect(load(JSON.stringify(ROUTES))).toBe("");
    expect(load(JSON.stringify(ROUTES), "")).toMatch(/needs PAPERLESS_URL/);
    expect(load(JSON.stringify([ROUTES[0], ROUTES[0]]))).toMatch(/listed twice/);
    for (const bad of [
      '[{"token":"s3cret-token"',
      '[{"address":"nope","token":"s3cret-token"}]',
      '[{"address":"a@b.fr","token":"s3cret-token","tag":[1]}]',
    ]) {
      expect(load(bad)).toMatch(/PAPERLESS_ROUTES/);
      expect(load(bad)).not.toContain("s3cret");
    }
  });
});
