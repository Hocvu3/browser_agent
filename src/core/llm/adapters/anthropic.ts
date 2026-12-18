// Adapter for Anthropic's Messages API, called directly from the browser.

import { sseData } from "../stream";
import type { Capabilities, ChatEvent, ChatRequest, ModelInfo, Msg, ProviderAdapter, ProviderConfig } from "../types";
import { LLMError } from "../types";
import { httpError, joinUrl } from "./common";

export class AnthropicAdapter implements ProviderAdapter {
  constructor(readonly config: ProviderConfig) {}

  capabilities(): Capabilities {
    return { tools: true, vision: true, json: false, promptCache: true };
  }

  private headers(): Record<string, string> {
    return {
      "Content-Type": "application/json",
      "x-api-key": this.config.apiKey,
      "anthropic-version": "2023-06-01",
      "anthropic-dangerous-direct-browser-access": "true",
      ...(this.config.headers || {}),
    };
  }

  async listModels(signal?: AbortSignal): Promise<ModelInfo[]> {
    const res = await fetch(joinUrl(this.config.baseUrl, "/models?limit=100"), { headers: this.headers(), signal });
    if (!res.ok) throw await httpError(res);
    const json = await res.json();
    return (json?.data || []).map((m: any) => ({ id: String(m.id) }));
  }

  async *chat(req: ChatRequest, model: string): AsyncIterable<ChatEvent> {
    const systemText = req.messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
    const body: Record<string, unknown> = {
      model,
      max_tokens: req.maxTokens || 4096,
      stream: true,
      messages: toAnthropic(req.messages.filter((m) => m.role !== "system")),
    };
    // Cache the stable prefix (system + tools): later steps skip its prefill.
    if (systemText) body.system = [{ type: "text", text: systemText, cache_control: { type: "ephemeral" } }];
    if (req.temperature != null) body.temperature = req.temperature;
    if (req.tools?.length) {
      body.tools = req.tools.map((t, i, all) => ({
        name: t.name,
        description: t.description,
        input_schema: t.parameters,
        ...(i === all.length - 1 ? { cache_control: { type: "ephemeral" } } : {}),
      }));
    }

    let res: Response;
    try {
      res = await fetch(joinUrl(this.config.baseUrl, "/messages"), {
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

    const blocks = new Map<number, { type: string; id?: string; name?: string; json: string }>();
    let stop = "end_turn";
    let input = 0;
    let cached = 0;
    for await (const { data } of sseData(res, req.signal)) {
      let ev: any;
      try {
        ev = JSON.parse(data);
      } catch {
        continue;
      }
      switch (ev.type) {
        case "message_start":
          input = ev.message?.usage?.input_tokens ?? 0;
          cached = ev.message?.usage?.cache_read_input_tokens ?? 0;
          break;
        case "content_block_start":
          blocks.set(ev.index, { type: ev.content_block?.type, id: ev.content_block?.id, name: ev.content_block?.name, json: "" });
          break;
        case "content_block_delta": {
          const b = blocks.get(ev.index);
          if (ev.delta?.type === "text_delta") yield { type: "text", delta: ev.delta.text };
          else if (ev.delta?.type === "input_json_delta" && b) b.json += ev.delta.partial_json || "";
          break;
        }
        case "content_block_stop": {
          const b = blocks.get(ev.index);
          if (b?.type === "tool_use") {
            let args: Record<string, unknown> = {};
            try {
              args = b.json ? JSON.parse(b.json) : {};
            } catch {
              args = { __raw: b.json };
            }
            yield { type: "tool_call", call: { id: b.id || `tu_${ev.index}`, name: b.name || "", args } };
          }
          break;
        }
        case "message_delta":
          if (ev.delta?.stop_reason) stop = ev.delta.stop_reason;
          if (ev.usage) yield { type: "usage", input: input + cached, output: ev.usage.output_tokens ?? 0, cached };
          break;
        case "error":
          throw new LLMError(ev.error?.message || "Anthropic stream error", 0, ev.error?.type === "overloaded_error", "server");
      }
    }
    yield { type: "done", stopReason: stop === "tool_use" ? "tool_calls" : stop };
  }
}

/** Convert neutral messages; merge consecutive same-role turns (tool results → one user turn). */
function toAnthropic(msgs: Msg[]): any[] {
  const out: { role: "user" | "assistant"; content: any[] }[] = [];
  const push = (role: "user" | "assistant", blocks: any[]) => {
    const last = out[out.length - 1];
    if (last && last.role === role) last.content.push(...blocks);
    else out.push({ role, content: blocks });
  };
  for (const m of msgs) {
    if (m.role === "tool") {
      push("user", [{ type: "tool_result", tool_use_id: m.toolCallId, content: m.content }]);
    } else if (m.role === "assistant") {
      const blocks: any[] = [];
      if (m.content) blocks.push({ type: "text", text: m.content });
      for (const c of m.toolCalls || []) blocks.push({ type: "tool_use", id: c.id, name: c.name, input: c.args });
      if (blocks.length) push("assistant", blocks);
    } else {
      const blocks: any[] = [];
      for (const url of m.images || []) {
        const match = /^data:([^;]+);base64,(.*)$/.exec(url);
        if (match) blocks.push({ type: "image", source: { type: "base64", media_type: match[1], data: match[2] } });
      }
      blocks.push({ type: "text", text: m.content || "." });
      push("user", blocks);
    }
  }
  return out;
}
