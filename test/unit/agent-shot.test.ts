// Agent mode with a provider that refuses the screenshot (a bare 503): the run goes on without it.
import { compact, GeneralAgentSkill, SHOT_MSG } from "../../src/core/agent/skills/general";
import type { AgentContext } from "../../src/core/agent/context";
import { LLMError, type Msg, type ToolCall } from "../../src/core/llm/types";
import { DEFAULT_SETTINGS } from "../../src/shared/settings";

beforeAll(() => {
  (globalThis as unknown as { chrome: unknown }).chrome = { tabs: { query: async () => [] } };
});

const snap = { url: "https://q.test/", title: "Q", nodes: [], frames: [{ frameId: 0, url: "https://q.test/" }], alerts: [], truncated: false };

function run(script: (messages: Msg[], tools: string[]) => ToolCall | Error) {
  const seen: { images: number; tools: string[]; retryServer?: boolean }[] = [];
  let refusals = 0;
  const ctx = {
    bridge: {
      tabId: 1,
      snapshot: async () => snap,
      events: async () => [],
      settle: async () => 0,
      screenshot: async () => ({ image: "data:image/jpeg;base64,AAAA", w: 800, h: 500, scale: 1.5 }),
    },
    llm: {
      acceptsImages: async () => true,
      refuseImages: () => refusals++,
      complete: async (req: { messages: Msg[]; tools?: { name: string }[]; retryServer?: boolean }, opts: { onToolCall?: (c: ToolCall) => void }) => {
        const tools = (req.tools || []).map((t) => t.name);
        seen.push({ images: req.messages.reduce((n, m) => n + (m.images?.length || 0), 0), tools, retryServer: req.retryServer });
        const out = script(req.messages, tools);
        if (out instanceof Error) throw out;
        opts.onToolCall?.(out);
        return { text: "", toolCalls: [out], stopReason: "tool_calls", usage: { input: 0, output: 0, cached: 0 }, ttft: 0, ms: 0, model: "m", provider: "p" };
      },
    },
    settings: () => DEFAULT_SETTINGS,
    emit: () => {},
    signal: new AbortController().signal,
    attachments: [],
    chatFiles: [],
    userMessages: ["what is in the picture?"],
  } as unknown as AgentContext;
  return new GeneralAgentSkill().run(ctx, "what is in the picture?").then((r) => ({ r, seen, refusals: () => refusals }));
}

describe("agent: a refused screenshot", () => {
  it("is dropped, the model is told, the screenshot tool is gone, and the run finishes", async () => {
    let call = 0;
    const { r, seen, refusals } = await run((messages) => {
      call++;
      if (call === 1) return { id: "a", name: "screenshot", args: {} };
      if (messages.some((m) => m.images?.length)) return new LLMError("Server error (503): Provider returned error", 503, true, "server");
      return { id: "b", name: "finish", args: { summary: "From the text: a glass of juice." } };
    });
    expect(r.summary).toBe("From the text: a glass of juice.");
    expect(seen.map((x) => x.images)).toEqual([0, 1, 0]);
    // The request with the fresh screenshot is not retried as is.
    expect(seen[1].retryServer).toBe(false);
    expect(seen[2].tools).not.toContain("screenshot");
    expect(refusals()).toBe(1);
  });
});

describe("agent: screenshots in the history", () => {
  it("only the newest screenshot is sent again; the user's own files stay", () => {
    const out = compact([
      { role: "system", content: "s" },
      { role: "user", content: "task <page>a</page>", images: ["data:user-file"] },
      { role: "user", content: SHOT_MSG, images: ["data:shot1"] },
      { role: "user", content: SHOT_MSG, images: ["data:shot2"] },
      { role: "user", content: SHOT_MSG, images: ["data:shot3"] },
    ]);
    expect(out.flatMap((m) => m.images || [])).toEqual(["data:user-file", "data:shot3"]);
    expect(out[2].content).toBe("(older screenshot omitted)");
  });
});

describe("agent: another agent's actions (over MCP)", () => {
  it("a submit asks the user, whatever the other agent's words say, and names the agent", async () => {
    const snapWithSubmit = { ...snap, nodes: [{ g: 1, ref: 1, frameId: 0, kind: "el", tag: "button", role: "button", name: "Submit order" }] };
    const asked: string[] = [];
    const clicked: number[] = [];
    const ctx = {
      bridge: { tabId: 1, snapshot: async () => snapWithSubmit, events: async () => [], settle: async () => 0, rpc: async () => ({ name: "" }) },
      exec: { run: async (c: { ref: number }) => (clicked.push(c.ref), { ok: true }) },
      settings: () => DEFAULT_SETTINGS,
      emit: () => {},
      confirm: async (q: string) => (asked.push(q), false),
      signal: new AbortController().signal,
      userMessages: [],
      external: "claude-code",
    } as unknown as AgentContext;
    const o = await new GeneralAgentSkill().act(ctx, { actions: [{ do: "click", ref: 1 }] }, () => snapWithSubmit as never, () => {});
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain("claude-code");
    expect(clicked).toEqual([]);
    expect(o.content).toMatch(/declined by the user/);
  });
});
