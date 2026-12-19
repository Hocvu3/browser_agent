# Tài liệu phát triển

## Kiến trúc

```
src/
  entrypoints/
    background.ts        Service worker (mỏng): mở side panel khi bấm icon
    content.ts           Content script (mọi frame): xử lý RPC từ panel, chạy ở tốc độ DOM
    sidepanel/, options/ UI Preact
  core/
    llm/                 Gateway (Facade), adapters (Adapter), presets, registry (Factory),
                         middleware (Chain/Decorator: metrics → retry → timeout), stream parsers
    perception/          dom.ts (duyệt DOM xuyên shadow root, ref ổn định, accessible name),
                         snapshot.ts, events.ts (Observer), overlay.ts,
                         screen.ts (màn hình cho Quiz: chữ theo thứ tự đọc, phần tử đáp án nằm ngay trong câu),
                         controls.ts (nhãn nút điều hướng / nút trợ giúp: không bao giờ là đáp án)
    action/              dom-driver.ts / cdp-driver.ts (Strategy), executor.ts (Command)
    agent/               orchestrator.ts (IntentRouter), tab-bridge.ts (Mediator đa frame),
                         observe.ts (serialize/diff), prompts.ts, context.ts,
                         skills/general.ts, skills/formquiz/ (State machine)
    memory/profiles.ts   Repository cho SiteProfile (site cần CDP, số lần thành công)
    safety/intent.ts     Đọc câu của user: nộp / thanh toán / xoá / gửi → làm, không làm, hay hỏi
    safety/policy.ts     Phát hiện injection, trường bí mật
  shared/                types, messages (typed RPC), settings, util, i18n (tr(vi, en): mọi chữ hiện cho người dùng viết cả hai thứ tiếng), attachments (file đính kèm → khối <file> + ảnh cho model)
  ui/                    App, Chat, SettingsView, ProfilesView, attach.ts (đọc file đính kèm: ảnh thu nhỏ, PDF qua pdf.js, docx/xlsx/pptx qua fflate)
```

### Luồng một task

```
Chat → AgentOrchestrator.run(text, mode, tabId)
   ├─ mode "agent": GeneralAgentSkill
   │    snapshot → [model đang chọn: tools act/read_text/find/open_tab/answer_quiz/ask_user/finish]
   │    tool chạy ngay khi JSON stream xong → executor → settle → diff → lượt gọi kế tiếp
   └─ mode "quiz" (mỗi lần bấm "Giải câu này") và tool answer_quiz: FormQuizSkill
        đọc màn hình (screen.ts, không gọi LLM): chữ theo thứ tự đọc, phần tử đáp án ngay trong câu
          dạng [ref role "tên"]; nút Next / Check / trợ giúp và link chỉ hiện «chữ», không có ref
        ├─ quá MAX_SLOTS = 5 chỗ trả lời → báo user dùng chế độ Agent (không gọi LLM)
        └─ 1 lượt gọi (SCREEN_SYSTEM, NDJSON: {"pick":[…]} bấm theo thứ tự / {"pairs":[[a,b]]} ghép cặp / {"drag":[[a,b]]} kéo thả / {"ref":r,"t":"…"} gõ / {"none":true}
             hoặc {"do":[…]} chuỗi bước tự do (click, gõ, chọn, kéo, phím trên phần tử, rê, cuộn, click_at trên screenshot))
             → làm ngay khi từng dòng stream về → verify (CDP nếu cần)
             dòng có "then":"look" → làm xong, đọc lại màn hình, gọi model tiếp (tối đa MAX_LOOKS = 2 lượt thêm)
             màn hình có ảnh / canvas → gửi kèm screenshot (model từ chối ảnh → gửi lại không ảnh, nhớ model đó)
             nhật ký quiz (quiz-log.ts, theo chat, theo domain): mỗi màn hình đã giải ≤ 600 ký tự + đáp án,
               gửi trước màn hình hiện tại, chỉ nối thêm (cache được), quá 10 thì cắt một lần còn 6
             none → chờ quizRetryMs rồi đọc lại, tối đa QUIZ_TRIES = 3 lần; chỉ hỏi lại model khi màn hình đã đổi
        Không bao giờ bấm Next / Check / Submit / Enter, link hay nút trợ giúp: người dùng tự chuyển câu.
        Ghi chú của user nằm trong cùng lượt gọi: model trả {"fill":false} ở dòng đầu nếu user chỉ
        muốn xem đáp án (không điền), và {"say":"…"} nếu user muốn được giải thích.
```

Side panel nói chuyện **trực tiếp** với content script của từng frame (`chrome.tabs.sendMessage` với `frameId`). Service worker không nằm trên đường đi nóng. `TabBridge` đánh số ref toàn cục cho phần tử ở mọi frame.

### Định dạng trang gửi cho model

```
URL: https://…  Title: …
# Heading
· đoạn text
[12] radio "Hà Nội" (✓)
[13] textbox "Email" ="a@b.com" ph="you@example.com"
[14] button "Tiếp theo"
--- frame 5: https://h5p.example/… ---
[40] radio "Mars"
```

Diff sau mỗi hành động: `+ [41] dialog …`, `~ [12] radio "Hà Nội" (✓)`, `- [14] button …`, kèm `Events: appeared alert: "Đã lưu"`.

## Mở rộng

### Thêm provider OpenAI-compatible

Thêm một entry vào `PRESETS` trong `src/core/llm/presets.ts`: base URL, model gợi ý, quirks (`jsonMode`, `streamUsage`, `reasoning`, `maxTokensField`…). Không cần viết class mới.

### Thêm protocol mới (ví dụ Gemini native)

1. Viết `class GeminiAdapter implements ProviderAdapter` trong `src/core/llm/adapters/`. Nó chuyển `ChatRequest` sang format riêng và stream ra `ChatEvent`.
2. Thêm `"gemini"` vào `ProtocolKind` và đăng ký trong `registry.ts`.

### Thêm middleware

`(next: Call) => Call`. Đăng ký trong constructor của `LLMGateway` (`compose(base, metrics, retry, timeout, …)`).

### Quiz đọc sai một kiểu trang

Quiz chỉ có một đường: model đọc màn hình (`src/core/perception/screen.ts`) và chọn ref. Nếu một kiểu trang đọc sai (thiếu chữ, đáp án không có ref, nút không phải đáp án lại có ref), sửa ở `screen.ts` / `controls.ts`, thêm một ca vào `test/unit/screen.test.ts`, và một fixture HTML vào `test/fixtures/sites/` kèm một case trong `test/e2e/run.mjs`.

### Thêm skill

Implement `Skill` (`run(ctx, instruction)`), rồi định tuyến trong `AgentOrchestrator.route()`. Nếu muốn agent tổng quát gọi được skill đó, thêm một tool cho nó trong `general.ts`.

## Test

| Lớp | Lệnh | Nội dung |
|---|---|---|
| Unit | `npm test` | Parser stream (JSON từng phần, `<think>`), adapter OpenAI/Anthropic (fetch giả), fallback của gateway, serialize/diff, màn hình Quiz (screen.ts) trên happy-dom |
| E2E | `npm run build && npm run test:e2e` | Playwright nạp extension thật, chạy panel trên 7 fixture với mock LLM |
| Eval | `LLM=9router ROUTER_KEY=… npm run test:e2e` | Như E2E nhưng dùng model thật. Đo điểm, thời gian, số lượt gọi, TTFT |
| Tất cả | `npm run test:all` | compile, unit, build, e2e |

**Fixture** (`npm run fixtures` → http://localhost:5173):

| Fixture | Mô phỏng | Điểm cần kiểm tra |
|---|---|---|
| `forms-aria` | Google Forms | ARIA radio/checkbox, tất cả câu trên 1 trang, nút Gửi là div |
| `native-paged` | Moodle | Radio native, Next page, modal "Submit all and finish" |
| `one-per-page` | Typeform | Tự chuyển câu, phím chữ cái trong nhãn, nút OK cho câu text |
| `live-paced` | Kahoot/Quizizz live | Từng câu, giữa các câu có màn chờ + bảng xếp hạng dài (`?wait=ms`), màn chờ chủ phòng trước câu đầu (`?lobby=ms`) |
| `tiles-timer` | Kahoot | Ô màu, đồng hồ chạy liên tục (DOM không bao giờ yên), màn feedback xen giữa |
| `check-continue` | Quizlet/Duolingo | Check → Continue, **chỉ nhận click thật** (kiểm tra fallback CDP) |
| `iframe-shadow` | H5P trong LMS | Iframe khác origin, shadow DOM |
| `odd-layout` | Bố cục lạ | Model tìm và chọn đáp án trên màn hình, không bấm "Tiếp tục" |
| `hello` | Form liên hệ | Agent tổng quát: gom lô type + type + click |
| `interactions` | Thao tác chuột / phím | Chuột phải, hover (JS và CSS `:hover`), nháy đúp, Ctrl+click, cuộn trong khung, kéo thả HTML5 và thanh trượt pointer, click toạ độ trên canvas, upload file đính kèm, nút chỉ nhận click thật (bấm lại → CDP) |

E2E quiz đóng vai người dùng: mỗi case có `flow` (bấm Giải, bấm Next / Check / Continue của site, chờ…), rồi chấm điểm bằng `score()` của site và đếm số lượt gọi model.

Mock LLM (`test/fixtures/mock-llm.mjs`) trả lời quiz theo ngân hàng câu hỏi và chạy kịch bản cố định cho agent tổng quát. Nhờ vậy e2e cho kết quả xác định và chạy được trong CI.

## Debug

- Side panel: chuột phải vào panel → Inspect. Console của panel chứa log của agent.
- Content script: DevTools của trang → Console → chọn context "FastAgent".
- Xem màn hình mà Quiz gửi cho model: trong console của panel, chạy
  `chrome.tabs.sendMessage(TAB_ID, { __fa: true, method: "screen", req: {}, frameId: 0 }, { frameId: 0 })`.
- Xoá site đã ghi nhớ (site cần CDP): **Cài đặt → Site đã ghi nhớ**.
- Số liệu mỗi task (lượt gọi LLM, thời gian, TTFT, tokens) không hiện trong chat; panel ghi vào `document.documentElement.dataset.metrics` (e2e đọc từ đây). Xem bằng DevTools của side panel.
- Chụp toàn bộ màn hình UI (chat, lịch sử, cài đặt; dark và light) để review: `npm run build && npm run shots` → `test-results-ui/`.
