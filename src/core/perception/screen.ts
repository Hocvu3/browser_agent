// Quiz mode's view of the screen: what a person sees, in reading order. Every bit of text is kept
// (the short words around a gap — "zum [field] ernannt." — included), and the elements an answer
// can go into sit inline where they are, as placeholders the panel turns into [ref …] tokens.
// Only the screen and a little around it; no menus or footers. Buttons that move on, quiz
// helpers and links are shown as plain text with no ref, so the model can't pick them.

import type { SnapNode } from "../../shared/types";
import { clean } from "../../shared/util";
import { isHelperLabel, isNavLabel } from "./controls";
import { accessibleName, isInteractive, isUsable, isVisible, OVERLAY_ID, rectOf, resetPointerBudget } from "./dom";
import { describeEl } from "./snapshot";

export interface FrameScreen {
  frameId: number;
  url: string;
  title: string;
  /** Text with ⟦i⟧ where nodes[i] sits. */
  text: string;
  nodes: SnapNode[];
  /** Answer slots seen: radio groups, text fields, dropdowns (how many questions, roughly). */
  slots: number;
  /** A picture or drawing big enough to hold the question or its answers: worth a screenshot. */
  visual: boolean;
  truncated: boolean;
}

/** Element boundaries that start a new line. Inline tags (span, b, a…) keep a sentence together. */
const BLOCK =
  /^(address|article|aside|blockquote|br|dd|details|dialog|div|dl|dt|fieldset|figcaption|figure|form|h[1-6]|header|hr|li|main|ol|p|pre|section|summary|table|tbody|thead|tfoot|tr|td|th|ul|legend|caption|center|label)$/;
const SKIP_TAG = /^(script|style|noscript|template|head|nav|footer|iframe|object|embed)$/;
const SKIP_ROLE = /^(navigation|contentinfo|banner|search)$/;
const NATIVE = /^(input|textarea|select|button|a|summary)$/;
const INNER_CONTROL = "input:not([type=hidden]),button,select,textarea,a[href],[role=radio],[role=checkbox],[role=option],[role=button],[role=textbox]";

/**
 * `wholePage`: every part of the page, not only the screen and a little around it (the agent
 * answering a long form in one call: clicking an answer needs no scrolling to it first).
 */
export function buildScreen(frameId: number, maxChars = 6000, wholePage = false): FrameScreen {
  resetPointerBudget();
  const nodes: SnapNode[] = [];
  const radioGroups = new Set<string>();
  const fieldGroups = new Set<Element>();
  let slots = 0;
  let visual = false;
  let out = "";
  const top = -innerHeight * 0.3;
  const bottom = innerHeight * 1.6;
  const near = (el: Element) => {
    if (wholePage) return true;
    const r = rectOf(el);
    if (r.width === 0 && r.height === 0) return true; // display:contents: decide on its children
    return r.bottom > top && r.top < bottom;
  };
  const text = (t: string) => {
    out += t;
  };
  const block = () => {
    if (!out.endsWith("\n")) out += "\n";
  };

  const token = (el: Element) => {
    const n = describeEl(el);
    const name = n.name || "";
    const role = n.role || n.tag;
    // Not for the model to press: moving on, quiz helpers, links to elsewhere. Shown as plain text
    // so the screen still reads right. Answer buttons (many quiz apps) stay pickable.
    const href = el instanceof HTMLAnchorElement ? el.getAttribute("href") || "" : "";
    const away = !!href && !/^(#|javascript:)/i.test(href);
    if (away || isNavLabel(name) || isHelperLabel(name)) {
      if (name) text(` «${clean(name, 60)}» `);
      return;
    }
    if (role === "radio") {
      const key = (el as HTMLInputElement).name || el.closest("[role=radiogroup]")?.getAttribute("aria-labelledby") || String(nodes.length);
      if (!radioGroups.has(key)) {
        radioGroups.add(key);
        slots++;
      }
    } else if (/textbox|combobox|listbox|spinbutton/.test(role) || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
      // Fields side by side in one box are one answer: the letter boxes of a word, the gaps of a sentence.
      const key = el.parentElement || el;
      if (!fieldGroups.has(key)) {
        fieldGroups.add(key);
        slots++;
      }
    }
    text(` ⟦${nodes.length}⟧ `);
    nodes.push(n);
  };

  const visit = (node: Node) => {
    if (out.length > maxChars * 1.5) return;
    if (node.nodeType === Node.TEXT_NODE) {
      const t = node.textContent;
      if (t && t.trim()) text(t.replace(/\s+/g, " "));
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as Element;
    const tag = el.localName;
    if (el.id === OVERLAY_ID || SKIP_TAG.test(tag) || SKIP_ROLE.test(el.getAttribute("role") || "") || el.getAttribute("aria-hidden") === "true") return;
    if (tag === "br") return block();
    // A label of a control: the control's token carries its text.
    if (tag === "label") {
      const ctl = (el as HTMLLabelElement).control;
      if (ctl && !el.contains(ctl) && isUsable(ctl)) return;
      // <label><input type=radio> Paris</label>: the control's token, named by the label, is all.
      if (ctl && el.contains(ctl) && isInteractive(ctl) && isUsable(ctl)) {
        if (!near(ctl)) return;
        block();
        token(ctl);
        block();
        return;
      }
    }
    const interactive = isInteractive(el);
    if (interactive && (NATIVE.test(tag) || !el.querySelector(INNER_CONTROL))) {
      if (!isUsable(el) || !near(el)) return;
      if (BLOCK.test(tag)) block();
      token(el);
      if (BLOCK.test(tag)) block();
      return;
    }
    if (!isVisible(el) || !near(el)) return;
    if (tag === "img") {
      const r = rectOf(el);
      const alt = accessibleName(el);
      if (r.width >= 40 && r.height >= 30) text(alt ? ` (image: "${clean(alt, 100)}") ` : " (image) ");
      if (r.width >= 120 && r.height >= 80) visual = true;
      return;
    }
    if (tag === "canvas") {
      const r = rectOf(el);
      if (r.width >= 120 && r.height >= 80) visual = true;
      return text(" (drawing) ");
    }
    if (tag === "svg" || tag === "video") {
      const r = rectOf(el);
      if (r.width >= 120 && r.height >= 80) visual = true;
      return;
    }
    const isBlock = BLOCK.test(tag);
    if (isBlock) block();
    if (el.shadowRoot) for (const c of Array.from(el.shadowRoot.childNodes)) visit(c);
    for (const c of Array.from(el.childNodes)) visit(c);
    if (isBlock) block();
  };
  visit(document.body || document.documentElement);

  // Tidy: one line per block, no empty or repeated lines.
  const lines: string[] = [];
  for (const raw of out.split("\n")) {
    const l = raw.replace(/\s+/g, " ").trim();
    if (l && l !== lines[lines.length - 1]) lines.push(l);
  }
  let body = lines.join("\n");
  const truncated = body.length > maxChars;
  if (truncated) body = body.slice(0, maxChars);
  return { frameId, url: location.href, title: document.title, text: body, nodes, slots, visual, truncated };
}
