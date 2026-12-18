// ARIA widgets: role=radiogroup/radio, role=checkbox lists, role=listbox
// dropdowns. Covers Google Forms and most component libraries.

import { accessibleName, deepQueryAll, isChecked, isVisible, parentOf } from "../dom";
import { lca, questionTextFor, type QuestionExtractor, type RawQuestion } from "./base";

export class AriaExtractor implements QuestionExtractor {
  readonly name = "aria";

  extract(): { questions: RawQuestion[]; confidence: number } {
    const questions: RawQuestion[] = [];
    const used = new Set<Element>();
    const notNative = (el: Element) => !(el instanceof HTMLInputElement);

    // radiogroups
    for (const g of deepQueryAll("[role=radiogroup]")) {
      if (!isVisible(g)) continue;
      const radios = deepQueryAll("[role=radio]", g).filter((r) => notNative(r) && isVisible(r));
      if (!radios.length) continue;
      radios.forEach((r) => used.add(r));
      const { text, container } = questionTextFor(radios, g);
      const options = radios.map((el) => ({ el, label: accessibleName(el) }));
      questions.push({ text, kind: "single", options, container, answered: radios.some((r) => isChecked(r) === true), required: g.getAttribute("aria-required") === "true", source: this.name });
    }
    // loose radios / checkboxes, grouped by their closest list/group or parent
    for (const role of ["radio", "checkbox"] as const) {
      const loose = deepQueryAll(`[role=${role}]`).filter((r) => notNative(r) && !used.has(r) && isVisible(r));
      const groups = new Map<Element, Element[]>();
      for (const r of loose) {
        const key = r.closest("[role=list],[role=group],fieldset,[role=listbox]") || parentOf(parentOf(r) || r) || document.body;
        const arr = groups.get(key) || [];
        arr.push(r);
        groups.set(key, arr);
      }
      for (const [key, members] of groups) {
        members.forEach((m) => used.add(m));
        const { text, container } = questionTextFor(members, key.getAttribute("aria-labelledby") ? key : lca(members));
        const options = members.map((el) => ({ el, label: accessibleName(el) }));
        questions.push({
          text,
          kind: role === "radio" ? "single" : "multi",
          options,
          container,
          answered: members.some((m) => isChecked(m) === true),
          source: this.name,
        });
      }
    }
    // custom dropdowns (listbox with options, or a combobox owning one)
    for (const lb of deepQueryAll("[role=listbox]")) {
      if (lb instanceof HTMLSelectElement) continue;
      const opts = deepQueryAll("[role=option]", lb);
      if (opts.length < 2) continue;
      const trigger = lb.closest("[role=combobox]") || lb;
      if (!isVisible(trigger)) continue;
      const { text, container } = questionTextFor([trigger], lb.getAttribute("aria-labelledby") ? lb : null);
      const options = opts
        .map((el) => ({ el, label: accessibleName(el) }))
        .filter((o) => o.label && !/^(choose|select|chọn)\b/i.test(o.label));
      const selected = opts.find((o) => o.getAttribute("aria-selected") === "true");
      questions.push({
        text,
        kind: "dropdown",
        options,
        input: trigger,
        container,
        answered: !!selected && !/^(choose|select|chọn)\b/i.test(accessibleName(selected)),
        source: this.name,
      });
    }
    return { questions, confidence: questions.length ? 0.85 : 0 };
  }
}
