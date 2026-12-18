// Middlewares (Chain of Responsibility / Decorator). Each one wraps a "Call"
// — a function from request to event stream — and returns a new Call.

import type { ChatEvent, ChatRequest } from "./types";
import { LLMError } from "./types";
import { sleep } from "../../shared/util";

export interface CallTarget {
  provider: string;
  model: string;
}

export type Call = (req: ChatRequest, target: CallTarget) => AsyncIterable<ChatEvent>;
export type Middleware = (next: Call) => Call;

export function compose(base: Call, ...mws: Middleware[]): Call {
  // compose(a, m1, m2) => m1(m2(a)): the first middleware is outermost.
  return mws.reduceRight((call, mw) => mw(call), base);
}

/**
 * Abort if no first event within `firstMs`, or no event for `idleMs` after
 * that. A stalled stream is the worst case for a speed-first agent.
 */
export function timeout(firstMs: number, idleMs: number): Middleware {
  return (next) =>
    async function* (req, target) {
      const ctrl = new AbortController();
      const outer = req.signal;
      const onAbort = () => ctrl.abort();
      outer?.addEventListener("abort", onAbort);
      let timer: ReturnType<typeof setTimeout> | undefined;
      let timedOut = false;
      const arm = (ms: number) => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          timedOut = true;
          ctrl.abort();
        }, ms);
      };
      arm(firstMs);
      try {
        for await (const ev of next({ ...req, signal: ctrl.signal }, target)) {
          arm(idleMs);
          yield ev;
        }
      } catch (e) {
        if (timedOut && !outer?.aborted) throw new LLMError(`Model timed out (${target.model})`, 0, true, "timeout");
        throw e;
      } finally {
        clearTimeout(timer);
        outer?.removeEventListener("abort", onAbort);
      }
    };
}

/** Retry retryable errors — only if nothing was streamed yet (no duplicates). */
export function retry(times: number, baseDelayMs = 400): Middleware {
  return (next) =>
    async function* (req, target) {
      for (let attempt = 0; ; attempt++) {
        let started = false;
        try {
          for await (const ev of next(req, target)) {
            started = true;
            yield ev;
          }
          return;
        } catch (e) {
          const err = e as LLMError;
          if (started || attempt >= times || !err.retryable || req.signal?.aborted) throw e;
          await sleep(baseDelayMs * 2 ** attempt);
        }
      }
    };
}

export interface CallStats {
  provider: string;
  model: string;
  ttft: number;
  ms: number;
  input: number;
  output: number;
  cached: number;
  ok: boolean;
  error?: string;
}

/** Records latency and tokens of every call (feeds the per-task metrics). */
export function metrics(onStats: (s: CallStats) => void): Middleware {
  return (next) =>
    async function* (req, target) {
      const t0 = performance.now();
      let ttft = -1;
      const s: CallStats = { provider: target.provider, model: target.model, ttft: 0, ms: 0, input: 0, output: 0, cached: 0, ok: true };
      try {
        for await (const ev of next(req, target)) {
          if (ttft < 0 && (ev.type === "text" || ev.type === "tool_call")) ttft = performance.now() - t0;
          if (ev.type === "usage") {
            s.input = ev.input;
            s.output = ev.output;
            s.cached = ev.cached ?? 0;
          }
          yield ev;
        }
      } catch (e) {
        s.ok = false;
        s.error = (e as Error).message;
        throw e;
      } finally {
        s.ms = performance.now() - t0;
        s.ttft = ttft < 0 ? s.ms : ttft;
        onStats(s);
      }
    };
}
