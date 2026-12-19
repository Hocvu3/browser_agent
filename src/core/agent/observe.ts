// Turns merged snapshots into the compact text the model reads, and computes
// diffs between two snapshots so each step only sends what changed.

import type { GlobalNode, MergedSnapshot } from "./tab-bridge";

export function nodeLine(n: GlobalNode): string {
  if (n.kind === "text") {
    if (n.level) return `${"#".repeat(Math.min(n.level, 4))} ${n.name}`;
    return `· ${n.name}`;
  }
  let s = `[${n.g}] ${n.role || n.tag}`;
  if (n.name) s += ` "${n.name}"`;
  if (n.value) s += ` =${JSON.stringify(n.value)}`;
  if (n.placeholder) s += ` ph=${JSON.stringify(n.placeholder)}`;
  if (n.options?.length) s += ` opts:[${n.options.slice(0, 15).join("|")}${n.options.length > 15 ? "|…" : ""}]`;
  if (n.href && n.role === "link") s += ` →${n.href}`;
  const flags: string[] = [];
  if (n.checked) flags.push("✓");
  if (n.disabled) flags.push("disabled");
  if (n.expanded === true) flags.push("expanded");
  if (n.secret) flags.push("secret");
  if (flags.length) s += ` (${flags.join(",")})`;
  return s;
}

/** An answer element inside a line of text: [12 radio "Hà Nội" ✓], [5 textbox "Your answer" ="…"]. */
export function inlineToken(n: GlobalNode): string {
  let s = `[${n.g} ${n.role || n.tag}`;
  if (n.name) s += ` "${n.name.slice(0, 100)}"`;
  if (n.value) s += ` =${JSON.stringify(n.value)}`;
  if (n.placeholder) s += ` ph=${JSON.stringify(n.placeholder)}`;
  if (n.options?.length) s += ` opts:[${n.options.slice(0, 15).join("|")}${n.options.length > 15 ? "|…" : ""}]`;
  if (n.maxLength) s += ` max=${n.maxLength}`;
  if (n.draggable) s += " drag";
  if (n.checked) s += " ✓";
  if (n.disabled) s += " disabled";
  return s + "]";
}

export function serialize(s: MergedSnapshot, maxChars = 14_000): string {
  const head = [`URL: ${s.url}`, `Title: ${s.title}`];
  if (s.alerts.length) head.push(`Alerts: ${s.alerts.map((a) => JSON.stringify(a)).join(" ; ")}`);
  const lines: string[] = [];
  let frame = 0;
  for (const n of s.nodes) {
    if (n.frameId !== frame) {
      frame = n.frameId;
      const f = s.frames.find((x) => x.frameId === frame);
      lines.push(`--- frame ${frame}: ${f?.url.slice(0, 80) || ""} ---`);
    }
    lines.push(nodeLine(n));
  }
  let body = lines.join("\n");
  if (body.length > maxChars) {
    // Keep elements in view first, then trim.
    const inView = s.nodes.filter((n) => n.inView).map(nodeLine);
    const rest = s.nodes.filter((n) => !n.inView && n.kind === "el").map(nodeLine);
    body = [...inView, "… (more below / above, scroll to see) …", ...rest].join("\n").slice(0, maxChars);
  }
  if (s.truncated) body += "\n(page truncated: scroll or use more specific actions)";
  return head.join("\n") + "\n" + body;
}

export interface DiffResult {
  text: string;
  changes: number;
  full: boolean;
}

/** Diff two snapshots; falls back to the full snapshot when most of it changed. */
export function diff(prev: MergedSnapshot | null, cur: MergedSnapshot, events: string[] = []): DiffResult {
  if (!prev || prev.url.split("#")[0] !== cur.url.split("#")[0]) {
    return { text: (events.length ? `Events: ${events.join(" ; ")}\n` : "") + serialize(cur), changes: cur.nodes.length, full: true };
  }
  const key = (n: GlobalNode) => (n.kind === "el" ? `e${n.g}` : `t${n.g}`);
  const a = new Map(prev.nodes.map((n) => [key(n), nodeLine(n)]));
  const b = new Map(cur.nodes.map((n) => [key(n), nodeLine(n)]));
  const added: string[] = [];
  const changed: string[] = [];
  const removed: string[] = [];
  for (const [k, line] of b) {
    const old = a.get(k);
    if (old == null) added.push(`+ ${line}`);
    else if (old !== line) changed.push(`~ ${line}`);
  }
  for (const [k, line] of a) if (!b.has(k)) removed.push(`- ${line.slice(0, 80)}`);
  const changes = added.length + changed.length + removed.length;
  if (changes > Math.max(40, cur.nodes.length * 0.6)) {
    return { text: (events.length ? `Events: ${events.join(" ; ")}\n` : "") + serialize(cur), changes, full: true };
  }
  const out: string[] = [];
  if (cur.title !== prev.title) out.push(`Title: ${cur.title}`);
  if (cur.url !== prev.url) out.push(`URL: ${cur.url}`);
  if (events.length) out.push(`Events: ${events.join(" ; ")}`);
  if (cur.alerts.length) out.push(`Alerts: ${cur.alerts.map((x) => JSON.stringify(x)).join(" ; ")}`);
  if (!changes) out.push("(no visible change on the page)");
  out.push(...changed, ...added, ...removed.slice(0, 30));
  if (removed.length > 30) out.push(`- … ${removed.length - 30} more removed`);
  return { text: out.join("\n"), changes, full: false };
}
