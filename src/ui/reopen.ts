// Reload the panel and come back to where the user was (the same chat, the same view).
// Needed once: a permission granted while the panel is open (nativeMessaging, for other agents)
// only shows its API (chrome.runtime.connectNative) to pages loaded after it.

const KEY = "fa_reopen";
let sessionId = "";
let busy = false;

/** The App tells which chat is open and whether a task runs. */
export function notePanel(state: { sessionId: string; busy: boolean }): void {
  sessionId = state.sessionId;
  busy = state.busy;
}

/** Reload now, unless a task runs (reloading would stop it). Returns whether it reloads. */
export function reloadPanel(view: "chat" | "settings" | "history"): boolean {
  if (busy) return false;
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ view, sessionId }));
  } catch {
    /* without it the panel opens a new chat: still works */
  }
  location.reload();
  return true;
}

/** After a reload: where to go back to (read once). */
export function takeReopen(): { view: "chat" | "settings" | "history"; sessionId: string } | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}
