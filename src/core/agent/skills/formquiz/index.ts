// Quiz mode: answer the questions on the screen the user has brought up, then stop.
// The user moves through the quiz (Next, Check, Submit…) and presses "Solve" on each screen,
// so nothing here has to recognise navigation buttons, in any language.
//
// One press:
//   1. read the screen (questions found from the page structure: no model call);
//   2. questions found → one model call, each answer filled as it streams in, then verified;
//   The user's note is followed by the same call: "don't fill, just tell me" → the answers are
//   shown, not filled; "explain" → a line of explanation comes with them.
//   3. none found (an unusual layout) → one model call on the page state that both checks for
//      questions and answers them; "no question yet" → wait (Settings) and read again, at most
//      QUIZ_TRIES reads in all.

import { checkAbort, type AgentContext, type Skill, type SkillResult } from "../../context";
import { serialize } from "../../observe";
import { SCREEN_SYSTEM } from "../../prompts";
import { JsonObjectStream } from "../../../llm/stream";
import { isNavLabel } from "../../../perception/extractors/controls";
import { answerQuestions, answerText, fillAnswer, verifyAndRepair, type FillReport } from "./answerer";
import { newRun, QUIZ_TRIES, saveProfile, type QuizRun } from "./quiz-context";
import { attachmentContext } from "../../../../shared/attachments";
import type { Command } from "../../../../shared/types";
import type { GlobalNode } from "../../tab-bridge";
import { sleep } from "../../../../shared/util";
import { tr } from "../../../../shared/i18n";

export class FormQuizSkill implements Skill {
  readonly name = "formquiz";

  async run(ctx: AgentContext, instruction: string): Promise<SkillResult> {
    const run = await newRun(ctx, instruction);
    for (let i = 0; i < QUIZ_TRIES; i++) {
      checkAbort(ctx);
      if (i) {
        ctx.emit({ type: "status", text: tr(`Chưa thấy câu hỏi, đọc lại (${i + 1}/${QUIZ_TRIES})…`, `No question yet, reading again (${i + 1}/${QUIZ_TRIES})…`) });
        await sleep(ctx.settings().quizRetryMs);
        checkAbort(ctx);
      } else ctx.emit({ type: "status", text: tr("Đang đọc câu hỏi…", "Reading the questions…") });
      await ctx.bridge.settle(60, 500);
      const pm = await ctx.bridge.pageModel();
      run.pm = pm;
      const res = pm.questions.length ? await solveFound(run) : await solveFromPage(run);
      if (res) {
        if (run.host) await ctx.profiles.recordSuccess(run.host);
        return res;
      }
    }
    return { summary: tr("Chưa thấy câu hỏi trên trang. Khi câu hỏi hiện ra, bấm Giải câu này lần nữa.", "No question on the page yet. When it shows up, press Solve again."), empty: true };
  }
}

/** The questions were recognised: one call, fill while streaming, verify. */
async function solveFound(run: QuizRun): Promise<SkillResult> {
  const { ctx } = run;
  const qs = run.pm!.questions;
  ctx.emit({ type: "status", text: tr(`Đang giải ${qs.length} câu…`, `Solving ${qs.length} question(s)…`) });
  const reports: FillReport[] = [];
  const reply = await answerQuestions(run, qs, async (q, a) => {
    reports.push(await fillAnswer(run, q, a));
  });
  if (!reply.fill) {
    const lines = reply.answers.map((a) => answerText(qs.find((q) => q.qid === a.q)!, a));
    return { summary: shown(lines, reply.say) };
  }
  return finishFills(run, reports, qs.length - reply.answers.length, reply.say);
}

/** The answers as text, not filled in (the user asked so). */
function shown(lines: string[], say: string[]): string {
  return [tr("Đáp án (chưa điền vào trang):", "Answers (not filled in):"), ...lines, ...say].join("\n");
}

/**
 * The layout wasn't recognised: send the page state; the model answers with refs, or says there
 * is no question yet (null, so the caller reads again).
 */
async function solveFromPage(run: QuizRun): Promise<SkillResult | null> {
  const { ctx } = run;
  ctx.emit({ type: "status", text: tr("Bố cục lạ: nhờ model tìm và giải câu hỏi…", "Unusual layout: asking the model to find and solve the questions…") });
  const snap = await ctx.bridge.snapshot();
  const byRef = new Map(snap.nodes.map((n) => [n.g, n]));
  const files = attachmentContext(ctx.chatFiles);
  const media = run.pm?.media?.length ? `\n\nMedia on the page:\n${run.pm.media.join("\n")}` : "";
  const parser = new JsonObjectStream();
  const reports: FillReport[] = [];
  const shownLines: string[] = [];
  const say: string[] = [];
  let doFill = true;
  let none = false;
  let chain: Promise<void> = Promise.resolve();
  let n = 0;
  const handle = (obj: unknown) => {
    const o = (obj || {}) as { none?: unknown; pick?: unknown; ref?: unknown; t?: unknown; fill?: unknown; say?: unknown };
    if (o.none) {
      none = true;
      return;
    }
    if (o.fill === false) {
      doFill = false;
      return;
    }
    if (typeof o.say === "string" && o.say.trim()) {
      say.push(o.say.trim());
      return;
    }
    const qid = `q${++n}`;
    if (!doFill) {
      // Only tell: name what would be picked or typed.
      const what = Array.isArray(o.pick) ? o.pick.map((g) => byRef.get(Number(g))?.name || `[${g}]`).join(", ") : o.t != null ? String(o.t) : "";
      if (what) shownLines.push(`${tr("Câu", "Q")} ${n}: ${what}`);
      return;
    }
    chain = chain.then(async () => {
      if (Array.isArray(o.pick)) reports.push(await pick(run, qid, o.pick.map(Number), byRef));
      else if (o.ref != null && o.t != null) reports.push(await fill(run, qid, Number(o.ref), String(o.t), byRef));
    });
  };
  await ctx.llm.complete(
    {
      messages: [
        { role: "system", content: SCREEN_SYSTEM },
        {
          role: "user",
          content: `User instructions: ${run.instruction || "Answer every question correctly."}\n\n<page>\n${serialize(snap)}\n</page>${media}` + (files.text ? `\n\nReference material from the user (use it to answer):\n${files.text}` : ""),
          images: files.images.length ? files.images : undefined,
        },
      ],
      maxTokens: 1200,
      temperature: 0,
      signal: ctx.signal,
    },
    { onText: (d) => parser.push(d).forEach(handle) },
  );
  await chain;
  checkAbort(ctx);
  if (!doFill && shownLines.length) return { summary: shown(shownLines, say) };
  if (!reports.length && (none || !n)) return null;
  return finishFills(run, reports, 0, say);
}

type Node = GlobalNode;

/** Click the chosen answer(s); never links or navigation buttons (the user presses those). */
async function pick(run: QuizRun, qid: string, refs: number[], byRef: Map<number, Node>): Promise<FillReport> {
  const done: number[] = [];
  const names: string[] = [];
  for (const g of refs) {
    const node = byRef.get(g);
    // Not a link to another page, not a navigation button: the user presses those.
    if (!node || node.kind !== "el" || (node.href && !/^(#|javascript:)/i.test(node.href) && !node.href.includes("#")) || isNavLabel(node.name || "")) continue;
    if (node.checked || node.selected) {
      done.push(g);
      continue;
    }
    const r = await run.ctx.exec.run({ do: "click", ref: g }, { trusted: !!run.profile?.preferCdp });
    if (!r.ok) return { qid, ok: false, refs: done, expect: "checked", error: r.error };
    done.push(g);
    names.push(node.name || "");
  }
  if (!done.length) return { qid, ok: false, refs: [], expect: "checked", error: "no answer element" };
  run.ctx.emit({ type: "step", text: `${qid}: ${tr("chọn", "picked")} ${names.map((x) => `"${x.slice(0, 40)}"`).join(", ")}`, ok: true, icon: "quiz" });
  return { qid, ok: true, refs: done, expect: "checked" };
}

async function fill(run: QuizRun, qid: string, g: number, text: string, byRef: Map<number, Node>): Promise<FillReport> {
  const node = byRef.get(g);
  if (!node || node.kind !== "el") return { qid, ok: false, refs: [], expect: "value", error: "unknown field" };
  const cmd: Command = node.tag === "select" || node.options?.length ? { do: "select", ref: g, value: text } : { do: "type", ref: g, text };
  const r = await run.ctx.exec.run(cmd, { trusted: cmd.do === "type" && !!run.profile?.preferCdp });
  run.ctx.emit({ type: "step", text: `${qid}: ${tr("điền", "typed")} "${text.slice(0, 50)}"${r.ok ? "" : ` — ${r.error}`}`, ok: r.ok, icon: "quiz" });
  return { qid, ok: r.ok, refs: [g], expect: "value", value: text, error: r.error };
}

/** Check what was filled (redo with real input where the page ignored it) and sum up. */
async function finishFills(run: QuizRun, reports: FillReport[], skipped: number, say: string[] = []): Promise<SkillResult> {
  const { ctx } = run;
  await ctx.bridge.settle(80, 1000);
  const fixed = await verifyAndRepair(run, reports);
  if (fixed > 0 && !run.profile?.preferCdp) await saveProfile(run, { preferCdp: true });
  const ok = reports.filter((r) => r.ok).length;
  const failed = reports.filter((r) => !r.ok);
  let summary = tr(`Đã điền ${ok} câu.`, `Filled ${ok} question(s).`);
  if (failed.length) summary += " " + tr("Không điền được: ", "Could not fill: ") + failed.map((f) => `${f.qid} (${f.error || tr("không xác nhận được", "not confirmed")})`).join(", ") + ".";
  if (skipped > 0) summary += " " + tr(`Model bỏ qua ${skipped} câu.`, `The model skipped ${skipped}.`);
  if (say.length) summary += "\n" + say.join("\n");
  return { summary };
}
