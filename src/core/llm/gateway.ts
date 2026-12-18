// LLMGateway (Facade): the only way the agent talks to models.
//   gateway.complete({ messages, tools }, "fast", { onText })
// Picks the provider/model for the role (Strategy), runs it through the
// middleware chain, and falls back to the other role's target on failure.

import type { ModelRole, Settings } from "../../shared/settings";
import { createAdapter } from "./registry";
import { compose, metrics, retry, timeout, type Call, type CallStats, type CallTarget } from "./middleware";
import type { ChatEvent, ChatRequest, ChatResult, ProviderAdapter, ToolCall } from "./types";
import { LLMError } from "./types";

export interface CompleteOptions {
  onText?: (delta: string) => void;
  /** Called as soon as each tool call is complete (before the stream ends). */
  onToolCall?: (call: ToolCall) => void;
  /** Disable fallback to the other role. */
  noFallback?: boolean;
}

export class LLMGateway {
  private adapters = new Map<string, ProviderAdapter>();
  private call: Call;
  readonly stats: CallStats[] = [];
  listeners = new Set<(s: CallStats) => void>();

  constructor(private settings: Settings) {
    const base: Call = (req, target) => this.adapter(target.provider).chat(req, target.model);
    this.call = compose(
      base,
      metrics((s) => {
        this.stats.push(s);
        for (const l of this.listeners) l(s);
      }),
      retry(2),
      timeout(45_000, 30_000),
    );
  }

  updateSettings(s: Settings): void {
    this.settings = s;
    this.adapters.clear();
  }

  adapter(providerId: string): ProviderAdapter {
    let a = this.adapters.get(providerId);
    if (!a) {
      const cfg = this.settings.providers.find((p) => p.id === providerId);
      if (!cfg) throw new LLMError(`Provider ${providerId} is not configured. Open Settings.`, 0, false, "bad_request");
      a = createAdapter(cfg);
      this.adapters.set(providerId, a);
    }
    return a;
  }

  target(role: ModelRole): CallTarget {
    const t = this.settings.roles[role];
    if (!t?.providerId || !t.model) throw new LLMError(`No model set for the "${role}" role. Open Settings.`, 0, false, "bad_request");
    return { provider: t.providerId, model: t.model };
  }

  supportsTools(role: ModelRole): boolean {
    const t = this.target(role);
    return this.adapter(t.provider).capabilities(t.model).tools;
  }

  stream(req: ChatRequest, role: ModelRole): AsyncIterable<ChatEvent> {
    return this.call(req, this.target(role));
  }

  /** Run a request to completion, streaming text and tool calls to callbacks. */
  async complete(req: ChatRequest, role: ModelRole, opts: CompleteOptions = {}): Promise<ChatResult> {
    const targets: CallTarget[] = [this.target(role)];
    if (!opts.noFallback) {
      const other = role === "fast" ? "smart" : "fast";
      try {
        const t = this.target(other);
        if (t.provider !== targets[0].provider || t.model !== targets[0].model) targets.push(t);
      } catch {
        /* no other role configured */
      }
    }
    let lastErr: unknown;
    for (const target of targets) {
      let started = false;
      const t0 = performance.now();
      let ttft = -1;
      const result: ChatResult = {
        text: "",
        toolCalls: [],
        stopReason: "",
        usage: { input: 0, output: 0, cached: 0 },
        ttft: 0,
        ms: 0,
        model: target.model,
        provider: target.provider,
      };
      try {
        for await (const ev of this.call(req, target)) {
          if (ev.type === "text") {
            started = true;
            if (ttft < 0) ttft = performance.now() - t0;
            result.text += ev.delta;
            opts.onText?.(ev.delta);
          } else if (ev.type === "tool_call") {
            started = true;
            if (ttft < 0) ttft = performance.now() - t0;
            result.toolCalls.push(ev.call);
            opts.onToolCall?.(ev.call);
          } else if (ev.type === "usage") {
            result.usage = { input: ev.input, output: ev.output, cached: ev.cached ?? 0 };
          } else if (ev.type === "done") {
            result.stopReason = ev.stopReason;
            result.replay = ev.replay;
          }
        }
        result.ms = performance.now() - t0;
        result.ttft = ttft < 0 ? result.ms : ttft;
        return result;
      } catch (e) {
        lastErr = e;
        const err = e as LLMError;
        // Fall back only on failures that another model might not have, and
        // only if nothing was streamed (callbacks already acted on it).
        if (started || req.signal?.aborted || err.kind === "aborted" || err.kind === "bad_request" || err.kind === "tools") throw e;
        // A bad key fails the same way for every model of that provider.
        const next = targets[targets.indexOf(target) + 1];
        if (err.kind === "auth" && next?.provider === target.provider) throw e;
      }
    }
    throw lastErr;
  }

  /** Measure time-to-first-token and throughput of one role. */
  async benchmark(role: ModelRole, signal?: AbortSignal): Promise<{ ttft: number; ms: number; tokPerSec: number; model: string }> {
    const r = await this.complete(
      {
        messages: [
          { role: "system", content: "You are a benchmark. Reply with exactly the numbers 1 to 30 separated by spaces." },
          { role: "user", content: "Go." },
        ],
        maxTokens: 120,
        temperature: 0,
        reasoning: "off",
        signal,
      },
      role,
      { noFallback: true },
    );
    const genMs = Math.max(1, r.ms - r.ttft);
    const out = r.usage.output || Math.ceil(r.text.length / 3);
    return { ttft: Math.round(r.ttft), ms: Math.round(r.ms), tokPerSec: Math.round((out / genMs) * 1000), model: r.model };
  }
}
