// The provider-neutral contract every adapter speaks (Adapter pattern target).

export type Role = "system" | "user" | "assistant" | "tool";

export interface ToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export interface Msg {
  role: Role;
  content: string;
  /** Data URLs (image/png;base64) attached to a user message. */
  images?: string[];
  toolCalls?: ToolCall[];
  /** For role "tool": the call this answers. */
  toolCallId?: string;
  name?: string;
  /** Provider-specific data to replay on the next turn (e.g. reasoning_details). */
  replay?: unknown;
}

export interface ToolSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ChatRequest {
  messages: Msg[];
  tools?: ToolSpec[];
  /** Force a JSON object reply (when the provider supports it). */
  json?: boolean;
  maxTokens?: number;
  temperature?: number;
  /** Ask reasoning models to think less (fast) or more (smart). */
  reasoning?: "off" | "low" | "high";
  /** false: a server error (5xx) is not retried (the caller retries its own way). */
  retryServer?: boolean;
  /**
   * The same for every request of one chat: the provider routes them to the same server and
   * reuses its cache (OpenRouter's session_id, OpenAI's prompt_cache_key). A random id, nothing
   * about the user.
   */
  cacheKey?: string;
  signal?: AbortSignal;
}

export type ChatEvent =
  | { type: "text"; delta: string }
  | { type: "tool_call"; call: ToolCall }
  | { type: "usage"; input: number; output: number; cached?: number }
  | { type: "done"; stopReason: string; replay?: unknown };

export interface Capabilities {
  tools: boolean;
  vision: boolean;
  json: boolean;
  promptCache: boolean;
}

export type ProtocolKind = "openai" | "anthropic";

/** What the user configures in Settings for one provider. */
export interface ProviderConfig {
  id: string;
  name: string;
  preset: string;
  protocol: ProtocolKind;
  baseUrl: string;
  apiKey: string;
  /** Extra headers, e.g. OpenRouter's HTTP-Referer. */
  headers?: Record<string, string>;
}

export interface ModelInfo {
  id: string;
  owner?: string;
  /** What the model takes in ("text", "image"…), when the provider says (OpenRouter does). */
  inputs?: string[];
}

export interface ProviderAdapter {
  readonly config: ProviderConfig;
  capabilities(model: string): Capabilities;
  chat(req: ChatRequest, model: string): AsyncIterable<ChatEvent>;
  listModels(signal?: AbortSignal): Promise<ModelInfo[]>;
}

/** Result of collecting a stream. */
export interface ChatResult {
  text: string;
  toolCalls: ToolCall[];
  stopReason: string;
  usage: { input: number; output: number; cached: number };
  replay?: unknown;
  /** ms to first token / total. */
  ttft: number;
  ms: number;
  model: string;
  provider: string;
}

export class LLMError extends Error {
  constructor(
    message: string,
    readonly status = 0,
    readonly retryable = false,
    readonly kind: "auth" | "rate" | "tools" | "network" | "server" | "bad_request" | "timeout" | "aborted" | "other" = "other",
    /** How long the server asked us to wait before trying again (Retry-After), in ms. */
    readonly retryAfterMs?: number,
  ) {
    super(message);
  }
}
