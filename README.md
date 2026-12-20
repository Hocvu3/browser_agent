# ⚡ FastAgent

Browser agent cho Chrome (MV3), dùng model của chính bạn (BYOK). Mặc định cắm vào **9router**. Ngoài ra hỗ trợ OpenAI, Anthropic, OpenRouter, Groq, Gemini, DeepSeek, Ollama, LM Studio và mọi endpoint OpenAI-compatible.

Agent làm việc ngay trên tab đang mở: click (trái, phải, nháy đúp, kèm Ctrl/Shift), rê chuột, gõ, chọn, cuộn trang hoặc trong khung, kéo thả, tải file lên, click theo toạ độ trên canvas, mở và chuyển tab, đọc và tóm tắt nội dung, tra cứu trên nhiều site, điền form. Riêng với quiz, bài kiểm tra và khảo sát có **chế độ Quiz**: bạn tự chuyển câu, bấm **Giải câu này** thì agent giải các câu đang hiện trong **1 lượt gọi model** rồi dừng, không bao giờ tự bấm Next hay Nộp bài.

Mục tiêu thiết kế là **ít lượt gọi LLM nhất có thể** mà vẫn thấy đủ những gì đang xảy ra trên trang:

| Kỹ thuật | Hiệu quả |
|---|---|
| Gửi sẵn trạng thái trang dạng text gọn, không có tool `read_page` | Lượt gọi đầu tiên đã hành động được ngay |
| Sau mỗi hành động chỉ gửi **diff** (+ thêm, ~ đổi, − mất) kèm sự kiện (dialog, toast, URL đổi) | Ít token hơn, TTFT thấp hơn |
| Một lượt gọi trả về **cả lô hành động**; tool chạy ngay khi JSON của nó stream xong | Bớt nhiều vòng gọi qua lại |
| Quiz: model đọc màn hình như người đọc (chữ theo thứ tự, đáp án ngay trong câu), không phụ thuộc kiểu trang hay ngôn ngữ; **mọi câu đang hiện được trả lời trong 1 lượt gọi**; câu nào stream xong đáp án thì điền ngay | Mỗi lần bấm Giải tốn 1 lượt gọi |
| CDP (trusted input) tự bật khi trang bỏ qua sự kiện giả lập | Chạy được cả site chống bot |
| **Bạn tự chọn model** ở ô dưới khung chat (như chọn Opus hay Sonnet); không tự động đổi model | Biết chắc model nào đang chạy |
| Theme Auto lấy theo site đang mở, hoặc cố định Dark/Light | Panel hợp màu với trang |
| Đính kèm ảnh, PDF, Word, Excel, PowerPoint, file chữ/code: bấm 📎, kéo thả hoặc dán | Đưa tài liệu cho agent như với Claude |
| Giao diện Tiếng Việt / English (mặc định theo ngôn ngữ Chrome) | Dùng được cho người không đọc tiếng Việt |

## Bắt đầu nhanh

**Cài trên máy khác, không cần build (có ảnh minh hoạ): [docs/INSTALL.md](docs/INSTALL.md).** Phần dưới đây là cho người build từ mã nguồn.

```bash
npm install
npm run build          # → .output/chrome-mv3
```

1. Mở `chrome://extensions` và bật **Developer mode**.
2. Bấm **Load unpacked**, chọn thư mục `.output/chrome-mv3`.
3. Bấm icon ⚡ (hoặc **Alt+Shift+F**) để mở side panel.
4. Bấm icon ⚙ (Cài đặt): thêm provider (**OpenAI-compatible**, URL `http://localhost:20128/v1` và API key 9router), rồi thêm model (vd. `9Router_Turbo`). Bấm icon đo tốc độ để kiểm tra. Cài đặt tự lưu. Có nhiều profile thì dùng **Chuyển cấu hình** để copy sang.
5. Chọn model ở ô dưới khung chat. Icon **+** mở chat mới, icon 🕘 xem lại lịch sử các phiên.
6. Mở một trang bất kỳ, gõ yêu cầu vào chat, ví dụ "làm bài quiz này", "tóm tắt trang này", "điền form với tên …".

Hướng dẫn sử dụng chi tiết: [docs/GUIDE.md](docs/GUIDE.md)

## Tài liệu

- [docs/INSTALL.md](docs/INSTALL.md): cài trên máy khác từ bản build sẵn, thêm model, nối Claude Code / Cursor / Claude Desktop (có ảnh).
- [docs/GUIDE.md](docs/GUIDE.md): cài đặt, cấu hình 9router, cách dùng, xử lý sự cố.
- [docs/MCP.md](docs/MCP.md): cho Claude Code, Cursor, Codex… dùng FastAgent trên Chrome của bạn qua MCP.
  Claude Code cài plugin một bước: `/plugin install fastagent --marketplace Hocvu3/browser_agent`.
- [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md): kiến trúc, design pattern, cách mở rộng, test và eval.
- [docs/PUBLISHING.md](docs/PUBLISHING.md): build và đưa lên Chrome Web Store từng bước, kèm sẵn text khai báo quyền.
- [PLAN.md](PLAN.md): kế hoạch và các quyết định thiết kế.
- [PRIVACY.md](PRIVACY.md): chính sách quyền riêng tư (dùng cho store).

## Lệnh

| Lệnh | Việc |
|---|---|
| `npm run dev` | Chạy dev có HMR (mở Chrome kèm extension) |
| `npm run build` / `npm run zip` | Build / đóng gói zip để nộp store |
| `npm run compile` | Type-check |
| `npm test` | Unit test (Vitest) |
| `npm run test:e2e` | E2E: Chromium chạy extension thật trên 7 site giả lập, dùng mock LLM |
| `LLM=9router ROUTER_KEY=… npm run test:e2e` | Eval với model thật qua 9router |
| `npm run fixtures` | Mở các site giả lập tại http://localhost:5173 để thử tay |
| `npm run assets` | Render icon và ảnh cho Chrome Web Store |

## Ghi công

- Logo các provider lấy từ [@lobehub/icons](https://github.com/lobehub/lobe-icons) (MIT). Logo và tên thương hiệu thuộc về chủ sở hữu tương ứng, chỉ dùng để nhận diện provider.
- Đọc PDF bằng [pdf.js](https://github.com/mozilla/pdf.js) (Apache-2.0), đọc file Office bằng [fflate](https://github.com/101arrowz/fflate) (MIT).
