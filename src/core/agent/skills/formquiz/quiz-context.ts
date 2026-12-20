// State of one press of "Solve": the screen being answered and where.

import type { SiteProfile } from "../../../../shared/types";
import { hostOf } from "../../../../shared/util";
import type { AgentContext } from "../../context";

export interface QuizRun {
  ctx: AgentContext;
  instruction: string;
  host: string;
  profile: SiteProfile | null;
  /** The whole page, not just the screen (the agent's answer_quiz on a long form). */
  wholePage?: boolean;
}


export async function newRun(ctx: AgentContext, instruction: string): Promise<QuizRun> {
  const host = hostOf(await ctx.bridge.url());
  return { ctx, instruction, host, profile: host ? await ctx.profiles.get(host) : null };
}

export async function saveProfile(run: QuizRun, patch: Partial<SiteProfile>): Promise<void> {
  if (!run.host) return;
  run.profile = await run.ctx.profiles.update(run.host, patch);
}
