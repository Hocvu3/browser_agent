# Cài FastAgent trên máy khác

Hướng dẫn cho người dùng mới: không cần biết code, khoảng 10 phút. Có ba phần:

- **A. Cài extension** vào Chrome hoặc Edge (bắt buộc).
- **B. Thêm model** bằng API key của bạn (bắt buộc).
- **C. Cho Claude Code, Cursor, Claude Desktop… dùng FastAgent** (tuỳ chọn).

```mermaid
flowchart LR
  you([Bạn]) -->|gõ việc cần làm| fa[FastAgent<br/>panel trong Chrome]
  fa -->|API key của bạn| llm[(Model: OpenRouter,<br/>OpenAI, Anthropic, Ollama…)]
  fa -->|click, gõ, đọc trang| web[Trang web<br/>bạn đã đăng nhập]
  subgraph C [Phần C - tuỳ chọn]
    agent[Claude Code / Cursor /<br/>Claude Desktop] -->|MCP| bridge[bridge<br/>fastagent-mcp]
  end
  bridge -->|native messaging| fa
```

## Cần có

| Thứ | Để làm gì |
|---|---|
| **Chrome** hoặc **Edge** bản mới | Chạy FastAgent |
| **API key** của một nơi cung cấp model: [OpenRouter](https://openrouter.ai/keys) (có model miễn phí), OpenAI, Anthropic, Gemini, Groq, DeepSeek…; hoặc Ollama / LM Studio chạy trên máy | Bộ não của agent. FastAgent gọi thẳng tới đó, không qua server nào khác |
| **Node.js 18+** ([nodejs.org](https://nodejs.org), bản LTS) | Chỉ cần cho phần C. Kiểm tra: mở terminal gõ `node -v` |

## A. Cài extension

1. Mở trang [Releases](https://github.com/Hocvu3/browser_agent/releases/latest), tải file **`fastagent-<phiên bản>-chrome.zip`**.
2. Giải nén vào một thư mục **cố định**, ví dụ `D:\FastAgent` hoặc `~/FastAgent`. Trong thư mục phải thấy file `manifest.json`.
   > Đừng xoá hay đổi chỗ thư mục này sau khi cài: Chrome chạy extension từ đó, và ID của FastAgent (dùng ở phần C) phụ thuộc đường dẫn thư mục.
3. Mở **`chrome://extensions`** (Edge: **`edge://extensions`**).
4. Bật **Developer mode** (Chrome: công tắc góc trên bên phải; Edge: thanh bên trái).
5. Bấm **Load unpacked**, chọn thư mục ở bước 2.
6. Bấm biểu tượng mảnh ghép 🧩 trên thanh công cụ, **ghim** FastAgent ⚡.
7. Mở một trang web bất kỳ, bấm ⚡ (hoặc **Alt+Shift+F**): panel FastAgent mở ở cạnh phải.

Tự build từ mã nguồn (cần Node.js và git): `git clone https://github.com/Hocvu3/browser_agent`, `cd browser_agent`, `npm install`, `npm run build`, rồi ở bước 5 chọn thư mục `.output/chrome-mv3`.

## B. Thêm model

1. Trong panel, bấm ⚙ (**Cài đặt**) → **Providers** → **+ Thêm** → chọn nơi bạn có key (vd. OpenRouter) → dán **API key**.

   ![Cài đặt → Providers](img/install-providers.png)

2. Mở provider vừa thêm, bấm **+ Thêm model gợi ý**. Hoặc vào **Models** → **+ Thêm** → chọn provider, gõ tên model.
3. Ở **Models**, bấm ⏱ cạnh một model để thử: hiện `OK · …ms` là dùng được.
4. Bấm **←** về khung chat, chọn model ở ô cạnh nút Gửi, rồi gõ việc cần làm. Ví dụ: "tóm tắt trang này", "điền form với tên …".

Đã cấu hình ở máy cũ rồi? Ở máy cũ: Cài đặt → **Chuyển** → **Xuất**, đặt mật khẩu, **Tạo chuỗi**, **Copy chuỗi**. Ở máy mới: **Chuyển** → **Nhập**, dán chuỗi và gõ đúng mật khẩu đó, bấm **Nhập và thay cấu hình hiện tại**. Provider, key và model sang hết.

Cách dùng chi tiết (chế độ Agent, Quiz, đính kèm file…): [GUIDE.md](GUIDE.md).

## C. Cho Claude Code, Cursor, Claude Desktop… dùng FastAgent (tuỳ chọn)

Agent của bạn (Claude Code chẳng hạn) giao việc trình duyệt cho FastAgent. FastAgent làm trên Chrome thật của bạn, với các site bạn đã đăng nhập sẵn, bằng model của bạn. Cần Node.js 18+.

**C1. Lấy lệnh cài.** Panel FastAgent → ⚙ → **MCP**. Ở khung *Cài đặt (một lần)*, bước 1, copy dòng `npx -y fastagent-mcp install …` (ID của FastAgent trên máy này đã điền sẵn).

**C2. Cài bridge.** Mở terminal (Windows: PowerShell; macOS: Terminal), dán lệnh vừa copy và Enter:

```powershell
npx -y fastagent-mcp install <ID-của-bạn>
```

Thấy `FastAgent bridge 0.2.1 installed for: Chrome, Edge, Chromium` là xong. Mỗi máy chỉ cần làm một lần.

**C3. Bật trong FastAgent.** Vẫn ở Cài đặt → **MCP**, bật **Cho agent khác dùng FastAgent**. Chrome hỏi quyền *giao tiếp với ứng dụng gốc hợp tác* → **Cho phép**; panel tự nạp lại. Dòng trạng thái phải **xanh**: *Đã kết nối với bridge v0.2.1*. Sau đó ở bước 2 của khung cài đặt có sẵn lệnh và nút cho từng agent:

![Cài đặt → MCP khi đã kết nối](img/install-mcp.png)

**C4. Thêm FastAgent vào agent của bạn.** Chọn một cách theo agent bạn dùng:

| Agent | Cách nhanh nhất |
|---|---|
| **Claude Code** | Gõ trong Claude Code: `/plugin install fastagent --marketplace Hocvu3/browser_agent`. Hoặc copy lệnh `claude mcp add …` ở bước 2 rồi chạy trong terminal |
| **Cursor** | Bấm **Thêm vào Cursor** → Chrome hỏi mở Cursor → **Install** |
| **Claude Desktop** | Tải **`fastagent-<phiên bản>.mcpb`** ở [Releases](https://github.com/Hocvu3/browser_agent/releases/latest), nhấp đúp → **Install** |
| **Windsurf, Kilo Code, Codex, khác** | Copy khối JSON ở bước 2, dán vào file cấu hình MCP của agent. Kilo, Codex: xem [MCP.md](MCP.md#4-thêm-fastagent-vào-agent-của-bạn) |

**C5. Thử.** Giữ panel FastAgent mở, rồi bảo agent của bạn, ví dụ trong Claude Code:

```
Dùng fastagent_run: cho tôi biết tiêu đề và 3 ý chính của trang đang mở.
```

Lần đầu, trong chat FastAgent hiện thẻ hỏi. Bấm **Đồng ý** (lần này) hoặc **Luôn cho phép** (không hỏi lại agent này):

![Thẻ hỏi cho phép](img/install-allow.png)

FastAgent làm việc trong một cửa sổ Chrome riêng, mở phía sau, nên tab của bạn không bị đụng. Bấm **Xem** trong chat để xem nó làm. Trước khi gửi, nộp, thanh toán hay xoá, FastAgent luôn hỏi bạn.

## Sự cố thường gặp

| Gặp | Làm |
|---|---|
| `Load unpacked` báo thiếu manifest | Chọn đúng thư mục chứa `manifest.json` (thường là thư mục bên trong sau khi giải nén) |
| Model báo lỗi 401 / 403 | Sai API key, hoặc key hết hạn mức: kiểm tra ở trang của nhà cung cấp |
| Trạng thái MCP: *Chưa cài bridge trên máy này* | Chưa làm C2, hoặc vừa cài: bấm **Thử lại** |
| Trạng thái MCP: *đã cài cho một extension id khác* | ID đổi (đã nạp FastAgent từ thư mục khác): chạy lại C2 với ID đang hiện |
| `npx` báo không tìm thấy lệnh | Chưa cài Node.js, hoặc phải mở terminal mới sau khi cài |
| Agent báo `FastAgent is not connected` | Mở panel FastAgent và giữ nó mở; công tắc ở C3 phải bật |
| Agent báo `not installed` | Làm C2 |

Chi tiết hơn: [MCP.md](MCP.md#8-sự-cố) và [GUIDE.md](GUIDE.md#6-xử-lý-sự-cố).

## Cập nhật và gỡ

- **Cập nhật FastAgent:** tải zip mới, giải nén **đè vào cùng thư mục**, rồi ở `chrome://extensions` bấm ↻ trên thẻ FastAgent. ID, cài đặt và bridge giữ nguyên.
- **Cập nhật bridge:** `npx -y fastagent-mcp@latest install <ID>`.
- **Gỡ bridge:** `npx -y fastagent-mcp uninstall`. **Gỡ FastAgent:** `chrome://extensions` → **Remove**.
