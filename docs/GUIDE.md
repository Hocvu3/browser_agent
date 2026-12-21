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
3. Ghim icon ⚡ FastAgent lên thanh công cụ. Bấm icon (hoặc **Alt+Shift+F**) để mở side panel **cho tab đang xem**. Panel thuộc về tab đó: sang tab khác thì panel ẩn, quay lại thì hiện lại đúng như cũ (task đang chạy vẫn chạy tiếp). Muốn dùng ở tab khác thì bấm icon ở tab đó; mỗi tab có panel và cuộc chat riêng.

Mỗi lần sửa code: chạy lại `npm run build`, rồi bấm nút ↻ (Reload) của extension trong `chrome://extensions`. Khi đang phát triển, dùng `npm run dev` sẽ tiện hơn: lệnh này tự mở một Chrome riêng có sẵn extension và tự reload khi code đổi. Profile của Chrome dev này nằm ở `.wxt/chrome-data`, nên API key và settings vẫn còn sau mỗi lần chạy lại. Lỡ đóng cửa sổ Chrome thì gõ `o` rồi Enter trong terminal đang chạy `npm run dev` để mở lại. Nếu terminal báo `Load ".output/chrome-mv3-dev" as an unpacked extension manually` thì do thiếu package `web-ext`: chạy `npm install`.

### Từ Chrome Web Store

Sau khi publish (xem [PUBLISHING.md](PUBLISHING.md)), người dùng chỉ cần bấm **Add to Chrome**.

## 2. Cấu hình model (9router)

Mở side panel, bấm icon ⚙ (Cài đặt) ở góc phải trên. Cột icon bên trái là các mục (**Chung, Providers, Models, Quiz, Nâng cao, Site, Chuyển**), bấm một mục thì chi tiết hiện bên cạnh; mỗi cài đặt có dòng mô tả ngay bên dưới. Mục còn thiếu có chấm vàng, và Cài đặt mở thẳng vào mục đó (chưa có provider → Providers, chưa có model → Models). Mọi thay đổi **tự lưu** sau nửa giây và hiện ✓ **Đã lưu** ở dưới, không cần bấm nút. Cài mới thì **chưa có provider và model nào** (ô model dưới khung chat hiện **+ Thêm model**). Ở **Providers** và **Models**, nút **+ Thêm** nằm trên đầu; mỗi model và provider là một dòng: bấm vào dòng để mở phần sửa; rê chuột để hiện các icon: đo tốc độ (benchmark), sửa, xoá.

1. **Providers**: bấm **+ Thêm** → **OpenAI-compatible**, đặt tên `9router`, Base URL `http://localhost:20128/v1`. Logo có chấm cam nghĩa là chưa có key.
   - Điền **API key**. Nếu 9router báo `401 Missing API key` nghĩa là bản 9router của bạn đang bật xác thực, bắt buộc phải có key.
   - Nếu 9router chạy trên máy khác hoặc server, sửa lại Base URL, ví dụ `https://router.example.com/v1`.
   - Bấm icon ↻ để kiểm tra kết nối; kết quả hiện ngay dưới tên provider.
2. **Models**: danh sách model để chọn ở ô dưới khung chat, giống chọn Opus hay Sonnet. Bấm **+ Thêm**, đặt tên (vd. `9Router Turbo`), chọn provider và model id (vd. `9Router_Turbo` cho nhanh, `9Router_Normal` cho chậm mà chắc). Chấm cam là model đang dùng. Model đầu tiên bạn thêm sẽ được chọn sẵn.
   - Mỗi model gồm: tên, model id (bấm vào ô sẽ tự tải danh sách model của provider để chọn), provider và mức **Reasoning** (Mặc định / Tắt / Thấp / Cao; chỉ có tác dụng với provider hỗ trợ, như OpenAI hay OpenRouter).
   - Các ô chọn (Loại, Provider, Reasoning) có logo, icon và mô tả ngắn như ô chọn chế độ ngoài chat. Nếu bạn có **hai key khác nhau** (vd. một key cho model nhanh, một key cho model reasoning): ở **Providers** bấm **+ Thêm** → **OpenAI-compatible** để tạo provider thứ hai cùng URL nhưng khác key, rồi chọn provider đó cho model tương ứng.
   - **Không có tự động chuyển model.** Mọi bước (hành động, trả lời quiz) đều chạy bằng đúng model đang chọn. Nếu model lỗi, agent chỉ thử lại trên chính model đó rồi báo lỗi, không tự đổi sang model khác.
   - Icon đồng hồ đo gửi thử 1 request tới model; icon ↻ ở provider kiểm tra kết nối. Kết quả hiện thành nhãn nhỏ cạnh tên: xanh **OK** (kèm TTFT) hoặc đỏ **Lỗi 401 / 400…**; rê chuột vào nhãn để xem chi tiết lỗi. Sửa dòng đó thì nhãn tự mất.
   - Ô **Model id** gợi ý danh sách model và combo lấy từ provider (`/v1/models`); gõ để lọc. Tên dòng chỉ đổi khi bạn gõ xong (rời ô nhập).
   - Ô **API key** có nút 👁 để hiện / ẩn key.
3. **Chung → Giao diện**: **Auto** (mặc định) lấy theo màu của site đang mở: site nền tối thì panel tối, site nền sáng thì panel sáng; tự đổi khi bạn chuyển tab. Trang extension không đọc được (vd. `chrome://`) thì lấy theo cài đặt sáng/tối của hệ điều hành. Hoặc chọn cố định **Tối** / **Sáng**.
   - **Ngôn ngữ**: Tiếng Việt hoặc English, đổi là áp dụng ngay cho toàn bộ giao diện và thông báo của agent. Cài mới thì lấy theo ngôn ngữ của Chrome (Chrome tiếng Việt → Tiếng Việt, còn lại → English). Câu trả lời của model vẫn theo ngôn ngữ bạn gõ.
4. **Nâng cao**: trusted input (Khi cần / Luôn / Tắt), cho chụp màn hình, thời gian chờ trang ổn định. Không có giới hạn số bước: agent chạy đến khi xong việc, hỏi lại bạn, hoặc bạn bấm ■.
5. **Quiz**: bật / tắt **Nhớ các câu trước**.
6. **Site đã ghi nhớ**: site chỉ nhận thao tác thật (CDP), để lần sau quiz dùng thao tác thật ngay.

**Đổi model khi đang dùng:** bấm tên model dưới khung chat (góc phải, cạnh nút gửi) và chọn trong menu; dòng **Quản lý model** ở cuối menu mở thẳng Cài đặt. Task tiếp theo sẽ chạy bằng model đó. Gợi ý: dùng model nhanh cho quiz và việc thường; khi gặp trang khó hoặc câu cần suy luận thì tự chuyển sang model reasoning rồi chạy lại.

Các provider khác (OpenAI, Anthropic, OpenRouter, Groq, Gemini, DeepSeek, Ollama, LM Studio, Custom): bấm **+** cạnh PROVIDERS, điền key, rồi bấm **+ Thêm model gợi ý** để thêm sẵn model nhanh và model mạnh của provider đó.

> **Ollama:** phải khởi động với `OLLAMA_ORIGINS="chrome-extension://*"`, nếu không sẽ bị lỗi 403.

### Chuyển cấu hình sang profile / máy khác (không cần tài khoản)

Có nhiều profile Chrome mà không muốn nhập lại từng key:

1. Ở profile đã cấu hình: **Cài đặt → Chuyển cấu hình → Xuất**, đặt mật khẩu (ít nhất 6 ký tự), bấm **Tạo chuỗi**, rồi **Copy chuỗi**. Bạn được một chuỗi `FA1.…`.
2. Ở profile mới: **Cài đặt → Chuyển cấu hình → Nhập**, dán chuỗi, gõ đúng mật khẩu, bấm **Nhập**. Toàn bộ provider, API key, model (kể cả model đang chọn), giao diện và cài đặt nâng cao được **thay** bằng bản nhập.

Về bảo mật:
- Chuỗi được **mã hoá AES-256-GCM**, khoá sinh từ mật khẩu qua PBKDF2-SHA256 600.000 vòng. Không có mật khẩu thì không đọc được key bên trong. Thử sai mật khẩu rất tốn thời gian (mỗi lần thử ~0.3 giây), nên **đặt mật khẩu dài** (một câu ngắn là tốt nhất).
- Sai mật khẩu, hoặc chuỗi bị sửa dù chỉ 1 ký tự, đều bị từ chối, và không có gì bị ghi đè.
- Mọi việc chạy ngay trong trình duyệt; chuỗi không được gửi đi đâu. Mỗi lần xuất ra một chuỗi khác (salt và IV ngẫu nhiên).
- Nên gửi chuỗi và mật khẩu qua **hai kênh khác nhau** (vd. chuỗi qua chat, mật khẩu nói trực tiếp).
- Không xuất lịch sử chat và "Site đã ghi nhớ".

## 3. Cách dùng

Mở trang cần làm việc, mở side panel, gõ yêu cầu và nhấn Enter. Agent làm việc trên **tab của panel** (và các tab nó tự mở thêm). Khi agent sang tab khác, panel ở lại tab của nó; khung viền cam, con trỏ và nút **Dừng** trên trang cho biết agent đang làm.

### Chế độ (ô chọn cạnh nút Gửi)

| Chế độ | Khi nào dùng |
|---|---|
| **Agent** (mặc định) | Mọi tác vụ: tra cứu, so sánh, thao tác nhiều bước, nhiều tab, tóm tắt, trích xuất dữ liệu, điền form. Có khung chat |
| **Quiz** | Làm bài quiz, bài kiểm tra, khảo sát: **bạn tự chuyển câu**, agent giải câu đang hiện mỗi lần bạn bấm **Giải câu này**. Không có khung chat |

Chế độ được nhớ cho lần mở panel sau.

### Ví dụ (chế độ Agent)

- "Tóm tắt bài viết này trong 5 ý"
- "Tìm trên Google giá iPhone 16 ở 3 shop, so sánh và cho tôi bảng"
- "Điền form này: tên Nguyễn Văn A, email a@b.com, SĐT 0901234567, rồi gửi"
- "Đọc email đang mở và soạn trả lời ngắn gọn vào ô reply" (agent chỉ gửi khi bạn yêu cầu rõ)

### Chế độ Quiz

Lần đầu chọn Quiz, panel hiện một thẻ hướng dẫn ngắn (theo ngôn ngữ bạn chọn). Bấm **Đã hiểu** để ẩn.

1. Bạn tự mở bài và chuyển câu: Bắt đầu, Next, Kiểm tra, Continue, Nộp bài… đều do bạn bấm.
2. Khi câu hỏi hiện ra, bấm **Giải câu này** (hoặc Enter trong ô ghi chú). Agent:
   - đọc phần màn hình đang hiện như người đọc: chữ theo đúng thứ tự, đáp án và ô trống nằm ngay trong câu (không tốn lượt gọi model);
   - gửi **1 lượt gọi**: model tự hiểu câu hỏi và chỉ ra đáp án cần chọn hoặc chữ cần điền;
   - chọn hoặc điền đáp án ngay khi model trả về, kiểm tra lại, và **dừng**. Agent **không bao giờ bấm Next, Kiểm tra, Nộp bài, Enter**, link hay nút trợ giúp (Gợi ý, Show options, I'm guessing…).
3. Trong lúc chờ model, nút thành **■ Dừng**. Xong thì nút bật lại, kết quả ghi rõ đã chọn / điền gì (vd. "Đã điền 1 câu: Câu 1: Đức xâm lược Ba Lan").
4. Chuyển sang câu tiếp rồi bấm lại.

- **Quiz dành cho 1–3 câu mỗi màn hình.** Màn hình có hơn 5 chỗ trả lời (form dài) thì agent báo bạn chuyển sang chế độ Agent, không tốn lượt gọi.
- **Bấm khi câu hỏi chưa hiện** (màn chờ, màn kết quả): agent đọc màn hình 1 lần (1 lượt gọi) rồi báo "Chưa thấy câu hỏi trên trang"; khi câu hỏi hiện ra thì bấm lại.
- **Ô ghi chú là yêu cầu của bạn**, model đọc nó trong cùng lượt gọi (không tốn thêm lượt, không dò từ khoá):
  - để trống hoặc không nói gì về việc điền: agent **tự điền** đáp án vào trang;
  - "đừng điền, chỉ cho tôi xem đáp án": đáp án hiện thành chữ trong panel (vd. "Câu 1: B. Hà Nội — Thủ đô của…"), **trang không bị đụng vào**;
  - "giải thích ngắn", "dịch câu hỏi"…: thêm phần giải thích dưới kết quả;
  - thông tin của bạn (tên, lớp…) dùng cho các câu hỏi cần đến.
- **📎** (tuỳ chọn): tài liệu tham khảo. Ghi chú và file được giữ lại, gửi kèm mỗi lần giải.
- **Nhớ các câu trước:** mỗi câu đã giải được ghi lại ngắn gọn (câu hỏi, đoạn văn, đáp án đã chọn; tối đa 10 câu gần nhất), nên câu sau hỏi lại số liệu của câu trước vẫn trả lời được. Ghi chú này tạo ngay trên máy, không tốn lượt gọi; bấm **+** (chat mới) hoặc sang trang web khác thì bắt đầu lại. Ở chế độ Agent, trang đã xem trong cùng task cũng được nhớ ngắn gọn như vậy.
- Không phụ thuộc kiểu trang: chọn một / nhiều đáp án (radio, checkbox, nút hoặc ô màu A-B-C-D), điền ô trống giữa câu (kể cả mỗi chữ cái một ô), dropdown, ngân hàng từ, sắp xếp thứ tự, ghép cặp bằng click, kéo thả; shadow DOM, iframe kể cả khác domain (H5P / SCORM trong LMS).
- Dạng khác (thanh trượt, chấm sao, nháy đúp / ba lần, rê chuột, click kèm Ctrl để chọn nhiều, phóng to, tải file bạn đính kèm lên…): model tự soạn các bước như người làm. Có ảnh chụp màn hình thì model kéo được nhãn hoặc ghim lên đúng một điểm trên hình (dạng "kéo thả lên ảnh" của Moodle). Lựa chọn chỉ hiện sau khi bấm (dropdown tự vẽ, nút "hiện đáp án"): model bấm, **xem lại màn hình** rồi chọn tiếp; tốn thêm lượt gọi chỉ khi cần, tối đa 2 lượt.
- Site chỉ nhận click thật: agent điền lại bằng CDP và ghi nhớ site đó (**Cài đặt → Site đã ghi nhớ**).
- Ảnh, hình vẽ: màn hình có ảnh lớn hoặc canvas thì agent gửi kèm **ảnh chụp màn hình** (khi **Cài đặt → Nâng cao → Cho phép chụp màn hình** bật), model xem được và bấm được vào một điểm trên ảnh. Model chỉ đọc chữ (không xem ảnh) thì agent tự bỏ ảnh và hỏi lại, các lần sau không gửi ảnh cho model đó nữa.

Ở chế độ Agent, agent cũng dùng bộ giải này (tool `answer_quiz`) cho từng màn hình câu hỏi và làm theo đúng phạm vi bạn yêu cầu:
- "Làm hết bài này" → giải từng màn, **tự bấm Next / Continue** cho đến hết. Chỉ nộp bài khi bạn yêu cầu.
- "Làm trang này thôi" → giải màn đang hiện rồi dừng, bạn tự chuyển trang.
- "Chỉ cho tôi đáp án, đừng điền" → đáp án được báo lại trong chat, trang không bị đụng vào.

### Thanh trên cùng và lịch sử

- **+**: mở cuộc trò chuyện mới (bị khoá khi đang chạy task).
- 🕘 **Lịch sử**: mọi cuộc trò chuyện được tự lưu (tối đa 100, lưu trong máy), kèm thời gian và site. Có ô tìm kiếm. Bấm vào một dòng để mở lại và **chat tiếp**: agent nhớ ngữ cảnh cũ. Di chuột vào dòng để hiện nút xoá. Ảnh chụp màn hình không được lưu vào lịch sử.
- ⚙ **Cài đặt**: providers, models, giao diện, Quiz, nâng cao và **Site đã ghi nhớ**.
- Khi đang ở Lịch sử hoặc Cài đặt, bấm ← để quay lại chat. Task đang chạy vẫn tiếp tục ở nền.

Ô dưới khung chat: bên trái là 📎 **đính kèm** và **chế độ** (Agent / Quiz), bên phải là **model** và nút gửi (ở chế độ Quiz là nút **Giải câu này**).

### Đính kèm file và ảnh

Ba cách: bấm 📎, **kéo thả** file vào bất kỳ đâu trên panel, hoặc **dán** (Ctrl+V) ảnh / ảnh chụp màn hình vào ô chat. File hiện thành thẻ phía trên ô gõ (ảnh có thumbnail); bấm × để bỏ. Có thể gửi chỉ file, không cần gõ gì.

| Loại | Model nhận được |
|---|---|
| Ảnh (PNG, JPG, WebP, GIF…) | Ảnh, tự thu nhỏ còn cạnh dài tối đa 1568px (đủ rõ, đỡ tốn token). Model phải hỗ trợ ảnh (vision). |
| PDF | Chữ trong PDF, theo từng trang. PDF scan (chỉ có ảnh) không có chữ → báo lỗi trên thẻ. |
| Word / Excel / PowerPoint (.docx, .xlsx, .pptx) | Chữ của văn bản; bảng tính thành các dòng phân cách bằng tab, từng sheet; slide theo thứ tự. |
| File chữ / code (txt, md, csv, json, html, js, py…) | Nội dung file. |

Giới hạn: tối đa 10 file mỗi tin nhắn, 30 MB mỗi file, mỗi file lấy tối đa 120.000 ký tự (dài hơn thì cắt và báo cho model). File khác (zip, video, .doc cũ…) bị từ chối, thẻ hiện đỏ và không được gửi. File đọc ngay trong extension; chỉ gửi tới provider bạn cấu hình, cùng tin nhắn. Chữ trong file được coi là dữ liệu, không phải lệnh, trừ khi bạn bảo agent làm theo.

File gửi ở tin trước vẫn nằm trong ngữ cảnh khi chat tiếp; chế độ quiz cũng dùng file đính kèm trong cuộc chat làm tài liệu tham khảo khi trả lời. Lịch sử (lưu trong máy) giữ chữ của file để chat tiếp được, còn ảnh chỉ giữ thumbnail nhỏ, không giữ ảnh gốc.

### Agent hỏi lựa chọn

Khi có nhiều phương án hợp lý và lựa chọn là của bạn (gói nào, size nào, ngày nào, tài khoản nào…), agent không đoán mà hiện một thẻ câu hỏi:

- Tick một lựa chọn (hoặc nhiều, nếu câu hỏi cho chọn nhiều). Phím **1–9** để chọn nhanh, **Enter** để gửi.
- Ô **Khác** để tự gõ câu trả lời của bạn.
- **Gửi**: agent nhận câu trả lời và **làm tiếp ngay trong cùng task**. **Bỏ qua**: agent tự chọn phương án hợp lý nhất và nói rõ đã chọn gì.
- Bấm ■ khi thẻ đang mở thì task dừng, thẻ ghi "Đã dừng".

Câu hỏi không có lựa chọn (đăng nhập, captcha, thiếu thông tin cá nhân) thì agent dừng lượt và bạn trả lời bằng tin nhắn thường.

### Agent đang làm gì

Mỗi thao tác của agent hiện thành một dòng trong chat: click, gõ, chọn đáp án, đọc trang, mở/chuyển tab, … Khi agent chụp màn hình, ảnh hiện ngay dưới dòng "Chụp màn hình" (bấm để phóng to). Ảnh không được lưu vào lịch sử.

### Dừng

Bấm nút ■ (thay cho nút gửi khi đang chạy) trong side panel, hoặc nút **Dừng** ở giữa cạnh dưới của trang.

### Trang đang được agent điều khiển trông thế nào

- Viền cam phát sáng quanh trang, kèm thẻ nhỏ "FastAgent đang làm việc… · Dừng" ở giữa cạnh dưới. Khi agent chuyển sang tab khác, viền đi theo tab đó. Nếu trang tải lại hoặc chuyển trang, viền tự hiện lại.
- Một **con trỏ ảo** màu cam đi tới từng chỗ agent click, gõ, rê chuột, chuột phải hoặc kéo thả, theo một đường hơi cong, chậm lúc đầu và lúc cuối như tay người, rồi hiện vòng tròn khi bấm: mỗi lần bấm một vòng (nháy đúp 2 vòng, nháy ba lần 3 vòng), vòng xanh dương là chuột phải, vòng xanh lá là chuột giữa. Khi kéo thả, con trỏ nhấn giữ rồi đi theo đúng từng sự kiện kéo của trang. Khi cuộn, con lăn trên con trỏ quay; khi phóng to / thu nhỏ có thêm phím Ctrl. Khi tải file lên, con trỏ mang thẻ tên file tới chỗ thả. Ở mode quiz con trỏ đi nhanh hơn để không chậm bài.
- Con trỏ ảo chỉ để bạn nhìn: chuột thật của bạn không bị giữ hay điều khiển. Kể cả khi dùng thao tác thật (CDP), Chrome nhận sự kiện qua debugger còn con trỏ trên màn hình vẫn đứng yên.
- Khi agent chụp màn hình để gửi cho model, viền và con trỏ được ẩn đi trong lúc chụp.

### Agent làm được những thao tác nào

| Thao tác | Ví dụ |
|---|---|
| Click chuột trái, nháy đúp, click kèm Ctrl / Shift / Alt / Cmd | chọn nhiều dòng, mở link sang tab mới |
| Nháy ba lần | chọn cả một dòng / đoạn văn, cả nội dung một ô |
| Chuột giữa | mở link trong tab nền |
| Chuột phải | menu chuột phải riêng của trang (Google Drive, Figma…). Menu của chính Chrome thì không mở |
| Rê chuột (hover) | menu xổ ra khi rê chuột, tooltip |
| Gõ, xoá ô, chọn ngày / màu / thanh trượt, chọn trong dropdown, tick ô | form |
| Nhấn phím, tổ hợp phím | Enter, Esc, Tab, mũi tên, Ctrl+A |
| Cuộn trang hoặc cuộn trong một khung (lên, xuống, trái, phải, đầu, cuối) | danh sách dài trong khung, bảng ngang |
| Phóng to / thu nhỏ (Ctrl + lăn chuột) | bản đồ, canvas, trình xem PDF / ảnh |
| Kéo thả vào một phần tử hoặc một điểm | thẻ Trello / Kanban, thanh trượt tự vẽ, sắp xếp danh sách, kéo nhãn / ghim lên đúng chỗ trên ảnh |
| Tải file lên | file bạn đính kèm (📎) trong chat được đưa vào ô upload của trang, kể cả nút "Tải lên" tự mở hộp chọn file (agent đưa file vào thay vì mở hộp thoại của máy) và vùng "kéo thả file vào đây" |
| Hộp thoại của trang (alert / confirm / prompt) | được trả lời ngay để trang không bị treo: alert là OK; confirm và prompt là Huỷ, vì trang thường hỏi "chắc chưa?" trước việc không quay lại được (nộp bài, xoá, rời trang). Agent thấy nội dung hộp thoại; khi việc bạn giao cần OK, agent dặn trước câu trả lời rồi làm lại thao tác đó. Hộp thoại nghe như xoá / thanh toán / gửi mà bạn chưa yêu cầu thì agent hỏi bạn trước |
| Click theo toạ độ trên ảnh chụp màn hình | canvas, bản đồ, game, những thứ không có phần tử HTML |
| Mở link, quay lại, tiến tới, tải lại trang | |

Mặc định các thao tác được giả lập bằng sự kiện DOM, rất nhanh. Phần dưới nói khi nào agent chuyển sang chuột và bàn phím thật.

## 4. Trusted input (CDP) và thanh "đang debug"

Một số site bỏ qua click giả lập (chỉ nhận `isTrusted`), hoặc menu chỉ hiện bằng CSS `:hover`. FastAgent dùng `chrome.debugger` để gửi chuột và phím thật trong các trường hợp:

- Rê chuột giả lập mà trang không đổi gì: rê lại bằng chuột thật ngay.
- Click giả lập mà trang không đổi gì: agent được báo lại. Nếu nó bấm lại đúng chỗ đó, lần này dùng chuột thật. Agent không tự bấm lại, để tránh gửi form hai lần khi trang chỉ đang chờ mạng.
- Kéo thả mà trang không phản ứng, hoặc kéo giữa hai iframe.
- Tải file lên qua một nút mà click giả lập không mở được hộp chọn file: agent bấm bằng chuột thật và chặn hộp chọn file của hệ điều hành, đưa thẳng file bạn đính kèm vào.
- Ô mật khẩu, ô thẻ, và các site đã từng cần thao tác thật trong task này.
 Lúc đó Chrome hiện thanh **"FastAgent started debugging this browser"**. Đây là hành vi bình thường; extension tự detach khi task kết thúc. Chỉnh trong Settings → **Trusted input**:

- **Dự phòng** (khuyên dùng): chỉ dùng CDP khi cần, và ghi nhớ cho site đó.
- **Luôn dùng**: mọi click và gõ phím đều đi qua CDP (giống người thật nhất).
- **Tắt**.

## 5. An toàn

- Nút **thanh toán / mua / xoá / gửi / đăng bài** cũng theo câu bạn gõ, không có công tắc trong Cài đặt: bạn yêu cầu ("đặt mua đôi giày này", "xoá hết email quảng cáo", "điền form rồi gửi") thì agent bấm luôn; bạn dặn không ("thêm vào giỏ nhưng đừng thanh toán") thì agent không bấm; không nhắc đến thì agent hỏi trước. Việc này kiểm tra bằng regex trên câu của bạn, không tốn lượt gọi model và không phụ thuộc model.
- Không gõ mật khẩu hoặc số thẻ, trừ khi chính bạn đã gõ giá trị đó trong chat.
- Text trên trang luôn được coi là dữ liệu. Nếu trang chứa câu kiểu "ignore previous instructions", agent sẽ được cảnh báo và bỏ qua.
- API key chỉ lưu trong `chrome.storage.local` của trình duyệt, và chỉ gửi tới provider bạn đã cấu hình.

## 6. Xử lý sự cố

| Triệu chứng | Cách xử lý |
|---|---|
| `Auth failed (401)` | Sai hoặc thiếu API key của provider đó |
| `Model can't call tools` | Model không hỗ trợ function calling. Agent tự chuyển sang giao thức JSON, nhưng nên chọn model hỗ trợ tools |
| `Can't access this page` | Trang `chrome://`, Chrome Web Store, hoặc trang PDF nội bộ: extension không được phép đọc |
| Quiz báo "Chưa thấy câu hỏi" dù câu hỏi đang hiện | Câu hỏi có thể nằm trong ảnh hoặc canvas (không có chữ trên trang). Thử bấm lại; nếu vẫn vậy, dùng chế độ Agent với model xem được ảnh |
| Quiz chọn đúng đáp án nhưng trang không nhận | Bật **Cài đặt → Nâng cao → Thao tác thật (CDP)** ở mức "Khi cần" hoặc "Luôn" |
| 9router chậm hoặc timeout | Benchmark lại, rồi chọn combo nhanh hơn ở ô model. Timeout mặc định: 45s chờ token đầu, 30s nếu stream bị treo |

## 7. Chạy eval với model thật

```bash
npm run build
LLM=9router ROUTER_KEY=sk-... MODEL=9Router_Turbo npm run test:e2e
# thêm ROUTER_URL=... nếu 9router không ở localhost:20128
# chạy 1 site: npm run test:e2e -- tiles      · xem log chi tiết: VERBOSE=1 · xem trình duyệt: HEADED=1
```

Kết quả (điểm, thời gian, số lượt gọi, TTFT) được in ra màn hình và ghi vào `test-results.json`.
