// Types shared by the content script (perception, actions) and the side panel
// (agent). Everything here must stay serializable: it crosses chrome messaging.

/** One element of a page snapshot. `ref` is local to its frame. */
export interface SnapNode {
  ref: number;
  /** "el" = interactive element, "text" = context text (heading, question, label…). */
  kind: "el" | "text";
  tag: string;
  role?: string;
  type?: string;
  name?: string;
  value?: string;
  placeholder?: string;
  checked?: boolean;
  selected?: boolean;
  disabled?: boolean;
  expanded?: boolean;
  href?: string;
  options?: string[];
  /** Heading level for text nodes (1-6). */
  level?: number;
  secret?: boolean;
  /** Element is inside the visible viewport. */
  inView?: boolean;
}

export interface FrameSnapshot {
  frameId: number;
  url: string;
  title: string;
  nodes: SnapNode[];
  truncated?: boolean;
  /** Dialog / alert / toast text detected on the page. */
  alerts?: string[];
}

export type QuestionKind = "single" | "multi" | "text" | "textarea" | "dropdown" | "number" | "date" | "unknown";

export interface QOption {
  ref: number;
  label: string;
  selected?: boolean;
}

export interface Question {
  /** Stable within one extraction: "f{frameId}:q{n}" after merge. */
  qid: string;
  text: string;
  kind: QuestionKind;
  options?: QOption[];
  inputRef?: number;
  answered?: boolean;
  required?: boolean;
  /** Which extractor produced it (debug + confidence). */
  source?: string;
}

export interface Controls {
  next?: number;
  submit?: number;
  check?: number;
  start?: number;
  prev?: number;
  /** Labels, for the user and the LLM. */
  labels?: Partial<Record<"next" | "submit" | "check" | "start" | "prev", string>>;
}

export interface PageModel {
  frameId: number;
  url: string;
  title: string;
  questions: Question[];
  controls: Controls;
  progress?: string;
  timer?: string;
  /** Intro / reading passage text that may be needed to answer. */
  context?: string;
  confidence: number;
  fingerprint: string;
  extractor: string;
}

/** A learnt description of a quiz layout for one host (see memory/profiles). */
export interface SiteProfile {
  host: string;
  /** Selector of one question container. */
  question?: string;
  /** Selector (relative to the container) of the question text. */
  text?: string;
  /** Selector (relative to the container) of each option. */
  option?: string;
  next?: string;
  submit?: string;
  check?: string;
  start?: string;
  autoAdvance?: boolean;
  needsCheck?: boolean;
  preferCdp?: boolean;
  successes: number;
  failures: number;
  updatedAt: number;
}

// ---------------------------------------------------------------------------
// Commands (Command pattern): serializable actions the agent asks for.
// ---------------------------------------------------------------------------

/** Keys held during a click (multi-select, open in a new tab…). */
export type Modifier = "ctrl" | "shift" | "alt" | "meta";

/**
 * A user action. Mouse actions target an element by `ref`, or a point (`x`, `y`, viewport CSS
 * pixels, e.g. read off a screenshot) for canvas / visual targets.
 */
export type Command =
  | { do: "click" | "dblclick" | "right_click" | "hover"; ref?: number; x?: number; y?: number; modifiers?: Modifier[] }
  | { do: "type"; ref: number; text: string; submit?: boolean; append?: boolean }
  | { do: "select"; ref: number; value: string }
  | { do: "check"; ref: number; on?: boolean }
  | { do: "press"; keys: string; ref?: number }
  | { do: "scroll"; direction?: "up" | "down" | "left" | "right" | "top" | "bottom"; amount?: number; ref?: number; x?: number; y?: number }
  | { do: "drag"; ref?: number; x?: number; y?: number; to_ref?: number; to_x?: number; to_y?: number }
  | { do: "upload"; ref: number; files: { name: string; type: string; data: string }[] }
  | { do: "wait"; ms?: number }
  | { do: "navigate"; url: string }
  | { do: "back" }
  | { do: "forward" }
  | { do: "reload" };

export interface CommandResult {
  ok: boolean;
  error?: string;
  /** The page ignored a synthetic event; the CDP driver should retry. */
  needsTrusted?: boolean;
  detail?: string;
}

/** Centre of an element in top-level viewport CSS pixels (for CDP). */
export interface Point {
  x: number;
  y: number;
}
