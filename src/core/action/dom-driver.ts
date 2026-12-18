// DomDriver (Strategy: the fast driver). Executes commands with synthetic DOM
// events in the content script. When a page ignores synthetic events, the
// result says `needsTrusted` and the side panel retries with the CdpDriver.

import type { Command, CommandResult, Point } from "../../shared/types";
import { clean } from "../../shared/util";
import { accessibleName, deepQueryAll, isChecked, isSecretField, isVisible, labelElOf, refs } from "../perception/dom";

export function execCommand(cmd: Command): CommandResult | Promise<CommandResult> {
  switch (cmd.do) {
    case "wait":
      return new Promise((r) => setTimeout(() => r({ ok: true }), Math.min(10_000, cmd.ms ?? 500)));
    case "scroll":
      return scroll(cmd);
    case "navigate":
      location.href = cmd.url;
      return { ok: true };
    case "back":
      history.back();
      return { ok: true };
    case "press":
      return press(cmd.keys, cmd.ref != null ? refs.get(cmd.ref) : (document.activeElement as Element | null));
  }
  const el = refs.get(cmd.ref);
  if (!el) return { ok: false, error: `Element [${cmd.ref}] is gone. Use the latest page state.` };
  try {
    (el as HTMLElement).scrollIntoView?.({ block: "center", inline: "nearest", behavior: "instant" as ScrollBehavior });
  } catch {
    /* ignore */
  }
  switch (cmd.do) {
    case "click":
      return click(el);
    case "dblclick":
      click(el);
      el.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true, view: window }));
      return { ok: true };
    case "hover":
      for (const t of ["pointerover", "pointerenter", "mouseover", "mouseenter", "pointermove", "mousemove"]) el.dispatchEvent(new MouseEvent(t, { bubbles: true, view: window }));
      return { ok: true };
    case "type":
      return type(el, cmd.text, !!cmd.submit, !!cmd.append);
    case "select":
      return select(el, cmd.value);
    case "check":
      return check(el, cmd.on ?? true);
  }
  return { ok: false, error: "Unknown command" };
}

function fire(el: Element, type: string, Ctor: typeof MouseEvent | typeof PointerEvent = MouseEvent): void {
  const r = el.getBoundingClientRect();
  el.dispatchEvent(
    new Ctor(type, {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      clientX: r.left + r.width / 2,
      clientY: r.top + r.height / 2,
      button: 0,
      buttons: type.endsWith("down") ? 1 : 0,
      ...(Ctor === PointerEvent ? { pointerId: 1, pointerType: "mouse", isPrimary: true } : {}),
    } as PointerEventInit),
  );
}

/** What an element looks like (attributes of it and its subtree), to tell if a click did anything. */
function signatureOf(el: Element): string {
  let s = "";
  const add = (e: Element) => {
    for (const a of e.attributes) if (a.name !== "style" || /display|visibility|background|border|color/.test(a.value)) s += a.name + "=" + a.value + ";";
    if (e instanceof HTMLInputElement) s += `checked=${e.checked};`;
  };
  add(el);
  const kids = el.querySelectorAll("*");
  for (let i = 0; i < kids.length && i < 40; i++) add(kids[i]);
  return s;
}
const preClick = new Map<number, { sig: string; parentSig: string }>();

export function click(target: Element): CommandResult {
  const ref = refs.peek(target);
  if (ref != null) preClick.set(ref, { sig: signatureOf(target), parentSig: target.parentElement ? signatureOf(target.parentElement) : "" });
  // A visually hidden native input: click its label (what a user would do).
  let el = target;
  if (el instanceof HTMLInputElement && /^(radio|checkbox)$/.test(el.type) && !isVisible(el)) {
    const lab = labelElOf(el);
    if (lab) el = lab;
  }
  fire(el, "pointerover", PointerEvent);
  fire(el, "pointerdown", PointerEvent);
  fire(el, "mousedown");
  try {
    (el as HTMLElement).focus?.({ preventScroll: true });
  } catch {
    /* ignore */
  }
  fire(el, "pointerup", PointerEvent);
  fire(el, "mouseup");
  if (typeof (el as HTMLElement).click === "function") (el as HTMLElement).click();
  else fire(el, "click");
  // Whether the click "took" is judged by the caller after the page settles
  // (verify), since many widgets update asynchronously.
  return { ok: true, detail: `clicked "${clean(accessibleName(target), 60)}"` };
}

function nativeSetter(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string): void {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  if (setter) setter.call(el, value);
  else el.value = value;
}

function type(el: Element, text: string, submit: boolean, append: boolean): CommandResult {
  if (isSecretField(el)) return { ok: false, error: "secret-field" };
  const he = el as HTMLElement;
  try {
    he.focus({ preventScroll: true });
  } catch {
    /* ignore */
  }
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    const value = append ? el.value + text : text;
    nativeSetter(el, value);
    el.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true, data: text, inputType: "insertText" }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  } else if (he.isContentEditable) {
    if (!append) {
      const sel = getSelection();
      sel?.selectAllChildren(he);
    }
    // execCommand keeps editors (Draft, ProseMirror, Lexical) in sync.
    const ok = document.execCommand?.("insertText", false, text);
    if (!ok) {
      he.textContent = append ? (he.textContent || "") + text : text;
      he.dispatchEvent(new InputEvent("input", { bubbles: true, data: text, inputType: "insertText" }));
    }
  } else {
    return { ok: false, error: `[${refs.peek(el)}] is not a text field` };
  }
  if (submit) {
    press("Enter", el);
    const form = (el as HTMLInputElement).form;
    if (form) {
      const btn = form.querySelector("button[type=submit],input[type=submit],button:not([type])") as HTMLElement | null;
      if (btn) btn.click();
      else form.requestSubmit?.();
    }
  }
  const actual = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? el.value : he.innerText;
  if (!actual.includes(text.slice(0, 20))) return { ok: true, needsTrusted: true, detail: "value did not stick" };
  return { ok: true, detail: `typed "${clean(text, 40)}"${submit ? " + Enter" : ""}` };
}

function select(el: Element, value: string): CommandResult | Promise<CommandResult> {
  const v = value.trim().toLowerCase();
  if (el instanceof HTMLSelectElement) {
    const opt = Array.from(el.options).find((o) => o.text.trim().toLowerCase() === v || o.value.toLowerCase() === v) || Array.from(el.options).find((o) => o.text.trim().toLowerCase().includes(v));
    if (!opt) return { ok: false, error: `No option "${value}". Options: ${Array.from(el.options).map((o) => o.text.trim()).slice(0, 20).join(" | ")}` };
    nativeSetter(el, opt.value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return { ok: true, detail: `selected "${opt.text.trim()}"` };
  }
  // Custom dropdown: open it, then click the matching option.
  return (async () => {
    click(el);
    await new Promise((r) => setTimeout(r, 150));
    const scope = el.getAttribute("aria-controls") ? document.getElementById(el.getAttribute("aria-controls")!) : null;
    const opts = deepQueryAll("[role=option],[role=menuitem],li", scope || document).filter(isVisible);
    const match = opts.find((o) => accessibleName(o).trim().toLowerCase() === v) || opts.find((o) => accessibleName(o).toLowerCase().includes(v));
    if (!match) return { ok: false, error: `Option "${value}" not found in the opened list` };
    click(match);
    return { ok: true, detail: `selected "${clean(accessibleName(match), 40)}"` };
  })();
}

function check(el: Element, on: boolean): CommandResult {
  const cur = isChecked(el);
  if (cur === on) return { ok: true, detail: "already in that state" };
  return click(el);
}

const KEY_CODES: Record<string, [string, number]> = {
  enter: ["Enter", 13],
  tab: ["Tab", 9],
  escape: ["Escape", 27],
  esc: ["Escape", 27],
  space: [" ", 32],
  backspace: ["Backspace", 8],
  delete: ["Delete", 46],
  arrowup: ["ArrowUp", 38],
  arrowdown: ["ArrowDown", 40],
  arrowleft: ["ArrowLeft", 37],
  arrowright: ["ArrowRight", 39],
  pageup: ["PageUp", 33],
  pagedown: ["PageDown", 34],
  home: ["Home", 36],
  end: ["End", 35],
};

export function parseKeys(keys: string): { key: string; code: number; mods: { ctrl: boolean; shift: boolean; alt: boolean; meta: boolean } } {
  const parts = keys.split("+").map((p) => p.trim());
  const main = parts.pop() || "";
  const low = parts.map((p) => p.toLowerCase());
  const kc = KEY_CODES[main.toLowerCase()];
  return {
    key: kc ? kc[0] : main,
    code: kc ? kc[1] : main.toUpperCase().charCodeAt(0),
    mods: { ctrl: low.includes("ctrl") || low.includes("control"), shift: low.includes("shift"), alt: low.includes("alt"), meta: low.includes("meta") || low.includes("cmd") },
  };
}

function press(keys: string, target: Element | null): CommandResult {
  const t = target || document.body;
  const { key, code, mods } = parseKeys(keys);
  const init: KeyboardEventInit = { key, code: key.length === 1 ? `Key${key.toUpperCase()}` : key, keyCode: code, which: code, bubbles: true, cancelable: true, composed: true, ctrlKey: mods.ctrl, shiftKey: mods.shift, altKey: mods.alt, metaKey: mods.meta } as KeyboardEventInit;
  t.dispatchEvent(new KeyboardEvent("keydown", init));
  if (key.length === 1 || key === "Enter") t.dispatchEvent(new KeyboardEvent("keypress", init));
  t.dispatchEvent(new KeyboardEvent("keyup", init));
  return { ok: true, detail: `pressed ${keys}` };
}

function scroll(cmd: Extract<Command, { do: "scroll" }>): CommandResult {
  const el = cmd.ref != null ? refs.get(cmd.ref) : null;
  if (el) {
    (el as HTMLElement).scrollIntoView({ block: "center" });
    return { ok: true };
  }
  const h = innerHeight * 0.85;
  if (cmd.direction === "top") scrollTo({ top: 0 });
  else if (cmd.direction === "bottom") scrollTo({ top: document.documentElement.scrollHeight });
  else scrollBy({ top: cmd.direction === "up" ? -h : h });
  return { ok: true, detail: `scrolled ${cmd.direction || "down"}` };
}

/** Did the element end up in the expected state? */
export function verify(ref: number, expect: "checked" | "value", value?: string): { ok: boolean; actual?: string } {
  const el = refs.get(ref);
  if (!el) return { ok: false, actual: "gone" };
  if (expect === "checked") {
    if (el instanceof HTMLOptionElement) return { ok: el.selected };
    const c = isChecked(el);
    if (c === true) return { ok: true, actual: "true" };
    // No explicit "checked" marker: did the click change anything at all on
    // the element or around it? If not, the page probably ignored a synthetic event.
    const pre = preClick.get(ref);
    if (pre) {
      const changed = signatureOf(el) !== pre.sig || (el.parentElement ? signatureOf(el.parentElement) : "") !== pre.parentSig;
      return { ok: changed, actual: changed ? "changed" : "unchanged" };
    }
    return { ok: c !== false, actual: String(c) };
  }
  const actual = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement ? (el instanceof HTMLSelectElement ? el.selectedOptions[0]?.text || "" : el.value) : (el as HTMLElement).innerText;
  return { ok: !value || actual.trim().toLowerCase().includes(value.trim().toLowerCase().slice(0, 30)), actual: clean(actual, 60) };
}

/** Centre of an element in top-level viewport coordinates (for CDP input). */
export function pointOf(ref: number, focus = false): { ok: boolean; point?: Point; error?: string } {
  let el = refs.get(ref);
  if (!el) return { ok: false, error: "gone" };
  if (el instanceof HTMLInputElement && /^(radio|checkbox)$/.test(el.type) && !isVisible(el)) el = labelElOf(el) || el;
  (el as HTMLElement).scrollIntoView?.({ block: "center", behavior: "instant" as ScrollBehavior });
  if (focus) (el as HTMLElement).focus?.({ preventScroll: true });
  const r = el.getBoundingClientRect();
  let x = r.left + r.width / 2;
  let y = r.top + r.height / 2;
  // Add the offsets of same-origin parent frames.
  let w: Window = window;
  try {
    while (w !== w.top && w.frameElement) {
      const fr = w.frameElement.getBoundingClientRect();
      x += fr.left;
      y += fr.top;
      w = w.parent;
    }
  } catch {
    return { ok: false, error: "cross-origin frame" };
  }
  if (w !== window.top) return { ok: false, error: "cross-origin frame" };
  return { ok: true, point: { x, y } };
}
