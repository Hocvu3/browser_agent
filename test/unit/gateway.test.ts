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

  it("knows from the provider's model list whether the model takes images (asked once)", async () => {
    const list = { data: [{ id: "model-b", architecture: { input_modalities: ["text"] } }, { id: "model-a", architecture: { input_modalities: ["text", "image"] } }] };
    const f = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(JSON.stringify(list), { status: 200 }));
    const g = new LLMGateway(settings);
    expect(await g.acceptsImages()).toBe(false);
    expect(await g.acceptsImages()).toBe(false);
    expect(f).toHaveBeenCalledTimes(1);
    expect(await g.acceptsImages("ma")).toBe(true);
  });

  it("a model the list says nothing about counts as taking images", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("nope", { status: 500 }));
    expect(await new LLMGateway(settings).acceptsImages()).toBe(true);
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

  it("removes the old sample provider and models while untouched", () => {
    const sampleP = { id: "p_9router", name: "9router", preset: "custom", protocol: "openai", baseUrl: "http://localhost:20128/v1", apiKey: "" };
    const sampleM = [
      { id: "m_turbo", label: "9Router Turbo", providerId: "p_9router", model: "9Router_Turbo" },
      { id: "m_normal", label: "9Router Normal", providerId: "p_9router", model: "9Router_Normal" },
    ];
    const mine = { id: "m_mine", label: "Mine", providerId: "p_9router", model: "x" };
    const s = normalizeSettings({ providers: [sampleP], models: [...sampleM, mine], activeModelId: "m_turbo" });
    expect(s.providers).toEqual([]);
    expect(s.models.map((m) => m.id)).toEqual(["m_mine"]);
    expect(s.activeModelId).toBe("m_mine");
    // With an API key the provider is the user's own: keep everything.
    const kept = normalizeSettings({ providers: [{ ...sampleP, apiKey: "sk-1" }], models: sampleM });
    expect(kept.providers).toHaveLength(1);
    expect(kept.models).toHaveLength(2);
  });

  it("renames providers still called by the old long preset names", () => {
    const s = normalizeSettings({ providers: [{ id: "x", name: "OpenAI-compatible (9router, custom)", preset: "custom", protocol: "openai", baseUrl: "http://r/v1", apiKey: "k" }, { id: "y", name: "My Ollama", preset: "ollama", protocol: "openai", baseUrl: "http://o/v1", apiKey: "" }] });
    expect(s.providers.map((p) => p.name)).toEqual(["OpenAI-compatible", "My Ollama"]);
  });
});
