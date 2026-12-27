# Trạm Minh Chứng (TMC) — YouthProof

Ứng dụng web quản lý nộp ảnh minh chứng bài Thanh niên theo tuần với **tài khoản riêng cho từng học sinh**, phân quyền **2 cấp (Cán bộ Đoàn và Học sinh)**, kèm **ngày tháng năm sinh** để phân biệt học sinh trùng họ tên, **cảnh báo ảnh trùng (SHA-256)**, **ảnh mẫu chụp đúng**, **biên nhận nộp bài PNG** và **thống kê tổng hợp nhiều đợt**.

## Tính năng chính

- **Cán bộ Đoàn**:
  - Tạo/sửa/khóa/mở lại đợt nộp kèm **ảnh mẫu chụp đúng**, link `/nop/{token}` và mã QR.
  - **Bảng tiến độ** trực quan: sao chép danh sách học sinh thiếu, gắn/thay ảnh trực tiếp, cảnh báo ảnh trùng SHA-256 giữa hai học sinh.
  - **Thống kê tổng hợp**: ma trận theo dõi nhiều tuần, KPI toàn lớp, **Xuất Excel tổng hợp**.
  - **Chi đoàn**: đăng thông báo ghim cho lớp, xử lý yêu cầu xin gia hạn / báo sai thông tin, cập nhật thông tin liên hệ.
  - **Danh sách lớp & tài khoản**: nhập từ Excel, tạo tên đăng nhập mặc định theo mẫu `tên lớp + họ và tên + ngày tháng sinh`, **tạo mật khẩu hàng loạt** (ngẫu nhiên / chung / theo ngày sinh) và **xuất file Excel mật khẩu**, đặt lại mật khẩu, phân vai trò, đánh dấu nghỉ học.
  - **Xuất báo cáo tuần**: file **Excel** 1 sheet (gồm cột `Ngày sinh`) và file **Zip ảnh** đổi tên `{STT}_{HoTen}.jpg`.
  - Vẫn có mục **Bài của tôi** để Cán bộ Đoàn tự nộp bài cá nhân.
- **Học sinh**:
  - Đăng nhập bằng tài khoản riêng (không thể nộp nhầm tên hoặc xem ảnh của bạn khác).
  - Xem **ảnh mẫu**, **đếm ngược hạn nộp**, **tiến độ chung của lớp**, cảnh báo tránh nộp nhầm ảnh cũ của chính mình, nộp/nộp lại thay ảnh hoặc **rút bài trước hạn**.
  - Xem **lịch sử cá nhân**, thống kê hoàn thành, **chuỗi nộp liên tiếp**, huy hiệu và tải **ảnh biên nhận PNG**.
  - Xem thông báo Chi đoàn, danh bạ Cán bộ Đoàn, gửi yêu cầu xin gia hạn hoặc báo sai thông tin và tự đổi mật khẩu.

## Khởi chạy trên máy tính

```bash
npm install
npm run build
npm start
```

Hoặc nhấp đúp file `start.bat` trên Windows.

- Địa chỉ: `http://localhost:3000`
- Tài khoản Cán bộ Đoàn mẫu: `canbodoan` / `123456` (nên đổi mật khẩu ngay sau lần đăng nhập đầu)
- Tên đăng nhập mặc định khi thêm/nhập mới: **`tên lớp + họ và tên + ngày tháng sinh`** (bỏ dấu, viết liền, ví dụ: `11a1lethucuc1405`)

## Triển khai (Publish)

Đây là ứng dụng full-stack **Node.js + Express + SQLite** kèm lưu ảnh trên ổ đĩa (`data/uploads/`). Có thể publish nhanh theo 1 trong 3 cách:

1. **Cloudflare Tunnel (chạy trực tiếp trên máy giáo viên):**
   ```bash
   cloudflared tunnel --url http://localhost:3000
   ```
2. **Render.com (kèm sẵn [render.yaml](render.yaml)):**
   Kết nối repository GitHub này trên Render → chọn Blueprint / Web Service (lưu ý gắn Persistent Disk tại `/app/data` nếu muốn giữ ảnh và SQLite lâu dài qua các lần redeploy).
3. **Docker (kèm sẵn [Dockerfile](Dockerfile)):**
   ```bash
   docker build -t tram-minh-chung .
   docker run -p 3000:3000 -v $(pwd)/data:/app/data tram-minh-chung
   ```
