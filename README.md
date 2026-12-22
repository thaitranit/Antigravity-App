# iPhone 6 Stream Deck (Pages, Folders & Desk Clock)

Biến chiếc **iPhone 6 (iOS 12 Safari PWA)** thành một bàn phím **Stream Deck** gọn nhẹ đặt trên bàn làm việc: hỗ trợ **nhiều trang / thư mục**, mở nhanh **Chrome, YouTube, Discord, Facebook, VS Code, Terminal, Lock/Hẹn giờ tắt PC**, kèm **chế độ Đồng hồ bàn & Pomodoro** hiển thị CPU/RAM trực tiếp.

---

## Tính năng chính
1. **Chia nhiều Trang & Thư mục (`Pages` & `Folders`):**
   - 3 trang mặc định sẵn dùng:
     - **`Home`**: Chrome, YouTube, Discord, Facebook, thư mục `Work`.
     - **`Work`**: VS Code, GitHub, Gmail, Terminal.
     - **`System`**: `Lock PC`, `Tắt 30p`, `Tắt 60p`, `Hủy tắt`.
   - Chuyển trang bằng thanh dock dưới cùng, bấm nút thư mục, hoặc **vuốt trái / phải** trên màn hình iPhone.
   - Bấm **`+ Trang`** để tạo trang mới, **`+ Nút`** để thêm nút (URL, App `.exe`, Thư mục, Lệnh hệ thống, Lệnh shell), và **`Sửa`** để xóa nút/trang — tự lưu vào `config.json`.
2. **Chế độ Đồng hồ bàn & Pomodoro (`Đồng hồ`):**
   - Bấm **`Đồng hồ`** (hoặc bấm giờ trên thanh tiêu đề) để chuyển sang giao diện đồng hồ số cỡ lớn kèm ngày tiếng Việt, thanh **CPU / RAM PC** theo thời gian thực và đồng hồ **Pomodoro** (`25m Tập trung`, `5m Nghỉ`, `15m Nghỉ dài`, có chuông báo khi hết giờ).
   - Có tùy chọn **Tự bật đồng hồ** sau `1 phút` hoặc `5 phút` không chạm màn hình.
3. **Tối ưu cho iPhone 6 (iOS 12 Safari PWA):**
   - Viết bằng ES5 thuần, hỗ trợ **Add to Home Screen** toàn màn hình, tự bố cục đẹp cả khi để dọc lẫn **xoay ngang trên giá đỡ bàn làm việc**.

---

## Cách chạy (Windows & Ubuntu)

### Bước 1: Khởi động Stream Deck Server trên PC
```powershell
node server.js
```
Terminal sẽ in ra địa chỉ IP LAN (ví dụ `http://192.168.1.9:3847`).

> **Nếu iPhone không truy cập được qua Wi-Fi trên Windows:** Mở PowerShell với quyền **Administrator** và mở cổng TCP `3847`:
> ```powershell
> New-NetFirewallRule -DisplayName "Stream Deck 3847" -Direction Inbound -LocalPort 3847 -Protocol TCP -Action Allow
> ```

### Bước 2: Mở trên iPhone 6 (chung Wi-Fi với PC)
1. Mở **Safari** trên iPhone 6 và vào `http://<IP-PC>:3847`.
2. Bấm **Share** -> **Add to Home Screen** để chạy toàn màn hình.
3. Xoay ngang iPhone 6 đặt trên bàn làm việc — vừa bấm Stream Deck, vừa dùng chế độ **Đồng hồ & Pomodoro** cực gọn.

---

## Chạy kiểm thử
```powershell
node --test tests/deck.test.js
```
