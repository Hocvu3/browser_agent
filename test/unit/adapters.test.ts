import { OpenAICompatibleAdapter } from "../../src/core/llm/adapters/openai-compatible";
import { AnthropicAdapter } from "../../src/core/llm/adapters/anthropic";
import type { ChatEvent } from "../../src/core/llm/types";

function sse(events: unknown[]): Response {
  const body = events.map((e) => `data: ${typeof e === "string" ? e : JSON.stringify(e)}\n\n`).join("");
  return new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(body)); c.close(); } }), { status: 200 });
}

async function collect(it: AsyncIterable<ChatEvent>): Promise<ChatEvent[]> {
  const out: ChatEvent[] = [];
  for await (const e of it) out.push(e);
  return out;
}

const cfg = { id: "p", name: "p", preset: "custom", protocol: "openai" as const, baseUrl: "http://x/v1", apiKey: "k" };

describe("OpenAICompatibleAdapter", () => {
  afterEach(() => vi.restoreAllMocks());

  it("streams text and assembles tool calls; emits the first call when the second starts", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      sse([
        { choices: [{ delta: { content: "Hi" } }] },
        { choices: [{ delta: { tool_calls: [{ index: 0, id: "a", function: { name: "act", arguments: '{"actions":' } }] } }] },
        { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: "[]}" } }] } }] },
        { choices: [{ delta: { tool_calls: [{ index: 1, id: "b", function: { name: "finish", arguments: '{"summary":"ok"}' } }] } }] },
        { choices: [{ delta: {}, finish_reason: "tool_calls" }] },
        { choices: [], usage: { prompt_tokens: 10, completion_tokens: 5 } },
        "[DONE]",
      ]),
    );
    const ev = await collect(new OpenAICompatibleAdapter(cfg).chat({ messages: [{ role: "user", content: "x" }], tools: [{ name: "act", description: "", parameters: {} }] }, "m"));
    const kinds = ev.map((e) => (e.type === "tool_call" ? `call:${e.call.name}` : e.type));
    expect(kinds).toEqual(["text", "call:act", "usage", "call:finish", "done"]);
    const body = JSON.parse(fetchMock.mock.calls[0][1]!.body as string);
    expect(body.tools[0].function.name).toBe("act");
    expect((fetchMock.mock.calls[0][1]!.headers as Record<string, string>).Authorization).toBe("Bearer k");
  });

  it("classifies 'no tools' errors", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ error: { message: "This model does not support tools" } }), { status: 400 }));
    await expect(collect(new OpenAICompatibleAdapter(cfg).chat({ messages: [] }, "m"))).rejects.toMatchObject({ kind: "tools" });
  });
});

describe("AnthropicAdapter", () => {
  afterEach(() => vi.restoreAllMocks());
  it("converts tool results into one user turn and parses tool_use", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      sse([
        { type: "message_start", message: { usage: { input_tokens: 5 } } },
        { type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "t1", name: "finish" } },
        { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: '{"summary":' } },
        { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: '"done"}' } },
        { type: "content_block_stop", index: 0 },
        { type: "message_delta", delta: { stop_reason: "tool_use" }, usage: { output_tokens: 3 } },
      ]),
    );
    const a = new AnthropicAdapter({ ...cfg, preset: "anthropic", protocol: "anthropic" });
    const ev = await collect(
      a.chat(
        {
          messages: [
            { role: "system", content: "sys" },
            { role: "user", content: "go" },
            { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "act", args: {} }, { id: "c2", name: "act", args: {} }] },
            { role: "tool", toolCallId: "c1", content: "r1" },
            { role: "tool", toolCallId: "c2", content: "r2" },
          ],
        },
        "claude-haiku-5-5",
      ),
    );
    const call = ev.find((e) => e.type === "tool_call");
    expect(call && call.type === "tool_call" && call.call.args).toEqual({ summary: "done" });
    const body = JSON.parse(fetchMock.mock.calls[0][1]!.body as string);
    expect(body.messages.map((m: { role: string }) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(body.messages[2].content).toHaveLength(2);
    expect(body.system[0].cache_control).toEqual({ type: "ephemeral" });
  });
});

describe("provider errors", () => {
  it("OpenRouter's \"Provider returned error\" carries the provider's own reason", async () => {
    const { httpError } = await import("../../src/core/llm/adapters/common");
    const body = { error: { message: "Provider returned error", code: 503, metadata: { provider_name: "Nvidia", raw: JSON.stringify({ error: { message: "Image too large: inline images must be under 180KB" } }) } } };
    const e = await httpError(new Response(JSON.stringify(body), { status: 503 }));
    expect(e.message).toBe("Server error (503): Provider returned error (Nvidia): Image too large: inline images must be under 180KB");
    expect(e.kind).toBe("server");
  });
});

describe("cache key", () => {
  afterEach(() => vi.restoreAllMocks());
  const body = async (preset: string) => {
    const f = vi.spyOn(globalThis, "fetch").mockResolvedValue(sse([{ choices: [{ delta: { content: "ok" } }] }, "[DONE]"]));
    await collect(new OpenAICompatibleAdapter({ ...cfg, preset }).chat({ messages: [{ role: "user", content: "x" }], cacheKey: "fa-123" }, "m"));
    const b = JSON.parse(f.mock.calls[0][1]!.body as string);
    f.mockRestore();
    return b;
  };

  it("keeps a chat on one cache: OpenRouter gets session_id and prompt_cache_key, OpenAI prompt_cache_key", async () => {
    expect(await body("openrouter")).toMatchObject({ session_id: "fa-123", prompt_cache_key: "fa-123" });
    const openai = await body("openai");
    expect(openai.prompt_cache_key).toBe("fa-123");
    expect(openai.session_id).toBeUndefined();
  });

  it("is not sent to providers that may refuse an unknown field", async () => {
    const custom = await body("custom");
    expect(custom.session_id).toBeUndefined();
    expect(custom.prompt_cache_key).toBeUndefined();
  });
});
