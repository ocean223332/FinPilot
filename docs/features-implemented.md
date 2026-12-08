# Tính năng đã triển khai

Tài liệu này ghi nhận những chức năng có trong code hiện tại của FinPilot. FinPilot là ứng dụng giúp chủ shop online theo dõi lịch thu–chi, dự báo số dư tối đa 56 ngày, thử các phương án nhập hàng, quản lý kho và xem doanh thu. Cập nhật theo code ngày 2026-12-08.

Đặc tả sản phẩm gốc là [finpilot.doc](../../finpilot.doc). Tài liệu đó phân biệt MVP với các module phát triển dự kiến; danh mục mở rộng không đồng nghĩa các chức năng đã có trong phần mềm.

## Chức năng sản phẩm

- Tạo tài khoản, đăng nhập/đăng xuất bằng cookie HttpOnly, xác nhận email, gửi lại email xác nhận và khôi phục mật khẩu.
- Chống dò mật khẩu: nhóm `/api/auth/*` giới hạn 10 yêu cầu/phút mỗi IP (cửa sổ cố định, cấu hình `Auth:RateLimitPermitLimit`), vượt ngưỡng trả 429 ProblemDetails; Identity khóa tài khoản 15 phút sau 5 lần sai mật khẩu.
- Tạo một shop cho mỗi tài khoản; dữ liệu shop được lưu trên PostgreSQL và các API shop yêu cầu đăng nhập.
- Lần đầu vào, màn Lịch thu–chi hướng dẫn 3 bước: số tiền đang có, các khoản thu đều đặn, các khoản chi lớn sắp tới; mỗi bước mở sẵn form phù hợp (khoản thu đặt sẵn lặp hàng tuần), kèm nút xem shop mẫu và nhập file. Khung tự ẩn khi xong cả 3 bước, hoặc khi chủ shop bấm "Ẩn hướng dẫn" sau bước 1.
- Số tiền đang có được hỏi theo lúc đếm (sáng nay trước khi bán, tối nay sau khi đóng cửa, cuối một ngày khác) thay vì "ngày chốt"; form ghi rõ dự báo bắt đầu từ ngày nào.
- Lưu số dư cùng ngày chốt, các khoản thu/chi (nghĩa vụ), những lần thanh toán một phần/toàn phần và trạng thái khoản.
- Xem và cập nhật lịch thu–chi; thanh toán đã ghi được giữ lịch sử, khoản bị loại khỏi danh sách được đánh dấu VOID. Form khoản có nút "Lưu & thêm tiếp" để nhập nhiều khoản liên tiếp, và mục "Lặp lại" (hàng tuần, 2 tuần một lần, hàng tháng) tới một ngày chọn trước: mỗi lần lặp lưu thành một khoản riêng, sửa/xóa riêng được, tối đa 60 khoản một lần lưu.
- Mọi ô ngày hiển thị và nhận dd/mm/yyyy bất kể ngôn ngữ trình duyệt; gõ được `25/12`, `25/12/26`, `25122026`… hoặc mở lịch chọn ngày.
- Dự báo dòng tiền theo ngày trong tối đa 56 ngày, gồm số dư từng ngày, ngày thiếu tiền đầu tiên và mức thiếu; dự báo bắt đầu sau ngày chốt số dư. Câu kết luận nêu khoản chi kéo số dư xuống sâu nhất (kể cả khi nó rơi sau ngày thiếu đầu tiên) và báo khi cuối kỳ vẫn âm, tức chỉ dời ngày là không đủ.
- Tạo và lưu kịch bản mô phỏng (chia đợt, dời, nhập ít hơn, tiền về trễ, thêm khoản nhập, thêm khoản thu như vay hay khách cọc, bỏ một khoản), so sánh với dữ liệu cơ sở; kịch bản không sửa nghĩa vụ thực tế và được đánh dấu cần tính lại khi dữ liệu nền đổi.
- **Gợi ý xử lý thiếu tiền** (màn Dự báo, chỉ hiện khi có ngày thiếu tiền): tối đa 3 phương án như dời, chia đợt, nhập ít hơn một khoản chi, hoặc số tiền cần thêm trước ngày thiếu khi dời không đủ, có thể kèm một điều kiện của chủ shop ("không dời lương"). Gemini đề xuất khi có API key (key riêng chủ shop tự nhập trong app, mã hóa trên server, trình duyệt của chủ shop gọi Gemini; hoặc key chung `Ai:Gemini:ApiKey`, server gọi), nếu không thì dùng quy tắc có sẵn; server kiểm tra từng thay đổi và tính lại bằng engine dự báo. Nút "Mở thành kịch bản" mở trình tạo kịch bản đã điền sẵn; lịch thật không bị sửa. Giới hạn 10 lượt AI/ngày/tài khoản.
- Tải mẫu CSV/XLSX, xem trước file nhập, kiểm tra dữ liệu; sửa trực tiếp hoặc loại từng dòng ngay trong bước xem trước; commit import theo batch và từ chối nhập lại cùng file đã ghi nhận.
- Ghi audit cho thay đổi dữ liệu; màn **Lịch sử thay đổi** đọc audit của shop hiện tại, mới nhất trước, phân trang và lọc theo loại đối tượng/hành động. Bảo vệ các thao tác ghi bằng CSRF và cô lập dữ liệu theo tài khoản/shop.
- **Kho hàng** (không bắt buộc, màn hình ghi rõ dự báo không cần kho hàng): quản lý sản phẩm (tên, mã, đơn vị, giá bán, giá vốn, ngưỡng tồn thấp, lưu trữ); chứng từ nhập hàng, bán hàng, xuất khác và kiểm kê; tồn kho, giá vốn bình quân và giá trị tồn tính từ chứng từ. Chứng từ nhập/bán có tổng tiền > 0 tự tạo khoản chi/thu trong lịch thu–chi theo ngày thu/chi tiền (có thể đánh dấu đã thanh toán); khoản này chỉ sửa được qua chứng từ kho.
- **Doanh thu** (không bắt buộc, tổng hợp từ phiếu bán trong Kho hàng): báo cáo bán hàng theo khoảng ngày, nhóm theo ngày/tuần/tháng, gồm số lượng bán, doanh thu, giá vốn, lãi gộp theo kỳ và theo sản phẩm, cùng tổn thất kho (xuất khác và thiếu khi kiểm kê).
- Trang giới thiệu cho khách chưa đăng nhập ở `/`, chuyển Việt/Anh, có bảng giá các gói.

## API

### Phiên và xác thực

| Method | Đường dẫn | Mô tả |
|---|---|---|
| GET | `/api/csrf` | Cấp token CSRF và cookie antiforgery. Gửi token qua header `X-CSRF-TOKEN` khi gọi API ghi. |
| POST | `/api/auth/register` | Đăng ký Identity; gửi email xác nhận. |
| POST | `/api/auth/login` | Đăng nhập bằng cookie. |
| GET | `/api/auth/me` | Trả email của phiên hiện tại; 401 nếu chưa đăng nhập. |
| POST | `/api/auth/logout` | Đăng xuất, trả 204. |
| GET | `/api/auth/confirmEmail` | Xác nhận email bằng query do Identity cấp. |
| POST | `/api/auth/resendConfirmationEmail` | Gửi lại email xác nhận. |
| POST | `/api/auth/forgotPassword` | Yêu cầu email đặt lại mật khẩu; không tiết lộ email có tài khoản hay không. |
| POST | `/api/auth/resetPassword` | Đặt mật khẩu mới bằng mã khôi phục. |

Các endpoint đăng ký/đăng nhập/xác nhận/gửi lại/đặt lại được Identity cung cấp qua `MapIdentityApi`. `/api/auth/refresh` bị vô hiệu hóa. Các yêu cầu ghi cần CSRF. Toàn bộ `/api/auth/*` chịu giới hạn tần suất theo IP (429 khi vượt).

### Shop, lịch thu–chi và kịch bản

Các đường dẫn dưới đây đều cần đăng nhập và thuộc shop của người dùng hiện tại.

| Method | Đường dẫn | Mô tả |
|---|---|---|
| GET | `/api/shop` | Đọc toàn bộ shop: số dư, nghĩa vụ và thanh toán, kịch bản, lịch sử import cùng phiên bản dữ liệu. |
| POST | `/api/shop` | Tạo shop. Mỗi tài khoản chỉ có một shop. |
| PUT | `/api/shop/balance` | Cập nhật số dư và ngày chốt. |
| GET / PUT / DELETE | `/api/shop/obligations/{id}` | Đọc, tạo/cập nhật hoặc xóa nghĩa vụ. ID là GUID do client tạo; thanh toán cũ được giữ theo quy tắc lịch sử. |
| GET / PUT / DELETE | `/api/shop/scenarios/{id}` | Đọc, tạo/cập nhật hoặc xóa kịch bản. Kịch bản không thay đổi dữ liệu thực tế. |
| POST | `/api/shop/imports` | Ghi batch nghĩa vụ đã xem trước; thao tác nguyên tử, nhận diện file trùng bằng SHA-256. |
| PUT | `/api/shop/data` | Thay toàn bộ dữ liệu shop (dùng cho luồng demo/wipe); có lưu lịch sử và audit. Không xóa kho và các khoản thuộc chứng từ kho. |
| GET | `/api/shop/audit?page=&pageSize=&entityType=&action=` | Lịch sử thay đổi của shop, mới nhất trước; `pageSize` 1–100, mặc định 20. |
| GET | `/api/shop/advice` | AI có bật không và còn bao nhiêu lượt hôm nay. |
| PUT / DELETE | `/api/shop/ai-key` | Lưu (sau khi Google xác nhận) hoặc xóa key Gemini riêng của shop. Key được mã hóa; API chỉ trả gợi ý `…AB12`, key thật chỉ gửi cho chính chủ shop trong `relay` của `POST /api/shop/advice` để trình duyệt gọi Gemini. |
| POST | `/api/shop/advice` | Gợi ý xử lý thiếu tiền `{ note?, ai? }`: phương án dạng `adjustments` của kịch bản, kèm kết quả do engine tính lại. Với key riêng, lần đầu trả `ask-ai` + `relay` để trình duyệt gọi Gemini, lần sau gửi câu trả lời về để kiểm tra. Không ghi dữ liệu. |

Khoản thu–chi thuộc chứng từ kho có trường chỉ đọc `stockDocumentId`; PUT/DELETE khoản này từ lịch trả 409 `stock-document-owned`.

### Kho hàng và doanh thu

| Method | Đường dẫn | Mô tả |
|---|---|---|
| GET | `/api/shop/inventory` | Sản phẩm (kèm tồn, giá vốn bình quân, giá trị tồn) và chứng từ kho. |
| PUT / DELETE | `/api/shop/inventory/products/{id}` | Tạo/cập nhật hoặc xóa sản phẩm. |
| PUT / DELETE | `/api/shop/inventory/documents/{id}` | Tạo/cập nhật hoặc xóa chứng từ `in` (nhập), `sale` (bán), `out` (xuất khác), `count` (kiểm kê). Không cho tồn âm. |
| GET | `/api/shop/inventory/report?from=&to=&group=day\|week\|month` | Báo cáo bán hàng: tổng, theo kỳ, theo sản phẩm và tổn thất kho. |

### Dự báo và nhập file

| Method | Đường dẫn | Mô tả |
|---|---|---|
| POST | `/api/forecast/preview` | Tính dự báo từ payload, không lưu dữ liệu và không yêu cầu đăng nhập. Đầu vào không hợp lệ trả 400. |
| GET | `/api/import/template?format=csv\|xlsx` | Tải mẫu nhập CSV hoặc XLSX. |
| POST | `/api/import/preview` | Nhận multipart field `file`, phân tích và trả kết quả xem trước; hỗ trợ CSV/XLSX, giới hạn file 1 MB. |
| GET | `/api/health` | Health check tiến trình API, trả trạng thái `ok`. |

## Quy tắc và giới hạn hiện tại

- Tiền VND truyền/nhận dưới dạng chuỗi số nguyên; ngày nghiệp vụ định dạng ISO `YYYY-MM-DD`.
- API preview dự báo là stateless; dữ liệu cơ sở được frontend đọc/lưu qua `/api/shop`.
- Import chỉ xử lý CSV/XLSX theo mẫu; chưa có kết nối ngân hàng, sàn thương mại điện tử hay phần mềm kế toán.
- Giới hạn tần suất đăng nhập lưu trong bộ nhớ từng instance API; nếu chạy nhiều instance, mỗi instance đếm riêng.
- Kho hàng tính theo số lượng nguyên và giá vốn bình quân; chưa có nhiều kho, biến thể sản phẩm, mã vạch hay đồng bộ với sàn.
- AI chỉ dùng cho gợi ý xử lý thiếu tiền và chỉ đề xuất: không tự sửa dữ liệu, không tự tính số dư (engine tính). Lượt AI/ngày đếm trong bộ nhớ từng instance API, khởi động lại thì đếm lại. Chưa có OCR, tự thanh toán, dự báo doanh số hay chat với AI.
- Cốt lõi sản phẩm là kiểm tra khả năng chi trả trước khi chốt nhập hàng: nhập lịch thu–chi, xem nguy cơ thiếu tiền, rồi so sánh phương án. Chủ shop tự quyết định.
- Health Score, dashboard lợi nhuận/burn rate đầy đủ, tối ưu/gợi ý nhập tồn kho khi không thiếu tiền, nhắc nợ tự động và tích hợp ngân hàng/POS/kế toán là hướng mở rộng, không phải chức năng đã triển khai.
- Khung 8 tuần/56 ngày là lựa chọn thử nghiệm hiện có, không phải ngưỡng sản phẩm đã được kiểm chứng với khách hàng.
- Dự báo phụ thuộc ngày và số tiền do người dùng nhập; khoản thu dự kiến không được hiểu là tiền khả dụng. Dự báo theo ngày cũng không đảm bảo thanh khoản trong từng thời điểm của ngày.

Chi tiết payload, bảo mật, thiết lập và vận hành xem [README gốc](../README.md); trạng thái roadmap xem [roadmap](roadmap.md). Đặc tả gốc: [finpilot.doc](../../finpilot.doc).
