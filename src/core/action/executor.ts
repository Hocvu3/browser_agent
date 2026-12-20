// ActionExecutor: runs Commands (Command pattern) on a tab, choosing the
// driver (Strategy): DomDriver first, CdpDriver for trusted input when the
// page ignored synthetic events or the settings ask for it.

import type { Command, CommandResult, Point } from "../../shared/types";
import type { Settings } from "../../shared/settings";
import { RestrictedPageError, type TabBridge } from "../agent/tab-bridge";
import { CdpDriver } from "./cdp-driver";

export interface ExecOptions {
  /** Force trusted input for this command. */
  trusted?: boolean;
  /** The user typed this secret themselves, so it may go into a password field. */
  secretOk?: boolean;
  /** Check that a click / hover had an effect; if not, redo it with real input (agent mode). */
  verify?: boolean;
}

export class ActionExecutor {
  readonly cdp = new CdpDriver();
  /** Set when a site needed trusted events: later commands go straight to CDP. */
  preferTrusted = false;
  /** The last click that changed nothing on the page; asking for it again means "use the real mouse". */
  private ignored = new Set<string>();
  /** How long the page cursor glides before an action (ms); unset = by distance, up to 260. Quiz mode keeps it short. */
  cursorMs?: number;

  constructor(
    private bridge: TabBridge,
    private settings: () => Settings,
  ) {}

  private useCdp(opts?: ExecOptions): boolean {
    const mode = this.settings().cdpMode;
    if (mode === "off" || !this.cdp.available()) return false;
    return mode === "always" || !!opts?.trusted || this.preferTrusted;
  }

  async run(cmd: Command, opts: ExecOptions = {}): Promise<CommandResult> {
    const tabId = this.bridge.tabId;
    const key = cmdKey(cmd);
    const again = !!key && this.ignored.delete(key);
    try {
      await this.aim(cmd);
      if (again && this.cdpAllowed()) {
        const p = "ref" in cmd && cmd.ref != null ? await this.steadyPoint(cmd.ref) : "x" in cmd && cmd.x != null ? { x: cmd.x, y: cmd.y! } : undefined;
        if (p) {
          const r = await this.trustedAt(cmd, p);
          if (r.ok && (await this.bridge.settle(120, 1500)) !== 0) this.preferTrusted = true;
          return r;
        }
      }
      switch (cmd.do) {
        case "navigate": {
          const url = normalizeUrl(cmd.url);
          if (!url) return { ok: false, error: "Only http(s) addresses can be opened." };
          await chrome.tabs.update(tabId, { url });
          return this.afterLoad(`opened ${url}`);
        }
        case "back":
          await chrome.tabs.goBack(tabId).catch(() => {});
          return this.afterLoad("went back");
        case "forward":
          await chrome.tabs.goForward(tabId).catch(() => {});
          return this.afterLoad("went forward");
        case "reload":
          await chrome.tabs.reload(tabId);
          return this.afterLoad("reloaded");
        case "wait":
          return (await this.bridge.rpc("exec", { cmd })) as CommandResult;
        case "scroll":
          return await this.scroll(cmd);
        case "drag":
          return await this.drag(cmd);
        case "press":
          if (this.useCdp(opts)) {
            if (cmd.ref != null) await this.bridge.onRef("point", cmd.ref, (ref) => ({ ref, focus: true }));
            await this.cdp.key(tabId, cmd.keys);
            return { ok: true, detail: `pressed ${cmd.keys} (trusted)` };
          }
          if (cmd.ref == null) return (await this.bridge.rpc("exec", { cmd })) as CommandResult;
          break;
      }
      // A point instead of an element (canvas, maps, things seen on a screenshot): top frame.
      if (!("ref" in cmd) || cmd.ref == null) {
        if ("x" in cmd && cmd.x != null && cmd.y != null && (cmd.do === "click" || cmd.do === "dblclick" || cmd.do === "right_click" || cmd.do === "hover")) {
          if (this.useCdp(opts) && cmd.do !== "right_click") return await this.trustedAt(cmd, { x: cmd.x, y: cmd.y });
          const res = (await this.bridge.rpc("exec", { cmd })) as CommandResult;
          return res.ok && opts.verify ? await this.retryIfIgnored(cmd, res, 0, () => Promise.resolve({ x: cmd.x!, y: cmd.y! })) : res;
        }
        return { ok: false, error: "Missing ref (or x and y)" };
      }
      const ref = cmd.ref;

      if (this.useCdp(opts) && (cmd.do === "click" || cmd.do === "type" || cmd.do === "dblclick" || cmd.do === "hover")) {
        return await this.trusted(cmd, opts);
      }
      const { frameId, res } = await this.bridge.onRef("exec", ref, (r) => ({ cmd: { ...cmd, ref: r } as Command }));
      if (res.error === "secret-field") {
        if (!opts.secretOk) return { ok: false, error: "This is a password/card/code field. Only a value the user typed in the chat may go there; ask the user." };
        return await this.trusted(cmd, opts, true);
      }
      if (res.needsTrusted && this.cdpAllowed()) {
        const r = await this.trusted(cmd, opts);
        if (r.ok) this.preferTrusted = true;
        return r;
      }
      if (res.ok && opts.verify && (cmd.do === "click" || cmd.do === "dblclick" || cmd.do === "hover")) {
        return await this.retryIfIgnored(cmd, res, frameId, async () => (await this.bridge.onRef("point", ref, (r) => ({ ref: r }))).res.point);
      }
      return res;
    } catch (e) {
      return { ok: false, error: String((e as Error).message || e) };
    }
  }

  private cdpAllowed(): boolean {
    return this.settings().cdpMode !== "off" && this.cdp.available();
  }

  private async afterLoad(detail: string): Promise<CommandResult> {
    await sleepUntilLoading(this.bridge.tabId);
    try {
      await this.bridge.ensureInjected();
    } catch (e) {
      // Back to a new tab or a chrome:// page: that went fine, there is just nothing to read there.
      if (!(e instanceof RestrictedPageError)) throw e;
      return { ok: true, detail: `${detail}; it is a browser page the extension cannot read` };
    }
    return { ok: true, detail };
  }

  /**
   * A synthetic click / hover that changed nothing at all (no DOM change, no navigation) may have
   * been ignored by the page (it checks isTrusted, or the effect is CSS :hover).
   * Hover is harmless to repeat: it is redone with the real mouse at once. A click is not (it may
   * have sent something that just hasn't answered yet), so the model is told, and if it asks for
   * the same click again, that one uses the real mouse.
   */
  private async retryIfIgnored(cmd: Command, res: CommandResult, frameId: number, point: () => Promise<Point | undefined>): Promise<CommandResult> {
    if (!this.cdpAllowed()) return res;
    const mutations = await this.bridge.settle(120, 1200, frameId);
    if (mutations !== 0) return res;
    if (cmd.do !== "hover") {
      if ("ref" in cmd && cmd.ref != null) {
        const v = await this.bridge.onRef("verify", cmd.ref, (r) => ({ ref: r, expect: "checked" as const })).catch(() => null);
        if (v?.res.ok) return res;
      }
      this.ignored.add(cmdKey(cmd));
      return { ...res, detail: `${res.detail ? res.detail + "; " : ""}nothing changed on the page. If something should have happened, repeat this exact action and it will use the real mouse` };
    }
    const p = await point();
    if (!p) return res;
    const r = await this.trustedAt(cmd, p);
    if (r.ok && (await this.bridge.settle(120, 1200, frameId)) > 0) this.preferTrusted = true;
    return { ...r, detail: `${r.detail}: the simulated hover changed nothing` };
  }

  /**
   * Where to press the real mouse on an element: move there first, then measure again. Moving the
   * mouse can close a hover menu elsewhere and shift the layout, and the click would land beside it.
   */
  private async steadyPoint(ref: number, first?: Point): Promise<Point | undefined> {
    const at = async () => (await this.bridge.onRef("point", ref, (r) => ({ ref: r }))).res.point;
    const p = first || (await at());
    if (!p) return undefined;
    await this.cdp.move(this.bridge.tabId, p);
    await new Promise((r) => setTimeout(r, 30));
    const q = (await at()) || p;
    if (Math.hypot(q.x - p.x, q.y - p.y) > 3) await this.bridge.cursor(q, "move", 80);
    return q;
  }

  /**
   * Show the action on the page: the cursor glides to the element (or point) first, the way a
   * person would move the mouse, then the action runs under it. Elements in a cross-origin
   * frame, which the cursor can't locate, get a short outline instead.
   */
  private async aim(cmd: Command): Promise<void> {
    const act =
      cmd.do === "click" || cmd.do === "check" || cmd.do === "type" || cmd.do === "select"
        ? "click"
        : cmd.do === "dblclick"
          ? "dbl"
          : cmd.do === "right_click"
            ? "right"
            : cmd.do === "scroll"
              ? // A wheel turning up or down; bringing an element into view is just a move.
                cmd.direction === "up" || cmd.direction === "top"
                ? "scroll-up"
                : cmd.direction
                  ? "scroll-down"
                  : "move"
              : cmd.do === "hover" || cmd.do === "press"
                ? "move"
                : null;
    if (!act) return;
    if ("x" in cmd && cmd.x != null && cmd.y != null && (!("ref" in cmd) || cmd.ref == null)) return this.bridge.cursor({ x: cmd.x, y: cmd.y }, act, this.cursorMs);
    // The whole page scrolls: the cursor goes to its middle, where a mouse wheel would be.
    if (cmd.do === "scroll" && (!("ref" in cmd) || cmd.ref == null)) return this.bridge.cursor(null, act, this.cursorMs);
    if (!("ref" in cmd) || cmd.ref == null) return;
    const ref = cmd.ref;
    // Quiz answers come in a row: a short scroll to each (the cursor is fast there too).
    const fast = this.cursorMs != null && this.cursorMs <= 80;
    const p = await this.bridge
      .onRef("point", ref, (r) => ({ ref: r, fast }))
      .then((x) => x.res.point)
      .catch(() => undefined);
    if (p && (p.x || p.y)) return this.bridge.cursor(p, act, this.cursorMs);
    void this.bridge.onRef("highlight", ref, (r) => ({ ref: r })).catch(() => {});
  }

  /** Real mouse input at a point. */
  private async trustedAt(cmd: Command, p: Point): Promise<CommandResult> {
    const tabId = this.bridge.tabId;
    const mods = "modifiers" in cmd ? cmd.modifiers : undefined;
    if (cmd.do === "hover") {
      await this.cdp.move(tabId, p);
      return { ok: true, detail: "hovered (trusted)" };
    }
    if (cmd.do === "click" || cmd.do === "dblclick" || cmd.do === "check") {
      await this.cdp.click(tabId, p, cmd.do === "dblclick" ? 2 : 1, mods);
      return { ok: true, detail: `${cmd.do === "dblclick" ? "double-clicked" : "clicked"} (trusted)` };
    }
    return { ok: false, error: `${cmd.do} has no trusted version` };
  }

  /** Trusted input through CDP (click at the element's centre, insertText). */
  async trusted(cmd: Command, _opts: ExecOptions = {}, force = false): Promise<CommandResult> {
    if (!("ref" in cmd) || cmd.ref == null) return { ok: false, error: "Missing ref" };
    if (!force && !this.cdpAllowed()) return { ok: false, error: "Trusted input is disabled" };
    const tabId = this.bridge.tabId;
    const { res: pt } = await this.bridge.onRef("point", cmd.ref, (ref) => ({ ref, focus: cmd.do === "type" }));
    if (!pt.ok || !pt.point) return { ok: false, error: `Can't locate [${cmd.ref}] for trusted input: ${pt.error}` };
    if (cmd.do === "click" || cmd.do === "check" || cmd.do === "dblclick") return this.trustedAt(cmd, (await this.steadyPoint(cmd.ref, pt.point)) || pt.point);
    if (cmd.do === "hover") return this.trustedAt(cmd, pt.point);
    if (cmd.do === "type") {
      await this.cdp.click(tabId, pt.point);
      if (!cmd.append) await this.cdp.selectAllAndDelete(tabId);
      await this.cdp.insertText(tabId, cmd.text);
      if (cmd.submit) await this.cdp.key(tabId, "Enter");
      return { ok: true, detail: `typed (trusted)${cmd.submit ? " + Enter" : ""}` };
    }
    // select and the rest: the DOM driver
    const { res } = await this.bridge.onRef("exec", cmd.ref, (ref) => ({ cmd: { ...cmd, ref } as Command }));
    return res;
  }

  /** Scroll the page, a box (by ref or point), or bring an element into view. */
  private async scroll(cmd: Extract<Command, { do: "scroll" }>): Promise<CommandResult> {
    if (cmd.ref != null) {
      const { res } = await this.bridge.onRef("exec", cmd.ref, (ref) => ({ cmd: { ...cmd, ref } }));
      return res;
    }
    // At a point (canvas, maps, a box seen on a screenshot): a real mouse wheel there, when allowed.
    const dir = cmd.direction;
    if (cmd.x != null && cmd.y != null && dir && dir !== "top" && dir !== "bottom" && this.cdpAllowed()) {
      const d = cmd.amount ?? 400;
      await this.cdp.wheel(this.bridge.tabId, { x: cmd.x, y: cmd.y }, dir === "left" ? -d : dir === "right" ? d : 0, dir === "up" ? -d : dir === "down" ? d : 0);
      return { ok: true, detail: `wheel ${dir} at (${cmd.x}, ${cmd.y}) (trusted)` };
    }
    return (await this.bridge.rpc("exec", { cmd })) as CommandResult;
  }

  /** Drag and drop: synthetic first (same frame), real mouse when the page didn't react. */
  private async drag(cmd: Extract<Command, { do: "drag" }>): Promise<CommandResult> {
    const pointOf = async (ref?: number, x?: number, y?: number): Promise<Point | undefined> =>
      ref != null ? (await this.bridge.onRef("point", ref, (r) => ({ ref: r }))).res.point : x != null && y != null ? { x, y } : undefined;
    let frameId = 0;
    let local: Command = cmd;
    if (cmd.ref != null || cmd.to_ref != null) {
      const a = cmd.ref != null ? this.bridge.local(cmd.ref) : undefined;
      const b = cmd.to_ref != null ? this.bridge.local(cmd.to_ref) : undefined;
      if ((cmd.ref != null && !a) || (cmd.to_ref != null && !b)) return { ok: false, error: "Unknown element: use refs from the latest page state." };
      frameId = (a || b)!.frameId;
      if (a && b && a.frameId !== b.frameId) frameId = -1; // across frames: real mouse only
      else local = { ...cmd, ref: a?.ref, to_ref: b?.ref };
    }
    // HTML5 drag-and-drop is more reliable simulated (real mouse drags need drag interception), so
    // it is tried first even when real input is preferred; only across frames does it go straight to CDP.
    // The cursor presses at the start, then travels with the drag.
    const [from, to] = await Promise.all([pointOf(cmd.ref, cmd.x, cmd.y).catch(() => undefined), pointOf(cmd.to_ref, cmd.to_x, cmd.to_y).catch(() => undefined)]);
    if (from) await this.bridge.cursor(from, "down");
    const travel = to ? this.bridge.cursor(to, "up", 260) : Promise.resolve();
    try {
      if (frameId === -1) return await this.trustedDrag(cmd, pointOf);
      return await this.syntheticDrag(cmd, local, frameId, pointOf);
    } finally {
      await travel;
    }
  }

  private async syntheticDrag(cmd: Extract<Command, { do: "drag" }>, local: Command, frameId: number, pointOf: (ref?: number, x?: number, y?: number) => Promise<Point | undefined>): Promise<CommandResult> {
    const res = (await this.bridge.rpc("exec", { cmd: local }, frameId)) as CommandResult;
    if (!res.ok || !this.cdpAllowed()) return res;
    const mutations = await this.bridge.settle(150, 1500, frameId);
    if (mutations !== 0) return res;
    const r = await this.trustedDrag(cmd, pointOf);
    if (r.ok) this.preferTrusted = true;
    return r;
  }

  private async trustedDrag(cmd: Extract<Command, { do: "drag" }>, pointOf: (ref?: number, x?: number, y?: number) => Promise<Point | undefined>): Promise<CommandResult> {
    if (!this.cdpAllowed()) return { ok: false, error: "Dragging here needs trusted input (Settings → Advanced)." };
    const from = await pointOf(cmd.ref, cmd.x, cmd.y);
    const to = await pointOf(cmd.to_ref, cmd.to_x, cmd.to_y);
    if (!from || !to) return { ok: false, error: "Can't locate the drag start or end." };
    await this.cdp.drag(this.bridge.tabId, from, to);
    return { ok: true, detail: "dragged (trusted)" };
  }

  async end(): Promise<void> {
    this.preferTrusted = false;
    this.ignored.clear();
    await this.cdp.detachAll();
  }
}

export function normalizeUrl(u: string): string {
  const t = String(u || "").trim();
  if (!t) return "";
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(t) ? t : `https://${t}`);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : "";
  } catch {
    return "";
  }
}

async function sleepUntilLoading(tabId: number): Promise<void> {
  // Give Chrome a moment to switch the tab to "loading" before waiting for "complete".
  const t0 = Date.now();
  while (Date.now() - t0 < 600) {
    const t = await chrome.tabs.get(tabId).catch(() => null);
    if (!t || t.status === "loading") return;
    await new Promise((r) => setTimeout(r, 40));
  }
}

/** Identity of a mouse command, to notice the model asking for the same one again. */
function cmdKey(c: Command): string {
  if (c.do !== "click" && c.do !== "dblclick") return "";
  if (c.ref != null) return `${c.do}:${c.ref}`;
  return c.x != null ? `${c.do}@${Math.round(c.x)},${Math.round(c.y ?? 0)}` : "";
}
