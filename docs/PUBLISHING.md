# Đưa FastAgent lên Chrome Web Store

## 0. Chuẩn bị một lần

1. **Tài khoản developer:** vào https://chrome.google.com/webstore/devconsole, đăng nhập Google, trả phí đăng ký **5 USD một lần**, và bật xác minh 2 bước cho tài khoản Google (bắt buộc).
2. **Privacy policy URL:** host file [PRIVACY.md](../PRIVACY.md). Cách nhanh nhất là bật GitHub Pages cho repo, hoặc dùng link GitHub tới file `PRIVACY.md` nếu repo để public.
3. **License:** quyết định license cho repo (ví dụ MIT) nếu bạn để public. Store không bắt buộc.

## 1. Build gói nộp

```bash
npm run test:all        # compile + unit + build + e2e phải xanh
# tăng "version" trong package.json mỗi lần nộp (0.1.0 → 0.1.1 …)
npm run assets          # icon + ảnh store → store/
npm run zip             # → .output/fastagent-<version>-chrome.zip
```

## 2. Tạo item mới

Trong Developer Dashboard: **New item** → upload file `.zip`.

### Tab "Store listing"

| Trường | Giá trị gợi ý |
|---|---|
| Name | FastAgent (lấy từ manifest) |
| Summary | AI browser agent with your own model. Fast, with few requests. (lấy từ manifest) |
| Description | Xem mẫu bên dưới |
| Category | Productivity → Workflow & Planning (hoặc Tools) |
| Language | Vietnamese và/hoặc English |
| Icon | `store/icon-128.png` |
| Screenshots | `store/screenshot-1280x800.png` (1–5 ảnh 1280×800 hoặc 640×400) |
| Small promo tile | `store/promo-small-440x280.png` |
| Marquee (tuỳ chọn) | `store/promo-marquee-1400x560.png` |

Mẫu Description:

```
FastAgent is an AI agent in Chrome's side panel that reads the page you are on and acts on it — click, type, fill forms, navigate, work across tabs, summarise and extract — using the model you choose (9router, OpenAI, Anthropic, OpenRouter, Groq, Gemini, DeepSeek, Ollama, LM Studio or any OpenAI-compatible endpoint).

Built for speed:
• The page state is sent with your request and only changes are sent after each action — no wasted "read the page" calls.
• Many actions per model call; actions start while the model is still answering.
• Forms, surveys and quizzes: every visible question answered in one call, filled as the answer streams in. Layouts are learnt per site.
• Pick any model from the header, like choosing between a fast and a reasoning model; it never switches on its own.

Private by design: your API keys and settings stay in your browser. Page content is sent only to the model provider you configured, only when you run a task. No account, no analytics.

Safety: asks before payments, deletions, sending or final submission; never types passwords you didn't give it; treats page text as data, not instructions.
```

### Tab "Privacy" (phần dễ bị reject nhất)

**Single purpose:**
```
An AI assistant that reads and operates the web page the user is on (clicking, typing, filling forms, navigating) to complete tasks the user asks for, using an AI model provider the user configures.
```

**Permission justification** (copy từng mục):

| Quyền | Giải thích |
|---|---|
| `sidePanel` | The extension's user interface (chat with the agent) is shown in Chrome's side panel. |
| `storage`, `unlimitedStorage` | Stores the user's settings, their own API keys and learnt page layouts locally in the browser. |
| `scripting` | Injects the content script into tabs that were already open before installation or into new frames, so the agent can read and act on the page the user asked about. |
| `tabs` | Reads the URL and title of the active tab, and opens or switches tabs when the user's task requires it (e.g. comparing several sites). |
| `activeTab` | Acts on the tab the user is currently looking at. |
| `webNavigation` | Lists the frames of the page so the agent can also read content inside embedded iframes (e.g. an exercise embedded in a learning platform). |
| `debugger` | Some pages ignore synthetic events. Only while a task the user started is running, the extension uses the debugger protocol to send real mouse/keyboard input to that tab and detaches when the task ends. Chrome shows its standard debugging banner meanwhile. |
| `nativeMessaging` (optional) | Only requested when the user turns on Settings → MCP. It connects to a small bridge program the user installs on their own computer, so other AI agents they run locally (e.g. Claude Code, Cursor) can ask FastAgent to work in the browser. Every agent that connects must be approved by the user, and submit / send / pay / delete steps always ask the user. Nothing goes to a remote server. |
| Host permissions `<all_urls>` | The agent must read and operate whichever website the user asks it to work on, and call the AI endpoint the user configures (which may be any URL, including a local server such as http://localhost:20128). |

**Remote code:** chọn **"No, I am not using remote code"**. Mọi logic đều nằm trong gói; model chỉ trả về dữ liệu và lệnh được kiểm tra trước khi chạy, extension không chạy JavaScript do model sinh ra.

**Data usage:** tích **Website content** và **Personally identifiable information**. Giải thích: nội dung trang và những gì người dùng gõ chỉ được gửi tới provider AI do người dùng tự cấu hình, chỉ khi họ chạy một task. Tích cả 3 cam kết: không bán, không dùng cho mục đích không liên quan, không dùng để chấm điểm tín dụng.

**Privacy policy URL:** dán link tới PRIVACY.md.

### Tab "Distribution"

- **Visibility:** lần đầu chọn **Unlisted** (chỉ ai có link mới cài được) để beta test. Ổn định rồi chuyển **Public**.
- **Regions:** All regions.

Bấm **Submit for review**. Extension có quyền `debugger` và `<all_urls>` thường bị review kỹ hơn, có thể mất từ vài ngày tới vài tuần. Nếu bị reject, email sẽ nêu lý do. Thường gặp nhất là phần giải thích quyền chưa rõ hoặc mô tả không khớp chức năng.

## 3. Cập nhật phiên bản

1. Tăng `version` trong `package.json`, rồi chạy `npm run test:all && npm run zip`.
2. Dashboard → item → **Package** → **Upload new package** → **Submit for review**.

### Tự động bằng CI (tuỳ chọn)

Workflow `.github/workflows/release.yml` chạy khi push tag `v*`: build, đóng gói `fastagent-<version>-chrome.zip` và `fastagent-<bridge>.mcpb`, đính kèm vào **GitHub Release** của tag đó (tự tạo nếu chưa có). Chỉ khi đã có các secret dưới đây, nó mới nộp tiếp lên Chrome Web Store bằng `wxt submit` (API v2, service account); chưa có thì bỏ qua bước này. Để nộp lên store, cần chuẩn bị:

1. Tạo **service account** trong Google Cloud, bật **Chrome Web Store API**, rồi thêm email của service account vào Developer Dashboard → Account → Service accounts.
2. Thêm vào **GitHub Secrets**: `CHROME_EXTENSION_ID` (ID item sau lần nộp đầu), `CHROME_PUBLISHER_ID`, `CHROME_SA_EMAIL`, `CHROME_SA_PRIVATE_KEY`.
3. Phát hành:

```bash
git tag v0.1.1 && git push origin v0.1.1
```

Lần nộp **đầu tiên** phải làm tay trên Dashboard (để có extension ID và điền listing). Các bản sau mới tự động được.

# Phát hành bridge MCP (npm, plugin Claude Code, Claude Desktop)

Đổi `bridge/fastagent-bridge.mjs` thì làm theo thứ tự:

1. Tăng `version` trong `bridge/package.json` **và** hằng `VERSION` đầu file bridge (đổi giao thức pipe thì tăng cả `PROTOCOL`, và `BRIDGE_PROTOCOL` trong `src/core/mcp/host-link.ts`).
2. `npm run bridge:sync`: chép bridge vào plugin Claude Code, ghi version vào `plugin.json` và manifest Claude Desktop. `npm test` báo lỗi nếu quên bước này.
3. Commit, push. Plugin Claude Code cập nhật theo repo: người dùng chạy `/plugin marketplace update fastagent`.

**npm** (`fastagent-mcp`, để `npx -y fastagent-mcp install <id>` chạy không cần repo):

```powershell
cd bridge
npm login            # một lần
npm publish --dry-run   # xem gói chỉ có fastagent-bridge.mjs, README.md, package.json
npm publish
```

**Claude Desktop** (`.mcpb`): `npm run mcpb` → `.output/fastagent-<version>.mcpb`. Kiểm tra: `npx -y @anthropic-ai/mcpb validate integrations/claude-desktop/manifest.json`. Muốn bỏ cảnh báo *unsigned*: `npx -y @anthropic-ai/mcpb sign <file>` với chứng chỉ của bạn.

**GitHub Release** (để người khác tải `.mcpb`; repo còn private thì chỉ người có quyền đọc repo tải được):

```powershell
npm run mcpb
gh release create bridge-v0.2.1 .output/fastagent-0.2.1.mcpb --title "FastAgent MCP bridge 0.2.1" --notes "Claude Desktop: open fastagent-0.2.1.mcpb. Then run once: npx -y fastagent-mcp install <extension-id>"
```

Bản sau: đổi số version, `gh release upload <tag> <file>` để thêm file vào một release có sẵn.

**Plugin Claude Code:** kiểm tra bằng `claude plugin validate .` (marketplace) và `claude plugin validate integrations/claude-code`. Muốn ai cũng cài được thì repo phải public.
