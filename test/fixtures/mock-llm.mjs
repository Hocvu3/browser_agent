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
const onlyTell = (user) => /User's note:[^\n]*(đừng điền|không điền|chỉ (cho|hiện|trả)|don'?t fill|only (tell|show))/i.test(user);
const explain = (user) => /User's note:[^\n]*(giải thích|explain)/i.test(user);

// Quiz: the screen comes as text with answer elements inline as [ref role "name"]. Pick the refs
// of the right answers, type a name into text fields, or say there is no question yet.
function solveScreen(user) {
  const out = onlyTell(user) ? [{ fill: false }] : [];
  const screen = (/<screen>([\s\S]*)<\/screen>/.exec(user) || [, user])[1];
  const lines = screen.split("\n");
  for (const [re, want] of CORRECT) {
    // Like a reader: a question's answers are what follows it, up to the next question.
    const at = lines.findIndex((l) => re.test(l));
    if (at < 0) continue;
    let end = at + 1;
    while (end < lines.length && !CORRECT.some(([q]) => q.test(lines[end]))) end++;
    const block = lines.slice(at + 1, end);
    const inline = lines[at].replace(re, ""); // elements on the question's own line
    // "b. Hà Nội" and "B Hà Nội" count as "Hà Nội" (a lone "C" stays "C").
    const refs = [...(inline + "\n" + block.join("\n")).matchAll(/\[(\d+) [\w-]+ "([^"]*)"/g)]
      .filter((m) => want.includes(m[2].trim().replace(/^[a-z](?:[.)]\s*|\s+)(?=\S)/i, "")))
      .map((m) => Number(m[1]));
    if (refs.length) out.push({ pick: refs });
  }
  for (const m of screen.matchAll(/\[(\d+) textbox "([^"]*)"/g)) out.push({ ref: Number(m[1]), t: "Nguyen Van A" });
  if (explain(user)) out.push({ say: "Giải thích: Hà Nội là thủ đô, 2 + 3 = 5." });
  return out.some((o) => o.pick || o.ref) ? out.map((o) => JSON.stringify(o)).join("\n") : '{"none":true}';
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
              { do: "triple_click", ref: ref(/\[(\d+)\] \w+ "Đoạn văn ba lần nhấp/) },
              { do: "middle_click", ref: ref(/\[(\d+)\] \w+ "Bấm chuột giữa"/) },
              { do: "middle_click", ref: ref(/\[(\d+)\] link "Mở trong tab nền"/) },
              { do: "zoom", ref: ref(/\[(\d+)\] \w+ "Bản đồ thu phóng"/), direction: "in", amount: 2 },
              // Onto a spot of the picture: the pad sits at a fixed place (520, 140), its target box bottom-right.
              { do: "drag", ref: ref(/\[(\d+)\] \w+ "Ghim vị trí"/), to_x: 650, to_y: 215 },
              { do: "upload", ref: ref(/\[(\d+)\] button "Chọn tệp CV"/), files: ["anh-dai-dien"] },
              { do: "upload", ref: ref(/\[(\d+)\] \w+ "Thả tệp vào đây"/), files: ["anh-dai-dien"] },
              // A real click opens the system's file dialog: caught, the file goes into its input.
              { do: "upload", ref: ref(/\[(\d+)\] button "Tải ảnh bìa"/), files: ["anh-dai-dien"] },
              { do: "click", ref: ref(/\[(\d+)\] button "Hiện thông báo"/) },
              // A confirm answered by default (Cancel), one answered OK as asked.
              { do: "click", ref: ref(/\[(\d+)\] button "Đổi chủ đề"/) },
              { do: "dialog", accept: true },
              { do: "click", ref: ref(/\[(\d+)\] button "Bỏ qua hướng dẫn"/) },
              { do: "dialog", accept: true, text: "Nhóm A" },
              { do: "click", ref: ref(/\[(\d+)\] button "Đặt tên nhóm"/) },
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
    // The page's dialogs reached the agent as page events, answered as asked.
    const sawDialogs = /page alert dialog "Đã lưu" → answered OK/.test(all) && /page confirm dialog "Đổi chủ đề thật không\?" → answered Cancel/.test(all) && /page confirm dialog "Bỏ qua hướng dẫn\?" → answered OK/.test(all) && /page prompt dialog "Tên nhóm\?" → answered OK "Nhóm A"/.test(all);
    return { tool: { name: "finish", args: { summary: `Đã làm xong các thao tác.${sawDialogs ? " SAW-DIALOGS" : ""}` } } };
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
  // Started on a browser page: open the site the task names, then fill the form there.
  const tools = messages.filter((m) => m.role === "tool").length;
  if (/browser page \(new tab/.test(page) && tools === 0) {
    const url = /https?:\/\/\S+/.exec(textOf(messages.find((m) => m.role === "user") || {}))?.[0];
    return { tool: { name: "act", args: { actions: [{ do: "navigate", url }] } } };
  }
  if (last.role === "tool" && !(tools === 1 && /navigate: ok/.test(textOf(last)))) return { tool: { name: "finish", args: { summary: "Đã gửi form liên hệ." } } };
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
    // The panel opens the connection ahead of a request (LLMGateway.warm): not a model call.
    if (req.method === "HEAD") return res.end();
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
      if (/question\(s\) on the user's screen/.test(sys)) {
        const text = solveScreen(typeof user === "string" ? user : "");
        if (process.env.DEBUG_MOCK) console.error("MOCK quiz user:\n" + user + "\nMOCK quiz answer:\n" + text);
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
