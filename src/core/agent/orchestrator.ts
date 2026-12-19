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
import { TabBridge } from "./tab-bridge";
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

  async run(text: string, mode: Mode, tabId: number, attachments: Attachment[] = []): Promise<void> {
    if (this.ctrl) throw new Error("A task is already running.");
    const ctrl = (this.ctrl = new AbortController());
    if (!this.bridge) this.bridge = new TabBridge(tabId);
    else this.bridge.setTab(tabId);
    const bridge = this.bridge;
    const exec = new ActionExecutor(bridge, () => this.settings);
    this.userMessages.push(text);
    // Quiz mode sends its reference files with every press: keep one copy of each.
    this.files = [...this.files.filter((f) => !attachments.some((a) => a.id === f.id)), ...attachments].slice(-MAX_FILES);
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
      userMessages: this.userMessages,
      attachments,
      chatFiles: this.files,
      quizLog: this.quizLog,
    };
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
    let summary = "";
    try {
      this.llm.warm();
      await bridge.ensureInjected();
      const shown = bridge.overlay("show", tr("FastAgent đang làm việc…", "FastAgent is working…"), tr("Dừng", "Stop"));
      // Quiz is against the clock: read the questions while the frame appears.
      if (mode !== "quiz") await shown;
      if (mode === "quiz") {
        // Quiz runs against timers: the cursor still shows each click, but barely waits.
        exec.cursorMs = 60;
        const res = await new FormQuizSkill().run(ctx, text);
        summary = res.summary;
        this.emit({ type: "done", summary, empty: res.empty });
      } else {
        const skill = new GeneralAgentSkill({ history: this.history, quiz: (instr) => new FormQuizSkill().run(ctx, instr || text) });
        const res = await skill.run(ctx, text);
        summary = res.summary;
        this.emit({ type: "done", summary: res.askedUser ? summary : "" });
        this.history.push(...skill.transcript);
        this.history = this.history.slice(-20);
      }
    } catch (e) {
      if (e instanceof StopError || ctrl.signal.aborted) this.emit({ type: "done", summary: tr("Đã dừng.", "Stopped.") });
      else this.emit({ type: "error", text: String((e as Error).message || e) });
    } finally {
      this.llm.waitListeners.delete(onWait);
      await bridge.overlay("hide");
      await exec.end();
      const calls = this.llm.stats.slice(statsFrom);
      this.emit({
        type: "metrics",
        llmCalls: calls.length,
        ms: Math.round(performance.now() - t0),
        tokensIn: calls.reduce((a, c) => a + c.input, 0),
        tokensOut: calls.reduce((a, c) => a + c.output, 0),
        ttftAvg: calls.length ? Math.round(calls.reduce((a, c) => a + c.ttft, 0) / calls.length) : 0,
      });
      this.ctrl = null;
    }
  }
}
