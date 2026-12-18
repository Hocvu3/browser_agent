// UI language. Strings sit next to their translation at the call site:
//   tr("Đang suy nghĩ…", "Thinking…")
// The side panel sets the language from Settings (App), and the agent code runs in
// the same page, so its status lines follow too. The model itself answers in the
// user's language regardless (see prompts).

export type Lang = "vi" | "en";

let current: Lang = "vi";

export function setLang(l: Lang): void {
  current = l;
  if (typeof document !== "undefined") document.documentElement.lang = l;
}

export function getLang(): Lang {
  return current;
}

/** Pick the Vietnamese or English text for the current language. */
export function tr(vi: string, en: string): string {
  return current === "en" ? en : vi;
}

/** Default for a fresh install: the browser's language. */
export function browserLang(): Lang {
  const l = typeof navigator !== "undefined" ? navigator.language || "" : "";
  return /^vi\b/i.test(l) ? "vi" : "en";
}
