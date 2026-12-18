// On-page activity badge with a Stop button, plus a short highlight of the
// element being acted on. Lives in a closed shadow root so pages can't style it
// and the snapshotter skips it (OVERLAY_ID).

import { OVERLAY_ID, refs, selfStyled } from "./dom";

let host: HTMLElement | null = null;
let label: HTMLElement | null = null;

export function showOverlay(text: string): void {
  if (window !== window.top) return;
  if (!host) {
    host = document.createElement("div");
    host.id = OVERLAY_ID;
    host.style.cssText = "all:initial;position:fixed;z-index:2147483647;right:16px;bottom:16px;";
    const root = host.attachShadow({ mode: "closed" });
    root.innerHTML = `
      <style>
        .b{font:12px/1.2 system-ui,sans-serif;background:#1f1e1c;color:#ecebe6;border-radius:999px;padding:8px 10px 8px 14px;display:flex;gap:10px;align-items:center;box-shadow:0 4px 16px rgba(0,0,0,.3)}
        .d{width:8px;height:8px;border-radius:50%;background:#d97757;animation:p 1s infinite}
        @keyframes p{50%{opacity:.3}}
        button{all:unset;cursor:pointer;background:#c6613f;color:#fff;border-radius:999px;padding:4px 10px;font-weight:600}
      </style>
      <div class="b"><span class="d"></span><span class="t"></span><button>Stop</button></div>`;
    label = root.querySelector(".t");
    root.querySelector("button")!.addEventListener("click", () => {
      chrome.runtime.sendMessage({ __fa_event: "stop" }).catch(() => {});
    });
    document.documentElement.appendChild(host);
  }
  if (label) label.textContent = text;
  host.style.display = "block";
}

export function hideOverlay(): void {
  if (host) host.style.display = "none";
}

export function highlight(ref: number): void {
  const el = refs.get(ref) as HTMLElement | null;
  if (!el?.style) return;
  const prev = el.style.outline;
  selfStyled.add(el);
  el.style.outline = "2px solid #d97757";
  setTimeout(() => {
    el.style.outline = prev;
    // After the observer has seen the reset.
    queueMicrotask(() => setTimeout(() => selfStyled.delete(el), 0));
  }, 400);
}
