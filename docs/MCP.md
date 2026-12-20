# FastAgent qua MCP: cho agent khác dùng FastAgent

Claude Code, Cursor, Codex, Claude Desktop, Windsurf… gọi FastAgent qua **MCP** để làm việc trên **Chrome thật của bạn** (đã đăng nhập sẵn các site), bằng **model của bạn** trong FastAgent. Agent bên ngoài giao cả việc (`fastagent_run`) nên gần như không tốn token đọc trang.

```
Agent (Claude Code…) ──MCP stdio──▶ bridge --mcp ──pipe cục bộ──▶ bridge (host) ──native messaging──▶ FastAgent (panel)
```

Không cần server nào trên mạng: bridge là một file Node chạy trên máy bạn. Chrome tự khởi động nó khi panel FastAgent bật kết nối, và tắt khi panel đóng.

## 0. Cần có

- **Node.js 18+**: kiểm tra bằng `node -v`.
- **FastAgent** đã build và nạp vào Chrome / Edge (`npm run build` rồi *Load unpacked* thư mục `.output/chrome-mv3`, hoặc `npm run dev`), có ít nhất một model chạy được.
- Sau khi cập nhật code: vào `chrome://extensions` bấm **↻ Reload** FastAgent (bản này thêm quyền tuỳ chọn `nativeMessaging`).

## 1. Lấy ID của FastAgent

Mở panel FastAgent → ⚙ **Cài đặt** → **MCP**: ID nằm ở bước 1 của khung *Cài đặt (một lần)* (32 chữ cái a–p), lệnh cài đã điền sẵn ID, bấm nút copy.

Hoặc `chrome://extensions` → bật **Developer mode** → thẻ FastAgent → dòng **ID**.

> ID của bản *Load unpacked* phụ thuộc thư mục đã nạp; `npm run dev` (profile riêng trong `.wxt/chrome-data`) có thể ra ID khác Chrome thường của bạn. Dùng cả hai thì cài một lần với nhiều ID: `install <id1> <id2>`.

## 2. Cài bridge (một lần)

Mở terminal **ở thư mục dự án** và chạy (thay `<id>`):

```powershell
node bridge/fastagent-bridge.mjs install <id>
```

Lệnh này:
- chép bridge vào thư mục riêng của bạn: Windows `%LOCALAPPDATA%\FastAgent\` (macOS / Linux: `~/.fastagent/`); sau này `git pull` không làm đổi file Chrome đang chạy;
- tạo file khởi động (`fastagent-bridge.cmd` / `.sh`) gọi đúng `node` bạn đang dùng (Chrome không đọc PATH của bạn);
- đăng ký host `com.fastagent.bridge` cho **Chrome, Edge, Chromium** (Windows: registry `HKCU\Software\<trình duyệt>\NativeMessagingHosts`; macOS / Linux: thư mục `NativeMessagingHosts` của từng trình duyệt), chỉ cho đúng ID ở trên;
- in ra **đường dẫn** và **cấu hình MCP** dùng ở bước 4 — giữ lại đoạn này.

Không có repo trên máy: `npx -y fastagent-mcp install <id>` (gói npm [fastagent-mcp](https://www.npmjs.com/package/fastagent-mcp), làm y như trên). Dùng plugin Claude Code thì gõ `/fastagent:setup`: Claude chạy lệnh này bằng bridge có sẵn trong plugin.

## 3. Bật trong FastAgent

1. Mở panel FastAgent **ở tab bạn muốn agent làm việc** (nút trên thanh công cụ hoặc **Alt+Shift+F**).
2. ⚙ **Cài đặt** → **MCP** → bật **Cho agent khác dùng FastAgent**.
3. Chrome hỏi quyền *giao tiếp với ứng dụng gốc hợp tác* → **Cho phép**.
4. Dòng trạng thái phải **xanh**: *Đã kết nối với bridge v0.1.0*.

| Trạng thái | Nghĩa | Làm gì |
|---|---|---|
| 🟡 Chưa cài bridge trên máy này | Chưa làm bước 2, hoặc cài cho trình duyệt khác | Làm bước 2 rồi bấm **Thử lại** |
| 🔴 Bridge đã cài nhưng cho một extension id khác | ID lúc cài khác ID hiện tại | Chạy lại lệnh bước 2 với ID đang hiện, **Thử lại** |
| 🟡 Đã cấp quyền. Đóng rồi mở lại panel | Chrome cần nạp lại panel sau khi cấp quyền | Đóng panel, mở lại |
| 🔴 Bridge dừng: … | Bridge lỗi (vd. `node` đã gỡ / đổi chỗ) | Chạy lại bước 2; tự thử lại sau 10 giây |
| ⚪ Panel ở tab khác đang giữ kết nối | Panel mở ở nhiều tab: chỉ một panel kết nối | Dùng panel kia, hoặc đóng nó |

**Giữ panel mở** trong lúc agent làm việc: đóng panel là bridge tắt (agent nhận lỗi *FastAgent is not connected*). Agent làm việc trên **tab của panel đang giữ kết nối**.

## 4. Thêm FastAgent vào agent của bạn

Dùng đúng đường dẫn bước 2 in ra (ví dụ dưới là Windows; `<bạn>` là tên user Windows).

**Claude Code — cách nhanh: plugin.** Plugin gồm sẵn MCP server và hai skill: `fastagent:browser` (khi nào và cách giao việc trình duyệt cho FastAgent) và `fastagent:setup` (Claude hướng dẫn và chạy bước 2 giúp bạn). Trong Claude Code:

```
/plugin marketplace add Hocvu3/browser_agent
/plugin install fastagent@fastagent
```

Hoặc gộp một lệnh (Claude Code 2.1.275+): `/plugin install fastagent --marketplace Hocvu3/browser_agent`. Ngoài terminal: `claude plugin marketplace add Hocvu3/browser_agent` rồi `claude plugin install fastagent@fastagent`.

- Repo còn **private**: chỉ tài khoản GitHub có quyền đọc repo cài được (Claude Code clone bằng git của bạn). Hoặc thêm marketplace từ thư mục dự án: `/plugin marketplace add D:\VMO\browser_agent`.
- Plugin chạy bridge bằng `node` trên PATH. Bước 2 vẫn phải làm một lần trên máy (hoặc gõ `/fastagent:setup`). Bỏ qua phần cấu hình Claude Code mà bước 2 in ra: plugin đã thêm server `fastagent` rồi, thêm nữa sẽ thành hai server.
- Cập nhật: `/plugin marketplace update fastagent`. Bridge trong plugin đổi protocol thì chạy lại bước 2.

**Claude Code — cấu hình tay** (không dùng plugin):

```powershell
claude mcp add fastagent -- "C:\Program Files\nodejs\node.exe" "C:\Users\<bạn>\AppData\Local\FastAgent\fastagent-bridge.mjs" --mcp
```

Kiểm tra: `claude mcp list` (fastagent ✓ Connected), hoặc gõ `/mcp` trong Claude Code. Thêm `--scope user` để dùng ở mọi dự án.

**Claude Desktop — cách nhanh: extension `.mcpb`.** Ở thư mục dự án: `npm run mcpb` → ra `.output/fastagent-0.2.0.mcpb`. Mở file đó bằng Claude Desktop (nhấp đúp, hoặc kéo vào Settings → Extensions) → **Install**. Claude Desktop báo extension *chưa ký* (unsigned): bình thường với bản tự build. Extension dùng `node` trên máy (Node 18+). Vẫn cần bước 2 một lần. Đã cài extension thì đừng thêm `fastagent` vào `claude_desktop_config.json` nữa.

**Cursor — cách nhanh: nút Thêm vào Cursor.** ⚙ **Cài đặt** → **MCP** → *Cài đặt (một lần)* → bước 2 có nút **Thêm vào Cursor** (hiện sau khi bridge 0.2.1+ đã kết nối một lần, vì nút cần đường dẫn của máy bạn). Bấm → Chrome hỏi mở Cursor → Cursor hiện hộp cài server `fastagent` → **Install**. Lệnh `install` ở bước 2 cũng in ra link `cursor://…` đó. Nếu Cursor không nhận link, dán JSON như dưới đây.

Ở cùng chỗ đó có sẵn lệnh `claude mcp add …` và khối JSON với đường dẫn thật của máy, bấm copy là dùng được.

**Cursor** — `%USERPROFILE%\.cursor\mcp.json` (hoặc `.cursor/mcp.json` trong dự án), **Claude Desktop** — `%APPDATA%\Claude\claude_desktop_config.json`, **Windsurf**, … — dán khối mà bước 2 in ra:

```json
{
  "mcpServers": {
    "fastagent": {
      "command": "C:\\Program Files\\nodejs\\node.exe",
      "args": ["C:\\Users\\<bạn>\\AppData\\Local\\FastAgent\\fastagent-bridge.mjs", "--mcp"]
    }
  }
}
```

**Codex CLI** — `%USERPROFILE%\.codex\config.toml`:

```toml
[mcp_servers.fastagent]
command = 'C:\Program Files\nodejs\node.exe'
args = ['C:\Users\<bạn>\AppData\Local\FastAgent\fastagent-bridge.mjs', '--mcp']
```

**Kilo Code** (VS Code, bản mới dùng `kilo.jsonc`) — thêm mục `mcp` ở cấp ngoài cùng của `%USERPROFILE%\.config\kilo\kilo.jsonc` (mọi dự án; hoặc `kilo.jsonc` / `.kilo/kilo.jsonc` trong một dự án). Kilo để mỗi lần gọi tool tối đa **30 giây**: đặt `timeout` lớn, vì `fastagent_run` làm cả một việc và lần đầu còn chờ bạn bấm cho phép.

```jsonc
"mcp": {
  "fastagent": {
    "type": "local",
    "command": ["C:\\Program Files\\nodejs\\node.exe", "C:\\Users\\<bạn>\\AppData\\Local\\FastAgent\\fastagent-bridge.mjs", "--mcp"],
    "enabled": true,
    "timeout": 600000
  }
},
```

`command` là một mảng gồm cả đường dẫn node lẫn các tham số (không có `args` riêng). Tuỳ chọn: trong mục `permission` có sẵn, thêm `"fastagent_*": "allow"` để Kilo không hỏi mỗi lần gọi (FastAgent vẫn hỏi bạn trước khi gửi / nộp / thanh toán). Kilo bản cũ (file `mcp_settings.json`, `.kilocode/mcp.json`) dùng định dạng `mcpServers` như Cursor ở trên. Sau khi sửa: VS Code → Command Palette → **Developer: Reload Window**, rồi xem Kilo → Settings → **Agent Behaviour** → **MCP Servers**.

Khởi động lại agent (Cursor / Claude Desktop) sau khi sửa cấu hình.

**Cấu hình không cần đường dẫn (npx).** Dùng được trên mọi máy đã làm bước 2, tiện để chia sẻ hoặc đồng bộ cấu hình:

```json
{ "mcpServers": { "fastagent": { "command": "npx", "args": ["-y", "fastagent-mcp", "--mcp"] } } }
```

Trên Windows, một số agent (Claude Code chẳng hạn) cần bọc qua `cmd`: `"command": "cmd", "args": ["/c", "npx", "-y", "fastagent-mcp", "--mcp"]`. Claude Code: `claude mcp add --scope user fastagent -- cmd /c npx -y fastagent-mcp --mcp`. Đổi lại, mỗi lần agent khởi động thì npx phải kiểm tra npm nên chậm hơn một chút. Khi npm có bản bridge mới đổi protocol, cần chạy lại bước 2. Trên máy của mình, cấu hình có đường dẫn (bước 2 in ra) nhanh và ổn định hơn.

**Agent chỉ nhận MCP qua URL** (remote / HTTP). Chạy bridge ở chế độ HTTP trong một cửa sổ terminal và để mở:

```powershell
node "$env:LOCALAPPDATA\FastAgent\fastagent-bridge.mjs" --http            # cổng 3939; đổi bằng --port 4000
```

Nó in ra URL `http://127.0.0.1:3939/mcp` và một dòng `Authorization: Bearer <token>`. Khai báo trong agent, ví dụ:

```json
{ "mcpServers": { "fastagent": { "url": "http://127.0.0.1:3939/mcp", "headers": { "Authorization": "Bearer <token>" } } } }
```

- Chỉ nghe trên `127.0.0.1`. Thiếu token hoặc sai token → 401. Lời gọi từ trang web (header `Origin` không phải localhost) → 403.
- Token nằm ở file `http-token` trong thư mục bridge, giữ nguyên qua các lần chạy. Xoá file đó để đổi token.
- Transport là Streamable HTTP, trả JSON (không stream SSE): mỗi client có một phiên (`Mcp-Session-Id`). Lần đầu agent kết nối, FastAgent vẫn hiện thẻ hỏi cho phép như bình thường.

## 5. Thử

Trong Claude Code (panel FastAgent đang mở ở một trang bất kỳ):

```
Dùng fastagent_run: cho tôi biết tiêu đề và 3 ý chính của trang đang mở.
```

1. Khi agent kết nối, trong chat FastAgent hiện thẻ **🔌 claude-code … muốn dùng FastAgent… Cho phép?** với ba nút: **Đồng ý** (lần kết nối này), **Luôn cho phép** (không hỏi lại agent này nữa; xem và bỏ ở Cài đặt → MCP), **Từ chối**.
2. FastAgent làm việc trong **một cửa sổ Chrome riêng** của agent đó (mở sau cửa sổ của bạn, không giành focus), bắt đầu từ trang bạn đang xem hoặc từ `url` agent đưa. Tab của bạn không bị đụng. Khung viền cam ghi *claude-code đang điều khiển qua FastAgent…*, con trỏ ảo chạy trên trang, các bước hiện trong chat có nhãn 🔌. Gọi lần sau dùng lại cửa sổ đó (đóng nó thì lần sau mở cửa sổ mới).
3. Claude Code nhận câu trả lời kèm chi phí, vd. `(2 lượt gọi model, 3120→85 tokens, 2.4s)`.

Lịch sử các lần gọi: ⚙ **Cài đặt** → **MCP** (cuối trang).

## 6. Các tool

| Tool | Làm gì | Tốn model của FastAgent? |
|---|---|---|
| `fastagent_run` `{task, url?, use_current_tab?}` | Giao cả việc: FastAgent tự làm bằng model của bạn (trong cửa sổ riêng), trả tóm tắt + số lượt gọi / token. `url`: mở trang đó trước | Có (ít) |
| `fastagent_quiz` `{note?}` | Giải câu hỏi đang hiện trên màn hình (không bấm Next / Nộp) | Có (1 lượt) |
| `page_state` `{use_current_tab?}` | Trạng thái trang dạng chữ gọn, có ref (`[12] button "Next"`) | Không |
| `read_text` `{max_chars?, use_current_tab?}` | Nội dung chữ của trang (bài viết, kết quả, bảng) để đọc / trích | Không |
| `act` `{actions:[…], use_current_tab?}` | Chạy một loạt thao tác theo ref (click, type, select, check, press, scroll, hover, navigate, back, wait), trả về phần trang thay đổi | Không |

Mặc định mọi tool (trừ `fastagent_quiz`) chạy trong **cửa sổ riêng của agent**; `use_current_tab: true` để làm trên đúng tab của bạn (tab có panel), khi bạn bảo agent làm với trang đang mở. `fastagent_quiz` luôn làm trên tab của bạn (đề nằm ở đó).

Gợi ý cho agent ngoài: việc trọn gói → `fastagent_run` (rẻ nhất cho agent ngoài); muốn tự lái từng bước → `page_state` / `read_text` rồi `act`.

Danh sách tool do FastAgent gửi cho agent (tools/list), nên bản FastAgent mới có thêm tool thì agent thấy ngay, không cần cài lại bridge.

## 7. An toàn

- **Tắt mặc định**; bật là cấp quyền `nativeMessaging` (tắt công tắc là ngừng kết nối).
- Bridge chỉ nhận chương trình **cùng user trên máy này** có token (lưu trong thư mục riêng, xác thực HMAC); trang web không gọi được.
- **Mỗi agent kết nối phải được bạn cho phép**: mỗi lần kết nối, hoặc **Luôn cho phép** cho agent bạn tin (theo tên agent tự xưng; chỉ chương trình chạy dưới user Windows của bạn mới tới được bridge). Bỏ tin cậy ở Cài đặt → MCP.
- Agent ngoài làm trong **cửa sổ riêng**, không đụng tab của bạn (trừ khi gọi với `use_current_tab`, hoặc `fastagent_quiz`).
- Lời của agent ngoài **không được coi là lời bạn**: bấm gửi / nộp / thanh toán / xoá **luôn hỏi bạn** (thẻ ghi rõ agent nào muốn bấm), không gõ mật khẩu / số thẻ.
- Việc của agent ngoài không vào lịch sử hội thoại của bạn với model.
- Khi FastAgent dùng thao tác thật (CDP), Chrome hiện thanh *"FastAgent đã bắt đầu gỡ lỗi trình duyệt"*: đó là cơ chế bảo vệ của Chrome, không ẩn được.

## 8. Sự cố

| Lỗi agent nhận | Cách xử lý |
|---|---|
| `FastAgent is not connected…` | Mở panel FastAgent, bật **Cài đặt → MCP**; trạng thái phải xanh |
| `The user did not allow this agent…` | Bạn đã bấm Từ chối: khởi động lại kết nối MCP của agent (Claude Code: `/mcp` → reconnect) rồi gọi lại, bấm Đồng ý |
| `FastAgent is busy with another task.` | Đang có task khác (của bạn hoặc agent khác); gọi lại khi xong |
| `This bridge (protocol …) doesn't match…` | Bridge cài cũ: chạy lại bước 2 |
| Agent báo hết thời gian chờ với task dài | Tăng thời gian chờ tool MCP của agent (Claude Code: biến môi trường `MCP_TOOL_TIMEOUT`, tính bằng ms) hoặc chia task nhỏ hơn |

## 9. Cập nhật, chuyển máy, nhập cấu hình

| Tình huống | Cần làm lại gì? |
|---|---|
| Lên **bridge 0.2.1** (nút *Thêm vào Cursor* và lệnh điền sẵn đường dẫn trong Cài đặt → MCP) | Không bắt buộc (cùng protocol 2). Muốn có nút và lệnh điền sẵn thì chạy lại bước 2 |
| Lên **bridge 0.2** (bản có cửa sổ riêng, `read_text`, Luôn cho phép; panel báo *"…protocol 1… protocol 2…: run the install command again"*) | Chạy lại bước 2 **một lần** |
| Build FastAgent bản mới, nạp **cùng thư mục** (`.output/chrome-mv3`) rồi ↻ Reload | **Không gì cả**: ID giữ nguyên, quyền và công tắc MCP giữ nguyên, bridge và cấu hình agent giữ nguyên |
| Bản mới có đổi **bridge** (`bridge/fastagent-bridge.mjs`; panel báo *"…protocol…: run the install command again"*) | Chạy lại bước 2 (Chrome chạy bản bridge đã chép, không tự cập nhật theo repo) |
| Nạp FastAgent từ **thư mục khác**, dùng `npm run dev`, hoặc cài bản trên **Chrome Web Store** | ID đổi → panel báo *"đã cài cho extension id khác"* → chạy lại bước 2 với ID mới (dùng nhiều bản thì cài một lần nhiều ID: `install <id1> <id2>`) |
| Đổi phiên bản Node bằng nvm | Không (nvm giữ đường dẫn `C:\nvm4w\nodejs\node.exe`); gỡ hẳn Node hoặc cài vào chỗ khác → chạy lại bước 2 |
| **Profile Chrome khác cùng máy** | Bridge đăng ký cho cả user Windows nên dùng chung; chỉ cần bật Cài đặt → MCP trong profile đó (cấp quyền) |
| **Nhập cấu hình** (Cài đặt → Chuyển → Nhập) ở profile / máy khác | Công tắc MCP đi theo, nhưng **quyền thì không** (quyền là của từng profile): bấm **Cấp quyền** ở Cài đặt → MCP. Máy khác còn phải cài bridge (bước 2, cần Node) và thêm FastAgent vào agent ở máy đó (bước 4) |
| Cấu hình agent (Kilo, Claude Code…) | Không đổi khi cập nhật FastAgent; chỉ sửa nếu đường dẫn ở bước 2 đổi |

**Cập nhật bridge** sau khi `git pull`: chạy lại bước 2 (file Chrome chạy là bản đã chép).

**Gỡ:** `node bridge/fastagent-bridge.mjs uninstall` (xoá đăng ký ở mọi trình duyệt và thư mục `%LOCALAPPDATA%\FastAgent`), rồi xoá `fastagent` khỏi cấu hình agent (`claude mcp remove fastagent`).
