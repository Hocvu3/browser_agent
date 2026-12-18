// Shared pieces of the question extractors (Strategy pattern: each extractor
// is one strategy; the chain in index.ts picks the most confident result).

import type { QuestionKind, SiteProfile } from "../../../shared/types";
import { clean } from "../../../shared/util";
import { accessibleName, isChecked, isVisible, labelElOf, parentOf, textOf } from "../dom";

export interface RawOption {
  el: Element;
  label: string;
}

export interface RawQuestion {
  text: string;
  kind: QuestionKind;
  options?: RawOption[];
  input?: Element;
  container: Element;
  answered: boolean;
  required?: boolean;
  source: string;
}

export interface ExtractContext {
  profile?: SiteProfile | null;
}

export interface QuestionExtractor {
  readonly name: string;
  /** Confidence 0..1 that the questions found are right. */
  extract(ctx: ExtractContext): { questions: RawQuestion[]; confidence: number };
}

export function lca(els: Element[]): Element {
  if (els.length === 1) return parentOf(els[0]) || els[0];
  const chain = (e: Element) => {
    const out: Element[] = [];
    let c: Element | null = e;
    while (c) {
      out.push(c);
      c = parentOf(c);
    }
    return out;
  };
  const first = chain(els[0]);
  for (const anc of first) {
    if (els.every((e) => containsDeep(anc, e))) return anc;
  }
  return document.body;
}

export function containsDeep(anc: Element, el: Element): boolean {
  let c: Element | null = el;
  while (c) {
    if (c === anc) return true;
    c = parentOf(c);
  }
  return false;
}

/** Visible text inside `root`, excluding the subtrees in `exclude`. */
export function textExcluding(root: Element, exclude: Element[], max = 500): string {
  const ex = exclude.flatMap((e) => {
    const lab = labelElOf(e);
    return lab ? [e, lab] : [e];
  });
  let out = "";
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const p = n.parentElement;
    if (!p || p.closest("script,style,noscript,button,[role=button],select,option")) continue;
    if (ex.some((e) => e === p || e.contains(p))) continue;
    const t = n.textContent?.trim();
    if (!t) continue;
    if (!isVisible(p)) continue;
    out += " " + t;
    if (out.length > max * 2) break;
  }
  return clean(out, max);
}

/**
 * Find the question text for a set of option/input elements: ARIA label of
 * the group, a fieldset legend, or the nearest ancestor that has text of its
 * own besides the options.
 */
export function questionTextFor(members: Element[], group?: Element | null): { text: string; container: Element } {
  if (group) {
    const lb = group.getAttribute("aria-labelledby");
    const al = group.getAttribute("aria-label");
    if (lb || al) {
      const t = accessibleName(group);
      if (t && t.length > 1) return { text: t, container: climbToText(group, members).container };
    }
  }
  const fs = members[0].closest("fieldset");
  if (fs && members.every((m) => fs.contains(m))) {
    const legend = fs.querySelector("legend");
    const t = legend ? textOf(legend, 500) : "";
    if (t) return { text: t, container: fs };
  }
  return climbToText(group || lca(members), members);
}

function climbToText(start: Element, members: Element[]): { text: string; container: Element } {
  let cur: Element | null = start;
  for (let i = 0; cur && i < 5 && cur !== document.body; i++) {
    const t = textExcluding(cur, members);
    if (t.length >= 2 && !NOT_QUESTION.test(t)) return { text: t, container: cur };
    // Text may sit in a previous sibling of the options block.
    let sib = cur.previousElementSibling;
    for (let k = 0; sib && k < 3; k++, sib = sib.previousElementSibling) {
      const st = textOf(sib, 500);
      if (st.length >= 2 && !NOT_QUESTION.test(st) && isVisible(sib)) return { text: st, container: parentOf(cur) || cur };
    }
    cur = parentOf(cur);
  }
  return { text: "", container: start };
}

/** Timers, counters and scores are not question text. */
const NOT_QUESTION = /^[\d\s:.,%/]+$/;

export function optionLabel(el: Element): string {
  let t = accessibleName(el);
  if (!t && el instanceof HTMLInputElement) {
    const sib = el.nextElementSibling || el.parentElement?.nextElementSibling;
    if (sib) t = textOf(sib, 200);
  }
  return t;
}

export function answeredChoice(opts: RawOption[]): boolean {
  return opts.some((o) => isChecked(o.el) === true);
}

export const MULTI_HINT = /(chọn (tất cả|nhiều|các)|nhiều đáp án|select all|choose all|all that apply|check all|chọn \d+ đáp án|select (two|three|\d+))/i;
