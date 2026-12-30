import { describe, expect, it } from "vitest";
import { addDomain, ingest, loginAs, makeTestApp, setupAdmin, simpleEml } from "../helpers.js";
import { runRetention } from "../../app/server/services/retention.js";
import { wakeSnoozed } from "../../app/server/services/snooze.js";

const HOUR = 3600_000;
const DAY = 24 * HOUR;

async function setup() {
  const t = makeTestApp({ RETENTION_DAYS: "30" });
  await addDomain(await setupAdmin(t));
  const user = loginAs(t, "u@example.org");
  const sent: any[] = [];
  t.deps.fetch = (async (_u: any, init: any) => (sent.push(init.body), new Response("ok"))) as any;
  let shift = 0;
  const real = t.deps.now;
  t.deps.now = () => real() + shift;
  const a = (await user.post("/v1/addresses", { site_name: "Shop" })).json.address;
  const receive = async (subject: string) => (await ingest(t, a.email, simpleEml({ subject, text: subject }))).json.message_id as string;
  const inbox = async () => (await user.get(`/v1/addresses/${a.id}/messages`)).json.messages.map((m: any) => m.subject);
  const unread = async () => (await user.get(`/v1/addresses/${a.id}`)).json.address.unread_count;
  return { t, user, a, sent, receive, inbox, unread, advance: (ms: number) => (shift += ms) };
}

describe("mail put off for later", () => {
  it("leaves the inbox, then comes back unread with a notification, even in quiet hours", async () => {
    const { t, user, a, sent, receive, inbox, unread, advance } = await setup();
    await user.post("/v1/notify-targets", {
      kind: "ntfy",
      name: "phone",
      url: "https://ntfy.example.com/topic",
      events: ["message.reminder"],
    });
    const hm = (ms: number) => new Date(t.deps.now() + ms).toISOString().slice(11, 16);
    // Quiet hours cover the moment it comes back (6 h from now).
    expect(
      (await user.put("/v1/settings/notifications", { quiet_hours: { enabled: true, start: hm(5 * HOUR), end: hm(8 * HOUR), tz: "UTC" } }))
        .status,
    ).toBe(200);
    const id = await receive("Concert");
    await receive("Other");
    const until = t.deps.now() + 5 * HOUR;
    expect((await user.patch(`/v1/messages/${id}`, { snooze_until: until })).status).toBe(200);
    expect(await inbox()).toEqual(["Other"]);
    expect(await unread()).toBe(1);
    expect((await user.get("/v1/snoozed")).json.messages).toMatchObject([{ id, site_name: "Shop", snoozed_until: until }]);

    // Archiving the whole inbox does not touch what is put off.
    expect((await user.post(`/v1/addresses/${a.id}/messages/bulk`, { action: "archive", scope: "inbox" })).json.affected).toBe(1);
    expect(wakeSnoozed(t.deps)).toBe(0);
    advance(6 * HOUR);
    expect(wakeSnoozed(t.deps)).toBe(1);
    expect(wakeSnoozed(t.deps)).toBe(0);
    expect(await inbox()).toEqual(["Concert"]);
    expect(await unread()).toBe(1);
    expect((await user.get("/v1/snoozed")).json.messages).toEqual([]);
    await new Promise((r) => setTimeout(r, 20));
    expect(sent).toHaveLength(1);
  });

  it("can be cancelled, and archiving cancels it", async () => {
    const { t, user, receive, inbox } = await setup();
    const id = await receive("A");
    await user.patch(`/v1/messages/${id}`, { snooze_until: t.deps.now() + HOUR });
    await user.patch(`/v1/messages/${id}`, { snooze_until: null });
    expect(await inbox()).toEqual(["A"]);
    await user.patch(`/v1/messages/${id}`, { snooze_until: t.deps.now() + HOUR });
    await user.patch(`/v1/messages/${id}`, { archived: true });
    expect((await user.get(`/v1/messages/${id}`)).json.message).toMatchObject({ snoozed_until: null });
  });

  it("is not deleted by retention while it waits, nor right after it is back", async () => {
    const { t, user, receive, advance } = await setup();
    const id = await receive("Warranty");
    await receive("Old");
    await user.patch(`/v1/messages/${id}`, { snooze_until: t.deps.now() + 60 * DAY });
    advance(61 * DAY);
    expect(runRetention(t.deps)).toBe(1);
    wakeSnoozed(t.deps);
    expect(runRetention(t.deps)).toBe(0);
    const me = loginAs(t, "u@example.org");
    expect((await me.get(`/v1/messages/${id}`)).status).toBe(200);
    advance(31 * DAY);
    expect(runRetention(t.deps)).toBe(1);
  });

  it("refuses the past, more than a year, and other users' mail", async () => {
    const { t, user, receive } = await setup();
    const id = await receive("A");
    for (const at of [t.deps.now() - 1, t.deps.now() + 400 * DAY])
      expect((await user.patch(`/v1/messages/${id}`, { snooze_until: at })).status).toBe(400);
    expect((await user.patch(`/v1/messages/${id}`, { snooze_until: t.deps.now() + HOUR, archived: true })).status).toBe(400);
    const other = loginAs(t, "other@example.org");
    expect((await other.patch(`/v1/messages/${id}`, { snooze_until: t.deps.now() + HOUR })).status).toBe(404);
    expect((await other.get("/v1/snoozed")).json.messages).toEqual([]);
  });
});
