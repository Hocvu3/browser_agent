// A task started on a new tab (chrome://newtab) or another browser page: the agent sees an empty
// page that says so, and can still navigate the tab to a website.
import { RESTRICTED_NOTE, RestrictedPageError, TabBridge } from "../../src/core/agent/tab-bridge";
import { ActionExecutor } from "../../src/core/action/executor";
import { DEFAULT_SETTINGS } from "../../src/shared/settings";

let tab: { id: number; url: string; title: string; status: string };
let injectable: (url: string) => boolean;

beforeEach(() => {
  tab = { id: 7, url: "chrome://newtab/", title: "New Tab", status: "complete" };
  injectable = (url) => /^https?:/.test(url);
  (globalThis as unknown as { chrome: unknown }).chrome = {
    tabs: {
      get: async () => ({ ...tab }),
      sendMessage: async (_id: number, msg: { method?: string; type?: string }) => {
        if (!injectable(tab.url)) throw new Error("Could not establish connection. Receiving end does not exist.");
        return { ok: true, res: {} };
      },
      update: async (_id: number, p: { url: string }) => {
        tab = { ...tab, url: p.url, title: "Site", status: "complete" };
        return tab;
      },
      goBack: async () => {
        tab = { ...tab, url: "chrome://newtab/", title: "New Tab" };
      },
    },
    scripting: {
      executeScript: async () => {
        if (!injectable(tab.url)) throw new Error("Cannot access a chrome:// URL");
      },
    },
    webNavigation: { getAllFrames: async () => [{ frameId: 0, url: tab.url }] },
  };
});

describe("a browser page (new tab)", () => {
  it("can't be injected: a RestrictedPageError", async () => {
    await expect(new TabBridge(7).ensureInjected()).rejects.toBeInstanceOf(RestrictedPageError);
  });

  it("reads as an empty page that tells the model to navigate", async () => {
    const snap = await new TabBridge(7).snapshot();
    expect(snap.nodes).toEqual([]);
    expect(snap.url).toBe("chrome://newtab/");
    expect(snap.alerts).toEqual([RESTRICTED_NOTE]);
  });

  it("navigate opens a website in that tab", async () => {
    const bridge = new TabBridge(7);
    const exec = new ActionExecutor(bridge, () => ({ ...DEFAULT_SETTINGS, cdpMode: "off" }));
    const r = await exec.run({ do: "navigate", url: "https://console.cloud.google.com/apis/credentials" });
    expect(r.ok).toBe(true);
    expect(tab.url).toBe("https://console.cloud.google.com/apis/credentials");
  });

  it("going back to it is not a failure", async () => {
    tab.url = "https://example.com/";
    const bridge = new TabBridge(7);
    const exec = new ActionExecutor(bridge, () => ({ ...DEFAULT_SETTINGS, cdpMode: "off" }));
    const r = await exec.run({ do: "back" });
    expect(r.ok).toBe(true);
    expect(r.detail).toMatch(/browser page/);
  });
});
