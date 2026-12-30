import { describe, expect, it } from "vitest";
import { addDomain, fixture, ingest, loginAs, makeTestApp, setupAdmin, simpleEml } from "../helpers.js";
import { runRetention } from "../../app/server/services/retention.js";

const DAY = 86400_000;
const UPS = "1Z999AA10123456784";

async function setup() {
  const t = makeTestApp({ RETENTION_DAYS: "0" });
  await addDomain(await setupAdmin(t));
  const user = loginAs(t, "u@example.org");
  let shift = 0;
  const real = t.deps.now;
  t.deps.now = () => real() + shift;
  const a = (await user.post("/v1/addresses", { site_name: "Shop" })).json.address;
  const list = async (who = user) => (await who.get("/v1/parcels")).json.parcels;
  return { t, user, a, list, advance: (ms: number) => (shift += ms) };
}

describe("parcels", () => {
  it("follows one parcel through several mails", async () => {
    const { t, user, a, list } = await setup();
    const first = await ingest(t, a.email, fixture("shipping-notification.eml"));
    expect(await list()).toMatchObject([
      {
        carrier: "ups",
        number: UPS,
        url: `https://www.ups.com/track?tracknum=${UPS}`,
        site_name: "Shop",
        message_id: first.json.message_id,
        delivered_at: null,
      },
    ]);
    const last = await ingest(t, a.email, simpleEml({ subject: "Your package was delivered", text: `Tracking number: ${UPS}` }));
    const [p, ...others] = await list();
    expect(others).toEqual([]);
    expect(p).toMatchObject({ message_id: last.json.message_id, delivered_at: expect.any(Number) });
    await user.patch(`/v1/parcels/${p.id}`, { delivered: false });
    expect((await list())[0].delivered_at).toBeNull();
    // The parcel outlives its mail.
    await user.del(`/v1/messages/${last.json.message_id}`);
    expect((await list())[0]).toMatchObject({ message_id: null, subject: null });
    await user.del(`/v1/parcels/${p.id}`);
    expect(await list()).toEqual([]);
  });

  it("ignores quarantined and suspicious mail", async () => {
    const { t, user, list } = await setup();
    const shop = (await user.post("/v1/addresses", { site_name: "PayPal", site_url: "https://paypal.com" })).json.address;
    await ingest(t, shop.email, simpleEml({ from: "x@paypa1.com", text: `UPS tracking number: ${UPS}` }));
    await user.post("/v1/rules", {
      name: "hold",
      conditions: [{ type: "subject_contains", value: "parcel" }],
      actions: [{ type: "quarantine" }],
    });
    await ingest(t, shop.email, simpleEml({ subject: "Your parcel", from: "a@paypal.com", text: `UPS tracking number: ${UPS}` }));
    expect(await list()).toEqual([]);
  });

  it("keeps users apart and forgets old parcels", async () => {
    const { t, a, list, advance } = await setup();
    await ingest(t, a.email, fixture("shipping-notification.eml"));
    const other = loginAs(t, "other@example.org");
    expect(await list(other)).toEqual([]);
    expect((await other.del(`/v1/parcels/${(await list())[0].id}`)).status).toBe(404);
    advance(89 * DAY);
    runRetention(t.deps);
    const later = loginAs(t, "u@example.org");
    expect(await list(later)).toHaveLength(1);
    advance(2 * DAY);
    runRetention(t.deps);
    expect(await list(later)).toEqual([]);
  });
});
