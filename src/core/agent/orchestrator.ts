// AgentOrchestrator: the entry point the side panel calls. Routes a request
// to a skill (IntentRouter, no model call), wires the context, and reports
// per-task metrics (LLM calls, time, tokens).

import type { Settings } from "../../shared/settings";
import { LLMGateway } from "../llm/gateway";
import type { Msg } from "../llm/types";
import { ActionExecutor } from "../action/executor";
import { ProfileRepository } from "../memory/profiles";
import { StopError, type AgentContext, type AgentEvent, type ChoiceRequest, type Skill } from "./context";
import { INTENT_QUIZ } from "./prompts";
import { FormQuizSkill } from "./skills/formquiz";
import { GeneralAgentSkill } from "./skills/general";
import { TabBridge } from "./tab-bridge";
import { tr } from "../../shared/i18n";
import { attachmentContext, MAX_FILES, type Attachment } from "../../shared/attachments";

export type Mode = "auto" | "agent" | "quiz";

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
    this.files = [...this.files, ...attachments].slice(-MAX_FILES);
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
    };
    const statsFrom = this.llm.stats.length;
    const t0 = performance.now();
    let summary = "";
    try {
      await bridge.ensureInjected();
      await bridge.overlay("show", tr("FastAgent đang làm việc…", "FastAgent is working…"), tr("Dừng", "Stop"));
      const skill = await this.route(ctx, text, mode);
      // Quiz mode races timers: the cursor still shows each click, but barely waits.
      if (!(skill instanceof GeneralAgentSkill)) exec.cursorMs = 60;
      this.emit({ type: "step", text: skill.name === "formquiz" ? tr("Chế độ quiz/form (nhanh)", "Quiz/form mode (fast)") : tr("Chế độ agent", "Agent mode"), icon: "llm" });
      const res = await skill.run(ctx, text);
      summary = res.summary;
      if (!(skill instanceof GeneralAgentSkill) || res.askedUser) this.emit({ type: "done", summary });
      else this.emit({ type: "done", summary: "" });
      if (skill instanceof GeneralAgentSkill) this.history.push(...skill.transcript);
      else {
        const files = attachmentContext(attachments);
        this.history.push({ role: "user", content: files.text ? `${text}\n\n${files.text}` : text, images: files.images.length ? files.images : undefined }, { role: "assistant", content: summary });
      }
      this.history = this.history.slice(-20);
    } catch (e) {
      if (e instanceof StopError || ctrl.signal.aborted) this.emit({ type: "done", summary: tr("Đã dừng.", "Stopped.") });
      else this.emit({ type: "error", text: String((e as Error).message || e) });
    } finally {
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

  /** IntentRouter: a regex plus one page read decide; no model call. */
  private async route(ctx: AgentContext, text: string, mode: Mode): Promise<Skill> {
    const quiz = new FormQuizSkill();
    if (mode === "quiz") return quiz;
    const general = new GeneralAgentSkill({ history: this.history, quiz: (instr) => quiz.run(ctx, instr || text) });
    if (mode === "agent") return general;
    if (INTENT_QUIZ.test(text)) {
      try {
        const pm = await ctx.bridge.pageModel(await ctx.profiles.get(new URL(await ctx.bridge.url()).hostname.replace(/^www\./, "")));
        if (pm.questions.length > 0 || pm.controls.start != null) return quiz;
      } catch {
        /* fall back to the general agent */
      }
    }
    return general;
  }
}
