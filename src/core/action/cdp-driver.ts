// CdpDriver (Strategy: the trusted driver). Uses chrome.debugger to send real
// input events (isTrusted = true) for pages that ignore synthetic ones.
// Attaching shows Chrome's "is debugging this browser" bar; we detach at the
// end of every task.

import type { Modifier, Point } from "../../shared/types";

const modBits = (m: Modifier[] = []) => (m.includes("alt") ? 1 : 0) | (m.includes("ctrl") ? 2 : 0) | (m.includes("meta") ? 4 : 0) | (m.includes("shift") ? 8 : 0);
import { parseKeys } from "./dom-driver";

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

  async click(tabId: number, p: Point, clickCount = 1, mods?: Modifier[]): Promise<void> {
    const base = { x: Math.round(p.x), y: Math.round(p.y), button: "left", pointerType: "mouse", modifiers: modBits(mods) };
    await this.send(tabId, "Input.dispatchMouseEvent", { ...base, type: "mouseMoved", button: "none" });
    for (let n = 1; n <= clickCount; n++) {
      await this.send(tabId, "Input.dispatchMouseEvent", { ...base, type: "mousePressed", buttons: 1, clickCount: n });
      await this.send(tabId, "Input.dispatchMouseEvent", { ...base, type: "mouseReleased", buttons: 0, clickCount: n });
    }
  }

  /** Real mouse move: triggers CSS :hover menus, which synthetic events can't. */
  async move(tabId: number, p: Point): Promise<void> {
    await this.send(tabId, "Input.dispatchMouseEvent", { type: "mouseMoved", x: Math.round(p.x), y: Math.round(p.y), button: "none", pointerType: "mouse" });
  }

  /** Mouse wheel at a point (maps, canvas, boxes that scroll on wheel only). */
  async wheel(tabId: number, p: Point, deltaX: number, deltaY: number): Promise<void> {
    await this.send(tabId, "Input.dispatchMouseEvent", { type: "mouseWheel", x: Math.round(p.x), y: Math.round(p.y), deltaX, deltaY, pointerType: "mouse" });
  }

  /** Press, move in steps, release: sliders, sortable lists, maps, canvas drawing. */
  async drag(tabId: number, from: Point, to: Point): Promise<void> {
    const at = (p: Point) => ({ x: Math.round(p.x), y: Math.round(p.y), pointerType: "mouse" });
    await this.send(tabId, "Input.dispatchMouseEvent", { ...at(from), type: "mouseMoved", button: "none" });
    await this.send(tabId, "Input.dispatchMouseEvent", { ...at(from), type: "mousePressed", button: "left", buttons: 1, clickCount: 1 });
    const steps = 10;
    for (let i = 1; i <= steps; i++) {
      const p = { x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps };
      await this.send(tabId, "Input.dispatchMouseEvent", { ...at(p), type: "mouseMoved", button: "left", buttons: 1 });
      await new Promise((r) => setTimeout(r, 16));
    }
    await this.send(tabId, "Input.dispatchMouseEvent", { ...at(to), type: "mouseReleased", button: "left", buttons: 0, clickCount: 1 });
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
