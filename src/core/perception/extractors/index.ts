// The extractor chain: profile → (native ∪ aria) → structural. Produces the
// PageModel the quiz skill works on. Runs in the content script of each frame.

import type { PageModel, Question, SiteProfile } from "../../../shared/types";
import { clean, hash } from "../../../shared/util";
import { deepQueryAll, isChecked, isVisible, refs, textOf } from "../dom";
import type { RawQuestion } from "./base";
import { AriaExtractor } from "./aria";
import { findControls } from "./controls";
import { NativeExtractor } from "./native";
import { ProfileExtractor } from "./profile";
import { StructuralExtractor } from "./structural";

export function extractPageModel(frameId: number, profile?: SiteProfile | null): PageModel {
  let raw: RawQuestion[] = [];
  let confidence = 0;
  let extractor = "none";

  const prof = new ProfileExtractor().extract({ profile });
  if (prof.questions.length) {
    raw = prof.questions;
    confidence = prof.confidence;
    extractor = "profile";
  } else {
    const native = new NativeExtractor().extract();
    const aria = new AriaExtractor().extract();
    raw = [...native.questions, ...aria.questions];
    if (raw.length) {
      confidence = Math.max(native.confidence, aria.confidence);
      extractor = [native.questions.length && "native", aria.questions.length && "aria"].filter(Boolean).join("+");
    } else {
      const st = new StructuralExtractor().extract();
      raw = st.questions;
      confidence = st.confidence;
      extractor = st.questions.length ? "structural" : "none";
    }
  }

  // Drop duplicates (same option elements found twice) and keep DOM order.
  const seen = new Set<Element>();
  raw = raw.filter((q) => {
    const key = q.input || q.options?.[0]?.el;
    if (!key) return false;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  raw.sort((a, b) => {
    const ea = a.input || a.options![0].el;
    const eb = b.input || b.options![0].el;
    return ea.compareDocumentPosition(eb) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
  });

  const exclude = new Set<Element>();
  for (const q of raw) {
    for (const o of q.options || []) exclude.add(o.el);
    if (q.input) exclude.add(q.input);
  }

  const questions: Question[] = raw.map((q, i) => ({
    qid: `q${i + 1}`,
    text: q.text || "(no question text found)",
    kind: q.kind,
    options: q.options?.map((o) => ({
      ref: refs.refOf(o.el),
      label: o.label || "(no label)",
      selected: o.el instanceof HTMLOptionElement ? o.el.selected : isChecked(o.el) === true,
    })),
    inputRef: q.input ? refs.refOf(q.input) : undefined,
    answered: q.answered,
    required: q.required,
    source: q.source,
  }));

  const controls = findControls(exclude, profile);
  const bodyText = clean(document.body?.innerText || "", 20000);
  const progress = /(?:câu|question|q|câu hỏi)\s*(\d{1,3})\s*(?:\/|of|trên|\/\s*)\s*(\d{1,3})/i.exec(bodyText);
  const timer = /\b(\d{1,2}:\d{2}(?::\d{2})?)\b/.exec(bodyText);

  return {
    frameId,
    url: location.href,
    title: document.title,
    questions,
    controls,
    progress: progress ? `${progress[1]}/${progress[2]}` : undefined,
    timer: timer ? timer[1] : undefined,
    context: passageText(raw),
    confidence,
    fingerprint: hash(location.pathname + "\n" + questions.map((q) => q.text + "|" + (q.options || []).map((o) => o.label).join(",")).join("\n")),
    extractor,
  };
}

/** Reading passages / instructions outside the question blocks (≤ 2000 chars). */
function passageText(raw: RawQuestion[]): string | undefined {
  const containers = raw.map((q) => q.container);
  let out = "";
  for (const el of deepQueryAll("h1,h2,p,blockquote,pre,article [class*=passage],[class*=instruction],[class*=description]")) {
    if (containers.some((c) => c.contains(el) || el.contains(c))) continue;
    if (!isVisible(el)) continue;
    const t = textOf(el, 1200);
    if (t.length < 25 && !/^h[12]$/.test(el.localName)) continue;
    out += t + "\n";
    if (out.length > 2000) break;
  }
  return out.trim() ? out.slice(0, 2000) : undefined;
}
