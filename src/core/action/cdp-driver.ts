// CdpDriver (Strategy: the trusted driver). Uses chrome.debugger to send real
// input events (isTrusted = true) for pages that ignore synthetic ones.
// Attaching shows Chrome's "is debugging this browser" bar; we detach at the
// end of every task.

import type { Modifier, Point } from "../../shared/types";

const modBits = (m: Modifier[] = []) => (m.includes("alt") ? 1 : 0) | (m.includes("ctrl") ? 2 : 0) | (m.includes("meta") ? 4 : 0) | (m.includes("shift") ? 8 : 0);
import { dragPath, HOLD_MS, parseKeys, STEP_MS } from "./dom-driver";

/** Runs in the page on the chooser's input: the files from their data URLs, then input / change. */
const SET_FILES = `function (files) {
  const dt = new DataTransfer();
  for (const f of files) {
    const bin = atob(f.data.slice(f.data.indexOf(",") + 1));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    dt.items.add(new File([bytes], f.name, { type: f.type }));
    if (!this.multiple) break;
  }
  this.files = dt.files;
  this.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
  this.dispatchEvent(new Event("change", { bubbles: true }));
  return [...dt.files].map((f) => f.name);
}`;

export class CdpDriver {
  private attached = new Set<number>();

  available(): boolean {
    return typeof chrome !== "undefined" && !!chrome.debugger;
  }

  private async ensure(tabId: number): Promise<void> {
    if (this.attached.has(tabId)) return;
    await chrome.debugger.attach({ tabId }, "1.3");
    this.attached.add(tabId);
    chrome.debugger.onDetach.addListener((src) => {
      if (src.tabId != null) this.attached.delete(src.tabId);
    });
  }

  private async send(tabId: number, method: string, params: Record<string, unknown> = {}): Promise<unknown> {
    await this.ensure(tabId);
    return chrome.debugger.sendCommand({ tabId }, method, params);
  }

  /** clickCount 2 / 3: a double / triple click (the browser selects a word / a paragraph itself). */
  async click(tabId: number, p: Point, clickCount = 1, mods?: Modifier[], button: "left" | "middle" = "left"): Promise<void> {
    const base = { x: Math.round(p.x), y: Math.round(p.y), button, pointerType: "mouse", modifiers: modBits(mods) };
    const held = button === "middle" ? 4 : 1;
    await this.send(tabId, "Input.dispatchMouseEvent", { ...base, type: "mouseMoved", button: "none" });
    for (let n = 1; n <= clickCount; n++) {
      await this.send(tabId, "Input.dispatchMouseEvent", { ...base, type: "mousePressed", buttons: held, clickCount: n });
      await this.send(tabId, "Input.dispatchMouseEvent", { ...base, type: "mouseReleased", buttons: 0, clickCount: n });
    }
  }

  /** Real mouse move: triggers CSS :hover menus, which synthetic events can't. */
  async move(tabId: number, p: Point): Promise<void> {
    await this.send(tabId, "Input.dispatchMouseEvent", { type: "mouseMoved", x: Math.round(p.x), y: Math.round(p.y), button: "none", pointerType: "mouse" });
  }

  /** Mouse wheel at a point (maps, canvas, boxes that scroll on wheel only); with ctrl: a zoom. */
  async wheel(tabId: number, p: Point, deltaX: number, deltaY: number, mods?: Modifier[]): Promise<void> {
    await this.send(tabId, "Input.dispatchMouseEvent", { type: "mouseWheel", x: Math.round(p.x), y: Math.round(p.y), deltaX, deltaY, pointerType: "mouse", modifiers: modBits(mods) });
  }

  /**
   * Press, hold a moment, move along the way a hand would (dragPath), release: sliders, sortable
   * lists, maps, canvas. `onStep` hears every position (the page cursor follows it).
   */
  async drag(tabId: number, from: Point, to: Point, onStep?: (p: Point, phase: "down" | "drag" | "up") => void): Promise<void> {
    const at = (p: Point) => ({ x: Math.round(p.x), y: Math.round(p.y), pointerType: "mouse" });
    await this.send(tabId, "Input.dispatchMouseEvent", { ...at(from), type: "mouseMoved", button: "none" });
    await this.send(tabId, "Input.dispatchMouseEvent", { ...at(from), type: "mousePressed", button: "left", buttons: 1, clickCount: 1 });
    onStep?.(from, "down");
    await new Promise((r) => setTimeout(r, HOLD_MS));
    for (const p of dragPath(from, to)) {
      await this.send(tabId, "Input.dispatchMouseEvent", { ...at(p), type: "mouseMoved", button: "left", buttons: 1 });
      onStep?.(p, "drag");
      await new Promise((r) => setTimeout(r, STEP_MS));
    }
    await this.send(tabId, "Input.dispatchMouseEvent", { ...at(to), type: "mouseReleased", button: "left", buttons: 0, clickCount: 1 });
    onStep?.(to, "up");
  }

  /**
   * Click with the real mouse, catching the file chooser it opens: instead of the system dialog,
   * the chooser's input gets the files (set in the page from their data, so no path on disk is
   * needed). Answers the names put in, or null when no chooser opened.
   */
  async clickForFiles(tabId: number, p: Point, files: { name: string; type: string; data: string }[], waitMs = 1500): Promise<string[] | null> {
    await this.send(tabId, "Page.enable");
    await this.send(tabId, "Page.setInterceptFileChooserDialog", { enabled: true });
    let onEvent: ((src: chrome.debugger.Debuggee, method: string, params?: object) => void) | null = null;
    try {
      const opened = new Promise<number | null>((resolve) => {
        onEvent = (src, method, params) => {
          if (src.tabId === tabId && method === "Page.fileChooserOpened") resolve((params as { backendNodeId?: number })?.backendNodeId ?? null);
        };
        chrome.debugger.onEvent.addListener(onEvent);
        setTimeout(() => resolve(null), waitMs);
      });
      await this.click(tabId, p);
      const node = await opened;
      if (node == null) return null;
      const { object } = (await this.send(tabId, "DOM.resolveNode", { backendNodeId: node })) as { object: { objectId?: string } };
      if (!object?.objectId) return null;
      const r = (await this.send(tabId, "Runtime.callFunctionOn", {
        objectId: object.objectId,
        functionDeclaration: SET_FILES,
        arguments: [{ value: files }],
        returnByValue: true,
      })) as { result?: { value?: string[] } };
      return r.result?.value || null;
    } finally {
      if (onEvent) chrome.debugger.onEvent.removeListener(onEvent);
      await this.send(tabId, "Page.setInterceptFileChooserDialog", { enabled: false }).catch(() => {});
    }
  }

  async selectAllAndDelete(tabId: number): Promise<void> {
    const mod = navigator.platform.toLowerCase().includes("mac") ? 4 : 2; // meta : ctrl
    await this.send(tabId, "Input.dispatchKeyEvent", { type: "keyDown", key: "a", code: "KeyA", modifiers: mod, windowsVirtualKeyCode: 65 });
    await this.send(tabId, "Input.dispatchKeyEvent", { type: "keyUp", key: "a", code: "KeyA", modifiers: mod, windowsVirtualKeyCode: 65 });
    await this.key(tabId, "Backspace");
  }

  async insertText(tabId: number, text: string): Promise<void> {
    await this.send(tabId, "Input.insertText", { text });
  }

  async key(tabId: number, keys: string): Promise<void> {
    const { key, code, mods } = parseKeys(keys);
    const modifiers = (mods.alt ? 1 : 0) | (mods.ctrl ? 2 : 0) | (mods.meta ? 4 : 0) | (mods.shift ? 8 : 0);
    const common = { key, code: key.length === 1 ? `Key${key.toUpperCase()}` : key, windowsVirtualKeyCode: code, modifiers };
    await this.send(tabId, "Input.dispatchKeyEvent", { ...common, type: "rawKeyDown", ...(key === "Enter" ? { text: "\r" } : {}) });
    if (key === "Enter") await this.send(tabId, "Input.dispatchKeyEvent", { ...common, type: "char", text: "\r" });
    await this.send(tabId, "Input.dispatchKeyEvent", { ...common, type: "keyUp" });
  }

  async screenshot(tabId: number, clip?: { x: number; y: number; width: number; height: number }): Promise<string> {
    const r = (await this.send(tabId, "Page.captureScreenshot", { format: "jpeg", quality: 70, ...(clip ? { clip: { ...clip, scale: 1 } } : {}) })) as { data: string };
    return `data:image/jpeg;base64,${r.data}`;
  }

  async detachAll(): Promise<void> {
    for (const tabId of this.attached) await chrome.debugger.detach({ tabId }).catch(() => {});
    this.attached.clear();
  }
}
