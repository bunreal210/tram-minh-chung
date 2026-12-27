# Trạm Minh Chứng (TMC) — YouthProof

Ứng dụng web quản lý nộp ảnh minh chứng bài Thanh niên theo tuần với **tài khoản riêng cho từng học sinh**, phân quyền **2 cấp (Cán bộ Đoàn và Học sinh)**, kèm **ngày tháng năm sinh** phân biệt trùng họ tên, **cảnh báo ảnh trùng (SHA-256)**, **ảnh mẫu chụp đúng**, **biên nhận nộp bài PNG** và **thống kê tổng hợp nhiều đợt**.

## Bản chạy trực tuyến (Cloudflare)

- **URL:** https://tram-minh-chung.pcv-vinhbun.workers.dev
- **Hạ tầng:** 100% Cloudflare Serverless
  - **Workers + Workers Static Assets**: phục vụ giao diện React và API (Hono) trên cùng 1 domain HTTPS.
  - **Cloudflare D1**: `tram-minh-chung-db` (SQLite quản lý trên edge).
  - **Cloudflare R2**: `tram-minh-chung-uploads` (lưu ảnh minh chứng & ảnh mẫu).
  - **Web Crypto (PBKDF2/SHA-256)**, **ExcelJS**, **SheetJS**, **fflate** (nén `.zip`), **qrcode** (SVG).

## Phát triển & triển khai bằng `cf` CLI

```bash
npm install
cf d1 migrations apply 40c2b978-1468-425b-8c9d-fe6d4dc90bc2
npm run dev      # chạy local với Cloudflare Vite plugin
npm run build    # build Worker + static assets
npm run deploy   # deploy lên Cloudflare Workers
```

*(Mã nguồn Node.js + Express + `node:sqlite` cũ vẫn được giữ trong `server/` để dự phòng chạy nội bộ bằng `npm run start:local-node`.)*

## Tài khoản mẫu

- **Cán bộ Đoàn:** `canbodoan` / `123456` *(nên đổi mật khẩu ngay sau lần đăng nhập đầu)*
- **Tên đăng nhập mặc định khi thêm/nhập mới:** `tên lớp + họ và tên + ngày tháng sinh` (bỏ dấu, viết liền, ví dụ: `11a1lethucuc1405`)
