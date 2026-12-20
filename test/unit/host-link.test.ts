// The panel's end of the bridge, with a fake native messaging port.
import { hostLink, type AgentClient } from "../../src/core/mcp/host-link";

type Msg = Record<string, unknown>;

function fakeChrome(opts: { granted?: boolean } = {}) {
  const sent: Msg[] = [];
  let onMessage: (m: Msg) => void = () => {};
  let onDisconnect: () => void = () => {};
  const port = {
    postMessage: (m: Msg) => sent.push(m),
    disconnect: () => {},
    onMessage: { addListener: (f: (m: Msg) => void) => (onMessage = f) },
    onDisconnect: { addListener: (f: () => void) => (onDisconnect = f) },
  };
  const chrome = {
    runtime: { connectNative: () => port, lastError: undefined as { message: string } | undefined },
    permissions: { contains: async () => opts.granted !== false, request: async () => true },
  };
  (globalThis as unknown as { chrome: unknown }).chrome = chrome;
  return {
    sent,
    fromHost: (m: Msg) => onMessage(m),
    drop: (why: string) => {
      chrome.runtime.lastError = { message: why };
      onDisconnect();
      chrome.runtime.lastError = undefined;
    },
  };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("panel ↔ bridge", () => {
  beforeEach(async () => {
    await hostLink.setEnabled(false);
    hostLink.setHandlers(null);
  });

  it("asks the user about a new agent; runs its calls once allowed, one at a time", async () => {
    const c = fakeChrome();
    const asked: AgentClient[] = [];
    const order: string[] = [];
    hostLink.setHandlers({
      approve: async (cl) => (asked.push(cl), true),
      call: async (tool, args, ctx) => {
        order.push(`start ${args.n}`);
        ctx.progress(`working ${args.n}`);
        await new Promise((r) => setTimeout(r, 20));
        order.push(`end ${args.n}`);
        return { ok: true, text: `${tool} ${args.n} done` };
      },
    });
    await hostLink.setEnabled(true);
    c.fromHost({ type: "hello", protocol: 2, version: "0.1.0" });
    expect(hostLink.get().status).toBe("connected");
    c.fromHost({ type: "connect", conn: 1, client: { name: "claude-code", version: "2.1" } });
    c.fromHost({ type: "call", conn: 1, id: 1, tool: "page_state", args: { n: 1 } });
    c.fromHost({ type: "call", conn: 1, id: 2, tool: "page_state", args: { n: 2 } });
    await new Promise((r) => setTimeout(r, 80));
    expect(asked.map((a) => a.name)).toEqual(["claude-code"]);
    expect(order).toEqual(["start 1", "end 1", "start 2", "end 2"]);
    expect(c.sent.filter((m) => m.type === "progress").map((m) => m.text)).toEqual(["working 1", "working 2"]);
    expect(c.sent.filter((m) => m.type === "result")).toEqual([
      { type: "result", conn: 1, id: 1, ok: true, text: "page_state 1 done" },
      { type: "result", conn: 1, id: 2, ok: true, text: "page_state 2 done" },
    ]);
    expect(hostLink.get().log).toHaveLength(2);
    expect(hostLink.get().clients[0].state).toBe("allowed");
  });

  it("a declined agent's calls never run, and the bridge is told", async () => {
    const c = fakeChrome();
    let ran = false;
    hostLink.setHandlers({ approve: async () => false, call: async () => ((ran = true), { ok: true, text: "" }) });
    await hostLink.setEnabled(true);
    c.fromHost({ type: "hello", protocol: 2 });
    c.fromHost({ type: "connect", conn: 7, client: { name: "x" } });
    c.fromHost({ type: "call", conn: 7, id: 1, tool: "act", args: {} });
    await tick();
    await tick();
    expect(ran).toBe(false);
    expect(c.sent).toContainEqual({ type: "denied", conn: 7 });
  });

  it("the bridge not installed / installed for another id / no permission: says which", async () => {
    let c = fakeChrome();
    await hostLink.setEnabled(true);
    c.drop("Specified native messaging host not found.");
    expect(hostLink.get().status).toBe("not-installed");

    await hostLink.setEnabled(false);
    c = fakeChrome();
    await hostLink.setEnabled(true);
    c.drop("Access to the specified native messaging host is forbidden.");
    expect(hostLink.get().status).toBe("forbidden");

    await hostLink.setEnabled(false);
    fakeChrome({ granted: false });
    await hostLink.setEnabled(true);
    expect(hostLink.get().status).toBe("no-permission");
  });

  it("lists its tools for tools/list at once, before the user allowed the agent", async () => {
    const c = fakeChrome();
    let asked = 0;
    hostLink.setHandlers({ approve: () => ((asked++), new Promise(() => {})), call: async () => ({ ok: true, text: "" }) });
    await hostLink.setEnabled(true);
    c.fromHost({ type: "hello", protocol: 2 });
    c.fromHost({ type: "connect", conn: 3, client: { name: "kilo-code" } });
    c.fromHost({ type: "list", conn: 3, id: 9 });
    await tick();
    const r = c.sent.find((m) => m.type === "result" && m.id === 9) as { tools: { name: string }[] };
    expect(r.tools.map((t) => t.name)).toEqual(["fastagent_run", "fastagent_quiz", "page_state", "read_text", "act"]);
    expect(asked).toBe(1);
  });

  it("tells the handler which connection a call came on", async () => {
    const c = fakeChrome();
    let seen = 0;
    hostLink.setHandlers({ approve: async () => true, call: async (_t, _a, ctx) => ((seen = ctx.conn), { ok: true, text: "" }) });
    await hostLink.setEnabled(true);
    c.fromHost({ type: "hello", protocol: 2 });
    c.fromHost({ type: "connect", conn: 5, client: { name: "x" } });
    c.fromHost({ type: "call", conn: 5, id: 1, tool: "page_state", args: {} });
    await new Promise((r) => setTimeout(r, 20));
    expect(seen).toBe(5);
  });

  it("an older bridge (another protocol) is refused", async () => {
    const c = fakeChrome();
    await hostLink.setEnabled(true);
    c.fromHost({ type: "hello", protocol: 99 });
    expect(hostLink.get().status).toBe("error");
    expect(hostLink.get().detail).toMatch(/install command again/);
  });
});
