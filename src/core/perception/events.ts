// EventBuffer (Observer): watches the page all the time at DOM speed and
// keeps a short log of notable changes (dialogs, toasts, URL changes), plus a
// mutation clock used to decide when the page has settled after an action.

import { clean } from "../../shared/util";
import { OVERLAY_ID, selfStyled } from "./dom";

const NOTABLE = /(toast|snackbar|alert|notif|modal|dialog|popup|banner|message|feedback|correct|incorrect|wrong|result|score)/i;

export class EventBuffer {
  private events: string[] = [];
  private lastMutation = performance.now();
  private mutationCount = 0;
  /** Mutation count when the last command started, so the next settle also counts what it changed at once. */
  private actionMark: number | null = null;

  markAction(): void {
    this.actionMark = this.mutationCount;
  }
  private observer: MutationObserver | null = null;
  private lastUrl = location.href;
  /** Nodes that mutate constantly (timers, progress bars, animations) are ignored for settling. */
  private heat = new WeakMap<Node, { n: number; since: number }>();

  private isHot(node: Node): boolean {
    const t = performance.now();
    const h = this.heat.get(node);
    if (!h || t - h.since > 2000) {
      this.heat.set(node, { n: 1, since: t });
      return false;
    }
    h.n++;
    return h.n > 6;
  }

  start(): void {
    if (this.observer) return;
    this.observer = new MutationObserver((records) => {
      let counted = false;
      let n = 0;
      for (const r of records) {
        const target = r.target as Element;
        if (target.nodeType === 1 && (target.id === OVERLAY_ID || target.closest?.(`#${OVERLAY_ID}`))) continue;
        if (r.type === "attributes" && r.attributeName === "style" && selfStyled.has(target)) continue;
        if (r.type === "childList" && [...r.addedNodes, ...r.removedNodes].every((x) => (x as Element).id === OVERLAY_ID)) continue;
        const textOnly = r.type === "childList" && Array.from(r.addedNodes).every((n) => n.nodeType === Node.TEXT_NODE);
        if ((r.type !== "childList" || textOnly) && this.isHot(r.target)) continue;
        counted = true;
        n++;
        if (r.type === "childList") {
          for (const n of r.addedNodes) {
            if (n.nodeType !== 1) continue;
            const el = n as HTMLElement;
            const role = el.getAttribute("role") || "";
            const cls = typeof el.className === "string" ? el.className : "";
            if (/alert|dialog|status|alertdialog/.test(role) || el.localName === "dialog" || NOTABLE.test(cls)) {
              const t = clean(el.innerText, 160);
              if (t) this.push(`appeared ${role || el.localName}: "${t}"`);
            }
          }
        }
      }
      if (counted) {
        this.lastMutation = performance.now();
        this.mutationCount += n;
      }
      if (location.href !== this.lastUrl) {
        this.push(`url changed → ${location.href.slice(0, 120)}`);
        this.lastUrl = location.href;
      }
    });
    this.observer.observe(document.documentElement, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
      attributeFilter: ["aria-checked", "aria-selected", "aria-expanded", "aria-hidden", "disabled", "hidden", "open", "class", "style", "value"],
    });
    addEventListener("popstate", () => this.checkUrl());
    addEventListener("hashchange", () => this.checkUrl());
  }

  private checkUrl(): void {
    if (location.href !== this.lastUrl) {
      this.push(`url changed → ${location.href.slice(0, 120)}`);
      this.lastUrl = location.href;
      this.lastMutation = performance.now();
    }
  }

  push(e: string): void {
    this.events.push(e);
    if (this.events.length > 30) this.events.shift();
  }

  take(clear = true): string[] {
    const out = [...new Set(this.events)];
    if (clear) this.events = [];
    return out;
  }

  /** Resolve when no DOM mutation happened for `quietMs` (or at `timeoutMs`). */
  async settle(quietMs = 200, timeoutMs = 4000): Promise<{ mutations: number; ms: number }> {
    const t0 = performance.now();
    const c0 = this.actionMark ?? this.mutationCount;
    this.actionMark = null;
    // Give the page a tick to start reacting to the action.
    await new Promise((r) => setTimeout(r, Math.min(60, quietMs)));
    while (performance.now() - t0 < timeoutMs) {
      if (performance.now() - this.lastMutation >= quietMs && document.readyState !== "loading") break;
      await new Promise((r) => setTimeout(r, 30));
    }
    return { mutations: this.mutationCount - c0, ms: Math.round(performance.now() - t0) };
  }
}

export const eventBuffer = new EventBuffer();
