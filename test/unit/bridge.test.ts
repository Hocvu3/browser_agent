// The bridge for real: the host process (Chrome's side, native messaging on stdio) and the MCP
// process (the agent's side, JSON-RPC on stdio), talking over the local pipe.
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
// @ts-expect-error plain JS module
import { agentConfigs, cursorLink, encodeNative, hmac, hostManifest, lineReader, NativeReader, TOOLS } from "../../bridge/fastagent-bridge.mjs";

const BRIDGE = path.resolve(__dirname, "../../bridge/fastagent-bridge.mjs");
const kids: ChildProcessWithoutNullStreams[] = [];
const run = (args: string[], dir: string) => {
  const p = spawn(process.execPath, [BRIDGE, ...args], { env: { ...process.env, FASTAGENT_BRIDGE_DIR: dir } });
  kids.push(p);
  return p;
};
afterAll(() => kids.forEach((k) => k.kill()));

/** Chrome's end of the host: frames in, frames out. */
function chrome(host: ChildProcessWithoutNullStreams) {
  const reader = new NativeReader();
  const seen: any[] = [];
  const waiters: { test: (m: any) => boolean; resolve: (m: any) => void }[] = [];
  host.stdout.on("data", (c: Buffer) => {
    for (const m of reader.push(c)) {
      seen.push(m);
      for (const w of [...waiters]) if (w.test(m)) waiters.splice(waiters.indexOf(w), 1), w.resolve(m);
    }
  });
  return {
    next: (test: (m: any) => boolean) => new Promise<any>((resolve) => {
      const hit = seen.find(test);
      if (hit) return resolve(hit);
      waiters.push({ test, resolve });
    }),
    send: (m: unknown) => host.stdin.write(encodeNative(m)),
  };
}

/** The agent's end: JSON-RPC lines. */
function agent(mcp: ChildProcessWithoutNullStreams) {
  const seen: any[] = [];
  const waiters: { test: (m: any) => boolean; resolve: (m: any) => void }[] = [];
  mcp.stdout.on("data", lineReader((m: any) => {
    seen.push(m);
    for (const w of [...waiters]) if (w.test(m)) waiters.splice(waiters.indexOf(w), 1), w.resolve(m);
  }));
  let id = 0;
  return {
    seen,
    next: (test: (m: any) => boolean) => new Promise<any>((resolve) => {
      const hit = seen.find(test);
      if (hit) return resolve(hit);
      waiters.push({ test, resolve });
    }),
    request(method: string, params?: unknown) {
      const rid = ++id;
      mcp.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: rid, method, params }) + "\n");
      return this.next((m) => m.id === rid);
    },
  };
}

describe("bridge pieces", () => {
  it("frames native messages the way Chrome does (4-byte little-endian length)", () => {
    const f = encodeNative({ a: "é" });
    expect(f.readUInt32LE(0)).toBe(f.length - 4);
    const r = new NativeReader();
    expect(r.push(f.subarray(0, 3))).toEqual([]);
    expect(r.push(Buffer.concat([f.subarray(3), f]))).toEqual([{ a: "é" }, { a: "é" }]);
  });

  it("a host manifest only lets the given extension in", () => {
    const m = hostManifest("C:\\x\\fastagent-bridge.cmd", ["abcdefghijklmnopabcdefghijklmnop"]);
    expect(m).toMatchObject({ name: "com.fastagent.bridge", type: "stdio", allowed_origins: ["chrome-extension://abcdefghijklmnopabcdefghijklmnop/"] });
  });

  it("Cursor link carries the server entry as base64, and install prints it", () => {
    const node = "C:\\Program Files\\nodejs\\node.exe";
    const target = "C:\\Users\\u\\AppData\\Local\\FastAgent\\fastagent-bridge.mjs";
    const link = cursorLink(node, target);
    const m = link.match(/^cursor:\/\/anysphere\.cursor-deeplink\/mcp\/install\?name=fastagent&config=([A-Za-z0-9+/=]+)$/);
    expect(m).not.toBeNull();
    expect(JSON.parse(Buffer.from(m![1], "base64").toString("utf8"))).toEqual({ command: node, args: [target, "--mcp"] });
    expect(agentConfigs(node, target)).toContain(link);
  });

  it("knows the tools for when FastAgent isn't connected", () => {
    expect(TOOLS.map((t: { name: string }) => t.name)).toEqual(["fastagent_run", "fastagent_quiz", "page_state", "read_text", "act"]);
  });
});

describe("bridge end to end", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fa-bridge-"));

  it("says how to install, or that FastAgent isn't connected, when Chrome hasn't started the host", async () => {
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), "fa-bridge-none-"));
    const ask = async () => {
      const a = agent(run(["--mcp"], empty));
      await a.request("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "test-agent", version: "1" } });
      const r = await a.request("tools/call", { name: "page_state", arguments: {} });
      expect(r.result.isError).toBe(true);
      return r.result.content[0].text as string;
    };
    // Never installed: the command to run, with this file's path in it.
    expect(await ask()).toMatch(/not installed.*fastagent-bridge\.mjs" install <extension-id>/);
    // Installed (host manifest present) but the panel hasn't connected.
    fs.writeFileSync(path.join(empty, "com.fastagent.bridge.json"), "{}");
    expect(await ask()).toMatch(/not connected/);
  });

  it("agent ↔ MCP ↔ pipe ↔ host ↔ Chrome: lists tools, calls one, streams progress, gets the answer", async () => {
    const c = chrome(run([], dir));
    const hello = await c.next((m) => m.type === "hello");
    expect(hello).toMatchObject({ protocol: 2, node: process.execPath });
    expect(hello.script).toMatch(/fastagent-bridge\.mjs$/);

    const a = agent(run(["--mcp"], dir));
    const init = await a.request("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "claude-code", version: "2.1" } });
    expect(init.result.serverInfo.name).toBe("fastagent");
    // tools/list asks FastAgent for its own list.
    const listing = a.request("tools/list");
    const asked = await c.next((m) => m.type === "list");
    c.send({ type: "result", conn: asked.conn, id: asked.id, ok: true, text: "", tools: [{ name: "fastagent_run", description: "d", inputSchema: {} }, { name: "brand_new_tool", description: "d", inputSchema: {} }] });
    const list = await listing;
    expect(list.result.tools.map((t: { name: string }) => t.name)).toEqual(["fastagent_run", "brand_new_tool"]);

    const call = a.request("tools/call", { name: "fastagent_run", arguments: { task: "fill the form" }, _meta: { progressToken: "p1" } });
    // Chrome hears who is asking, then the call.
    expect(await c.next((m) => m.type === "connect")).toMatchObject({ client: { name: "claude-code", version: "2.1" } });
    const got = await c.next((m) => m.type === "call");
    expect(got).toMatchObject({ tool: "fastagent_run", args: { task: "fill the form" } });
    c.send({ type: "progress", conn: got.conn, id: got.id, text: "Typing the name" });
    c.send({ type: "result", conn: got.conn, id: got.id, ok: true, text: "Filled 2 fields. 2 model calls." });

    const progress = await a.next((m) => m.method === "notifications/progress");
    expect(progress.params).toMatchObject({ progressToken: "p1", message: "Typing the name" });
    const r = await call;
    expect(r.result).toEqual({ content: [{ type: "text", text: "Filled 2 fields. 2 model calls." }], isError: false });
  });

  it("an agent the user declines gets a clear answer", async () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "fa-bridge-deny-"));
    const c = chrome(run([], d));
    await c.next((m) => m.type === "hello");
    const a = agent(run(["--mcp"], d));
    await a.request("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "unknown-tool" } });
    const call = a.request("tools/call", { name: "page_state", arguments: {} });
    const got = await c.next((m) => m.type === "call");
    c.send({ type: "denied", conn: got.conn });
    const r = await call;
    expect(r.result.isError).toBe(true);
    expect(r.result.content[0].text).toMatch(/did not allow/);
  });

  it("refuses a client without the token, before Chrome hears of it", async () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "fa-bridge-auth-"));
    const c = chrome(run([], d));
    await c.next((m) => m.type === "hello");
    const { pipe } = JSON.parse(fs.readFileSync(path.join(d, "bridge.json"), "utf8"));
    const closed = await new Promise<boolean>((resolve) => {
      const sock = net.connect(pipe);
      sock.on("data", lineReader((m: any) => {
        if (m.type === "challenge") sock.write(JSON.stringify({ type: "auth", hmac: hmac("wrong-token", m.nonce), cnonce: "x" }) + "\n");
        if (m.type === "authed") resolve(false);
      }));
      sock.on("close", () => resolve(true));
    });
    expect(closed).toBe(true);
    let heard = false;
    void c.next((m) => m.type === "connect").then(() => (heard = true));
    await new Promise((r) => setTimeout(r, 200));
    expect(heard).toBe(false);
  });
});

describe("bridge over HTTP (for agents that only take a URL)", () => {
  it("needs the token, refuses other origins, and runs a session through to Chrome", async () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "fa-bridge-http-"));
    const c = chrome(run([], d));
    await c.next((m) => m.type === "hello");
    const web = run(["--http", "--port", "0"], d);
    const url = await new Promise<string>((resolve) => web.stdout.on("data", (b: Buffer) => {
      const m = /(http:\/\/127\.0\.0\.1:\d+\/mcp)/.exec(b.toString());
      if (m) resolve(m[1]);
    }));
    const token = fs.readFileSync(path.join(d, "http-token"), "utf8").trim();
    const post = (body: unknown, headers: Record<string, string> = {}) =>
      fetch(url, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, ...headers }, body: JSON.stringify(body) });

    expect((await fetch(url, { method: "POST", body: "{}" })).status).toBe(401);
    expect((await post({}, { Origin: "https://evil.example" })).status).toBe(403);

    const init = await post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", clientInfo: { name: "web-agent" } } });
    const sid = init.headers.get("mcp-session-id")!;
    expect(sid).toMatch(/^[0-9a-f]{32}$/);
    expect((await init.json()).result.serverInfo.name).toBe("fastagent");

    // Without the session: refused.
    expect((await post({ jsonrpc: "2.0", id: 2, method: "tools/list" })).status).toBe(404);

    const listing = post({ jsonrpc: "2.0", id: 2, method: "tools/list" }, { "Mcp-Session-Id": sid });
    const asked = await c.next((m) => m.type === "list");
    c.send({ type: "result", conn: asked.conn, id: asked.id, ok: true, text: "", tools: [{ name: "fastagent_run", description: "d", inputSchema: {} }] });
    expect((await (await listing).json()).result.tools[0].name).toBe("fastagent_run");

    const calling = post({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "read_text", arguments: {} } }, { "Mcp-Session-Id": sid });
    const call = await c.next((m) => m.type === "call" && m.tool === "read_text");
    c.send({ type: "result", conn: call.conn, id: call.id, ok: true, text: "Page text" });
    expect((await (await calling).json()).result).toEqual({ content: [{ type: "text", text: "Page text" }], isError: false });
  });
});
