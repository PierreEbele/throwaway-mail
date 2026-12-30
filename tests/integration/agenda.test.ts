import { describe, expect, it } from "vitest";
import { addDomain, ingest, loginAs, makeTestApp, setupAdmin } from "../helpers.js";
import { remindDeadlines } from "../../app/server/services/deadlines.js";
import { runRetention } from "../../app/server/services/retention.js";

const DAY = 86400_000;
const stamp = (ts: number) => new Date(ts).toISOString().replace(/[-:]|\.\d{3}/g, "");

interface Invite {
  at: number;
  uid?: string;
  title?: string;
  method?: string;
  sequence?: number;
  from?: string;
}
const mail = (o: Invite) =>
  [
    `From: ${o.from ?? "alice@club.example"}`,
    "Subject: Invitation",
    `Message-ID: <${Math.random()}@club.example>`,
    "MIME-Version: 1.0",
    'Content-Type: multipart/mixed; boundary="b"',
    "",
    "--b",
    "Content-Type: text/plain",
    "",
    "Come!",
    ...["text/calendar; charset=utf-8; method=REQUEST", 'application/ics; name="invite.ics"'].flatMap((type) => [
      "--b",
      `Content-Type: ${type}`,
      "",
      "BEGIN:VCALENDAR",
      `METHOD:${o.method ?? "REQUEST"}`,
      "BEGIN:VEVENT",
      `UID:${o.uid ?? "party"}`,
      `SEQUENCE:${o.sequence ?? 0}`,
      `SUMMARY:${o.title ?? "Party"}`,
      `DTSTART:${stamp(o.at)}`,
      `DTEND:${stamp(o.at + 3600_000)}`,
      "END:VEVENT",
      "END:VCALENDAR",
    ]),
    "--b--",
    "",
  ].join("\r\n");

async function setup() {
  const t = makeTestApp({ RETENTION_DAYS: "0" });
  await addDomain(await setupAdmin(t));
  const user = loginAs(t, "u@example.org");
  let shift = 0;
  const real = t.deps.now;
  t.deps.now = () => real() + shift;
  const a = (await user.post("/v1/addresses", { site_name: "Club" })).json.address;
  const items = async (who = user) => (await who.get("/v1/agenda")).json.items;
  const receive = async (o: Invite) => (await ingest(t, a.email, mail(o))).json.message_id as string;
  const feed = async (token: string) => {
    const r = await t.app.request(`/feeds/calendar/${token}.ics`);
    return { status: r.status, text: await r.text() };
  };
  return { t, user, a, items, receive, feed, advance: (ms: number) => (shift += ms) };
}

describe("agenda", () => {
  it("proposes an invitation, then puts it in the feed once added", async () => {
    const { t, user, items, receive, feed } = await setup();
    const at = Math.floor((t.deps.now() + 5 * DAY) / 1000) * 1000;
    const id = await receive({ at });
    const [e, ...others] = await items();
    expect(others).toEqual([]);
    expect(e).toMatchObject({ kind: "event", status: "proposed", title: "Party", starts_at: at, message_id: id, site_name: "Club" });

    const { feed_token } = (await user.post("/v1/agenda/feed", { enabled: true })).json;
    expect((await feed(feed_token)).text).not.toContain("VEVENT");
    await user.patch(`/v1/agenda/${e.id}`, { status: "added" });
    expect((await feed(feed_token)).text).toContain("SUMMARY:Party");
    await user.post("/v1/agenda/feed", { enabled: false });
    expect((await feed(feed_token)).status).toBe(404);
    expect((await feed("x".repeat(32))).status).toBe(404);
  });

  it("follows the sender's changes and cancellation, and nobody else's", async () => {
    const { t, user, items, receive } = await setup();
    const at = Math.floor((t.deps.now() + 5 * DAY) / 1000) * 1000;
    await receive({ at, sequence: 1 });
    await user.patch(`/v1/agenda/${(await items())[0].id}`, { status: "added" });
    await receive({ at, title: "Hijacked", sequence: 5, from: "mallory@evil.example" });
    await receive({ at, title: "Old version", sequence: 0 });
    expect(await items()).toMatchObject([{ title: "Party", status: "added" }]);
    await receive({ at: at + DAY, title: "Party (moved)", sequence: 2 });
    expect(await items()).toMatchObject([{ title: "Party (moved)", status: "added", starts_at: at + DAY }]);
    await receive({ at, method: "CANCEL", sequence: 3 });
    const [e] = await items();
    expect(e.status).toBe("cancelled");
    expect((await user.patch(`/v1/agenda/${e.id}`, { status: "added" })).status).toBe(400);
  });

  it("ignores past events, forgets them later, and keeps users apart", async () => {
    const { t, user, items, receive, advance } = await setup();
    await receive({ at: t.deps.now() - 10 * DAY, uid: "old" });
    expect(await items()).toEqual([]);
    await receive({ at: t.deps.now() + DAY });
    const other = loginAs(t, "other@example.org");
    expect(await items(other)).toEqual([]);
    expect((await other.patch(`/v1/agenda/${(await items())[0].id}`, { status: "added" })).status).toBe(404);
    advance(3 * DAY);
    expect(await items(user)).toEqual([]);
    advance(40 * DAY);
    runRetention(t.deps);
    expect(t.deps.db.$client.prepare("select count(*) n from agenda_items").get()).toEqual({ n: 0 });
  });
});

describe("deadlines", () => {
  const text = (body: string, from = "billing@club.example") =>
    `From: ${from}\r\nSubject: Your account\r\nMessage-ID: <${Math.random()}@x>\r\nContent-Type: text/plain\r\n\r\n${body}\r\n`;

  it("adds the end of a trial and reminds of it once, some days before", async () => {
    const { t, user, a, items, advance } = await setup();
    const sent: Array<{ event: string; data: Record<string, unknown> }> = [];
    t.deps.fetch = (async (_url: unknown, init?: RequestInit) => {
      sent.push(JSON.parse(String(init!.body)));
      return new Response("ok");
    }) as typeof fetch;
    await user.put("/v1/settings/notifications", {
      quiet_hours: { enabled: false, start: "22:00", end: "07:00", tz: "Europe/Paris", summary: true },
    });
    await user.post("/v1/notify-targets", { kind: "webhook", name: "hook", url: "https://hook.example.org/x", events: ["deadline.soon"] });
    const day = new Date(t.deps.now() + 10 * DAY).toISOString().slice(0, 10);
    await ingest(t, a.email, text(`Your free trial ends on ${day}.`));
    await ingest(t, a.email, text(`Reminder: your free trial ends on ${day}.`));
    expect(await items()).toMatchObject([{ kind: "trial_end", day, status: "added", title: "Trial ends: Club" }]);

    expect(remindDeadlines(t.deps)).toBe(0);
    advance(5 * DAY);
    expect(remindDeadlines(t.deps)).toBe(0);
    advance(3 * DAY);
    expect(remindDeadlines(t.deps)).toBe(1);
    expect(remindDeadlines(t.deps)).toBe(0);
    await expect.poll(() => sent.length).toBe(1);
    expect(JSON.stringify(sent[0])).toContain(day);
  });

  it("reads mail that only has an HTML part", async () => {
    const { t, a, items } = await setup();
    const day = new Date(t.deps.now() + 10 * DAY).toISOString().slice(0, 10);
    const html = `<table><tr><td>Next billing date</td></tr><tr><td><b>${day}</b></td></tr></table>`;
    await ingest(t, a.email, text(html).replace("text/plain", "text/html"));
    expect(await items()).toMatchObject([{ kind: "renewal", day }]);
  });

  it("keeps quiet about dismissed ones, and when reminders are off", async () => {
    const { t, user, a, items, advance } = await setup();
    const day = (n: number) => new Date(t.deps.now() + n * DAY).toISOString().slice(0, 10);
    await ingest(t, a.email, text(`Your plan renews on ${day(3)}.`));
    await ingest(t, a.email, text(`Your free trial ends on ${day(4)}.`));
    const [first] = await items();
    await user.patch(`/v1/agenda/${first.id}`, { status: "dismissed" });
    expect((await user.put("/v1/agenda/reminder", { days: 0 })).status).toBe(200);
    advance(2 * DAY);
    expect(remindDeadlines(t.deps)).toBe(0);
    expect((await user.put("/v1/agenda/reminder", { days: 7 })).json).toEqual({ reminder_days: 7 });
    expect(remindDeadlines(t.deps)).toBe(1);
    expect((await user.put("/v1/agenda/reminder", { days: 99 })).status).toBe(400);
  });
});
