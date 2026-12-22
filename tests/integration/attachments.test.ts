import { describe, expect, it } from "vitest";
import { addDomain, ingest, loginAs, makeTestApp, setupAdmin } from "../helpers.js";
import { messageAttachments } from "../../app/server/db/schema.js";
import { attachmentDisposition } from "../../app/server/services/attachments.js";
import { runRetention } from "../../app/server/services/retention.js";

const DAY = 86400_000;

const mail = (id: string, files: Array<{ name: string; content: Buffer; type?: string }>) =>
  [
    "From: Shop <no-reply@shop.example>",
    "To: someone@mail.example.test",
    "Subject: Your invoice",
    `Message-ID: <${id}@shop.example>`,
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
      `Content-Disposition: attachment; filename="${f.name}"`,
      "",
      f.content.toString("base64").replace(/(.{76})/g, "$1\r\n"),
    ]),
    "--b--",
    "",
  ].join("\r\n");

async function setup(env: Record<string, string>) {
  const t = makeTestApp(env);
  const admin = await setupAdmin(t);
  await addDomain(admin, "mail.example.test");
  const user = loginAs(t, "u@example.org");
  const a = (await user.post("/v1/addresses", { site_name: "Shop" })).json.address;
  const receive = async (id: string, files: Parameters<typeof mail>[1]) => {
    expect((await ingest(t, a.email, mail(id, files))).status).toBe(200);
    const m = (await user.get(`/v1/addresses/${a.id}/messages`)).json.messages[0];
    return (await user.get(`/v1/messages/${m.id}`)).json.message;
  };
  const stored = () => t.deps.db.select({ size: messageAttachments.size }).from(messageAttachments).all().length;
  return { t, user, a, receive, stored };
}

describe("attachments", () => {
  it("are only listed by default", async () => {
    const { receive, stored } = await setup({});
    const m = await receive("1", [{ name: "invoice.pdf", content: Buffer.from("%PDF") }]);
    expect(m.attachments).toEqual([{ filename: "invoice.pdf", mime_type: "application/pdf", size: 4, inline: false, id: null }]);
    expect(stored()).toBe(0);
  });

  it("can be downloaded while kept, by their owner only, never with the sender's type", async () => {
    const { t, user, receive, stored } = await setup({ ATTACHMENTS_KEEP_DAYS: "7" });
    const content = Buffer.from([0, 1, 2, 250, 251, 13, 10, 255]);
    const m = await receive("1", [{ name: "page.html", content, type: "text/html" }]);
    const path = `/v1/messages/${m.id}/attachments/${m.attachments[0].id}`;
    const res = await t.app.request(path, { headers: { cookie: user.cookie } });
    expect(res.status).toBe(200);
    expect(Buffer.from(await res.arrayBuffer())).toEqual(content);
    expect(res.headers.get("content-type")).toBe("application/octet-stream");
    expect(res.headers.get("content-disposition")).toContain('attachment; filename="page.html"');
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");

    expect((await loginAs(t, "other@example.org").get(path)).status).toBe(404);
    expect((await t.app.request(path)).status).toBe(401);

    // Past the limit the file goes, the mail stays.
    const now = t.deps.now();
    t.deps.now = () => now + 8 * DAY;
    runRetention(t.deps);
    expect(stored()).toBe(0);
    expect((await user.get(`/v1/messages/${m.id}`)).json.message.attachments[0]).toMatchObject({ filename: "page.html", id: null });
  });

  it("respect the size limits: per mail, then for the server (oldest first)", async () => {
    const { t, receive, stored } = await setup({ ATTACHMENTS_KEEP_DAYS: "7", ATTACHMENTS_MAX_MB: "0.001", ATTACHMENTS_TOTAL_MB: "0.002" });
    let now = Date.now();
    t.deps.now = () => (now += 1000);
    const first = await receive("1", [
      { name: "big.bin", content: Buffer.alloc(2000) },
      { name: "small.bin", content: Buffer.alloc(900) },
    ]);
    expect(first.attachments.map((x: any) => !!x.id)).toEqual([false, true]);
    await receive("2", [{ name: "b.bin", content: Buffer.alloc(900) }]);
    expect(stored()).toBe(2);
    const third = await receive("3", [{ name: "c.bin", content: Buffer.alloc(900) }]);
    expect(stored()).toBe(2);
    expect(third.attachments[0].id).not.toBeNull();
  });

  it("names chosen by the sender cannot break the header or point to a path", () => {
    expect(attachmentDisposition(null)).toBe(`attachment; filename="attachment"; filename*=UTF-8''attachment`);
    expect(attachmentDisposition('../../a\r\nSet-Cookie: x".pdf')).not.toMatch(/[\r\n]|\/|x"\./);
    expect(attachmentDisposition("reçu 100%.pdf")).toBe(`attachment; filename="re_u 100_.pdf"; filename*=UTF-8''re%C3%A7u%20100%25.pdf`);
  });
});
