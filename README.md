# Antigravity Command & Approval Deck (iPhone 6 + Windows + 24/7 Cloud Relay)

Biến chiếc **iPhone 6 (iOS 12 Safari PWA)** thành một **Stream Deck điều khiển & phê duyệt AI theo thời gian thực** cho **Antigravity** trên Windows — hỗ trợ cả **chế độ Local LAN** lẫn **chế độ Production 24/7 (Cloud Relay + nhiều PC: PC ở nhà & PC công ty)**.

---

## Tính năng chính
1. **Phê duyệt công cụ thời gian thực (`PreToolUse` Hook):**
   - Khi Antigravity chuẩn bị chạy `run_command`, `write_file`, `edit_file`, gọi MCP hoặc spawn subagent, cảnh báo kèm mức độ rủi ro (`LOW` / `MEDIUM` / `HIGH`) và tên máy (`PC Nhà` / `PC Công Ty`) bật lên ngay trên màn hình iPhone 6.
   - Bấm 1 chạm **`ALLOW`**, **`DENY`**, **`Allow Similar (Session)`**, hoặc **`Deny: Đổi cách an toàn`**.
2. **4 Chế độ bảo vệ độc lập cho từng PC:**
   - **`GUARD`**: Hỏi duyệt trên iPhone với lệnh shell / sửa file / MCP; tự cho qua lệnh đọc an toàn.
   - **`STRICT`**: Hỏi duyệt mọi thao tác chỉnh sửa / chạy lệnh.
   - **`AUTO`**: Tự động cho phép, iPhone đóng vai trò màn hình theo dõi live.
   - **`KILL` (`LOCKED`)**: Công tắc khẩn cấp — chặn ngay mọi tool call của AI trên PC đang chọn.
3. **1-Tap Antigravity Command Deck:**
   - Chọn máy (**PC Nhà** / **PC Công Ty**), chọn workspace, gõ hoặc đọc giọng nói tiếng Việt hoặc bấm macro 1 chạm để chạy `agy -p "..."` ngay trên PC đó và xem log trực tiếp trên tab `LIVE`.
4. **Tối ưu cho iPhone 6 (iOS 12 Safari PWA):**
   - Giao diện ES5 thuần, hỗ trợ **Add to Home Screen** toàn màn hình, cảnh báo âm thanh Web Audio + đồng hồ Pomodoro + theo dõi CPU/RAM từng PC.

---

## Chế độ 1: Production 24/7 (Cloud Relay + PC Nhà + PC Công Ty)

```text
[iPhone 6 Safari] <-- HTTPS + SSE --> [relay-server.js (VPS/Cloud 24/7)]
                                            ^                   ^
                     Outbound HTTP/HTTPS    |                   | Outbound HTTP/HTTPS
                                            |                   |
                                  [agent.js: PC Nhà]    [agent.js: PC Công Ty]
                                    ^           |          ^           |
                        127.0.0.1   |     spawn |          | 127.0.0.1 | spawn
                              [agy hook]    [agy -p]   [agy hook]    [agy -p]
```

### Bước 1: Đưa `relay-server.js` lên VPS / Cloud chạy 24/7
- **Cách 1 (Docker / VPS bất kỳ):**
  ```bash
  docker compose up -d --build
  ```
  (Mặc định chạy cổng `3847`, PIN `2026`, lưu state bền vững tại `/data/relay-state.json`).
- **Cách 2 (Node.js + PM2 trên VPS):**
  ```bash
  PORT=3847 DECK_PIN=2026 RELAY_STATE_FILE=./data/relay-state.json node relay-server.js
  ```
- **Cách 3 (Render / Railway / Fly.io):**
  Deploy thẳng repo này (đã có sẵn `package.json` với `"start": "node relay-server.js"` và `Dockerfile`). Đặt biến môi trường `DECK_PIN` (mặc định `2026`) và `RELAY_SECRET` (tùy chọn).

> Khuyên dùng Caddy/Nginx/Cloudflare hoặc domain của PaaS để có URL `https://...` mở mượt trên iPhone 6.

### Bước 2: Cài đặt trên từng PC (PC Nhà & PC Công Ty)
Trên **cả 2 PC** (đã đăng nhập cùng tài khoản Antigravity của anh):

1. Cài plugin Hook vào Antigravity:
   ```powershell
   .\install-plugin.ps1
   ```
2. Copy file cấu hình mẫu thành `agent.config.json`:
   ```powershell
   Copy-Item .\agent.config.example.json .\agent.config.json
   ```
   Chỉnh sửa `agent.config.json` riêng cho từng máy:
   - Trên PC Nhà: `"machineId": "pc-nha"`, `"machineName": "PC Nhà"`, `"relayUrl": "https://your-relay-domain.com"`, `"workspaces": [...]`
   - Trên PC Công Ty: `"machineId": "pc-cong-ty"`, `"machineName": "PC Công Ty"`, `"relayUrl": "https://your-relay-domain.com"`, `"workspaces": [...]`
3. Chạy Local Agent trên PC:
   ```powershell
   .\start-agent.ps1
   ```
   *(Hoặc truyền trực tiếp tham số: `.\start-agent.ps1 -RelayUrl "https://your-relay-domain.com" -MachineId "pc-cong-ty" -MachineName "PC Công Ty"`).*

### Bước 3: Mở trên iPhone 6 Safari
1. Truy cập **1 URL duy nhất** của Cloud Relay (`https://your-relay-domain.com` hoặc `http://<IP-VPS>:3847`), nhập PIN `2026`.
2. Chọn **Share -> Add to Home Screen**.
3. Chuyển đổi qua lại giữa **PC Nhà** và **PC Công Ty** ngay ở ô chọn máy trên tab `DECK`.

---

## Chế độ 2: Chạy Local LAN trực tiếp trên 1 PC Windows (không cần VPS)

1. Cài plugin Hook: `.\install-plugin.ps1`
2. Khởi động server local: `.\start-deck.ps1`
3. Mở Safari trên iPhone 6 (cùng Wi-Fi) tới `http://<IP-Windows>:3847`, nhập PIN `2026`.

> **Nếu iPhone không vào được qua Wi-Fi ở chế độ Local:** Mở PowerShell quyền Administrator và mở cổng TCP `3847`:
> ```powershell
> New-NetFirewallRule -DisplayName "Antigravity Deck 3847" -Direction Inbound -LocalPort 3847 -Protocol TCP -Action Allow
> ```

---

## Chạy bộ kiểm thử
```powershell
npm test
```
Hoặc:
```powershell
node --test tests\deck.test.js tests\relay.test.js
```
