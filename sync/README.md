# OCB Quick Feed — GitHub Actions Drive snapshot

Nguồn: [thư mục Google Drive](https://drive.google.com/drive/folders/1hW81cCvQUV0xPxGCXAjIQ_tRuc-DgIzm).

## Lịch và phạm vi

- Workflow: `.github/workflows/drive-sync.yml`.
- Lịch cron: `1 17 * * *` UTC = 00:01 ngày kế tiếp, giờ Việt Nam (UTC+7). GitHub Actions có thể khởi chạy trễ; đây không phải SLA chính xác tới phút.
- Bản tin đang lưu trong repo private. Lịch ChatGPT đã tắt; workflow không gọi ChatGPT, Microsoft Graph hay Microsoft API key.
- Mặc định lịch được bảo vệ bằng biến `DRIVE_SYNC_ENABLED`: chỉ chạy tự động khi owner đặt biến thành `true` và repository vẫn private.
- Manual Run workflow mặc định dry-run; chọn apply nếu muốn commit dữ liệu mới.
- Workflow chỉ đồng bộ catalog và asset trong GitHub. **Không tự deploy vào ChatGPT Site hiện tại**; hosting và GitHub chưa nối CI/CD. Live Site giữ dữ liệu lần publish cuối. Chỉ kết nối tự động khi có quyền deploy độc lập được xác thực phù hợp.

## Cấu hình một lần trước khi chạy

1. Dùng tài khoản Google được phép quản lý dữ liệu nguồn: bật Google Drive API trong một Google Cloud project của anh và tạo service account chuyên dụng. Cấp Viewer **chỉ cho đúng thư mục nguồn** nếu chính sách OCB/Google Workspace cho phép. Không chuyển folder thành public.
2. Đặt JSON credential của service account vào **Settings → Secrets and variables → Actions → New repository secret** với tên `GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON`. Không commit JSON key, OAuth token hoặc private key vào repo.
3. Vào Actions → OCB Drive snapshot → Run workflow, giữ apply bỏ chọn để thử xác minh quyền/đọc/convert. Chỉ bật apply sau khi dry-run thành công.
4. Khi muốn tự chạy hằng ngày, đặt repository **Actions variable** `DRIVE_SYNC_ENABLED=true`. Điều kiện workflow bỏ qua nếu chưa bật. Cho phép GitHub Actions ghi contents vào repo nếu chính sách hiện tại chặn commit. Repo luôn Private — không xuất bản dữ liệu nội bộ.
5. Để tạm dừng, đổi variable thành `false` hoặc tắt workflow trong Actions UI.

Nếu nhà quản trị không cho phép service account đọc tài liệu, dừng lại và xin cấp quyền đúng quy trình; không khai thác URL public/phỏng đoán hoặc né chính sách bảo mật. Tạo service account/key và chia sẻ nguồn do owner thực hiện; workflow chưa được cấp credential sẵn.

## Xử lý và an toàn dữ liệu

`scripts/github_drive_sync.py` đọc Drive API với scope read-only, duyệt tree/pagination, bỏ qua shortcut ra ngoài folder, đối chiếu file ID và modifiedTime, chỉ tải file PDF/JPG/PNG/WebP mới/đổi. Ảnh hiện tại và metadata duyệt được giữ nguyên; nếu thay đổi, render toàn bộ trang, đặt trạng thái Cần rà soát, không tự suy diễn chính sách. Upload tối đa 25 MB/tệp; sai dữ liệu, scan thiếu hoặc lỗi tải/render dừng job và không tạo commit. Chỉ dùng link webViewLink thật của Drive.

Sau khi xác nhận tất cả file, cập nhật `dist/stories.json`, `dist/assets/`, `sync/state.json`. Không có thay đổi thì không tạo commit. Commit dùng GitHub bot, không force-push. Nếu owner chỉnh code đồng thời và push bị từ chối, chạy lại trên main mới.

## Site riêng (legacy/manual)

`scripts/drive_sync.py` và `worker/index.js` vẫn chứa writer R2 được triển khai ở V3 để giữ website hiện tại hoạt động. Chức năng này không được gọi bởi GitHub Action, vì Site service access thuộc platform và chưa có credential CI/CD dài hạn. Nếu cần cập nhật bằng tay, dùng access token ngắn hạn hợp lệ tại đúng Site và truyền qua stdin; không lưu trong repo.

## Local verification

- `python -m pip install -r sync/requirements.txt`
- `python scripts/github_drive_sync.py` để dry-run (cần secret riêng trong môi trường).
- `python scripts/github_drive_sync.py --apply` để tạo snapshot local sau khi xác minh.
- `npm run build && npm test && node scripts/test-worker.mjs` kiểm tra UI/Worker.
