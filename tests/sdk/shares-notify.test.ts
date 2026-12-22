import { describe, expect, it } from "vitest";
import { sdkFixture } from "./setup.js";

describe("SDK: shares and notification channels", () => {
  it("creates, renews and stops a share", async () => {
    const { admin, tm } = await sdkFixture();
    await expect(tm.shares.create({ addressIds: ["adr_x"] })).rejects.toMatchObject({ status: 403, code: "sharing_disabled" });
    await admin.put("/v1/admin/sharing", { enabled: true });
    const a = await tm.addresses.create({ siteName: "Shop" });
    const s = await tm.shares.create({ name: "Family", addressIds: [a.id], password: "family secret", expiresInDays: 7 });
    expect(s).toMatchObject({ name: "Family", address_ids: [a.id], has_password: true, subscribers: 0 });
    const renewed = await tm.shares.update(s.id, { newLink: true, password: null });
    expect(renewed.has_password).toBe(false);
    expect(renewed.url).not.toBe(s.url);
    const cat = await tm.categories.create({ name: "Team" });
    expect(await tm.shares.create({ categoryId: cat.id })).toMatchObject({ category_id: cat.id, address_ids: null });
    await tm.shares.delete(s.id);
    expect(await tm.shares.list()).toHaveLength(1);
  });

  it("sets a channel's options, the channels of an address or category, and quiet hours", async () => {
    const { tm } = await sdkFixture();
    const a = await tm.addresses.create({ siteName: "Shop", category: "Dev", createCategory: true });
    const ch = await tm.notifications.create({
      kind: "discord",
      name: "Discord",
      url: "https://discord.example.com/api/webhooks/1/x",
      events: ["code.received"],
      scope: { address_ids: [a.id] },
      options: { priorities: { "code.received": "urgent" } },
      titleTemplate: "{site}: {code}",
      codesOnly: true,
      groupSeconds: 0,
    });
    expect(ch).toMatchObject({ kind: "discord", scope: { address_ids: [a.id] }, codes_only: true, group_seconds: 0 });
    expect(ch.title_template).toBe("{site}: {code}");
    expect((await tm.notifications.update(ch.id, { scope: null })).scope).toBeNull();
    expect(await tm.addresses.setNotify(a.id, { mode: "only", target_ids: [ch.id] })).toEqual({ mode: "only", target_ids: [ch.id] });
    expect((await tm.addresses.get(a.id)).notify.mode).toBe("only");
    expect(await tm.categories.setNotify(a.category_id!, { mode: "mute" })).toEqual({ mode: "mute" });
    const q = { enabled: true, start: "22:00", end: "07:00", tz: "Europe/Paris", summary: true };
    expect(await tm.notifications.setQuietHours(q)).toEqual(q);
    expect(await tm.notifications.quietHours()).toEqual(q);
  });
});
