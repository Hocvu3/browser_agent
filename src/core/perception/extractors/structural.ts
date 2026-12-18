// Div-based quizzes with no semantics (Kahoot/Quizizz-like tiles, Azota/OLM
// answer buttons, custom React quizzes): find clusters of similar clickable
// siblings and take the text before them as the question.

import { clean } from "../../../shared/util";
import { accessibleName, isChecked, isInteractive, isVisible, parentOf, resetPointerBudget, walk } from "../dom";
import { MULTI_HINT, questionTextFor, type QuestionExtractor, type RawQuestion } from "./base";
import { CONTROL_RES } from "./controls";

function signature(el: Element): string {
  const cls = typeof (el as HTMLElement).className === "string" ? (el as HTMLElement).className.split(/\s+/)[0] || "" : "";
  return `${el.localName}.${cls.replace(/\d+/g, "")}`;
}

export class StructuralExtractor implements QuestionExtractor {
  readonly name = "structural";

  extract(): { questions: RawQuestion[]; confidence: number } {
    resetPointerBudget();
    const cands: Element[] = [];
    for (const el of walk(document.body)) {
      if (el.closest("nav,header,footer,[role=navigation],[role=banner]")) continue;
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement || el.localName === "a" && (el as HTMLAnchorElement).href && !/#|javascript:/.test((el as HTMLAnchorElement).getAttribute("href") || "")) continue;
      if (!isInteractive(el) || !isVisible(el)) continue;
      const label = accessibleName(el);
      if (!label || label.length > 220) continue;
      if (Object.values(CONTROL_RES).some((re) => re.test(label.toLowerCase().replace(/[^\p{L}\p{N} ]+/gu, " ").trim()))) continue;
      cands.push(el);
    }
    if (cands.length < 2) return { questions: [], confidence: 0 };

    // For each candidate, the group container is the first ancestor (≤4 up)
    // that holds at least one other candidate.
    const count = new Map<Element, number>();
    for (const c of cands) {
      let a = parentOf(c);
      for (let i = 0; a && i < 4; i++, a = parentOf(a)) count.set(a, (count.get(a) || 0) + 1);
    }
    const groups = new Map<Element, Element[]>();
    for (const c of cands) {
      let a = parentOf(c);
      for (let i = 0; a && i < 4; i++, a = parentOf(a)) {
        if ((count.get(a) || 0) >= 2) {
          const arr = groups.get(a) || [];
          arr.push(c);
          groups.set(a, arr);
          break;
        }
      }
    }

    const questions: RawQuestion[] = [];
    const taken = new Set<Element>();
    // Smallest groups first so nested clusters win over page-wide ones.
    const sorted = [...groups.entries()].sort((x, y) => x[1].length - y[1].length);
    for (const [container, membersAll] of sorted) {
      const members = membersAll.filter((m) => !taken.has(m));
      if (members.length < 2 || members.length > 10) continue;
      // keep the majority signature (similar-looking siblings)
      const sigs = new Map<string, number>();
      for (const m of members) sigs.set(signature(m), (sigs.get(signature(m)) || 0) + 1);
      const [topSig, topN] = [...sigs.entries()].sort((a, b) => b[1] - a[1])[0];
      const opts = topN >= 2 ? members.filter((m) => signature(m) === topSig) : members;
      const labels = opts.map((o) => clean(accessibleName(o), 200));
      // question palettes (1 2 3 4 … ) are navigation, not answers
      if (labels.length >= 6 && labels.every((l, i) => /^\d{1,3}$/.test(l) && (i === 0 || Number(l) === Number(labels[i - 1]) + 1))) continue;
      const { text } = questionTextFor(opts, container);
      if (!text) continue;
      opts.forEach((o) => taken.add(o));
      questions.push({
        text,
        kind: MULTI_HINT.test(text) ? "multi" : "single",
        options: opts.map((el, i) => ({ el, label: labels[i] })),
        container,
        answered: opts.some((o) => isChecked(o) === true),
        source: this.name,
      });
    }
    return { questions, confidence: questions.length ? 0.6 : 0 };
  }
}
