// @vitest-environment happy-dom
import { buildScreen } from "../../src/core/perception/screen";
import { isHelperLabel, isNavLabel } from "../../src/core/perception/controls";
import { answerFromProse, parseAnswer } from "../../src/core/agent/skills/formquiz";
import type { GlobalNode } from "../../src/core/agent/tab-bridge";

beforeAll(() => {
  // happy-dom has no layout: give every element a box on screen so it counts as visible.
  Element.prototype.getBoundingClientRect = function () {
    return { x: 0, y: 0, top: 0, left: 0, right: 100, bottom: 20, width: 100, height: 20, toJSON() {} } as DOMRect;
  };
});

/** The screen as the model reads it, with each placeholder shown as [role "name"]. */
function read(html: string) {
  document.body.innerHTML = html;
  const s = buildScreen(0);
  const text = s.text.replace(/⟦(\d+)⟧/g, (_, k) => `[${s.nodes[Number(k)].role} "${s.nodes[Number(k)].name || ""}"]`);
  return { ...s, text };
}

describe("labels that are never answers", () => {
  it("navigation", () => {
    for (const l of ["Tiếp theo →", "Nộp bài", "Kiểm tra", "Bắt đầu làm bài", "Submit all and finish", "›", "CHECK"]) expect(isNavLabel(l)).toBe(true);
    for (const l of ["Hà Nội", "Mars", "5", "JavaScript"]) expect(isNavLabel(l)).toBe(false);
  });
  it("quiz helpers", () => {
    for (const l of ["I'm guessing", "Show options", "Gợi ý", "Đơn giản hóa", "Mẹo ghi nhớ", "Hint"]) expect(isHelperLabel(l)).toBe(true);
    for (const l of ["Đức xâm lược Ba Lan", "Reichskanzler", "Mars"]) expect(isHelperLabel(l)).toBe(false);
  });
});

describe("quiz screen", () => {
  it("a gap keeps its sentence, short words included; helpers and Check get no ref", () => {
    const s = read(`
      <div class="card">
        <p>Fill the gap</p>
        <h2>Im Januar 1933 wurde Adolf Hitler</h2>
        <div><span>zum</span><input type="text" aria-label="Your answer for the gap"><span>ernannt.</span></div>
        <p>Press Enter to check</p>
        <label><input type="checkbox"> I'm guessing</label>
        <button>Show options</button><button>CHECK</button>
      </div>`);
    expect(s.text).toContain("«I'm guessing»");
    expect(s.text).toContain("Im Januar 1933 wurde Adolf Hitler");
    expect(s.text).toContain('zum [textbox "Your answer for the gap"] ernannt.');
    expect(s.text).toContain("«Show options»");
    expect(s.text).toContain("«CHECK»");
    expect(s.nodes.map((n) => n.name)).toEqual(["Your answer for the gap"]);
    expect(s.slots).toBe(1);
  });

  it("radio answers with labels: one token each, label text not repeated", () => {
    const s = read(`
      <h1>Thử Thách Thế Chiến II</h1>
      <p>Sự kiện nào châm ngòi cho Thế chiến II ở châu Âu năm 1939?</p>
      <label><input type="radio" name="a"> Ý tấn công Hy Lạp</label>
      <label><input type="radio" name="a"> Đức xâm lược Ba Lan</label>
      <div><button>Gợi ý</button><button>Mẹo ghi nhớ</button></div>
      <button>Tiếp theo</button>`);
    expect(s.text.match(/Đức xâm lược Ba Lan/g)).toHaveLength(1);
    expect(s.nodes.map((n) => n.role)).toEqual(["radio", "radio"]);
    expect(s.text).toContain("«Gợi ý»");
    expect(s.text).toContain("«Tiếp theo»");
    expect(s.slots).toBe(1);
  });

  it("clickable answer cards (divs) are answer elements", () => {
    const s = read(`<p>Thủ đô?</p><div class="answers"><div class="option" style="cursor:pointer" onclick="1">Hà Nội</div><div class="option" style="cursor:pointer" onclick="1">Huế</div></div>`);
    expect(s.nodes.map((n) => n.name)).toEqual(["Hà Nội", "Huế"]);
  });

  it("answers made of buttons stay pickable", () => {
    const s = read(`<p>2 + 3 = ?</p><div><button>4</button><button>5</button></div><button>Next</button>`);
    expect(s.nodes.map((n) => n.name)).toEqual(["4", "5"]);
  });

  it("menus, footers and links away are left out", () => {
    const s = read(`<nav><a href="/home">Home</a></nav><p>Q?</p><label><input type="radio" name="x"> Yes</label><a href="https://example.com/help">Help</a><footer>© 2026</footer>`);
    expect(s.text).not.toContain("Home");
    expect(s.text).not.toContain("2026");
    expect(s.nodes.map((n) => n.name)).toEqual(["Yes"]);
  });

  it("one-letter boxes of a word: one answer slot, each box marked max=1", () => {
    const boxes = Array.from({ length: 8 }, () => `<input type="text" maxlength="1">`).join("");
    const s = read(`<p>Translate: Chancellor</p><div class="word">${boxes}</div><button>Check</button>`);
    expect(s.slots).toBe(1);
    expect(s.nodes).toHaveLength(8);
    expect(s.nodes.every((n) => n.maxLength === 1)).toBe(true);
  });

  it("two gaps in one sentence: both fields inline, one slot", () => {
    const s = read(`<p>Berlin <input type="text" aria-label="gap 1"> die Hauptstadt <input type="text" aria-label="gap 2"> Deutschland.</p>`);
    expect(s.text).toBe('Berlin [textbox "gap 1"] die Hauptstadt [textbox "gap 2"] Deutschland.');
    expect(s.slots).toBe(1);
  });

  it("a word bank: the words are answer elements", () => {
    const s = read(`<p>Ich <span class="gap">___</span> Student.</p><div class="bank"><button>bin</button><button>bist</button><button>ist</button></div><button>Check</button>`);
    expect(s.nodes.map((n) => n.name)).toEqual(["bin", "bist", "ist"]);
    expect(s.text).toContain("«Check»");
  });

  it("counts answer slots, to send long forms to Agent mode", () => {
    const fields = Array.from({ length: 7 }, (_, i) => `<label>Q${i}<input type="text" name="f${i}"></label>`).join("");
    expect(read(fields).slots).toBe(7);
  });
});

describe("reading the model's answers", () => {
  it("picks, fields, none, and loose forms", () => {
    expect(parseAnswer({ pick: [12] })).toEqual({ pick: [12] });
    expect(parseAnswer({ pick: 12 })).toEqual({ pick: [12] });
    expect(parseAnswer({ pick: ["7", "9"] })).toEqual({ pick: [7, 9] });
    expect(parseAnswer({ ref: 5, t: "Reichskanzler" })).toEqual({ ref: 5, t: "Reichskanzler" });
    expect(parseAnswer({ ref: 5 })).toEqual({ pick: [5] });
    expect(parseAnswer({ none: true })).toBe("none");
    expect(parseAnswer({ say: "x" })).toBeNull();
  });

  const node = (g: number, role: string, name: string) => ({ g, ref: g, frameId: 0, kind: "el", tag: "x", role, name }) as GlobalNode;

  it("an answer in words: the choice it names (the longest match)", () => {
    const nodes = [node(1, "radio", "Ba Lan"), node(2, "radio", "Đức xâm lược Ba Lan"), node(3, "radio", "Nhật chiếm Mãn Châu")];
    expect(answerFromProse("Đáp án: Đức xâm lược Ba Lan.", nodes)).toEqual({ pick: [2] });
    expect(answerFromProse("Không biết", nodes)).toBeNull();
  });

  it("an answer in words for the only field", () => {
    expect(answerFromProse("Reichskanzler", [node(4, "textbox", "Your answer")])).toEqual({ ref: 4, t: "Reichskanzler" });
  });
});

describe("quiz screen: the whole page (the agent's answer_quiz)", () => {
  // Elements sit at the y their data-y says (happy-dom has no layout).
  let saved: typeof Element.prototype.getBoundingClientRect;
  beforeAll(() => {
    saved = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function () {
      const y = Number((this.closest?.("[data-y]") as HTMLElement | null)?.dataset.y || 0);
      return { x: 0, y, top: y, left: 0, right: 100, bottom: y + 20, width: 100, height: 20, toJSON() {} } as DOMRect;
    };
  });
  afterAll(() => (Element.prototype.getBoundingClientRect = saved));
  const page = `<div data-y="0"><p>Câu 1 gần</p><label><input type="radio" name="a"> A1</label></div><div data-y="9000"><p>Câu 110 xa</p><label><input type="radio" name="b"> B1</label></div>`;

  it("the screen alone leaves out a question far down the page", () => {
    document.body.innerHTML = page;
    const s = buildScreen(0);
    expect(s.text).toContain("Câu 1 gần");
    expect(s.text).not.toContain("Câu 110 xa");
  });

  it("the whole page reads it too", () => {
    document.body.innerHTML = page;
    const s = buildScreen(0, 60_000, true);
    expect(s.text).toContain("Câu 110 xa");
    expect(s.slots).toBe(2);
  });
});
