// FormQuiz state machine (State pattern). Each state does one thing and
// returns the next state; the page decides the path (auto-advance, Check →
// Continue, Next, Submit), the agent only observes fingerprints.

import { consentFor } from "../../../safety/intent";
import type { PageModel, Question } from "../../../../shared/types";
import { hash, sleep } from "../../../../shared/util";
import { parseJsonLoose } from "../../../llm/stream";
import { checkAbort } from "../../context";
import { serialize } from "../../observe";
import { LEARN_SYSTEM } from "../../prompts";
import { GeneralAgentSkill } from "../general";
import { answerQuestions, fillAnswer, verifyAndRepair, type FillReport } from "./answerer";
import { callsLeft, MAX_CALLS_PER_SCREEN, qKey, saveProfile, type QuizRun } from "./quiz-context";
import { tr } from "../../../../shared/i18n";

export abstract class QuizState {
  abstract readonly name: string;
  abstract run(r: QuizRun): Promise<QuizState | null>;
}

// The quiz is over (as opposed to a feedback / leaderboard / "waiting" screen between questions).
const END_RE = /(kết quả|tổng điểm|điểm của bạn|cảm ơn|đã nộp|đã ghi nhận|hoàn thành bài|xem lại bài|chơi lại|thank you|your score|final score|you scored|game over|quiz (?:is )?(?:complete|over|finished)|submitted|recorded|play again|review answers)/i;
/** How long to wait for the next question on a between-questions screen before calling it done. */
const IDLE_MAX_MS = 120_000;
// A lobby / countdown before the first question ("waiting for the host", "get ready").
const WAITING_RE = /(đang chờ|chờ chủ phòng|chờ giáo viên|chuẩn bị|sẵn sàng|bắt đầu sau|waiting for|get ready|you'?re in|starting in|starts in|lobby|loading)/i;

async function pageSays(r: QuizRun, re: RegExp): Promise<boolean> {
  try {
    const snap = await r.ctx.bridge.snapshot(200);
    return snap.nodes.some((n) => n.kind === "text" && re.test(n.name || ""));
  } catch {
    return false;
  }
}

const looksFinished = (r: QuizRun) => pageSays(r, END_RE);

const RESULT_RE = /(score|điểm|correct|đúng|kết quả|result|thank|cảm ơn|đã ghi nhận|submitted|recorded|hoàn thành|completed|\b\d+\s*\/\s*\d+\b)/i;

/** The screen used up its model calls without moving on: stop instead of spending more. */
function outOfCalls(r: QuizRun): DoneState {
  return new DoneState(
    tr(
      `Dừng: đã gọi model ${MAX_CALLS_PER_SCREEN} lần trên màn hình này mà trang không chuyển sang câu mới. Đã điền ${r.answered} câu. Bạn có thể chuyển sang chế độ Agent để xử lý trang này.`,
      `Stopped: ${MAX_CALLS_PER_SCREEN} model calls on this screen and the page did not move on to new questions. Filled ${r.answered} questions. Switch to Agent mode to handle this page.`,
    ),
  );
}

async function click(r: QuizRun, ref: number): Promise<boolean> {
  const res = await r.ctx.exec.run({ do: "click", ref }, { trusted: !!r.profile?.preferCdp });
  return res.ok;
}

/** Wait until the page fingerprint differs from `fp` (or timeout). */
/**
 * Wait until the page shows different questions. `orEnd`: also stop when the quiz shows its
 * end screen (between-question screens and the result page both have no questions, so the
 * fingerprint alone can't tell them apart).
 */
async function waitForChange(r: QuizRun, fp: string, timeoutMs: number, orEnd = false): Promise<PageModel | null> {
  const t0 = performance.now();
  // A changed page with no question may be mid-transition (faded out, between two screens):
  // take it only once it has stayed the same for a moment.
  let blank: { pm: PageModel; since: number } | null = null;
  for (;;) {
    checkAbort(r.ctx);
    await r.ctx.bridge.settle(r.ctx.settings().settleMs, 3000);
    const pm = await r.ctx.bridge.pageModel(r.profile);
    const now = performance.now();
    if (pm.fingerprint !== fp) {
      if (pm.questions.length) return pm;
      if (blank?.pm.fingerprint !== pm.fingerprint) blank = { pm, since: now };
      else if (now - blank.since >= 600) return pm;
    } else blank = null;
    if (orEnd && (await looksFinished(r))) return pm;
    if (now - t0 > timeoutMs) return blank?.pm ?? null;
    await sleep(150);
  }
}

async function learnControl(r: QuizRun, kind: "next" | "submit" | "check" | "start", g?: number): Promise<void> {
  if (g == null || r.profile?.[kind]) return;
  const l = r.ctx.bridge.local(g);
  if (!l) return;
  const patch = await r.ctx.bridge.rpc("learn", { groups: [], controls: { [kind]: l.ref } }, l.frameId).catch(() => ({}));
  if (Object.keys(patch).length) await saveProfile(r, patch);
}

export class ObserveState extends QuizState {
  readonly name = "observe";
  constructor(private cached?: PageModel) {
    super();
  }

  async run(r: QuizRun): Promise<QuizState | null> {
    const { ctx } = r;
    const pm = this.cached || (await ctx.bridge.pageModel(r.profile));
    r.pm = pm;
    if (pm.questions.length) {
      r.idleSince = undefined;
      const n = (r.seen.get(pm.fingerprint) || 0) + 1;
      r.seen.set(pm.fingerprint, n);
      // New questions on screen: this screen gets its own model-call budget.
      if (n === 1) r.callMark = ctx.llm.stats.length;
      if (n > 4) return new StuckState("the same questions keep coming back");
    }

    if (!pm.questions.length) {
      if (pm.controls.start != null && r.startClicks < 2) {
        r.startClicks++;
        ctx.emit({ type: "step", text: tr(`Bấm "${pm.controls.labels?.start}" để bắt đầu`, `Clicked "${pm.controls.labels?.start}" to start`), icon: "act", ok: true });
        await click(r, pm.controls.start);
        const next = await waitForChange(r, pm.fingerprint, 4000);
        return new ObserveState(next || undefined);
      }
      if (r.answered > 0) {
        if (pm.controls.submit != null && !r.submitted) return new SubmitState(pm.controls.submit, pm.controls.labels?.submit || "Submit");
        if (pm.controls.next != null) {
          // Feedback screen with a Continue / Next button.
          await click(r, pm.controls.next);
          return new ObserveState((await waitForChange(r, pm.fingerprint, 2500)) || undefined);
        }
        if (await looksFinished(r)) return new DoneState(await resultText(r));
        // Between questions (feedback, "waiting for other players", leaderboard, host-paced games):
        // keep waiting for the next question; the user can press Stop at any time.
        r.idleSince ??= Date.now();
        if (Date.now() - r.idleSince > IDLE_MAX_MS) return new DoneState(await resultText(r));
        ctx.emit({ type: "status", text: tr("Đang chờ câu tiếp theo…", "Waiting for the next question…") });
        const next = await waitForChange(r, pm.fingerprint, 10_000, true);
        return new ObserveState(next || undefined);
      }
      if (await pageSays(r, WAITING_RE)) {
        // Lobby before the first question: wait instead of learning the layout.
        r.idleSince ??= Date.now();
        if (Date.now() - r.idleSince <= IDLE_MAX_MS) {
          ctx.emit({ type: "status", text: tr("Đang chờ câu hỏi đầu tiên…", "Waiting for the first question…") });
          return new ObserveState((await waitForChange(r, pm.fingerprint, 10_000)) || undefined);
        }
      }
      if (!r.llmLearned) return new LearnState();
      return new StuckState("no questions found on the page");
    }
    ctx.emit({
      type: "status",
      text: tr(`Trang ${r.pages + 1}: ${pm.questions.length} câu`, `Page ${r.pages + 1}: ${pm.questions.length} questions`) + ` (${pm.extractor}${pm.progress ? `, ${pm.progress}` : ""})`,
    });
    const todo = pm.questions.filter((q) => !q.answered);
    if (todo.length) return new AnswerState(todo);
    return new TransitionState(pm.fingerprint, false);
  }
}

export class AnswerState extends QuizState {
  readonly name = "answer";
  constructor(private qs: Question[]) {
    super();
  }

  async run(r: QuizRun): Promise<QuizState | null> {
    const { ctx } = r;
    const s = ctx.settings();
    if (callsLeft(r) <= 0) return outOfCalls(r);
    ctx.emit({ type: "status", text: tr(`Đang trả lời ${this.qs.length} câu…`, `Answering ${this.qs.length} questions…`) });
    const reports: FillReport[] = [];
    const answers = await answerQuestions(r, this.qs, async (q, a) => {
      const rep = await fillAnswer(r, q, a);
      if (rep.ok) r.filled.add(qKey(q));
      reports.push(rep);
    });
    const missing = this.qs.filter((q) => !answers.some((a) => a.q === q.qid));
    if (missing.length) r.notes.push(tr(`model bỏ qua ${missing.map((q) => q.qid).join(", ")}`, `the model skipped ${missing.map((q) => q.qid).join(", ")}`));

    await ctx.bridge.settle(s.settleMs, 3000);
    const fixed = await verifyAndRepair(r, reports);
    if (fixed > 0 && !r.profile?.preferCdp) await saveProfile(r, { preferCdp: true });
    const ok = reports.filter((x) => x.ok).length;
    r.answered += ok;
    const failed = reports.filter((x) => !x.ok);
    if (failed.length) {
      r.notes.push(tr("không điền được ", "could not fill ") + failed.map((f) => `${f.qid} (${f.error || tr("không xác nhận được", "not confirmed")})`).join(", "));
      if (r.pm?.extractor === "structural" && !r.llmLearned && ok === 0) return new LearnState();
    }
    return new TransitionState(r.pm!.fingerprint, true);
  }
}

export class TransitionState extends QuizState {
  readonly name = "transition";
  constructor(
    private fp: string,
    private acted: boolean,
  ) {
    super();
  }

  async run(r: QuizRun): Promise<QuizState | null> {
    const { ctx } = r;
    // Auto-advance? Give the page a moment to move on by itself. Skip the wait only when this site
    // is known to need a button and this screen has one (some sites mix both kinds of screens).
    const hasButton = !!(r.pm?.controls?.next || r.pm?.controls?.submit || r.pm?.controls?.check);
    const wait = !this.acted ? 0 : r.profile?.autoAdvance === false ? (hasButton ? 0 : 900) : r.profile?.autoAdvance ? 2500 : 900;
    let pm: PageModel | null = wait ? await waitForChange(r, this.fp, wait) : null;
    if (pm) {
      if (pm.questions.length && !r.profile?.autoAdvance) await saveProfile(r, { autoAdvance: true });
      r.pages++;
      return new ObserveState(pm);
    }
    pm = await ctx.bridge.pageModel(r.profile);
    if (pm.fingerprint !== this.fp) {
      r.pages++;
      return new ObserveState(pm);
    }
    r.pm = pm;
    // Questions still open (lazy-loaded below, or a fill that failed once)?
    const open = pm.questions.filter((q) => !q.answered && !r.filled.has(qKey(q)));
    const tries = (r.seen.get(`answer:${pm.fingerprint}`) || 0) + 1;
    if (open.length && tries <= 1) {
      r.seen.set(`answer:${pm.fingerprint}`, tries);
      return new AnswerState(open);
    }

    const c = pm.controls;
    if (c.check != null && !r.checked.has(this.fp)) {
      r.checked.add(this.fp);
      ctx.emit({ type: "step", text: tr(`Bấm "${c.labels?.check}"`, `Clicked "${c.labels?.check}"`), icon: "act", ok: true });
      await click(r, c.check);
      await learnControl(r, "check", c.check);
      const moved = await waitForChange(r, this.fp, r.profile?.needsCheck ? 250 : 1200);
      if (!r.profile?.needsCheck) await saveProfile(r, { needsCheck: true, autoAdvance: false });
      if (moved && moved.questions.length && moved.controls.next == null) {
        r.pages++;
        return new ObserveState(moved);
      }
      // Feedback is shown; a Continue/Next button follows.
      return new TransitionState(moved?.fingerprint || this.fp, false);
    }
    if (c.next != null) {
      ctx.emit({ type: "step", text: tr(`Bấm "${c.labels?.next}"`, `Clicked "${c.labels?.next}"`), icon: "act", ok: true });
      await click(r, c.next);
      const moved = await waitForChange(r, pm.fingerprint, 3000);
      if (moved) {
        if (r.profile?.autoAdvance !== false) await saveProfile(r, { autoAdvance: false });
        await learnControl(r, "next", c.next);
        r.pages++;
        return new ObserveState(moved);
      }
      const events = await ctx.bridge.events();
      return new StuckState(`clicked "${c.labels?.next}" but the page did not change${events.length ? ` (page events: ${events.join("; ")})` : ""}`);
    }
    if (c.submit != null) return new SubmitState(c.submit, c.labels?.submit || "Submit");
    if (pm.questions.length && pm.questions.every((q) => q.answered)) {
      return new DoneState(tr(`Đã điền ${r.answered} câu. Không thấy nút Next/Nộp bài trên trang.`, `Filled ${r.answered} questions. No Next/Submit button on the page.`));
    }
    return new StuckState("no Next / Check / Submit control found");
  }
}

export class SubmitState extends QuizState {
  readonly name = "submit";
  constructor(
    private ref: number,
    private label: string,
  ) {
    super();
  }

  async run(r: QuizRun): Promise<QuizState | null> {
    const { ctx } = r;
    // Submit if the user asked for it, stop if they said not to, otherwise ask.
    const consent = consentFor("submit", ctx.userMessages.at(-1) || "");
    if (consent === "no") return new DoneState(tr(`Đã điền ${r.answered} câu, chưa nộp (theo yêu cầu của bạn).`, `Filled ${r.answered} questions, not submitted (as you asked).`));
    if (consent === "ask") {
      ctx.emit({ type: "status", text: tr("Chờ bạn xác nhận nộp bài…", "Waiting for you to confirm the submission…") });
      const ok = await ctx.confirm(tr(`Đã trả lời ${r.answered} câu. Bấm "${this.label}" để nộp bài?`, `Answered ${r.answered} questions. Click "${this.label}" to submit?`));
      if (!ok) return new DoneState(tr(`Đã điền ${r.answered} câu, chưa nộp (bạn chọn không nộp).`, `Filled ${r.answered} questions, not submitted (you chose not to).`));
    }
    ctx.emit({ type: "step", text: tr(`Bấm "${this.label}"`, `Clicked "${this.label}"`), icon: "act", ok: true });
    const before = r.pm!.fingerprint;
    await click(r, this.ref);
    await learnControl(r, "submit", this.ref);
    r.submitted = true;
    // Confirmation dialogs ("Submit all and finish?", "Bạn chắc chắn nộp bài?")
    let lastRef = this.ref;
    for (let i = 0; i < 2; i++) {
      await ctx.bridge.settle(ctx.settings().settleMs, 3000);
      const cur = await ctx.bridge.pageModel(r.profile);
      if (cur.questions.length && cur.fingerprint !== before) return new ObserveState(cur); // multi-section form
      if (cur.controls.submit != null && cur.controls.submit !== lastRef) {
        lastRef = cur.controls.submit;
        ctx.emit({ type: "step", text: tr(`Xác nhận "${cur.controls.labels?.submit}"`, `Confirmed "${cur.controls.labels?.submit}"`), icon: "act", ok: true });
        await click(r, cur.controls.submit);
        continue;
      }
      break;
    }
    await ctx.bridge.settle(300, 5000);
    return new DoneState(await resultText(r));
  }
}

export class LearnState extends QuizState {
  readonly name = "learn";

  async run(r: QuizRun): Promise<QuizState | null> {
    const { ctx } = r;
    if (callsLeft(r) <= 0) return outOfCalls(r);
    r.llmLearned = true;
    ctx.emit({ type: "status", text: tr("Layout lạ → nhờ model nhận diện cấu trúc (1 lần, sẽ được lưu cho site này)…", "Unknown layout → asking the model to map it (once; saved for this site)…") });
    const snap = await ctx.bridge.snapshot();
    const res = await ctx.llm.complete(
      { messages: [{ role: "system", content: LEARN_SYSTEM }, { role: "user", content: serialize(snap) }], maxTokens: 2000, temperature: 0, signal: ctx.signal },
    );
    const j = parseJsonLoose(res.text) as {
      is_quiz?: boolean;
      questions?: { text_ref?: number | null; text?: string; option_refs?: number[]; input_ref?: number | null; kind?: string }[];
      next_ref?: number | null;
      submit_ref?: number | null;
      check_ref?: number | null;
      start_ref?: number | null;
    } | null;
    if (!j?.is_quiz) {
      if (j && j.start_ref != null && r.startClicks < 2) {
        r.startClicks++;
        await click(r, j.start_ref);
        return new ObserveState(await waitForChange(r, "", 3000) || undefined);
      }
      return new StuckState("the page doesn't look like a quiz or form");
    }
    const byG = new Map(snap.nodes.map((n) => [n.g, n]));
    const questions: Question[] = (j.questions || [])
      .map((q, i): Question | null => {
        const opts = (q.option_refs || []).filter((g) => byG.has(g));
        const input = q.input_ref != null && byG.has(q.input_ref) ? q.input_ref : undefined;
        if (!opts.length && input == null) return null;
        const kind = (["single", "multi", "text", "textarea", "dropdown"].includes(q.kind || "") ? q.kind : opts.length ? "single" : "text") as Question["kind"];
        return {
          qid: `q${i + 1}`,
          text: q.text || (q.text_ref != null ? byG.get(q.text_ref)?.name : "") || "(question)",
          kind,
          options: opts.length ? opts.map((g) => ({ ref: g, label: byG.get(g)?.name || "", selected: !!byG.get(g)?.checked })) : undefined,
          inputRef: input,
          answered: opts.some((g) => byG.get(g)?.checked) || (input != null && !!byG.get(input)?.value),
          source: "llm",
        };
      })
      .filter((q): q is Question => !!q);
    if (!questions.length) return new StuckState("the model found no answerable questions");

    // Teach the profile (selectors) so the next pages need no model call.
    const firstOpt = questions.find((q) => q.options?.length)?.options?.[0]?.ref;
    const frame = firstOpt != null ? ctx.bridge.local(firstOpt)?.frameId : undefined;
    if (frame != null) {
      const loc = (g?: number | null) => (g != null ? ctx.bridge.local(g)?.ref : undefined);
      const groups = (j.questions || [])
        .map((q) => ({ optionRefs: (q.option_refs || []).map((g) => loc(g)).filter((x): x is number => x != null), textRef: loc(q.text_ref) }))
        .filter((g) => g.optionRefs.length);
      const controls = { next: loc(j.next_ref), submit: loc(j.submit_ref), check: loc(j.check_ref), start: loc(j.start_ref) };
      const patch = await ctx.bridge.rpc("learn", { groups, controls }, frame).catch(() => ({}));
      if (Object.keys(patch).length) {
        await saveProfile(r, patch);
        ctx.emit({ type: "step", text: tr(`Đã học layout của ${r.host} (lần sau không cần gọi model để nhận diện)`, `Learnt the layout of ${r.host} (no model call needed next time)`), icon: "llm", ok: true });
      }
    }
    const pm: PageModel = {
      frameId: frame ?? 0,
      url: snap.url,
      title: snap.title,
      questions,
      controls: {
        next: j.next_ref ?? undefined,
        submit: j.submit_ref ?? undefined,
        check: j.check_ref ?? undefined,
        start: j.start_ref ?? undefined,
        labels: {
          next: j.next_ref != null ? byG.get(j.next_ref)?.name : undefined,
          submit: j.submit_ref != null ? byG.get(j.submit_ref)?.name : undefined,
          check: j.check_ref != null ? byG.get(j.check_ref)?.name : undefined,
        },
      },
      confidence: 0.8,
      fingerprint: (await ctx.bridge.pageModel(r.profile)).fingerprint || hash(questions.map((q) => q.text).join("\n")),
      extractor: "llm",
    };
    r.pm = pm;
    const todo = questions.filter((q) => !q.answered);
    return todo.length ? new AnswerState(todo) : new TransitionState(pm.fingerprint, false);
  }
}

export class StuckState extends QuizState {
  readonly name = "stuck";
  constructor(private reason: string) {
    super();
  }

  async run(r: QuizRun): Promise<QuizState | null> {
    const { ctx } = r;
    r.stuckRounds++;
    if (r.stuckRounds > 3) return new DoneState(tr(`Dừng lại: ${this.reason}. Đã điền ${r.answered} câu.`, `Stopped: ${this.reason}. Filled ${r.answered} questions.`));
    const left = callsLeft(r);
    if (left <= 0) return outOfCalls(r);
    ctx.emit({ type: "step", text: tr(`Kẹt: ${this.reason} → để agent tổng quát xử lý vài bước`, `Stuck: ${this.reason} → letting the general agent handle it`), icon: "warn" });
    const helper = new GeneralAgentSkill({
      maxCalls: left,
      hide: ["answer_quiz", "open_tab", "switch_tab", "list_tabs"],
      extraSystem:
        "You are helping an automatic quiz filler that got stuck. Your only job: bring the page to the next question(s) or to the end — close popups, press Start/Next/Continue/OK, scroll, or answer a missed required field. Do NOT press the final Submit / Nộp bài / Finish button of the quiz. Call finish as soon as new questions are visible, or explain why it is impossible.",
    });
    const res = await helper.run(ctx, `Quiz filler stuck: ${this.reason}. The user's instruction for the quiz: ${r.instruction || "answer all questions"}`);
    if (res.askedUser) return new DoneState(res.summary, true);
    return new ObserveState();
  }
}

export class DoneState extends QuizState {
  readonly name = "done";
  constructor(
    readonly summary: string,
    readonly askedUser = false,
  ) {
    super();
  }
  async run(): Promise<QuizState | null> {
    return null;
  }
}

async function resultText(r: QuizRun): Promise<string> {
  let tail = "";
  try {
    const snap = await r.ctx.bridge.snapshot(200);
    const hits = snap.nodes.filter((n) => n.kind === "text" && RESULT_RE.test(n.name || "")).slice(0, 3).map((n) => n.name);
    if (hits.length) tail = tr(` Trang kết quả: ${hits.join(" · ")}`, ` Result page: ${hits.join(" · ")}`);
  } catch {
    /* ignore */
  }
  return tr(`Đã trả lời ${r.answered} câu trên ${r.pages + 1} trang${r.submitted ? ", đã nộp" : ""}.`, `Answered ${r.answered} questions on ${r.pages + 1} page(s)${r.submitted ? ", submitted" : ""}.`) + tail;
}
