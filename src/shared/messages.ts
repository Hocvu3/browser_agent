// Typed RPC between the side panel and the content scripts (Mediator).
// The side panel talks to each frame directly with chrome.tabs.sendMessage;
// the service worker stays out of the hot path.

import type { Command, CommandResult, FrameSnapshot, Point, SnapNode } from "./types";
import type { FrameScreen } from "../core/perception/screen";

export interface ContentRpc {
  /** hooks: the page hooks (page world) are in this document. */
  ping: { req: {}; res: { ok: true; url: string; top: boolean; overlay: boolean; hooks?: boolean } };
  snapshot: { req: { maxNodes?: number }; res: FrameSnapshot };
  /** Quiz mode: the screen as a person reads it, answer elements inline. */
  screen: { req: { maxChars?: number; wholePage?: boolean }; res: FrameScreen };
  /** follow: the top frame's cursor moves with a drag, event by event. */
  exec: { req: { cmd: Command; follow?: boolean }; res: CommandResult };
  /** Verify that an option / field shows the expected state. */
  verify: { req: { ref: number; expect: "checked" | "value"; value?: string }; res: { ok: boolean; actual?: string } };
  /** fast: a short scroll to it (quiz answers in a row), not the usual glide. */
  point: { req: { ref: number; focus?: boolean; fast?: boolean }; res: { ok: boolean; point?: Point; error?: string } };
  settle: { req: { quietMs?: number; timeoutMs?: number }; res: { ok: true; mutations: number; ms: number } };
  /** Selector for a ref, so a learnt profile can store it. */
  selectorOf: { req: { ref: number }; res: { selector?: string } };
  events: { req: { clear?: boolean }; res: { events: string[] } };
  /** peek / unpeek: hide the frame and cursor for a screenshot, then bring them back. */
  /** show: `at` puts the cursor back where it was (the page reloaded). */
  overlay: { req: { state: "show" | "hide" | "peek" | "unpeek"; label?: string; stop?: string; at?: Point }; res: { ok: true } };
  /** Move the on-page cursor to a top-frame viewport point; resolves once it is there. */
  /** center: glide to the middle of the page (a page scroll) instead of x / y. Answers where the cursor ended. */
  /** label: the file name a "drop" carries. */
  cursor: { req: { x: number; y: number; act?: CursorAct; ms?: number; center?: boolean; label?: string }; res: { ok: true; at?: Point } };
  /** The page hooks (page world): how to answer the next dialog; forget a file waiting for a file chooser. */
  hooks: { req: { answer?: { accept: boolean; text?: string }; disarm?: boolean }; res: { ok: true } };
  /** Files a file chooser took since the last upload was armed (the page opened it by script). */
  uploaded: { req: {}; res: { names: string[] } };
  highlight: { req: { ref: number }; res: { ok: true } };
  selection: { req: {}; res: { text: string } };
  /** Main readable text of the page (articles, results, tables). */
  readText: { req: { maxChars?: number }; res: { text: string; truncated: boolean } };
  /** Find elements whose name/text matches a query (beyond the snapshot cap). */
  find: { req: { query: string; limit?: number }; res: { nodes: SnapNode[] } };
  /** Whether the page looks dark or light (side panel theme "auto"). */
  theme: { req: {}; res: { theme: "dark" | "light" } };
  /** Viewport size in CSS pixels (screenshots are scaled to it, so x/y match). */
  viewport: { req: {}; res: { w: number; h: number } };
  /** Name of the element at a viewport point (consent check for clicks by coordinates). */
  nameAt: { req: { x: number; y: number }; res: { name: string } };
}

export type ContentMethod = keyof ContentRpc;

/**
 * What the page cursor shows: a glide ("move"), a press (click / dbl / triple / right / middle),
 * holding the button ("down" … "up"; "drag" follows a drag step without gliding), a wheel turning
 * (scroll, zoom with Ctrl), or a file carried onto the page ("drop").
 */
export type CursorAct =
  | "move"
  | "click"
  | "dbl"
  | "triple"
  | "right"
  | "middle"
  | "down"
  | "drag"
  | "up"
  | "scroll-up"
  | "scroll-down"
  | "zoom-in"
  | "zoom-out"
  | "drop";

export interface RpcEnvelope<M extends ContentMethod = ContentMethod> {
  __fa: true;
  method: M;
  req: ContentRpc[M]["req"];
}

/** Messages a content script (overlay Stop button) sends to the extension. */
export type RuntimeEvent = { __fa_event: "stop" };

export function envelope<M extends ContentMethod>(method: M, req: ContentRpc[M]["req"]): RpcEnvelope<M> {
  return { __fa: true, method, req };
}
