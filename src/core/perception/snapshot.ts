// Builds a compact snapshot of one frame: interactive elements plus the
// context text around them (headings, questions, labels), in DOM order.

import type { FrameSnapshot, SnapNode } from "../../shared/types";
import { clean } from "../../shared/util";
import {
  accessibleName,
  inViewport,
  isChecked,
  isInteractive,
  isSecretField,
  isUsable,
  isVisible,
  ownText,
  parentOf,
  refs,
  resetPointerBudget,
  roleOf,
  walk,
} from "./dom";

const TEXT_TAGS = /^(h[1-6]|legend|label|p|li|td|th|dt|dd|caption|figcaption|blockquote|pre|code|strong|b|em)$/;
const ALERT_SEL = '[role=alert],[role=alertdialog],[role=dialog][aria-modal=true],[role=status],dialog[open]';

export function buildSnapshot(frameId: number, maxNodes = 450): FrameSnapshot {
  resetPointerBudget();
  const nodes: SnapNode[] = [];
  const inside = new WeakSet<Element>(); // descendants of an included interactive element
  const alerts: string[] = [];

  for (const el of walk(document.body || document.documentElement)) {
    const p = parentOf(el);
    if (p && inside.has(p)) {
      inside.add(el);
      continue;
    }
    if (el.getAttribute("aria-hidden") === "true") continue;
    if (el.matches(ALERT_SEL) && isVisible(el)) {
      const t = clean((el as HTMLElement).innerText, 200);
      if (t) alerts.push(t);
    }
    if (isInteractive(el)) {
      if (!isUsable(el)) continue;
      inside.add(el);
      nodes.push(describeEl(el));
      continue;
    }
    const tag = el.localName;
    // A label of a listed control repeats the control's name.
    if (tag === "label" && (el as HTMLLabelElement).control) continue;
    const own = ownText(el, 400);
    if (!own) continue;
    if (TEXT_TAGS.test(tag) || el.getAttribute("role") === "heading" || own.length >= 12) {
      if (!isVisible(el)) continue;
      const node: SnapNode = { ref: refs.refOf(el), kind: "text", tag, name: own };
      const lvl = /^h([1-6])$/.exec(tag)?.[1] ?? (el.getAttribute("role") === "heading" ? el.getAttribute("aria-level") || "2" : undefined);
      if (lvl) node.level = Number(lvl);
      if (inViewport(el)) node.inView = true;
      nodes.push(node);
    }
  }

  let truncated = false;
  let out = nodes;
  if (nodes.length > maxNodes) {
    truncated = true;
    // Keep everything in view, then interactive elements, then text, in DOM order.
    const keep = new Set<SnapNode>();
    for (const n of nodes) if (n.inView) keep.add(n);
    for (const n of nodes) if (keep.size < maxNodes && n.kind === "el") keep.add(n);
    for (const n of nodes) if (keep.size < maxNodes) keep.add(n);
    out = nodes.filter((n) => keep.has(n));
  }
  return { frameId, url: location.href, title: document.title, nodes: out, truncated, alerts: alerts.slice(0, 5) };
}

export function describeEl(el: Element): SnapNode {
  const tag = el.localName;
  const role = roleOf(el);
  const n: SnapNode = { ref: refs.refOf(el), kind: "el", tag, role };
  const name = accessibleName(el);
  if (name) n.name = name.slice(0, 160);
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    if (el instanceof HTMLInputElement && el.type) n.type = el.type;
    if (isSecretField(el)) {
      n.secret = true;
      n.value = el.value ? "(filled)" : "";
    } else if (!(el instanceof HTMLInputElement && /^(radio|checkbox|submit|button|reset|image)$/.test(el.type))) {
      n.value = clean(el.value, 120);
    }
    if (el.placeholder && el.placeholder !== name) n.placeholder = clean(el.placeholder, 80);
    if (el.maxLength > 0 && el.maxLength <= 3) n.maxLength = el.maxLength;
  } else if (el instanceof HTMLSelectElement) {
    n.options = Array.from(el.options).slice(0, 40).map((o) => clean(o.textContent, 60));
    n.value = clean(el.selectedOptions[0]?.textContent, 60);
  } else if ((el as HTMLElement).isContentEditable) {
    n.value = clean((el as HTMLElement).innerText, 120);
  }
  const c = isChecked(el);
  if (c != null && /radio|checkbox|switch|option|tab|menuitem|clickable|button/.test(role)) {
    if (c) n.checked = true;
  }
  if ((el as HTMLButtonElement).disabled || el.getAttribute("aria-disabled") === "true") n.disabled = true;
  const exp = el.getAttribute("aria-expanded");
  if (exp != null) n.expanded = exp === "true";
  if (el.getAttribute("draggable") === "true" || /drag|sortable/i.test(el.getAttribute("aria-roledescription") || "") || el.hasAttribute("data-rbd-drag-handle-draggable-id") || el.hasAttribute("data-dnd-kit-draggable")) n.draggable = true;
  if (el instanceof HTMLAnchorElement && el.href) n.href = shortHref(el.href);
  if (inViewport(el)) n.inView = true;
  return n;
}

function shortHref(href: string): string {
  try {
    const u = new URL(href, location.href);
    if (u.protocol === "javascript:") return "js";
    if (u.origin === location.origin) return (u.pathname + u.search).slice(0, 80) || "/";
    return (u.host + u.pathname).slice(0, 80);
  } catch {
    return href.slice(0, 80);
  }
}

/** Readable text of the page: <main>/<article> if present, else the body. */
export function readText(maxChars = 20_000): { text: string; truncated: boolean } {
  const root = (document.querySelector("main,[role=main],article") as HTMLElement | null) || document.body;
  const raw = (root?.innerText || "").replace(/\n{3,}/g, "\n\n").trim();
  return { text: raw.slice(0, maxChars), truncated: raw.length > maxChars };
}

/** Elements (interactive or text) whose name contains all query words. */
export function findNodes(query: string, limit = 20): SnapNode[] {
  resetPointerBudget();
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const out: SnapNode[] = [];
  for (const el of walk(document.body)) {
    if (out.length >= limit) break;
    const interactive = isInteractive(el);
    const name = interactive ? accessibleName(el) : ownText(el, 300);
    if (!name) continue;
    const low = name.toLowerCase();
    if (!words.every((w) => low.includes(w))) continue;
    if (!isVisible(el)) continue;
    out.push(interactive ? describeEl(el) : { ref: refs.refOf(el), kind: "text", tag: el.localName, name });
  }
  return out;
}
