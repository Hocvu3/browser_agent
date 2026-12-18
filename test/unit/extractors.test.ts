// @vitest-environment happy-dom
import { extractPageModel } from "../../src/core/perception/extractors";
import { classifyControl } from "../../src/core/perception/extractors/controls";

beforeAll(() => {
  // happy-dom has no layout: give every element a box so it counts as visible.
  Element.prototype.getBoundingClientRect = function () {
    return { x: 0, y: 0, top: 0, left: 0, right: 100, bottom: 20, width: 100, height: 20, toJSON() {} } as DOMRect;
  };
});

describe("controls", () => {
  it("classifies labels in English and Vietnamese", () => {
    expect(classifyControl("Tiếp theo →")).toBe("next");
    expect(classifyControl("Nộp bài")).toBe("submit");
    expect(classifyControl("Kiểm tra")).toBe("check");
    expect(classifyControl("Bắt đầu làm bài")).toBe("start");
    expect(classifyControl("Submit all and finish")).toBe("submit");
    expect(classifyControl("›")).toBe("next");
    expect(classifyControl("Hà Nội")).toBeNull();
  });
});

describe("extractPageModel", () => {
  it("groups native radios and finds question text and Next", () => {
    document.body.innerHTML = `
      <div class="que"><div class="qtext">Thủ đô của Việt Nam?</div>
        <input type="radio" name="q1" id="a"><label for="a">Hà Nội</label>
        <input type="radio" name="q1" id="b"><label for="b">Huế</label></div>
      <div class="que"><label for="n">Họ tên</label><input id="n" type="text"></div>
      <button>Tiếp theo</button>`;
    const pm = extractPageModel(0, null);
    expect(pm.questions).toHaveLength(2);
    expect(pm.questions[0]).toMatchObject({ kind: "single", text: "Thủ đô của Việt Nam?" });
    expect(pm.questions[0].options!.map((o) => o.label)).toEqual(["Hà Nội", "Huế"]);
    expect(pm.questions[1]).toMatchObject({ kind: "text", text: "Họ tên" });
    expect(pm.controls.next).toBeDefined();
  });

  it("reads ARIA radiogroups labelled by a heading", () => {
    document.body.innerHTML = `
      <div id="t1">Which planet is red?</div>
      <div role="radiogroup" aria-labelledby="t1">
        <div role="radio" aria-checked="false" aria-label="Venus"></div>
        <div role="radio" aria-checked="true" aria-label="Mars"></div>
      </div>`;
    const pm = extractPageModel(0, null);
    expect(pm.questions[0]).toMatchObject({ kind: "single", text: "Which planet is red?", answered: true });
    expect(pm.questions[0].options![1].selected).toBe(true);
  });

  it("changes fingerprint when the question changes", () => {
    document.body.innerHTML = `<fieldset><legend>Q1</legend><input type="radio" name="x" id="x1"><label for="x1">A</label></fieldset>`;
    const a = extractPageModel(0, null).fingerprint;
    document.body.innerHTML = `<fieldset><legend>Q2</legend><input type="radio" name="x" id="x1"><label for="x1">A</label></fieldset>`;
    expect(extractPageModel(0, null).fingerprint).not.toBe(a);
  });
});
