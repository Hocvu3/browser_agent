import { LLMGateway } from "../../src/core/llm/gateway";
import { DEFAULT_SETTINGS, normalizeSettings } from "../../src/shared/settings";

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
    models: [
      { id: "ma", label: "A", providerId: "a", model: "model-a" },
      { id: "mb", label: "B", providerId: "b", model: "model-b" },
    ],
    activeModelId: "mb",
  };

  it("uses exactly the model the user picked", async () => {
    const f = vi.spyOn(globalThis, "fetch").mockImplementation(async () => sse("hi"));
    const r = await new LLMGateway(settings).complete({ messages: [{ role: "user", content: "x" }] });
    expect(r.model).toBe("model-b");
    expect(String(f.mock.calls[0][0])).toContain("http://b/v1");
  });

  it("never switches to another model when the picked one fails", async () => {
    const f = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ error: { message: "bad" } }), { status: 400 }));
    await expect(new LLMGateway(settings).complete({ messages: [] })).rejects.toMatchObject({ kind: "bad_request" });
    expect(f.mock.calls.every((c) => String(c[0]).startsWith("http://b"))).toBe(true);
  });

  it("migrates v0.1 fast/smart roles into a model list", () => {
    const s = normalizeSettings({ roles: { fast: { providerId: "a", model: "x" }, smart: { providerId: "a", model: "y" } }, answerWithSmart: true });
    expect(s.models.map((m) => m.model)).toEqual(["x", "y"]);
    expect(s.activeModelId).toBe(s.models[0].id);
    expect("roles" in s).toBe(false);
  });

  it("starts empty and explains how to add a model", async () => {
    const s = normalizeSettings(undefined);
    expect(s.providers).toEqual([]);
    expect(s.models).toEqual([]);
    await expect(new LLMGateway(s).complete({ messages: [] })).rejects.toThrow(/Chưa có model/);
  });

  it("drops the step limit and folds the 9router preset into OpenAI-compatible", () => {
    const s = normalizeSettings({ maxSteps: 40, providers: [{ id: "p", name: "9router", preset: "9router", protocol: "openai", baseUrl: "http://x/v1", apiKey: "" }] });
    expect("maxSteps" in s).toBe(false);
    expect(s.providers[0].preset).toBe("custom");
  });
});
