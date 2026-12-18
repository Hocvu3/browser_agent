// FormQuizSkill: drives the quiz state machine until Done.

import { checkAbort, type AgentContext, type Skill, type SkillResult } from "../../context";
import { newRun } from "./quiz-context";
import { DoneState, ObserveState, type QuizState } from "./states";
import { tr } from "../../../../shared/i18n";

const MAX_TRANSITIONS = 600;

export class FormQuizSkill implements Skill {
  readonly name = "formquiz";

  async run(ctx: AgentContext, instruction: string): Promise<SkillResult> {
    const run = await newRun(ctx, instruction);
    let state: QuizState | null = new ObserveState();
    let last: QuizState = state;
    for (let i = 0; state && i < MAX_TRANSITIONS; i++) {
      checkAbort(ctx);
      last = state;
      state = await state.run(run);
    }
    const done = last instanceof DoneState ? last : new DoneState(tr(`Đã dừng sau ${MAX_TRANSITIONS} bước. Đã trả lời ${run.answered} câu.`, `Stopped after ${MAX_TRANSITIONS} steps. Answered ${run.answered} questions.`));
    if (run.host && run.answered > 0) await ctx.profiles.recordSuccess(run.host);
    else if (run.host && run.answered === 0) await ctx.profiles.recordFailure(run.host);
    const notes = run.notes.length ? tr(` Ghi chú: ${run.notes.slice(0, 4).join("; ")}.`, ` Notes: ${run.notes.slice(0, 4).join("; ")}.`) : "";
    return { summary: done.summary + notes, askedUser: done.askedUser };
  }
}
