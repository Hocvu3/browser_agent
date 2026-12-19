// DOM helpers used by the snapshotter, the quiz screen and the drivers.
// Runs in the content script. Pierces open shadow roots; iframes are handled
// by the content script instance inside each frame.

import { clean } from "../../shared/util";

export const OVERLAY_ID = "fastagent-overlay-root";

/** Stable element refs: the same element keeps its number across snapshots. */
export class RefRegistry {
  private byEl = new WeakMap<Element, number>();
  private byRef = new Map<number, WeakRef<Element>>();
  private next = 1;

  refOf(el: Element): number {
    let r = this.byEl.get(el);
    if (r == null) {
      r = this.next++;
      this.byEl.set(el, r);
      this.byRef.set(r, new WeakRef(el));
    }
    return r;
  }

  peek(el: Element): number | undefined {
    return this.byEl.get(el);
  }

  get(ref: number): Element | null {
    const el = this.byRef.get(ref)?.deref() ?? null;
    if (el && !el.isConnected) return null;
    return el;
  }

  gc(): void {
    for (const [r, w] of this.byRef) if (!w.deref()?.isConnected) this.byRef.delete(r);
  }
}

export const refs = new RefRegistry();

/** Depth-first walk over elements, entering open shadow roots. */
export function* walk(root: ParentNode = document): Generator<Element> {
  const stack: Element[] = [];
  const kids = (n: ParentNode) => {
    const c = (n as Element | Document | ShadowRoot).children;
    for (let i = c.length - 1; i >= 0; i--) stack.push(c[i]);
  };
  kids(root);
  while (stack.length) {
    const el = stack.pop()!;
    if (el.id === OVERLAY_ID) continue;
    const tag = el.localName;
    if (tag === "script" || tag === "style" || tag === "noscript" || tag === "template" || tag === "head" || tag === "svg" && !el.closest("button,a,[role]")) continue;
    yield el;
    if (el.shadowRoot) kids(el.shadowRoot);
    kids(el);
  }
}

/** querySelectorAll that also searches open shadow roots. */
export function deepQueryAll(selector: string, root: ParentNode = document): Element[] {
  const out: Element[] = [];
  const visit = (r: ParentNode) => {
    try {
      out.push(...r.querySelectorAll(selector));
    } catch {
      return;
    }
    for (const el of r.querySelectorAll("*")) if (el.shadowRoot) visit(el.shadowRoot);
  };
  visit(root);
  return out;
}

export function parentOf(el: Element): Element | null {
  if (el.parentElement) return el.parentElement;
  const root = el.getRootNode();
  return root instanceof ShadowRoot ? root.host : null;
}

export function rectOf(el: Element): DOMRect {
  return el.getBoundingClientRect();
}

export function inViewport(el: Element): boolean {
  const r = rectOf(el);
  return r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
}

export function isVisible(el: Element): boolean {
  if (el.id === OVERLAY_ID || el.closest?.(`#${OVERLAY_ID}`)) return false;
  const anyEl = el as any;
  if (typeof anyEl.checkVisibility === "function") {
    if (!anyEl.checkVisibility({ checkOpacity: false, checkVisibilityCSS: true })) return false;
  } else {
    const s = getComputedStyle(el);
    if (s.display === "none" || s.visibility === "hidden") return false;
  }
  const r = rectOf(el);
  if (r.width === 0 && r.height === 0) {
    // display:contents wrappers have no box but visible children
    return getComputedStyle(el).display === "contents";
  }
  return true;
}

/** A visually-hidden native radio/checkbox is usable if its label is visible. */
export function isUsable(el: Element): boolean {
  if (isVisible(el) && !isTransparent(el)) return true;
  if (el instanceof HTMLInputElement && /^(radio|checkbox)$/.test(el.type)) {
    const lab = labelElOf(el);
    return !!lab && isVisible(lab);
  }
  return isVisible(el);
}

function isTransparent(el: Element): boolean {
  if (!(el instanceof HTMLInputElement)) return false;
  const s = getComputedStyle(el);
  return s.opacity === "0";
}

export function labelElOf(el: Element): HTMLLabelElement | null {
  const anyEl = el as HTMLInputElement;
  if (anyEl.labels && anyEl.labels.length) return anyEl.labels[0];
  return el.closest("label");
}

/** Text of an element's own subtree, skipping hidden parts and our overlay. */
export function textOf(el: Element, max = 300): string {
  const t = (el as HTMLElement).innerText ?? el.textContent ?? "";
  return clean(t, max);
}

/** Text of an element's direct text-node children only. */
export function ownText(el: Element, max = 300): string {
  let s = "";
  for (const n of el.childNodes) if (n.nodeType === Node.TEXT_NODE) s += n.textContent;
  return clean(s, max);
}

function byIds(el: Element, attr: string): string {
  const ids = (el.getAttribute(attr) || "").split(/\s+/).filter(Boolean);
  const root = el.getRootNode() as Document | ShadowRoot;
  return clean(
    ids
      .map((id) => (root.getElementById ? root.getElementById(id) : document.getElementById(id)))
      .filter(Boolean)
      .map((n) => textOf(n!, 200))
      .join(" "),
    200,
  );
}

/** Approximate accessible name (ARIA name computation, simplified). */
export function accessibleName(el: Element): string {
  const lb = byIds(el, "aria-labelledby");
  if (lb) return lb;
  const al = el.getAttribute("aria-label");
  if (al && al.trim()) return clean(al, 200);
  const tag = el.localName;
  if (tag === "input" || tag === "textarea" || tag === "select") {
    const input = el as HTMLInputElement;
    if (/^(submit|button|reset)$/.test(input.type)) return clean(input.value || input.type, 120);
    if (input.type === "image") return clean(input.alt || "image", 120);
    const lab = labelElOf(el);
    if (lab) {
      const t = textOf(lab, 200);
      if (t) return t;
    }
    if (input.placeholder) return clean(input.placeholder, 120);
    if (input.title) return clean(input.title, 120);
    return clean(input.name || "", 60);
  }
  if (tag === "img") return clean((el as HTMLImageElement).alt || el.getAttribute("title") || "", 120);
  const t = textOf(el, 200);
  if (t) return t;
  const img = el.querySelector("img[alt]") as HTMLImageElement | null;
  if (img?.alt) return clean(img.alt, 120);
  return clean(el.getAttribute("title") || "", 120);
}

/** Elements whose style the extension itself is changing (the action highlight): not page changes. */
export const selfStyled = new WeakSet<Element>();

const INTERACTIVE_SELECTOR = [
  "a[href]",
  "button",
  "input:not([type=hidden])",
  "textarea",
  "select",
  "summary",
  "[contenteditable=''],[contenteditable=true]",
  "[role=button],[role=link],[role=checkbox],[role=radio],[role=tab],[role=menuitem],[role=menuitemradio],[role=menuitemcheckbox]",
  "[role=switch],[role=option],[role=combobox],[role=listbox],[role=textbox],[role=slider],[role=spinbutton],[role=treeitem]",
].join(",");

const HINT_CLASS = /(^|[\s_-])(option|answer|choice|choose|btn|button|clickable|select|card|tile|item|ans|dap-?an|lua-?chon)/i;

let pointerBudget = 0;
export function resetPointerBudget(n = 4000): void {
  pointerBudget = n;
}

/** Interactive by semantics, or a custom "clickable div" (cursor:pointer). */
export function isInteractive(el: Element): boolean {
  if (el.matches(INTERACTIVE_SELECTOR)) return true;
  // Cards on a board, items in a sortable list: things to drag.
  if (el.getAttribute("draggable") === "true" && !!textOf(el, 10)) return true;
  const tag = el.localName;
  if (!/^(div|span|li|td|label|p|img|section|article|i|svg|h[1-6])$/.test(tag)) return false;
  const he = el as HTMLElement;
  const hinted = he.onclick != null || el.hasAttribute("onclick") || el.hasAttribute("tabindex") || HINT_CLASS.test(typeof he.className === "string" ? he.className : "") || el.hasAttribute("data-answer") || el.hasAttribute("data-option");
  if (!hinted) return false;
  if (pointerBudget-- <= 0) return false;
  if (!/^(pointer|grab|move)$/.test(getComputedStyle(el).cursor)) return false;
  // only the outermost pointer element of a cluster
  const p = parentOf(el);
  if (p && p !== document.body && getComputedStyle(p).cursor === "pointer" && isInteractiveHinted(p)) return false;
  return !!textOf(el, 10) || !!el.querySelector("img");
}

function isInteractiveHinted(el: Element): boolean {
  const he = el as HTMLElement;
  return he.onclick != null || el.hasAttribute("tabindex") || HINT_CLASS.test(typeof he.className === "string" ? he.className : "");
}

/** Role shown to the model: explicit role, else implicit from the tag. */
export function roleOf(el: Element): string {
  const r = el.getAttribute("role");
  if (r) return r;
  const tag = el.localName;
  if (tag === "a") return "link";
  if (tag === "button" || tag === "summary") return "button";
  if (tag === "select") return (el as HTMLSelectElement).multiple ? "listbox" : "combobox";
  if (tag === "textarea") return "textbox";
  if (tag === "input") {
    const t = (el as HTMLInputElement).type;
    if (/^(submit|button|reset|image)$/.test(t)) return "button";
    if (t === "radio" || t === "checkbox" || t === "range") return t === "range" ? "slider" : t;
    if (t === "number") return "spinbutton";
    if (t === "date" || t === "time" || t === "datetime-local" || t === "month") return t;
    if (t === "file") return "file";
    return "textbox";
  }
  if ((el as HTMLElement).isContentEditable) return "textbox";
  return "clickable";
}

export function isChecked(el: Element): boolean | undefined {
  if (el instanceof HTMLInputElement && (el.type === "radio" || el.type === "checkbox")) return el.checked;
  const ac = el.getAttribute("aria-checked") ?? el.getAttribute("aria-selected") ?? el.getAttribute("aria-pressed");
  if (ac != null) return ac === "true";
  const he = el as HTMLElement;
  const cls = typeof he.className === "string" ? he.className : "";
  if (/(^|[\s_-])(selected|sel|active|checked|chosen|picked|is-selected|is-active|is-checked)([\s_-]|$)/i.test(cls)) return true;
  // Native input nested in a custom option
  const inner = el.querySelector?.("input[type=radio],input[type=checkbox]") as HTMLInputElement | null;
  if (inner) return inner.checked;
  return undefined;
}

const SECRET_RE = /pass(word|wort|code)|passwd|\bpwd\b|mật khẩu|mat khau|\bpin\b|\bcvv2?\b|\bcvc2?\b|card.?number|số thẻ|credit.?card|one.?time|\botp\b/i;

export function isSecretField(el: Element): boolean {
  if (!(el instanceof HTMLInputElement)) return false;
  if (el.type === "password") return true;
  const auto = (el.autocomplete || "").toLowerCase();
  if (/^(cc-(number|csc|exp)|one-time-code|current-password|new-password)/.test(auto)) return true;
  return SECRET_RE.test(`${el.name} ${el.id} ${el.placeholder} ${el.getAttribute("aria-label") || ""}`);
}

/** A short CSS selector that uniquely-ish identifies an element (for profiles). */
export function cssPath(el: Element, stopAt?: Element | null): string {
  const parts: string[] = [];
  let cur: Element | null = el;
  while (cur && cur !== stopAt && cur !== document.documentElement && parts.length < 6) {
    let part = cur.localName;
    const id = cur.id;
    if (id && /^[a-zA-Z][\w-]*$/.test(id) && !/\d{3,}/.test(id)) {
      parts.unshift(`#${id}`);
      break;
    }
    const classes = Array.from(cur.classList)
      .filter((c) => /^[a-zA-Z][\w-]*$/.test(c) && !/\d{3,}|^(css|sc|jsx|svelte|emotion)-/.test(c) && c.length < 40)
      .slice(0, 2);
    if (classes.length) part += "." + classes.join(".");
    const role = cur.getAttribute("role");
    if (role) part += `[role="${role}"]`;
    parts.unshift(part);
    cur = parentOf(cur);
  }
  return parts.join(" > ");
}
