// DomDriver (Strategy: the fast driver). Executes commands with synthetic DOM
// events in the content script. When a page ignores synthetic events, the
// result says `needsTrusted` and the side panel retries with the CdpDriver.

import type { Command, CommandResult, Modifier, Point } from "../../shared/types";
import { clean } from "../../shared/util";
import { accessibleName, deepQueryAll, isChecked, isSecretField, isVisible, labelElOf, OVERLAY_ID, refs } from "../perception/dom";

/** The element at a viewport point, looking inside open shadow roots (not the agent's own badge). */
export function elementAt(x: number, y: number): Element | null {
  let el = document.elementFromPoint(x, y);
  while (el?.shadowRoot) {
    const inner = el.shadowRoot.elementFromPoint(x, y);
    if (!inner || inner === el) break;
    el = inner;
  }
  if (el && (el.id === OVERLAY_ID || el.closest?.(`#${OVERLAY_ID}`))) return null;
  return el;
}

const scrollIn = (el: Element) => {
  try {
    (el as HTMLElement).scrollIntoView?.({ block: "center", inline: "nearest", behavior: "instant" as ScrollBehavior });
  } catch {
    /* ignore */
  }
};

/** The element a mouse command targets (by ref, or by point), scrolled into view. */
function targetOf(cmd: { ref?: number; x?: number; y?: number }): Element | { error: string } {
  if (cmd.ref != null) {
    const el = refs.get(cmd.ref);
    if (!el) return { error: `Element [${cmd.ref}] is gone. Use the latest page state.` };
    scrollIn(el);
    return el;
  }
  if (cmd.x != null && cmd.y != null) return elementAt(cmd.x, cmd.y) || { error: `Nothing clickable at (${cmd.x}, ${cmd.y}).` };
  return { error: "Give a ref, or x and y." };
}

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
    case "forward":
      history.forward();
      return { ok: true };
    case "reload":
      location.reload();
      return { ok: true };
    case "press":
      return press(cmd.keys, cmd.ref != null ? refs.get(cmd.ref) : (document.activeElement as Element | null));
    case "drag":
      return drag(cmd);
    case "click":
    case "dblclick":
    case "right_click":
    case "hover": {
      const t = targetOf(cmd);
      if ("error" in t) return { ok: false, error: t.error };
      const at = cmd.ref == null ? { x: cmd.x!, y: cmd.y! } : undefined;
      if (cmd.do === "click") return click(t, cmd.modifiers, at);
      if (cmd.do === "dblclick") {
        click(t, cmd.modifiers, at);
        click(t, cmd.modifiers, at, 2);
        fire(t, "dblclick", MouseEvent, { at, mods: cmd.modifiers, detail: 2 });
        return { ok: true, detail: `double-clicked "${clean(accessibleName(t), 60)}"` };
      }
      if (cmd.do === "right_click") return rightClick(t, at);
      return hover(t, at);
    }
  }
  const el = refs.get(cmd.ref);
  if (!el) return { ok: false, error: `Element [${cmd.ref}] is gone. Use the latest page state.` };
  scrollIn(el);
  switch (cmd.do) {
    case "upload":
      return upload(el, cmd.files);
    case "type":
      return type(el, cmd.text, !!cmd.submit, !!cmd.append);
    case "select":
      return select(el, cmd.value);
    case "check":
      return check(el, cmd.on ?? true);
  }
  return { ok: false, error: "Unknown command" };
}

interface FireOpts {
  /** Point in the viewport (default: the element's centre). */
  at?: { x: number; y: number };
  mods?: Modifier[];
  /** 0 left, 1 middle, 2 right. */
  button?: number;
  detail?: number;
}

function centre(el: Element): { x: number; y: number } {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

function fire(el: Element, type: string, Ctor: typeof MouseEvent | typeof PointerEvent = MouseEvent, o: FireOpts = {}): boolean {
  const p = o.at || centre(el);
  const button = o.button ?? 0;
  const pressed = type.endsWith("down") || type === "contextmenu" || type === "pointermove" || type === "mousemove" ? (button === 2 ? 2 : button === 1 ? 4 : 1) : 0;
  const mods = o.mods || [];
  return el.dispatchEvent(
    new Ctor(type, {
      bubbles: !/enter$|leave$/.test(type),
      cancelable: true,
      composed: true,
      view: window,
      clientX: p.x,
      clientY: p.y,
      screenX: p.x,
      screenY: p.y,
      button,
      buttons: /move$/.test(type) ? 0 : pressed,
      detail: o.detail ?? (/click|down|up/.test(type) ? 1 : 0),
      ctrlKey: mods.includes("ctrl"),
      shiftKey: mods.includes("shift"),
      altKey: mods.includes("alt"),
      metaKey: mods.includes("meta"),
      ...(Ctor === PointerEvent ? { pointerId: 1, pointerType: "mouse", isPrimary: true } : {}),
    } as PointerEventInit),
  );
}

function hover(el: Element, at?: { x: number; y: number }): CommandResult {
  for (const t of ["pointerover", "pointerenter"]) fire(el, t, PointerEvent, { at });
  for (const t of ["mouseover", "mouseenter"]) fire(el, t, MouseEvent, { at });
  fire(el, "pointermove", PointerEvent, { at });
  fire(el, "mousemove", MouseEvent, { at });
  return { ok: true, detail: `hovered "${clean(accessibleName(el), 60)}"` };
}

/** Right click: the page's own context menu (contextmenu event); the browser's menu is not opened. */
function rightClick(el: Element, at?: { x: number; y: number }): CommandResult {
  hover(el, at);
  fire(el, "pointerdown", PointerEvent, { at, button: 2 });
  fire(el, "mousedown", MouseEvent, { at, button: 2 });
  fire(el, "pointerup", PointerEvent, { at, button: 2 });
  fire(el, "mouseup", MouseEvent, { at, button: 2 });
  fire(el, "contextmenu", MouseEvent, { at, button: 2 });
  return { ok: true, detail: `right-clicked "${clean(accessibleName(el), 60)}"` };
}

/** The scrollable element that holds `el` (or the page). */
function scrollerOf(el: Element | null, horizontal: boolean): Element | null {
  for (let e = el; e && e !== document.documentElement; e = e.parentElement || ((e.getRootNode() as ShadowRoot).host ?? null)) {
    const st = getComputedStyle(e);
    const ov = horizontal ? st.overflowX : st.overflowY;
    const room = horizontal ? e.scrollWidth > e.clientWidth + 1 : e.scrollHeight > e.clientHeight + 1;
    if (room && /(auto|scroll|overlay)/.test(ov)) return e;
  }
  return null;
}

/**
 * Drag from one element / point to another. HTML5 drag-and-drop (draggable) gets drag events with
 * a shared DataTransfer; everything else (sliders, sortable lists, maps) gets a pointer press,
 * moves and release.
 */
async function drag(cmd: Extract<Command, { do: "drag" }>): Promise<CommandResult> {
  const from = targetOf(cmd);
  if ("error" in from) return { ok: false, error: from.error };
  const start = cmd.ref == null ? { x: cmd.x!, y: cmd.y! } : centre(from);
  let to: Element | null = null;
  let end: { x: number; y: number };
  if (cmd.to_ref != null) {
    to = refs.get(cmd.to_ref) || null;
    if (!to) return { ok: false, error: `Element [${cmd.to_ref}] is gone.` };
    end = centre(to);
  } else if (cmd.to_x != null && cmd.to_y != null) {
    end = { x: cmd.to_x, y: cmd.to_y };
    to = elementAt(end.x, end.y);
  } else return { ok: false, error: "drag needs to_ref, or to_x and to_y." };

  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const draggable = (from as HTMLElement).closest?.("[draggable=true]");
  if (draggable && to) {
    const dt = new DataTransfer();
    const ev = (type: string, el: Element, p: { x: number; y: number }) =>
      el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, composed: true, clientX: p.x, clientY: p.y, dataTransfer: dt }));
    fire(draggable, "mousedown", MouseEvent, { at: start });
    ev("dragstart", draggable, start);
    await sleep(30);
    ev("dragenter", to, end);
    ev("dragover", to, end);
    await sleep(30);
    ev("drop", to, end);
    ev("dragend", draggable, end);
    return { ok: true, detail: `dragged "${clean(accessibleName(draggable), 40)}" to "${clean(accessibleName(to), 40)}"` };
  }
  // Pointer drag: press, move in steps (libraries need intermediate moves), release over the target.
  fire(from, "pointerover", PointerEvent, { at: start });
  fire(from, "pointerdown", PointerEvent, { at: start });
  fire(from, "mousedown", MouseEvent, { at: start });
  const steps = 8;
  for (let i = 1; i <= steps; i++) {
    const p = { x: start.x + ((end.x - start.x) * i) / steps, y: start.y + ((end.y - start.y) * i) / steps };
    const over = elementAt(p.x, p.y) || from;
    for (const target of new Set([over, document as unknown as Element])) {
      target.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, composed: true, clientX: p.x, clientY: p.y, buttons: 1, pointerId: 1, pointerType: "mouse", isPrimary: true }));
      target.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, composed: true, clientX: p.x, clientY: p.y, buttons: 1 }));
    }
    await sleep(16);
  }
  const drop = to || elementAt(end.x, end.y) || from;
  fire(drop, "pointerup", PointerEvent, { at: end });
  fire(drop, "mouseup", MouseEvent, { at: end });
  return { ok: true, detail: `dragged to (${Math.round(end.x)}, ${Math.round(end.y)})` };
}

/** Put files the user attached into a file input (or the one a button / label / drop zone stands for). */
function upload(el: Element, files: { name: string; type: string; data: string }[]): CommandResult {
  const input =
    (el instanceof HTMLInputElement && el.type === "file" ? el : null) ||
    (el.querySelector?.("input[type=file]") as HTMLInputElement | null) ||
    (labelElOf(el) as HTMLInputElement | null) ||
    (el.closest("label")?.querySelector("input[type=file]") as HTMLInputElement | null) ||
    (el.parentElement?.querySelector("input[type=file]") as HTMLInputElement | null) ||
    ((deepQueryAll("input[type=file]") as HTMLInputElement[]).length === 1 ? (deepQueryAll("input[type=file]")[0] as HTMLInputElement) : null);
  if (!(input instanceof HTMLInputElement) || input.type !== "file") return { ok: false, error: "No file input found for this element." };
  const dt = new DataTransfer();
  for (const f of files) {
    const bin = atob(f.data.slice(f.data.indexOf(",") + 1));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    dt.items.add(new File([bytes], f.name, { type: f.type }));
    if (!input.multiple) break;
  }
  input.files = dt.files;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
  // Drop zones listen for a drop of the files rather than the input's change.
  if (el !== input) {
    for (const t of ["dragenter", "dragover", "drop"]) el.dispatchEvent(new DragEvent(t, { bubbles: true, cancelable: true, dataTransfer: dt }));
  }
  return { ok: true, detail: `uploaded ${[...dt.files].map((f) => f.name).join(", ")}` };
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

export function click(target: Element, mods?: Modifier[], at?: { x: number; y: number }, detail = 1): CommandResult {
  const ref = refs.peek(target);
  if (ref != null) preClick.set(ref, { sig: signatureOf(target), parentSig: target.parentElement ? signatureOf(target.parentElement) : "" });
  // A visually hidden native input: click its label (what a user would do).
  let el = target;
  if (el instanceof HTMLInputElement && /^(radio|checkbox)$/.test(el.type) && !isVisible(el)) {
    const lab = labelElOf(el);
    if (lab) el = lab;
  }
  const o: FireOpts = { at, mods, detail };
  fire(el, "pointerover", PointerEvent, o);
  fire(el, "pointerdown", PointerEvent, o);
  fire(el, "mousedown", MouseEvent, o);
  try {
    (el as HTMLElement).focus?.({ preventScroll: true });
  } catch {
    /* ignore */
  }
  fire(el, "pointerup", PointerEvent, o);
  fire(el, "mouseup", MouseEvent, o);
  // el.click() can't carry modifier keys or a point: dispatch the click event itself then.
  if (!mods?.length && !at && typeof (el as HTMLElement).click === "function") (el as HTMLElement).click();
  else fire(el, "click", MouseEvent, o);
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

/**
 * Scroll. With a ref and no direction: bring that element into view. With a ref (or a point) and a
 * direction: scroll the box that holds it (a list, a chat, a table) instead of the page.
 */
async function scroll(cmd: Extract<Command, { do: "scroll" }>): Promise<CommandResult> {
  const el = cmd.ref != null ? refs.get(cmd.ref) : cmd.x != null && cmd.y != null ? elementAt(cmd.x, cmd.y) : null;
  if (cmd.ref != null && !el) return { ok: false, error: `Element [${cmd.ref}] is gone.` };
  const dir = cmd.direction;
  if (el && !dir) {
    await reveal(el, true);
    return { ok: true, detail: "scrolled into view" };
  }
  const horizontal = dir === "left" || dir === "right";
  const page = document.scrollingElement || document.documentElement;
  // A box, or the page. For "the page", what a mouse wheel in its middle would scroll: many apps
  // scroll an inner container and leave the document still.
  const target: Element = el
    ? (el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1 ? el : scrollerOf(el, horizontal)) || page
    : pageScroller(horizontal, dir) || page;
  const isPage = target === page;
  const size = horizontal ? (isPage ? innerWidth : target.clientWidth) : isPage ? innerHeight : target.clientHeight;
  const step = Math.max(40, cmd.amount ?? size * 0.85);
  const before = { top: target.scrollTop, left: target.scrollLeft };
  if (el) el.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: horizontal ? 0 : dir === "up" ? -step : step, deltaX: horizontal ? (dir === "left" ? -step : step) : 0 }));
  const dy = dir === "top" ? -target.scrollTop : dir === "bottom" ? target.scrollHeight - target.clientHeight - target.scrollTop : horizontal ? 0 : dir === "up" ? -step : step;
  const dx = horizontal ? (dir === "left" ? -step : step) : 0;
  await glide(target, dx, dy);
  const moved = Math.abs(target.scrollTop - before.top) > 1 || Math.abs(target.scrollLeft - before.left) > 1;
  return { ok: true, detail: `scrolled ${dir || "down"}${isPage ? "" : " inside the box"}${moved ? "" : " (already at the end)"}` };
}

/** What a mouse wheel in the middle of the page would scroll in that direction (null: the document). */
function pageScroller(horizontal: boolean, dir?: string): Element | null {
  const can = (e: Element) => {
    if (dir === "up" || dir === "top") return e.scrollTop > 0;
    if (dir === "left") return e.scrollLeft > 0;
    if (horizontal) return e.scrollLeft + e.clientWidth < e.scrollWidth - 1;
    return e.scrollTop + e.clientHeight < e.scrollHeight - 1;
  };
  const page = document.scrollingElement || document.documentElement;
  if (can(page)) return null;
  for (let e = scrollerOf(elementAt(innerWidth / 2, innerHeight / 2), horizontal); e; e = scrollerOf(e.parentElement, horizontal)) if (can(e)) return e;
  return null;
}

const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const frame = () => new Promise<void>((r) => {
  requestAnimationFrame(() => r());
  setTimeout(r, 50); // hidden tabs pause animation frames
});

/** Scroll a box by dx / dy so the eye can follow (about a third of a second); at once in hidden tabs. */
async function glide(target: Element, dx: number, dy: number, ms = 350): Promise<void> {
  const x0 = target.scrollLeft;
  const y0 = target.scrollTop;
  const to = (k: number) => target.scrollTo({ left: x0 + dx * k, top: y0 + dy * k, behavior: "instant" as ScrollBehavior });
  if ((!dx && !dy) || document.hidden || reduced()) return to(1);
  const t0 = performance.now();
  for (;;) {
    const k = Math.min(1, (performance.now() - t0) / ms);
    to(1 - Math.pow(1 - k, 3)); // ease out
    if (k >= 1) return;
    await frame();
  }
}

/**
 * Bring an element into view the way a person scrolls to it: the box that holds it glides until
 * it is in the middle, then the page does; nothing when it is already on screen. Done when it
 * resolves, so the point measured next is where it will be clicked.
 */
async function reveal(el: Element, always = false, ms = 350): Promise<void> {
  const onScreen = () => {
    const b = el.getBoundingClientRect();
    return b.top >= 0 && b.left >= 0 && b.bottom <= innerHeight && b.right <= innerWidth;
  };
  if (!always && onScreen()) return;
  if (document.hidden || reduced()) {
    (el as HTMLElement).scrollIntoView?.({ block: "center", inline: "nearest", behavior: "instant" as ScrollBehavior });
    return;
  }
  const page = document.scrollingElement || document.documentElement;
  // The boxes that hold it, innermost first (a list in a panel in an app), then the page.
  const boxes: Element[] = [];
  for (let e = scrollerOf(el.parentElement, false); e && boxes.length < 4; e = scrollerOf(e.parentElement, false)) if (e !== page) boxes.push(e);
  boxes.push(page);
  for (const box of boxes) {
    const r = el.getBoundingClientRect();
    const view = box === page ? { top: 0, height: innerHeight } : box.getBoundingClientRect();
    const dy = r.top + r.height / 2 - (view.top + view.height / 2);
    // Only as far as the box can go.
    const room = dy > 0 ? box.scrollHeight - box.clientHeight - box.scrollTop : -box.scrollTop;
    const by = dy > 0 ? Math.min(dy, room) : Math.max(dy, room);
    if (Math.abs(by) > 1) await glide(box, 0, by, ms);
  }
  // Sideways, or anything the boxes above did not reach: the browser's own way, at once.
  if (!onScreen()) (el as HTMLElement).scrollIntoView?.({ block: "center", inline: "nearest", behavior: "instant" as ScrollBehavior });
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
export async function pointOf(ref: number, focus = false, fast = false): Promise<{ ok: boolean; point?: Point; error?: string }> {
  let el = refs.get(ref);
  if (!el) return { ok: false, error: "gone" };
  if (el instanceof HTMLInputElement && /^(radio|checkbox)$/.test(el.type) && !isVisible(el)) el = labelElOf(el) || el;
  // Scroll only when it is not fully on screen, as a person would, and visibly.
  await reveal(el, false, fast ? 120 : 350);
  if (focus) (el as HTMLElement).focus?.({ preventScroll: true });
  const r = el.getBoundingClientRect();
  let x = r.left + r.width / 2;
  let y = r.top + r.height / 2;
  // A wide row (an answer spanning the page): aim near its start, at the radio or the text, where a
  // person clicks, rather than at the empty middle. Only if that spot still belongs to the element.
  if (r.width > 240 && !(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement)) {
    const nx = r.left + 48;
    const hit = elementAt(nx, y);
    if (hit && (hit === el || el.contains(hit))) x = nx;
  }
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
