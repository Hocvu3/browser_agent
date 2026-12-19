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

export interface RetryPolicy {
  times: number;
  /** First wait for network / server errors; doubles each attempt. */
  baseMs?: number;
  /** First wait after a 429; doubles each attempt. A rate limit lasts seconds, not milliseconds. */
  rateBaseMs?: number;
  /** Longest wait. A server asking for longer fails at once rather than spend a request too early. */
  maxMs?: number;
  /** Told before each wait, e.g. to show "rate limited, retrying in 4 s". */
  onWait?: (ms: number, err: LLMError, target: CallTarget) => void;
}

/** The wait before attempt `attempt + 1`, or null to give up. Jitter keeps parallel clients apart. */
export function retryDelay(err: LLMError, attempt: number, p: Required<Omit<RetryPolicy, "onWait">>, random = Math.random): number | null {
  const base = err.kind === "rate" ? p.rateBaseMs : p.baseMs;
  const backoff = Math.min(p.maxMs, base * 2 ** attempt * (0.8 + 0.4 * random()));
  if (err.retryAfterMs != null) {
    if (err.retryAfterMs > p.maxMs) return null;
    // The server's wait, plus a little so the window has really reset.
    return Math.max(err.retryAfterMs + 100, err.kind === "rate" ? 0 : backoff);
  }
  return backoff;
}

/**
 * Retry retryable errors — only if nothing was streamed yet (no duplicates). A 429 waits what the
 * server asks (Retry-After) or backs off from 1 s up to 30 s: retrying a rate limit within a second
 * only spends more of the same limit.
 */
export function retry(policy: RetryPolicy): Middleware {
  const p = { baseMs: 400, rateBaseMs: 1000, maxMs: 30_000, ...policy };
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
          if (started || attempt >= p.times || !err.retryable || req.signal?.aborted) throw e;
          if (req.retryServer === false && err.kind === "server") throw e;
          const wait = retryDelay(err, attempt, p);
          if (wait == null) throw e;
          p.onWait?.(wait, err, target);
          await abortableSleep(wait, req.signal);
        }
      }
    };
}

function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (!signal) return sleep(ms);
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new LLMError("Aborted", 0, false, "aborted"));
    const t = setTimeout(() => {
      signal.removeEventListener("abort", stop);
      resolve();
    }, ms);
    const stop = () => {
      clearTimeout(t);
      reject(new LLMError("Aborted", 0, false, "aborted"));
    };
    signal.addEventListener("abort", stop, { once: true });
  });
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
