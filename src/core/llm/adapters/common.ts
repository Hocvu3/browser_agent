import { LLMError } from "../types";

export function joinUrl(base: string, path: string): string {
  return base.replace(/\/+$/, "") + path;
}

const TOOLS_UNSUPPORTED = /no endpoints found that support tool|support tool use|does not support tools|tools are not supported|function calling is not supported|tool_choice|tools? (is|are) not (supported|allowed)/i;

export async function httpError(res: Response): Promise<LLMError> {
  let detail = "";
  try {
    const text = await res.text();
    try {
      const j = JSON.parse(text);
      detail = j?.error?.message || j?.message || j?.error || text;
      // OpenRouter wraps the provider's own error: "Provider returned error" says nothing without it.
      const meta = j?.error?.metadata;
      if (meta?.raw || meta?.provider_name) {
        const raw = typeof meta.raw === "string" ? meta.raw : meta.raw ? JSON.stringify(meta.raw) : "";
        let inner = raw;
        try {
          const r = JSON.parse(raw);
          inner = r?.error?.message || r?.detail || r?.message || r?.error || raw;
          if (typeof inner !== "string") inner = JSON.stringify(inner);
        } catch {
          /* raw is plain text */
        }
        detail = `${detail}${meta.provider_name ? ` (${meta.provider_name})` : ""}${inner ? `: ${String(inner).slice(0, 300)}` : ""}`;
      }
    } catch {
      detail = text;
    }
  } catch {
    /* ignore */
  }
  detail = String(detail || res.statusText).slice(0, 400);
  const s = res.status;
  if (TOOLS_UNSUPPORTED.test(detail)) return new LLMError(`Model can't call tools: ${detail}`, s, false, "tools");
  if (s === 401 || s === 403) return new LLMError(`Auth failed (${s}): ${detail}`, s, false, "auth");
  const wait = retryAfterMs(res.headers);
  if (s === 429) return new LLMError(`Rate limited: ${detail}`, s, true, "rate", wait);
  if (s >= 500) return new LLMError(`Server error (${s}): ${detail}`, s, true, "server", wait);
  return new LLMError(`Request failed (${s}): ${detail}`, s, false, "bad_request");
}

/**
 * The wait the server asks for: Retry-After (seconds or an HTTP date), or the reset headers of
 * OpenAI-style (x-ratelimit-reset-requests: "1.5s", "2m3s", "120ms") and Anthropic-style providers.
 */
export function retryAfterMs(h: Headers, now = Date.now()): number | undefined {
  const ms = h.get("retry-after-ms");
  if (ms && Number.isFinite(Number(ms))) return Math.max(0, Number(ms));
  const ra = h.get("retry-after");
  if (ra) {
    const sec = Number(ra);
    if (Number.isFinite(sec)) return Math.max(0, sec * 1000);
    const at = Date.parse(ra);
    if (Number.isFinite(at)) return Math.max(0, at - now);
  }
  // Reset headers come on every reply: only the one of the limit that ran out says when to retry.
  const spent = (name: string) => h.get(name) != null && Number(h.get(name)) <= 0;
  for (const kind of ["requests", "tokens"]) {
    if (!spent(`x-ratelimit-remaining-${kind}`)) continue;
    const d = parseDuration(h.get(`x-ratelimit-reset-${kind}`));
    if (d != null) return d;
  }
  for (const kind of ["requests", "tokens", "input-tokens", "output-tokens"]) {
    if (!spent(`anthropic-ratelimit-${kind}-remaining`)) continue;
    const at = Date.parse(h.get(`anthropic-ratelimit-${kind}-reset`) || "");
    if (Number.isFinite(at)) return Math.max(0, at - now);
  }
  return undefined;
}

/** "1.5s", "2m3s", "120ms", "6m0s" → ms. */
function parseDuration(v: string | null): number | undefined {
  if (!v) return undefined;
  let total = 0;
  let any = false;
  for (const m of v.matchAll(/([\d.]+)\s*(ms|h|m|s)/g)) {
    const n = Number(m[1]);
    if (!Number.isFinite(n)) continue;
    any = true;
    total += n * ({ ms: 1, s: 1000, m: 60_000, h: 3_600_000 } as Record<string, number>)[m[2]];
  }
  return any ? total : undefined;
}

/** Removes inline <think>…</think> blocks that some reasoning models stream. */
export class ThinkFilter {
  private inThink = false;
  private pending = "";

  push(chunk: string): string {
    let s = this.pending + chunk;
    this.pending = "";
    let out = "";
    for (;;) {
      if (this.inThink) {
        const end = s.indexOf("</think>");
        if (end < 0) {
          // keep a possible partial closing tag
          this.pending = s.slice(-7);
          return out;
        }
        s = s.slice(end + 8);
        this.inThink = false;
      } else {
        const start = s.indexOf("<think>");
        if (start < 0) {
          // hold back a possible partial "<think" at the end
          const lt = s.lastIndexOf("<");
          if (lt >= 0 && lt > s.length - 7 && "<think>".startsWith(s.slice(lt))) {
            this.pending = s.slice(lt);
            return out + s.slice(0, lt);
          }
          return out + s;
        }
        out += s.slice(0, start);
        s = s.slice(start + 7);
        this.inThink = true;
      }
    }
  }

  flush(): string {
    const p = this.inThink ? "" : this.pending;
    this.pending = "";
    return p;
  }
}
