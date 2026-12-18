// Finds the quiz/form navigation controls: Next, Check, Submit, Start, Prev.
// Labels are matched in English and Vietnamese (plus a few other languages).

import type { Controls, SiteProfile } from "../../../shared/types";
import { accessibleName, deepQueryAll, inViewport, isInteractive, isVisible, rectOf, refs, resetPointerBudget, walk } from "../dom";

type Kind = "next" | "submit" | "check" | "start" | "prev";

export const CONTROL_RES: Record<Kind, RegExp> = {
  check: /^(check|check answer|kiểm tra|kiem tra|kiểm tra đáp án|confirm answer|xác nhận đáp án|trả lời|answer|submit answer)$/,
  next: /^(next|next page|next question|next slide|tiếp|tiếp theo|tiếp tục|tiep|tiep theo|tiep tuc|câu tiếp|câu tiếp theo|câu sau|trang tiếp|trang sau|continue|kế tiếp|go on|skip|bỏ qua|weiter|siguiente|suivant|ok|got it)$/,
  submit: /^(submit|submit all|submit all and finish|submit quiz|submit form|gửi|gửi bài|gửi câu trả lời|nộp|nộp bài|nop bai|nộp bài thi|finish|finish attempt|finish quiz|hoàn thành|hoan thanh|kết thúc|kết thúc bài thi|turn in|done|end test|end exam|xác nhận nộp bài|send)$/,
  start: /^(start|start quiz|start attempt|attempt quiz|attempt quiz now|bắt đầu|bat dau|bắt đầu làm bài|làm bài|làm bài thi|vào thi|vào làm bài|begin|take quiz|take the quiz|play|start test|continue attempt|tiếp tục làm bài)$/,
  prev: /^(prev|previous|previous page|back|quay lại|trở lại|câu trước|trang trước|trước)$/,
};

export function normalizeLabel(s: string): string {
  return s
    .toLowerCase()
    .replace(/[←-⇿➔➡›»‹«<>›»‹«→←✓✔]/g, " ")
    .replace(/[^\p{L}\p{N} ]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function classifyControl(label: string): Kind | null {
  const n = normalizeLabel(label);
  if (!n) {
    // arrow-only buttons
    if (/[→›»>]/.test(label)) return "next";
    if (/[←‹«<]/.test(label)) return "prev";
    return null;
  }
  for (const k of ["check", "start", "submit", "next", "prev"] as Kind[]) if (CONTROL_RES[k].test(n)) return k;
  return null;
}

function bySelector(sel: string | undefined): Element | null {
  if (!sel) return null;
  try {
    return deepQueryAll(sel).find((e) => isVisible(e)) || null;
  } catch {
    return null;
  }
}

export function findControls(exclude: Set<Element>, profile?: SiteProfile | null): Controls {
  const found: Partial<Record<Kind, { el: Element; score: number }>> = {};
  // Learnt selectors win.
  for (const k of ["next", "submit", "check", "start"] as Kind[]) {
    const el = bySelector(profile?.[k as "next" | "submit" | "check" | "start"]);
    if (el) found[k] = { el, score: 25 }; // beats heuristics, loses to a confirmation dialog
  }
  resetPointerBudget(1500);
  for (const el of walk(document.body)) {
    if (exclude.has(el)) continue;
    if (!/^(button|a|input|div|span|li|label)$/.test(el.localName) && !el.getAttribute("role")) continue;
    if (!isInteractive(el)) continue;
    if (el instanceof HTMLInputElement && !/^(submit|button|image)$/.test(el.type)) continue;
    const label = accessibleName(el);
    if (!label || label.length > 40) continue;
    const kind = classifyControl(label);
    if (!kind || !isVisible(el)) continue;
    const disabled = (el as HTMLButtonElement).disabled || el.getAttribute("aria-disabled") === "true";
    let score = 10;
    if (inViewport(el)) score += 5;
    if (/^(button|input)$/.test(el.localName) || el.getAttribute("role") === "button") score += 3;
    if (disabled) score -= 8;
    if (el.closest("[role=dialog],[role=alertdialog],dialog,[aria-modal=true],.modal,[class*=modal]")) score += 12;
    score += Math.min(3, rectOf(el).top / 400); // lower on the page = more likely the form's control
    const cur = found[kind];
    if (!cur || cur.score < score) found[kind] = { el, score };
  }
  const out: Controls = { labels: {} };
  for (const [k, v] of Object.entries(found) as [Kind, { el: Element }][]) {
    out[k] = refs.refOf(v.el);
    out.labels![k] = accessibleName(v.el).slice(0, 40);
  }
  return out;
}
