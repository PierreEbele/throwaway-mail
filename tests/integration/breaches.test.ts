import { describe, expect, it } from "vitest";
import { addDomain, loginAs, makeTestApp, setupAdmin } from "../helpers.js";
import { checkBreaches } from "../../app/server/services/breaches.js";

const DAY = 86400_000;
const day = (ts: number) => new Date(ts).toISOString().slice(0, 10);

async function setup(env: Record<string, string>, domainAnswer?: (domain: string) => Response) {
  const t = makeTestApp(env);
  await addDomain(await setupAdmin(t));
  const user = loginAs(t, "u@example.org");
  const calls: Array<{ url: string; key: string | null }> = [];
  const pushed: string[] = [];
  const now = t.deps.now();
  const breach = (Name: string, Domain: string, at: number, extra = {}) => ({
    Name,
    Title: Name,
    Domain,
    BreachDate: day(at),
    DataClasses: ["Email addresses", "Passwords"],
    ...extra,
  });
  const catalogue = [
    breach("ShopNew", "shop.example", now + 2 * DAY),
    breach("ShopOld", "shop.example", now - 900 * DAY),
    breach("ShopFake", "shop.example", now + 2 * DAY, { IsFabricated: true }),
    breach("Unrelated", "other.example", now + 2 * DAY),
    breach("NoDomain", "", now + 2 * DAY),
  ];
  t.deps.fetch = (async (input: unknown, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (!url.includes("haveibeenpwned.com")) {
      pushed.push(String(init?.body));
      return new Response("ok");
    }
    calls.push({ url, key: new Headers(init?.headers).get("hibp-api-key") });
    if (url.endsWith("/breaches")) return Response.json(catalogue);
    return domainAnswer!(decodeURIComponent(url.split("/").pop()!));
  }) as typeof fetch;
  const create = async (site_name: string, site_url?: string) => (await user.post("/v1/addresses", { site_name, site_url })).json.address;
  const list = async () => (await user.get("/v1/breaches")).json;
  return { t, user, calls, pushed, create, list };
}

describe("public breaches", () => {
  it("is off by default", async () => {
    const { list } = await setup({});
    expect(await list()).toEqual({ enabled: false, breaches: [] });
  });

  it("compares sites with the public list, without sending anything, and tells once", async () => {
    const { t, user, calls, pushed, create, list } = await setup({ HIBP_CHECK: "1" });
    await user.post("/v1/notify-targets", {
      kind: "ntfy",
      name: "phone",
      url: "https://ntfy.example.com/topic",
      events: ["breach.found"],
    });
    const shop = await create("Shop", "https://www.shop.example/login");
    await create("Safe", "https://safe.example");
    await create("No site");
    expect(await checkBreaches(t.deps)).toEqual({ found: 1, errors: [] });
    expect(calls).toEqual([{ url: "https://haveibeenpwned.com/api/v3/breaches", key: null }]);
    const { enabled, breaches } = await list();
    expect(enabled).toBe(true);
    expect(breaches).toMatchObject([{ address_id: shop.id, title: "ShopNew", confirmed: false, data: ["Email addresses", "Passwords"] }]);
    await expect.poll(() => pushed.length).toBe(1);
    expect(pushed[0]).toContain(shop.email);

    expect((await loginAs(t, "other@example.org").post(`/v1/breaches/${breaches[0].id}/dismiss`, {})).status).toBe(404);
    expect((await user.post(`/v1/breaches/${breaches[0].id}/dismiss`, {})).status).toBe(200);
    expect(await checkBreaches(t.deps)).toEqual({ found: 0, errors: [] });
    expect((await list()).breaches).toEqual([]);
    expect(pushed).toHaveLength(1);
  });

  it("asks for the exact addresses of a verified domain when there is a key", async () => {
    let hits: Record<string, string[]> = {};
    const { t, calls, create, list } = await setup({ HIBP_API_KEY: "k".repeat(32) }, () => Response.json(hits));
    const shop = await create("Shop", "https://shop.example");
    const old = await create("Elsewhere", "https://elsewhere.example");
    hits = { [old.email.split("@")[0]]: ["ShopOld", "NotInTheCatalogue"] };
    expect(await checkBreaches(t.deps)).toEqual({ found: 1, errors: [] });
    expect(calls[1]).toEqual({ url: `https://haveibeenpwned.com/api/v3/breachedDomain/${shop.email.split("@")[1]}`, key: "k".repeat(32) });
    expect((await list()).breaches).toMatchObject([{ address_id: old.id, title: "ShopOld", confirmed: true }]);
  });

  it("falls back to the public list when the domain is not verified, then drops what the search does not confirm", async () => {
    let status = 403;
    const { t, create, list } = await setup({ HIBP_API_KEY: "k".repeat(32) }, () => new Response(null, { status }));
    await create("Shop", "https://shop.example");
    const r = await checkBreaches(t.deps);
    expect(r.found).toBe(1);
    expect(r.errors[0]).toContain("not verified");
    status = 404;
    await checkBreaches(t.deps);
    expect((await list()).breaches).toEqual([]);
  });
});
