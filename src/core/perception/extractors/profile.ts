// Applies a learnt SiteProfile: selectors saved after a previous success (or
// taught by the LLM once). Zero model calls, a few milliseconds.

import { accessibleName, deepQueryAll, isChecked, isUsable, isVisible, textOf } from "../dom";
import { MULTI_HINT, questionTextFor, type ExtractContext, type QuestionExtractor, type RawQuestion } from "./base";
import { NativeExtractor } from "./native";
import { AriaExtractor } from "./aria";

export class ProfileExtractor implements QuestionExtractor {
  readonly name = "profile";

  extract(ctx: ExtractContext): { questions: RawQuestion[]; confidence: number } {
    const p = ctx.profile;
    if (!p?.question) return { questions: [], confidence: 0 };
    let containers: Element[] = [];
    try {
      containers = deepQueryAll(p.question).filter(isVisible);
    } catch {
      return { questions: [], confidence: 0 };
    }
    const questions: RawQuestion[] = [];
    for (const c of containers) {
      let optEls: Element[] = [];
      if (p.option) {
        try {
          optEls = deepQueryAll(p.option, c).filter(isUsable);
        } catch {
          /* bad selector */
        }
      }
      let text = "";
      if (p.text) {
        try {
          const t = c.querySelector(p.text);
          if (t) text = textOf(t, 500);
        } catch {
          /* bad selector */
        }
      }
      if (optEls.length) {
        if (!text) text = questionTextFor(optEls, c).text;
        const options = optEls.map((el) => ({ el, label: accessibleName(el) }));
        const anyCheckbox = optEls.some((o) => (o as HTMLInputElement).type === "checkbox" || o.getAttribute("role") === "checkbox");
        questions.push({
          text,
          kind: anyCheckbox || MULTI_HINT.test(text) ? "multi" : "single",
          options,
          container: c,
          answered: optEls.some((o) => isChecked(o) === true),
          source: this.name,
        });
      }
    }
    if (!questions.length) {
      // Profile has containers but no option selector: reuse the semantic
      // extractors and keep what falls inside the containers.
      const inside = (q: RawQuestion) => containers.some((c) => c.contains(q.container) || q.container.contains(c) || (q.options || []).some((o) => c.contains(o.el)));
      for (const ex of [new NativeExtractor(), new AriaExtractor()]) questions.push(...ex.extract().questions.filter(inside));
    }
    return { questions, confidence: questions.length ? 0.95 : 0 };
  }
}
