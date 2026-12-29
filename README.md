# 桜水産市場 – Prototype LAB-2 (Product A)

Prototype hệ thống hỗ trợ vận hành chợ bán buôn thủy sản Sakura: người tham gia và tư cách, lô hàng, giao dịch 相対/せり, điều chỉnh có phê duyệt, giao hàng nhiều lần, đối soát và khóa ngày, CSV kế toán, 完納奨励金, nhật ký kiểm toán.

- **URL:** https://sakura-market-green.vercel.app (mở ra sẽ gặp màn hình đăng nhập)
- **Source:** https://github.com/quynhhtt-2895/sakura-market-prototype (bản public, chỉ có mã nguồn, không kèm lịch sử commit của repo phát triển)
- **Supabase project:** https://supabase.com/dashboard/project/gldtefmlaesckgmdltwm (region Tokyo, gói Free; chỉ thành viên project mở được)
- **Stack:** Next.js 16 (App Router, API routes) · Supabase (Postgres + Auth) · Vercel
- **Danh sách màn hình/tính năng bản chốt và phần mock:** [docs/scope.md](docs/scope.md)
- **Quick Report:** [docs/quick-report.md](docs/quick-report.md)
- **Dựng database, khôi phục dữ liệu demo, kiểm thử, bảo mật:** [docs/development.md](docs/development.md)

## Tài khoản demo

Mật khẩu chung không ghi ở đây vì repo public; giảng viên xem trong file `LINK.md` của phần nộp bài LAB-2. Mỗi tài khoản một vai trò, dùng tới hết LAB-6.

| Email | Vai trò | Dùng để thử |
|---|---|---|
| trade@sakura-demo.example.com | Giao dịch | Nhập 相対, ghi せり, xác nhận, hủy, công bố lô, lập phiếu điều chỉnh |
| settlement@sakura-demo.example.com | Đối soát / phê duyệt | Duyệt điều chỉnh, khóa / mở khóa ngày, mở ngày nghiệp vụ kế tiếp, CSV kế toán, duyệt biểu phí, tính 奨励金, đổi trạng thái tư cách |
| intake@sakura-demo.example.com | Tiếp nhận lô | Tạo lô, công bố lô, đăng ký người tham gia |
| judge@sakura-demo.example.com | Thẩm định (目利き) | Ghi kết quả thẩm định |
| delivery@sakura-demo.example.com | Giao hàng | Ghi từng lần giao và ngoại lệ, xác nhận hoàn tất, lập phiếu điều chỉnh |
| ruleadmin@sakura-demo.example.com | Quản trị biểu phí | Tạo phiên bản biểu phí nháp, rollback phiên bản chưa đến ngày hiệu lực |
| admin@sakura-demo.example.com | Quản trị hệ thống | Đổi vai trò, khóa/mở tài khoản, đổi trạng thái tư cách |

Nút thao tác chỉ hiện với vai trò được phép; trên hầu hết màn hình, vai trò khác thấy dòng “Chỉ xem”. Maker-checker cần hai người khác nhau, nên khi thử điều chỉnh hoặc biểu phí hãy đăng nhập lần lượt hai tài khoản. Không tự đăng ký tài khoản mới được (đã tắt trên Supabase).

> **Lỗi không kết nối được DB?** Gói Supabase miễn phí tự tạm dừng project sau khoảng 1 tuần không dùng. Vào Supabase Dashboard → chọn project → bấm **Resume project**, đợi 1–2 phút rồi tải lại trang.

## Chạy local

Cần Node.js 22.18 trở lên.

```bash
npm install
cp .env.local.example .env.local   # điền URL và anon key của project Supabase
npm run dev                        # http://localhost:3000
```

## Dữ liệu mẫu

Dữ liệu nằm trong Supabase, dựng quanh ngày nghiệp vụ 2026-12-25: các ngày từ 23/12 trở về trước đã khóa sổ, ngày 24/12 còn mở và đang giao hàng dở dang, ngày 25/12 có lô chưa thẩm định và một giao dịch chờ xác nhận.

**Ngày nghiệp vụ hiện hành** lưu trong DB và không tự chạy theo đồng hồ, để demo không bị trống khi lịch thực tế trôi qua. Muốn sang ngày mới: tài khoản Giao dịch xác nhận hoặc hủy giao dịch đang chờ → tài khoản Đối soát khóa ngày → “Mở ngày nghiệp vụ kế tiếp”.

Sau khi thử xong có thể đưa dữ liệu về bộ mẫu bằng lệnh trong [docs/development.md](docs/development.md).
