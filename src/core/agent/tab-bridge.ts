// TabBridge: the side panel's handle on one tab. Talks to the content script
// in every frame, merges their snapshots and quiz screens, and maps each
// frame-local ref to one global ref the model sees.

import type { ContentMethod, ContentRpc, CursorAct } from "../../shared/messages";
import { envelope } from "../../shared/messages";
import type { FrameSnapshot, SnapNode } from "../../shared/types";
import { inlineToken } from "./observe";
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

export interface QuizScreen {
  url: string;
  title: string;
  text: string;
  byRef: Map<number, GlobalNode>;
  /** Answer slots seen (radio groups, fields): roughly how many questions are on screen. */
  slots: number;
  /** Pictures or drawings on screen: a screenshot helps. */
  visual: boolean;
  truncated: boolean;
}

const CONTENT_FILE = "content-scripts/content.js";
const HOOKS_FILE = "page-hooks.js";

/** The tab shows a page extensions may not touch (new tab, chrome://, the Web Store…). */
export class RestrictedPageError extends Error {}

/** What the model reads on such a page: nothing to act on, but it can still open a site there. */
export const RESTRICTED_NOTE =
  "This tab shows a browser page (new tab, chrome://, Web Store…) that extensions cannot read or act on. To work on a website, act with navigate to its URL (it opens in this tab), or open_tab.";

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
      const r = (await chrome.tabs.sendMessage(this.tabId, { ...envelope("ping", {}), frameId }, { frameId })) as { res?: { overlay?: boolean; hooks?: boolean } } | undefined;
      if (frameId === 0 && this.shown && r?.res && !r.res.overlay) void this.overlay("show", this.shown.label, this.shown.stop);
      // The content script can be there without the hooks (the panel's theme check put it in).
      if (r?.res && !r.res.hooks) await this.injectHooks(frameId);
      return;
    } catch {
      /* inject below */
    }
    try {
      await chrome.scripting.executeScript({ target: { tabId: this.tabId, frameIds: [frameId] }, files: [CONTENT_FILE] });
      await this.injectHooks(frameId);
      if (frameId === 0 && this.shown) void this.overlay("show", this.shown.label, this.shown.stop);
    } catch (e) {
      throw new RestrictedPageError(`Can't access this page (${(e as Error).message}). Browser pages (new tab, chrome://, Web Store) are off-limits to extensions: open a website first, or ask the agent to open one.`);
    }
  }

  /** The page hooks live in the page's own world (dialogs, file choosers opened by script). */
  private async injectHooks(frameId: number): Promise<void> {
    await chrome.scripting.executeScript({ target: { tabId: this.tabId, frameIds: [frameId] }, files: [HOOKS_FILE], world: "MAIN", injectImmediately: true }).catch(() => {});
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
    try {
      return await this.readSnapshot(maxNodes);
    } catch (e) {
      if (!(e instanceof RestrictedPageError)) throw e;
      // Nothing to read, but the agent can still go somewhere from here.
      const tab = await chrome.tabs.get(this.tabId).catch(() => null);
      return { url: tab?.url || tab?.pendingUrl || "", title: tab?.title || "", nodes: [], frames: [], alerts: [RESTRICTED_NOTE], truncated: false };
    }
  }

  private async readSnapshot(maxNodes: number): Promise<MergedSnapshot> {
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

  /**
   * Quiz mode's view of the screen, all frames: text in reading order with the answer elements
   * inline as [ref …] (global refs), and those elements by ref.
   */
  async screen(maxChars = 6000, wholePage = false): Promise<QuizScreen> {
    await this.refreshFrames();
    const parts = await Promise.all(this.frames.map((f) => this.rpc("screen", { maxChars, wholePage }, f, 8000).catch((e) => (f === 0 ? Promise.reject(e) : null))));
    const top = parts[0]!;
    const byRef = new Map<number, GlobalNode>();
    const texts: string[] = [];
    let slots = 0;
    let visual = false;
    let truncated = false;
    parts.forEach((p, i) => {
      if (!p || !p.text.trim()) return;
      const frameId = this.frames[i];
      const nodes = p.nodes.map((n) => ({ ...n, g: this.global(frameId, n.ref), frameId }));
      for (const n of nodes) byRef.set(n.g, n);
      const text = p.text.replace(/⟦(\d+)⟧/g, (_, k) => (nodes[Number(k)] ? inlineToken(nodes[Number(k)]) : ""));
      texts.push(i === 0 ? text : `--- frame: ${p.url.slice(0, 80)} ---\n${text}`);
      slots += p.slots;
      visual ||= p.visual;
      truncated ||= p.truncated;
    });
    return { url: top.url, title: top.title, text: texts.join("\n"), byRef, slots, visual, truncated };
  }

  /**
   * The visible part of the page as a JPEG data URL, without our frame and cursor. Kept small
   * (SHOT_MAX_W wide, under SHOT_MAX_CHARS of base64): some providers refuse bigger inline images
   * (NVIDIA's take ~180 KB), and a small one uploads and reads faster. `scale` turns a point on the
   * image into CSS pixels of the page (x_css = x_image × scale); w / h are the image's size.
   */
  async screenshot(maxW = SHOT_MAX_W): Promise<{ image: string; w: number; h: number; scale: number }> {
    const tab = await chrome.tabs.get(this.tabId);
    await this.overlay("peek");
    const shot = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "jpeg", quality: 60 }).finally(() => this.overlay("unpeek"));
    const vp = await this.rpc("viewport", {}).catch(() => null);
    return fitImage(shot, vp?.w, maxW);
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
    if (state === "hide") {
      this.shown = null;
      this.cursorPos = null;
    }
    // A page that reloaded gets its cursor back where it was, so it stays on screen from Start to Stop.
    await this.rpc("overlay", { state, label, stop, at: state === "show" ? (this.cursorPos ?? undefined) : undefined }, 0, 2000).catch(() => {});
  }

  /** Where the page cursor last was (top-frame viewport pixels). */
  private cursorPos: { x: number; y: number } | null = null;

  /** Glide the page cursor to a point (top-frame viewport pixels) before a mouse action; null: the middle of the page. */
  async cursor(p: { x: number; y: number } | null, act: CursorAct = "move", ms?: number, label?: string): Promise<void> {
    if (!this.shown) return;
    const r = await this.rpc("cursor", { x: p?.x ?? 0, y: p?.y ?? 0, act, ms, center: !p, label }, 0, 3000).catch(() => null);
    if (r?.at) this.cursorPos = r.at;
  }

  /** Tell the page hooks of every frame worked on (how to answer the next dialog, forget a waiting file). */
  async hooks(req: ContentRpc["hooks"]["req"]): Promise<void> {
    await Promise.all(this.frames.map((f) => this.rpc("hooks", req, f, 2000).catch(() => {})));
  }
}

/** Widest screenshot sent to a model, in pixels. */
export const SHOT_MAX_W = 1024;
/** Longest screenshot data URL sent to a model (base64 characters). */
export const SHOT_MAX_CHARS = 150_000;

/**
 * Shrink a screenshot to at most SHOT_MAX_W wide and SHOT_MAX_CHARS long: lower JPEG quality
 * first, then a smaller size. `cssW`: the page's width in CSS pixels, for the scale back.
 */
export async function fitImage(dataUrl: string, cssW?: number, maxW = SHOT_MAX_W): Promise<{ image: string; w: number; h: number; scale: number }> {
  try {
    const bmp = await createImageBitmap(await (await fetch(dataUrl)).blob());
    const css = cssW || bmp.width;
    let w = Math.min(maxW, css);
    for (let i = 0; i < 6; i++) {
      const h = Math.round((bmp.height * w) / bmp.width);
      for (const q of [0.7, 0.55, 0.4]) {
        const c = new OffscreenCanvas(w, h);
        c.getContext("2d")!.drawImage(bmp, 0, 0, w, h);
        const out = await blobToDataUrl(await c.convertToBlob({ type: "image/jpeg", quality: q }));
        if (out.length <= SHOT_MAX_CHARS) return { image: out, w, h, scale: css / w };
      }
      w = Math.round(w * 0.75);
    }
  } catch {
    /* fall through */
  }
  return { image: dataUrl, w: cssW || 0, h: 0, scale: 1 };
}

function blobToDataUrl(b: Blob): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(b);
  });
}
