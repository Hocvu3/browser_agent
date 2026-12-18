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
  if (s === 429) return new LLMError(`Rate limited: ${detail}`, s, true, "rate");
  if (s >= 500) return new LLMError(`Server error (${s}): ${detail}`, s, true, "server");
  return new LLMError(`Request failed (${s}): ${detail}`, s, false, "bad_request");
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
