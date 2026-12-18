// Native form controls: radio / checkbox groups, text fields, selects.
// Covers Moodle, Canvas, Jotform, SurveyMonkey, MS Forms and plain HTML forms.

import { accessibleName, deepQueryAll, isUsable, labelElOf } from "../dom";
import { answeredChoice, optionLabel, questionTextFor, type QuestionExtractor, type RawQuestion } from "./base";

const TEXT_TYPES = /^(text|email|tel|url|number|date|time|datetime-local|month|week|)$/;

export class NativeExtractor implements QuestionExtractor {
  readonly name = "native";

  extract(): { questions: RawQuestion[]; confidence: number } {
    const questions: RawQuestion[] = [];

    // Radio + checkbox groups
    const choiceInputs = deepQueryAll("input[type=radio],input[type=checkbox]").filter(isUsable) as HTMLInputElement[];
    const groups = new Map<unknown, HTMLInputElement[]>();
    const nameCount = new Map<string, number>();
    for (const i of choiceInputs) if (i.name) nameCount.set(`${i.type}:${i.name}`, (nameCount.get(`${i.type}:${i.name}`) || 0) + 1);
    for (const i of choiceInputs) {
      const named = i.name && (i.type === "radio" || (nameCount.get(`${i.type}:${i.name}`) || 0) > 1);
      const key: unknown = named ? `${i.form ? "f" : ""}:${i.type}:${i.name}` : i.closest("fieldset,[role=group],[role=radiogroup],ul,ol,table,form") || i.parentElement;
      const arr = groups.get(key) || [];
      arr.push(i);
      groups.set(key, arr);
    }
    for (const inputs of groups.values()) {
      const options = inputs.map((el) => ({ el, label: optionLabel(el) }));
      const { text, container } = questionTextFor(inputs, inputs[0].closest("[role=radiogroup],[role=group]"));
      questions.push({
        text,
        kind: inputs[0].type === "radio" ? "single" : "multi",
        options,
        container,
        answered: answeredChoice(options),
        required: inputs.some((i) => i.required),
        source: this.name,
      });
    }

    // Single fields
    const fields = deepQueryAll("input,textarea,select").filter((el) => {
      if (el instanceof HTMLInputElement) {
        if (!TEXT_TYPES.test(el.type)) return false;
        if (el.type === "search" || /^(q|query|search|s)$/i.test(el.name) || el.closest("[role=search],header,nav")) return false;
      }
      return isUsable(el);
    }) as (HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement)[];
    for (const el of fields) {
      const climbed = questionTextFor([el]);
      const own = fieldLabel(el);
      const text = own || climbed.text;
      const container = climbed.container;
      const kind =
        el instanceof HTMLTextAreaElement
          ? "textarea"
          : el instanceof HTMLSelectElement
            ? "dropdown"
            : el.type === "number"
              ? "number"
              : /date|time|month|week/.test(el.type)
                ? "date"
                : "text";
      const q: RawQuestion = {
        text,
        kind,
        input: el,
        container,
        answered: el instanceof HTMLSelectElement ? el.selectedIndex > 0 : !!el.value.trim(),
        required: el.required,
        source: this.name,
      };
      if (el instanceof HTMLSelectElement) {
        q.options = Array.from(el.options)
          .filter((o) => !o.disabled && o.value !== "" && !/^(choose|select|chọn|--)/i.test(o.text.trim()))
          .map((o) => ({ el: o, label: o.text.trim() }));
      }
      questions.push(q);
    }
    return { questions, confidence: questions.length ? 0.9 : 0 };
  }
}

/** A field's own label (label element, aria-label/-labelledby, placeholder), if it has one. */
function fieldLabel(el: Element): string {
  const hasOwn = !!labelElOf(el) || el.hasAttribute("aria-label") || el.hasAttribute("aria-labelledby") || !!(el as HTMLInputElement).placeholder;
  if (!hasOwn) return "";
  const t = accessibleName(el);
  return t.length >= 2 ? t : "";
}
