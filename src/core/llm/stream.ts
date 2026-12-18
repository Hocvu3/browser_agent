// Stream helpers: an SSE reader and an incremental JSON object extractor.

import { LLMError } from "./types";

/** Yields the `data:` payloads of a Server-Sent-Events response. */
export async function* sseData(res: Response, signal?: AbortSignal): AsyncGenerator<{ event?: string; data: string }> {
  if (!res.body) throw new LLMError("Empty response body", res.status, true, "server");
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  let event: string | undefined;
  try {
    for (;;) {
      if (signal?.aborted) throw new LLMError("Aborted", 0, false, "aborted");
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).replace(/\r$/, "");
        buf = buf.slice(nl + 1);
        if (!line) {
          event = undefined;
          continue;
        }
        if (line.startsWith(":")) continue;
        if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) yield { event, data: line.slice(5).trimStart() };
      }
    }
    const rest = buf.trim();
    if (rest.startsWith("data:")) yield { event, data: rest.slice(5).trimStart() };
  } finally {
    reader.releaseLock();
  }
}

/**
 * Incrementally pulls complete top-level JSON objects out of streamed text.
 * Works for a JSON array (`[{...},{...}]`), NDJSON, or objects wrapped in
 * prose or ``` fences: every balanced `{…}` at depth 0 is emitted as soon as
 * its closing brace arrives. Used to fill answer N while N+1 is still streaming.
 */
export class JsonObjectStream {
  private buf = "";
  private depth = 0;
  private inStr = false;
  private esc = false;
  private start = -1;
  private pos = 0;

  push(chunk: string): unknown[] {
    this.buf += chunk;
    const out: unknown[] = [];
    for (; this.pos < this.buf.length; this.pos++) {
      const c = this.buf[this.pos];
      if (this.inStr) {
        if (this.esc) this.esc = false;
        else if (c === "\\") this.esc = true;
        else if (c === '"') this.inStr = false;
        continue;
      }
      if (c === '"') {
        if (this.depth > 0) this.inStr = true;
        continue;
      }
      if (c === "{") {
        if (this.depth === 0) this.start = this.pos;
        this.depth++;
      } else if (c === "}" && this.depth > 0) {
        this.depth--;
        if (this.depth === 0 && this.start >= 0) {
          const text = this.buf.slice(this.start, this.pos + 1);
          try {
            out.push(JSON.parse(text));
          } catch {
            /* not JSON after all; skip */
          }
          this.start = -1;
        }
      }
    }
    // Drop consumed text to keep the buffer small.
    if (this.depth === 0 && this.pos > 4096) {
      this.buf = this.buf.slice(this.pos);
      this.pos = 0;
    }
    return out;
  }
}

/** Parse the first JSON object in a text (tolerates fences and prose). */
export function parseJsonLoose(text: string): unknown {
  const s = new JsonObjectStream();
  const objs = s.push(text);
  if (objs.length) return objs[0];
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
