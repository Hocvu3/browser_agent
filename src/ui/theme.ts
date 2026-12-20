// Applies the side panel theme. "auto" follows the colours of the site in the
// active tab (re-checked when the user switches tab or a page finishes
// loading); pages the extension can't read fall back to the OS setting.

import { envelope } from "../shared/messages";
import type { ThemeMode } from "../shared/settings";

type Theme = "dark" | "light";

function apply(t: Theme): void {
  document.documentElement.dataset.theme = t;
}

function osTheme(): Theme {
  return matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

// A panel opened for a specific tab (?tabId=…, as the e2e runner does) follows that tab.
const pinned = Number(new URLSearchParams(location.search).get("tabId")) || 0;

async function siteTheme(): Promise<Theme> {
  try {
    const tab = pinned ? await chrome.tabs.get(pinned) : (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
    if (!tab?.id || !/^https?:|^file:/.test(tab.url || "")) return osTheme();
    const ask = () => chrome.tabs.sendMessage(tab.id!, envelope("theme", {}), { frameId: 0 }) as Promise<{ ok: boolean; res?: { theme: Theme } } | undefined>;
    let r = await ask().catch(() => undefined);
    // FastAgent's script is put into a page only when it is used there: the panel's own tab gets it now.
    if (!r && pinned) {
      await chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [0] }, files: ["content-scripts/content.js"] }).catch(() => {});
      r = await ask().catch(() => undefined);
    }
    return r?.ok && r.res ? r.res.theme : osTheme();
  } catch {
    return osTheme();
  }
}

/** Start following `mode`; returns a function that stops listening. */
export function followTheme(mode: ThemeMode, standalone = false): () => void {
  if (mode !== "auto") {
    apply(mode);
    return () => {};
  }
  if (standalone || !chrome.tabs?.onActivated) {
    apply(osTheme());
    return () => {};
  }
  const refresh = () => void siteTheme().then(apply);
  const onUpdated = (id: number, info: { status?: string }, tab: chrome.tabs.Tab) => {
    if (info.status === "complete" && (pinned ? id === pinned : tab.active)) refresh();
  };
  refresh();
  chrome.tabs.onActivated.addListener(refresh);
  chrome.tabs.onUpdated.addListener(onUpdated);
  const timer = setInterval(refresh, 5000); // sites that switch theme without reloading
  return () => {
    chrome.tabs.onActivated.removeListener(refresh);
    chrome.tabs.onUpdated.removeListener(onUpdated);
    clearInterval(timer);
  };
}
