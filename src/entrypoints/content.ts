// Content script: runs in every frame. Answers the side panel's RPC calls
// (snapshot, quiz screen, commands, settle, verify) at DOM speed.

import type { ContentMethod, ContentRpc, RpcEnvelope } from "../shared/messages";
import { buildSnapshot, findNodes, readText } from "../core/perception/snapshot";
import { buildScreen } from "../core/perception/screen";
import { eventBuffer } from "../core/perception/events";
import { elementAt, execCommand, followDrags, pointOf, verify } from "../core/action/dom-driver";
import { cursorAt, cursorFollow, cursorTo, hideOverlay, highlight, overlayShown, peekOverlay, showOverlay } from "../core/perception/overlay";
import { answerNextDialog, deactivate, disarmUpload, hooksPresent, keepActive, listenToHooks, takeUploaded } from "../core/action/hooks-link";
import { accessibleName, cssPath, refs } from "../core/perception/dom";
import { pageTheme } from "../core/perception/theme";

/** Calls that mean the agent is working on this page. */
const WORK = new Set<ContentMethod>(["exec", "snapshot", "screen", "settle", "point", "verify", "cursor", "events", "readText", "find", "hooks", "uploaded"]);

type Handlers = { [M in ContentMethod]: (req: ContentRpc[M]["req"]) => ContentRpc[M]["res"] | Promise<ContentRpc[M]["res"]> };

export default defineContentScript({
  matches: ["<all_urls>"],
  // Not put into every page: the panel injects it (chrome.scripting) into the tab it works on,
  // when it is used there. A page you never use FastAgent on carries none of it (no observer).
  registration: "runtime",
  allFrames: true,
  matchAboutBlank: true,
  runAt: "document_idle",
  main() {
    const w = window as unknown as { __fastagent?: boolean };
    if (w.__fastagent) return;
    w.__fastagent = true;
    eventBuffer.start();
    // The page hooks (page-hooks.js) report dialogs and file choosers here.
    listenToHooks((line) => eventBuffer.push(line));
    // A drag in the top frame moves the cursor with its own pointer events.
    if (window === window.top) followDrags((p, phase) => cursorFollow(p.x, p.y, phase));
    // frameId is only known to the extension side; the panel passes it back.
    let frameId = 0;

    const handlers: Handlers = {
      ping: () => ({ ok: true, url: location.href, top: window === window.top, overlay: overlayShown(), hooks: hooksPresent() }),
      snapshot: (req) => buildSnapshot(frameId, req.maxNodes),
      screen: (req) => buildScreen(frameId, req.maxChars, req.wholePage),
      exec: (req) => {
        eventBuffer.markAction();
        return execCommand(req.cmd, { follow: req.follow });
      },
      verify: (req) => verify(req.ref, req.expect, req.value),
      point: (req) => pointOf(req.ref, req.focus, req.fast),
      settle: async (req) => ({ ok: true, ...(await eventBuffer.settle(req.quietMs, req.timeoutMs)) }),
      selectorOf: (req) => {
        const el = refs.get(req.ref);
        return { selector: el ? cssPath(el) : undefined };
      },
      events: (req) => ({ events: eventBuffer.take(req.clear !== false) }),
      overlay: async (req) => {
        if (req.state === "show") showOverlay(req.label || "FastAgent is working…", req.stop, req.at);
        else if (req.state === "hide") {
          hideOverlay();
          // The agent stopped: the page's dialogs are the user's again.
          deactivate();
        }
        else await peekOverlay(req.state === "peek");
        return { ok: true };
      },
      cursor: async (req) => {
        const x = req.center ? Math.round(innerWidth / 2) : req.x;
        const y = req.center ? Math.round(innerHeight / 2) : req.y;
        await cursorTo(x, y, req.act, req.ms, req.label);
        return { ok: true, at: cursorAt() ?? undefined };
      },
      hooks: (req) => {
        if (req.answer) answerNextDialog(req.answer.accept, req.answer.text);
        if (req.disarm) disarmUpload();
        return { ok: true };
      },
      uploaded: () => ({ names: takeUploaded() }),
      highlight: (req) => {
        highlight(req.ref);
        return { ok: true };
      },
      selection: () => ({ text: String(getSelection() || "").slice(0, 4000) }),
      readText: (req) => readText(req.maxChars),
      find: (req) => ({ nodes: findNodes(req.query, req.limit) }),
      theme: () => ({ theme: pageTheme() }),
      viewport: () => ({ w: innerWidth, h: innerHeight }),
      nameAt: (req) => {
        const el = elementAt(req.x, req.y);
        const btn = el?.closest("button,a,[role=button],[role=link],input,label") || el;
        return { name: btn ? accessibleName(btn).slice(0, 120) : "" };
      },
    };

    chrome.runtime.onMessage.addListener((msg: RpcEnvelope & { frameId?: number }, _sender, sendResponse) => {
      if (!msg || msg.__fa !== true) return false;
      if (typeof msg.frameId === "number") frameId = msg.frameId;
      // The panel is working on this page: dialogs are answered instead of blocking it (a lease, renewed by every call).
      // Not for the panel's own looks (theme, ping), which come while nobody works on the page.
      if (WORK.has(msg.method) || (msg.method === "overlay" && (msg.req as { state?: string })?.state === "show")) keepActive();
      const h = handlers[msg.method] as (req: unknown) => unknown;
      if (!h) return false;
      Promise.resolve()
        .then(() => h(msg.req))
        .then(
          (res) => sendResponse({ ok: true, res }),
          (e) => sendResponse({ ok: false, error: String((e as Error)?.message || e) }),
        );
      return true;
    });
  },
});
