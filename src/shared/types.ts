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
  /** Can be dragged (draggable, or a drag-and-drop library's handle). */
  draggable?: boolean;
  /** A field that takes only a few characters (one-letter boxes of a word). */
  maxLength?: number;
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

/** What the quiz remembers about one host (see memory/profiles). */
export interface SiteProfile {
  host: string;
  /** The site ignores simulated input: use real input (CDP) from the start. */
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
  /** triple_click: selects a whole line / paragraph. middle_click: a link opens in a background tab. */
  | { do: "click" | "dblclick" | "triple_click" | "middle_click" | "right_click" | "hover"; ref?: number; x?: number; y?: number; modifiers?: Modifier[] }
  /** Ctrl + mouse wheel at an element or point (maps, canvas, viewers): `amount` notches (default 1). */
  | { do: "zoom"; direction: "in" | "out"; ref?: number; x?: number; y?: number; amount?: number }
  /** How to answer the page's next alert / confirm / prompt (they are answered without blocking the page). */
  | { do: "dialog"; accept: boolean; text?: string }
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
  /** middle_click on a link: the address to open in a background tab (the extension opens it). */
  openUrl?: string;
}

/** Centre of an element in top-level viewport CSS pixels (for CDP). */
export interface Point {
  x: number;
  y: number;
}
