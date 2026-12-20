# FastAgent: kế hoạch chi tiết

Browser agent tốc độ cao cho Chrome (MV3). Người dùng mang key của mình (BYOK), mặc định cắm vào 9router.
Mục tiêu chính: **càng ít lượt gọi LLM càng tốt**, nhưng vẫn đọc và thấy đủ những gì đang diễn ra trên trang.
Use case trọng tâm: tự đọc trang, hiểu các câu hỏi của form/quiz, rồi tự chọn hoặc điền đáp án trên nhiều layout khác nhau.
Có site tự chuyển câu, có site phải bấm Next/Check; agent phải xử lý được cả hai.

## 0. Các quyết định đã chốt

| Việc | Chọn | Lý do |
|---|---|---|
| Nền tảng | Chrome MV3, TypeScript, framework **WXT** | Lo sẵn build, HMR, zip, publish; hỗ trợ Chrome và Firefox |
| UI | **Preact** | Nhẹ |
| Agent loop chạy ở đâu | **Side panel** (không đặt ở service worker) | Service worker MV3 có thể bị Chrome tắt khi rảnh |
| Đọc trang | Gửi sẵn snapshot và diff kèm mỗi lượt gọi, không có tool `read_page` | Bớt khoảng một nửa số lượt gọi |
| Hiểu form/quiz | Heuristic chạy local trước, LLM chỉ khi không chắc, rồi **cache cấu trúc theo site** | Từ lần thứ 2 trên cùng site, hiểu layout tốn 0 lượt gọi |
| Trả lời | Gom mọi câu đang hiển thị vào 1 lượt gọi, output JSON theo schema, vừa nhận stream vừa điền | 1 lượt gọi mỗi trang |
| Provider | `LLMGateway` (Facade), chuỗi middleware, Adapter cho từng provider | Thêm provider mới chỉ cần viết thêm adapter |
| Model qua 9router | Danh sách model do user tự chọn ở ô dưới khung chat (mặc định `9Router_Turbo`, `9Router_Normal`) | Không tự động chuyển model (quyết định 2026-12-18): user chọn thủ công, như chọn Opus hay Sonnet |
| CdpDriver | **Bật** (quyền `debugger`) | Sự kiện thật (`isTrusted=true`) khi site bỏ qua sự kiện giả lập |
| Watch-rule | DSL dạng JSON (v2) | Chrome Web Store cấm chạy code từ xa |

## 1. Phạm vi

**v1:**
- Chat ở side panel; agent tổng quát làm được: click, gõ, chọn, cuộn, chuyển tab.
- **Skill Form/Quiz:**
  - Nhận diện câu hỏi trên mọi layout.
  - Tự chọn hoặc điền đáp án.
  - Tự nhận biết trang đã tự chuyển câu hay phải bấm Next/Check.
  - Hỏi người dùng trước khi Submit cuối.
- Provider:
  - Mọi endpoint OpenAI-compatible (9router, OpenAI, OpenRouter, Groq, DeepSeek, Gemini qua endpoint OpenAI, Ollama, LM Studio).
  - Anthropic native.
- Cache theo site, đo hiệu năng, tầng an toàn tối thiểu.

**v2:** watch-rule DSL, kéo-thả và matching, ghi rồi phát lại workflow, MCP, Firefox.

## 2. Site mục tiêu (danh sách site quiz/form hay gặp)

| Site | Layout | Kiểu chuyển câu | Đặc điểm kỹ thuật | Fixture mô phỏng |
|---|---|---|---|---|
| Google Forms | Tất cả câu trên 1 trang, hoặc chia section | Bấm "Tiếp" giữa các section, "Gửi" ở cuối | Radio/checkbox là `div[role=radio/checkbox]` có `aria-checked`; dropdown `role=listbox` | `forms-aria` |
| Microsoft Forms | 1 trang hoặc từng câu một | Bấm Next / Submit | Input native ẩn bên dưới, label tuỳ biến | `forms-aria` |
| Typeform, Tally | Từng câu một, toàn màn hình | **Tự chuyển** sau khi chọn; câu text thì nhấn Enter/OK | Lựa chọn là div có phím tắt A/B/C | `one-per-page` |
| Moodle quiz | Nhiều câu mỗi trang, có phân trang | Bấm "Next page", cuối cùng "Finish attempt" rồi xác nhận | `input[type=radio]` native trong `.que` với `.qtext`, `.answer` | `native-paged` |
| Canvas quiz, Blackboard | Tất cả câu hoặc từng câu | Next / Submit | Radio native, label phức tạp | `native-paged` |
| Kahoot (kahoot.it), Quizizz/Wayground, Blooket | Từng câu, ô màu lớn, **có đồng hồ** | **Tự chuyển** khi chọn xong hoặc hết giờ | Lựa chọn là button/div, không có role radio | `tiles-timer` |
| Quizlet (Learn/Test), Duolingo-like | Từng câu | Chọn rồi bấm **Check**, sau đó bấm Continue | Thêm một bước kiểm tra trước khi sang câu | `check-continue` |
| Azota, OLM, VioEdu, Hoc247 (VN) | Danh sách câu, nút chọn A/B/C/D | Cuộn trong một trang, hoặc bấm số câu | Div tuỳ biến, có bảng số câu | `tiles-timer`, `forms-aria` |
| H5P, SCORM (nhúng trong LMS) | Nằm trong **iframe** | Check / Next bên trong iframe | Cross-origin iframe, cần `all_frames` | `iframe-shadow` |
| Jotform, SurveyMonkey, Formstack | Chia trang, có cả các câu dạng grid/scale | Next / Submit | Native với CSS tuỳ biến | `native-paged` |
| Quiz làm bằng web components | Bất kỳ | Bất kỳ | **Shadow DOM** | `iframe-shadow` |

Fixture là bản mô phỏng layout, không sao chép branding. Chúng nằm trong `test/fixtures/sites/` và dùng cho e2e, eval.

## 3. Kiến trúc

```
┌──────────────── Side Panel (orchestrator) ───────────────────────────────┐
│  UI Preact (chat, tiến độ, xác nhận)                                     │
│  AgentOrchestrator ── IntentRouter ──┬─ GeneralAgentSkill                │
│        │                             └─ FormQuizSkill (state machine)    │
│        ├─ LLMGateway ─ middlewares ─ ProviderAdapter(s) ──► 9router/...  │
│        ├─ Memory (IndexedDB: site profiles, action cache)                │
│        └─ SafetyPolicy                                                   │
└──────────────┬───────────────────────────────────────────────────────────┘
               │ typed RPC
┌──────────────▼──────── Service Worker (mỏng) ────────────────────────────┐
│  Router tin nhắn, quản lý tab và frame, CDP bridge (chrome.debugger)     │
└──────────────┬───────────────────────────────────────────────────────────┘
┌──────────────▼──────── Content Script (mỗi frame) ───────────────────────┐
│  Perception: Snapshotter, refs, Diff, PageModelExtractor, EventBuffer    │
│  Action: DomDriver, Waiters (DOM settle), Verifier                       │
└──────────────────────────────────────────────────────────────────────────┘
```

## 4. Module và design pattern

| Module | Pattern | Vai trò |
|---|---|---|
| `core/llm/adapters/*` | **Adapter** | Chuyển request chuẩn nội bộ sang format từng provider và ngược lại |
| `core/llm/gateway` | **Facade** | `gateway.complete(req)`: dùng model đang chọn |
| `core/llm/middleware/*` | **Chain of Responsibility / Decorator** | Timeout, retry, fallback, metrics |
| `core/llm/registry` | **Factory + Registry** | Tạo adapter từ cấu hình |
| `shared/settings` | **Registry** | Danh sách `models` + `activeModelId` → provider và model |
| `core/perception/extractors/*` | **Strategy + Chain** | Profile, native, ARIA, structural, LLM. Extractor nào chắc chắn nhất thì thắng |
| `core/action/commands` | **Command** | Hành động là object serialize được: gom lô, log, cache |
| `core/action/drivers/*` | **Strategy** | DomDriver (nhanh), CdpDriver (sự kiện thật) |
| `core/agent/skills/*` | **Strategy + Template Method** | Khung chung: observe, decide, act, verify |
| `core/agent/formquiz/states` | **State** | Mỗi trạng thái của quiz là một class |
| `core/perception/events` | **Observer** | MutationObserver đẩy sự kiện vào EventBuffer |
| `core/memory/*` | **Repository** | Site profile, action cache, settings |
| `shared/messaging` | **Mediator / typed RPC** | Liên lạc giữa panel, service worker và content script |

## 5. LLM Gateway

- Contract nội bộ: `ChatRequest` (messages, tools, responseSchema, maxTokens, temperature, reasoning, signal).
- Stream chuẩn hoá thành các event: `text`, `tool_call_done`, `usage`, `done`.
- **Adapter:**
  - `OpenAICompatibleAdapter`: một adapter cho mọi provider kiểu OpenAI. Khác biệt nhỏ giữa các provider đặt trong preset.
  - `AnthropicAdapter`: API Messages, có `cache_control`, header gọi trực tiếp từ trình duyệt.
- **Middleware:** `Metrics → Timeout → Retry → Fallback → Adapter`.
- **Tăng tốc:**
  - Parser JSON từng phần: câu nào có đáp án là điền ngay.
  - Prefix (system + tools) giữ cố định để provider cache được.
  - Benchmark TTFT cho từng model.

## 6. Perception

- **Snapshot:**
  - Duyệt DOM, xuyên shadow root; content script chạy ở mọi frame.
  - Ref ổn định qua các lần đọc (WeakMap).
  - Text gọn dạng `[12]button "Tiếp"`.
- **Diff:** chỉ gửi những gì thêm, bớt hoặc đổi. Đổi URL, dialog, toast được đưa lên đầu.
- **EventBuffer:** MutationObserver ghi liên tục, LLM chỉ nhận bản tóm tắt khi cần.

## 7. Hành động

- **Command:** `click`, `type`, `select`, `check`, `press`, `scroll`, `navigate`, `wait`. Chạy theo lô (`Batch`).
- **DomDriver:**
  - Bắn chuỗi sự kiện pointer → mouse → click.
  - Gõ qua native value setter để React nhận giá trị.
- **CdpDriver:** `Input.dispatchMouseEvent` và `Input.insertText`, dùng khi DomDriver đã chạy nhưng Verifier báo trạng thái không đổi.
- **Waiter "settled":** DOM im trong khoảng 200ms, có timeout tối đa.
- **Verifier:** kiểm tra lại `checked`, `aria-checked`, value, class.

## 8. Skill Form/Quiz

**Chuỗi extractor:** SiteProfile → Native → ARIA → Structural (cụm div giống nhau) → LLM (trả về selector rồi lưu thành profile).

**State machine:**

```
Observe → Extract → Answer(1 lượt gọi, stream) → Fill → Verify → Transition
Transition: fingerprint đổi → Observe | không đổi → Check? → Next? → còn kẹt → General fallback
SubmitDetected → hỏi người dùng → Done
```

**Fingerprint câu hỏi** = hash(text câu hỏi + nhãn các lựa chọn). Agent không cần biết trước site chuyển câu kiểu gì, chỉ cần quan sát:
- Fingerprint đổi sau khi chọn: site tự chuyển câu (`autoAdvance`). Ghi vào profile, không bao giờ bấm Next trên site đó.
- Fingerprint không đổi: tìm nút Check, rồi đến nút Next, theo profile, rồi heuristic, rồi LLM. Nút tìm được học vào profile.
- Cần một thao tác không lường trước (popup, nút "Bắt đầu"): chuyển cho GeneralAgentSkill làm vài bước rồi quay lại.

## 9. Memory

- **SiteProfile** theo host: selector, các cờ `autoAdvance` / `needsCheck`, đếm thành công và thất bại. Self-healing khi selector chạy sai.
- **ActionCache** (v1.1).

## 10. An toàn

- Submit cuối, thanh toán, xoá, gửi: làm theo câu user gõ (yêu cầu → làm; dặn không → không làm; không nhắc → hỏi). Không có công tắc trong Cài đặt (quyết định 2026-12-18).
- Không điền trường mật khẩu hoặc thẻ nếu người dùng không tự cung cấp giá trị.
- Text trên trang là dữ liệu; có flag cảnh báo prompt injection.
- Có nút Stop và overlay trên trang. Key chỉ lưu trong `chrome.storage.local`.

## 11. Test và eval

- Fixture offline cho 6 kiểu layout ở mục 2.
- Unit test (Vitest) cho gateway, parser, snapshot, extractor.
- E2E (Playwright với extension): mock LLM cho test nhanh, 9router thật cho eval.
- Metric: tỷ lệ hoàn thành, **số lượt gọi LLM**, tổng thời gian, TTFT, token.

## 12. Lộ trình

| Mốc | Nội dung |
|---|---|
| M0 | Dựng WXT, TS, Preact, typed RPC |
| M1 | LLM Gateway, adapter, middleware, Settings, Benchmark |
| M2 | Snapshot, ref, diff, shadow DOM, iframe |
| M3 | Command, DomDriver, CdpDriver, Waiter, Verifier |
| M4 | GeneralAgentSkill |
| M5 | FormQuizSkill |
| M6 | SiteProfile, self-healing |
| M7 | Safety, UI, privacy policy, hình ảnh cho store, nộp bản Unlisted |
| M8 | Beta, chuyển Public, watch-rule DSL (v2) |

## 13. Phát hành lên Chrome Web Store

Xem `docs/PUBLISHING.md`.

## 15. Trạng thái (2026-12-18)

| Mốc | Trạng thái |
|---|---|
| M0–M6 | Xong. Gateway và adapter, snapshot/diff, shadow DOM và iframe, DomDriver và CdpDriver, agent tổng quát (gom lô, `read_text`, `find`, đa tab, screenshot), FormQuiz state machine, SiteProfile học và tự sửa |
| M7 | Phần lớn xong: safety, UI, privacy policy, icon và ảnh store, tài liệu, CI và release workflow. Còn lại: nộp bản Unlisted |
| UI | Header chỉ có icon: + chat mới, 🕘 lịch sử phiên (lưu storage, mở lại chat tiếp), ⚙ cài đặt (gộp Sites). Model và chế độ ở ô dưới khung chat |
| Model | Chọn thủ công; bỏ cả 5 cơ chế tự chuyển (Learn bằng smart, hỏi lại câu chưa chắc, trả lời bằng smart, leo thang khi thất bại, fallback khi lỗi). Theme Auto/Dark/Light, Auto theo site |
| Test | Unit 17/17. E2E 8/8 trên fixture (mock LLM). Eval với 9router thật cần `ROUTER_KEY` |
| Còn lại | ActionCache (phát lại chuỗi hành động), watch-rule DSL, kéo-thả và matching, Firefox |

## 14. Tham khảo từ OpenSidekick (MIT)

Chỉ lấy ý tưởng rồi viết lại:
- `accessibleName`, native value setter, chuỗi sự kiện click.
- Regex phát hiện trường mật khẩu và thẻ.
- Các khác biệt nhỏ giữa provider (field reasoning, header Anthropic).
- Ý tưởng compaction context và eval offline.

Không lấy vòng lặp agent.

## 16. Backlog (đề xuất, chưa chốt; ghi 2026-12-20)

### 16.1 Ghi lại và chạy lại thao tác (ActionCache) — 0 request khi lặp lại

Mục tiêu: việc lặp lại giống nhau (form báo cáo ngày, chấm công, đăng bài theo mẫu) chỉ tốn model ở lần đầu.

- **Ghi:** sau một lượt Agent thành công, lưu các lệnh `act` đã chạy thành một kịch bản có tên (vd. "Báo cáo ngày"): URL bắt đầu, rồi từng bước (gõ / chọn / tick / bấm…).
- **Selector bền, không lưu ref:** mỗi phần tử lưu nhiều cách tìm lại, theo thứ tự ưu tiên: `id`, `name`, chữ trên nhãn, role + accessible name ("nút Gửi"), đường dẫn CSS (`selectorOf` đã có) làm dự phòng.
- **Tham số:** giá trị đổi theo lần (ngày, số giờ…) thành tham số; khi chạy lại hỏi nhanh hoặc lấy theo quy tắc (`{hôm nay}`).
- **Chạy lại:** content script tìm phần tử theo selector và làm từng bước, kiểm tra sau mỗi bước (`verify`): 0 request, 1–2 giây.
- **Tự sửa:** bước nào không tìm thấy phần tử → 1 lượt gọi model cho riêng bước đó (mô tả bước + trạng thái trang) → làm tiếp và cập nhật selector trong kịch bản. Trang đổi luồng hẳn → chạy agent bình thường rồi ghi đè kịch bản.
- **An toàn:** bước gửi / nộp / thanh toán vẫn theo `consentFor`; lần chạy lại đầu tiên của kịch bản có bước gửi thì hỏi xác nhận.
- **UI:** danh sách kịch bản (chạy ▶, sửa tên / tham số, xoá), gọi bằng `/tên` trong ô chat.
- Khác OpenSidekick: họ ghi thao tác tay rồi khi phát lại thì gửi các bước dạng chữ cho LLM làm lại (mỗi lần phát lại tốn request như làm mới); ở đây phát lại theo selector, chỉ bước hỏng mới gọi model.

### 16.2 Các đề xuất khác

- Hiện chi phí mỗi task trên UI (số lượt gọi, token, ước tính $, thời gian; số liệu đã có ở `metrics`) + giới hạn request/phút tuỳ chỉnh: chạm ngưỡng thì xếp hàng thay vì ăn 429.
- Bộ nhớ đáp án Quiz: câu giống hệt câu đã giải (cùng site, cùng nội dung) điền ngay từ bộ nhớ, 0 request.
- Quiz thành công cụ học: lưu đáp án + giải thích, xuất flashcard (Anki / CSV) hoặc PDF ôn tập.
- Tối ưu cho nền tảng học / thi ở Việt Nam (Azota, OLM, VioEdu, K12Online, Google Forms tiếng Việt).

### 16.3 FastAgent làm MCP server (Hướng A — ưu tiên)

Cho agent khác (Claude Code khi đăng nhập bằng API key / Bedrock, Cursor, Codex, Windsurf, Gemini CLI…) dùng Chrome thật của người dùng qua FastAgent.

**Đã có ai làm (nghiên cứu 2026-12-20):** rất nhiều bridge kiểu "MCP server + extension", gần như tất cả chỉ đưa **tool thao tác** cho agent ngoài tự lái:
- BrowserMCP (extension đóng nguồn), hangwin/mcp-chrome (native messaging + Streamable HTTP cổng 12306), Real Browser MCP, Browser Controller, chrome-control-mcp, chrome-browser-mcp, OpenSidekick bridge (native messaging, ghép đôi bằng HMAC, thẻ xác nhận theo site / hành động).
- Chrome DevTools MCP (auto-connect qua chrome://inspect), Playwright MCP: đi bằng CDP; Chrome 136+ chặn remote debugging trên profile mặc định.
- mcp-browser-use (browser-use): có tool **giao cả task** cho LLM riêng, nhưng qua CDP / trình duyệt riêng.
- Claude Code có Claude in Chrome (`--chrome`), nhưng chỉ khi đăng nhập claude.ai: tắt với API key, `setup-token`, Bedrock / Vertex / Foundry, WSL.

**Chỗ đứng của FastAgent:** extension trong profile thật (có sẵn đăng nhập) + **tầng giao việc cho model BYOK rẻ** (`fastagent_run`, `fastagent_quiz`): agent ngoài (model đắt) gần như không tốn token đọc trang; + tầng tool trực tiếp tiết kiệm token (state gọn, diff, gom lô `act`).

**Kiến trúc:** native messaging (như OpenSidekick / mcp-chrome): Chrome khởi động host `fastagent-bridge`; agent chạy `fastagent-bridge --mcp` (stdio). Pipe cục bộ + token trong thư mục riêng của user, xác thực HMAC. Lưu ý: mỗi tên host một bản đăng ký (đặt tên riêng `com.fastagent.bridge`).

**Tool:**
- Giao việc: `fastagent_run(task)` → chạy GeneralAgentSkill bằng model đang chọn, trả tóm tắt + số lượt gọi / token; `fastagent_quiz(note)`.
- Trực tiếp: `page_state` (snapshot / diff), `act` (lô thao tác), `read_text`, `find`, `screenshot`, `tabs` (list / open / switch).

**An toàn:** tắt mặc định (Cài đặt + quyền `nativeMessaging`); thẻ ghép đôi mỗi kết nối; khung viền ghi rõ ai đang điều khiển + nút Dừng; agent ngoài làm trong tab / cửa sổ riêng; gửi / nộp / thanh toán luôn hỏi; log mọi lệnh trong panel; quét injection. Bản đầu: cần panel đang mở (vòng lặp chạy trong panel); sau: offscreen document.

**Lộ trình:** (1) bridge + `fastagent_run` + `page_state` / `act`, ghép đôi, công tắc; (2) đủ tool, tab riêng, thẻ xác nhận, log; (3) plugin Claude Code (cấu hình MCP + skill), Claude Desktop extension, gói npm `fastagent-mcp`.

**v2 — chắc chắn và an toàn hơn:**
- Agent ngoài làm trong **tab / nhóm tab riêng** ("FastAgent · claude-code"), không đụng tab của người dùng.
- Thêm tool: `read_text`, `find`, `screenshot` (trả ảnh cho agent có vision), `tabs` (list / open / switch / close), `navigate`.
- **Chạy khi panel đóng:** chuyển vòng lặp sang offscreen document (khung viền + con trỏ vẫn hiện trên trang).
- **"Luôn cho phép agent này"** (danh sách tin cậy theo tên client, thu hồi được trong Cài đặt) để không hỏi lại mỗi lần agent khởi động; quyền theo site cho agent ngoài.
- `fastagent_run` trả về có cấu trúc (kết quả + các bước + chi phí) và chế độ `dry_run` (chỉ nói sẽ làm gì).

*Đã làm (2026-12-20):* cửa sổ riêng cho mỗi agent ngoài, `read_text`, "Luôn cho phép" (danh sách tin cậy, bỏ được), danh sách tool lấy từ extension (bridge 0.2, protocol 2). Còn: `screenshot`, `tabs`, chạy khi panel đóng, quyền theo site, kết quả có cấu trúc / dry_run.

**v3 — phân phối và hệ sinh thái:**
- Gói npm `fastagent-mcp`: `npx fastagent-mcp install` (không cần repo; bản Chrome Web Store có ID cố định nên tự điền ID).
- Plugin Claude Code (`/plugin install`: cấu hình MCP + skill "việc trình duyệt giao cho FastAgent"), Claude Desktop extension, nút "Add to Cursor".
- Transport Streamable HTTP trên localhost (có token) cho agent chỉ hỗ trợ MCP từ xa.
- Kịch bản ghi lại / chạy lại (16.1) thành tool `run_macro`: agent ngoài chạy lại việc lặp lại với 0 request.
- Hướng B (16.4): FastAgent dùng MCP server khác.

*Đã làm (2026-12-20):* gói npm `fastagent-mcp` sẵn sàng phát hành (`bridge/package.json`, README; chưa publish), `install` in cấu hình cho từng agent; plugin Claude Code + marketplace (`.claude-plugin/`, `integrations/claude-code`: MCP server + skill `browser` / `setup`); Claude Desktop extension (`integrations/claude-desktop`, `npm run mcpb`); transport Streamable HTTP (`--http`, token, chặn Origin lạ); lỗi "not installed" chỉ đúng lệnh cài. Sau đó (bridge 0.2.1): host báo đường dẫn node / bridge cho panel → Cài đặt → MCP có lệnh điền sẵn, JSON và nút "Thêm vào Cursor" (`cursor://anysphere.cursor-deeplink/mcp/install`, base64 của mục server); `install` cũng in link đó. Còn: publish npm và GitHub Release cho `.mcpb` (cần tài khoản của chủ repo), tự điền ID khi có bản Chrome Web Store, `run_macro` (chờ 16.1), Hướng B.

**Trạng thái (2026-12-20):** bước (1) xong, thêm `fastagent_quiz` và log các lần gọi: `bridge/fastagent-bridge.mjs`, `src/core/mcp/host-link.ts`, Cài đặt → MCP; hướng dẫn cài ở `docs/MCP.md`. Còn lại: tab / cửa sổ riêng cho agent ngoài, `read_text` / `screenshot` / `tabs`, chạy khi panel đóng (offscreen), phát hành npm + plugin.

### 16.4 FastAgent dùng MCP server khác (Hướng B — sau)

Agent gọi thêm tool từ MCP server từ xa (Notion, Calendar, hệ thống nội bộ…) — vd. "lấy dữ liệu Notion rồi điền form".
- Extension không chạy được server stdio → chỉ Streamable HTTP (JSON-RPC POST, header `Mcp-Session-Id`); OpenSidekick có client ~140 dòng làm mẫu. Server stdio có thể đi qua bridge của 16.3.
- Cài đặt: mục "MCP servers" (URL, header xác thực, bật / tắt từng tool); tool đặt tên theo server.
- Đánh đổi: định nghĩa tool làm request dài thêm (đứng đầu nên được cache) → người dùng tự bật, mặc định không có.
