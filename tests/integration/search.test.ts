import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { addDomain, ingest, loginAs, makeTestApp, setupAdmin, simpleEml } from "../helpers.js";
import { users } from "../../app/server/db/schema.js";

async function setup() {
  const t = makeTestApp();
  const admin = await setupAdmin(t);
  await addDomain(admin, "mail.example.test");
  const user = loginAs(t, "u@example.org");
  const shop = (await user.post("/v1/addresses", { site_name: "Shop" })).json.address;
  const forum = (await user.post("/v1/addresses", { site_name: "Forum" })).json.address;
  await ingest(t, shop.email, simpleEml({ subject: "Votre réservation", text: "Billet Paris-Lyon confirmé, voiture 12, place 7B" }));
  await ingest(t, forum.email, simpleEml({ subject: "Welcome", text: '100% free_plan for "new" members' }));
  const find = async (q: string) =>
    (await user.get(`/v1/search?q=${encodeURIComponent(q)}`)).json.messages.map((m: any) => m.subject as string);
  const sites = async (q: string) =>
    (await user.get(`/v1/addresses?q=${encodeURIComponent(q)}`)).json.addresses.map((a: any) => a.site_name as string);
  const indexed = () => (t.deps.db.$client.prepare("select count(*) n from message_search").get() as { n: number }).n;
  return { t, user, shop, forum, find, sites, indexed };
}

describe("search", () => {
  it("finds words anywhere in the mail, in any order, without case or accents", async () => {
    const { find, sites, user } = await setup();
    expect(await find("RESERVATION")).toEqual(["Votre réservation"]);
    expect(await find("lyon billet")).toEqual(["Votre réservation"]);
    expect(await find("servat")).toEqual(["Votre réservation"]); // inside a word
    expect(await find("lyon welcome")).toEqual([]);
    expect(await find("7B")).toEqual(["Votre réservation"]); // too short for the index
    expect(await find("place 7B")).toEqual(["Votre réservation"]);
    expect(await sites("confirme")).toEqual(["Shop"]);
    expect(await sites("foru")).toEqual(["Forum"]); // the address itself still matches
    const hit = (await user.get("/v1/search?q=billet")).json.messages[0];
    expect(hit).toMatchObject({ site_name: "Shop" });
    expect(hit.address).toMatch(/@mail\.example\.test$/);
  });

  it("reads operators, quotes and wildcards as plain text", async () => {
    const { find } = await setup();
    for (const q of ['""', "free* OR billet", "NEAR(a b)", "subject:welcome", "a'b", "^wel", "\\"]) expect(await find(q)).toEqual([]);
    expect(await find('"new"')).toEqual(["Welcome"]);
    expect(await find("0%")).toEqual(["Welcome"]);
    expect(await find("%")).toEqual(["Welcome"]);
    expect(await find("_z")).toEqual([]);
  });

  it("only searches one's own mail, and forgets deleted mail", async () => {
    const { t, user, shop, find, indexed } = await setup();
    expect((await loginAs(t, "other@example.org").get("/v1/search?q=billet")).json.messages).toEqual([]);
    expect((await user.get("/v1/search?q=")).status).toBe(400);
    expect(indexed()).toBe(2);
    // Deleting the address removes its mail by cascade: the index follows.
    await user.del(`/v1/addresses/${shop.id}`);
    expect(await find("billet")).toEqual([]);
    expect(indexed()).toBe(1);
    const me = (await user.get("/v1/auth/me")).json.user.id;
    t.deps.db.delete(users).where(eq(users.id, me)).run();
    expect(indexed()).toBe(0);
  });
});
