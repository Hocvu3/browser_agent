// State of one press of "Solve": the screen being answered and where.

import type { PageModel, SiteProfile } from "../../../../shared/types";
import { hostOf } from "../../../../shared/util";
import type { AgentContext } from "../../context";

export interface QuizRun {
  ctx: AgentContext;
  instruction: string;
  host: string;
  profile: SiteProfile | null;
  /** Page model of the screen being answered. */
  pm: PageModel | null;
}

/** Reads of the screen per press: the first, then up to two more when no question shows yet. */
export const QUIZ_TRIES = 3;

export async function newRun(ctx: AgentContext, instruction: string): Promise<QuizRun> {
  const host = hostOf(await ctx.bridge.url());
  return { ctx, instruction, host, profile: host ? await ctx.profiles.get(host) : null, pm: null };
}

export async function saveProfile(run: QuizRun, patch: Partial<SiteProfile>): Promise<void> {
  if (!run.host) return;
  run.profile = await run.ctx.profiles.update(run.host, patch);
}
