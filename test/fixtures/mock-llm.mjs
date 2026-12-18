// Deterministic OpenAI-compatible mock (streaming) for e2e tests.
// Quiz prompts are answered from the fixture bank; the general agent gets a
// scripted "fill the contact form" plan.
import http from "node:http";

const CORRECT = [
  [/thủ đô của việt nam/i, ["Hà Nội"]],
  [/2 \+ 3/i, ["5"]],
  [/red planet/i, ["Mars"]],
  [/số nguyên tố/i, ["2", "5"]],
  [/trình duyệt web/i, ["JavaScript"]],
];

// The user's note, as a real model would read it: only tell / explain.
const onlyTell = (user) => /User instructions:[^\n]*(đừng điền|không điền|chỉ (cho|hiện|trả)|don'?t fill|only (tell|show))/i.test(user);
const explain = (user) => /User instructions:[^\n]*(giải thích|explain)/i.test(user);

function answerQuiz(user) {
  const out = [];
  if (onlyTell(user)) out.push({ fill: false });
  const blocks = user.split(/\n(?=q\d+|f\d+q\d+ )/i);
  for (const b of blocks) {
    const m = /^(f?\d*q\d+) \[(\w+)[^\]]*\] (.*)$/im.exec(b);
    if (!m) continue;
    const [, qid, kind, text] = m;
    if (kind === "text" || kind === "textarea") {
      out.push({ q: qid, t: "Nguyen Van A", c: 0.9 });
      continue;
    }
    const opts = [...b.matchAll(/^\s+([A-Z])\) (.*)$/gm)].map((x) => ({ l: x[1], label: x[2].trim() }));
    const want = (CORRECT.find(([re]) => re.test(text)) || [null, []])[1];
    const letters = opts.filter((o) => want.some((w) => o.label === w || o.label.endsWith(". " + w) || o.label.endsWith(" " + w))).map((o) => o.l);
    out.push({ q: qid, a: letters.length ? letters : [opts[0]?.l || "A"], c: letters.length ? 0.95 : 0.2 });
  }
  if (explain(user)) out.push({ say: "Giải thích: Hà Nội là thủ đô, 2 + 3 = 5." });
  return out.map((o) => JSON.stringify(o)).join("\n");
}

// Quiz on an unrecognised layout: the page state comes as "[ref] role "name"" lines. Pick the
// refs of the right answers, or say there is no question yet.
function solveScreen(user) {
  const out = onlyTell(user) ? [{ fill: false }] : [];
  for (const [re, want] of CORRECT) {
    if (!re.test(user)) continue;
    const refs = [...user.matchAll(/\[(\d+)\] [\w-]+ "([^"]*)"/g)].filter((m) => want.includes(m[2].trim())).map((m) => Number(m[1]));
    if (refs.length) out.push({ pick: refs });
  }
  return out.some((o) => o.pick) ? out.map((o) => JSON.stringify(o)).join("\n") : '{"none":true}';
}

const textOf = (m) => (typeof m.content === "string" ? m.content : (m.content || []).map((p) => p.text || "").join("\n"));

function generalStep(messages) {
  const last = messages[messages.length - 1];
  // Attachments: report which files reached the model (markers in their text, image parts).
  const all = messages.map(textOf).join("\n");
  if (/<attachments>/.test(all) && last.role === "user" && !/"Tệp báo cáo"/.test(all)) {
    const marks = [...new Set(all.match(/MARK-[A-Z]+-\d+/g) || [])].sort();
    const images = messages.flatMap((m) => (Array.isArray(m.content) ? m.content.filter((p) => p.type === "image_url" && /^data:image\//.test(p.image_url?.url)) : [])).length;
    const names = [...all.matchAll(/<file name="([^"]+)"/g)].map((x) => x[1]);
    return { tool: { name: "finish", args: { summary: `Đã đọc ${names.length} file: ${names.join(", ")} | ${marks.join(" ")} | IMG=${images}` } } };
  }
  const page = messages.map((m) => (typeof m.content === "string" ? m.content : "")).join("\n");
  const ref = (re) => Number((re.exec(page) || [])[1]);
  // interactions: every kind of mouse / keyboard action, over three turns.
  if (/"Tệp báo cáo"/.test(page)) {
    const turn = messages.filter((m) => m.role === "tool").length;
    if (turn === 0)
      return {
        tool: {
          name: "act",
          args: {
            actions: [
              { do: "right_click", ref: ref(/\[(\d+)\] \w+ "Tệp báo cáo"/) },
              { do: "hover", ref: ref(/\[(\d+)\] \w+ "Menu tài khoản"/) },
              { do: "dblclick", ref: ref(/\[(\d+)\] \w+ "Nháy đúp để sửa"/) },
              { do: "click", ref: ref(/\[(\d+)\] button "Chỉ chuột thật"/) },
              { do: "click", ref: ref(/\[(\d+)\] \w+ "Dòng 1"/) },
              { do: "click", ref: ref(/\[(\d+)\] \w+ "Dòng 3"/), modifiers: ["ctrl"] },
              { do: "scroll", ref: ref(/\[(\d+)\] button "Nút cuối khung"/), direction: "down", amount: 300 },
              { do: "click", ref: ref(/\[(\d+)\] button "Nút cuối khung"/) },
              { do: "drag", ref: ref(/\[(\d+)\] \w+ "Thẻ công việc A"/), to_ref: ref(/\[(\d+)\] \w+ "Cột Xong"/) },
              { do: "drag", ref: ref(/\[(\d+)\] slider "Âm lượng"/), to_ref: ref(/\[(\d+)\] \w+ "Tối đa"/) },
              { do: "click", x: 580, y: 70 },
              { do: "upload", ref: ref(/\[(\d+)\] \w+ "Ảnh đại diện"/), files: ["anh-dai-dien"] },
              // CSS-only hover menu: last, so the real mouse is still over it on the next turn.
              { do: "hover", ref: ref(/\[(\d+)\] \w+ "Cài đặt"/) },
            ],
          },
        },
      };
    if (turn === 1)
      return {
        tool: {
          name: "act",
          args: {
            actions: [
              // The CSS menu closes when the mouse leaves it: its item first.
              { do: "click", ref: ref(/\[(\d+)\] button "Mục CSS"/) },
              { do: "click", ref: ref(/\[(\d+)\] button "Đổi tên"/) },
              { do: "click", ref: ref(/\[(\d+)\] button "Mục ẩn"/) },
              // "nothing changed … repeat it": the same click again goes through the real mouse.
              ...(/"Chỉ chuột thật"; nothing changed/.test(all) ? [{ do: "click", ref: ref(/\[(\d+)\] button "Chỉ chuột thật"/) }] : []),
              { do: "scroll", direction: "down" },
            ],
          },
        },
      };
    if (process.env.DEBUG_MOCK) console.error(messages.filter((m) => m.role === "tool").map(textOf).join("\n----\n"));
    return { tool: { name: "finish", args: { summary: "Đã làm xong các thao tác." } } };
  }
  // A paged quiz in Agent mode: the scope follows the request ("làm hết" → every page, else this page).
  if (/"Next page"|"Finish attempt/.test(page)) {
    const task = textOf(messages.find((m) => m.role === "user") || {});
    const tools = messages.filter((m) => m.role === "tool").length;
    const all = /làm hết|cả bài|whole/i.test(task);
    if (tools === 0) return { tool: { name: "answer_quiz", args: { instruction: "" } } };
    if (all && tools === 1) return { tool: { name: "act", args: { actions: [{ do: "click", ref: ref(/\[(\d+)\] button "Next page"/) }] } } };
    if (all && tools === 2) return { tool: { name: "answer_quiz", args: { instruction: "" } } };
    return { tool: { name: "finish", args: { summary: all ? "Đã làm hết 2 trang, chưa nộp." : "Đã làm trang này." } } };
  }
  // choose-plan: several plans fit → ask the user with options, then click the answer.
  if (/button "Gói Pro"/.test(page)) {
    if (last.role !== "tool") {
      return { tool: { name: "ask_user", args: { question: "Bạn muốn đăng ký gói nào?", options: ["Gói Basic", "Gói Pro", "Gói Team"] } } };
    }
    const answered = /The user answered: (.+?)\. Continue/.exec(last.content || "");
    if (answered) {
      const want = answered[1].toLowerCase();
      const plan = ["Basic", "Pro", "Team"].find((p) => want.includes(p.toLowerCase())) || "Basic";
      return { tool: { name: "act", args: { actions: [{ do: "click", ref: ref(new RegExp(`\\[(\\d+)\\] button "Gói ${plan}"`)) }] } } };
    }
    return { tool: { name: "finish", args: { summary: "Đã chọn gói." } } };
  }
  if (last.role === "tool") return { tool: { name: "finish", args: { summary: "Đã gửi form liên hệ." } } };
  const name = ref(/\[(\d+)\] textbox "Name"/);
  const email = ref(/\[(\d+)\] textbox "Email"/);
  const send = ref(/\[(\d+)\] button "Send message"/);
  return {
    tool: {
      name: "act",
      args: { actions: [{ do: "type", ref: name, text: "Nguyen Van A" }, { do: "type", ref: email, text: "a@example.com" }, { do: "click", ref: send }] },
    },
  };
}

export function startMockLLM(port = 5199) {
  const stats = { calls: 0 };
  const server = http.createServer((req, res) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Headers", "*");
    if (req.method === "OPTIONS") return res.end();
    // A server that refuses the key, for the settings test badges.
    if (req.url.includes("/denied/")) {
      res.writeHead(401, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ error: { message: "Invalid API key" } }));
    }
    if (req.url.endsWith("/models")) {
      res.setHeader("Content-Type", "application/json");
      return res.end(JSON.stringify({ data: [{ id: "mock-fast" }, { id: "mock-smart" }] }));
    }
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", async () => {
      stats.calls++;
      const j = JSON.parse(body || "{}");
      if (j.model === "mock-bad") {
        res.writeHead(400, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ error: { message: "quota exceeded for this model", code: 400 } }));
      }
      const sys = j.messages?.[0]?.content || "";
      if (process.env.DEBUG_MOCK) console.error("MOCK system:", String(sys).slice(0, 60));
      const user = j.messages?.filter((m) => m.role === "user").pop()?.content || "";
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      const send = (delta, finish = null) => res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
      await new Promise((r) => setTimeout(r, 40)); // simulated TTFT
      if (/You answer quiz/.test(sys)) {
        const text = answerQuiz(typeof user === "string" ? user : "");
        for (const line of text.split("\n")) send({ content: line + "\n" });
        send({}, "stop");
      } else if (/has brought the screen to the current question/.test(sys)) {
        const text = solveScreen(typeof user === "string" ? user : "");
        for (const line of text.split("\n")) send({ content: line + "\n" });
        send({}, "stop");
      } else {
        const step = generalStep(j.messages);
        send({ tool_calls: [{ index: 0, id: "call_" + stats.calls, type: "function", function: { name: step.tool.name, arguments: "" } }] });
        send({ tool_calls: [{ index: 0, function: { arguments: JSON.stringify(step.tool.args) } }] });
        send({}, "tool_calls");
      }
      res.write(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: Math.round(body.length / 4), completion_tokens: 50 } })}\n\n`);
      res.end("data: [DONE]\n\n");
    });
  });
  server.listen(port);
  return { stats, close: () => server.close() };
}
