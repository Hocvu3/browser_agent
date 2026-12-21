# ⚡ FastAgent

[English](README.md) | **Tiếng Việt**

[![Release](https://img.shields.io/github/v/release/Hocvu3/browser_agent)](https://github.com/Hocvu3/browser_agent/releases/latest) [![npm](https://img.shields.io/npm/v/fastagent-mcp?label=fastagent-mcp)](https://www.npmjs.com/package/fastagent-mcp) [![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

Agent trình duyệt cho Chrome / Edge, chạy bằng **model của chính bạn** (BYOK). FastAgent làm việc ngay trên tab đang mở, với các site bạn đã đăng nhập, và dùng **ít lượt gọi model nhất có thể**.

- **Chế độ Agent:** click (nháy đúp, nháy ba lần, chuột phải, chuột giữa, kèm Ctrl / Shift), gõ, chọn, kéo thả (vào phần tử hoặc một điểm), tải file lên (vào ô chọn file, qua nút tải lên hoặc thả vào vùng kéo thả), cuộn và phóng to / thu nhỏ, mở và chuyển tab, đọc và tóm tắt trang, tra cứu nhiều site, điền form. Hộp thoại alert / confirm / prompt của trang không làm agent bị kẹt. Trước khi gửi, nộp, thanh toán hay xoá, agent luôn hỏi bạn.
- **Chế độ Quiz:** giải mọi câu đang hiện trên màn hình trong **1 lượt gọi model**, không bao giờ tự bấm Next hay Nộp bài.
- **Model nào cũng được:** OpenRouter, OpenAI, Anthropic, Gemini, Groq, DeepSeek, Ollama, LM Studio, 9router và mọi endpoint OpenAI-compatible. Key nằm trong trình duyệt của bạn, không qua server nào khác.
- **Cho agent khác dùng (MCP):** Claude Code, Cursor, Claude Desktop… giao việc trình duyệt cho FastAgent, làm bằng model của bạn.
- Đính kèm ảnh, PDF, Word, Excel, PowerPoint; hàng đợi prompt; panel riêng cho từng tab; giao diện Tiếng Việt / English; theme theo site.

## Cài đặt

**Dùng ngay:** tải `fastagent-<phiên bản>-chrome.zip` ở [Releases](https://github.com/Hocvu3/browser_agent/releases/latest), giải nén vào một thư mục cố định, mở `chrome://extensions` → bật **Developer mode** → **Load unpacked** → chọn thư mục đó. Hướng dẫn từng bước có ảnh: **[docs/INSTALL.md](docs/INSTALL.md)**.

**Từ mã nguồn** (Node.js 18+):

```bash
npm install
npm run build        # rồi Load unpacked thư mục .output/chrome-mv3
```

Sau khi cài: bấm ⚡ (hoặc **Alt+Shift+F**) mở panel → ⚙ **Cài đặt** → **Providers**: thêm key → **Models**: thêm model → quay lại chat, gõ việc cần làm.

## Dùng với Claude Code, Cursor, Claude Desktop

```bash
npx -y fastagent-mcp install <extension-id>     # một lần mỗi máy; ID ở Cài đặt → MCP
```

Rồi bật **Cho agent khác dùng FastAgent** ở Cài đặt → MCP, và thêm vào agent:

| Agent | Cách thêm |
|---|---|
| Claude Code | `/plugin install fastagent --marketplace Hocvu3/browser_agent` |
| Cursor | Nút **Thêm vào Cursor** ở Cài đặt → MCP |
| Claude Desktop | Mở file `fastagent-<phiên bản>.mcpb` ở [Releases](https://github.com/Hocvu3/browser_agent/releases/latest) |
| Khác | Copy khối JSON ở Cài đặt → MCP |

Tool: `fastagent_run` (giao cả việc), `fastagent_quiz`, `page_state`, `read_text`, `act`. Chi tiết: [docs/MCP.md](docs/MCP.md).

## Vì sao ít lượt gọi

| Kỹ thuật | Hiệu quả |
|---|---|
| Gửi sẵn trạng thái trang dạng chữ gọn; sau mỗi bước chỉ gửi phần **thay đổi** | Lượt đầu đã hành động được, ít token |
| Một lượt gọi trả về **cả lô hành động**, chạy ngay khi stream xong từng cái | Bớt vòng gọi qua lại |
| Lịch sử chỉ nối thêm, có checkpoint; khoá cache theo phiên chat | Prompt cache trúng cao |
| Tự bật thao tác thật (CDP) khi trang bỏ qua sự kiện giả lập | Chạy được site chống bot |

## Tài liệu

- [docs/INSTALL.md](docs/INSTALL.md): cài trên máy khác, có ảnh.
- [docs/GUIDE.md](docs/GUIDE.md): cách dùng Agent, Quiz, đính kèm file; xử lý sự cố.
- [docs/MCP.md](docs/MCP.md): MCP cho Claude Code, Cursor, Claude Desktop, Codex, Kilo; HTTP.
- [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md): kiến trúc, cách mở rộng, test và eval.
- [docs/PUBLISHING.md](docs/PUBLISHING.md): phát hành lên Chrome Web Store, npm, Releases.
- [PLAN.md](PLAN.md): kế hoạch và quyết định thiết kế. [PRIVACY.md](PRIVACY.md): quyền riêng tư.

## Phát triển

| Lệnh | Việc |
|---|---|
| `npm run dev` | Chạy dev có HMR |
| `npm run build` / `npm run zip` | Build / đóng gói zip |
| `npm run compile` · `npm test` | Type-check · unit test (Vitest) |
| `npm run test:e2e` | E2E trên các site giả lập với mock LLM (`LLM=9router ROUTER_KEY=…` để chạy model thật) |
| `npm run fixtures` | Mở các site giả lập ở http://localhost:5173 |
| `npm run bridge:sync` · `npm run mcpb` | Đồng bộ bridge vào plugin · đóng gói Claude Desktop extension |

## Giấy phép và ghi công

[MIT](LICENSE). Logo provider từ [@lobehub/icons](https://github.com/lobehub/lobe-icons) (MIT); logo và tên thương hiệu thuộc chủ sở hữu, chỉ dùng để nhận diện. Đọc PDF bằng [pdf.js](https://github.com/mozilla/pdf.js) (Apache-2.0), file Office bằng [fflate](https://github.com/101arrowz/fflate) (MIT).
