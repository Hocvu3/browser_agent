// Providers cache a request's beginning when it matches the last request: the history must only
// grow at its end. These tests play a run turn after turn and check the requests.
import { checkpoint, OLD_PAGES_CHARS, OLD_SHOTS, SHOT_MSG } from "../../src/core/agent/skills/general";
import type { Msg } from "../../src/core/llm/types";

const page = (n: number, size = 3000) => `<page>\nTitle: Screen ${n}\n${"· text ".repeat(size / 7)}\n</page>`;
const sent = (messages: Msg[]) => JSON.stringify(checkpoint(messages).map((m) => [m.role, m.content, m.images]));

/** One agent turn: the model acts, the tool result brings a new full page. */
function turn(messages: Msg[], n: number, size?: number) {
  messages.push({ role: "assistant", content: "", toolCalls: [{ id: `c${n}`, name: "act", args: {} }] });
  messages.push({ role: "tool", toolCallId: `c${n}`, name: "act", content: `1. click [3]: ok\n\n${page(n, size)}` });
}

describe("agent history and the provider's cache", () => {
  it("each request starts with the whole previous request (only grows at its end)", () => {
    const messages: Msg[] = [{ role: "system", content: "system" }, { role: "user", content: `task\n\n${page(0)}` }];
    let before = sent(messages);
    for (let n = 1; n <= 8; n++) {
      turn(messages, n);
      const now = sent(messages);
      // The previous request, without its closing bracket, is where this one begins.
      expect(now.startsWith(before.slice(0, -1))).toBe(true);
      before = now;
    }
  });

  it("shortens older pages once, all together, when they add up past the budget; then grows at the end again", () => {
    const messages: Msg[] = [{ role: "system", content: "system" }, { role: "user", content: `task\n\n${page(0, 9000)}` }];
    let cuts = 0;
    let before = sent(messages);
    for (let n = 1; n <= 12; n++) {
      turn(messages, n, 9000);
      const now = sent(messages);
      if (!now.startsWith(before.slice(0, -1))) cuts++;
      before = now;
    }
    // 12 pages of ~9k: a few cuts, not one per turn.
    expect(cuts).toBeGreaterThan(0);
    expect(cuts).toBeLessThanOrEqual(Math.ceil((13 * 9000) / OLD_PAGES_CHARS));
    // After a cut the older pages are notes, the newest is whole.
    const contents = messages.map((m) => m.content);
    expect(contents.filter((c) => c.includes("<page>(older page")).length).toBeGreaterThan(0);
    expect(contents[contents.length - 1]).toContain("Title: Screen 12");
  });

  it("keeps a few older screenshots, then drops them all at once", () => {
    const messages: Msg[] = [{ role: "system", content: "system" }, { role: "user", content: "task" }];
    for (let n = 1; n <= OLD_SHOTS + 1; n++) {
      messages.push({ role: "user", content: SHOT_MSG, images: [`data:shot${n}`] });
      checkpoint(messages);
    }
    expect(messages.flatMap((m) => m.images || [])).toHaveLength(OLD_SHOTS + 1);
    messages.push({ role: "user", content: SHOT_MSG, images: ["data:shot-last"] });
    checkpoint(messages);
    expect(messages.flatMap((m) => m.images || [])).toEqual(["data:shot-last"]);
  });
});
