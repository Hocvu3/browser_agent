// Service worker: deliberately thin. Opens the side panel and relays the
// overlay's Stop button. The agent itself runs in the side panel.

export default defineBackground(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});

  chrome.runtime.onInstalled.addListener((d) => {
    if (d.reason === "install") chrome.runtime.openOptionsPage?.();
  });
});
