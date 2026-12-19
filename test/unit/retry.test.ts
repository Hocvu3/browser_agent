import { LLMGateway } from "../../src/core/llm/gateway";
import { retryDelay } from "../../src/core/llm/middleware";
import { retryAfterMs } from "../../src/core/llm/adapters/common";
import { LLMError } from "../../src/core/llm/types";
import { DEFAULT_SETTINGS } from "../../src/shared/settings";

const P = { times: 2, baseMs: 400, rateBaseMs: 1000, maxMs: 30_000 };
const rate = (after?: number) => new LLMError("Rate limited", 429, true, "rate", after);
const mid = () => 0.5; // no jitter

describe("retry backoff", () => {
  it("backs off a 429 from 1 s, doubling, up to 30 s", () => {
    expect(retryDelay(rate(), 0, P, mid)).toBe(1000);
    expect(retryDelay(rate(), 1, P, mid)).toBe(2000);
    expect(retryDelay(rate(), 10, P, mid)).toBe(30_000);
  });

  it("waits what Retry-After asks", () => {
    expect(retryDelay(rate(7000), 0, P, mid)).toBe(7100);
  });

  it("gives up at once when the server asks for longer than the cap", () => {
    expect(retryDelay(rate(90_000), 0, P, mid)).toBeNull();
  });

  it("keeps short waits for network and server errors", () => {
    expect(retryDelay(new LLMError("x", 503, true, "server"), 0, P, mid)).toBe(400);
  });

  it("reads Retry-After in seconds, as a date, and the reset headers", () => {
    expect(retryAfterMs(new Headers({ "retry-after": "3" }))).toBe(3000);
    expect(retryAfterMs(new Headers({ "retry-after": new Date(10_000).toUTCString() }), 4_000)).toBe(6000);
    expect(retryAfterMs(new Headers({ "retry-after-ms": "250" }))).toBe(250);
    expect(retryAfterMs(new Headers({ "x-ratelimit-remaining-requests": "0", "x-ratelimit-reset-requests": "1m2.5s" }))).toBe(62_500);
    expect(retryAfterMs(new Headers({ "x-ratelimit-remaining-tokens": "0", "x-ratelimit-reset-tokens": "120ms" }))).toBe(120);
    // The reset of a limit that did not run out says nothing about this 429.
    expect(retryAfterMs(new Headers({ "x-ratelimit-remaining-requests": "40", "x-ratelimit-reset-requests": "6m0s" }))).toBeUndefined();
    expect(retryAfterMs(new Headers())).toBeUndefined();
  });
});

describe("gateway retries a 429", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
  const settings = {
    ...DEFAULT_SETTINGS,
    providers: [{ id: "a", name: "a", preset: "custom", protocol: "openai" as const, baseUrl: "http://a/v1", apiKey: "" }],
    models: [{ id: "ma", label: "A", providerId: "a", model: "m" }],
    activeModelId: "ma",
  };
  const ok = () =>
    new Response(
      new ReadableStream({
        start(c) {
          c.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ choices: [{ delta: { content: "hi" } }] })}\n\ndata: [DONE]\n\n`));
          c.close();
        },
      }),
      { status: 200 },
    );

  it("waits the server's Retry-After before the second request and tells the listener", async () => {
    vi.useFakeTimers();
    const f = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response("{}", { status: 429, headers: { "retry-after": "2" } }))
      .mockImplementation(async () => ok());
    const g = new LLMGateway(settings);
    const waits: number[] = [];
    g.waitListeners.add((ms) => waits.push(ms));
    const p = g.complete({ messages: [{ role: "user", content: "x" }] });
    await vi.advanceTimersByTimeAsync(1500);
    expect(f).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect((await p).text).toBe("hi");
    expect(f).toHaveBeenCalledTimes(2);
    expect(waits).toEqual([2100]);
  });

  it("a request that asks not to retry server errors gets one try", async () => {
    const f = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 503 }));
    await expect(new LLMGateway(settings).complete({ messages: [], retryServer: false })).rejects.toMatchObject({ kind: "server" });
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("stops waiting when the user presses Stop", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 429, headers: { "retry-after": "20" } }));
    const ctrl = new AbortController();
    const p = new LLMGateway(settings).complete({ messages: [], signal: ctrl.signal });
    setTimeout(() => ctrl.abort(), 20);
    await expect(p).rejects.toMatchObject({ kind: "aborted" });
  });
});
