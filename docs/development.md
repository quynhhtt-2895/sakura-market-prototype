# Ghi chú cho người phát triển

## Dựng database từ đầu (chỉ khi tạo project Supabase mới)

```bash
supabase login
supabase link --project-ref <project-ref>
supabase db push --remote                              # Supabase CLI 3.x; bản cũ hơn: supabase db push
node --env-file=.env.local scripts/seed-demo-users.mjs # tạo 7 tài khoản demo (cần SUPABASE_SERVICE_ROLE_KEY và DEMO_PASSWORD)
```

Sau đó vào Supabase Dashboard → Authentication → tắt “Allow new users to sign up”.

## Khôi phục dữ liệu demo

```bash
node --env-file=.env.local scripts/reset-demo-data.mjs --yes                    # về bộ dữ liệu mẫu, ngày nghiệp vụ 2026-12-25
node --env-file=.env.local scripts/reset-demo-data.mjs --yes --date=2027-01-15  # dựng lại quanh một ngày khác
```

Lệnh này xóa toàn bộ dữ liệu nghiệp vụ của project Supabase trong `.env.local` rồi nạp lại bộ mẫu: người tham gia và tư cách, lô, giao dịch, phiếu điều chỉnh, giao hàng, biểu phí, thanh toán, kết quả 奨励金, ngày nghiệp vụ **và nhật ký kiểm toán**. Người tham gia đã đăng ký thêm và các lần đổi trạng thái tư cách trong lúc demo cũng mất. Tài khoản đăng nhập được giữ nguyên. Cần `SUPABASE_SERVICE_ROLE_KEY`.

## Kiểm thử

```bash
npm test                                                                  # 27 unit test, không cần DB
npm run dev                                                               # ở một cửa sổ khác
node --env-file=.env.local scripts/smoke-test-business-rules.mjs          # 100 kiểm tra qua API và DB thật
node --env-file=.env.local scripts/smoke-test-business-rules.mjs --full   # thêm vòng đời ngày nghiệp vụ (108 kiểm tra), tự khôi phục dữ liệu khi xong
```

- Unit test: danh mục thao tác trong code khớp với hàm và quyền trong migration; đường dẫn quay lại sau đăng nhập không dẫn ra trang ngoài.
- Smoke test: phân quyền, tài khoản bị khóa, BR-PERM-01, BR-LOT-02 (cả qua phiếu điều chỉnh), BR-CLOSE-01, maker-checker, BR-DEL-03, GOV-RULE-01, BR-INC-01, INC-EDGE-02, khóa / mở khóa ngày. Kiểm tra một lần từ chối thì so cả nội dung thông báo, không chỉ mã lỗi. Chạy với production: thêm URL vào sau tên script.
- Smoke test **có ghi dữ liệu thử** (giao dịch giá ¥1.234, phiếu điều chỉnh, lần giao, biểu phí `SMOKE-…`, kết quả 奨励金). Chạy xong hãy khôi phục dữ liệu demo; bản `--full` tự làm việc này.
- Giao diện được kiểm bằng trình duyệt headless (Chrome qua CDP) trong lúc phát triển: nút thao tác theo 7 vai trò, bố cục ở 3 kích thước màn hình, các luồng bấm chính. Script này chưa nằm trong repo.

## Bảo mật

- `SUPABASE_SERVICE_ROLE_KEY` và mật khẩu DB chỉ nằm trong `.env.local` trên máy người phát triển. Không đưa lên Vercel, không commit. Vercel chỉ có URL và anon key.
- Các bảng chỉ đọc được qua RLS, và chỉ với tài khoản đang hoạt động. Mọi thao tác ghi đi qua hàm trong DB, hàm tự kiểm tra vai trò.
- Khi thêm hàm mới trong schema `public`: thu hồi quyền gọi của `public`, `anon`, `authenticated`, rồi chỉ cấp cho `authenticated` những hàm mà API gọi (xem cuối migration `20261228000007_review_fixes.sql` và `20261229000008_second_review_fixes.sql`). Thêm thao tác mới thì khai báo trong `src/lib/business-actions.ts`; unit test sẽ báo nếu code và DB lệch nhau.
- Migration đã chạy trên Supabase thì không sửa nữa; thay đổi tiếp theo viết thành migration mới.

## Cấu trúc

| Thư mục | Nội dung |
|---|---|
| `supabase/migrations/` | Schema, RLS, hàm nghiệp vụ (hầu hết quy tắc nằm trong DB), dữ liệu mẫu |
| `src/app/api/` | API route: đọc qua RLS, ghi qua `POST /api/actions/[action]` gọi hàm DB |
| `src/lib/business-actions.ts` | Danh mục thao tác: tham số và vai trò được phép, dùng cho API và cho việc ẩn/hiện nút |
| `src/app/**/page.tsx` | Các màn hình |
| `src/proxy.ts` | Chặn mọi trang và API khi chưa đăng nhập |
| `scripts/` | Tạo tài khoản demo, khôi phục dữ liệu demo, smoke test |
| `tests/` | Unit test (`npm test`) |
