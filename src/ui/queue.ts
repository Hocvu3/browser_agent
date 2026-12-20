// Prompts typed while the agent is busy wait here and run one after the other, as in Claude Code.
// A run that ended badly (Stop, or an error) pauses the queue: what is left waits for the user.

import type { Attachment } from "../shared/attachments";

export interface Queued {
  id: string;
  text: string;
  files: Attachment[];
}

let n = 0;
export const queued = (text: string, files: Attachment[]): Queued => ({ id: `q${Date.now().toString(36)}${++n}`, text, files });

/**
 * After a run: the prompt to run next, or null. `ok`: the run ended as it should (a stopped or
 * failed run pauses the queue, so a broken key or a mistake doesn't spend more requests).
 */
export function nextAfter(queue: Queued[], ok: boolean): { next: Queued | null; paused: boolean } {
  if (!queue.length) return { next: null, paused: false };
  return ok ? { next: queue[0], paused: false } : { next: null, paused: true };
}

/** What a queued prompt shows in its line: its text, or the names of its files. */
export function queuedLabel(q: Queued): string {
  return q.text || q.files.map((f) => f.name).join(", ");
}
