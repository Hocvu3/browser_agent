import { diff, serialize } from "../../src/core/agent/observe";
import type { MergedSnapshot } from "../../src/core/agent/tab-bridge";

const base = (nodes: MergedSnapshot["nodes"]): MergedSnapshot => ({ url: "https://x.test/a", title: "T", nodes, frames: [{ frameId: 0, url: "https://x.test/a" }], alerts: [], truncated: false });
const el = (g: number, name: string, extra = {}) => ({ g, frameId: 0, ref: g, kind: "el" as const, tag: "button", role: "button", name, ...extra });

describe("observe", () => {
  it("serializes compactly", () => {
    const s = serialize(base([el(1, "Next"), { g: 2, frameId: 0, ref: 2, kind: "text", tag: "h1", name: "Quiz", level: 1 }, el(3, "A", { role: "radio", checked: true })]));
    expect(s).toContain('[1] button "Next"');
    expect(s).toContain("# Quiz");
    expect(s).toContain('[3] radio "A" (✓)');
  });
  it("sends only changes", () => {
    const nodes = Array.from({ length: 20 }, (_, i) => el(i + 1, `B${i}`));
    const a = base(nodes);
    const b = base([...nodes.slice(1), el(99, "New dialog button")].map((n) => (n.g === 5 ? { ...n, disabled: true } : n)));
    const d = diff(a, b, ["appeared dialog: \"Saved\""]);
    expect(d.full).toBe(false);
    expect(d.text).toContain('+ [99] button "New dialog button"');
    expect(d.text).toContain("~ [5]");
    expect(d.text).toContain("- [1]");
    expect(d.text).toContain("Events:");
  });
  it("falls back to the full page after navigation", () => {
    const d = diff(base([el(1, "x")]), { ...base([el(2, "y")]), url: "https://x.test/b" });
    expect(d.full).toBe(true);
  });
});
