import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import { addDomain, ingest, loginAs, makeTestApp, setupAdmin } from "../helpers.js";
import { messages, paperlessAccounts, paperlessOutbox } from "../../app/server/db/schema.js";

const SECRET = "paperless-test-secret-0123456789abcdef";
const PDF = [
  "From: shop@example.org",
  "Subject: Your invoice",
  "Message-ID: <ID@example.org>",
  "MIME-Version: 1.0",
  'Content-Type: multipart/mixed; boundary="b"',
  "",
  "--b",
  "Content-Type: text/plain",
  "",
  "Attached.",
  "--b",
  "Content-Type: application/pdf",
  'Content-Disposition: attachment; filename="invoice.pdf"',
  "",
  "%PDF",
  "--b--",
  "",
].join("\r\n");

async function setup(env: Record<string, string> = {}) {
  const uploads: Array<{ url: string; auth: string; name: string; tags: unknown[] }> = [];
  let tagStatus = 200;
  const fetchMock = vi.fn(async (url: any, init: any) => {
    const auth = init.headers.authorization as string;
    if (String(url).includes("/api/tags/")) {
      if (auth === "Token wrong") return new Response("{}", { status: 401 });
      return tagStatus === 200
        ? Response.json({ results: [{ id: 4, name: "Invoice", color: "#fff" }] })
        : new Response("", { status: tagStatus });
    }
    const form = init.body as FormData;
    uploads.push({ url: String(url), auth, name: (form.get("document") as File).name, tags: form.getAll("tags") });
    return new Response('"id"');
  });
  const t = makeTestApp({ APP_SECRET: SECRET, ...env }, { fetch: fetchMock as any });
  const admin = await setupAdmin(t);
  await addDomain(admin);
  const user = loginAs(t, "u@example.org");
  const address = (await user.post("/v1/addresses", { site_name: "Shop" })).json.address;
  const settle = () => vi.waitFor(() => expect(t.deps.db.select().from(paperlessOutbox).all()).toEqual([]));
  return { t, admin, user, address, uploads, fetchMock, settle, tagStatus: (n: number) => (tagStatus = n) };
}

describe("Paperless-ngx settings in the app", () => {
  it("connects a user and files the mail of the addresses they choose", async () => {
    const { t, admin, user, address, uploads, settle } = await setup();
    expect((await user.get("/v1/paperless")).json.paperless).toMatchObject({ available: false, connected: false });
    expect((await user.put("/v1/paperless/account", { token: "good" })).status).toBe(400);
    expect((await user.put("/v1/admin/paperless", { url: "http://paperless:8000" })).status).toBe(403);
    expect((await admin.put("/v1/admin/paperless", { url: "file:///etc/passwd" })).status).toBe(400);
    expect((await admin.put("/v1/admin/paperless", { url: "http://paperless:8000/" })).json.paperless.url).toBe("http://paperless:8000");

    expect((await user.put(`/v1/paperless/addresses/${address.id}`, {})).status).toBe(400);
    expect((await user.put("/v1/paperless/account", { token: "wrong" })).json.error.message).toMatch(/refused/);
    const connected = await user.put("/v1/paperless/account", { token: "good" });
    expect(connected.json.paperless).toMatchObject({ available: true, connected: true, url: null });
    expect(JSON.stringify(connected.json)).not.toContain("good");
    expect(t.deps.db.select().from(paperlessAccounts).get()!.tokenEnc).toMatch(/^v1:/);
    expect((await user.get("/v1/paperless/tags")).json).toEqual({ readable: true, tags: [{ id: 4, name: "Invoice" }] });

    const set = await user.put(`/v1/paperless/addresses/${address.id}`, { tags: [4] });
    expect(set.json.paperless.addresses).toEqual([
      { address_id: address.id, email: address.email, site_name: "Shop", tags: [4], content: "attachments", locked: false },
    ]);
    expect((await user.get("/v1/addresses?paperless=true")).json.addresses).toMatchObject([{ id: address.id, paperless: true }]);
    expect((await user.get("/v1/addresses?paperless=false")).json.addresses).toEqual([]);
    expect((await user.get(`/v1/addresses/${address.id}`)).json.address.paperless).toBe(true);

    await ingest(t, address.email, PDF.replace("ID@", "1@"));
    await settle();
    expect(uploads).toEqual([
      { url: "http://paperless:8000/api/documents/post_document/", auth: "Token good", name: "invoice.pdf", tags: ["4"] },
    ]);

    await user.del("/v1/paperless/account");
    expect((await user.get("/v1/addresses?paperless=true")).json.addresses).toEqual([]);
    const r = await ingest(t, address.email, PDF.replace("ID@", "2@"));
    expect(t.deps.db.select().from(messages).where(eq(messages.id, r.json.message_id)).get()!.paperless).toBeNull();
  });

  it("accepts a token that may only add documents", async () => {
    const { user, tagStatus } = await setup({ PAPERLESS_URL: "http://paperless:8000" });
    tagStatus(403);
    expect((await user.put("/v1/paperless/account", { token: "add-only" })).status).toBe(200);
    expect((await user.get("/v1/paperless/tags")).json).toEqual({ readable: false, tags: [] });
    tagStatus(500);
    expect((await user.put("/v1/paperless/account", { token: "x" })).json.error.message).toMatch(/HTTP 500/);
  });

  it("keeps PAPERLESS_URL and PAPERLESS_ROUTES in charge, and users apart", async () => {
    const { t, admin, user, address } = await setup({
      PAPERLESS_URL: "http://paperless:8000",
      PAPERLESS_ROUTES: JSON.stringify([{ address: "papers@mail.example.test", token: "env-token" }]),
    });
    expect((await admin.put("/v1/admin/paperless", { url: "http://other" })).status).toBe(409);
    const papers = (await user.post("/v1/addresses", { site_name: "Papers", local_part: "papers" })).json.address;
    await user.put("/v1/paperless/account", { token: "good" });
    expect((await user.put(`/v1/paperless/addresses/${papers.id}`, {})).status).toBe(409);
    const out = await user.get("/v1/paperless");
    expect(out.json.paperless.addresses).toMatchObject([{ email: papers.email, locked: true }]);
    expect(JSON.stringify(out.json)).not.toContain("env-token");
    const other = loginAs(t, "other@example.org");
    expect((await other.get("/v1/paperless")).json.paperless).toMatchObject({ connected: false, addresses: [] });
    expect((await other.put(`/v1/paperless/addresses/${address.id}`, {})).status).toBe(404);
  });

  it("files the mail a rule matches, once, with the rule's own tags", async () => {
    const { t, user, address, uploads, settle } = await setup({ PAPERLESS_URL: "http://paperless:8000" });
    const rule = {
      name: "Invoices",
      conditions: [{ type: "subject_contains", value: "invoice" }, { type: "has_attachments" }],
      actions: [{ type: "paperless", content: "both", tags: [7] }],
    };
    expect((await user.post("/v1/rules", rule)).json.error.message).toMatch(/Connect Paperless/);
    await user.put("/v1/paperless/account", { token: "good" });
    const { id } = (await user.post("/v1/rules", rule)).json.rule;
    const state = (r: any) => t.deps.db.select().from(messages).where(eq(messages.id, r.json.message_id)).get()!;

    const first = await ingest(t, address.email, PDF.replace("ID@", "1@"));
    await settle();
    expect(uploads.map((u) => [u.name, u.tags])).toEqual([
      ["Your invoice.eml", ["7"]],
      ["invoice.pdf", ["7"]],
    ]);
    expect(state(first).paperless).toBe("sent");
    const other = await ingest(t, address.email, PDF.replace("ID@", "2@").replace("Your invoice", "Hello"));
    expect(state(other).paperless).toBeNull();

    // The address's own setting comes first, and the mail is not filed twice.
    await user.put(`/v1/paperless/addresses/${address.id}`, { tags: [4] });
    await ingest(t, address.email, PDF.replace("ID@", "3@"));
    await settle();
    expect(uploads.slice(2).map((u) => [u.name, u.tags])).toEqual([["invoice.pdf", ["4"]]]);

    // Disconnected: the mail says so instead of silently not being filed, and the rule can still be turned off.
    await user.del("/v1/paperless/account");
    const lost = await ingest(t, address.email, PDF.replace("ID@", "4@"));
    expect(state(lost)).toMatchObject({ paperless: "failed", paperlessError: expect.stringMatching(/not connected/) });
    expect((await user.patch(`/v1/rules/${id}`, { enabled: false })).status).toBe(200);
  });

  it("does not file blocked or quarantined mail for a rule", async () => {
    const { t, user, address, uploads, fetchMock } = await setup({ PAPERLESS_URL: "http://paperless:8000" });
    await user.put("/v1/paperless/account", { token: "good" });
    fetchMock.mockClear();
    const file = { type: "paperless", content: "both" };
    for (const type of ["quarantine", "block"])
      await user.post("/v1/rules", {
        name: type,
        conditions: [{ type: "subject_contains", value: type }],
        actions: [{ type }, file],
      });
    await ingest(t, address.email, PDF.replace("Your invoice", "quarantine"));
    await ingest(t, address.email, PDF.replace("Your invoice", "block").replace("ID@", "2@"));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(uploads).toEqual([]);
  });

  it("needs APP_SECRET to store a token", async () => {
    const { user } = await setup({ APP_SECRET: "", PAPERLESS_URL: "http://paperless:8000" });
    expect((await user.get("/v1/paperless")).json.paperless.can_store_token).toBe(false);
    expect((await user.put("/v1/paperless/account", { token: "good" })).json.error.message).toMatch(/APP_SECRET/);
  });
});
