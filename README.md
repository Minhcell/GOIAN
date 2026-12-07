# Gọi Mã Hóa

App Android nhắn tin, gọi thoại, gọi video, gửi ảnh/file **ẩn danh bằng số ảo**, không cần kết bạn, **không lưu dữ liệu trên bất kỳ máy nào**.

**Tải APK:** https://github.com/Minhcell/GOIAN/releases/latest/download/GoiAn.apk

## Cách dùng
1. Mở app → app tự tạo **số 10 số theo đầu số 4 nhà mạng** (xem trong ⚙️ Cài đặt).
2. Gửi số ảo cho người kia (bấm *Sao chép*).
3. Nhập số ảo của người kia → **Nhắn tin / Gọi / Video**.
4. Xong việc: bấm **⏻ Thoát & xóa** → toàn bộ dữ liệu trong RAM bị xóa, app tắt hẳn.

## Bảo mật
- Tin nhắn, cuộc gọi, file đi **thẳng giữa 2 máy** (WebRTC P2P), mã hóa đầu-cuối DTLS/SRTP.
- Số ảo được tạo từ khóa ECDSA P-256; mỗi kết nối phải ký chứng minh đúng chủ số → không ai mạo danh được số của bạn.
- Tin nhắn/file chỉ nằm trong RAM, không ghi ra bộ nhớ → thoát/gỡ app là mất, công cụ khôi phục dữ liệu không lấy lại được.
- Chặn chụp/quay màn hình, không sao lưu lên Google.
- Tùy chọn: tự xóa tin sau 30 giây–1 giờ (cả 2 máy), thu hồi tin 2 bên, xóa chat 2 bên, tự xóa sạch khi đưa app ra nền, chỉ nhận từ số đã liên lạc.
- Máy chủ tổng đài (PeerJS) chỉ giúp 2 máy tìm nhau; máy chủ chuyển tiếp TURN chỉ chuyển gói đã mã hóa. Không máy chủ nào đọc được hay lưu nội dung.

## Giới hạn
- Hai bên phải **đang mở app** (hoặc app đang chạy nền) mới liên lạc được; không có "tin nhắn chờ" vì không máy chủ nào lưu tin.
- Hai máy 4G khác nhà mạng đôi khi cần TURN: app có sẵn TURN miễn phí; nếu hay gọi không được, đăng ký TURN miễn phí ở metered.ca rồi nhập trong Cài đặt.

## Máy chủ riêng (Cloudflare, miễn phí)
Thư mục `server/` là tổng đài + cấp TURN chạy trên Cloudflare Workers. Workflow tự deploy khi repo có 4 secret:
`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `TURN_KEY_ID`, `TURN_KEY_API_TOKEN`.
Máy chủ chỉ thấy mã băm của số ảo, không ghi log, không lưu tin.
