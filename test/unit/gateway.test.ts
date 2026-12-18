import { LLMGateway } from "../../src/core/llm/gateway";
import { DEFAULT_SETTINGS } from "../../src/shared/settings";

function sse(text: string): Response {
  const body = `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: [DONE]\n\n`;
  return new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(body)); c.close(); } }), { status: 200 });
}

describe("LLMGateway", () => {
  afterEach(() => vi.restoreAllMocks());
  const settings = {
    ...DEFAULT_SETTINGS,
    providers: [
      { id: "a", name: "a", preset: "custom", protocol: "openai" as const, baseUrl: "http://a/v1", apiKey: "" },
      { id: "b", name: "b", preset: "custom", protocol: "openai" as const, baseUrl: "http://b/v1", apiKey: "" },
    ],
    roles: { fast: { providerId: "a", model: "fast" }, smart: { providerId: "b", model: "smart" } },
  };

  it("falls back to the other role when the first provider fails", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => (String(url).startsWith("http://a") ? new Response("down", { status: 503 }) : sse("from b")));
    const gw = new LLMGateway(settings);
    const r = await gw.complete({ messages: [{ role: "user", content: "x" }] }, "fast");
    expect(r.text).toBe("from b");
    expect(r.provider).toBe("b");
    expect(gw.stats.some((s) => !s.ok)).toBe(true);
  });

  it("does not fall back on bad requests", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ error: { message: "bad" } }), { status: 400 }));
    await expect(new LLMGateway(settings).complete({ messages: [] }, "fast")).rejects.toMatchObject({ kind: "bad_request" });
  });
});
