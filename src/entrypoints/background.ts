// Service worker: deliberately thin. Opens the side panel and relays the
// overlay's Stop button. The agent itself runs in the side panel.
//
// The panel belongs to the tab it was opened on: it shows on that tab only (another tab shows
// none; going back shows it again, as it was), and it works on that tab (?tabId=). No panel by
// default; the toolbar button (or Alt+Shift+F) opens one for the current tab.

const panelPath = (tabId: number) => `sidepanel.html?tabId=${tabId}`;

export default defineBackground(() => {
  // The button opens a panel for this tab ourselves, instead of Chrome's one panel for all tabs.
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});
  // Off by default: a tab only gets a panel when it is opened there.
  chrome.sidePanel.setOptions({ enabled: false }).catch(() => {});

  chrome.action.onClicked.addListener((tab) => {
    if (tab.id == null) return;
    // Not awaited: open() must run in the click's user gesture; Chrome applies the calls in order.
    void chrome.sidePanel.setOptions({ tabId: tab.id, path: panelPath(tab.id), enabled: true }).catch(() => {});
    chrome.sidePanel.open({ tabId: tab.id }).catch(() => {});
  });

  chrome.runtime.onInstalled.addListener((d) => {
    if (d.reason === "install") chrome.runtime.openOptionsPage?.();
  });
});
