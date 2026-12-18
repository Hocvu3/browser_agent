// Answers all visible questions in ONE model call and fills each answer as
// soon as its JSON object arrives in the stream.

import type { Question } from "../../../../shared/types";
import { letterIndex } from "../../../../shared/util";
import { JsonObjectStream } from "../../../llm/stream";
import { checkAbort } from "../../context";
import { QUIZ_SYSTEM, quizUserPrompt } from "../../prompts";
import type { QuizRun } from "./quiz-context";
import { tr } from "../../../../shared/i18n";
import { attachmentContext } from "../../../../shared/attachments";

export interface Answer {
  q: string;
  a?: string[];
  t?: string;
}

export interface FillReport {
  qid: string;
  ok: boolean;
  refs: number[];
  expect: "checked" | "value";
  value?: string;
  error?: string;
}

/** What the model replied: the answers, whether to fill them in, and anything to tell the user. */
export interface Reply {
  answers: Answer[];
  /** false: the user only wants to see the answers ({"fill":false}). */
  fill: boolean;
  say: string[];
}

/**
 * Ask the model; call `onAnswer` for each answer while streaming, unless the model said first
 * that the user doesn't want them filled in.
 */
export async function answerQuestions(run: QuizRun, qs: Question[], onAnswer: (q: Question, a: Answer) => Promise<void>): Promise<Reply> {
  const { ctx } = run;
  const pm = run.pm!;
  const parser = new JsonObjectStream();
  const byId = new Map(qs.map((q) => [q.qid.toLowerCase(), q]));
  const got: Answer[] = [];
  const say: string[] = [];
  let fill = true;
  let chain: Promise<void> = Promise.resolve();
  const handle = (obj: unknown) => {
    const o = (obj || {}) as { fill?: unknown; say?: unknown };
    if (o.fill === false) {
      fill = false;
      return;
    }
    if (typeof o.say === "string" && o.say.trim()) {
      say.push(o.say.trim());
      return;
    }
    const a = normalize(obj);
    if (!a) return;
    const q = byId.get(a.q.toLowerCase());
    if (!q || got.some((g) => g.q === q.qid)) return;
    a.q = q.qid;
    got.push(a);
    if (fill) chain = chain.then(() => onAnswer(q, a));
  };
  const files = attachmentContext(ctx.chatFiles);
  await ctx.llm.complete(
    {
      messages: [
        { role: "system", content: QUIZ_SYSTEM },
        { role: "user", content: quizUserPrompt(run.instruction, pm, qs) + (files.text ? `\n\nReference material from the user (use it to answer):\n${files.text}` : ""), images: files.images.length ? files.images : undefined },
      ],
      maxTokens: Math.min(4096, 120 + qs.length * 90 + qs.filter((q) => q.kind === "textarea").length * 400),
      temperature: 0,
      signal: ctx.signal,
    },
    { onText: (d) => parser.push(d).forEach(handle) },
  );
  await chain;
  checkAbort(ctx);
  return { answers: got, fill, say };
}

/** "Câu 1: B. Hà Nội — Thủ đô của…": an answer as text (answer first), when shown instead of filled in. */
export function answerText(q: Question, a: Answer): string {
  const n = q.qid.replace(/^f\d+/, "").replace(/^q/, "");
  const about = q.text && !q.text.startsWith("(") ? ` — ${q.text.slice(0, 40)}${q.text.length > 40 ? "…" : ""}` : "";
  let ans = a.t ?? (a.a || []).join(", ");
  if (q.options?.length && a.a?.length) {
    const picks = a.a
      .map(letterIndex)
      .filter((i) => i >= 0 && i < q.options!.length)
      .map((i) => `${String.fromCharCode(65 + i)}. ${q.options![i].label}`);
    if (picks.length) ans = picks.join(", ");
  }
  return `${tr("Câu", "Q")} ${n}: ${ans}${about}`;
}

function normalize(obj: unknown): Answer | null {
  if (!obj || typeof obj !== "object") return null;
  const o = obj as Record<string, unknown>;
  const q = o.q ?? o.qid ?? o.id;
  if (q == null) return null;
  const a: Answer = { q: String(q) };
  const ans = o.a ?? o.answer ?? o.answers;
  if (Array.isArray(ans)) a.a = ans.map(String);
  else if (typeof ans === "string" && /^[A-Za-z](\s*,\s*[A-Za-z])*$/.test(ans.trim())) a.a = ans.split(",").map((x) => x.trim());
  if (o.t != null || o.text != null) a.t = String(o.t ?? o.text);
  else if (typeof ans === "string" && !a.a) a.t = ans;
  return a;
}

/** Fill one question with its answer (DomDriver; verification comes later). */
export async function fillAnswer(run: QuizRun, q: Question, a: Answer): Promise<FillReport> {
  const { ctx } = run;
  const exec = ctx.exec;
  const trusted = !!run.profile?.preferCdp;
  if (q.options?.length && (q.kind === "single" || q.kind === "multi" || (q.kind === "unknown" && a.a))) {
    const letters = (a.a || []).map(letterIndex).filter((i) => i >= 0 && i < q.options!.length);
    if (!letters.length && a.t) {
      // model answered with the option text
      const i = q.options.findIndex((o) => o.label.toLowerCase().trim() === a.t!.toLowerCase().trim());
      if (i >= 0) letters.push(i);
    }
    if (!letters.length) return { qid: q.qid, ok: false, refs: [], expect: "checked", error: "no valid choice" };
    const want = q.kind === "single" ? [letters[0]] : letters;
    const refs: number[] = [];
    for (let i = 0; i < q.options.length; i++) {
      const o = q.options[i];
      const should = want.includes(i);
      const is = !!o.selected || false;
      if (should && !is) {
        const r = await exec.run({ do: "click", ref: o.ref }, { trusted });
        if (!r.ok) return { qid: q.qid, ok: false, refs, expect: "checked", error: r.error };
        refs.push(o.ref);
      } else if (!should && is && q.kind === "multi") {
        await exec.run({ do: "click", ref: o.ref }, { trusted });
      } else if (should) refs.push(o.ref);
    }
    ctx.emit({ type: "step", text: `${q.qid}: ${tr("chọn", "picked")} ${want.map((i) => String.fromCharCode(65 + i)).join(", ")} — ${q.options[want[0]].label.slice(0, 50)}`, ok: true, icon: "quiz" });
    return { qid: q.qid, ok: true, refs, expect: "checked" };
  }
  if (q.inputRef != null) {
    const text = a.t ?? (a.a || []).join(", ");
    if (!text) return { qid: q.qid, ok: false, refs: [], expect: "value", error: "empty answer" };
    const r =
      q.kind === "dropdown"
        ? await exec.run({ do: "select", ref: q.inputRef, value: text })
        : await exec.run({ do: "type", ref: q.inputRef, text }, { trusted });
    ctx.emit({ type: "step", text: `${q.qid}: ${q.kind === "dropdown" ? tr("chọn", "picked") : tr("điền", "typed")} "${text.slice(0, 50)}"${r.ok ? "" : ` — ${r.error}`}`, ok: r.ok, icon: "quiz" });
    return { qid: q.qid, ok: r.ok, refs: [q.inputRef], expect: "value", value: text, error: r.error };
  }
  return { qid: q.qid, ok: false, refs: [], expect: "checked", error: "nothing to fill" };
}

/** Verify fills after the page settled; retry failures with trusted input. */
export async function verifyAndRepair(run: QuizRun, reports: FillReport[]): Promise<number> {
  const { ctx } = run;
  let fixed = 0;
  for (const rep of reports) {
    if (!rep.ok) continue;
    for (const ref of rep.refs) {
      let v: { ok: boolean; actual?: string };
      try {
        v = (await ctx.bridge.onRef("verify", ref, (r) => ({ ref: r, expect: rep.expect, value: rep.value }))).res;
      } catch {
        continue; // element gone: the page moved on (auto-advance)
      }
      if (v.ok || v.actual === "gone") continue;
      if (ctx.settings().cdpMode === "off") {
        rep.ok = false;
        continue;
      }
      const cmd = rep.expect === "checked" ? ({ do: "click", ref } as const) : ({ do: "type", ref, text: rep.value || "" } as const);
      const r = await ctx.exec.trusted(cmd);
      await ctx.bridge.settle(120, 1500);
      const again = await ctx.bridge.onRef("verify", ref, (x) => ({ ref: x, expect: rep.expect, value: rep.value })).catch(() => null);
      if (r.ok && (again?.res.ok ?? true)) {
        fixed++;
        ctx.emit({ type: "step", text: `${rep.qid}: ${tr("trang bỏ qua sự kiện giả lập → đã điền lại bằng CDP", "the page ignored synthetic events → refilled with CDP")}`, ok: true, icon: "warn" });
      } else rep.ok = false;
    }
  }
  return fixed;
}
