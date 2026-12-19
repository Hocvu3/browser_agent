// The quiz screens answered so far in this chat, as short notes made on the device (no model call),
// so a question that refers back ("the number in question 1", "the passage on the first page") can
// be answered. Kept cheap:
//   - one note per screen, at most NOTE_CHARS: the question and passage, not the options (what
//     was chosen is on its "→" line);
//   - off in Settings → Quiz (quizMemory) when a quiz never refers back;
//   - sent oldest first and only appended to, so the start of the request stays the same from
//     press to press and providers can cache it;
//   - past MAX_NOTES it is cut once down to KEEP_NOTES (not by one each press, which would change
//     the start of the request every time);
//   - a new chat or another site starts over; the same screen solved again replaces its note.

import type { QuizLog } from "../../context";

export const NOTE_CHARS = 400;
export const MAX_NOTES = 10;
export const KEEP_NOTES = 6;

/**
 * The screen's text as a short note: the question and any passage. The answer elements are left
 * out (what was chosen goes on the "→" line); only one already ticked stays ("[Paris ✓]").
 */
export function screenNote(text: string): string {
  const s = text
    .replace(/\[\d+ [\w-]+(?: "([^"]*)")?([^\]]*)\]/g, (_, name: string | undefined, rest: string) => (/✓/.test(rest) ? `[${(name || "…").slice(0, 60)} ✓]` : " "))
    .replace(/\s*«[^»]*»\s*/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
  return s.length > NOTE_CHARS ? s.slice(0, NOTE_CHARS - 1) + "…" : s;
}

/** Start over when the quiz moved to another site. */
export function logFor(log: QuizLog, host: string): QuizLog {
  if (log.host !== host) {
    log.host = host;
    log.entries = [];
  }
  return log;
}

/** The notes as they go into the request, or "" when there are none. */
export function renderLog(log: QuizLog): string {
  if (!log.entries.length) return "";
  return `Earlier screens of this quiz, oldest first (use them only when a question refers back to them):\n${log.entries.map((e, i) => `#${i + 1} ${e.text}`).join("\n")}\n\n`;
}

/** Note a solved screen and what was answered on it. */
export function addNote(log: QuizLog, screenText: string, answers: string[]): void {
  const key = screenNote(screenText);
  if (!key) return;
  const text = `${key}${answers.length ? `\n  → ${answers.join("; ").slice(0, 200)}` : ""}`;
  const last = log.entries[log.entries.length - 1];
  // The same screen again (solved twice): its note is replaced, not repeated.
  if (last && last.key === key) log.entries[log.entries.length - 1] = { key, text };
  else log.entries.push({ key, text });
  if (log.entries.length > MAX_NOTES) log.entries.splice(0, log.entries.length - KEEP_NOTES);
}
