// ActionExecutor: runs Commands (Command pattern) on a tab, choosing the
// driver (Strategy): DomDriver first, CdpDriver for trusted input when the
// page ignored synthetic events or the settings ask for it.

import type { Command, CommandResult } from "../../shared/types";
import type { Settings } from "../../shared/settings";
import type { TabBridge } from "../agent/tab-bridge";
import { CdpDriver } from "./cdp-driver";

export interface ExecOptions {
  /** Force trusted input for this command. */
  trusted?: boolean;
  /** The user typed this secret themselves, so it may go into a password field. */
  secretOk?: boolean;
}

export class ActionExecutor {
  readonly cdp = new CdpDriver();
  /** Set when a site needed trusted events: later commands go straight to CDP. */
  preferTrusted = false;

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
    try {
      switch (cmd.do) {
        case "navigate": {
          const url = normalizeUrl(cmd.url);
          if (!url) return { ok: false, error: "Only http(s) addresses can be opened." };
          await chrome.tabs.update(tabId, { url });
          await sleepUntilLoading(tabId);
          await this.bridge.ensureInjected();
          return { ok: true, detail: `opened ${url}` };
        }
        case "back":
          await chrome.tabs.goBack(tabId).catch(() => {});
          await sleepUntilLoading(tabId);
          await this.bridge.ensureInjected();
          return { ok: true, detail: "went back" };
        case "wait":
        case "scroll":
          return (await this.bridge.rpc("exec", { cmd })) as CommandResult;
        case "press":
          if (this.useCdp(opts)) {
            if (cmd.ref != null) await this.bridge.onRef("point", cmd.ref, (ref) => ({ ref, focus: true }));
            await this.cdp.key(tabId, cmd.keys);
            return { ok: true, detail: `pressed ${cmd.keys} (trusted)` };
          }
          if (cmd.ref == null) return (await this.bridge.rpc("exec", { cmd })) as CommandResult;
          break;
      }
      if (!("ref" in cmd) || cmd.ref == null) return { ok: false, error: "Missing ref" };
      void this.bridge.onRef("highlight", cmd.ref, (ref) => ({ ref })).catch(() => {});

      if (this.useCdp(opts) && (cmd.do === "click" || cmd.do === "type" || cmd.do === "dblclick")) {
        return await this.trusted(cmd, opts);
      }
      const { res } = await this.bridge.onRef("exec", cmd.ref, (ref) => ({ cmd: { ...cmd, ref } as Command }));
      if (res.error === "secret-field") {
        if (!opts.secretOk) return { ok: false, error: "This is a password/card/code field. Only a value the user typed in the chat may go there; ask the user." };
        return await this.trusted(cmd, opts, true);
      }
      if (res.needsTrusted && this.settings().cdpMode !== "off" && this.cdp.available()) {
        const r = await this.trusted(cmd, opts);
        if (r.ok) this.preferTrusted = true;
        return r;
      }
      return res;
    } catch (e) {
      return { ok: false, error: String((e as Error).message || e) };
    }
  }

  /** Trusted input through CDP (click at the element's centre, insertText). */
  async trusted(cmd: Command, _opts: ExecOptions = {}, force = false): Promise<CommandResult> {
    if (!("ref" in cmd) || cmd.ref == null) return { ok: false, error: "Missing ref" };
    if (!force && (this.settings().cdpMode === "off" || !this.cdp.available())) return { ok: false, error: "Trusted input is disabled" };
    const tabId = this.bridge.tabId;
    const { res: pt } = await this.bridge.onRef("point", cmd.ref, (ref) => ({ ref, focus: cmd.do === "type" }));
    if (!pt.ok || !pt.point) return { ok: false, error: `Can't locate [${cmd.ref}] for trusted input: ${pt.error}` };
    if (cmd.do === "click" || cmd.do === "check") {
      await this.cdp.click(tabId, pt.point);
      return { ok: true, detail: `clicked [${cmd.ref}] (trusted)` };
    }
    if (cmd.do === "dblclick") {
      await this.cdp.click(tabId, pt.point, 2);
      return { ok: true, detail: `double-clicked [${cmd.ref}] (trusted)` };
    }
    if (cmd.do === "type") {
      await this.cdp.click(tabId, pt.point);
      if (!cmd.append) await this.cdp.selectAllAndDelete(tabId);
      await this.cdp.insertText(tabId, cmd.text);
      if (cmd.submit) await this.cdp.key(tabId, "Enter");
      return { ok: true, detail: `typed (trusted)${cmd.submit ? " + Enter" : ""}` };
    }
    // select / hover: fall back to the DOM driver
    const { res } = await this.bridge.onRef("exec", cmd.ref, (ref) => ({ cmd: { ...cmd, ref } as Command }));
    return res;
  }

  async end(): Promise<void> {
    this.preferTrusted = false;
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
