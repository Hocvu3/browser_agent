// What every skill gets to work with, and the events it reports to the UI.

import type { LLMGateway } from "../llm/gateway";
import type { ActionExecutor } from "../action/executor";
import type { ProfileRepository } from "../memory/profiles";
import type { Settings } from "../../shared/settings";
import type { TabBridge } from "./tab-bridge";
import type { Attachment } from "../../shared/attachments";

export type AgentEvent =
  | { type: "status"; text: string }
  | { type: "assistant_delta"; text: string }
  | { type: "assistant"; text: string }
  | { type: "step"; text: string; ok?: boolean; icon?: "act" | "read" | "llm" | "quiz" | "warn"; image?: string }
  | { type: "question"; text: string }
  | { type: "done"; summary: string; /** Quiz: nothing was filled (no question yet). */ empty?: boolean }
  | { type: "error"; text: string }
  | { type: "metrics"; llmCalls: number; ms: number; tokensIn: number; tokensOut: number; ttftAvg: number };

/** A question with options the user ticks (or answers in their own words). */
export interface ChoiceRequest {
  question: string;
  options: string[];
  /** Several options may be ticked. */
  multi?: boolean;
}

export interface AgentContext {
  bridge: TabBridge;
  exec: ActionExecutor;
  llm: LLMGateway;
  profiles: ProfileRepository;
  settings: () => Settings;
  emit: (e: AgentEvent) => void;
  /** Ask the user to confirm an action; resolves true when they allow it. */
  confirm: (text: string) => Promise<boolean>;
  /** Show options to tick; resolves with the chosen / typed answers, or null if the user skipped. */
  choose: (req: ChoiceRequest) => Promise<string[] | null>;
  signal: AbortSignal;
  /** Everything the user typed in this chat (secret-field check). */
  userMessages: string[];
  /** Files attached to this message. */
  attachments: Attachment[];
  /** Files attached anywhere in this chat (the quiz answerer sees them as reference material). */
  chatFiles: Attachment[];
  /** The quiz screens answered so far in this chat (Quiz mode and answer_quiz). */
  quizLog?: QuizLog;
  /**
   * Another agent asked for this (over MCP; its name). Its words are not the user's: every
   * submit / send / pay / delete step asks the user, and no secret may be typed.
   */
  external?: string;
}

/**
 * Short notes of the quiz screens answered in this chat, oldest first, so a question that refers
 * back ("the number from question 1") can be answered. Made on the device, no model call.
 */
export interface QuizLog {
  /** The site the notes are from: another site starts a new log. */
  host: string;
  entries: { key: string; text: string }[];
}

export class StopError extends Error {
  constructor() {
    super("Stopped");
  }
}

export function checkAbort(ctx: AgentContext): void {
  if (ctx.signal.aborted) throw new StopError();
}

/** Outcome of a skill run. */
export interface SkillResult {
  summary: string;
  /** The skill needs the user (question shown); the run ends. */
  askedUser?: boolean;
  /** Quiz: no question was found, nothing filled. */
  empty?: boolean;
}

/** Strategy interface implemented by every skill. */
export interface Skill {
  readonly name: string;
  run(ctx: AgentContext, instruction: string): Promise<SkillResult>;
}
