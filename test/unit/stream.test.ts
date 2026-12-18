import { JsonObjectStream, parseJsonLoose } from "../../src/core/llm/stream";
import { ThinkFilter } from "../../src/core/llm/adapters/common";

describe("JsonObjectStream", () => {
  it("emits each object as soon as it is complete, across chunks", () => {
    const s = new JsonObjectStream();
    expect(s.push('[{"q":"q1","a":["B"]},{"q":"q2"')).toEqual([{ q: "q1", a: ["B"] }]);
    expect(s.push(',"t":"x } {"}')).toEqual([{ q: "q2", t: "x } {" }]);
    expect(s.push("]")).toEqual([]);
  });
  it("handles NDJSON, fences and prose", () => {
    const s = new JsonObjectStream();
    expect(s.push('Sure!\n```json\n{"q":1}\n{"q":2,"n":{"x":1}}\n```')).toEqual([{ q: 1 }, { q: 2, n: { x: 1 } }]);
  });
  it("parseJsonLoose finds the first object", () => {
    expect(parseJsonLoose('here: {"is_quiz": true} done')).toEqual({ is_quiz: true });
  });
});

describe("ThinkFilter", () => {
  it("strips <think> blocks split across chunks", () => {
    const f = new ThinkFilter();
    const out = ["Hel", "lo <thi", "nk>secret", " stuff</th", "ink> world"].map((c) => f.push(c)).join("") + f.flush();
    expect(out).toBe("Hello  world");
  });
});
