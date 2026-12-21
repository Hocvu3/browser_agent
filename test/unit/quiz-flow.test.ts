// The whole Quiz press with a fake page and a fake model: what gets clicked, typed and dragged, in order.
import { FormQuizSkill, parseAnswer } from "../../src/core/agent/skills/formquiz";
import type { AgentContext } from "../../src/core/agent/context";
import type { GlobalNode, QuizScreen } from "../../src/core/agent/tab-bridge";
import type { Command } from "../../src/shared/types";
import { DEFAULT_SETTINGS } from "../../src/shared/settings";
import { LLMError } from "../../src/core/llm/types";
import type { QuizLog } from "../../src/core/agent/context";

const el = (g: number, role: string, name: string, extra: Partial<GlobalNode> = {}) => ({ g, ref: g, frameId: 0, kind: "el", tag: "button", role, name, ...extra }) as GlobalNode;

interface PressOpts {
  note?: string;
  /** Screens read one after the other (the last one repeats). */
  screens?: GlobalNode[][];
  visual?: boolean;
  /** The model fails while an image is attached: 400 about images, or a bare 503 from the provider. */
  textOnly?: "400" | "503";
  /** The provider's model list says the model reads text only. */
  listedTextOnly?: boolean;
  /** The chat's quiz log (shared across presses). */
  log?: QuizLog;
  /** The screen's text the model reads. */
  text?: string;
  /** Answer slots the screen has. */
  slots?: number;
  /** The agent's answer_quiz: the whole page. */
  wholePage?: boolean;
  /** Files the user attached in the chat (name → text). */
  files?: Record<string, string>;
}

/** Models the fake gateway was told refuse pictures (it lives as long as the panel, across presses). */
const refused = new Set<string>();

/** One press of Solve on a fake page: `replies` are the model's answers, call after call. */
function press(nodes: GlobalNode[], replies: string | string[], o: PressOpts = {}) {
  const done: Command[] = [];
  const sent: { images: number; text: string; retryServer?: boolean; total: number }[] = [];
  const list = Array.isArray(replies) ? replies : [replies];
  const screens = (o.screens || [nodes]).map((ns, i): QuizScreen => ({ url: "https://quiz.test/", title: "Quiz", text: o.text ?? `screen ${i}`, byRef: new Map(ns.map((n) => [n.g, n])), slots: o.slots ?? 1, visual: !!o.visual, truncated: false }));
  let reads = 0;
  const screenAsked: boolean[] = [];
  let calls = 0;
  const ctx = {
    bridge: {
      url: async () => "https://quiz.test/",
      settle: async () => 0,
      screen: async (_max: number, whole: boolean) => ((screenAsked.push(!!whole)), screens[Math.min(reads++, screens.length - 1)]),
      // Sent at half the page's size: a point on it is twice as far on the page.
      screenshot: async () => ({ image: "data:image/jpeg;base64,AAAA", w: 800, h: 600, scale: 2 }),
      onRef: async () => ({ frameId: 0, res: { ok: true } }),
      rpc: async (m: string) => (m === "nameAt" ? { name: "" } : {}),
    },
    exec: {
      run: async (c: Command) => {
        done.push(c);
        return { ok: true };
      },
      trusted: async (c: Command) => {
        done.push(c);
        return { ok: true };
      },
    },
    llm: {
      acceptsImages: async () => !o.listedTextOnly && !refused.has(o.textOnly || "m"),
      refuseImages: () => refused.add(o.textOnly || "m"),
      complete: async (req: { messages: { content: string; images?: string[] }[]; retryServer?: boolean }, opts: { onText?: (d: string) => void }) => {
        const last = req.messages[req.messages.length - 1];
        sent.push({ images: last.images?.length || 0, text: last.content, retryServer: req.retryServer, total: req.messages.reduce((k, m) => k + (m.images?.length || 0), 0) });
        if (o.textOnly === "400" && last.images?.length) throw new LLMError("Request failed (400): image input is not supported by this model", 400, false, "bad_request");
        if (o.textOnly === "503" && last.images?.length) throw new LLMError("Server error (503): Provider returned error", 503, true, "server");
        const reply = list[Math.min(calls++, list.length - 1)];
        for (const line of reply.split("\n")) opts.onText?.(line + "\n");
        return { text: reply, stopReason: "stop" };
      },
    },
    profiles: { get: async () => null, recordSuccess: async () => {}, update: async () => null },
    settings: () => ({ ...DEFAULT_SETTINGS, activeModelId: o.textOnly ? `text-only-${o.textOnly}` : "m" }),
    emit: () => {},
    signal: new AbortController().signal,
    chatFiles: Object.entries(o.files || {}).map(([name, text]) => ({ id: name, name, kind: "text", mime: "text/plain", size: text.length, data: text, file: new Blob([text], { type: "text/plain" }) })),
    attachments: [],
    userMessages: [o.note || ""],
    quizLog: o.log,
  } as unknown as AgentContext;
  return new FormQuizSkill().run(ctx, o.note || "", { wholePage: o.wholePage }).then((r) => ({ r, done, sent, screenAsked }));
}

const clicks = (done: Command[]) =>
  done.map((c) =>
    c.do === "click" ? (c.ref ?? `(${c.x},${c.y})`) : c.do === "drag" ? `${c.ref}>${c.to_ref}` : c.do === "type" ? `${c.ref}="${c.text}"` : c.do === "press" ? `${c.ref}:${c.keys}` : c.do === "select" ? `${c.ref}=${c.value}` : `${c.do} ${"ref" in c ? c.ref : ""}`,
  );

describe("quiz press", () => {
  it("match the pairs: left item, then its match, pair after pair", async () => {
    const nodes = [
      el(1, "button", "1 Joseph Goebbels"),
      el(2, "button", "2 Hermann Göring"),
      el(3, "button", "3 Heinrich Himmler"),
      el(4, "button", "4 Albert Speer"),
      el(5, "button", "A Verantwortete die Rüstungsproduktion"),
      el(6, "button", "B Leitete die Propaganda"),
      el(7, "button", "C Oberbefehlshaber der Luftwaffe"),
      el(8, "button", "D Leitete SS und Polizei"),
    ];
    const { r, done } = await press(nodes, '{"pairs":[[1,6],[2,7],[3,8],[4,5]]}');
    expect(clicks(done)).toEqual([1, 6, 2, 7, 3, 8, 4, 5]);
    expect(r.summary).toContain("Joseph Goebbels → B Leitete die Propaganda");
  });

  it("an item left selected is cleared before matching", async () => {
    const nodes = [el(1, "button", "Goebbels"), el(5, "button", "A Rüstung", { checked: true }), el(6, "button", "B Propaganda")];
    const { done } = await press(nodes, '{"pairs":[[1,6]]}');
    expect(clicks(done)).toEqual([5, 1, 6]);
  });

  it("drag and drop: each item onto its target", async () => {
    const nodes = [el(1, "clickable", "Paris", { draggable: true }), el(2, "clickable", "Berlin", { draggable: true }), el(3, "clickable", "France"), el(4, "clickable", "Germany")];
    const { done } = await press(nodes, '{"drag":[[1,3],[2,4]]}');
    expect(clicks(done)).toEqual(["1>3", "2>4"]);
  });

  it("a word bank: the words in order; a gap: typed, never with Enter", async () => {
    const nodes = [el(1, "button", "bin"), el(2, "button", "Student"), el(9, "textbox", "gap", { tag: "input" })];
    const { done } = await press(nodes, '{"pick":[1,2]}\n{"ref":9,"t":"Reichskanzler"}');
    expect(clicks(done)).toEqual([1, 2, '9="Reichskanzler"']);
    expect(done.some((c) => c.do === "type" && c.submit)).toBe(false);
  });

  it("never presses Next / Check / helpers, even when the model asks", async () => {
    const nodes = [el(1, "radio", "Paris"), el(2, "button", "Next"), el(3, "button", "Show options"), el(4, "link", "Help", { href: "example.com/help" })];
    const { done } = await press(nodes, '{"pick":[2,3,4,1]}');
    expect(clicks(done)).toEqual([1]);
  });

  it("only tell: nothing is touched, the answers are shown", async () => {
    const { r, done } = await press([el(1, "radio", "Paris")], '{"fill":false}\n{"pick":[1]}', { note: "chỉ cho xem đáp án" });
    expect(done).toEqual([]);
    expect(r.summary).toContain("Paris");
  });
});

describe("quiz press: any other kind of question", () => {
  it("free steps run in order: a slider by keys, a star rating, a double click", async () => {
    const nodes = [el(1, "slider", "Temperature"), el(2, "clickable", "4 stars"), el(3, "clickable", "Word")];
    const { done, r } = await press(nodes, '{"do":[{"key":[1,"ArrowRight"]},{"key":[1,"ArrowRight"]},{"click":2},{"dblclick":3}]}');
    expect(clicks(done)).toEqual(["1:ArrowRight", "1:ArrowRight", 2, "dblclick 3"]);
    expect(r.summary).toMatch(/Đã điền 1|Filled 1/);
  });

  it("free steps keep the guards: no Enter, no Next, no element off the screen", async () => {
    const nodes = [el(1, "textbox", "Answer", { tag: "input" }), el(2, "button", "Next")];
    const { done } = await press(nodes, '{"do":[{"type":[1,"42"]},{"key":[1,"Enter"]},{"click":2},{"click":99}]}');
    expect(clicks(done)).toEqual(['1="42"']);
  });

  it("look again: open a dropdown, then pick the option that appeared (two calls)", async () => {
    const closed = [el(1, "combobox", "Country")];
    const open = [el(1, "combobox", "Country", { expanded: true }), el(5, "option", "Vietnam"), el(6, "option", "Germany")];
    const { done, sent, r } = await press(closed, ['{"do":[{"click":1}],"then":"look"}', '{"pick":[5]}'], { screens: [closed, open] });
    expect(clicks(done)).toEqual([1, 5]);
    expect(sent).toHaveLength(2);
    expect(sent[1].text).toContain("The screen now");
    expect(r.summary).toContain("Vietnam");
  });

  it("looking again sends the new screenshot only, not the old one again", async () => {
    const { sent } = await press([el(1, "button", "Reveal")], ['{"do":[{"click":1}],"then":"look"}', '{"pick":[1]}'], { visual: true });
    expect(sent.map((x) => x.total)).toEqual([1, 1]);
  });

  it("looks again at most twice", async () => {
    const { sent } = await press([el(1, "button", "Reveal")], ['{"do":[{"click":1}],"then":"look"}']);
    expect(sent).toHaveLength(3);
  });

  it("a screen with pictures goes with a screenshot; click_at clicks a point of it", async () => {
    const { done, sent } = await press([el(1, "clickable", "map")], '{"do":[{"click_at":[120,80]}]}', { visual: true });
    expect(sent[0].images).toBe(1);
    expect(sent[0].text).toContain("800×600 pixels");
    expect(clicks(done)).toEqual(["(240,160)"]);
  });

  it("click_at without a screenshot is not run", async () => {
    const { done } = await press([el(1, "clickable", "map")], '{"do":[{"click_at":[120,80]}]}');
    expect(done).toEqual([]);
  });

  it("a text-only model that refuses the screenshot (400): asked again without it, and not sent one again", async () => {
    const { sent, done } = await press([el(1, "radio", "Paris")], '{"pick":[1]}', { visual: true, textOnly: "400" });
    expect(sent.map((x) => x.images)).toEqual([1, 0]);
    expect(clicks(done)).toEqual([1]);
    const again = await press([el(1, "radio", "Paris")], '{"pick":[1]}', { visual: true, textOnly: "400" });
    expect(again.sent.map((x) => x.images)).toEqual([0]);
  });

  it("a provider that answers a bare 503 to the screenshot: solved from the text", async () => {
    const { sent, done, r } = await press([el(1, "button", "Backstreet Boys")], '{"pick":[1]}', { visual: true, textOnly: "503" });
    expect(sent.map((x) => x.images)).toEqual([1, 0]);
    // The request with the picture is not retried as is (that would only spend more of the rate limit).
    expect(sent.map((x) => x.retryServer)).toEqual([false, true]);
    expect(clicks(done)).toEqual([1]);
    expect(r.summary).toContain("Backstreet Boys");
    // The user is told the picture was not seen.
    expect(r.summary).toMatch(/không nhận ảnh|refused the screenshot/);
  });

  it("a model the provider lists as text only is never sent a screenshot", async () => {
    const { sent, r } = await press([el(1, "radio", "Paris")], '{"pick":[1]}', { visual: true, listedTextOnly: true });
    expect(sent.map((x) => x.images)).toEqual([0]);
    expect(r.summary).toMatch(/không xem được ảnh|could not see them/);
  });
});

describe("quiz press: earlier screens", () => {
  it("a later question sees the earlier screens and their answers; the first one sees none", async () => {
    const log: QuizLog = { host: "", entries: [] };
    const q1 = await press([el(1, "radio", "330 m")], '{"pick":[1]}', { log, text: 'The Eiffel Tower: how tall? [1 radio "330 m"]' });
    expect(q1.sent[0].text).not.toContain("Earlier screens");
    const q2 = await press([el(7, "textbox", "Answer", { tag: "input" })], '{"ref":7,"t":"330"}', { log, text: 'Type the height from question 1: [7 textbox "Answer"]' });
    const t = q2.sent[0].text;
    expect(t).toContain("Earlier screens of this quiz");
    expect(t).toContain("The Eiffel Tower: how tall?");
    expect(t).toContain("→ 330 m");
    // Before this screen, so the start of the request is the same as on the last press.
    expect(t.indexOf("Earlier screens")).toBeLessThan(t.indexOf("<screen>"));
    // The note (in Agent mode the model writes it anew each call) comes after the steady notes.
    expect(t.indexOf("Earlier screens")).toBeLessThan(t.indexOf("User's note"));
  });
});

describe("quiz press: a long form on one page", () => {
  it("Quiz mode sends a long form to Agent mode without a model call", async () => {
    const { sent, r } = await press([el(1, "radio", "A")], '{"pick":[1]}', { slots: 50 });
    expect(sent).toHaveLength(0);
    expect(r.summary).toMatch(/Agent/);
  });

  it("the agent's answer_quiz reads the whole page and answers it all in one call", async () => {
    const nodes = Array.from({ length: 50 }, (_, i) => el(i + 1, "radio", `answer ${i + 1}`));
    const reply = nodes.map((n) => `{"pick":[${n.g}]}`).join("\n");
    const { sent, done, screenAsked } = await press(nodes, reply, { slots: 50, wholePage: true });
    expect(screenAsked).toEqual([true]);
    expect(sent).toHaveLength(1);
    expect(done).toHaveLength(50);
  });
});

describe("quiz press: the whole mouse", () => {
  const box = [el(1, "option", "Rot"), el(2, "option", "Blau"), el(3, "option", "Grün")];

  it("ctrl / shift held while clicking: several items of a list", async () => {
    const { done } = await press(box, '{"do":[{"click":1},{"click":[3,"ctrl"]},{"click":{"ref":2,"mods":["Control","shift"]}}]}');
    expect(done.map((c) => [c.do, "ref" in c ? c.ref : null, "modifiers" in c ? c.modifiers : undefined])).toEqual([
      ["click", 1, undefined],
      ["click", 3, ["ctrl"]],
      ["click", 2, ["ctrl", "shift"]],
    ]);
  });

  it("triple, middle and right click, a zoom on an element", async () => {
    const { done } = await press([el(4, "clickable", "Absatz"), el(5, "clickable", "Karte")], '{"do":[{"triple_click":4},{"middle_click":4},{"right_click":5},{"zoom":[5,"out"]}]}');
    expect(done.map((c) => `${c.do}${"direction" in c ? ":" + c.direction : ""} ${"ref" in c ? c.ref : ""}`)).toEqual(["triple_click 4", "middle_click 4", "right_click 5", "zoom:out 5"]);
  });

  it("drag onto a point of the screenshot (and from a point), in page pixels", async () => {
    const { done } = await press([el(6, "clickable", "Hauptstadt", { draggable: true })], '{"do":[{"drag_to":[6,100,50]},{"drag_to":[10,20,30,40]}]}', { visual: true });
    expect(done).toEqual([
      { do: "drag", ref: 6, to_x: 200, to_y: 100 },
      { do: "drag", x: 20, y: 40, to_x: 60, to_y: 80 },
    ]);
  });

  it("drag onto a point without a screenshot is not run", async () => {
    const { done, r } = await press([el(6, "clickable", "Hauptstadt")], '{"do":[{"drag_to":[6,100,50]}]}');
    expect(done).toEqual([]);
    expect(r.summary).toContain("without a screenshot");
  });

  it("upload: the attached file by name onto the field, its button or the drop zone", async () => {
    const { done } = await press([el(7, "button", "Datei wählen")], '{"do":[{"upload":[7,"aufsatz"]}]}', { files: { "notes.txt": "x", "aufsatz.txt": "Mein Aufsatz" } });
    expect(done).toHaveLength(1);
    const c = done[0] as Extract<Command, { do: "upload" }>;
    expect(c.ref).toBe(7);
    expect(c.files.map((f) => f.name)).toEqual(["aufsatz.txt"]);
    expect(atob(c.files[0].data.split(",")[1])).toBe("Mein Aufsatz");
  });

  it("upload with nothing attached is skipped and said", async () => {
    const { done, r } = await press([el(7, "button", "Datei wählen")], '{"do":[{"upload":7}]}');
    expect(done).toEqual([]);
    expect(r.summary).toContain("no file attached");
  });

  it("how to answer the page's next dialog goes before the click that opens it", async () => {
    const { done } = await press([el(8, "button", "Antwort ändern")], '{"do":[{"dialog":false},{"click":8}]}');
    expect(done).toEqual([{ do: "dialog", accept: false, text: undefined }, { do: "click", ref: 8 }]);
  });
});

describe("answer lines", () => {
  it("pairs and drag, as lists or objects", () => {
    expect(parseAnswer({ pairs: [[1, 6], [2, 7]] })).toEqual({ pairs: [[1, 6], [2, 7]] });
    expect(parseAnswer({ match: [{ a: 1, b: 6 }] })).toEqual({ pairs: [[1, 6]] });
    expect(parseAnswer({ drag: [{ from: 1, to: 3 }] })).toEqual({ drag: [[1, 3]] });
    expect(parseAnswer({ order: [3, 1, 2] })).toEqual({ pick: [3, 1, 2] });
    expect(parseAnswer({ do: [{ type: { ref: 5, text: "x" } }, { key: ["ArrowDown", 7] }], then: "look" })).toEqual({ steps: [{ kind: "type", ref: 5, text: "x" }, { kind: "key", ref: 7, keys: "ArrowDown" }], look: true });
  });

  it("the new steps, read leniently", () => {
    const steps = (d: unknown) => (parseAnswer({ do: [d] }) as { steps: unknown[] }).steps;
    expect(steps({ click: [4, ["ctrl", "cmd"]] })).toEqual([{ kind: "click", ref: 4, mods: ["ctrl", "meta"] }]);
    expect(steps({ drag_to: { ref: 3, x: 10, y: 20 } })).toEqual([{ kind: "drag_to", ref: 3, x: 10, y: 20 }]);
    expect(steps({ drag_to: { from: [1, 2], to: [3, 4] } })).toEqual([{ kind: "drag_to", x0: 1, y0: 2, x: 3, y: 4 }]);
    expect(steps({ zoom: [30, 40, "in"] })).toEqual([{ kind: "zoom", x: 30, y: 40, dir: "in" }]);
    expect(steps({ zoom: { ref: 9, direction: "out" } })).toEqual([{ kind: "zoom", ref: 9, dir: "out" }]);
    expect(steps({ upload: { ref: 10, files: ["a.png", "b.png"] } })).toEqual([{ kind: "upload", ref: 10, names: ["a.png", "b.png"] }]);
    expect(steps({ dialog: [true, "Gruppe A"] })).toEqual([{ kind: "dialog", accept: true, text: "Gruppe A" }]);
  });
});
