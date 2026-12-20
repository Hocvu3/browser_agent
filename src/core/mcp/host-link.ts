// The panel's end of the FastAgent bridge (bridge/fastagent-bridge.mjs): other agents (Claude
// Code, Cursor, Codex…) reach FastAgent through it over MCP.
//
// - Off until the user turns on Settings → MCP (which also grants the nativeMessaging
//   permission). Then the panel starts the bridge with chrome.runtime.connectNative; closing the
//   panel stops it, so nothing runs without a panel on screen.
// - One panel holds the bridge (a Web Lock): with panels open on several tabs, one connects and
//   the calls work on its tab; when it closes, another takes over.
// - Each agent that connects is shown to the user first, and works only once they allow it (for
//   that connection; nothing is remembered).
// - Calls run one at a time, through handlers the chat sets (the chat shows what happens).

import { MCP_TOOLS } from "./tools";

export const HOST_NAME = "com.fastagent.bridge";
/** Must match PROTOCOL in bridge/fastagent-bridge.mjs. */
export const BRIDGE_PROTOCOL = 2;
const LOCK = "fastagent-bridge";
const LOG_MAX = 30;

export type LinkStatus = "off" | "no-permission" | "waiting" | "connecting" | "connected" | "not-installed" | "forbidden" | "error";

export interface AgentClient {
  conn: number;
  name: string;
  version: string;
  state: "asking" | "allowed" | "denied";
}

export interface LogEntry {
  at: number;
  agent: string;
  tool: string;
  ok: boolean;
  text: string;
}

export interface BridgePaths {
  node: string;
  script: string;
}

const PATHS_KEY = "fa_bridge_paths";
function savedPaths(): BridgePaths | undefined {
  try {
    const p = JSON.parse(localStorage.getItem(PATHS_KEY) || "null");
    return p && typeof p.node === "string" && typeof p.script === "string" ? p : undefined;
  } catch {
    return undefined;
  }
}

export interface LinkState {
  status: LinkStatus;
  detail?: string;
  bridgeVersion?: string;
  /** Where the installed bridge runs from (bridge 0.2.1+), kept after it disconnects: the setup steps fill these in. */
  bridgePaths?: BridgePaths;
  clients: AgentClient[];
  log: LogEntry[];
}

export interface CallContext {
  agent: string;
  /** The connection the call came on (one per running agent). */
  conn: number;
  progress: (text: string) => void;
  signal: AbortSignal;
}

export interface LinkHandlers {
  /** Ask the user whether this agent may use FastAgent. */
  approve: (client: AgentClient) => Promise<boolean>;
  /** Run one tool call; resolves with the text the agent gets back. Throws to report an error. */
  call: (tool: string, args: Record<string, unknown>, ctx: CallContext) => Promise<{ ok: boolean; text: string }>;
}

type Listener = (s: LinkState) => void;

interface CallMsg {
  type: "call";
  conn: number;
  id: number;
  tool: string;
  args?: Record<string, unknown>;
}

class HostLink {
  private state: LinkState = { status: "off", clients: [], log: [], bridgePaths: savedPaths() };
  private listeners = new Set<Listener>();
  private port: chrome.runtime.Port | null = null;
  private wanted = false;
  private handlers: LinkHandlers | null = null;
  private release: (() => void) | null = null;
  private decisions = new Map<number, Promise<boolean>>();
  private running = new Map<string, AbortController>();
  private queue: Promise<unknown> = Promise.resolve();
  private retry: ReturnType<typeof setTimeout> | undefined;

  get(): LinkState {
    return this.state;
  }

  subscribe(l: Listener): () => void {
    this.listeners.add(l);
    l(this.state);
    return () => this.listeners.delete(l);
  }

  private set(patch: Partial<LinkState>): void {
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l(this.state);
  }

  setHandlers(h: LinkHandlers | null): void {
    this.handlers = h;
  }

  /** Turn the connection on or off (Settings → MCP, and the panel being open). */
  async setEnabled(on: boolean): Promise<void> {
    this.wanted = on;
    clearTimeout(this.retry);
    if (!on) return this.stop("off");
    if (this.port || this.state.status === "waiting" || this.state.status === "connecting") return;
    if (!(await hasPermission())) return this.set({ status: "no-permission", detail: undefined });
    if (!navigator.locks) return this.connect();
    this.set({ status: "waiting", detail: undefined });
    // Wait our turn: another panel may hold the bridge. The lock is ours until stop() or the panel closes.
    void navigator.locks.request(LOCK, () => {
      if (!this.wanted) return;
      return new Promise<void>((resolve) => {
        this.release = resolve;
        this.connect();
      });
    });
  }

  /** Try again after an error (the Settings button). */
  async reconnect(): Promise<void> {
    await this.stop(this.state.status);
    await this.setEnabled(true);
  }

  private connect(): void {
    if (!chrome.runtime.connectNative) {
      this.set({ status: "no-permission", detail: "reload" });
      this.release?.();
      return;
    }
    this.set({ status: "connecting", detail: undefined });
    let port: chrome.runtime.Port;
    try {
      port = chrome.runtime.connectNative(HOST_NAME);
    } catch (e) {
      return this.fail("error", String((e as Error).message || e));
    }
    this.port = port;
    port.onMessage.addListener((m) => void this.onMessage(m as Record<string, unknown>));
    port.onDisconnect.addListener(() => {
      const why = chrome.runtime.lastError?.message || "";
      this.port = null;
      const status: LinkStatus = /not found/i.test(why) ? "not-installed" : /forbidden/i.test(why) ? "forbidden" : "error";
      this.fail(status, why || "The bridge stopped.");
    });
  }

  private fail(status: LinkStatus, detail: string): void {
    this.abortAll();
    this.decisions.clear();
    this.set({ status, detail, clients: [] });
    this.release?.();
    this.release = null;
    // A bridge that crashed may come back; one that isn't installed won't until the user acts.
    if (this.wanted && status === "error") this.retry = setTimeout(() => void this.setEnabled(true), 10_000);
  }

  private async stop(status: LinkStatus): Promise<void> {
    this.abortAll();
    this.decisions.clear();
    const p = this.port;
    this.port = null;
    try {
      p?.disconnect();
    } catch {
      /* already closed */
    }
    this.release?.();
    this.release = null;
    this.set({ status, clients: [], detail: undefined });
  }

  private abortAll(): void {
    for (const c of this.running.values()) c.abort();
    this.running.clear();
  }

  private send(m: Record<string, unknown>): void {
    try {
      this.port?.postMessage(m);
    } catch {
      /* the port closed meanwhile */
    }
  }

  private async onMessage(m: Record<string, unknown>): Promise<void> {
    switch (m.type) {
      case "hello":
        if (m.protocol !== BRIDGE_PROTOCOL) {
          this.fail("error", `The installed bridge speaks protocol ${m.protocol}, this FastAgent ${BRIDGE_PROTOCOL}: run the install command again.`);
          this.port?.disconnect();
          return;
        }
        if (typeof m.node === "string" && typeof m.script === "string") {
          const bridgePaths = { node: m.node, script: m.script };
          try {
            localStorage.setItem(PATHS_KEY, JSON.stringify(bridgePaths));
          } catch {
            /* no storage: shown while connected only */
          }
          return this.set({ status: "connected", bridgeVersion: String(m.version || ""), bridgePaths, detail: undefined });
        }
        return this.set({ status: "connected", bridgeVersion: String(m.version || ""), detail: undefined });
      case "connect":
        return this.onConnect(m.conn as number, (m.client || {}) as { name?: string; version?: string });
      case "disconnect": {
        const conn = m.conn as number;
        for (const [k, c] of this.running) if (k.startsWith(`${conn}:`)) c.abort();
        this.decisions.delete(conn);
        return this.set({ clients: this.state.clients.filter((c) => c.conn !== conn) });
      }
      case "cancel":
        this.running.get(`${m.conn}:${m.id}`)?.abort();
        return;
      case "call":
        return this.onCall(m as unknown as CallMsg);
      case "list":
        // The tools, for tools/list: nothing on the page, so no need to wait for the user's OK.
        this.send({ type: "result", conn: m.conn, id: m.id, ok: true, text: "", tools: MCP_TOOLS });
        return;
    }
  }

  private onConnect(conn: number, info: { name?: string; version?: string }): void {
    const client: AgentClient = { conn, name: info.name || "agent", version: info.version || "", state: "asking" };
    this.set({ clients: [...this.state.clients.filter((c) => c.conn !== conn), client] });
    const decided = (this.handlers ? this.handlers.approve(client) : Promise.resolve(false)).catch(() => false);
    this.decisions.set(conn, decided);
    void decided.then((ok) => {
      this.set({ clients: this.state.clients.map((c) => (c.conn === conn ? { ...c, state: ok ? "allowed" : "denied" } : c)) });
      if (!ok) this.send({ type: "denied", conn });
    });
  }

  private async onCall(m: CallMsg): Promise<void> {
    const client = this.state.clients.find((c) => c.conn === m.conn);
    const allowed = await (this.decisions.get(m.conn) ?? Promise.resolve(false));
    if (!allowed) return; // "denied" was sent when the user declined
    const agent = client?.name || "agent";
    // One call at a time, in the order they came.
    const run = this.queue.then(async () => {
      const key = `${m.conn}:${m.id}`;
      const ctrl = new AbortController();
      this.running.set(key, ctrl);
      let r: { ok: boolean; text: string };
      try {
        if (!this.handlers) throw new Error("FastAgent's chat is not ready.");
        r = await this.handlers.call(m.tool, m.args || {}, { agent, conn: m.conn, signal: ctrl.signal, progress: (text) => this.send({ type: "progress", conn: m.conn, id: m.id, text }) });
      } catch (e) {
        r = { ok: false, text: String((e as Error).message || e) };
      } finally {
        this.running.delete(key);
      }
      this.send({ type: "result", conn: m.conn, id: m.id, ok: r.ok, text: r.text });
      this.set({ log: [{ at: Date.now(), agent, tool: m.tool, ok: r.ok, text: r.text.slice(0, 160) }, ...this.state.log].slice(0, LOG_MAX) });
    });
    this.queue = run.catch(() => {});
    await run;
  }
}

export const hostLink = new HostLink();

export async function hasPermission(): Promise<boolean> {
  try {
    return await chrome.permissions.contains({ permissions: ["nativeMessaging"] });
  } catch {
    return false;
  }
}

/** Ask for the nativeMessaging permission (must run in a click). */
export async function askPermission(): Promise<boolean> {
  try {
    return await chrome.permissions.request({ permissions: ["nativeMessaging"] });
  } catch {
    return false;
  }
}
