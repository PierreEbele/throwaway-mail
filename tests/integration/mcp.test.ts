import { describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { addDomain, ingest, loginAs, makeTestApp, setupAdmin, simpleEml, type TestApp } from "../helpers.js";

async function setup() {
  const t = makeTestApp();
  const admin = await setupAdmin(t);
  await addDomain(admin, "mail.example.test");
  const user = loginAs(t, "u@example.org");
  const key = async (scope: Record<string, unknown> = {}) =>
    (await user.post("/v1/keys", { name: "assistant", ...scope })).json.key as string;
  return { t, user, key };
}

/** The reference client of the protocol, talking to the app in memory. */
async function connect(t: TestApp, key: string) {
  const errors: Error[] = [];
  const client = new Client({ name: "test", version: "1.0.0" });
  client.onerror = (e) => errors.push(e);
  const transport = new StreamableHTTPClientTransport(new URL("http://localhost:3000/v1/mcp"), {
    requestInit: { headers: { authorization: `Bearer ${key}` } },
    fetch: async (url, init) => t.app.request(String(url), init as RequestInit),
  });
  await client.connect(transport);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: Array<{ text: string }> };
    const text = r.content[0]!.text;
    return { error: r.isError ? text : null, data: r.isError ? null : JSON.parse(text) };
  };
  return { client, call, errors };
}

const rpc = (t: TestApp, key: string | null, body: unknown, method = "POST") =>
  t.app.request("/v1/mcp", {
    method,
    headers: { "content-type": "application/json", ...(key ? { authorization: `Bearer ${key}` } : {}) },
    body: method === "POST" ? JSON.stringify(body) : undefined,
  });

describe("MCP server", () => {
  it("creates an address, waits for its code and reads the mail, with the reference client", async () => {
    const { t, key } = await setup();
    const { client, call, errors } = await connect(t, await key());
    expect(client.getServerVersion()?.name).toBe("throwaway-mail");
    const { tools } = await client.listTools();
    expect(tools.map((x) => x.name).sort()).toEqual(
      ["create_address", "list_addresses", "list_messages", "read_message", "search_mail", "wait_for_code"].sort(),
    );

    const a = (await call("create_address", { site_name: "GitHub", site_url: "https://github.com" })).data;
    expect(a.email).toMatch(/@mail\.example\.test$/);
    expect((await call("wait_for_code", { address_id: a.address_id, wait_seconds: 0 })).data.received).toBe(false);

    // Arrives while the assistant is waiting.
    const waiting = call("wait_for_code", { address_id: a.address_id, wait_seconds: 10 });
    await new Promise((r) => setTimeout(r, 30));
    await ingest(t, a.email, simpleEml({ subject: "Your code", text: "Your verification code is 482913" }));
    const got = (await waiting).data;
    expect(got).toMatchObject({ received: true, code: "482913", subject: "Your code" });

    expect((await call("read_message", { message_id: got.message_id })).data.text).toContain("482913");
    expect((await call("search_mail", { query: "verification" })).data.messages[0]).toMatchObject({ to: a.email, code: "482913" });
    expect((await call("list_addresses", { query: "github" })).data.addresses).toHaveLength(1);
    expect((await call("list_messages", { address_id: a.address_id })).data.messages).toHaveLength(1);
    expect(errors).toEqual([]);
    await client.close();
  });

  it("gives a key no more than the API does", async () => {
    const { t, user, key } = await setup();
    const mine = (await user.post("/v1/addresses", { site_name: "Shop" })).json.address;
    const other = (await user.post("/v1/addresses", { site_name: "Bank" })).json.address;
    await ingest(t, other.email, simpleEml({ text: "Your verification code is 555111" }));

    const reader = await connect(t, await key({ scope: "read" }));
    expect((await reader.call("list_addresses")).data.addresses).toHaveLength(2);
    expect((await reader.call("create_address", { site_name: "X" })).error).toMatch(/read-only/);

    const limited = await connect(t, await key({ address_ids: [mine.id] }));
    expect((await limited.call("list_addresses")).data.addresses.map((a: any) => a.site_name)).toEqual(["Shop"]);
    expect((await limited.call("wait_for_code", { address_id: other.id, wait_seconds: 0 })).error).toBeTruthy();
    expect((await limited.call("search_mail", { query: "verification" })).error).toBeTruthy();

    const stranger = loginAs(t, "other@example.org");
    const theirs = await connect(t, (await stranger.post("/v1/keys", { name: "k" })).json.key);
    expect((await theirs.call("list_messages", { address_id: other.id })).error).toMatch(/not found/i);
  });

  it("needs an API key and answers protocol errors properly", async () => {
    const { t, user, key } = await setup();
    const k = await key();
    const ping = { jsonrpc: "2.0", id: 1, method: "ping" };
    expect((await rpc(t, null, ping)).status).toBe(401);
    expect((await rpc(t, "tm_wrong", ping)).status).toBe(401);
    expect((await user.post("/v1/mcp", ping)).status).toBe(401); // a browser session is not enough
    expect((await rpc(t, k, null, "GET")).status).toBe(405);
    expect((await rpc(t, k, { jsonrpc: "2.0", method: "notifications/initialized" })).status).toBe(202);
    const json = async (body: unknown) => (await rpc(t, k, body)).json() as Promise<any>;
    expect(await json(ping)).toEqual({ jsonrpc: "2.0", id: 1, result: {} });
    expect((await json([ping, { ...ping, id: 2 }])).map((x: any) => x.id)).toEqual([1, 2]);
    expect((await json({ ...ping, method: "nope" })).error.code).toBe(-32601);
    expect((await json({ id: 1 })).error.code).toBe(-32600);
    expect((await json({ ...ping, method: "tools/call", params: { name: "constructor" } })).error.code).toBe(-32602);
    const bad = await json({ ...ping, method: "tools/call", params: { name: "wait_for_code", arguments: { wait_seconds: 900 } } });
    expect(bad.result.isError).toBe(true);
    expect(bad.result.content[0].text).toMatch(/address_id/);
    const old = await json({ ...ping, method: "initialize", params: { protocolVersion: "1999-01-01" } });
    expect(old.result.protocolVersion).toBe("2025-11-25");
  });
});
