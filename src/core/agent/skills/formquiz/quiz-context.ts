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
  submitted: boolean;
  /** Fingerprints on which the Check button was already pressed. */
  checked: Set<string>;
  notes: string[];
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
  };
}

export async function saveProfile(run: QuizRun, patch: Partial<SiteProfile>): Promise<void> {
  if (!run.host) return;
  run.profile = await run.ctx.profiles.update(run.host, patch);
}
