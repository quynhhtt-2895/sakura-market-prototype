# Danh sách màn hình / tính năng bản chốt – LAB-2 Product A

Đối chiếu với danh sách màn hình (SCR-01..33) và tính năng (FT-01..56) của LAB-1. FT-56 được bổ sung vào LAB-1 ngày 27/12/2026, sau khi prototype đã dựng xong. Prototype tập trung vào luồng chính hằng ngày: **lô hàng → giao dịch 相対 (≈90%) / せり → giao hàng → đối soát, khóa ngày → kế toán, 奨励金**, cùng các quy tắc dễ sai nhất.

Tổng quan: dựng **25/33 màn hình**, làm **38/56 tính năng** (trong đó 10 tính năng mới làm phần lõi, xem mục 1.2), **18 tính năng ngoài phạm vi** (mục 2).

## 1. Màn hình đã dựng (25/33)

| SCR | Màn hình | Đường dẫn | FT | Quy tắc / hành vi chính |
|---|---|---|---|---|
| SCR-01 | Đăng nhập | `/login` | FT-01 | Tài khoản bị khóa không vào được và không đọc được dữ liệu; chưa đăng nhập thì mọi trang và API bị chặn; không tự đăng ký tài khoản |
| SCR-02 | Dashboard | `/` | FT-27, FT-08 | KPI trong ngày, tỷ trọng 相対, cảnh báo tư cách |
| SCR-03 | Danh sách người tham gia | `/participants` | FT-05 | Lọc theo loại, trạng thái tư cách, và theo “được phép giao dịch hôm nay” |
| SCR-04 | Chi tiết / đăng ký người tham gia | `/participants/[id]`; form đăng ký trên `/participants` | FT-05, FT-06, FT-09 | Đúng loại căn cứ theo loại người tham gia (許可 cho 仲卸, 承認 cho 売買参加者); chuyển trạng thái theo FIG-010, bắt buộc lý do; tư cách đã hết hạn chỉ gia hạn được qua EXPIRED → REVIEW → ACTIVE; mã trùng bị từ chối |
| SCR-05 | Cảnh báo sắp hết hạn | gộp vào `/` | FT-08 | Hết hạn hoặc còn ≤ 30 ngày |
| SCR-06, 07 | Tiếp nhận lô, danh sách lô | `/lots` | FT-11, FT-15 | Mã lô tự sinh theo ngày; ngày đã khóa không nhận thêm lô |
| SCR-08, 09 | Chi tiết lô, ghi thẩm định | `/lots/[id]` | FT-12..15 | 目利き do người nhập, không tự chấm; chỉ công bố lô đã thẩm định |
| SCR-10 | Nhập & xác nhận 相対 | `/trades/new` | FT-16, FT-17, FT-07 | BR-PERM-01 (kiểm tư cách tại thời điểm xác nhận), BR-LOT-02 (không bán vượt số lượng); 卸売業者 không thể là người mua |
| SCR-11 | Danh sách giao dịch | `/trades` | FT-20 | |
| SCR-12 | Chi tiết giao dịch | `/trades/[id]` | FT-18, FT-19, FT-22, FT-31 | Hủy bắt buộc lý do, hoàn số lượng; không hủy khi đã giao; hiện giá trị hiện tại sau các phiếu điều chỉnh đã duyệt |
| SCR-13 | Ghi kết quả せり | `/seri` | FT-21, FT-07 | Chỉ ghi kết quả cuối, không OCR |
| SCR-14, 15 | Yêu cầu / phê duyệt điều chỉnh | `/trades/[id]`, `/adjustments` | FT-23, FT-24 | Người duyệt ≠ người lập; từ chối và yêu cầu bổ sung bắt buộc ghi chú; người lập bổ sung thì phiếu quay lại chờ duyệt; duyệt thì sinh bản ghi chênh lệch tính từ giá trị hiện tại, không ghi đè giao dịch gốc; tăng số lượng không được vượt quá lô (BR-LOT-02); ngày nghiệp vụ hiện tại đã khóa thì chưa duyệt được |
| SCR-16, 17 | Theo dõi / ghi nhận giao hàng | `/deliveries`, `/trades/[id]` | FT-27..30 | Giao nhiều lần; ngoại lệ bắt buộc lý do; hàng trả lại được trừ khỏi số đã giao; BR-DEL-03 chỉ hoàn tất khi số đã giao bằng số lượng quyết toán; đổi số lượng hoặc có hàng trả lại sau khi hoàn tất thì mở lại giao hàng; danh sách hiện tối đa 300 dòng và báo rõ khi bị cắt |
| SCR-18, 19 | Đối soát ngày, khóa / mở khóa ngày | `/settlement` | FT-32, FT-33, FT-25 | Không khóa khi còn giao dịch chờ, không khóa trước ngày ở tương lai; BR-CLOSE-01 chặn sửa ngày đã khóa và ghi nhật ký; mở khóa bắt buộc lý do; mở ngày nghiệp vụ kế tiếp chỉ sau khi khóa ngày hiện tại |
| SCR-22, 23 | Biểu phí: soạn / duyệt / rollback | `/rules` | FT-35 | GOV-RULE-01: maker ≠ checker, tối đa 4 lần duyệt/năm (tính cả bản đã rollback), ngày hiệu lực còn ở tương lai cả khi soạn và khi duyệt (không duyệt hồi tố); rollback bắt buộc lý do và chỉ cho phiên bản chưa đến ngày hiệu lực |
| SCR-24 | Tính 完納奨励金 | `/incentives` | FT-36..38 | BR-INC-01: floor(giá trị × tỷ lệ × 110/100); trễ hạn hoặc chưa trả thì 0; điều chỉnh kỳ trước thành dòng chênh lệch ở kỳ sau, tính theo biểu phí của kỳ gốc; có bảng test vector và kiểm tra phiên bản hiệu lực tại đúng ngày biên |
| SCR-26 | Xuất dữ liệu kế toán | nút trên `/settlement` | FT-45 | Chỉ vai trò Đối soát, chỉ xuất ngày đã khóa (kiểm ở API) |
| SCR-27 | Tra cứu nhật ký kiểm toán | `/audit` | FT-47, FT-46 | Nhật ký chỉ do hàm trong DB ghi; không sửa, không xóa qua ứng dụng |
| SCR-30 | Tài khoản & vai trò | `/admin/users` | FT-03, FT-04 | Chỉ SYS-ADMIN; không tự đổi quyền của mình; tài khoản mới mặc định bị khóa |

Nút thao tác chỉ hiện với vai trò được phép; trên hầu hết màn hình, vai trò khác thấy dòng “Chỉ xem” kèm tên vai trò có quyền. Hầu hết quy tắc được kiểm trong DB; ba việc do tầng ứng dụng làm: chặn khi chưa đăng nhập, điều kiện xuất CSV, cảnh báo sắp hết hạn trên dashboard. Quyền thật vẫn do DB kiểm tra (`require_role` trong từng hàm), danh mục thao tác ở `src/lib/business-actions.ts`.

### 1.1 Tính năng không có màn hình riêng

| FT | Tính năng | Cách làm trong prototype |
|---|---|---|
| FT-25 | Chặn sửa trực tiếp ngày đã khóa | Trigger trên bảng giao dịch và lô (BR-CLOSE-01). Lần sửa bị chặn được ghi vào nhật ký, hiện trong lịch sử của chính giao dịch / lô đó |
| FT-46 | Ghi audit nghiệp vụ | Mọi hàm ghi dữ liệu đều ghi `audit_log`: người, thời điểm, trước/sau, lý do |
| FT-51 | Phát hiện trùng khóa nghiệp vụ | Mã lô và mã giao dịch do hệ thống cấp theo ngày (có khóa chống cấp trùng khi nhập đồng thời); mã người tham gia trùng bị từ chối kèm thông báo rõ |

### 1.2 Tính năng mới làm phần lõi

| FT | Đã làm | Chưa làm |
|---|---|---|
| FT-01 | Đăng nhập email/mật khẩu, vai trò theo tài khoản, chặn tài khoản bị khóa | Khóa tạm sau nhiều lần sai, log hành vi bất thường, cấu hình timeout phiên (đang dùng mặc định của Supabase) |
| FT-03 | Đổi vai trò, khóa / mở tài khoản, có lưu trước/sau | Tạo tài khoản trên màn hình (tài khoản demo tạo bằng script) |
| FT-08 | Cảnh báo hết hạn hoặc còn ≤ 30 ngày | Cấu hình khoảng cảnh báo |
| FT-14 | Ghi lại kết quả thẩm định trước khi lô vào giao dịch, có lưu trước/sau | Sửa các thuộc tính khác của lô (mặt hàng, chủ hàng, số lượng) |
| FT-15 | 受付 → 下見済 → 公開 → 確定 | Chưa bắt buộc 公開 trước khi giao dịch (lô đã thẩm định là bán được); trạng thái 引渡し完了 của lô chưa được cập nhật khi giao xong |
| FT-18 | 確認待ち → 確定, 取消; 更正 qua phiếu điều chỉnh | Trạng thái 下書き riêng |
| FT-20 | Tìm theo ngày nghiệp vụ, loại, trạng thái | Tìm theo người tham gia, lô, mã giao dịch |
| FT-31 | Chi tiết giao dịch hiện các lần giao; bảng đối soát đếm giao dịch chưa giao xong và ngoại lệ theo người mua | Bấm từ một dòng đối soát để mở danh sách lần giao |
| FT-33 | Khóa ngày; mở khóa bắt buộc lý do, có ghi nhật ký | Người duyệt thứ hai khi mở khóa (xem mục 2) |
| FT-47 | Tìm theo mã đối tượng hoặc email, loại đối tượng, thao tác; 200 bản ghi mới nhất | Tìm theo ngày nghiệp vụ, phân trang |

## 2. Ngoài phạm vi so với LAB-1 và lý do

| LAB-1 | Nội dung | Lý do không làm ở LAB-2 |
|---|---|---|
| FT-02 (SCR-01) | MFA | Supabase hỗ trợ TOTP nhưng cần app xác thực, làm khó giảng viên vào thử. Chỉ dùng email/mật khẩu |
| FT-50, SCR-32 | Hàng đợi offline / đồng bộ | Cần Service Worker và giải quyết xung đột: khối lượng lớn, khó demo trên trình duyệt |
| FT-39..41, SCR-28, 29 | Thông báo in-app, email, retry | Cần dịch vụ gửi mail và job nền. Cảnh báo chỉ hiện trên dashboard |
| FT-34, SCR-20, 21 | Tranh chấp | Luồng phụ, tần suất thấp; ưu tiên luồng chính |
| FT-42..44, SCR-25 | Trung tâm 12 báo cáo | Chỉ làm bảng đối soát ngày và CSV kế toán, hai đầu ra bắt buộc |
| FT-49 | Đính kèm file / ảnh | Cần Supabase Storage và quy tắc quyền truy cập file. Chứng cứ điều chỉnh nhập dạng mô tả |
| FT-10 | Hỗ trợ yêu cầu APPI (tra cứu, xuất, ẩn danh, log truy cập) | Chưa có yêu cầu chi tiết từ khách (đang trong câu hỏi LAB-1) |
| FT-26 | Ma trận phê duyệt nhiều cấp | Dùng một cấp duyệt cố định theo vai trò |
| FT-48, SCR-31 | Master data, lịch chợ | Hàng hóa, đơn vị nhập tự do; ngày nghỉ = Chủ nhật. Riêng việc mở ngày nghiệp vụ kế tiếp đã làm trên `/settlement` |
| FT-52, 53, SCR-33 | Giám sát, backup | Không làm. Log xem trên Vercel / Supabase; gói Free không có backup tự động, dữ liệu demo dựng lại bằng script |
| FT-54, 55 | Công cụ migration dữ liệu cũ | Không có dữ liệu thật để chuyển |
| FT-56 | Ghi nhận ngày thanh toán | Tính năng được thêm vào LAB-1 sau khi prototype hoàn thành. Prototype dùng bảng `payments` nhập sẵn (xem mục 3) |
| SCR-19 (một phần) | Mở khóa ngày có người duyệt thứ hai | Mở khóa đã có, nhưng do một người thuộc vai trò Đối soát thực hiện kèm lý do. LAB-1 giả định cần phê duyệt (câu hỏi Q-09), chờ khách trả lời |
| — | Điều chỉnh làm thay đổi số lượng khả dụng của lô | Phiếu tăng số lượng được kiểm với phần còn lại của lô, nhưng cột “SL khả dụng” của lô không đổi theo phiếu, và phiếu giảm số lượng không trả hàng về lô để bán tiếp |
| — | Chuyển lô chưa bán hết sang ngày kế tiếp | Khi mở ngày nghiệp vụ mới, lô còn hàng của ngày cũ không tự chuyển sang. RFP chưa nêu quy tắc tồn lô qua ngày |

## 3. Phần đã mock và nếu làm thật cần gì

| Phần mock | Hiện trạng trong prototype | Nếu làm thật cần |
|---|---|---|
| Dữ liệu mẫu | Hàm `demo_reset_data()` trong DB sinh 10 người tham gia (có ca hết hạn, tạm dừng, sắp hết hạn), 40 ngày họp chợ, thanh toán 2 tháng. Dữ liệu nằm trong DB, không hard-code trong code. Khôi phục bằng `scripts/reset-demo-data.mjs` | Migration từ hệ thống cũ (FT-54/55), làm sạch mã người tham gia |
| Khôi phục dữ liệu demo | Xóa toàn bộ dữ liệu nghiệp vụ **và cả nhật ký kiểm toán**, rồi nạp lại bộ mẫu. Chỉ gọi được bằng service key | Không có ở môi trường thật: nhật ký kiểm toán không được xóa |
| Tích hợp kế toán | Tải CSV (UTF-8 BOM, batch `ACC-YYYYMMDD`) | Định dạng file và kênh nhận do phía kế toán xác nhận (câu hỏi LAB-1); SFTP hoặc API |
| Thuế trong CSV | Giả định 8% (thực phẩm) | Xác nhận thuế suất và cách làm tròn với khách |
| Hệ số 110/100 trong 奨励金 | Theo đề RFP | Xác nhận đây là thuế hay hệ số riêng |
| Thanh toán của người mua | Bảng `payments` nhập sẵn | Màn hình ghi nhận ngày thanh toán (FT-56), hoặc liên kết dữ liệu ngân hàng / công nợ |
| Tài khoản người dùng | 7 tài khoản demo tạo bằng script; đã tắt tự đăng ký trên Supabase | Quy trình cấp tài khoản, MFA, SSO nếu khách có |
| Ngày nghiệp vụ | Lưu trong DB (bảng `app_settings`), bắt đầu ở 2026-12-25 và không tự chạy theo đồng hồ, để demo ổn định tới hết LAB-6. Chuyển ngày bằng nút “Mở ngày nghiệp vụ kế tiếp” sau khi khóa ngày hiện tại; bỏ qua Chủ nhật | Lịch chợ, giờ chuyển ngày, ai được mở ngày do khách quy định |
| Mở khóa ngày | Một người thuộc vai trò Đối soát mở khóa kèm lý do, có ghi nhật ký | Người duyệt thứ hai, MFA cho thao tác nhạy cảm |
| Ngày hiệu lực của biểu phí | Giả định: biểu phí chỉ đổi từ ngày 1 của tháng, để một kỳ tính thưởng chỉ dùng một phiên bản | Khách xác nhận; nếu được đổi giữa tháng thì cần quy tắc chia kỳ |
| Test vector INC-EDGE-01 | Đề yêu cầu áp dụng đúng phiên bản khi tỷ lệ giao dịch vừa bằng ngưỡng tối thiểu, nhưng không định nghĩa ngưỡng nào. Prototype kiểm tra phần “áp dụng đúng phiên bản hiệu lực” tại đúng ngày biên | Khách định nghĩa ngưỡng tối thiểu |
| Ghi nhận lần sửa bị chặn | Trigger từ chối làm cả giao dịch DB bị hủy, nên dòng nhật ký do tầng API ghi ngay sau đó (chỉ nhận lỗi BR-CLOSE-01, chỉ tài khoản đang hoạt động) | Ghi bằng một transaction riêng trong DB để không phụ thuộc tầng API |
| Nút hủy ở ngày đã khóa | Vẫn hiện kèm cảnh báo, để thử được BR-CLOSE-01 ngay trên màn hình | Ẩn nút, chỉ để lại đường phiếu điều chỉnh |
| Nhật ký kiểm toán của dữ liệu mẫu | Dữ liệu mẫu nạp thẳng, không có audit | Không áp dụng |
| Hạn thanh toán và kỳ tính 奨励金 | Giả định: kỳ tính theo tháng dương lịch, hạn trả là ngày 10 tháng sau, phiên bản biểu phí lấy tại ngày cuối kỳ. Người mua chưa có dòng thanh toán của kỳ thì không ra kết quả | Khách xác nhận kỳ, hạn và nguồn dữ liệu thanh toán (FT-56) |
| Hạng thẩm định | Danh sách A / B / C / Loại bỏ viết sẵn trong màn hình | Master hạng theo mặt hàng (FT-48) |
| Giao hàng của ngày đã khóa | Vẫn ghi lần giao và hoàn tất được, vì giao hàng thường kéo sang ngày sau; chỉ giao dịch và lô bị chặn sửa | Khách xác nhận phạm vi của việc khóa ngày |
| Khóa ngày khi đang có thao tác dở | Khóa ngày chờ thao tác ghi đang chạy xong rồi mới khóa (advisory lock trong DB), chưa thử tải đồng thời | Thử tải với nhiều người nhập cùng lúc |
