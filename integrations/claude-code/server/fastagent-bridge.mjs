#!/usr/bin/env node
// FastAgent bridge: lets other agents (Claude Code, Cursor, Codex, Windsurf…) use FastAgent in
// your own Chrome over MCP. One file, no dependencies, Node 18+. Three ways to run it:
//
//   node fastagent-bridge.mjs install <extension-id>   register it with Chrome / Edge (once)
//   node fastagent-bridge.mjs uninstall                 remove the registration
//   node fastagent-bridge.mjs --mcp                     the MCP server (stdio) an agent starts
//   (no arguments, started by Chrome)                   the native messaging host
//
// How the pieces talk:
//   agent ──stdio MCP──▶ bridge --mcp ──local pipe──▶ bridge (host) ──native messaging──▶ FastAgent
// The host is started by Chrome when FastAgent's panel turns the connection on, and stops when the
// panel closes. It listens on a local pipe whose address and a random token are in a folder only
// this OS user can open (bridge.json). A client proves it has the token (HMAC over fresh nonces; the
// token never crosses the pipe), so other users and web pages can't talk to it. Nothing leaves the
// computer, and FastAgent asks you before it lets a new agent in.

import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export const HOST_NAME = "com.fastagent.bridge";
export const VERSION = "0.2.1";
/** Must match BRIDGE_PROTOCOL in the extension (src/core/mcp/host-link.ts). */
export const PROTOCOL = 2;
const WIN = process.platform === "win32";
const LINE_MAX = 4_000_000;
const TO_CHROME_MAX = 1_000_000; // Chrome's cap on a host-to-extension message

export function stateDir() {
  return process.env.FASTAGENT_BRIDGE_DIR || (WIN ? path.join(process.env.LOCALAPPDATA || os.homedir(), "FastAgent") : path.join(os.homedir(), ".fastagent"));
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!WIN) fs.chmodSync(dir, 0o700);
  return dir;
}

const infoFile = () => path.join(stateDir(), "bridge.json");

// ---------------------------------------------------------------------------------------------
// Pieces shared by both ends (exported for the tests)
// ---------------------------------------------------------------------------------------------

/** Chrome's native messaging frame: 4-byte little-endian length, then UTF-8 JSON. */
export function encodeNative(msg) {
  const body = Buffer.from(JSON.stringify(msg), "utf8");
  const head = Buffer.alloc(4);
  head.writeUInt32LE(body.length, 0);
  return Buffer.concat([head, body]);
}

/** Pulls whole native messaging frames out of a byte stream. */
export class NativeReader {
  buf = Buffer.alloc(0);
  push(chunk) {
    this.buf = Buffer.concat([this.buf, chunk]);
    const out = [];
    while (this.buf.length >= 4) {
      const n = this.buf.readUInt32LE(0);
      if (this.buf.length < 4 + n) break;
      out.push(JSON.parse(this.buf.subarray(4, 4 + n).toString("utf8")));
      this.buf = this.buf.subarray(4 + n);
    }
    return out;
  }
}

/** Newline-delimited JSON over a stream: the pipe protocol and MCP's stdio transport. */
export function lineReader(onMessage) {
  let buf = "";
  return (chunk) => {
    buf += chunk.toString("utf8");
    if (buf.length > LINE_MAX) buf = "";
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      try {
        onMessage(JSON.parse(line));
      } catch {
        /* not JSON: ignored */
      }
    }
  };
}

export const hmac = (token, nonce) => crypto.createHmac("sha256", token).update(nonce).digest("hex");
const same = (a, b) => typeof a === "string" && typeof b === "string" && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

/**
 * The tools as this bridge knows them. tools/list asks FastAgent for its own list (so new tools need
 * no new install); this one answers when FastAgent isn't connected yet.
 */
export const TOOLS = [
  {
    name: "fastagent_run",
    description:
      "Hand a whole browser task to FastAgent, which does it in the user's own Chrome (their logins) with the user's own model, and returns what it did. Cheapest way to get web work done: you don't read pages yourself. Say the task fully (site, data, whether to submit). FastAgent always asks the user before it submits, sends, pays or deletes.",
    inputSchema: {
      type: "object",
      properties: {
        task: { type: "string", description: 'What to do, e.g. "On this page, fill the contact form with name A, email b@c.d, and stop before sending".' },
        url: { type: "string", description: "Optional: open this http(s) URL first." },
      },
      required: ["task"],
    },
  },
  {
    name: "fastagent_quiz",
    description: "Answer the quiz / test / form question(s) on the user's current screen in one model call (FastAgent never presses Next or Submit). Returns the answers it chose.",
    inputSchema: { type: "object", properties: { note: { type: "string", description: 'Optional instruction, e.g. "only tell me the answers, don\'t fill".' } } },
  },
  {
    name: "page_state",
    description: "The page in FastAgent's tab as compact text: interactive elements with refs ([12] button \"Next\"), headings and text. Use the refs with act.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "read_text",
    description: "The readable text of the page in your FastAgent window (articles, results, tables). No model call.",
    inputSchema: { type: "object", properties: { max_chars: { type: "integer" }, use_current_tab: { type: "boolean" } } },
  },
  {
    name: "act",
    description:
      'Run browser actions in order on FastAgent\'s tab and get back what changed on the page. Actions: {"do":"click","ref":12} | {"do":"type","ref":5,"text":"…","submit":false} | {"do":"select","ref":7,"value":"…"} | {"do":"check","ref":3,"on":true} | {"do":"press","keys":"Escape"} | {"do":"scroll","direction":"down"} | {"do":"hover","ref":4} | {"do":"navigate","url":"https://…"} | {"do":"back"} | {"do":"wait","ms":500}. Refs come from page_state (or the last act). FastAgent asks the user before clicks that submit, send, pay or delete.',
    inputSchema: {
      type: "object",
      properties: { actions: { type: "array", items: { type: "object" }, minItems: 1 } },
      required: ["actions"],
    },
  },
];

// ---------------------------------------------------------------------------------------------
// Host: started by Chrome. Native messaging on stdin / stdout, a local pipe for agents.
// ---------------------------------------------------------------------------------------------

export function runHost({ stdin = process.stdin, stdout = process.stdout, dir = stateDir() } = {}) {
  ensureDir(dir);
  const token = crypto.randomBytes(32).toString("hex");
  const pipe = WIN ? `\\\\.\\pipe\\fastagent-${crypto.randomBytes(8).toString("hex")}` : path.join(dir, "bridge.sock");
  if (!WIN) fs.rmSync(pipe, { force: true });
  const conns = new Map(); // conn id → socket
  let next = 1;
  const toChrome = (msg) => {
    let frame = encodeNative(msg);
    if (frame.length - 4 > TO_CHROME_MAX) frame = encodeNative({ type: "error", conn: msg.conn, id: msg.id, error: "message too large for Chrome" });
    stdout.write(frame);
  };

  const server = net.createServer((sock) => {
    const conn = next++;
    const nonce = crypto.randomBytes(16).toString("hex");
    let authed = false;
    sock.write(JSON.stringify({ type: "challenge", nonce, protocol: PROTOCOL }) + "\n");
    sock.on(
      "data",
      lineReader((m) => {
        if (!authed) {
          if (m?.type !== "auth" || !same(m.hmac, hmac(token, nonce)) || typeof m.cnonce !== "string") return sock.destroy();
          authed = true;
          conns.set(conn, sock);
          sock.write(JSON.stringify({ type: "authed", hmac: hmac(token, m.cnonce) }) + "\n");
          toChrome({ type: "connect", conn, client: { name: String(m.client?.name || "agent").slice(0, 80), version: String(m.client?.version || "").slice(0, 40) } });
          return;
        }
        if (m?.type === "call" || m?.type === "cancel" || m?.type === "list") toChrome({ ...m, conn });
      }),
    );
    const gone = () => {
      if (conns.delete(conn)) toChrome({ type: "disconnect", conn });
    };
    sock.on("close", gone);
    sock.on("error", gone);
  });
  server.listen(pipe, () => {
    if (!WIN) fs.chmodSync(pipe, 0o600);
    fs.writeFileSync(path.join(dir, "bridge.json"), JSON.stringify({ pipe, token, pid: process.pid, protocol: PROTOCOL, version: VERSION }), { mode: 0o600 });
    // Where this host runs from: the panel fills these into the setup commands and the Cursor link.
    toChrome({ type: "hello", version: VERSION, protocol: PROTOCOL, node: process.execPath, script: fileURLToPath(import.meta.url) });
  });

  const reader = new NativeReader();
  stdin.on("data", (chunk) => {
    for (const m of reader.push(chunk)) {
      const sock = conns.get(m?.conn);
      if (sock && (m.type === "result" || m.type === "progress" || m.type === "error" || m.type === "denied")) sock.write(JSON.stringify(m) + "\n");
    }
  });
  const stop = () => {
    try {
      const info = JSON.parse(fs.readFileSync(path.join(dir, "bridge.json"), "utf8"));
      if (info.pid === process.pid) fs.rmSync(path.join(dir, "bridge.json"), { force: true });
    } catch {
      /* already gone */
    }
    server.close();
    for (const s of conns.values()) s.destroy();
  };
  // Chrome closes stdin when the panel closes the connection.
  stdin.on("end", () => {
    stop();
    if (stdin === process.stdin) process.exit(0);
  });
  return { stop, server };
}

// ---------------------------------------------------------------------------------------------
// MCP server (stdio): started by the agent. Forwards tool calls to the host over the pipe.
// ---------------------------------------------------------------------------------------------

/** One authenticated connection to the host. Rejects with a message the agent can show the user. */
export function connectHost(client, dir = stateDir()) {
  return new Promise((resolve, reject) => {
    let info;
    try {
      info = JSON.parse(fs.readFileSync(path.join(dir, "bridge.json"), "utf8"));
    } catch {
      // No host manifest in the private folder: the one-time install was never run on this computer.
      return reject(new Error(fs.existsSync(path.join(dir, `${HOST_NAME}.json`)) ? NOT_RUNNING : NOT_INSTALLED));
    }
    const sock = net.connect(info.pipe);
    const pending = new Map();
    const cnonce = crypto.randomBytes(16).toString("hex");
    let ready = false;
    const fail = (e) => {
      if (!ready) reject(e);
      for (const p of pending.values()) p.reject(new Error("FastAgent closed the connection (the panel was closed, or the request was declined)."));
      pending.clear();
    };
    sock.on("error", () => fail(new Error(NOT_RUNNING)));
    sock.on("close", () => fail(new Error(NOT_RUNNING)));
    sock.on(
      "data",
      lineReader((m) => {
        if (m.type === "challenge") {
          if (m.protocol !== PROTOCOL) return fail(new Error(`This bridge (protocol ${PROTOCOL}) doesn't match the one FastAgent started (protocol ${m.protocol}). Run the install command again.`));
          return sock.write(JSON.stringify({ type: "auth", hmac: hmac(info.token, m.nonce), cnonce, client }) + "\n");
        }
        if (m.type === "authed") {
          if (!same(m.hmac, hmac(info.token, cnonce))) return sock.destroy();
          ready = true;
          return resolve({
            call(id, tool, args, onProgress) {
              return new Promise((res, rej) => {
                pending.set(id, { resolve: res, reject: rej, onProgress });
                sock.write(JSON.stringify({ type: "call", id, tool, args }) + "\n");
              });
            },
            cancel(id) {
              sock.write(JSON.stringify({ type: "cancel", id }) + "\n");
            },
            list(id) {
              return new Promise((res, rej) => {
                pending.set(id, { resolve: res, reject: rej });
                sock.write(JSON.stringify({ type: "list", id }) + "\n");
              });
            },
            close: () => sock.destroy(),
          });
        }
        const p = pending.get(m.id);
        if (m.type === "denied") {
          for (const q of pending.values()) q.reject(new Error("The user did not allow this agent in FastAgent."));
          pending.clear();
          return;
        }
        if (!p) return;
        if (m.type === "progress") return p.onProgress?.(m.text);
        pending.delete(m.id);
        if (m.type === "result") p.resolve(m);
        else p.reject(new Error(m.error || "FastAgent error"));
      }),
    );
  });
}

const NOT_RUNNING =
  "FastAgent is not connected. In Chrome: open the FastAgent panel (toolbar button or Alt+Shift+F), then Settings → MCP → turn on \"Let other agents use FastAgent\". Then call the tool again.";

// "node" rather than process.execPath: an app may run this file with a Node of its own that Chrome can't start.
const NOT_INSTALLED = `The FastAgent bridge is not installed on this computer yet. Ask the user to run this once in a terminal (Node.js 18+):  node "${fileURLToPath(import.meta.url)}" install <extension-id>  (the id is in FastAgent → Settings → MCP), then turn on "Let other agents use FastAgent" on that page, and call the tool again.`;

/** Handles MCP JSON-RPC messages; `send` writes one message. Exported so the tests can drive it. */
export function mcpServer(send, { dir = stateDir() } = {}) {
  let client = { name: "agent", version: "" };
  let link = null;
  let linking = null;
  const inflight = new Map(); // JSON-RPC id → call id
  let calls = 0;
  const getLink = async () => {
    if (link) return link;
    linking ??= connectHost(client, dir).then(
      (l) => {
        link = l;
        linking = null;
        return l;
      },
      (e) => {
        linking = null;
        throw e;
      },
    );
    return linking;
  };
  const reply = (id, result) => send({ jsonrpc: "2.0", id, result });
  const error = (id, code, message) => send({ jsonrpc: "2.0", id, error: { code, message } });

  return async function handle(msg) {
    if (!msg || msg.jsonrpc !== "2.0") return;
    const { id, method, params } = msg;
    if (method === "initialize") {
      client = { name: params?.clientInfo?.name || "agent", version: params?.clientInfo?.version || "" };
      return reply(id, {
        protocolVersion: typeof params?.protocolVersion === "string" ? params.protocolVersion : "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "fastagent", version: VERSION },
        instructions: "FastAgent works in the user's own Chrome with the user's own model. Prefer fastagent_run for whole tasks: it is cheaper than reading pages yourself.",
      });
    }
    if (method === "notifications/initialized" || method === "notifications/roots/list_changed") return;
    if (method === "ping") return reply(id, {});
    if (method === "tools/list") {
      // FastAgent's own list when it is there (quickly), else the one this bridge knows.
      try {
        const l = await Promise.race([getLink(), new Promise((_, rej) => setTimeout(() => rej(new Error("slow")), 3000))]);
        const r = await Promise.race([l.list(++calls), new Promise((_, rej) => setTimeout(() => rej(new Error("slow")), 3000))]);
        if (Array.isArray(r?.tools) && r.tools.length) return reply(id, { tools: r.tools });
      } catch {
        /* not connected: the known list */
      }
      return reply(id, { tools: TOOLS });
    }
    if (method === "notifications/cancelled") {
      const c = inflight.get(params?.requestId);
      if (c != null) link?.cancel(c);
      return;
    }
    if (method === "tools/call") {
      const name = params?.name;
      if (!TOOLS.some((t) => t.name === name)) return error(id, -32602, `Unknown tool ${name}`);
      const callId = ++calls;
      inflight.set(id, callId);
      const token = params?._meta?.progressToken;
      let step = 0;
      try {
        const l = await getLink();
        const r = await l.call(callId, name, params?.arguments || {}, (text) => {
          if (token != null) send({ jsonrpc: "2.0", method: "notifications/progress", params: { progressToken: token, progress: ++step, message: String(text).slice(0, 200) } });
        });
        reply(id, { content: [{ type: "text", text: String(r.text ?? "") }], isError: !r.ok });
      } catch (e) {
        if (link && /closed the connection/.test(e.message)) link = null;
        reply(id, { content: [{ type: "text", text: e.message }], isError: true });
      } finally {
        inflight.delete(id);
      }
      return;
    }
    if (id != null) error(id, -32601, `Method not found: ${method}`);
  };
}

function runMcp() {
  const send = (m) => process.stdout.write(JSON.stringify(m) + "\n");
  const handle = mcpServer(send);
  process.stdin.on("data", lineReader((m) => void handle(m)));
  process.stdin.on("end", () => process.exit(0));
}

// ---------------------------------------------------------------------------------------------
// MCP over HTTP (Streamable HTTP, JSON replies) on 127.0.0.1, for agents that only take a URL.
// A bearer token from the private folder is required, and other origins are refused (a web page
// can't use it, even through DNS rebinding). Each client gets a session (Mcp-Session-Id).
// ---------------------------------------------------------------------------------------------

/** The bearer token of the HTTP mode, made once and kept in the private folder. */
export function httpToken(dir = stateDir()) {
  ensureDir(dir);
  const file = path.join(dir, "http-token");
  try {
    const t = fs.readFileSync(file, "utf8").trim();
    if (t.length >= 32) return t;
  } catch {
    /* first run */
  }
  const t = crypto.randomBytes(24).toString("hex");
  fs.writeFileSync(file, t, { mode: 0o600 });
  return t;
}

const LOCAL_ORIGIN = /^(https?|vscode-webview|vscode-file):\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

export function runHttp({ port = 3939, dir = stateDir(), onListening } = {}) {
  const token = httpToken(dir);
  const sessions = new Map(); // id → { handle, waiting: Map<rpc id, resolve> }
  const newSession = () => {
    const waiting = new Map();
    const handle = mcpServer((m) => {
      const done = m.id != null && waiting.get(m.id);
      if (done) {
        waiting.delete(m.id);
        done(m);
      }
      // Progress notifications have no stream to go to in JSON mode: dropped.
    }, { dir });
    return { handle, waiting };
  };
  const answer = (res, code, body, headers = {}) => {
    res.writeHead(code, { "Content-Type": "application/json", ...headers });
    res.end(body == null ? "" : JSON.stringify(body));
  };
  const server = http.createServer((req, res) => {
    const origin = req.headers.origin;
    if (origin && !LOCAL_ORIGIN.test(origin)) return answer(res, 403, { error: "origin not allowed" });
    const auth = String(req.headers.authorization || "");
    if (!same(auth.replace(/^Bearer\s+/i, ""), token)) return answer(res, 401, { error: "missing or wrong bearer token" });
    if ((req.url || "").split("?")[0] !== "/mcp") return answer(res, 404, { error: "not found" });
    const sid = String(req.headers["mcp-session-id"] || "");
    if (req.method === "DELETE") {
      sessions.delete(sid);
      return answer(res, 200, null);
    }
    if (req.method !== "POST") return answer(res, 405, { error: "POST only (no server-sent stream)" }, { Allow: "POST, DELETE" });
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > LINE_MAX) req.destroy();
      else chunks.push(c);
    });
    req.on("end", async () => {
      let body;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch {
        return answer(res, 400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
      }
      const batch = Array.isArray(body) ? body : [body];
      const initializing = batch.some((m) => m?.method === "initialize");
      let id = sid;
      if (initializing) {
        id = crypto.randomBytes(16).toString("hex");
        sessions.set(id, newSession());
      }
      const session = sessions.get(id);
      if (!session) return answer(res, 404, { jsonrpc: "2.0", id: null, error: { code: -32001, message: "Unknown or missing Mcp-Session-Id: initialize first" } });
      const replies = batch.map((m) =>
        m?.id != null && m?.method
          ? new Promise((resolve) => {
              session.waiting.set(m.id, resolve);
              void session.handle(m);
            })
          : (void session.handle(m), null),
      );
      const out = (await Promise.all(replies)).filter(Boolean);
      const headers = initializing ? { "Mcp-Session-Id": id } : {};
      if (!out.length) return answer(res, 202, null, headers);
      answer(res, 200, Array.isArray(body) ? out : out[0], headers);
    });
  });
  server.listen(port, "127.0.0.1", () => {
    const actual = server.address().port;
    onListening?.(actual, token);
  });
  return server;
}

// ---------------------------------------------------------------------------------------------
// Install: register the host with Chrome / Edge for this user
// ---------------------------------------------------------------------------------------------

/** The native messaging host manifest Chrome reads. */
export function hostManifest(launcher, extensionIds) {
  return {
    name: HOST_NAME,
    description: "FastAgent bridge: lets other agents use FastAgent in this browser (MCP)",
    path: launcher,
    type: "stdio",
    allowed_origins: extensionIds.map((x) => `chrome-extension://${x}/`),
  };
}

const BROWSERS = WIN
  ? [
      { name: "Chrome", reg: "HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts" },
      { name: "Edge", reg: "HKCU\\Software\\Microsoft\\Edge\\NativeMessagingHosts" },
      { name: "Chromium", reg: "HKCU\\Software\\Chromium\\NativeMessagingHosts" },
    ]
  : process.platform === "darwin"
    ? [
        { name: "Chrome", dir: "Library/Application Support/Google/Chrome/NativeMessagingHosts" },
        { name: "Edge", dir: "Library/Application Support/Microsoft Edge/NativeMessagingHosts" },
        { name: "Chromium", dir: "Library/Application Support/Chromium/NativeMessagingHosts" },
      ]
    : [
        { name: "Chrome", dir: ".config/google-chrome/NativeMessagingHosts" },
        { name: "Edge", dir: ".config/microsoft-edge/NativeMessagingHosts" },
        { name: "Chromium", dir: ".config/chromium/NativeMessagingHosts" },
      ];

function install(ids) {
  if (!ids.length || ids.some((x) => !/^[a-p]{32}$/.test(x))) {
    console.error('Usage: node fastagent-bridge.mjs install <extension-id> [more ids]\nThe id (32 letters a–p) is in FastAgent → Settings → MCP, or on chrome://extensions.');
    process.exit(1);
  }
  const dir = ensureDir(stateDir());
  // A copy in the private folder: what Chrome starts doesn't change when this checkout does.
  const self = fileURLToPath(import.meta.url);
  const target = path.join(dir, "fastagent-bridge.mjs");
  if (path.resolve(self) !== path.resolve(target)) fs.copyFileSync(self, target);
  // Chrome starts the host without the user's PATH: name this node binary by its full path.
  const node = process.execPath;
  let launcher;
  if (WIN) {
    launcher = path.join(dir, "fastagent-bridge.cmd");
    fs.writeFileSync(launcher, `@echo off\r\n"${node}" "${target}" %*\r\n`);
  } else {
    launcher = path.join(dir, "fastagent-bridge.sh");
    fs.writeFileSync(launcher, `#!/bin/sh\nexec "${node}" "${target}" "$@"\n`, { mode: 0o755 });
  }
  const manifestPath = path.join(dir, `${HOST_NAME}.json`);
  fs.writeFileSync(manifestPath, JSON.stringify(hostManifest(launcher, ids), null, 2));
  const done = [];
  for (const b of BROWSERS) {
    try {
      if (WIN) {
        execFileSync("reg", ["add", `${b.reg}\\${HOST_NAME}`, "/ve", "/t", "REG_SZ", "/d", manifestPath, "/f"], { stdio: "ignore" });
      } else {
        const d = path.join(os.homedir(), b.dir);
        fs.mkdirSync(d, { recursive: true });
        fs.copyFileSync(manifestPath, path.join(d, `${HOST_NAME}.json`));
      }
      done.push(b.name);
    } catch {
      /* that browser isn't there */
    }
  }
  console.log(`FastAgent bridge ${VERSION} installed for: ${done.join(", ") || "(no browser found)"}`);
  console.log(`Files: ${dir}`);
  console.log(`\n${agentConfigs(node, target)}`);
  console.log("\nThen in Chrome: FastAgent → Settings → MCP → turn on \"Let other agents use FastAgent\".");
}

/** Cursor's one-click install link (cursor://…/mcp/install?name=…&config=<base64 of the server entry>). */
export function cursorLink(node, target) {
  const config = Buffer.from(JSON.stringify({ command: node, args: [target, "--mcp"] })).toString("base64");
  return `cursor://anysphere.cursor-deeplink/mcp/install?name=fastagent&config=${config}`;
}

/** How to add FastAgent to each agent, with this computer's paths filled in. */
export function agentConfigs(node, target) {
  const json = (o) => JSON.stringify(o, null, 2);
  const std = { mcpServers: { fastagent: { command: node, args: [target, "--mcp"] } } };
  const tomlStr = (x) => `'${x}'`;
  return [
    "Add FastAgent to your agent:",
    "",
    "• Claude Code:",
    `  claude mcp add --scope user fastagent -- "${node}" "${target}" --mcp`,
    "",
    "• Cursor: open this link (or paste the JSON below into ~/.cursor/mcp.json):",
    `  ${cursorLink(node, target)}`,
    "",
    "• Claude Desktop (claude_desktop_config.json), Windsurf, others:",
    json(std),
    "",
    "• Kilo Code (~/.config/kilo/kilo.jsonc, at the top level; the timeout matters):",
    json({ mcp: { fastagent: { type: "local", command: [node, target, "--mcp"], enabled: true, timeout: 600000 } } }),
    "",
    "• Codex CLI (~/.codex/config.toml):",
    `  [mcp_servers.fastagent]\n  command = ${tomlStr(node)}\n  args = [${tomlStr(target)}, '--mcp']`,
    "",
    "• Agents that only take a remote (HTTP) MCP server: run  node \"" + target + "\" --http  and use the URL and token it prints.",
  ].join("\n");
}

function uninstall() {
  for (const b of BROWSERS) {
    try {
      if (WIN) execFileSync("reg", ["delete", `${b.reg}\\${HOST_NAME}`, "/f"], { stdio: "ignore" });
      else fs.rmSync(path.join(os.homedir(), b.dir, `${HOST_NAME}.json`), { force: true });
    } catch {
      /* not registered there */
    }
  }
  fs.rmSync(stateDir(), { recursive: true, force: true });
  console.log("FastAgent bridge removed.");
}

// ---------------------------------------------------------------------------------------------

const isMain = (() => {
  try {
    return path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1] || "");
  } catch {
    return false;
  }
})();

if (isMain) {
  const [cmd, ...rest] = process.argv.slice(2);
  if (cmd === "install") install(rest);
  else if (cmd === "uninstall") uninstall();
  else if (cmd === "--mcp" || cmd === "mcp") runMcp();
  else if (cmd === "--http" || cmd === "http") {
    const i = rest.indexOf("--port");
    const port = i >= 0 ? Number(rest[i + 1]) : 3939;
    runHttp({
      port: Number.isFinite(port) ? port : 3939,
      onListening: (p, token) => {
        console.log(`FastAgent MCP over HTTP: http://127.0.0.1:${p}/mcp`);
        console.log(`Header: Authorization: Bearer ${token}`);
        console.log("Keep this window open while agents use it (Ctrl+C to stop).");
      },
    });
  }
  else if (cmd === "--version") console.log(VERSION);
  // Chrome starts the host with the caller's origin as the first argument (and a window handle on Windows).
  else runHost();
}
