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

function answerQuiz(user) {
  const out = [];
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
  return out.map((o) => JSON.stringify(o)).join("\n");
}

const textOf = (m) => (typeof m.content === "string" ? m.content : (m.content || []).map((p) => p.text || "").join("\n"));

function generalStep(messages) {
  const last = messages[messages.length - 1];
  // Attachments: report which files reached the model (markers in their text, image parts).
  const all = messages.map(textOf).join("\n");
  if (/<attachments>/.test(all) && last.role === "user") {
    const marks = [...new Set(all.match(/MARK-[A-Z]+-\d+/g) || [])].sort();
    const images = messages.flatMap((m) => (Array.isArray(m.content) ? m.content.filter((p) => p.type === "image_url" && /^data:image\//.test(p.image_url?.url)) : [])).length;
    const names = [...all.matchAll(/<file name="([^"]+)"/g)].map((x) => x[1]);
    return { tool: { name: "finish", args: { summary: `Đã đọc ${names.length} file: ${names.join(", ")} | ${marks.join(" ")} | IMG=${images}` } } };
  }
  const page = messages.map((m) => (typeof m.content === "string" ? m.content : "")).join("\n");
  const ref = (re) => Number((re.exec(page) || [])[1]);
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
      const user = j.messages?.filter((m) => m.role === "user").pop()?.content || "";
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      const send = (delta, finish = null) => res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
      await new Promise((r) => setTimeout(r, 40)); // simulated TTFT
      if (/You answer quiz/.test(sys)) {
        const text = answerQuiz(typeof user === "string" ? user : "");
        for (const line of text.split("\n")) send({ content: line + "\n" });
        send({}, "stop");
      } else if (/identify the quiz\/form structure/.test(sys)) {
        send({ content: '{"is_quiz": false, "questions": []}' });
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
