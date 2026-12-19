// Provider presets: defaults and small per-provider quirks. Adding a provider
// that speaks OpenAI's protocol is one entry here, no new class.

import type { ProtocolKind } from "./types";

export interface PresetQuirks {
  /** Send stream_options.include_usage (some local servers reject it). */
  streamUsage?: boolean;
  jsonMode?: boolean;
  vision?: boolean;
  temperature?: boolean;
  parallelToolCalls?: boolean;
  maxTokensField?: "max_tokens" | "max_completion_tokens";
  /** How to ask for less/more reasoning. */
  reasoning?: "openrouter" | "effort" | "none";
  /** How to keep a chat's requests on one cache: OpenRouter's session_id (+ prompt_cache_key), OpenAI's prompt_cache_key. Others: not sent (an unknown field can fail the request). */
  cacheKey?: "openrouter" | "openai";
}

export interface Preset {
  id: string;
  name: string;
  protocol: ProtocolKind;
  baseUrl: string;
  needsKey: boolean;
  /** Suggested model ids (a quick one and a stronger one) for "+ Model gợi ý". */
  suggest: { fast?: string; smart?: string };
  headers?: Record<string, string>;
  quirks: PresetQuirks;
  help?: string;
}

export const PRESETS: Preset[] = [
  {
    id: "openai",
    name: "OpenAI",
    protocol: "openai",
    baseUrl: "https://api.openai.com/v1",
    needsKey: true,
    suggest: { fast: "gpt-5-mini", smart: "gpt-5" },
    quirks: { jsonMode: true, maxTokensField: "max_completion_tokens", temperature: false, reasoning: "effort", parallelToolCalls: true, cacheKey: "openai" },
  },
  {
    id: "anthropic",
    name: "Anthropic",
    protocol: "anthropic",
    baseUrl: "https://api.anthropic.com/v1",
    needsKey: true,
    suggest: { fast: "claude-haiku-5-5", smart: "claude-sonnet-5-5" },
    quirks: {},
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    protocol: "openai",
    baseUrl: "https://openrouter.ai/api/v1",
    needsKey: true,
    suggest: { fast: "google/gemini-2.5-flash-lite", smart: "anthropic/claude-sonnet-5.5" },
    headers: { "HTTP-Referer": "https://github.com/fastagent", "X-Title": "FastAgent" },
    quirks: { jsonMode: true, reasoning: "openrouter", cacheKey: "openrouter" },
  },
  {
    id: "groq",
    name: "Groq",
    protocol: "openai",
    baseUrl: "https://api.groq.com/openai/v1",
    needsKey: true,
    suggest: { fast: "llama-3.3-70b-versatile", smart: "openai/gpt-oss-120b" },
    quirks: { jsonMode: true, vision: false },
  },
  {
    id: "gemini",
    name: "Gemini",
    protocol: "openai",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    needsKey: true,
    suggest: { fast: "gemini-2.5-flash-lite", smart: "gemini-2.5-pro" },
    quirks: { jsonMode: true, streamUsage: true },
  },
  {
    id: "deepseek",
    name: "DeepSeek",
    protocol: "openai",
    baseUrl: "https://api.deepseek.com/v1",
    needsKey: true,
    suggest: { fast: "deepseek-chat", smart: "deepseek-reasoner" },
    quirks: { jsonMode: true, vision: false },
  },
  {
    id: "ollama",
    name: "Ollama",
    protocol: "openai",
    baseUrl: "http://localhost:11434/v1",
    needsKey: false,
    suggest: { fast: "qwen3:8b", smart: "qwen3:32b" },
    quirks: { streamUsage: false },
    help: 'Start Ollama with OLLAMA_ORIGINS="chrome-extension://*" or it answers 403.',
  },
  {
    id: "lmstudio",
    name: "LM Studio",
    protocol: "openai",
    baseUrl: "http://localhost:1234/v1",
    needsKey: false,
    suggest: {},
    quirks: { streamUsage: false },
  },
  {
    id: "custom",
    name: "OpenAI-compatible",
    protocol: "openai",
    baseUrl: "",
    needsKey: false,
    suggest: {},
    quirks: {},
  },
];

export function getPreset(id: string): Preset {
  return PRESETS.find((p) => p.id === id) || PRESETS[PRESETS.length - 1];
}
