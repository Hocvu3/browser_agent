// Quiz mode: answer the question(s) on the screen the user has brought up, then stop. The user
// moves through the quiz (Next, Check, Submit…) and presses "Solve" on each screen.
//
// One press, usually one model call:
//   1. read the screen as a person sees it (text in reading order, answer elements inline as
//      [ref …]; buttons that move on, quiz helpers and links have no ref); a screenshot goes with
//      it when the screen has pictures or drawings (and the model takes images);
//   2. the model streams one line per question, each a small plan of actions, run the moment its
//      line arrives: click in order ({"pick":[…]}), match by clicking ({"pairs":[[a,b]…]}), drag
//      ({"drag":[[a,b]…]}), type ({"ref":r,"t":"…"}), or any other steps ({"do":[…]});
//   3. a line with "then":"look" (options that appear only after a click) → its steps run, the
//      screen is read again and the model goes on: at most MAX_LOOKS more calls;
//   4. check what was filled; redo with real input where the page ignored synthetic events.
// The user presses Solve once the question shows, so the screen is read once: no question on it
// → "no question yet", press again. More than a few questions on screen → Agent mode.
// Never pressed: Next / Check / Submit, quiz helpers, links, Enter.

import { checkAbort, type AgentContext, type Skill, type SkillResult } from "../../context";
import { SCREEN_SYSTEM } from "../../prompts";
import { JsonObjectStream } from "../../../llm/stream";
import { LLMError, type Msg } from "../../../llm/types";
import { isHelperLabel, isNavLabel } from "../../../perception/controls";
import { newRun, saveProfile, type QuizRun } from "./quiz-context";
import { addNote, logFor, renderLog } from "./quiz-log";
import { attachmentContext } from "../../../../shared/attachments";
import type { Command, Modifier } from "../../../../shared/types";
import { filesToUpload } from "../../upload-files";
import type { GlobalNode, QuizScreen } from "../../tab-bridge";
import { sleep } from "../../../../shared/util";
import { tr } from "../../../../shared/i18n";

/** More answer slots than this on one screen is a long form: Agent mode does it better. */
export const MAX_SLOTS = 5;
/** The most of a page the agent's answer_quiz reads at once (a 100-question form fits). */
export const WHOLE_PAGE_CHARS = 60_000;
/** Extra model calls a press may make when the model asks to see the screen again. */
export const MAX_LOOKS = 2;

export class FormQuizSkill implements Skill {
  readonly name = "formquiz";

  /**
   * `wholePage` (the agent's answer_quiz): read and answer every question on the page in one call,
   * not just the screen — a long form on one page is one call, not one call (and a scroll up and
   * down) per question. The answers are clicked in page order, so the page only scrolls down.
   */
  async run(ctx: AgentContext, instruction: string, opts: { wholePage?: boolean } = {}): Promise<SkillResult> {
    const run = await newRun(ctx, instruction);
    run.wholePage = !!opts.wholePage;
    // The notes of earlier screens belong to this site's quiz.
    if (ctx.quizLog) logFor(ctx.quizLog, run.host);
    checkAbort(ctx);
    ctx.emit({ type: "status", text: tr("Đang đọc câu hỏi…", "Reading the questions…") });
    await ctx.bridge.settle(60, 500);
    const screen = await ctx.bridge.screen(run.wholePage ? WHOLE_PAGE_CHARS : 6000, run.wholePage);
    if (!run.wholePage && screen.slots > MAX_SLOTS) return tooMany(screen.slots);
    // Answering a long page is many quick clicks: the cursor barely glides between them.
    const glide = ctx.exec.cursorMs;
    if (run.wholePage) ctx.exec.cursorMs = 60;
    let res: SkillResult | null;
    try {
      res = await solve(run, screen);
    } finally {
      ctx.exec.cursorMs = glide;
    }
    if (res) {
      if (run.host) await ctx.profiles.recordSuccess(run.host);
      // More of the page than fits in one call: the agent calls again for the rest.
      if (run.wholePage && screen.truncated) res = { ...res, summary: `${res.summary}\n${tr("(Trang còn câu chưa đọc tới: gọi answer_quiz lần nữa cho phần còn lại.)", "(The page has more questions than fit in one call: call answer_quiz again for the rest.)")}` };
      return res;
    }
    return { summary: tr("Chưa thấy câu hỏi trên trang. Khi câu hỏi hiện ra, bấm Giải câu này lần nữa.", "No question on the page yet. When it shows up, press Solve again."), empty: true };
  }
}

/** The chat's notes of earlier screens, unless the user turned them off (Settings → Quiz). */
function memory(ctx: AgentContext) {
  return ctx.settings().quizMemory === false ? undefined : ctx.quizLog;
}

function tooMany(n: number): SkillResult {
  return {
    summary: tr(
      `Màn hình này có khoảng ${n} câu. Chế độ Quiz dành cho 1–3 câu mỗi màn hình; với bài dài, chuyển sang chế độ Agent và nhắn "làm hết bài này".`,
      `This screen has about ${n} questions. Quiz mode is for 1–3 questions a screen; for a long form, switch to Agent mode and say "do the whole quiz".`,
    ),
    empty: true,
  };
}

export interface FillReport {
  n: number;
  ok: boolean;
  /** Elements to check afterwards (and redo with real input if the page ignored them). */
  refs: number[];
  expect: "checked" | "value";
  value?: string;
  error?: string;
}

export type Pair = [number, number];

/** One step of a free plan ({"do":[…]}): what a person would do with mouse and keyboard. */
export type Step =
  | { kind: "click" | "dblclick" | "triple_click" | "middle_click" | "right_click" | "hover"; ref: number; mods?: Modifier[] }
  | { kind: "type"; ref: number; text: string }
  | { kind: "select"; ref: number; value: string }
  | { kind: "drag"; ref: number; to: number }
  /** Onto a point of the screenshot: from an element (ref) or from a point (x0, y0). */
  | { kind: "drag_to"; ref?: number; x0?: number; y0?: number; x: number; y: number }
  | { kind: "key"; ref: number; keys: string }
  | { kind: "scroll"; ref: number; dir: "up" | "down" | "left" | "right" }
  /** Ctrl + wheel on an element, or on a point of the screenshot. */
  | { kind: "zoom"; ref?: number; x?: number; y?: number; dir: "in" | "out" }
  /** Files the user attached, by name (none named: the last one). */
  | { kind: "upload"; ref: number; names: string[] }
  | { kind: "dialog"; accept: boolean; text?: string }
  | { kind: "wait"; ms: number }
  | { kind: "click_at"; x: number; y: number };

const MODS = ["ctrl", "shift", "alt", "meta"] as const;
/** Keys held with a click: "ctrl", "Control", "cmd"… */
const modsOf = (v: unknown): Modifier[] =>
  (Array.isArray(v) ? v : v == null ? [] : [v])
    .map((m) => String(m).toLowerCase().replace("control", "ctrl").replace("cmd", "meta"))
    .filter((m): m is Modifier => (MODS as readonly string[]).includes(m));

export type Answer = { pick?: number[]; pairs?: Pair[]; drag?: Pair[]; ref?: number; t?: string; steps?: Step[]; look?: boolean };

const num = (v: unknown) => (v == null || v === "" || !Number.isFinite(Number(v)) ? undefined : Number(v));

/** The steps of {"do":[…]}, read leniently ({"click":4}, {"type":[5,"abc"]}, {"type":{"ref":5,"text":"abc"}}…). */
export function parseSteps(v: unknown): Step[] {
  const out: Step[] = [];
  for (const item of Array.isArray(v) ? v : []) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const pair = (x: unknown): [unknown, unknown] => (Array.isArray(x) ? [x[0], x[1]] : x && typeof x === "object" ? [(x as Record<string, unknown>).ref ?? (x as Record<string, unknown>).from ?? (x as Record<string, unknown>).x, (x as Record<string, unknown>).text ?? (x as Record<string, unknown>).value ?? (x as Record<string, unknown>).to ?? (x as Record<string, unknown>).key ?? (x as Record<string, unknown>).dir ?? (x as Record<string, unknown>).y] : [x, undefined]);
    for (const kind of ["click", "dblclick", "triple_click", "middle_click", "right_click", "hover"] as const) {
      const v = o[kind];
      if (v == null) continue;
      // 4 | [4] | [4,"ctrl"] | [4,["ctrl","shift"]] | {"ref":4,"mods":["ctrl"]}
      const d = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
      const r = num(Array.isArray(v) ? v[0] : d ? d.ref : v);
      const mods = modsOf(Array.isArray(v) ? v.slice(1).flat() : d ? (d.mods ?? d.modifiers) : (o.mods ?? o.modifiers));
      if (r != null) out.push(mods.length ? { kind, ref: r, mods } : { kind, ref: r });
    }
    if (o.drag_to != null) {
      // [ref, x, y] | [x1, y1, x2, y2] | {"ref":3,"x":…,"y":…} | {"from":[x,y],"to":[x,y]}
      const v = o.drag_to;
      const d = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
      const to = d ? (Array.isArray(d.to) ? d.to.map(num) : [num(d.x), num(d.y)]) : [];
      const a = Array.isArray(v) ? v.map(num) : d ? (d.ref != null ? [num(d.ref), ...to] : [...(Array.isArray(d.from) ? d.from.map(num) : []), ...to]) : [];
      if (a.length === 3 && a.every((n) => n != null)) out.push({ kind: "drag_to", ref: a[0]!, x: a[1]!, y: a[2]! });
      else if (a.length === 4 && a.every((n) => n != null)) out.push({ kind: "drag_to", x0: a[0]!, y0: a[1]!, x: a[2]!, y: a[3]! });
    }
    if (o.zoom != null) {
      // [ref, "in"] | [x, y, "out"] | {"ref":9,"dir":"in"}
      const v = o.zoom;
      const d = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
      const list: unknown[] = Array.isArray(v) ? v : d ? [d.ref, d.dir ?? d.direction] : [v];
      const dir = list.some((x) => String(x).toLowerCase() === "out") ? "out" : "in";
      const n = list.map(num).filter((x): x is number => x != null);
      if (n.length >= 2) out.push({ kind: "zoom", x: n[0], y: n[1], dir });
      else if (n.length === 1) out.push({ kind: "zoom", ref: n[0], dir });
    }
    if (o.upload != null) {
      // [ref, "cv.pdf"] | [ref, ["a.png","b.png"]] | ref | {"ref":10,"files":[…]}
      const v = o.upload;
      const d = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
      const r = num(Array.isArray(v) ? v[0] : d ? d.ref : v);
      const names = (Array.isArray(v) ? v.slice(1).flat() : d ? [d.files ?? d.file ?? d.name ?? []].flat() : []).filter((x): x is string => typeof x === "string");
      if (r != null) out.push({ kind: "upload", ref: r, names });
    }
    if (o.dialog != null) {
      // false | true | [true, "text"] | {"accept":false} — how to answer the next dialog
      const v = o.dialog;
      const d = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
      const accept = Array.isArray(v) ? v[0] !== false : d ? d.accept !== false : v !== false;
      const text = Array.isArray(v) ? v[1] : d?.text;
      out.push(text != null ? { kind: "dialog", accept, text: String(text) } : { kind: "dialog", accept });
    }
    if (o.type != null) {
      const [r, t] = pair(o.type);
      if (num(r) != null && t != null) out.push({ kind: "type", ref: num(r)!, text: String(t) });
    }
    if (o.select != null) {
      const [r, t] = pair(o.select);
      if (num(r) != null && t != null) out.push({ kind: "select", ref: num(r)!, value: String(t) });
    }
    if (o.drag != null) {
      const [a, b] = pair(o.drag);
      if (num(a) != null && num(b) != null) out.push({ kind: "drag", ref: num(a)!, to: num(b)! });
    }
    if (o.key != null || o.press != null) {
      const [a, b] = pair(o.key ?? o.press);
      // [ref, "ArrowRight"] or ["ArrowRight", ref]
      const ref = num(a) ?? num(b);
      const keys = typeof a === "string" && num(a) == null ? a : typeof b === "string" ? b : undefined;
      if (ref != null && keys) out.push({ kind: "key", ref, keys });
    }
    if (o.scroll != null) {
      const [r, d] = pair(o.scroll);
      const dir = String(d || "down");
      if (num(r) != null && /^(up|down|left|right)$/.test(dir)) out.push({ kind: "scroll", ref: num(r)!, dir: dir as "down" });
    }
    if (o.wait != null && num(o.wait) != null) out.push({ kind: "wait", ms: Math.min(2000, Math.max(0, num(o.wait)!)) });
    if (o.click_at != null) {
      const [x, y] = pair(o.click_at);
      if (num(x) != null && num(y) != null) out.push({ kind: "click_at", x: num(x)!, y: num(y)! });
    }
  }
  return out;
}

/** An answer line of the model, read leniently: pick as a number or a list, a ref alone = a pick. */
export function parseAnswer(obj: unknown): Answer | "none" | null {
  if (!obj || typeof obj !== "object") return null;
  const o = obj as Record<string, unknown>;
  if (o.none) return "none";
  const look = o.then === "look" || o.look === true;
  const a = parseKind(o);
  if (a) return look ? { ...a, look } : a;
  // {"then":"look"} alone: look again without doing anything first.
  return look ? { steps: [], look } : null;
}

function parseKind(o: Record<string, unknown>): Answer | null {
  const nums = (v: unknown) => (Array.isArray(v) ? v : [v]).map(Number).filter((x) => Number.isFinite(x));
  const pairs = (v: unknown): Pair[] =>
    (Array.isArray(v) ? v : [])
      .map((p) => (Array.isArray(p) ? nums(p) : p && typeof p === "object" ? nums([(p as Record<string, unknown>).from ?? (p as Record<string, unknown>).a, (p as Record<string, unknown>).to ?? (p as Record<string, unknown>).b]) : []))
      .filter((p) => p.length === 2) as Pair[];
  if (Array.isArray(o.do) || Array.isArray(o.steps)) {
    const steps = parseSteps(o.do ?? o.steps);
    if (steps.length) return { steps };
  }
  if (o.pairs != null || o.match != null) {
    const p = pairs(o.pairs ?? o.match);
    if (p.length) return { pairs: p };
  }
  if (o.drag != null) {
    const p = pairs(o.drag);
    if (p.length) return { drag: p };
  }
  const t = o.t ?? o.text ?? o.value ?? o.answer;
  const pick = o.pick ?? o.refs ?? o.choose ?? o.order;
  if (pick != null && nums(pick).length) return { pick: nums(pick) };
  if (o.ref != null && Number.isFinite(Number(o.ref))) return t != null && typeof t !== "object" ? { ref: Number(o.ref), t: String(t) } : { pick: [Number(o.ref)] };
  return null;
}

/** No JSON at all ("Đáp án: Đức xâm lược Ba Lan"): the choice whose text the reply names, or the only field. */
export function answerFromProse(text: string, nodes: GlobalNode[]): Answer | null {
  const t = text.trim();
  if (!t) return null;
  const norm = (x: string) => x.toLowerCase().replace(/\s+/g, " ").trim();
  const body = norm(t);
  const fields = nodes.filter((n) => /textbox|combobox|spinbutton/.test(n.role || ""));
  const choices = nodes.filter((n) => !fields.includes(n) && (n.name || "").trim().length > 1);
  const hit = choices.filter((n) => body.includes(norm(n.name!))).sort((a, b) => b.name!.length - a.name!.length)[0];
  if (hit) return { pick: [hit.g] };
  if (!choices.length && fields.length === 1 && t.length <= 80 && !t.includes("\n")) return { ref: fields[0].g, t };
  return null;
}

/** The screen as the model reads it, with a screenshot when it has pictures (and the model takes images). */
async function screenMessage(run: QuizRun, screen: QuizScreen, lead: string): Promise<{ text: string; shot?: string; scale?: number }> {
  const { ctx } = run;
  let shot: string | undefined;
  let scale: number | undefined;
  let note = "";
  if (screen.visual && ctx.settings().vision && (await ctx.llm.acceptsImages())) {
    const s = await ctx.bridge.screenshot().catch(() => null);
    if (s) {
      shot = s.image;
      scale = s.scale;
      note = `\nA screenshot of the screen is attached${s.w ? ` (${s.w}×${s.h} pixels; click_at uses the pixels of this image)` : ""}.`;
    }
  }
  return { text: `${lead}<screen>\nTitle: ${screen.title}\n${screen.text}\n</screen>${note}`, shot, scale };
}

/**
 * Answer the screen: one model call, its answers run as they stream in; more calls only when the
 * model asks to look again ("then":"look"). Null: no question on the screen yet.
 */
async function solve(run: QuizRun, first: QuizScreen): Promise<SkillResult | null> {
  const { ctx } = run;
  ctx.emit({ type: "status", text: tr("Đang giải…", "Solving…") });
  const files = attachmentContext(ctx.chatFiles);
  const reports: FillReport[] = [];
  const lines: string[] = [];
  const say: string[] = [];
  let fill = true;
  let n = 0;
  let screen = first;
  /** The screenshot was taken out after a failed request: why (shown to the user). */
  let dropped = "";
  /** The screen had pictures the model never saw (no screenshot, or it was refused). */
  const blind = () => screen.visual && !msg.shot;
  // What stays the same from press to press goes first, so providers can cache it.
  // Steady first, changing last: files, then the notes of earlier screens (they only grow at
  // their end), then the note (in Agent mode the model writes it anew each call), then the screen.
  const lead =
    (files.text ? `Reference material from the user (use it to answer):\n${files.text}\n\n` : "") +
    (memory(ctx) ? renderLog(memory(ctx)!) : "") +
    `User's note: ${run.instruction || "Answer every question correctly."}\n\n`;
  let msg = await screenMessage(run, screen, lead);
  const messages: Msg[] = [
    { role: "system", content: SCREEN_SYSTEM },
    { role: "user", content: msg.text, images: [...files.images, ...(msg.shot ? [msg.shot] : [])].length ? [...files.images, ...(msg.shot ? [msg.shot] : [])] : undefined },
  ];

  for (let round = 0; ; round++) {
    const { byRef } = screen;
    const name = (g: number) => (byRef.get(g)?.name || `[${g}]`).slice(0, 60);
    const parser = new JsonObjectStream();
    const from = reports.length;
    let none = false;
    let look = false;
    let answered = 0;
    let chain: Promise<void> = Promise.resolve();
    const answer = (a: Answer) => {
      if (a.look) look = true;
      const empty = a.steps && !a.steps.length;
      if (empty) return;
      answered++;
      const k = ++n;
      const pairs = a.pairs || a.drag;
      const what = pairs ? pairs.map(([x, y]) => `${name(x)} → ${name(y)}`).join("; ") : a.pick ? a.pick.map(name).join(", ") : a.steps ? a.steps.map((st) => describe(st, name)).join(", ") : (a.t ?? "");
      if (what.trim() && !(a.look && a.steps)) lines.push(`${tr("Câu", "Q")} ${k}: ${what}`);
      if (!fill) return;
      chain = chain.then(async () => {
        checkAbort(ctx);
        if (a.steps) reports.push(await runSteps(run, k, a.steps, byRef, msg.shot ? (msg.scale ?? 1) : undefined));
        else if (a.pick) reports.push(await pick(run, k, a.pick, byRef));
        else if (a.pairs) reports.push(await match(run, k, a.pairs, byRef));
        else if (a.drag) reports.push(await drag(run, k, a.drag, byRef));
        else if (a.ref != null) reports.push(await type(run, k, a.ref, a.t ?? "", byRef));
      });
    };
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
      const a = parseAnswer(obj);
      if (a === "none") none = true;
      else if (a) answer(a);
    };
    let res;
    try {
      // With a screenshot, a server error is not retried as is: it is retried without the picture below.
      // A whole page is many answer lines (and a reasoning model thinks first): more room.
      res = await ctx.llm.complete({ messages, maxTokens: run.wholePage ? 12_000 : 4096, temperature: 0, signal: ctx.signal, retryServer: !msg.shot }, { onText: (d) => parser.push(d).forEach(handle) });
      if (dropped) ctx.llm.refuseImages();
    } catch (e) {
      // The request with the screenshot failed (a text-only model answers 400, some providers 503):
      // once more without it. If that works, the model is not sent screenshots again.
      const kind = e instanceof LLMError ? e.kind : "other";
      if (msg.shot && !answered && kind !== "aborted" && kind !== "auth" && !ctx.signal.aborted) {
        const last = messages[messages.length - 1];
        const rest = (last.images || []).filter((x) => x !== msg.shot);
        messages[messages.length - 1] = { ...last, content: last.content.replace(/\nA screenshot of the screen is attached[^\n]*/, ""), images: rest.length ? rest : undefined };
        msg = { text: messages[messages.length - 1].content };
        dropped = (e as Error).message || "error";
        ctx.emit({ type: "status", text: tr("Model không nhận ảnh chụp màn hình, giải lại bằng chữ…", "The model did not take the screenshot, solving from the text…") });
        round--;
        continue;
      }
      throw e;
    }
    if (!answered && !none && !look) {
      const a = answerFromProse(res.text, [...byRef.values()]);
      if (a) answer(a);
    }
    await chain;
    checkAbort(ctx);
    if (!n) {
      if (res.stopReason === "length") {
        throw new Error(
          tr(
            "Model hết lượt token trước khi trả lời (suy nghĩ quá dài). Đặt Reasoning của model này là Tắt / Thấp trong Cài đặt → Models.",
            "The model ran out of tokens before answering (it thought too long). Set this model's reasoning to Off / Low in Settings → Models.",
          ),
        );
      }
      if (!look) return null;
    }
    // Look again: the steps ran, read the new screen and let the model go on.
    if (!look || !fill || round >= MAX_LOOKS) break;
    ctx.emit({ type: "status", text: tr("Xem lại màn hình…", "Looking at the screen again…") });
    await ctx.bridge.settle(80, 1200);
    screen = await ctx.bridge.screen();
    const done = reports.slice(from).map((r) => `${tr("Q", "Q")}${r.n}: ${r.ok ? "done" : `failed (${r.error})`}`);
    msg = await screenMessage(run, screen, `Done${done.length ? `: ${done.join("; ")}` : ""}. The screen now:\n`);
    // The earlier screen's screenshot is not sent again (the user's files are).
    for (let i = 1; i < messages.length; i++) {
      const imgs = messages[i].images?.filter((x) => files.images.includes(x));
      if (messages[i].images && imgs!.length !== messages[i].images!.length) messages[i] = { ...messages[i], images: imgs!.length ? imgs : undefined };
    }
    messages.push({ role: "assistant", content: res.text || "{}" }, { role: "user", content: msg.text, images: msg.shot ? [msg.shot] : undefined });
  }
  // Pictures the model did not see: its answer to a picture question is a guess. Say so.
  if (blind() || dropped) {
    say.push(
      dropped
        ? tr(`⚠ Provider không nhận ảnh chụp màn hình (${dropped.slice(0, 160)}), model chỉ đọc chữ: câu hỏi dựa vào hình có thể bị đoán sai.`, `⚠ The provider refused the screenshot (${dropped.slice(0, 160)}); the model read the text only: a question about the picture may be a guess.`)
        : tr("⚠ Màn hình có hình nhưng model không xem được ảnh (model chỉ đọc chữ, hoặc đã tắt Cài đặt → Nâng cao → Cho phép chụp màn hình): câu hỏi dựa vào hình có thể bị đoán sai.", "⚠ The screen has pictures but the model could not see them (a text-only model, or Settings → Advanced → Allow screenshots is off): a question about the picture may be a guess."),
    );
  }
  if (memory(ctx)) addNote(memory(ctx)!, first.text, lines.map((l) => l.replace(/^\S+ \d+: /, "")));
  if (!fill) return { summary: [tr("Đáp án (chưa điền vào trang):", "Answers (not filled in):"), ...lines, ...say].join("\n") };
  return finish(run, reports, lines, say);
}

function describe(st: Step, name: (g: number) => string): string {
  switch (st.kind) {
    case "type":
      return `${tr("gõ", "type")} "${st.text.slice(0, 40)}"`;
    case "select":
      return `${tr("chọn", "select")} "${st.value.slice(0, 40)}"`;
    case "drag":
      return `${name(st.ref)} → ${name(st.to)}`;
    case "key":
      return `${st.keys} @ ${name(st.ref)}`;
    case "scroll":
      return `${tr("cuộn", "scroll")} ${st.dir}`;
    case "wait":
      return `${tr("chờ", "wait")} ${st.ms}ms`;
    case "click_at":
      return `${tr("bấm điểm", "click at")} (${Math.round(st.x)}, ${Math.round(st.y)})`;
    case "drag_to":
      return `${st.ref != null ? name(st.ref) : `(${Math.round(st.x0!)}, ${Math.round(st.y0!)})`} → (${Math.round(st.x)}, ${Math.round(st.y)})`;
    case "zoom":
      return `${st.dir === "in" ? tr("phóng to", "zoom in") : tr("thu nhỏ", "zoom out")}${st.ref != null ? ` ${name(st.ref)}` : ""}`;
    case "upload":
      return `${tr("tải lên", "upload")} ${st.names.join(", ") || tr("file đính kèm", "the attached file")}`;
    case "dialog":
      return `${tr("hộp thoại", "dialog")}: ${st.accept ? "OK" : tr("Huỷ", "Cancel")}`;
    case "click":
      return st.mods?.length ? `${st.mods.join("+")}+${name(st.ref)}` : name(st.ref);
    default:
      return `${st.kind} ${name(st.ref)}`;
  }
}

/** An element the quiz may act on: on this screen, not a link away, not a button that moves on or a helper. */
function actable(node: GlobalNode | undefined): node is GlobalNode {
  return !!node && node.kind === "el" && !(node.href && !/^(#|javascript:|js$)/i.test(node.href)) && !isNavLabel(node.name || "") && !isHelperLabel(node.name || "");
}

const TOGGLE = /^(radio|checkbox|option|switch|menuitemradio|menuitemcheckbox)$/;
const FIELD = /textbox|combobox|spinbutton/;

/**
 * Click the chosen element(s) in order: a choice, several choices, the words of a word bank, items
 * in the right order. A choice already selected is left as it is (clicking it again would undo it).
 */
async function pick(run: QuizRun, k: number, refs: number[], byRef: Map<number, GlobalNode>): Promise<FillReport> {
  const done: number[] = [];
  const check: number[] = [];
  for (const g of refs) {
    const node = byRef.get(g);
    if (!actable(node) || FIELD.test(node.role || "")) continue;
    if (node.checked && TOGGLE.test(node.role || "")) {
      done.push(g);
      continue;
    }
    if (done.length) await run.ctx.bridge.settle(50, 600);
    const r = await run.ctx.exec.run({ do: "click", ref: g }, { trusted: !!run.profile?.preferCdp });
    if (!r.ok) return { n: k, ok: false, refs: check, expect: "checked", error: r.error };
    done.push(g);
    // A sequence (word bank, order) changes the screen as it goes: only toggles and a lone choice are checked after.
    if (TOGGLE.test(node.role || "") || refs.length === 1) check.push(g);
  }
  if (!done.length) return { n: k, ok: false, refs: [], expect: "checked", error: tr("model chọn phần tử không phải đáp án", "the model picked something that is not an answer") };
  run.ctx.emit({ type: "step", text: `${tr("Câu", "Q")} ${k}: ${tr("chọn", "picked")} ${done.map((g) => `"${(byRef.get(g)?.name || "").slice(0, 40)}"`).join(", ")}`, ok: true, icon: "quiz" });
  return { n: k, ok: true, refs: check, expect: "checked" };
}

/** Match by clicking: the left item, then its match, pair after pair. */
async function match(run: QuizRun, k: number, pairs: Pair[], byRef: Map<number, GlobalNode>): Promise<FillReport> {
  const { ctx } = run;
  let made = 0;
  // An item left selected (a press half done) would pair with the first item clicked: clear it.
  for (const node of byRef.values()) {
    if (actable(node) && node.checked && !TOGGLE.test(node.role || "") && !FIELD.test(node.role || "")) {
      await ctx.exec.run({ do: "click", ref: node.g }, { trusted: !!run.profile?.preferCdp });
      await ctx.bridge.settle(50, 600);
    }
  }
  for (const [a, b] of pairs) {
    const x = byRef.get(a);
    const y = byRef.get(b);
    if (!actable(x) || !actable(y)) continue;
    for (const g of [a, b]) {
      const r = await ctx.exec.run({ do: "click", ref: g }, { trusted: !!run.profile?.preferCdp });
      if (!r.ok) return { n: k, ok: false, refs: [], expect: "checked", error: `${made}/${pairs.length} ${tr("cặp", "pairs")}: ${r.error}` };
      await ctx.bridge.settle(50, 600);
    }
    made++;
    ctx.emit({ type: "step", text: `${tr("Câu", "Q")} ${k}: "${(x.name || "").slice(0, 30)}" → "${(y.name || "").slice(0, 30)}"`, ok: true, icon: "quiz" });
  }
  if (!made) return { n: k, ok: false, refs: [], expect: "checked", error: tr("model ghép phần tử không có trên màn hình", "the model matched elements that are not on the screen") };
  return { n: k, ok: true, refs: [], expect: "checked" };
}

/** Drag each item onto its target (matching, sorting, filling gaps by drag and drop). */
async function drag(run: QuizRun, k: number, pairs: Pair[], byRef: Map<number, GlobalNode>): Promise<FillReport> {
  const { ctx } = run;
  let made = 0;
  for (const [a, b] of pairs) {
    const x = byRef.get(a);
    const y = byRef.get(b);
    if (!actable(x) || !y || y.kind !== "el") continue;
    const r = await ctx.exec.run({ do: "drag", ref: a, to_ref: b });
    if (!r.ok) return { n: k, ok: false, refs: [], expect: "checked", error: `${made}/${pairs.length}: ${r.error}` };
    await ctx.bridge.settle(60, 800);
    made++;
    ctx.emit({ type: "step", text: `${tr("Câu", "Q")} ${k}: ${tr("kéo", "dragged")} "${(x.name || "").slice(0, 30)}" → "${(y.name || "").slice(0, 30)}"`, ok: true, icon: "quiz" });
  }
  if (!made) return { n: k, ok: false, refs: [], expect: "checked", error: tr("model kéo phần tử không có trên màn hình", "the model dragged elements that are not on the screen") };
  return { n: k, ok: true, refs: [], expect: "checked" };
}

/**
 * A point of the screenshot the model saw, in page pixels; or why not: no screenshot was sent, or
 * there is a button that moves on (or a quiz helper).
 */
async function pointOnShot(run: QuizRun, x: number, y: number, shotScale?: number): Promise<{ x: number; y: number } | string> {
  if (shotScale == null) return "a point without a screenshot";
  const p = { x: x * shotScale, y: y * shotScale };
  const there = await run.ctx.bridge.rpc("nameAt", p).then((r) => r.name, () => "");
  return isNavLabel(there) || isHelperLabel(there) ? `"${there}" is not an answer` : p;
}

/** Keys that check or submit the answer: the user's press, never the quiz's. */
const SUBMIT_KEY = /enter|return/i;

/**
 * Any other kind of question: the steps the model wrote, in order. Every step acts on an element of
 * this screen's answers (never Next / Check, helpers, links), keys never submit, a point is
 * clicked only on a screenshot the model saw and only if what is there is not such a button.
 */
async function runSteps(run: QuizRun, k: number, steps: Step[], byRef: Map<number, GlobalNode>, shotScale?: number): Promise<FillReport> {
  const { ctx } = run;
  const trusted = !!run.profile?.preferCdp;
  let done = 0;
  const skipped: string[] = [];
  for (const st of steps) {
    checkAbort(ctx);
    let cmd: Command | null = null;
    if (st.kind === "wait") {
      await sleep(st.ms);
      continue;
    }
    if (st.kind === "dialog") {
      const r = await ctx.exec.run({ do: "dialog", accept: st.accept, text: st.text });
      if (r.ok) done++;
      continue;
    }
    if (st.kind === "drag_to" || (st.kind === "zoom" && st.ref == null)) {
      const to = await pointOnShot(run, st.x!, st.y!, shotScale);
      if (typeof to === "string") {
        skipped.push(to);
        continue;
      }
      if (st.kind === "zoom") cmd = { do: "zoom", direction: st.dir, x: to.x, y: to.y };
      else if (st.ref != null) {
        if (!actable(byRef.get(st.ref))) {
          skipped.push(`[${st.ref}] is not an answer element`);
          continue;
        }
        cmd = { do: "drag", ref: st.ref, to_x: to.x, to_y: to.y };
      } else {
        const from = await pointOnShot(run, st.x0!, st.y0!, shotScale);
        if (typeof from === "string") {
          skipped.push(from);
          continue;
        }
        cmd = { do: "drag", x: from.x, y: from.y, to_x: to.x, to_y: to.y };
      }
    } else if (st.kind === "click_at") {
      if (shotScale == null) {
        skipped.push("click_at without a screenshot");
        continue;
      }
      // The point is on the screenshot, which is smaller than the page.
      const x = st.x * shotScale;
      const y = st.y * shotScale;
      const there = await ctx.bridge.rpc("nameAt", { x, y }).then((r) => r.name, () => "");
      if (isNavLabel(there) || isHelperLabel(there)) {
        skipped.push(`"${there}" is not an answer`);
        continue;
      }
      cmd = { do: "click", x, y };
    } else {
      // Every step left acts on an element (a zoom on a point was handled above).
      const node = byRef.get(st.ref!);
      if (!actable(node)) {
        skipped.push(`[${st.ref}] is not an answer element`);
        continue;
      }
      if (st.kind === "key" && SUBMIT_KEY.test(st.keys)) {
        skipped.push(`${st.keys} would check / submit`);
        continue;
      }
      if (st.kind === "drag" && !byRef.get(st.to)) {
        skipped.push(`[${st.to}] is not on the screen`);
        continue;
      }
      if (st.kind === "upload") {
        const { files, pool } = await filesToUpload(ctx.chatFiles, st.names);
        if (!files.length) {
          skipped.push(pool.length ? `no attached file matches ${JSON.stringify(st.names)} (attached: ${pool.join(", ")})` : "no file attached to upload");
          continue;
        }
        cmd = { do: "upload", ref: st.ref, files };
      } else
        cmd =
        st.kind === "type"
          ? { do: "type", ref: st.ref, text: st.text }
          : st.kind === "select"
            ? { do: "select", ref: st.ref, value: st.value }
            : st.kind === "drag"
              ? { do: "drag", ref: st.ref, to_ref: st.to }
              : st.kind === "key"
                ? { do: "press", ref: st.ref, keys: st.keys }
                : st.kind === "scroll"
                  ? { do: "scroll", ref: st.ref, direction: st.dir }
                  : st.kind === "zoom"
                    ? { do: "zoom", ref: st.ref!, direction: st.dir }
                    : { do: st.kind, ref: st.ref, modifiers: st.mods };
    }
    if (done) await ctx.bridge.settle(50, 600);
    const r = await ctx.exec.run(cmd, { trusted: trusted && (cmd.do === "click" || cmd.do === "type") });
    if (!r.ok) return { n: k, ok: false, refs: [], expect: "checked", error: `${tr("bước", "step")} ${done + 1}: ${r.error}` };
    done++;
  }
  if (!done && steps.some((st) => st.kind !== "wait")) return { n: k, ok: false, refs: [], expect: "checked", error: skipped.join("; ") || tr("không có bước nào làm được", "no step could run") };
  ctx.emit({ type: "step", text: `${tr("Câu", "Q")} ${k}: ${done} ${tr("bước", "step(s)")}${skipped.length ? ` — ${tr("bỏ qua", "skipped")}: ${skipped.join("; ")}` : ""}`, ok: true, icon: "quiz" });
  return { n: k, ok: true, refs: [], expect: "checked" };
}

async function type(run: QuizRun, k: number, g: number, text: string, byRef: Map<number, GlobalNode>): Promise<FillReport> {
  const node = byRef.get(g);
  if (!node || node.kind !== "el") return { n: k, ok: false, refs: [], expect: "value", error: tr("ô không có trên màn hình", "no such field on the screen") };
  if (!text.trim()) return { n: k, ok: false, refs: [], expect: "value", error: tr("model không đưa ra đáp án", "the model gave no answer") };
  const cmd: Command = node.tag === "select" || node.options?.length ? { do: "select", ref: g, value: text } : { do: "type", ref: g, text };
  // Never with Enter: checking the answer is the user's press.
  const r = await run.ctx.exec.run(cmd, { trusted: cmd.do === "type" && !!run.profile?.preferCdp });
  run.ctx.emit({ type: "step", text: `${tr("Câu", "Q")} ${k}: ${tr("điền", "typed")} "${text.slice(0, 50)}"${r.ok ? "" : ` — ${r.error}`}`, ok: r.ok, icon: "quiz" });
  return { n: k, ok: r.ok, refs: [g], expect: "value", value: text, error: r.error };
}

/** Check what was filled (redo with real input where the page ignored it) and sum up. */
async function finish(run: QuizRun, reports: FillReport[], lines: string[], say: string[]): Promise<SkillResult> {
  const { ctx } = run;
  await ctx.bridge.settle(60, 800);
  const fixed = await verifyAndRepair(run, reports);
  if (fixed > 0 && !run.profile?.preferCdp) await saveProfile(run, { preferCdp: true });
  const ok = reports.filter((r) => r.ok).length;
  const failed = reports.filter((r) => !r.ok);
  const out = [tr(`Đã điền ${ok} câu:`, `Filled ${ok}:`), ...lines];
  if (failed.length) out.push(tr("Không điền được: ", "Could not fill: ") + failed.map((f) => `${tr("câu", "Q")} ${f.n} (${f.error || tr("trang không nhận", "the page did not take it")})`).join(", ") + ".");
  out.push(...say);
  return { summary: out.join("\n") };
}

/** Verify fills after the page settled; retry failures with trusted input. Returns how many were fixed. */
async function verifyAndRepair(run: QuizRun, reports: FillReport[]): Promise<number> {
  const { ctx } = run;
  let fixed = 0;
  for (const rep of reports) {
    if (!rep.ok) continue;
    for (const ref of rep.refs) {
      let v: { ok: boolean; actual?: string };
      try {
        v = (await ctx.bridge.onRef("verify", ref, (r) => ({ ref: r, expect: rep.expect, value: rep.value }))).res;
      } catch {
        continue; // element gone: the page moved on by itself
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
        ctx.emit({ type: "step", text: tr("Trang bỏ qua sự kiện giả lập → đã điền lại bằng CDP", "The page ignored synthetic events → refilled with CDP"), ok: true, icon: "warn" });
      } else rep.ok = false;
    }
  }
  return fixed;
}
