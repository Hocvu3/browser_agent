// Generalises refs the LLM pointed at (question options, text, controls) into
// CSS selectors, validated against the live DOM, so the next page and the
// next visit need no model call to understand the layout.

import type { SiteProfile } from "../../shared/types";
import { cssPath, deepQueryAll, refs } from "./dom";
import { lca } from "./extractors/base";

function stableClasses(el: Element): string[] {
  return Array.from(el.classList).filter((c) => /^[a-zA-Z][\w-]*$/.test(c) && !/\d{3,}|^(css|sc|jsx|svelte|emotion|ng)-/.test(c) && c.length < 40);
}

function simpleSelector(el: Element): string {
  const cls = stableClasses(el).slice(0, 2);
  const role = el.getAttribute("role");
  return el.localName + (cls.length ? "." + cls.join(".") : "") + (role ? `[role="${role}"]` : "");
}

function safeCount(sel: string, root: ParentNode = document): number {
  try {
    return deepQueryAll(sel, root).length;
  } catch {
    return -1;
  }
}

export function learnProfile(
  groups: { optionRefs: number[]; textRef?: number }[],
  controls: Partial<Record<"next" | "submit" | "check" | "start", number>>,
): Partial<SiteProfile> {
  const out: Partial<SiteProfile> = {};
  const gs = groups
    .map((g) => ({ opts: g.optionRefs.map((r) => refs.get(r)).filter(Boolean) as Element[], text: g.textRef != null ? refs.get(g.textRef) : null }))
    .filter((g) => g.opts.length);
  if (gs.length) {
    // Question container: the LCA of each group's options (plus its text).
    const containers = gs.map((g) => lca(g.text ? [...g.opts, g.text] : g.opts));
    const candidates = [simpleSelector(containers[0]), cssPath(containers[0])];
    for (const sel of candidates) {
      const n = safeCount(sel);
      if (n >= containers.length && n <= Math.max(containers.length * 3, containers.length + 5)) {
        out.question = sel;
        break;
      }
    }
    if (out.question) {
      const optSel = simpleSelector(gs[0].opts[0]);
      if (gs.every((g, i) => safeCount(optSel, containers[i]) === g.opts.length)) out.option = optSel;
      if (gs[0].text) {
        const tSel = simpleSelector(gs[0].text);
        if (safeCount(tSel, containers[0]) === 1) out.text = tSel;
      }
    }
  }
  for (const [k, ref] of Object.entries(controls)) {
    if (ref == null) continue;
    const el = refs.get(ref);
    if (!el) continue;
    for (const sel of [simpleSelector(el), cssPath(el)]) {
      if (safeCount(sel) === 1) {
        (out as Record<string, string>)[k] = sel;
        break;
      }
    }
  }
  return out;
}
