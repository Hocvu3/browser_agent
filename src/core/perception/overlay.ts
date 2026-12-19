// What the user sees on the page while the agent works: a glowing frame around the page, a
// small Stop tab on its bottom edge, and a cursor that behaves like a second mouse: on screen
// from Start to Stop, travelling to every element the agent clicks, types into, hovers, drags
// or scrolls, and taking the shape a real pointer would there (hand, text beam, arrow). Lives in a closed shadow root so pages can't style it,
// ignores the mouse (except the Stop tab), and the snapshotter skips it (OVERLAY_ID).

import { OVERLAY_ID, refs, selfStyled } from "./dom";
import { elementAt } from "../action/dom-driver";

let host: HTMLElement | null = null;
let label: HTMLElement | null = null;
let stopBtn: HTMLElement | null = null;
let pill: HTMLElement | null = null;
let cursor: HTMLElement | null = null;
let fx: HTMLElement | null = null;
let shown = false;
let pos: { x: number; y: number } | null = null;

const ACCENT = "#d97757";

function build(): void {
  if (host) return;
  host = document.createElement("div");
  host.id = OVERLAY_ID;
  host.style.cssText = "all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;display:none;";
  const root = host.attachShadow({ mode: "closed" });
  root.innerHTML = `
    <style>
      .frame{position:fixed;inset:0;pointer-events:none;box-shadow:inset 0 0 0 2px ${ACCENT},inset 0 0 18px 3px rgba(217,119,87,.55);animation:glow 2.2s ease-in-out infinite}
      @keyframes glow{50%{box-shadow:inset 0 0 0 2px rgba(217,119,87,.75),inset 0 0 34px 8px rgba(217,119,87,.28)}}
      .pill{position:fixed;left:50%;bottom:0;transform:translateX(-50%);pointer-events:auto;display:flex;align-items:center;gap:10px;
        font:500 12px/1.2 system-ui,-apple-system,"Segoe UI",sans-serif;color:#fff;background:${ACCENT};border-radius:10px 10px 0 0;
        padding:5px 5px 5px 12px;box-shadow:0 -2px 10px rgba(0,0,0,.12);transition:opacity .15s,transform .15s;white-space:nowrap}
      .pill.away{opacity:0;pointer-events:none;transform:translateX(-50%) translateY(100%)}
      .dot{width:6px;height:6px;border-radius:50%;background:#fff;animation:blink 1s infinite}
      @keyframes blink{50%{opacity:.35}}
      button{all:unset;cursor:pointer;background:rgba(0,0,0,.2);border-radius:6px;padding:3px 9px;font-weight:600}
      button:hover{background:rgba(0,0,0,.32)}
      .cur{position:fixed;left:0;top:0;width:24px;height:24px;pointer-events:none;opacity:0;
        transition-property:transform,opacity;transition-timing-function:cubic-bezier(.25,.8,.25,1);will-change:transform}
      .cur.on{opacity:1}
      .cur svg{position:absolute;left:0;top:0;display:none;transform-origin:3px 3px;transition:transform .09s;filter:drop-shadow(0 1px 2px rgba(0,0,0,.4))}
      .cur[data-shape=arrow] .s-arrow,.cur[data-shape=hand] .s-hand,.cur[data-shape=text] .s-text{display:block}
      .cur.down svg{transform:scale(.82)}
      .wheel{position:absolute;left:14px;top:14px;width:12px;height:18px;border:2px solid ${ACCENT};border-radius:7px;background:#fff;opacity:0;transition:opacity .15s}
      .wheel::after{content:"";position:absolute;left:3px;width:2px;height:5px;border-radius:1px;background:${ACCENT};top:3px}
      .cur.scroll .wheel{opacity:1}
      .cur.scroll.dn .wheel::after{animation:wdn .35s ease-in-out infinite}
      .cur.scroll.up .wheel::after{animation:wup .35s ease-in-out infinite}
      @keyframes wdn{from{top:2px}to{top:9px}}
      @keyframes wup{from{top:9px}to{top:2px}}
      .ring{position:fixed;width:30px;height:30px;margin:-15px 0 0 -15px;border-radius:50%;border:2px solid ${ACCENT};pointer-events:none;animation:ring .45s ease-out forwards}
      .ring.right{border-color:#3b82f6}
      @keyframes ring{from{transform:scale(.3);opacity:1}to{transform:scale(1.5);opacity:0}}
      @media (prefers-reduced-motion:reduce){.frame,.dot{animation:none}.cur{transition-duration:0s!important}}
    </style>
    <div class="frame"></div>
    <div class="fx"></div>
    <div class="cur" data-shape="arrow">
      <svg class="s-arrow" width="24" height="24" viewBox="0 0 24 24"><path d="M3 2.5 L3 19 L7.4 14.9 L10.3 21.3 L13.2 20 L10.4 13.8 L16.5 13.6 Z" fill="${ACCENT}" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>
      <svg class="s-hand" width="24" height="24" viewBox="0 0 24 24"><path d="M8.5 3.2c.9 0 1.6.7 1.6 1.6v6.1l.4-.1V9.1c0-.9.7-1.6 1.6-1.6s1.6.7 1.6 1.6v1.6l.4-.1c0-.9.7-1.5 1.6-1.5s1.6.7 1.6 1.6v1.3l.3-.1c.9 0 1.6.7 1.6 1.6v3.4c0 2.9-2.3 5.2-5.2 5.2h-1.4c-1.7 0-3.2-.8-4.2-2.2l-3.3-4.6c-.5-.7-.4-1.7.3-2.2.7-.5 1.6-.4 2.1.2l1.2 1.4V4.8c0-.9.7-1.6 1.6-1.6z" fill="${ACCENT}" stroke="#fff" stroke-width="1.4" stroke-linejoin="round"/></svg>
      <svg class="s-text" width="24" height="24" viewBox="0 0 24 24"><path d="M8 3.5h2.2c.9 0 1.5.4 1.8.9.3-.5.9-.9 1.8-.9H16M8 20.5h2.2c.9 0 1.5-.4 1.8-.9.3.5.9.9 1.8.9H16M12 4.6v14.8M10 12h4" fill="none" stroke="#fff" stroke-width="3.4" stroke-linecap="round"/><path d="M8 3.5h2.2c.9 0 1.5.4 1.8.9.3-.5.9-.9 1.8-.9H16M8 20.5h2.2c.9 0 1.5-.4 1.8-.9.3.5.9.9 1.8.9H16M12 4.6v14.8M10 12h4" fill="none" stroke="${ACCENT}" stroke-width="1.6" stroke-linecap="round"/></svg>
      <span class="wheel"></span>
    </div>
    <div class="pill"><span class="dot"></span><span class="t"></span><button>Stop</button></div>`;
  label = root.querySelector(".t");
  stopBtn = root.querySelector("button");
  pill = root.querySelector(".pill");
  cursor = root.querySelector(".cur");
  fx = root.querySelector(".fx");
  stopBtn!.addEventListener("click", () => {
    chrome.runtime.sendMessage({ __fa_event: "stop" }).catch(() => {});
  });
  document.documentElement.appendChild(host);
}

/**
 * Show the frame and the cursor. `at`: where the cursor was before (the page reloaded or the
 * agent moved to it), else a resting spot near the middle of the page.
 */
export function showOverlay(text: string, stop = "Stop", at?: { x: number; y: number }): void {
  if (window !== window.top) return;
  build();
  if (label) label.textContent = text;
  if (stopBtn) stopBtn.textContent = stop;
  attach();
  host!.style.display = "block";
  const was = shown;
  shown = true;
  if (!was || !pos) place(at && at.x >= 0 && at.y >= 0 && at.x <= innerWidth && at.y <= innerHeight ? at : { x: Math.round(innerWidth * 0.62), y: Math.round(innerHeight * 0.55) });
}

/** Put the cursor somewhere at once (no glide), visible. */
function place(p: { x: number; y: number }): void {
  if (!cursor) return;
  cursor.style.transitionDuration = "0ms";
  cursor.style.transform = `translate(${p.x - 3}px,${p.y - 3}px)`;
  void cursor.offsetWidth;
  pos = p;
  shapeAt(p.x, p.y);
  cursor.classList.add("on");
}

/** Pages that replace <html> children (SPAs) can drop the overlay: put it back. */
function attach(): void {
  if (host && !host.isConnected) document.documentElement.appendChild(host);
}

/** The pointer a real mouse would show there: a hand on things to click, a text beam on fields. */
function shapeAt(x: number, y: number): void {
  if (!cursor) return;
  let shape = "arrow";
  try {
    const el = elementAt(x, y);
    const c = el ? getComputedStyle(el).cursor : "";
    if (c === "pointer" || el?.closest("a[href],button,[role=button],[role=link],label,summary,select")) shape = "pointer";
    if (c === "text" || el?.closest("input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]),textarea,[contenteditable=true],[contenteditable='']")) shape = "text";
  } catch {
    /* keep the arrow */
  }
  cursor.dataset.shape = shape === "pointer" ? "hand" : shape;
}

/** Where the cursor is now (to put it back after the page reloads). */
export function cursorAt(): { x: number; y: number } | null {
  return pos;
}

export function hideOverlay(): void {
  if (host) host.style.display = "none";
  shown = false;
  pos = null;
  cursor?.classList.remove("on", "down", "scroll", "up", "dn");
}

export function overlayShown(): boolean {
  return shown;
}

/** Hide everything for a screenshot, so the model sees the page and not our frame. */
export async function peekOverlay(hidden: boolean): Promise<void> {
  if (!host || !shown) return;
  host.style.visibility = hidden ? "hidden" : "visible";
  if (hidden) await nextPaint();
}

export type CursorAct = "move" | "click" | "dbl" | "right" | "down" | "up" | "scroll-up" | "scroll-down";

/**
 * Glide the cursor to a viewport point, then show the press. Resolves when it has arrived, so
 * the action happens under it. Only in the top frame and only while the agent is working.
 */
export async function cursorTo(x: number, y: number, act: CursorAct = "move", ms?: number): Promise<void> {
  if (window !== window.top || !shown || !cursor) return;
  attach();
  // Keep the Stop tab out of the way of a real click near the bottom edge.
  const r = pill!.getBoundingClientRect();
  pill!.classList.toggle("away", x > r.left - 30 && x < r.right + 30 && y > r.top - 30);
  const from = pos || { x: x - 60, y: y + 60 };
  const dist = Math.hypot(x - from.x, y - from.y);
  // Hidden tabs throttle timers to ~1s: jump instead of gliding.
  const dur = document.hidden ? 0 : (ms ?? Math.round(Math.min(260, Math.max(dist > 2 ? 90 : 0, dist / 3))));
  if (!pos) {
    cursor.style.transitionDuration = "0ms";
    cursor.style.transform = `translate(${from.x - 3}px,${from.y - 3}px)`;
    void cursor.offsetWidth;
  }
  cursor.classList.add("on");
  cursor.style.transitionDuration = `${dur}ms, 150ms`;
  cursor.style.transform = `translate(${x - 3}px,${y - 3}px)`;
  pos = { x, y };
  if (dur) await sleep(dur);
  shapeAt(x, y);
  if (act === "scroll-up" || act === "scroll-down") {
    // The wheel turns while the page scrolls under the cursor.
    const c = cursor;
    c.classList.add("scroll", act === "scroll-up" ? "up" : "dn");
    setTimeout(() => c.classList.remove("scroll", "up", "dn"), 650);
    return;
  }
  if (act === "down") cursor.classList.add("down");
  else if (act === "up") cursor.classList.remove("down");
  else if (act === "click" || act === "dbl" || act === "right") {
    cursor.classList.add("down");
    ring(x, y, act === "right");
    if (act === "dbl") setTimeout(() => ring(x, y, false), 110);
    setTimeout(() => cursor?.classList.remove("down"), 120);
  }
}

function ring(x: number, y: number, right: boolean): void {
  if (!fx) return;
  const el = document.createElement("div");
  el.className = right ? "ring right" : "ring";
  el.style.left = `${x}px`;
  el.style.top = `${y}px`;
  fx.appendChild(el);
  setTimeout(() => el.remove(), 500);
}

/** Fallback marker for an element the cursor can't reach (a cross-origin frame). */
export function highlight(ref: number): void {
  const el = refs.get(ref) as HTMLElement | null;
  if (!el?.style) return;
  const prev = el.style.outline;
  selfStyled.add(el);
  el.style.outline = `2px solid ${ACCENT}`;
  setTimeout(() => {
    el.style.outline = prev;
    // After the observer has seen the reset.
    queueMicrotask(() => setTimeout(() => selfStyled.delete(el), 0));
  }, 400);
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function nextPaint(): Promise<void> {
  return Promise.race([new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))), sleep(120)]);
}
