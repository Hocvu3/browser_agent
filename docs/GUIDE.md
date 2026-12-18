# Hướng dẫn sử dụng FastAgent

## 1. Cài đặt

### Từ source (dev / dùng cá nhân)

Cần Node 20 trở lên và Chrome hoặc Chromium 116 trở lên (Edge, Brave cũng chạy được).

```bash
git clone git@github.com:Hocvu3/browser_agent.git
cd browser_agent
npm install
npm run build
```

1. Mở `chrome://extensions`, bật **Developer mode** ở góc phải.
2. Bấm **Load unpacked** và chọn thư mục `browser_agent/.output/chrome-mv3`.
3. Ghim icon ⚡ FastAgent lên thanh công cụ. Bấm icon (hoặc **Alt+Shift+F**) để mở side panel.

Mỗi lần sửa code: chạy lại `npm run build`, rồi bấm nút ↻ (Reload) của extension trong `chrome://extensions`. Khi đang phát triển, dùng `npm run dev` sẽ tiện hơn: lệnh này tự mở một Chrome riêng có sẵn extension và tự reload khi code đổi.

### Từ Chrome Web Store

Sau khi publish (xem [PUBLISHING.md](PUBLISHING.md)), người dùng chỉ cần bấm **Add to Chrome**.

## 2. Cấu hình model (9router)

Mở side panel, vào tab **Settings**.

1. **Providers**: provider `9router` đã có sẵn với Base URL `http://localhost:20128/v1`.
   - Điền **API key** của 9router. Nếu 9router báo `401 Missing API key` nghĩa là bản 9router của bạn đang bật xác thực, bắt buộc phải có key.
   - Nếu 9router chạy trên máy khác hoặc server, sửa lại Base URL, ví dụ `https://router.example.com/v1`.
   - Bấm **Lấy danh sách model** để kiểm tra kết nối và nạp gợi ý tên model.
2. **Model theo vai trò**:
   - **Fast**: model nhanh. Dùng cho mọi bước hành động và để trả lời quiz. Gợi ý: `9Router_Turbo`, hoặc combo nhanh nhất bạn có.
   - **Smart (reasoning)**: model chậm mà chắc. Dùng để nhận diện layout lạ (chỉ 1 lần cho mỗi site), hỏi lại câu model fast chưa chắc, gỡ khi agent thất bại 2 bước liên tiếp, và làm fallback khi model fast lỗi. Gợi ý: `9Router_Normal`, hoặc model reasoning của bạn.
   - Nếu bạn có **hai key khác nhau** cho fast và reasoning: bấm **+ Thêm provider → 9router** để tạo provider thứ hai cùng URL nhưng khác key, rồi chọn provider tương ứng cho từng vai trò.
3. Bấm **Benchmark** ở mỗi vai trò để đo TTFT (thời gian tới token đầu) và tốc độ token/giây. Vai trò fast nên có TTFT càng thấp càng tốt.
4. Bấm **Lưu**.

Các provider khác (OpenAI, Anthropic, OpenRouter, Groq, Gemini, DeepSeek, Ollama, LM Studio, Custom): chọn trong **+ Thêm provider**, điền key, rồi bấm **Dùng gợi ý** để điền sẵn model fast và smart.

> **Ollama:** phải khởi động với `OLLAMA_ORIGINS="chrome-extension://*"`, nếu không sẽ bị lỗi 403.

## 3. Cách dùng

Mở trang cần làm việc, mở side panel, gõ yêu cầu và nhấn Enter. Agent luôn làm việc trên **tab đang mở** (và các tab nó tự mở thêm).

### Chế độ (ô chọn cạnh nút Gửi)

| Chế độ | Khi nào dùng |
|---|---|
| **Tự động** (mặc định) | Agent tự chọn. Yêu cầu kiểu "làm bài / trả lời / điền form…" mà trang có câu hỏi sẽ đi đường quiz; còn lại dùng agent tổng quát |
| **Agent** | Mọi tác vụ: tra cứu, so sánh, thao tác nhiều bước, nhiều tab, tóm tắt, trích xuất dữ liệu |
| **Quiz / Form** | Bỏ qua bước định tuyến và chạy thẳng bộ điền quiz/form (nhanh nhất) |

### Ví dụ

- "Tóm tắt bài viết này trong 5 ý"
- "Tìm trên Google giá iPhone 16 ở 3 shop, so sánh và cho tôi bảng"
- "Điền form này: tên Nguyễn Văn A, email a@b.com, SĐT 0901234567, rồi gửi"
- "Làm bài quiz này" hoặc "Trả lời tất cả câu hỏi, chọn đáp án đúng nhất"
- "Làm bài khảo sát, tôi 25 tuổi, sinh viên CNTT, ở Hà Nội" (thông tin cá nhân sẽ được dùng cho các câu hỏi tương ứng)
- "Đọc email đang mở và soạn trả lời ngắn gọn vào ô reply" (agent chỉ gửi khi bạn yêu cầu rõ)

### Agent quiz/form xử lý layout ra sao

- Tự nhận diện câu hỏi trên:
  - Form HTML chuẩn (kiểu Moodle, Canvas, Jotform).
  - Widget ARIA (kiểu Google Forms, MS Forms).
  - Quiz làm bằng div, ô màu, nút A/B/C/D (kiểu Kahoot, Quizizz, Azota, OLM).
  - Shadow DOM, và iframe kể cả khác domain (kiểu H5P/SCORM trong LMS).
- Tự biết trang **tự chuyển câu** hay phải bấm **Next / Tiếp**, hay phải bấm **Check → Continue**. Hành vi đó được ghi nhớ cho từng site.
- Gặp popup, nút "Bắt đầu làm bài", hoặc lỗi bắt buộc nhập, agent tổng quát sẽ xử lý vài bước rồi quay lại điền quiz.
- **Nộp bài cuối luôn hỏi bạn trước**, trừ khi bạn bật "Tự bấm Nộp bài" trong Settings.
- Layout lạ: model smart được gọi **1 lần** để nhận diện cấu trúc. Selector được lưu lại, nên các trang sau và lần sau không phải gọi nữa. Xem và xoá trong tab **Sites**.

### Đọc số liệu sau mỗi task

Cuối mỗi task có một dòng như `⏱ 1 lượt gọi LLM · 1.7s · TTFT TB 450ms · 375→50 tokens`. Dùng dòng này để so sánh các model và cấu hình.

### Dừng

Bấm **Dừng** trong side panel, hoặc nút **Stop** trên badge góc phải dưới của trang.

## 4. Trusted input (CDP) và thanh "đang debug"

Một số site bỏ qua click giả lập (chỉ nhận `isTrusted`). Khi phát hiện click không có tác dụng, FastAgent dùng `chrome.debugger` để gửi click và gõ phím thật. Lúc đó Chrome hiện thanh **"FastAgent started debugging this browser"**. Đây là hành vi bình thường; extension tự detach khi task kết thúc. Chỉnh trong Settings → **Trusted input**:

- **Dự phòng** (khuyên dùng): chỉ dùng CDP khi cần, và ghi nhớ cho site đó.
- **Luôn dùng**: mọi click và gõ phím đều đi qua CDP (giống người thật nhất).
- **Tắt**.

## 5. An toàn

- Agent hỏi trước khi bấm các nút giống thanh toán, mua, xoá, gửi tiền.
- Không gõ mật khẩu hoặc số thẻ, trừ khi chính bạn đã gõ giá trị đó trong chat.
- Text trên trang luôn được coi là dữ liệu. Nếu trang chứa câu kiểu "ignore previous instructions", agent sẽ được cảnh báo và bỏ qua.
- API key chỉ lưu trong `chrome.storage.local` của trình duyệt, và chỉ gửi tới provider bạn đã cấu hình.

## 6. Xử lý sự cố

| Triệu chứng | Cách xử lý |
|---|---|
| `Auth failed (401)` | Sai hoặc thiếu API key của provider đó |
| `Model can't call tools` | Model không hỗ trợ function calling. Agent tự chuyển sang giao thức JSON, nhưng nên chọn model hỗ trợ tools cho vai trò fast |
| `Can't access this page` | Trang `chrome://`, Chrome Web Store, hoặc trang PDF nội bộ: extension không được phép đọc |
| Quiz trả lời xong nhưng không chuyển câu | Xem log: agent đã bấm nút nào. Có thể do nút Next có nhãn lạ. Agent tổng quát sẽ thử, hoặc bạn gõ "bấm nút X rồi làm tiếp" |
| Profile site học sai | Vào tab **Sites** và xoá profile của site đó. Lần sau agent sẽ học lại |
| 9router chậm hoặc timeout | Benchmark lại, đổi combo nhanh hơn cho vai trò fast. Timeout mặc định: 45s chờ token đầu, 30s nếu stream bị treo |

## 7. Chạy eval với model thật

```bash
npm run build
LLM=9router ROUTER_KEY=sk-... FAST=9Router_Turbo SMART=9Router_Normal npm run test:e2e
# thêm ROUTER_URL=... nếu 9router không ở localhost:20128
# chạy 1 site: npm run test:e2e -- tiles      · xem log chi tiết: VERBOSE=1 · xem trình duyệt: HEADED=1
```

Kết quả (điểm, thời gian, số lượt gọi, TTFT) được in ra màn hình và ghi vào `test-results.json`.
