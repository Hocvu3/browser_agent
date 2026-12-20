// AgentOrchestrator: the entry point the side panel calls. Runs the mode's skill (Agent: the
// general agent; Quiz: answer the questions on the current screen), wires the context, and
// reports per-task metrics (LLM calls, time, tokens).

import type { Settings } from "../../shared/settings";
import { LLMGateway } from "../llm/gateway";
import { LLMError, type Msg } from "../llm/types";
import { ActionExecutor } from "../action/executor";
import { ProfileRepository } from "../memory/profiles";
import { StopError, type AgentContext, type AgentEvent, type ChoiceRequest, type QuizLog } from "./context";
import { FormQuizSkill } from "./skills/formquiz";
import { GeneralAgentSkill } from "./skills/general";
import { RestrictedPageError, TabBridge, type MergedSnapshot } from "./tab-bridge";
import { serialize } from "./observe";
import { tr } from "../../shared/i18n";
import { MAX_FILES, type Attachment } from "../../shared/attachments";

export type Mode = "agent" | "quiz";

const newCacheKey = () => `fa-${crypto.randomUUID()}`;

function untilStop<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal.aborted) return reject(new StopError());
    const stop = () => reject(new StopError());
    signal.addEventListener("abort", stop, { once: true });
    p.then(
      (v) => {
        signal.removeEventListener("abort", stop);
        resolve(v);
      },
      (e) => {
        signal.removeEventListener("abort", stop);
        reject(e);
      },
    );
  });
}

export class AgentOrchestrator {
  readonly llm: LLMGateway;
  readonly profiles = new ProfileRepository();
  private history: Msg[] = [];
  private userMessages: string[] = [];
  /** Files attached in this chat, newest last (kept in memory only). */
  private files: Attachment[] = [];
  /** One random id per chat: its requests share the provider's cache. */
  private cacheKey = newCacheKey();
  /** Quiz screens answered in this chat (kept in memory only). */
  private quizLog: QuizLog = { host: "", entries: [] };
  private ctrl: AbortController | null = null;
  private bridge: TabBridge | null = null;

  constructor(
    private settings: Settings,
    private emit: (e: AgentEvent) => void,
    private confirm: (text: string) => Promise<boolean>,
    private choose: (req: ChoiceRequest) => Promise<string[] | null>,
  ) {
    this.llm = new LLMGateway(settings);
  }

  updateSettings(s: Settings): void {
    this.settings = s;
    this.llm.updateSettings(s);
  }

  get running(): boolean {
    return !!this.ctrl;
  }

  stop(): void {
    this.ctrl?.abort();
  }

  newChat(): void {
    this.history = [];
    this.userMessages = [];
    this.files = [];
    this.quizLog = { host: "", entries: [] };
    this.cacheKey = newCacheKey();
  }

  /**
   * Get ready for a press that is likely to come (the pointer is on Solve, the note box has
   * focus): open the connection to the model and put our script in the page. No model call.
   */
  prepare(tabId: number): void {
    if (this.ctrl) return;
    this.llm.warm();
    if (!this.bridge) this.bridge = new TabBridge(tabId);
    else this.bridge.setTab(tabId);
    void this.bridge.ensureInjected().catch(() => {});
  }

  /** Model-facing history, saved with the session. */
  getHistory(): Msg[] {
    return this.history;
  }

  /** Continue a saved session. */
  restore(history: Msg[]): void {
    this.history = history.slice(-20);
    this.userMessages = history.filter((m) => m.role === "user").map((m) => m.content);
  }

  /**
   * Run a task. `external`: the name of another agent that asked for it (over MCP); its `signal`
   * stops the run like the Stop button. Resolves with what came of it (for that agent).
   */
  async run(text: string, mode: Mode, tabId: number, attachments: Attachment[] = [], opts: { external?: string; signal?: AbortSignal } = {}): Promise<RunResult> {
    if (this.ctrl) throw new Error(tr("FastAgent đang chạy một task khác.", "FastAgent is busy with another task."));
    const ctrl = (this.ctrl = new AbortController());
    opts.signal?.addEventListener("abort", () => ctrl.abort(), { once: true });
    // Quiz mode sends its reference files with every press: keep one copy of each. Before the
    // context: an upload in this very message must find the files attached to it.
    this.files = [...this.files.filter((f) => !attachments.some((a) => a.id === f.id)), ...attachments].slice(-MAX_FILES);
    const { bridge, exec, ctx } = this.context(tabId, ctrl, attachments, opts.external);
    if (!opts.external) this.userMessages.push(text);
    this.llm.cacheKey = this.cacheKey;
    const statsFrom = this.llm.stats.length;
    const t0 = performance.now();
    // A rate limit or a server error: say why nothing happens for a few seconds.
    const onWait = (ms: number, err: LLMError) => {
      const s = Math.max(1, Math.round(ms / 1000));
      this.emit({
        type: "status",
        text: err.kind === "rate" ? tr(`Provider báo quá giới hạn request, thử lại sau ${s} giây…`, `Rate limited by the provider, retrying in ${s} s…`) : tr(`Lỗi tạm thời từ provider, thử lại sau ${s} giây…`, `Provider error, retrying in ${s} s…`),
      });
    };
    this.llm.waitListeners.add(onWait);
    const out: RunResult = { ok: true, summary: "", llmCalls: 0, tokensIn: 0, tokensOut: 0, ms: 0 };
    try {
      this.llm.warm();
      // A new tab or a chrome:// page: Quiz has nothing to answer there, but the agent can open a site.
      await bridge.ensureInjected().catch((e) => {
        if (mode === "quiz" || !(e instanceof RestrictedPageError)) throw e;
      });
      const shown = bridge.overlay("show", workingLabel(opts.external), tr("Dừng", "Stop"));
      // Quiz is against the clock: read the questions while the frame appears.
      if (mode !== "quiz") await shown;
      if (mode === "quiz") {
        // Quiz runs against timers: the cursor still shows each click, but barely waits.
        exec.cursorMs = 60;
        const res = await new FormQuizSkill().run(ctx, text);
        out.summary = res.summary;
        out.empty = res.empty;
        this.emit({ type: "done", summary: res.summary, empty: res.empty });
      } else {
        const skill = new GeneralAgentSkill({ history: opts.external ? [] : this.history, quiz: (instr) => new FormQuizSkill().run(ctx, instr || text, { wholePage: true }) });
        const res = await skill.run(ctx, text);
        out.summary = res.summary;
        out.askedUser = res.askedUser;
        this.emit({ type: "done", summary: res.askedUser ? res.summary : "" });
        // Another agent's task stays out of the user's own conversation with the model.
        if (!opts.external) {
          this.history.push(...skill.transcript);
          this.history = this.history.slice(-20);
        }
      }
    } catch (e) {
      out.ok = false;
      if (e instanceof StopError || ctrl.signal.aborted) {
        out.summary = tr("Đã dừng.", "Stopped.");
        this.emit({ type: "done", summary: out.summary });
      } else {
        out.summary = String((e as Error).message || e);
        this.emit({ type: "error", text: out.summary });
      }
    } finally {
      this.llm.waitListeners.delete(onWait);
      await bridge.overlay("hide");
      await exec.end();
      const calls = this.llm.stats.slice(statsFrom);
      out.llmCalls = calls.length;
      out.ms = Math.round(performance.now() - t0);
      out.tokensIn = calls.reduce((a, c) => a + c.input, 0);
      out.tokensOut = calls.reduce((a, c) => a + c.output, 0);
      this.emit({
        type: "metrics",
        llmCalls: out.llmCalls,
        ms: out.ms,
        tokensIn: out.tokensIn,
        tokensOut: out.tokensOut,
        ttftAvg: calls.length ? Math.round(calls.reduce((a, c) => a + c.ttft, 0) / calls.length) : 0,
      });
      this.ctrl = null;
    }
    return out;
  }

  /** The tab's bridge, an executor and the context skills work with. */
  private context(tabId: number, ctrl: AbortController, attachments: Attachment[], external?: string) {
    if (!this.bridge) this.bridge = new TabBridge(tabId);
    else this.bridge.setTab(tabId);
    const bridge = this.bridge;
    const exec = new ActionExecutor(bridge, () => this.settings);
    const ctx: AgentContext = {
      bridge,
      exec,
      llm: this.llm,
      profiles: this.profiles,
      settings: () => this.settings,
      emit: this.emit,
      // Questions to the user end with StopError when Stop is pressed while they are open.
      confirm: (t) => untilStop(this.confirm(t), ctrl.signal),
      choose: (r) => untilStop(this.choose(r), ctrl.signal),
      signal: ctrl.signal,
      // Another agent's words are not the user's: they don't count as the user asking for a submit.
      userMessages: external ? [] : this.userMessages,
      attachments,
      chatFiles: this.files,
      quizLog: this.quizLog,
      external,
    };
    return { bridge, exec, ctx };
  }

  /** The page state the direct tools' last call saw, so act answers with what changed. */
  private directSnap: MergedSnapshot | null = null;

  /**
   * Another agent drives the page itself (over MCP): page_state reads it, act runs actions and
   * answers with what changed. No model call. Same guards as the agent (submit / pay ask the user).
   */
  async direct(tool: "page_state" | "act" | "read_text", args: Record<string, unknown>, tabId: number, agent: string, signal?: AbortSignal): Promise<string> {
    if (this.ctrl) throw new Error(tr("FastAgent đang chạy một task khác.", "FastAgent is busy with another task."));
    const ctrl = (this.ctrl = new AbortController());
    signal?.addEventListener("abort", () => ctrl.abort(), { once: true });
    const { bridge, exec, ctx } = this.context(tabId, ctrl, [], agent);
    try {
      // A browser page: page_state says so, and act can still navigate away from it.
      await bridge.ensureInjected().catch((e) => {
        if (!(e instanceof RestrictedPageError)) throw e;
      });
      if (tool === "page_state") {
        const snap = await bridge.snapshot();
        this.directSnap = snap;
        return serialize(snap);
      }
      if (tool === "read_text") {
        const max = Math.min(40_000, Number(args.max_chars) || 15_000);
        const frames = await bridge.refreshFrames();
        const parts = await Promise.all(frames.map((f) => bridge.rpc("readText", { maxChars: max }, f).catch(() => null)));
        const text = parts.filter(Boolean).map((p) => p!.text).filter(Boolean).join("\n\n--- frame ---\n").slice(0, max);
        const url = await bridge.url().catch(() => "");
        return `URL: ${url}\n${text}${parts.some((p) => p?.truncated) ? "\n(truncated)" : ""}`;
      }
      await bridge.overlay("show", workingLabel(agent), tr("Dừng", "Stop"));
      if (!this.directSnap || this.directSnap.url !== (await bridge.url())) this.directSnap = await bridge.snapshot();
      const skill = new GeneralAgentSkill();
      const o = await skill.act(ctx, args, () => this.directSnap!, (n) => (this.directSnap = n));
      return o.content;
    } finally {
      await bridge.overlay("hide");
      await exec.end();
      this.ctrl = null;
    }
  }
}

export interface RunResult {
  ok: boolean;
  summary: string;
  /** The agent stopped to ask the user something (the summary is the question). */
  askedUser?: boolean;
  /** Quiz: no question on the screen. */
  empty?: boolean;
  llmCalls: number;
  tokensIn: number;
  tokensOut: number;
  ms: number;
}

/** The frame's label: who is working on the page. */
function workingLabel(external?: string): string {
  return external ? tr(`${external} đang điều khiển qua FastAgent…`, `${external} is working through FastAgent…`) : tr("FastAgent đang làm việc…", "FastAgent is working…");
}
