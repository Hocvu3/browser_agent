// GeneralAgentSkill: the open-ended agent. The page state is pushed with the
// task (no read tool), actions come in batches, and each step returns only a
// diff. Tool calls run while the model is still streaming.

import type { Command, Modifier } from "../../../shared/types";
import type { Msg, ToolCall, ToolSpec } from "../../llm/types";
import { LLMError } from "../../llm/types";
import { parseJsonLoose } from "../../llm/stream";
import { actionKind, consentFor } from "../../safety/intent";
import { INJECTION_NOTE, looksLikeInjection, userGaveSecret } from "../../safety/policy";
import { normalizeUrl } from "../../action/executor";
import { checkAbort, type AgentContext, type Skill, type SkillResult } from "../context";
import { diff, nodeLine, serialize } from "../observe";
import { GENERAL_SYSTEM } from "../prompts";
import { RestrictedPageError, type MergedSnapshot } from "../tab-bridge";
import { tr } from "../../../shared/i18n";
import { attachmentContext } from "../../../shared/attachments";
import { filesToUpload } from "../upload-files";

const ACTION_SCHEMA = {
  type: "object",
  properties: {
    do: {
      type: "string",
      enum: ["click", "dblclick", "triple_click", "middle_click", "right_click", "hover", "type", "select", "check", "press", "scroll", "zoom", "drag", "upload", "dialog", "wait", "navigate", "back", "forward", "reload"],
    },
    ref: { type: "integer", description: "Element ref from the page state" },
    x: { type: "number", description: "Instead of ref, for canvas/maps/images: x in pixels of the latest screenshot" },
    y: { type: "number", description: "Instead of ref: y in pixels of the latest screenshot" },
    modifiers: { type: "array", items: { type: "string", enum: ["ctrl", "shift", "alt", "meta"] }, description: "click: keys held (multi-select, open in new tab)" },
    text: { type: "string", description: "type: text to enter (empty clears the field); dialog: the answer to the next prompt" },
    submit: { type: "boolean", description: "type: press Enter after typing" },
    value: { type: "string", description: "select: option text" },
    on: { type: "boolean", description: "check: desired state" },
    keys: { type: "string", description: 'press: e.g. "Enter", "Escape", "Ctrl+A", "ArrowDown"' },
    direction: { type: "string", enum: ["up", "down", "left", "right", "top", "bottom", "in", "out"], description: "scroll: with ref, scrolls that list/box; ref without direction brings it into view. zoom: in / out" },
    amount: { type: "integer", description: "scroll: pixels (default: most of a screen); zoom: wheel notches (default 1)" },
    accept: { type: "boolean", description: "dialog: answer the page's next alert / confirm / prompt with OK (true) or Cancel (false)" },
    to_ref: { type: "integer", description: "drag: drop on this element" },
    to_x: { type: "number", description: "drag: drop point x (instead of to_ref)" },
    to_y: { type: "number", description: "drag: drop point y" },
    files: { type: "array", items: { type: "string" }, description: "upload: names of files the user attached in this chat (into a file field, an upload button or a drop zone)" },
    ms: { type: "integer", description: "wait: milliseconds (max 10000)" },
    url: { type: "string", description: "navigate: http(s) URL" },
  },
  required: ["do"],
};

export function generalTools(vision: boolean): ToolSpec[] {
  const t: ToolSpec[] = [
    {
      name: "act",
      description: "Run a batch of browser actions in order. Put every action you can already decide in one call. Returns per-action results and what changed on the page.",
      parameters: { type: "object", properties: { actions: { type: "array", items: ACTION_SCHEMA, minItems: 1 } }, required: ["actions"] },
    },
    {
      name: "answer_quiz",
      description: "Answer / fill every question of a quiz, test, survey or form on the page now (the whole page, also a long form of 100 questions; questions already answered are left as they are), in one fast call. It never presses Next / Check / Submit: move on yourself, then call it again for the next page.",
      parameters: { type: "object", properties: { instruction: { type: "string", description: "How to answer (e.g. user's personal data, 'answer correctly')" } } },
    },
    {
      name: "read_text",
      description: "Read the main text of the page (articles, search results, tables, emails) to summarise, extract or answer questions. The page state only shows short text.",
      parameters: { type: "object", properties: { max_chars: { type: "integer", description: "Default 15000" } } },
    },
    {
      name: "find",
      description: "Find elements or text on the page by words (useful on long pages where the state was truncated). Returns refs you can act on.",
      parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
    },
    {
      name: "open_tab",
      description: "Open a URL in a new tab and work there.",
      parameters: { type: "object", properties: { url: { type: "string" } }, required: ["url"] },
    },
    {
      name: "switch_tab",
      description: "Work in another open tab (ids from list_tabs).",
      parameters: { type: "object", properties: { tab_id: { type: "integer" } }, required: ["tab_id"] },
    },
    { name: "list_tabs", description: "List the open tabs of this window.", parameters: { type: "object", properties: {} } },
    {
      name: "ask_user",
      description:
        "Ask the user. With options (2-6 short choices) the user ticks one (or several if multi) or types another answer, and you get the answer right away and continue: use this whenever you are unsure which of several options the user wants instead of guessing. Without options it ends this turn and the user replies in the chat (login, captcha, missing personal data).",
      parameters: {
        type: "object",
        properties: {
          question: { type: "string" },
          options: { type: "array", items: { type: "string" }, description: "2-6 short, distinct choices. The user can always type another answer." },
          multi: { type: "boolean", description: "Allow ticking several options." },
        },
        required: ["question"],
      },
    },
    {
      name: "finish",
      description: "The task is done (or impossible). Give the user a short summary / the answer.",
      parameters: { type: "object", properties: { summary: { type: "string" } }, required: ["summary"] },
    },
  ];
  if (vision) {
    t.splice(5, 0, {
      name: "screenshot",
      description: "See the visible part of the page as an image (for canvas, images, visual layout). Use only when the text state is not enough.",
      parameters: { type: "object", properties: {} },
    });
  }
  return t;
}

const JSON_PROTOCOL = `

Your model has no native tool calling. Reply with ONLY one JSON object per turn: {"tool": "<name>", "args": {...}}. Tools: act {actions:[...]}, read_text {max_chars}, find {query}, answer_quiz {instruction}, open_tab {url}, switch_tab {tab_id}, list_tabs {}, ask_user {question, options?: [..], multi?: bool}, finish {summary}. Action objects: {"do":"click","ref":12} | {"do":"type","ref":5,"text":"…","submit":false} | {"do":"select","ref":7,"value":"…"} | {"do":"press","keys":"Enter"} | {"do":"scroll","direction":"down"} | {"do":"drag","ref":3,"to_ref":7} | {"do":"upload","ref":9,"files":["cv.pdf"]} | {"do":"triple_click","ref":4} | {"do":"middle_click","ref":4} | {"do":"zoom","ref":6,"direction":"in"} | {"do":"dialog","accept":false} | {"do":"navigate","url":"…"} | {"do":"wait","ms":500}.`;

export interface GeneralOptions {
  history?: Msg[];
  /** Answers the questions on the current screen (answer_quiz tool). */
  quiz?: (instruction: string) => Promise<SkillResult>;
}

interface Outcome {
  content: string;
  end?: SkillResult;
  image?: string;
}

const kindName = (k: "pay" | "delete" | "send") =>
  ({ pay: tr("thanh toán / mua", "pay / buy"), delete: tr("xoá", "delete"), send: tr("gửi / nộp", "send / submit") })[k];

export class GeneralAgentSkill implements Skill {
  readonly name = "general";
  /** Messages of this run (minus page states), for the chat history. */
  transcript: Msg[] = [];
  /** Page pixels per pixel of the latest screenshot (it is sent smaller than the page). */
  private shotScale = 1;
  /** What the page's last confirm / prompt asked (answered Cancel by default). */
  private lastDialog = "";

  constructor(private opts: GeneralOptions = {}) {}

  async run(ctx: AgentContext, instruction: string): Promise<SkillResult> {
    const s = ctx.settings();
    // No screenshot tool for a model that can't take the picture (its provider says so, or it failed with one).
    const [snap0, seesImages] = await Promise.all([ctx.bridge.snapshot(), s.vision ? ctx.llm.acceptsImages() : Promise.resolve(false)]);
    let tools = generalTools(seesImages).filter((t) => t.name !== "answer_quiz" || this.opts.quiz);
    let snap = snap0;
    /** Index of a screenshot message not yet answered by the model (it may be refused). */
    let shotAt = -1;
    let shotDropped = false;
    await ctx.bridge.events();
    let pageText = serialize(snap);
    const warn = looksLikeInjection(pageText) ? `\n${INJECTION_NOTE}` : "";
    let system = GENERAL_SYSTEM;
    // Attached files go with the instruction (and stay in the chat history for later turns).
    const files = attachmentContext(ctx.attachments);
    const said = files.text ? `${instruction}\n\n${files.text}` : instruction;
    const images = files.images.length ? files.images : undefined;
    const tabs = await openTabs(ctx.bridge.tabId);
    const messages: Msg[] = [
      { role: "system", content: system },
      ...(this.opts.history || []),
      { role: "user", content: `${said}\n\n<page>\n${pageText}\n</page>${tabs}${warn}`, images },
    ];
    this.transcript.push({ role: "user", content: said, images });
    let jsonProtocol = false;

    // No step limit: the run ends when the model finishes, asks the user, or the user presses Stop.
    for (let step = 0; ; step++) {
      checkAbort(ctx);
      ctx.emit({ type: "status", text: step === 0 ? tr("Đang đọc trang và suy nghĩ…", "Reading the page and thinking…") : tr("Đang suy nghĩ bước tiếp…", "Thinking about the next step…") });

      const outcomes = new Map<string, Promise<Outcome>>();
      let chain: Promise<unknown> = Promise.resolve();
      let ended: SkillResult | undefined;
      const schedule = (call: ToolCall) => {
        const p = chain.then(async () => {
          if (ended) return { content: "Not run: the turn already ended." } as Outcome;
          const o = await this.handle(ctx, call, () => snap, (n) => (snap = n));
          if (o.end) ended = o.end;
          return o;
        });
        chain = p.catch(() => {});
        outcomes.set(call.id, p);
      };

      let result;
      try {
        result = await ctx.llm.complete(
          // A fresh screenshot is not retried as is on a server error: it is dropped below instead.
          { messages: checkpoint(messages), tools: jsonProtocol ? undefined : tools, maxTokens: 2048, temperature: s.temperature, signal: ctx.signal, retryServer: shotAt < 0 },
          {
            onText: (d) => {
              if (!jsonProtocol) ctx.emit({ type: "assistant_delta", text: d });
            },
            onToolCall: (c) => schedule(c),
          },
        );
        if (shotDropped) ctx.llm.refuseImages();
        shotDropped = false;
        shotAt = -1;
      } catch (e) {
        // The provider refused the screenshot (a 400, or a bare 503 from some): go on without it.
        const kind = e instanceof LLMError ? e.kind : "other";
        if (shotAt >= 0 && !outcomes.size && kind !== "aborted" && kind !== "auth" && kind !== "tools" && !ctx.signal.aborted) {
          const why = String((e as Error).message || e).slice(0, 200);
          messages[shotAt] = { role: "user", content: `The screenshot could not be sent: the provider refused it (${why}). Work from the page text; don't take another screenshot.` };
          tools = tools.filter((t) => t.name !== "screenshot");
          shotAt = -1;
          shotDropped = true;
          ctx.emit({ type: "step", text: tr(`Provider không nhận ảnh chụp màn hình (${why}) → làm tiếp bằng chữ`, `The provider refused the screenshot (${why}) → going on from the text`), icon: "warn", ok: false });
          step--;
          continue;
        }
        if (e instanceof LLMError && e.kind === "tools" && !jsonProtocol) {
          jsonProtocol = true;
          system += JSON_PROTOCOL;
          messages[0] = { role: "system", content: system };
          ctx.emit({ type: "step", text: tr("Model không hỗ trợ tool calling → chuyển sang giao thức JSON", "The model has no tool calling → switched to the JSON protocol"), icon: "warn" });
          step--;
          continue;
        }
        throw e;
      }

      let calls = result.toolCalls;
      if (jsonProtocol) {
        const obj = parseJsonLoose(result.text) as { tool?: string; args?: Record<string, unknown> } | null;
        calls = obj?.tool ? [{ id: `j${step}`, name: obj.tool, args: obj.args || {} }] : [];
        calls.forEach(schedule);
      }
      messages.push({ role: "assistant", content: jsonProtocol ? result.text : result.text, toolCalls: jsonProtocol ? undefined : calls, replay: result.replay });

      if (!calls.length) {
        const text = result.text.trim();
        ctx.emit({ type: "assistant", text });
        this.transcript.push({ role: "assistant", content: text + endNote(snap) });
        return { summary: text };
      }

      const images: string[] = [];
      const parts: string[] = [];
      for (const c of calls) {
        let o: Outcome;
        try {
          o = await outcomes.get(c.id)!;
        } catch (e) {
          o = { content: `Error: ${(e as Error).message}` };
        }
        if (o.image) images.push(o.image);
        if (jsonProtocol) parts.push(`Result of ${c.name}:\n${o.content}`);
        else messages.push({ role: "tool", toolCallId: c.id, name: c.name, content: o.content });
      }
      if (jsonProtocol) messages.push({ role: "user", content: parts.join("\n\n") });
      if (images.length) {
        shotAt = messages.length;
        messages.push({ role: "user", content: SHOT_MSG, images });
      }
      if (ended) {
        // The finish summary is the agent's answer: show it (questions were already shown).
        if (!ended.askedUser) ctx.emit({ type: "assistant", text: ended.summary });
        this.transcript.push({ role: "assistant", content: ended.summary + endNote(snap) });
        return ended;
      }
    }
  }

  private async handle(ctx: AgentContext, call: ToolCall, getSnap: () => MergedSnapshot, setSnap: (s: MergedSnapshot) => void): Promise<Outcome> {
    checkAbort(ctx);
    const args = call.args || {};
    switch (call.name) {
      case "finish": {
        const summary = String(args.summary || "Xong.");
        return { content: "ok", end: { summary } };
      }
      case "ask_user": {
        const q = String(args.question || tr("Bạn muốn tôi làm gì tiếp?", "What should I do next?"));
        const options = Array.isArray(args.options) ? [...new Set(args.options.map((o) => String(o).trim()).filter(Boolean))].slice(0, 8) : [];
        if (options.length >= 2) {
          ctx.emit({ type: "status", text: tr("Chờ bạn chọn…", "Waiting for your choice…") });
          const ans = await ctx.choose({ question: q, options, multi: !!args.multi });
          if (!ans?.length) return { content: "The user skipped this question. Choose the most sensible option yourself, continue, and say which one you chose in the final summary." };
          ctx.emit({ type: "status", text: tr("Đang tiếp tục…", "Continuing…") });
          return { content: `The user answered: ${ans.join("; ")}. Continue the task with this answer.` };
        }
        ctx.emit({ type: "question", text: q });
        return { content: "Question shown to the user.", end: { summary: q, askedUser: true } };
      }
      case "list_tabs": {
        const tabs = await chrome.tabs.query({ currentWindow: true });
        return { content: tabs.map((t) => `${t.id}: ${t.title?.slice(0, 60)} — ${t.url?.slice(0, 80)}${t.id === ctx.bridge.tabId ? " (current)" : ""}`).join("\n") };
      }
      case "open_tab":
      case "switch_tab": {
        let tabId: number;
        if (call.name === "open_tab") {
          const url = normalizeUrl(String(args.url || ""));
          if (!url) return { content: "Error: only http(s) URLs." };
          const tab = await chrome.tabs.create({ url, active: true });
          tabId = tab.id!;
        } else {
          tabId = Number(args.tab_id);
          await chrome.tabs.update(tabId, { active: true });
        }
        ctx.bridge.setTab(tabId);
        await ctx.bridge.ensureInjected().catch((e) => {
          if (!(e instanceof RestrictedPageError)) throw e;
        });
        const snap = await ctx.bridge.snapshot();
        setSnap(snap);
        ctx.emit({ type: "step", text: `${call.name === "open_tab" ? tr("Mở tab", "Opened tab") : tr("Chuyển tab", "Switched to tab")}: ${snap.title}`, icon: "read", ok: true });
        return { content: `<page>\n${serialize(snap)}\n</page>` };
      }
      case "screenshot": {
        // Smaller than Quiz's: image tokens go by pixels, and the page's text is in the state already.
        const { image, w, h, scale } = await ctx.bridge.screenshot(AGENT_SHOT_W);
        // x / y the model reads off the image are turned into page pixels in act.
        this.shotScale = scale;
        ctx.emit({ type: "step", text: tr("Chụp màn hình", "Took a screenshot"), icon: "read", ok: true, image });
        return { content: w ? `Screenshot attached below: ${w}×${h} pixels (x / y in act use the pixels of this image).` : "Screenshot attached below.", image };
      }
      case "answer_quiz": {
        if (!this.opts.quiz) return { content: "answer_quiz is not available here." };
        const r = await this.opts.quiz(String(args.instruction || ""));
        const snap = await ctx.bridge.snapshot();
        const d = diff(getSnap(), snap, await ctx.bridge.events());
        setSnap(snap);
        return { content: `Quiz filler result: ${r.summary}\n\nPage changes:\n${d.text}`, end: r.askedUser ? r : undefined };
      }
      case "act":
        return this.act(ctx, args, getSnap, setSnap);
      case "read_text": {
        const max = Math.min(40_000, Number(args.max_chars) || 15_000);
        const frames = await ctx.bridge.refreshFrames();
        const parts = await Promise.all(frames.map((f) => ctx.bridge.rpc("readText", { maxChars: max }, f).catch(() => null)));
        const text = parts.filter(Boolean).map((p) => p!.text).filter(Boolean).join("\n\n--- frame ---\n").slice(0, max);
        ctx.emit({ type: "step", text: tr(`Đọc nội dung trang (${text.length} ký tự)`, `Read the page text (${text.length} characters)`), icon: "read", ok: true });
        const warn = looksLikeInjection(text) ? `\n${INJECTION_NOTE}` : "";
        return { content: `<page_text>\n${text}\n</page_text>${parts.some((p) => p?.truncated) ? "\n(truncated)" : ""}${warn}` };
      }
      case "find": {
        const q = String(args.query || "");
        const frames = await ctx.bridge.refreshFrames();
        const lines: string[] = [];
        for (const f of frames) {
          const r = await ctx.bridge.rpc("find", { query: q, limit: 20 }, f).catch(() => null);
          for (const n of r?.nodes || []) lines.push(nodeLine({ ...n, g: ctx.bridge.global(f, n.ref), frameId: f }));
        }
        return { content: lines.length ? lines.join("\n") : `Nothing matches "${q}".` };
      }
      default:
        return { content: `Unknown tool ${call.name}.` };
    }
  }

  /** x / y of an action, read off the latest screenshot, in page pixels. */
  private toPage(a: Record<string, unknown>): Record<string, unknown> {
    if (this.shotScale === 1) return a;
    const k = this.shotScale;
    const out = { ...a };
    for (const f of ["x", "y", "to_x", "to_y"]) if (out[f] != null && Number.isFinite(Number(out[f]))) out[f] = Number(out[f]) * k;
    return out;
  }

  /** Run a batch of actions and answer with their results and what changed (also used by the direct MCP tool). */
  async act(ctx: AgentContext, args: Record<string, unknown>, getSnap: () => MergedSnapshot, setSnap: (s: MergedSnapshot) => void): Promise<Outcome> {
    const s = ctx.settings();
    const raw = Array.isArray(args.actions) ? args.actions : args.do ? [args] : [];
    if (!raw.length) return { content: "Error: act needs a non-empty actions array." };
    const lines: string[] = [];
    const prev = getSnap();
    const byRef = new Map(prev.nodes.map((n) => [n.g, n]));
    for (let i = 0; i < raw.length; i++) {
      checkAbort(ctx);
      const cmd = toCommand(this.toPage(raw[i] as Record<string, unknown>));
      if (!cmd) {
        lines.push(`${i + 1}. invalid action ${JSON.stringify(raw[i]).slice(0, 80)}`);
        break;
      }
      const node = "ref" in cmd && cmd.ref != null ? byRef.get(cmd.ref) : undefined;
      // A click at a point: name the element there, so the consent check below still applies.
      const pointName = !node && (cmd.do === "click" || cmd.do === "dblclick" || cmd.do === "triple_click") && cmd.x != null && cmd.y != null ? await ctx.bridge.rpc("nameAt", { x: cmd.x, y: cmd.y }).then((r) => r.name, () => "") : "";
      // Answering OK to the page's "are you sure?" (the one it asked last) is a step like its button.
      const dialog = cmd.do === "dialog" && cmd.accept && this.lastDialog ? { name: this.lastDialog } : undefined;
      const target = dialog || node || (pointName ? { name: pointName } : undefined);
      // Pay / delete / send: do it if the user asked, skip it if they said not to, otherwise ask.
      // (An upload may click its element to open the file chooser: a "Send" button is still a send.)
      const kind = dialog || cmd.do === "click" || cmd.do === "dblclick" || cmd.do === "triple_click" || cmd.do === "upload" || (cmd.do === "press" && /enter/i.test(cmd.keys)) ? actionKind(target?.name) : null;
      if (kind) {
        // Another agent's words are not the user's: it always asks.
        const consent = ctx.external ? "ask" : consentFor(kind, ctx.userMessages.at(-1) || "");
        const act = dialog ? tr(`trả lời OK cho hộp thoại "${target?.name}"`, `answer OK to the dialog "${target?.name}"`) : tr(`bấm "${target?.name}"`, `click "${target?.name}"`);
        const question = ctx.external
          ? tr(`${ctx.external} muốn ${act} (bước ${kindName(kind)}). Cho phép?`, `${ctx.external} wants to ${act} (a ${kindName(kind)} step). Allow it?`)
          : tr(`${act[0].toUpperCase()}${act.slice(1)}? Bạn chưa yêu cầu bước ${kindName(kind)} này.`, `${act[0].toUpperCase()}${act.slice(1)}? You did not ask for this ${kindName(kind)} step.`);
        const ok = consent === "yes" || (consent === "ask" && (await ctx.confirm(question)));
        if (!ok) {
          lines.push(`${i + 1}. ${cmd.do} [${(cmd as { ref?: number }).ref}] "${target?.name}": ${consent === "no" ? "the user's request says not to do this" : "declined by the user"}. Don't retry it.`);
          ctx.emit({ type: "step", text: tr(`Không ${act} (${consent === "no" ? "theo yêu cầu của bạn" : "bạn từ chối"})`, `Did not ${act} (${consent === "no" ? "as you asked" : "you declined"})`), ok: false, icon: "warn" });
          break;
        }
      }
      // Upload: the files come from what the user attached in this chat.
      if (cmd.do === "upload") {
        const names = (raw[i] as { files?: unknown }).files;
        const wanted = Array.isArray(names) ? names.map(String) : typeof names === "string" ? [names] : [];
        const { files, pool } = await filesToUpload(ctx.chatFiles, wanted);
        if (!files.length) {
          lines.push(`${i + 1}. upload: FAILED: no attached file matches ${JSON.stringify(wanted)}. Attached: ${pool.join(", ") || "none — ask the user to attach the file (📎)"}.`);
          break;
        }
        cmd.files = files;
      }
      const secretOk = cmd.do === "type" && node?.secret && !ctx.external ? userGaveSecret(ctx.userMessages, cmd.text) : false;
      // Clicks that change nothing are redone with real input; not for links (a second click opens a second tab).
      const verify = !(node?.role === "link" || node?.href);
      const r = await ctx.exec.run(cmd, { secretOk, verify });
      const label = target?.name ? ` "${target.name.slice(0, 40)}"` : "";
      ctx.emit({ type: "step", text: `${describe(cmd)}${label}${r.ok ? "" : ` — ${r.error}`}`, ok: r.ok, icon: "act" });
      lines.push(`${i + 1}. ${cmd.do}${"ref" in cmd ? ` [${cmd.ref}]` : ""}: ${r.ok ? "ok" : `FAILED: ${r.error}`}${r.detail ? ` (${r.detail})` : ""}`);
      if (!r.ok) {
        if (i < raw.length - 1) lines.push(`(remaining ${raw.length - i - 1} action(s) not run)`);
        break;
      }
      if ((cmd.do === "click" || cmd.do === "press" || cmd.do === "right_click" || cmd.do === "hover" || cmd.do === "drag" || cmd.do === "triple_click" || cmd.do === "middle_click" || cmd.do === "upload") && i < raw.length - 1) {
        const moved = (await ctx.bridge.settle(80, 1500)) < 0;
        // A new page: the refs the rest of the batch names belong to the old one.
        const rest = raw.slice(i + 1) as Record<string, unknown>[];
        if (moved && rest.some((a) => a.ref != null || a.to_ref != null)) {
          lines.push(`(the page changed to a new document: remaining ${rest.length} action(s) not run; act again on the new page state below)`);
          break;
        }
      }
    }
    await ctx.bridge.settle(s.settleMs, 5000);
    const snap = await ctx.bridge.snapshot();
    const d = diff(prev, snap, await ctx.bridge.events());
    setSnap(snap);
    // The page's last "are you sure?": answering it OK next time gets the same consent check as a click.
    const asked = [...d.text.matchAll(/page (?:confirm|prompt) dialog "([^"]*)"/g)].pop();
    if (asked) this.lastDialog = asked[1];
    const warn = looksLikeInjection(d.text) ? `\n${INJECTION_NOTE}` : "";
    return { content: `${lines.join("\n")}\n\n${d.full ? "<page>\n" + d.text + "\n</page>" : "Page changes:\n" + d.text}${warn}` };
  }
}

function toCommand(a: Record<string, unknown>): Command | null {
  const ref = a.ref != null ? Number(a.ref) : undefined;
  const need = (c: Command) => ("ref" in c && (c.ref == null || Number.isNaN(c.ref)) ? null : c);
  const num = (v: unknown) => (v == null || v === "" || Number.isNaN(Number(v)) ? undefined : Number(v));
  const x = num(a.x);
  const y = num(a.y);
  const mods = Array.isArray(a.modifiers) ? (a.modifiers.map((m) => String(m).toLowerCase().replace("control", "ctrl").replace("cmd", "meta")).filter((m) => ["ctrl", "shift", "alt", "meta"].includes(m)) as Modifier[]) : undefined;
  switch (a.do) {
    case "click":
    case "dblclick":
    case "triple_click":
    case "middle_click":
    case "right_click":
    case "hover":
      if (ref == null || Number.isNaN(ref)) return x != null && y != null ? { do: a.do, x, y, modifiers: mods } : null;
      return { do: a.do, ref, modifiers: mods };
    case "zoom": {
      const dir = String(a.direction ?? a.zoom ?? "in").toLowerCase() === "out" ? "out" : "in";
      if (ref != null && !Number.isNaN(ref)) return { do: "zoom", direction: dir, ref, amount: num(a.amount) };
      return x != null && y != null ? { do: "zoom", direction: dir, x, y, amount: num(a.amount) } : null;
    }
    case "dialog":
      return { do: "dialog", accept: a.accept !== false, text: a.text != null ? String(a.text) : undefined };
    case "drag": {
      const to_ref = num(a.to_ref);
      const from = ref != null && !Number.isNaN(ref) ? { ref } : x != null && y != null ? { x, y } : null;
      const to = to_ref != null ? { to_ref } : num(a.to_x) != null && num(a.to_y) != null ? { to_x: num(a.to_x), to_y: num(a.to_y) } : null;
      return from && to ? { do: "drag", ...from, ...to } : null;
    }
    case "upload":
      return need({ do: "upload", ref: ref!, files: [] });
    case "forward":
      return { do: "forward" };
    case "reload":
      return { do: "reload" };
    case "type":
      return need({ do: "type", ref: ref!, text: String(a.text ?? ""), submit: !!a.submit });
    case "select":
      return need({ do: "select", ref: ref!, value: String(a.value ?? a.text ?? "") });
    case "check":
      return need({ do: "check", ref: ref!, on: a.on !== false });
    case "press":
      return { do: "press", keys: String(a.keys || "Enter"), ref };
    case "scroll": {
      const dir = ["up", "down", "left", "right", "top", "bottom"].includes(String(a.direction)) ? (String(a.direction) as "up") : undefined;
      // A ref alone brings it into view; otherwise scroll down by default.
      return { do: "scroll", direction: dir ?? (ref != null ? undefined : "down"), amount: num(a.amount), ref, x, y };
    }
    case "wait":
      return { do: "wait", ms: Number(a.ms) || 500 };
    case "navigate":
      return { do: "navigate", url: String(a.url || "") };
    case "back":
      return { do: "back" };
  }
  return null;
}

function describe(c: Command): string {
  switch (c.do) {
    case "type":
      return tr(`Gõ "${c.text.slice(0, 30)}"`, `Typed "${c.text.slice(0, 30)}"`);
    case "select":
      return tr(`Chọn "${c.value}"`, `Selected "${c.value}"`);
    case "navigate":
      return tr(`Mở ${c.url}`, `Opened ${c.url}`);
    case "press":
      return tr(`Nhấn ${c.keys}`, `Pressed ${c.keys}`);
    case "scroll": {
      if (!c.direction) return tr("Cuộn tới phần tử", "Scrolled into view");
      const vi = { up: "lên", down: "xuống", left: "sang trái", right: "sang phải", top: "lên đầu", bottom: "xuống cuối" }[c.direction];
      return tr(`Cuộn ${vi}${c.ref != null ? " trong khung" : ""}`, `Scrolled ${c.direction}${c.ref != null ? " in the box" : ""}`);
    }
    case "right_click":
      return tr("Chuột phải", "Right-clicked");
    case "dblclick":
      return tr("Nháy đúp", "Double-clicked");
    case "triple_click":
      return tr("Nháy ba lần", "Triple-clicked");
    case "middle_click":
      return tr("Bấm chuột giữa", "Middle-clicked");
    case "zoom":
      return c.direction === "in" ? tr("Phóng to (Ctrl + cuộn)", "Zoomed in (Ctrl + wheel)") : tr("Thu nhỏ (Ctrl + cuộn)", "Zoomed out (Ctrl + wheel)");
    case "dialog":
      return c.accept ? tr(`Hộp thoại tiếp theo: OK${c.text != null ? ` "${c.text.slice(0, 30)}"` : ""}`, `Next dialog: OK${c.text != null ? ` "${c.text.slice(0, 30)}"` : ""}`) : tr("Hộp thoại tiếp theo: Huỷ", "Next dialog: Cancel");
    case "hover":
      return tr("Rê chuột", "Hovered");
    case "drag":
      return tr("Kéo thả", "Dragged");
    case "upload":
      return tr(`Tải lên ${c.files.map((f) => f.name).join(", ")}`, `Uploaded ${c.files.map((f) => f.name).join(", ")}`);
    case "forward":
      return tr("Tiến tới", "Went forward");
    case "reload":
      return tr("Tải lại trang", "Reloaded");
    case "click":
      return `${c.modifiers?.length ? c.modifiers.map((m) => m[0].toUpperCase() + m.slice(1)).join("+") + "+" : ""}Click${c.ref == null && c.x != null ? ` (${Math.round(c.x)}, ${Math.round(c.y!)})` : ""}`;
    case "wait":
      return tr(`Chờ ${c.ms}ms`, `Waited ${c.ms}ms`);
    case "back":
      return tr("Quay lại", "Went back");
    default:
      return c.do;
  }
}

/**
 * The window's other tabs, sent with the task so switching to one needs no list_tabs turn.
 * Empty when this is the only tab.
 */
async function openTabs(current: number): Promise<string> {
  const tabs = await chrome.tabs.query({ currentWindow: true }).catch(() => [] as chrome.tabs.Tab[]);
  const others = tabs.filter((t) => t.id != null && t.id !== current && /^https?:/i.test(t.url || ""));
  if (!others.length) return "";
  const lines = others.slice(0, 12).map((t) => `${t.id}: ${(t.title || "").slice(0, 60)} — ${(t.url || "").slice(0, 80)}`);
  return `\n\n<other_tabs>\n${lines.join("\n")}${others.length > 12 ? `\n… ${others.length - 12} more (list_tabs)` : ""}\n</other_tabs>`;
}

/** Width of the agent's screenshots: enough to see pictures, cheap in tokens. */
export const AGENT_SHOT_W = 768;

export const SHOT_MSG = "Screenshot of the visible page:";

/** Older page text the history may carry before it is shortened (characters). */
export const OLD_PAGES_CHARS = 40_000;
/** Older screenshots the history may carry before they are dropped. */
export const OLD_SHOTS = 2;

/**
 * The history as it is sent. Providers cache a request's beginning when it is the same as last
 * time, so the history only grows at its end: older page states and screenshots stay as they were
 * (cached, so cheap) until they add up past OLD_PAGES_CHARS / OLD_SHOTS. Then they are all shortened
 * at once, in place (compact), and the history grows at its end again: one turn without the
 * cache, instead of every turn (shortening the previous page each turn changed the beginning).
 */
export function checkpoint(messages: Msg[]): Msg[] {
  let lastPage = -1;
  let lastShot = -1;
  messages.forEach((m, i) => {
    if (m.content.includes("<page>")) lastPage = i;
    if (m.content === SHOT_MSG && m.images?.length) lastShot = i;
  });
  let oldChars = 0;
  let oldShots = 0;
  messages.forEach((m, i) => {
    if (i < lastPage) for (const p of m.content.match(/<page>[\s\S]*?<\/page>/g) || []) if (!p.startsWith("<page>(older page")) oldChars += p.length;
    if (i < lastShot && m.content === SHOT_MSG && m.images?.length) oldShots++;
  });
  if (oldChars > OLD_PAGES_CHARS || oldShots > OLD_SHOTS) messages.splice(0, messages.length, ...compact(messages));
  return messages;
}

/**
 * Keep only the newest full page state and the newest screenshot; older ones are replaced by a
 * stub (checkpoint does this, now and then). Every request carries the whole history, so an old screenshot left in would be paid for
 * again on every later turn. Files the user attached are kept.
 */
export function compact(messages: Msg[]): Msg[] {
  let last = -1;
  let lastShot = -1;
  messages.forEach((m, i) => {
    if (m.content.includes("<page>")) last = i;
    if (m.content === SHOT_MSG && m.images?.length) lastShot = i;
  });
  return messages.map((m, i) => {
    if (m.content === SHOT_MSG && i < lastShot) return { role: m.role, content: "(older screenshot omitted)" };
    return i < last && m.content.includes("<page>") ? { ...m, content: m.content.replace(/<page>([\s\S]*?)<\/page>/g, (_, page: string) => `<page>(older page; its refs are gone. What it said: ${pageNote(page)})</page>`) } : m;
  });
}

/** Where the task ended, for the next message in this chat ("go back to that page"): a few tokens. */
function endNote(snap: MergedSnapshot): string {
  return snap.url ? `\n\n(Page at the end: ${snap.title.slice(0, 80)} — ${snap.url.slice(0, 120)})` : "";
}

export const PAGE_NOTE_CHARS = 500;

/**
 * What an older page said, kept so the agent still knows it (a question, a price, a passage), in a
 * few hundred characters: title, headings and text; no element list (its refs are gone anyway),
 * only what was filled in or ticked. Made from the text, the same every turn (cache-friendly).
 */
export function pageNote(page: string): string {
  const out: string[] = [];
  for (const line of page.split("\n")) {
    const t = line.trim();
    if (t.startsWith("Title: ")) out.push(t.slice(7));
    else if (/^#+ /.test(t)) out.push(t.replace(/^#+ /, ""));
    else if (t.startsWith("· ")) out.push(t.slice(2));
    else if (/^\[\d+\] /.test(t) && /\(✓|=/.test(t)) {
      const name = /"([^"]*)"/.exec(t)?.[1];
      const value = /=("(?:[^"\\]|\\.)*")/.exec(t)?.[1];
      if (name || value) out.push(`[${name || ""}${value ? ` = ${value}` : ""}${/✓/.test(t) ? " ✓" : ""}]`);
    }
  }
  const s = out.join(" | ").replace(/\s+/g, " ").trim();
  return s.length > PAGE_NOTE_CHARS ? s.slice(0, PAGE_NOTE_CHARS - 1) + "…" : s || "nothing readable";
}

