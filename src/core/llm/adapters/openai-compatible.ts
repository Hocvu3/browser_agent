// Adapter for every provider that speaks OpenAI's /chat/completions:
// 9router, OpenAI, OpenRouter, Groq, DeepSeek, Gemini (OpenAI endpoint),
// Together, Ollama, LM Studio, custom. Per-provider quirks live in presets.

import { sseData } from "../stream";
import type { Capabilities, ChatEvent, ChatRequest, ModelInfo, Msg, ProviderAdapter, ProviderConfig, ToolCall } from "../types";
import { LLMError } from "../types";
import { getPreset, type PresetQuirks } from "../presets";
import { httpError, joinUrl, ThinkFilter } from "./common";

export class OpenAICompatibleAdapter implements ProviderAdapter {
  private quirks: PresetQuirks;

  constructor(readonly config: ProviderConfig) {
    this.quirks = getPreset(config.preset).quirks;
  }

  capabilities(model: string): Capabilities {
    return {
      tools: true,
      vision: this.quirks.vision !== false,
      json: !!this.quirks.jsonMode,
      promptCache: /openai|openrouter|deepseek|9router/.test(this.config.preset) || /gpt|claude|deepseek/i.test(model),
    };
  }

  private headers(): Record<string, string> {
    const h: Record<string, string> = { "Content-Type": "application/json", ...(this.config.headers || {}) };
    if (this.config.apiKey) h.Authorization = `Bearer ${this.config.apiKey}`;
    return h;
  }

  async listModels(signal?: AbortSignal): Promise<ModelInfo[]> {
    const res = await fetch(joinUrl(this.config.baseUrl, "/models"), { headers: this.headers(), signal });
    if (!res.ok) throw await httpError(res);
    const json = await res.json();
    const list: any[] = Array.isArray(json?.data) ? json.data : Array.isArray(json?.models) ? json.models : [];
    return list
      .map((m) => {
        const inputs = m.architecture?.input_modalities ?? m.input_modalities;
        return { id: String(m.id ?? m.name ?? ""), owner: m.owned_by, inputs: Array.isArray(inputs) ? inputs.map(String) : undefined };
      })
      .filter((m) => m.id);
  }

  async *chat(req: ChatRequest, model: string): AsyncIterable<ChatEvent> {
    const body: Record<string, unknown> = {
      model,
      messages: req.messages.map(toOpenAI),
      stream: true,
    };
    if (this.quirks.streamUsage !== false) body.stream_options = { include_usage: true };
    if (req.maxTokens) body[this.quirks.maxTokensField || "max_tokens"] = req.maxTokens;
    if (req.temperature != null && this.quirks.temperature !== false) body.temperature = req.temperature;
    if (req.tools?.length) {
      body.tools = req.tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } }));
      body.tool_choice = "auto";
      if (this.quirks.parallelToolCalls) body.parallel_tool_calls = true;
    }
    if (req.json && this.quirks.jsonMode) body.response_format = { type: "json_object" };
    // One chat, one cache: without it OpenRouter keys its routing on the first messages, which
    // change from press to press in Quiz mode, and the next request can land where nothing is cached.
    if (req.cacheKey && this.quirks.cacheKey) {
      body.prompt_cache_key = req.cacheKey;
      if (this.quirks.cacheKey === "openrouter") body.session_id = req.cacheKey;
    }
    if (req.reasoning && this.quirks.reasoning === "openrouter") {
      body.reasoning = req.reasoning === "off" ? { effort: "minimal", exclude: true } : { effort: req.reasoning };
    } else if (req.reasoning && req.reasoning !== "off" && this.quirks.reasoning === "effort") {
      body.reasoning_effort = req.reasoning;
    }

    let res: Response;
    try {
      res = await fetch(joinUrl(this.config.baseUrl, "/chat/completions"), {
        method: "POST",
        headers: this.headers(),
        body: JSON.stringify(body),
        signal: req.signal,
      });
    } catch (e) {
      if (req.signal?.aborted) throw new LLMError("Aborted", 0, false, "aborted");
      throw new LLMError(`Network error: ${(e as Error).message}`, 0, true, "network");
    }
    if (!res.ok) throw await httpError(res);

    const calls = new Map<number, { id: string; name: string; args: string }>();
    const emitted = new Set<number>();
    const think = new ThinkFilter();
    const reasoningDetails: unknown[] = [];
    let stop = "stop";

    const finishCall = (idx: number): ToolCall | null => {
      const c = calls.get(idx);
      if (!c || emitted.has(idx) || !c.name) return null;
      emitted.add(idx);
      let args: Record<string, unknown> = {};
      try {
        args = c.args.trim() ? JSON.parse(c.args) : {};
      } catch {
        args = { __raw: c.args };
      }
      return { id: c.id || `call_${idx}_${Date.now()}`, name: c.name, args };
    };

    for await (const { data } of sseData(res, req.signal)) {
      if (data === "[DONE]") break;
      let chunk: any;
      try {
        chunk = JSON.parse(data);
      } catch {
        continue;
      }
      if (chunk.error) throw new LLMError(String(chunk.error.message || JSON.stringify(chunk.error)), 0, false, "server");
      if (chunk.usage) {
        yield {
          type: "usage",
          input: chunk.usage.prompt_tokens ?? 0,
          output: chunk.usage.completion_tokens ?? 0,
          cached: chunk.usage.prompt_tokens_details?.cached_tokens ?? chunk.usage.prompt_cache_hit_tokens ?? 0,
        };
      }
      const choice = chunk.choices?.[0];
      if (!choice) continue;
      const delta = choice.delta || {};
      if (typeof delta.content === "string" && delta.content) {
        const visible = think.push(delta.content);
        if (visible) yield { type: "text", delta: visible };
      }
      if (Array.isArray(delta.reasoning_details)) reasoningDetails.push(...delta.reasoning_details);
      if (Array.isArray(delta.tool_calls)) {
        for (const tc of delta.tool_calls) {
          const idx = typeof tc.index === "number" ? tc.index : calls.size;
          // A new index means the previous call is complete: run it early.
          for (const prev of calls.keys()) {
            if (prev < idx) {
              const done = finishCall(prev);
              if (done) yield { type: "tool_call", call: done };
            }
          }
          const cur = calls.get(idx) || { id: "", name: "", args: "" };
          if (tc.id) cur.id = tc.id;
          if (tc.function?.name) cur.name += tc.function.name;
          if (tc.function?.arguments) cur.args += tc.function.arguments;
          calls.set(idx, cur);
        }
      }
      if (choice.finish_reason) stop = choice.finish_reason;
    }
    for (const idx of [...calls.keys()].sort((a, b) => a - b)) {
      const done = finishCall(idx);
      if (done) yield { type: "tool_call", call: done };
    }
    const tail = think.flush();
    if (tail) yield { type: "text", delta: tail };
    yield { type: "done", stopReason: stop, replay: reasoningDetails.length ? { reasoning_details: reasoningDetails } : undefined };
  }
}

function toOpenAI(m: Msg): Record<string, unknown> {
  if (m.role === "tool") return { role: "tool", tool_call_id: m.toolCallId, content: m.content };
  if (m.role === "assistant") {
    const out: Record<string, unknown> = { role: "assistant", content: m.content || (m.toolCalls?.length ? null : "") };
    if (m.toolCalls?.length) {
      out.tool_calls = m.toolCalls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: JSON.stringify(c.args) } }));
    }
    const rd = (m.replay as any)?.reasoning_details;
    if (rd) out.reasoning_details = rd;
    return out;
  }
  if (m.role === "user" && m.images?.length) {
    return {
      role: "user",
      content: [{ type: "text", text: m.content }, ...m.images.map((url) => ({ type: "image_url", image_url: { url } }))],
    };
  }
  return { role: m.role, content: m.content };
}
