// LLMGateway (Facade): the only way the agent talks to models.
//   gateway.complete({ messages, tools }, { onText })
// Every request uses the model the user picked; the gateway never switches
// models on its own. Requests go through the middleware chain (metrics,
// retry of the same model on transient errors, timeout).

import { activeModel, type ModelEntry, type Settings } from "../../shared/settings";
import { createAdapter } from "./registry";
import { compose, metrics, retry, timeout, type Call, type CallStats, type CallTarget } from "./middleware";
import type { ChatRequest, ChatResult, ProviderAdapter, ToolCall } from "./types";
import { LLMError } from "./types";
import { tr } from "../../shared/i18n";

export interface CompleteOptions {
  onText?: (delta: string) => void;
  /** Called as soon as each tool call is complete (before the stream ends). */
  onToolCall?: (call: ToolCall) => void;
  /** Use this saved model instead of the active one (Settings → Benchmark). */
  modelId?: string;
}

export class LLMGateway {
  private adapters = new Map<string, ProviderAdapter>();
  private call: Call;
  readonly stats: CallStats[] = [];
  listeners = new Set<(s: CallStats) => void>();
  /** Told when a request failed and is retried after `ms` (rate limit, server error). */
  waitListeners = new Set<(ms: number, err: LLMError) => void>();
  /** The chat's cache key, sent with every request that has none of its own (see ChatRequest.cacheKey). */
  cacheKey?: string;

  constructor(private settings: Settings) {
    const base: Call = (req, target) => this.adapter(target.provider).chat(req, target.model);
    this.call = compose(
      base,
      metrics((s) => {
        this.stats.push(s);
        for (const l of this.listeners) l(s);
      }),
      retry({
        times: 2,
        onWait: (ms, err) => {
          for (const l of this.waitListeners) l(ms, err);
        },
      }),
      timeout(45_000, 30_000),
    );
  }

  updateSettings(s: Settings): void {
    this.settings = s;
    this.adapters.clear();
    this.inputs.clear();
  }

  adapter(providerId: string): ProviderAdapter {
    let a = this.adapters.get(providerId);
    if (!a) {
      const cfg = this.settings.providers.find((p) => p.id === providerId);
      if (!cfg) throw new LLMError(tr("Model đang chọn chưa gắn provider (hoặc provider đã bị xoá). Vào Cài đặt → Models để chọn provider.", "The selected model has no provider (or it was deleted). Pick one in Settings → Models."), 0, false, "bad_request");
      a = createAdapter(cfg);
      this.adapters.set(providerId, a);
    }
    return a;
  }

  entry(modelId?: string): ModelEntry {
    const m = modelId ? this.settings.models.find((x) => x.id === modelId) : activeModel(this.settings);
    if (!m?.providerId || !m.model) throw new LLMError(tr("Chưa có model nào. Vào Cài đặt → Providers để thêm provider, rồi Models để thêm model.", "No model yet. Add a provider in Settings → Providers, then a model in Models."), 0, false, "bad_request");
    return m;
  }

  private warmedAt = new Map<string, number>();

  /**
   * Open the connection to the active model's server ahead of a request (DNS, TCP, TLS), so the
   * first token comes sooner. A bare HEAD without the key: no model call, nothing counted
   * against the request limit. At most once a minute per server.
   */
  warm(): void {
    let base = "";
    try {
      const m = this.entry();
      base = this.settings.providers.find((p) => p.id === m.providerId)?.baseUrl || "";
    } catch {
      return;
    }
    if (!/^https?:\/\//i.test(base)) return;
    const now = Date.now();
    if (now - (this.warmedAt.get(base) || 0) < 60_000) return;
    this.warmedAt.set(base, now);
    fetch(base, { method: "HEAD", cache: "no-store" }).catch(() => {});
  }

  private inputs = new Map<string, Promise<Map<string, string[]>>>();
  /** Models whose provider failed requests with a picture that went through without it. */
  private refused = new Set<string>();

  /** The active model failed with a picture and worked without: send it none for the rest of the session. */
  refuseImages(modelId?: string): void {
    try {
      const m = this.entry(modelId);
      this.refused.add(`${m.providerId}/${m.model}`);
    } catch {
      /* no model */
    }
  }

  /**
   * Whether the active model takes images: false when the provider's model list says it reads
   * text only (OpenRouter publishes this), true when it takes images or nobody says. Asked once
   * per provider; a failed list counts as "unknown".
   */
  async acceptsImages(modelId?: string): Promise<boolean> {
    let m: ModelEntry;
    try {
      m = this.entry(modelId);
    } catch {
      return false;
    }
    if (this.refused.has(`${m.providerId}/${m.model}`)) return false;
    let list = this.inputs.get(m.providerId);
    if (!list) {
      list = this.adapter(m.providerId)
        .listModels()
        .then((ms) => new Map(ms.filter((x) => x.inputs).map((x) => [x.id, x.inputs!] as [string, string[]])))
        .catch(() => new Map<string, string[]>());
      this.inputs.set(m.providerId, list);
    }
    const inputs = (await list).get(m.model);
    return !inputs || inputs.includes("image");
  }

  /** Run a request to completion, streaming text and tool calls to callbacks. */
  async complete(req: ChatRequest, opts: CompleteOptions = {}): Promise<ChatResult> {
    const m = this.entry(opts.modelId);
    const target: CallTarget = { provider: m.providerId, model: m.model };
    const request: ChatRequest = { ...req, cacheKey: req.cacheKey ?? this.cacheKey, reasoning: m.reasoning && m.reasoning !== "default" ? m.reasoning : undefined };
    const t0 = performance.now();
    let ttft = -1;
    const result: ChatResult = {
      text: "",
      toolCalls: [],
      stopReason: "",
      usage: { input: 0, output: 0, cached: 0 },
      ttft: 0,
      ms: 0,
      model: m.model,
      provider: m.providerId,
    };
    for await (const ev of this.call(request, target)) {
      if (ev.type === "text") {
        if (ttft < 0) ttft = performance.now() - t0;
        result.text += ev.delta;
        opts.onText?.(ev.delta);
      } else if (ev.type === "tool_call") {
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
  }

  /** Measure time-to-first-token and throughput of one saved model. */
  async benchmark(modelId: string, signal?: AbortSignal): Promise<{ ttft: number; ms: number; tokPerSec: number; model: string }> {
    const r = await this.complete(
      {
        messages: [
          { role: "system", content: "You are a benchmark. Reply with exactly the numbers 1 to 30 separated by spaces." },
          { role: "user", content: "Go." },
        ],
        maxTokens: 120,
        temperature: 0,
        signal,
      },
      { modelId },
    );
    const genMs = Math.max(1, r.ms - r.ttft);
    const out = r.usage.output || Math.ceil(r.text.length / 3);
    return { ttft: Math.round(r.ttft), ms: Math.round(r.ms), tokPerSec: Math.round((out / genMs) * 1000), model: r.model };
  }
}
