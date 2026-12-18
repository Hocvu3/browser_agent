// The extractor chain: profile → (native ∪ aria) → structural. Produces the
// PageModel the quiz skill works on. Runs in the content script of each frame.

import type { PageModel, Question } from "../../../shared/types";
import { clean, hash } from "../../../shared/util";
import { deepQueryAll, isChecked, isVisible, rectOf, refs, textOf } from "../dom";
import type { RawQuestion } from "./base";
import { AriaExtractor } from "./aria";
import { NativeExtractor } from "./native";
import { StructuralExtractor } from "./structural";

export function extractPageModel(frameId: number): PageModel {
  let raw: RawQuestion[] = [];
  let confidence = 0;
  let extractor = "none";

  {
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
    media: mediaIn(q.container),
  }));

  const bodyText = clean(document.body?.innerText || "", 20000);
  const progress = /(?:câu|question|q|câu hỏi)\s*(\d{1,3})\s*(?:\/|of|trên|\/\s*)\s*(\d{1,3})/i.exec(bodyText);
  const timer = /\b(\d{1,2}:\d{2}(?::\d{2})?)\b/.exec(bodyText);

  return {
    frameId,
    url: location.href,
    title: document.title,
    questions,
    progress: progress ? `${progress[1]}/${progress[2]}` : undefined,
    timer: timer ? timer[1] : undefined,
    context: passageText(raw),
    confidence,
    fingerprint: hash(location.pathname + "\n" + questions.map((q) => q.text + "|" + (q.options || []).map((o) => o.label).join(",")).join("\n")),
    extractor,
    media: pageMedia(raw),
  };
}

const MEDIA_SEL = "img,audio,video,svg image,[role=img],canvas";

/** One line per image / audio / video: what it is, its alt text or caption, and its file name. */
function describeMedia(el: Element): string | null {
  const tag = el.localName;
  const file = (u: string | null | undefined) => {
    if (!u || u.startsWith("data:")) return "";
    try {
      const url = new URL(u, location.href);
      return url.href.length > 160 ? url.origin + url.pathname.slice(0, 120) : url.href;
    } catch {
      return "";
    }
  };
  if (tag === "img") {
    const r = rectOf(el);
    if (r.width < 40 || r.height < 30) return null; // icons, spacers
    const alt = clean(el.getAttribute("alt") || el.getAttribute("title") || "", 120);
    const src = file((el as HTMLImageElement).currentSrc || (el as HTMLImageElement).src);
    return `image${alt ? `: "${alt}"` : ""}${src ? ` (${src})` : ""}`;
  }
  if (tag === "audio" || tag === "video") {
    const m = el as HTMLMediaElement;
    const src = file(m.currentSrc || m.src || el.querySelector("source")?.getAttribute("src"));
    const label = clean(el.getAttribute("aria-label") || el.getAttribute("title") || "", 80);
    const track = el.querySelector("track[kind=captions],track[kind=subtitles]")?.getAttribute("src");
    return `${tag}${label ? `: "${label}"` : ""}${src ? ` (${src})` : ""}${track ? ` captions: ${file(track)}` : ""}`;
  }
  if (tag === "canvas") {
    const r = rectOf(el);
    return r.width > 80 && r.height > 60 ? "canvas drawing (not readable as text)" : null;
  }
  const label = clean(el.getAttribute("aria-label") || "", 120);
  return label ? `image: "${label}"` : null;
}

function mediaIn(container: Element): string[] | undefined {
  const out: string[] = [];
  for (const el of deepQueryAll(MEDIA_SEL, container)) {
    if (out.length >= 4 || !isVisible(el)) continue;
    const d = describeMedia(el);
    if (d && !out.includes(d)) out.push(d);
  }
  return out.length ? out : undefined;
}

/** Media outside the question blocks (a shared picture, a listening clip). */
function pageMedia(raw: RawQuestion[]): string[] | undefined {
  const containers = raw.map((q) => q.container);
  const out: string[] = [];
  for (const el of deepQueryAll(MEDIA_SEL)) {
    if (out.length >= 8) break;
    if (containers.some((c) => c.contains(el)) || !isVisible(el)) continue;
    if (el.closest("nav,header,footer,[role=navigation],[role=banner]")) continue;
    const d = describeMedia(el);
    if (d && !out.includes(d)) out.push(d);
  }
  return out.length ? out : undefined;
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
