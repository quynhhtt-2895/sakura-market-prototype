# Quick Report – LAB-2 Product A

## 1. Công cụ / skill AI đã dùng

- **Claude Code trong VS Code** với bộ kit Takumi: đọc gói LAB-1 để chốt phạm vi, sinh schema SQL, hàm nghiệp vụ, API, màn hình, tài liệu (25/12, model Opus); review và sửa lỗi hai vòng (28–29/12, model Fable 5.2), vòng hai dùng ba agent review độc lập cho database, code và tài liệu.
- **Cổng kiểm tra:** `tsc`, `eslint`, `next build`, unit test, smoke test gọi API và DB thật, trình duyệt headless theo 7 vai trò và 3 kích thước màn hình, Supabase CLI (`db push --dry-run`, `db lint`). AI đọc tài liệu Next.js 16 đi kèm package trước khi viết vì bản này đổi nhiều API.

## 2. Chỗ AI sinh sai, cách phát hiện và sửa

| # | AI sinh sai | Phát hiện bằng | Sửa |
|---|---|---|---|
| 1 | Trigger chặn sửa ngày đã khóa ghi audit rồi mới raise lỗi: rollback làm mất luôn dòng audit | Đọc lại code theo từng bước của transaction | Ghi nhật ký ở tầng API sau khi nhận lỗi |
| 2 | Quyền truy cập: ai tự đăng ký cũng nhận được quyền admin; tài khoản chưa kích hoạt đọc được mọi bảng; khóa anon ghi được nhật ký giả | Review bảo mật; gọi thẳng API Supabase như người ngoài | RLS chỉ cho tài khoản hoạt động, thu hồi quyền anon, tắt tự đăng ký |
| 3 | “Hôm nay” lấy theo đồng hồ nên qua nửa đêm demo trống; khóa ngày hiện tại thì demo kẹt | Smoke test trên DB thật; đi hết luồng như người dùng | Ngày nghiệp vụ lưu trong DB, thêm mở khóa và mở ngày kế tiếp |
| 4 | Tiền và số lượng: điều chỉnh lần hai tính theo giá gốc; hàng trả lại không được trừ; phiếu điều chỉnh tăng số lượng vượt quá lô | Viết test cho từng ca rồi mới sửa | Chênh lệch tính từ giá trị hiện tại; kiểm BR-LOT-02 cả khi duyệt phiếu |
| 5 | Rollback biểu phí đang hiệu lực làm kỳ đã tính không chạy lại được; tư cách hết hạn gia hạn thẳng, bỏ qua bước xem xét | Agent review database; test tái hiện | Chỉ rollback bản chưa hiệu lực; gia hạn qua EXPIRED → REVIEW → ACTIVE |
| 6 | Bản sửa lỗi `?next=//trang-khác` của chính AI vẫn hở với `/.//trang-khác` | Agent thứ hai đọc lại và gọi thử hàm | Kiểm tra cả đường dẫn sau khi chuẩn hóa, thêm unit test |
| 7 | Test do AI viết đạt “giả”: chỉ so mã lỗi 400 nên hàm hỏng vẫn PASS; dùng lại dòng nhật ký của lần chạy trước | Agent review code | So cả nội dung thông báo, đếm trước và sau |
| 8 | Giao diện: nút duyệt bị khuất ở 1366px, vai trò không có quyền vẫn thấy nút, tràn ngang trên điện thoại, danh sách giao hàng cắt mất dòng | Trình duyệt headless; agent review | Phiếu dạng thẻ, ẩn nút theo quyền, menu thu gọn, báo khi danh sách bị cắt |
| 9 | Tài liệu lệch với code: ghi 21/33 màn hình (đúng là 25), thiếu FT-25/46/51, sai tên FT-10, ghi yêu cầu Node 20 trong khi test cần 22.18 | Đếm lại từ bảng, đối chiếu LAB-1 và code | Sửa tài liệu |

Bài học: AI viết đúng phần “đường thẳng” nhưng dễ sai ở transaction/rollback, quyền truy cập, thời gian và các bước nối giữa hai trạng thái. Build, lint và test do chính AI viết đều PASS không có nghĩa là đúng: phần lớn lỗi chỉ lộ ra khi đi hết luồng như người dùng, gọi API như người ngoài, đối chiếu lại RFP, và cho một agent khác đọc lại. Cách làm hiệu quả nhất là viết test cho lỗi trước, thấy nó FAIL đúng lý do, rồi mới sửa.

## 3. Số giờ thực tế

| Tuần | Việc | Giờ |
|---|---|---|
| 21–27/12/2026 | Chốt phạm vi từ LAB-1, thiết kế DB và quy tắc; code API và 25 màn hình; tạo Supabase, deploy Vercel, smoke test; viết tài liệu | 1.5 |
| 28/12/2026–03/01/2027 | Hai vòng review và sửa lỗi (DB, API, giao diện, tài liệu); viết thêm test; kiểm thử lại và deploy lại | 4.0 |
| **Tổng** | | **5.5** |

Cách tính: thời gian hoạt động trong log phiên Claude Code (nghỉ trên 20 phút không tính), làm tròn 0,5h; gồm cả thời gian chờ AI sinh code và chạy lệnh.
