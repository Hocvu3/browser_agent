// TabBridge: the side panel's handle on one tab. Talks to the content script
// in every frame, merges their snapshots and page models, and maps each
// frame-local ref to one global ref the model sees.

import type { ContentMethod, ContentRpc } from "../../shared/messages";
import { envelope } from "../../shared/messages";
import type { FrameSnapshot, PageModel, SiteProfile, SnapNode } from "../../shared/types";
import { sleep } from "../../shared/util";

export interface GlobalNode extends SnapNode {
  g: number;
  frameId: number;
}

export interface MergedSnapshot {
  url: string;
  title: string;
  nodes: GlobalNode[];
  frames: { frameId: number; url: string }[];
  alerts: string[];
  truncated: boolean;
}

const CONTENT_FILE = "content-scripts/content.js";

export class TabBridge {
  private g2l = new Map<number, { frameId: number; ref: number }>();
  private l2g = new Map<string, number>();
  private nextG = 1;
  private frames: number[] = [0];
  /** The working frame shown on the page (label, Stop text), to restore after a navigation or on another tab. */
  private shown: { label?: string; stop?: string } | null = null;

  constructor(public tabId: number) {}

  setTab(tabId: number): void {
    if (tabId === this.tabId) return;
    // The frame follows the agent to the tab it works on.
    if (this.shown) chrome.tabs.sendMessage(this.tabId, { ...envelope("overlay", { state: "hide" }), frameId: 0 }, { frameId: 0 }).catch(() => {});
    this.tabId = tabId;
    this.g2l.clear();
    this.l2g.clear();
    this.nextG = 1;
    this.frames = [0];
  }

  global(frameId: number, ref: number): number {
    const k = `${frameId}:${ref}`;
    let g = this.l2g.get(k);
    if (g == null) {
      g = this.nextG++;
      this.l2g.set(k, g);
      this.g2l.set(g, { frameId, ref });
    }
    return g;
  }

  local(g: number): { frameId: number; ref: number } | undefined {
    return this.g2l.get(g);
  }

  async rpc<M extends ContentMethod>(method: M, req: ContentRpc[M]["req"], frameId = 0, timeoutMs = 10_000): Promise<ContentRpc[M]["res"]> {
    const msg = { ...envelope(method, req), frameId };
    const send = () =>
      Promise.race([
        chrome.tabs.sendMessage(this.tabId, msg, { frameId }) as Promise<{ ok: boolean; res?: ContentRpc[M]["res"]; error?: string } | undefined>,
        sleep(timeoutMs).then(() => {
          throw new Error(`Page did not answer "${method}" in ${timeoutMs}ms`);
        }),
      ]);
    let r: Awaited<ReturnType<typeof send>>;
    try {
      r = await send();
    } catch (e) {
      const m = String((e as Error).message);
      if (/Receiving end does not exist|Could not establish connection|message port closed|back\/forward cache/i.test(m)) {
        await this.ensureInjected(frameId);
        r = await send();
      } else throw e;
    }
    if (!r) throw new Error(`No answer from page for "${method}"`);
    if (!r.ok) throw new Error(r.error || `"${method}" failed in the page`);
    return r.res as ContentRpc[M]["res"];
  }

  /** Wait for the tab to finish loading, then make sure our script is there. */
  async ensureInjected(frameId = 0): Promise<void> {
    await this.waitForLoad(8000);
    try {
      const r = (await chrome.tabs.sendMessage(this.tabId, { ...envelope("ping", {}), frameId }, { frameId })) as { res?: { overlay?: boolean } } | undefined;
      if (frameId === 0 && this.shown && r?.res && !r.res.overlay) void this.overlay("show", this.shown.label, this.shown.stop);
      return;
    } catch {
      /* inject below */
    }
    try {
      await chrome.scripting.executeScript({ target: { tabId: this.tabId, frameIds: [frameId] }, files: [CONTENT_FILE] });
      if (frameId === 0 && this.shown) void this.overlay("show", this.shown.label, this.shown.stop);
    } catch (e) {
      throw new Error(`Can't access this page (${(e as Error).message}). Browser pages (chrome://, Web Store) are off-limits to extensions.`);
    }
  }

  async waitForLoad(timeoutMs = 15_000): Promise<void> {
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) {
      const tab = await chrome.tabs.get(this.tabId).catch(() => null);
      if (!tab) throw new Error("The tab was closed.");
      if (tab.status === "complete") return;
      await sleep(80);
    }
  }

  async url(): Promise<string> {
    const tab = await chrome.tabs.get(this.tabId);
    return tab.pendingUrl || tab.url || "";
  }

  /** Frames worth reading: the top frame plus visible http(s) sub-frames. */
  async refreshFrames(): Promise<number[]> {
    let frames: chrome.webNavigation.GetAllFrameResultDetails[] = [];
    try {
      frames = (await chrome.webNavigation.getAllFrames({ tabId: this.tabId })) || [];
    } catch {
      /* ignore */
    }
    const ids = frames.filter((f) => f.frameId === 0 || /^https?:|^about:blank/.test(f.url)).map((f) => f.frameId);
    this.frames = ids.length ? ids.slice(0, 8) : [0];
    if (!this.frames.includes(0)) this.frames.unshift(0);
    return this.frames;
  }

  async snapshot(maxNodes = 450): Promise<MergedSnapshot> {
    await this.refreshFrames();
    const parts = await Promise.all(
      this.frames.map((f) =>
        this.rpc("snapshot", { maxNodes: f === 0 ? maxNodes : Math.floor(maxNodes / 2) }, f, 6000).catch((e) => {
          if (f === 0) throw e;
          return null;
        }),
      ),
    );
    const top = parts[0] as FrameSnapshot;
    const out: MergedSnapshot = { url: top.url, title: top.title, nodes: [], frames: [], alerts: [], truncated: false };
    parts.forEach((p, i) => {
      if (!p || (i > 0 && !p.nodes.length)) return;
      const frameId = this.frames[i];
      out.frames.push({ frameId, url: p.url });
      out.alerts.push(...(p.alerts || []));
      out.truncated ||= !!p.truncated;
      for (const n of p.nodes) out.nodes.push({ ...n, g: this.global(frameId, n.ref), frameId });
    });
    return out;
  }

  /** Page models of all frames, merged; refs translated to global refs. */
  async pageModel(profile?: SiteProfile | null): Promise<PageModel> {
    await this.refreshFrames();
    const models = (
      await Promise.all(this.frames.map((f) => this.rpc("pageModel", { profile }, f, 8000).catch(() => null)))
    ).map((m, i) => (m ? { ...m, frameId: this.frames[i] } : null));
    const withQ = models.filter((m): m is PageModel => !!m && m.questions.length > 0);
    const primary = withQ[0] || models[0];
    if (!primary) throw new Error("Could not read the page.");
    const multi = withQ.length > 1;
    const questions = (withQ.length ? withQ : [primary]).flatMap((m) =>
      m.questions.map((q) => ({
        ...q,
        qid: multi ? `f${m.frameId}${q.qid}` : q.qid,
        options: q.options?.map((o) => ({ ...o, ref: this.global(m.frameId, o.ref) })),
        inputRef: q.inputRef != null ? this.global(m.frameId, q.inputRef) : undefined,
      })),
    );
    const mapCtl = (m: PageModel) => {
      const c = { ...m.controls, labels: { ...(m.controls.labels || {}) } };
      for (const k of ["next", "submit", "check", "start", "prev"] as const) if (c[k] != null) c[k] = this.global(m.frameId, c[k]!);
      return c;
    };
    // Controls from the frame with questions; else from the top frame.
    let controls = mapCtl(primary);
    const top = models[0];
    if (top && top !== primary && !controls.next && !controls.submit) controls = { ...mapCtl(top), ...controls };
    return {
      ...primary,
      questions,
      controls,
      fingerprint: withQ.map((m) => m.fingerprint).join("") || primary.fingerprint,
      confidence: withQ.length ? Math.min(...withQ.map((m) => m.confidence)) : 0,
    };
  }

  /** Call a per-element RPC on the frame that owns global ref `g`. */
  async onRef<M extends "exec" | "verify" | "point" | "highlight" | "selectorOf">(
    method: M,
    g: number,
    build: (localRef: number) => ContentRpc[M]["req"],
  ): Promise<{ frameId: number; res: ContentRpc[M]["res"] }> {
    const l = this.local(g);
    if (!l) throw new Error(`Unknown element [${g}]. Use a ref from the latest page state.`);
    const res = await this.rpc(method, build(l.ref), l.frameId);
    return { frameId: l.frameId, res };
  }

  /** Wait until the frame's DOM is quiet. Returns how many mutations happened (-1: the page navigated). */
  async settle(quietMs = 200, timeoutMs = 4000, frameId = 0): Promise<number> {
    try {
      return (await this.rpc("settle", { quietMs, timeoutMs }, frameId, timeoutMs + 2000)).mutations;
    } catch {
      // Navigation in progress: wait for the new document.
      await this.ensureInjected(0).catch(() => {});
      return -1;
    }
  }

  async events(): Promise<string[]> {
    const all = await Promise.all(this.frames.map((f) => this.rpc("events", { clear: true }, f, 2000).catch(() => ({ events: [] }))));
    return all.flatMap((e) => e.events);
  }

  async overlay(state: "show" | "hide" | "peek" | "unpeek", label?: string, stop?: string): Promise<void> {
    if (state === "show") this.shown = { label, stop };
    if (state === "hide") this.shown = null;
    await this.rpc("overlay", { state, label, stop }, 0, 2000).catch(() => {});
  }

  /** Glide the page cursor to a point (top-frame viewport pixels) before a mouse action. */
  async cursor(p: { x: number; y: number }, act: "move" | "click" | "dbl" | "right" | "down" | "up" = "move", ms?: number): Promise<void> {
    if (!this.shown) return;
    await this.rpc("cursor", { x: p.x, y: p.y, act, ms }, 0, 3000).catch(() => {});
  }
}
