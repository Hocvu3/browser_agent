// What Quiz and Agent remember of earlier screens, and how little it costs.
import { addNote, KEEP_NOTES, logFor, MAX_NOTES, NOTE_CHARS, renderLog, screenNote } from "../../src/core/agent/skills/formquiz/quiz-log";
import { compact, pageNote, PAGE_NOTE_CHARS } from "../../src/core/agent/skills/general";
import type { QuizLog } from "../../src/core/agent/context";

const screen = (q: string) => `Question 1 of 5\n${q}\n[12 radio "Paris" ✓] [13 radio "London"]\n«Next» «Show hint»`;

describe("quiz log", () => {
  it("a note is the question and passage: options left out (the answer has its own line), buttons dropped", () => {
    expect(screenNote(screen("The tower is 330 m tall. Where is it?"))).toBe("Question 1 of 5\nThe tower is 330 m tall. Where is it?\n[Paris ✓]");
  });

  it("is short", () => {
    expect(screenNote("x".repeat(5000)).length).toBe(NOTE_CHARS);
  });

  it("goes into the request oldest first, with what was answered", () => {
    const log: QuizLog = { host: "q.test", entries: [] };
    addNote(log, screen("The tower is 330 m tall."), ["Paris"]);
    addNote(log, "Question 2 of 5\nHow tall is the tower in question 1?\n[20 textbox]", ["330"]);
    const r = renderLog(log);
    expect(r).toMatch(/^Earlier screens of this quiz/);
    expect(r.indexOf("#1 Question 1")).toBeLessThan(r.indexOf("#2 Question 2"));
    expect(r).toContain("→ Paris");
    expect(r).toContain("→ 330");
  });

  it("the same screen solved again replaces its note", () => {
    const log: QuizLog = { host: "q.test", entries: [] };
    addNote(log, screen("A"), ["Paris"]);
    addNote(log, screen("A"), ["London"]);
    expect(log.entries).toHaveLength(1);
    expect(log.entries[0].text).toContain("London");
  });

  it("past the limit it is cut once, so the start of the request changes rarely", () => {
    const log: QuizLog = { host: "q.test", entries: [] };
    for (let i = 1; i <= MAX_NOTES; i++) addNote(log, `Q${i}`, []);
    expect(log.entries).toHaveLength(MAX_NOTES);
    addNote(log, `Q${MAX_NOTES + 1}`, []);
    expect(log.entries.map((e) => e.key)).toEqual(Array.from({ length: KEEP_NOTES }, (_, i) => `Q${MAX_NOTES + 1 - KEEP_NOTES + 1 + i}`));
  });

  it("another site starts over", () => {
    const log: QuizLog = { host: "a.test", entries: [{ key: "k", text: "t" }] };
    logFor(log, "a.test");
    expect(log.entries).toHaveLength(1);
    logFor(log, "b.test");
    expect(log.entries).toHaveLength(0);
    expect(renderLog(log)).toBe("");
  });
});

describe("agent: older pages", () => {
  const page = `URL: https://shop.test/a\nTitle: Laptop A\n# Laptop A\n· Price: 999 €\n· Battery 12 h\n[4] button "Add to cart"\n[5] textbox "Qty" ="2"\n[6] checkbox "Gift wrap" (✓)`;

  it("keep what they said: title, headings, text, what was filled or ticked", () => {
    expect(pageNote(page)).toBe('Laptop A | Laptop A | Price: 999 € | Battery 12 h | [Qty = "2"] | [Gift wrap ✓]');
  });

  it("in a few hundred characters", () => {
    expect(pageNote(`Title: x\n${"· word ".repeat(400)}`).length).toBe(PAGE_NOTE_CHARS);
  });

  it("an older page state becomes its note; the newest stays whole", () => {
    const out = compact([
      { role: "user", content: `task\n<page>\n${page}\n</page>` },
      { role: "tool", content: "<page>\nTitle: Laptop B\n· Price: 1199 €\n[9] button \"Buy\"\n</page>" },
    ]);
    expect(out[0].content).toContain("What it said: Laptop A | Laptop A | Price: 999 €");
    expect(out[0].content).not.toContain("Add to cart");
    expect(out[1].content).toContain('[9] button "Buy"');
  });
});
