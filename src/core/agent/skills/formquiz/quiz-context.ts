// Shared state of one FormQuiz run, passed between the states.

import type { PageModel, SiteProfile } from "../../../../shared/types";
import { hostOf } from "../../../../shared/util";
import type { AgentContext } from "../../context";

export interface QuizRun {
  ctx: AgentContext;
  instruction: string;
  host: string;
  profile: SiteProfile | null;
  /** Page model of the current step (refreshed by Observe). */
  pm: PageModel | null;
  /** How many times each fingerprint was observed (loop guard). */
  seen: Map<string, number>;
  answered: number;
  pages: number;
  llmLearned: boolean;
  startClicks: number;
  stuckRounds: number;
  /** Since when no question has been on screen (between-questions screens). */
  idleSince?: number;
  submitted: boolean;
  /** Fingerprints on which the Check button was already pressed. */
  checked: Set<string>;
  notes: string[];
  /** Questions already filled on the current screen (never re-answer them: a second click un-ticks a box). */
  filled: Set<string>;
}

export function qKey(q: { text: string; options?: { label: string }[] }): string {
  return q.text + "|" + (q.options || []).map((o) => o.label).join(",");
}

export async function newRun(ctx: AgentContext, instruction: string): Promise<QuizRun> {
  const host = hostOf(await ctx.bridge.url());
  return {
    ctx,
    instruction,
    host,
    profile: host ? await ctx.profiles.get(host) : null,
    pm: null,
    seen: new Map(),
    answered: 0,
    pages: 0,
    llmLearned: false,
    startClicks: 0,
    stuckRounds: 0,
    submitted: false,
    checked: new Set(),
    notes: [],
    filled: new Set(),
  };
}

export async function saveProfile(run: QuizRun, patch: Partial<SiteProfile>): Promise<void> {
  if (!run.host) return;
  run.profile = await run.ctx.profiles.update(run.host, patch);
}
