// The content script's side of the page hooks (src/entrypoints/page-hooks.ts, in the page's world):
// keeps them on while the agent works here, tells them how to answer the next dialog, hands them a
// file for a chooser the page opens by script, and turns what they report into page events.

import { clean } from "../../shared/util";

/** How long the hooks stay on after the panel last talked to this frame. */
const LEASE_MS = 30_000;
let renewedAt = 0;
const uploaded: string[] = [];

function send(o: Record<string, unknown>): void {
  document.dispatchEvent(new CustomEvent("__fa_hooks_cmd", { detail: JSON.stringify(o) }));
}

/** The agent is working on this page: dialogs are answered without blocking it (renewed on every call). */
export function keepActive(): void {
  const now = Date.now();
  if (now - renewedAt < 3000) return;
  renewedAt = now;
  send({ type: "active", ms: LEASE_MS });
}

/** The agent stopped: the page's dialogs are the user's again. */
export function deactivate(): void {
  renewedAt = 0;
  send({ type: "active", ms: 0 });
}

export function answerNextDialog(accept: boolean, text?: string): void {
  send({ type: "answer", accept, text });
}

/** A file waits for the next file chooser the page opens by script (for a few seconds). */
export function armUpload(files: { name: string; type: string; data: string }[], ms = 4000): void {
  uploaded.length = 0;
  send({ type: "arm", files, ms });
}

export function disarmUpload(): void {
  send({ type: "disarm" });
}

/** Names of the files a chooser took since the upload was armed. */
export function takeUploaded(): string[] {
  return uploaded.splice(0);
}

let pong = false;
/** Whether the page hooks are in this document (they answer a ping at once). */
export function hooksPresent(): boolean {
  pong = false;
  send({ type: "ping" });
  return pong;
}

let listening = false;
/** `onEvent`: a line for the page's events (what the agent reads with the page's changes). */
export function listenToHooks(onEvent: (line: string) => void): void {
  if (listening) return;
  listening = true;
  document.addEventListener("__fa_hook", (e) => {
    let d: { kind?: string; type?: string; message?: string; answered?: string; names?: string[] };
    try {
      d = JSON.parse(String((e as CustomEvent).detail));
    } catch {
      return;
    }
    if (d.kind === "pong") pong = true;
    else if (d.kind === "dialog") onEvent(`page ${d.type} dialog "${clean(d.message || "", 160)}" → answered ${d.answered}`);
    else if (d.kind === "upload" && Array.isArray(d.names)) uploaded.push(...d.names.map(String));
  });
}
