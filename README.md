# Antigravity Command & Approval Deck (iPhone 6 + Fly.io 24/7 + Multi-PC)

Biến chiếc **iPhone 6 (iOS 12 Safari PWA)** thành **Stream Deck điều khiển từ xa & phê duyệt AI theo thời gian thực** cho **Antigravity** — chạy **24/7 trên Fly.io** và hỗ trợ quản lý nhiều máy tính cùng lúc (**PC Nhà trên Windows** + **PC Công Ty trên Ubuntu**).

---

## Mục lục
1. [Kiến trúc hệ thống](#1-kiến-trúc-hệ-thống)
2. [Cài đặt trên PC Công Ty (Ubuntu) — từ A–Z](#2-cài-đặt-trên-pc-công-ty-ubuntu--từ-az)
3. [Cho PC Công Ty (Ubuntu) tự chạy ngầm bằng systemd](#3-cho-pc-công-ty-ubuntu-tự-chạy-ngầm-bằng-systemd)
4. [Cài đặt / chạy lại trên PC Nhà (Windows)](#4-cài-đặt--chạy-lại-trên-pc-nhà-windows)
5. [Sử dụng trên iPhone 6 (iOS 12 Safari)](#5-sử-dụng-trên-iphone-6-ios-12-safari)
6. [Cập nhật code khi có bản mới](#6-cập-nhật-code-khi-có-bản-mới)
7. [Deploy Cloud Relay 24/7 lên Fly.io / Docker (tham khảo)](#7-deploy-cloud-relay-247-lên-flyio--docker-tham-khảo)
8. [Xử lý các lỗi thường gặp (Troubleshooting)](#8-xử-lý-các-lỗi-thường-gặp-troubleshooting)

---

## 1. Kiến trúc hệ thống

```text
[iPhone 6 Safari] <--- HTTPS + SSE ---> [Cloud Relay 24/7 (Fly.io)]
                                             ^                 ^
                      Outbound HTTPS/SSE     |                 | Outbound HTTPS/SSE
                                             |                 |
                           [agent.js: PC Nhà (Win)]   [agent.js: PC Công Ty (Ubuntu)]
                                     ^           |        ^                 |
                         127.0.0.1   |     spawn |        | 127.0.0.1       | spawn
                               [agy hook]    [agy -p] [agy hook]        [agy -p]
```

- **Cloud Relay (`relay-server.js`)**: Chạy 24/7 trên Fly.io (`https://antigravity-app.fly.dev`), gom trạng thái & log của tất cả PC về 1 URL duy nhất cho iPhone 6.
- **Local PC Agent (`agent.js`)**: Chạy trên từng PC, chủ động mở kết nối ra ngoài qua HTTPS cổng `443` tới Relay (**không cần mở firewall inbound ở mạng công ty**), lắng nghe hook local tại `http://127.0.0.1:3847/api/hook` và chạy `agy -p` ngay tại thư mục dự án trên máy đó.
- **An toàn offline**: Nếu `node agent.js` chưa chạy hoặc mất mạng, hook [deck_hook.js](plugin/antigravity-deck-plugin/hooks/deck_hook.js) tự fallback về `ask` sau ~800ms nên không làm treo phiên Antigravity bình thường.

---

## 2. Cài đặt trên PC Công Ty (Ubuntu) — từ A–Z

### Yêu cầu trước khi cài
Kiểm tra trên Terminal Ubuntu:
```bash
node -v        # Cần Node.js >= 18
git --version
which agy      # Đảm bảo đã cài agy CLI và đã đăng nhập (chạy `agy usage` để kiểm tra)
```
*(Nếu chưa có Node >= 18 trên Ubuntu, có thể cài qua NodeSource hoặc `nvm`).*

---

### Bước 1: Clone dự án về máy Ubuntu
```bash
mkdir -p ~/tools && cd ~/tools
git clone https://github.com/thaitranit/Antigravity-App.git
cd Antigravity-App
```

---

### Bước 2: Cài Plugin Hook vào Antigravity
Chạy trực tiếp 2 lệnh sau trên Terminal Ubuntu (không dùng file `.ps1`):
```bash
agy plugin validate plugin/antigravity-deck-plugin --strict
agy plugin install plugin/antigravity-deck-plugin
```

Kiểm tra lại:
```bash
agy plugin list
```
Thấy **`antigravity-deck-plugin (enabled, 1.0.0)`** là thành công.

*(Lưu ý: cần **mở mới hoặc khởi động lại** phiên `agy` / Antigravity sau khi cài plugin để hook có hiệu lực).*

---

### Bước 3: Tạo `agent.config.json` riêng cho PC Công Ty (Ubuntu)
Copy từ file mẫu (`agent.config.json` đã nằm trong `.gitignore` nên không đụng tới máy Nhà):
```bash
cp agent.config.example.json agent.config.json
nano agent.config.json
```

Sửa nội dung theo đúng đường dẫn thư mục dự án trên máy Ubuntu của anh (dùng dấu `/` kiểu Linux):
```json
{
  "machineId": "pc-cong-ty",
  "machineName": "PC Công Ty",
  "relayUrl": "https://antigravity-app.fly.dev",
  "relaySecret": "",
  "localHookPort": 3847,
  "localHookHost": "127.0.0.1",
  "defaultMode": "GUARD",
  "agyExecutable": "agy",
  "workspaces": [
    {
      "id": "work-main",
      "name": "Dự án Chính",
      "path": "/home/TEN_USER/projects/du-an-1"
    },
    {
      "id": "work-api",
      "name": "Backend API",
      "path": "/home/TEN_USER/projects/du-an-2"
    }
  ]
}
```
*(Mẹo: nếu lệnh `agy` không nằm trong PATH mặc định, chạy `which agy` rồi điền đường dẫn tuyệt đối vào `"agyExecutable"`, ví dụ `"/home/TEN_USER/.local/bin/agy"`).*

**Lưu ý khi điền `agent.config.json`:**
- `"machineId"`: Đặt khác `"pc-nha"` (ví dụ `"pc-cong-ty"`).
- `"relayUrl"`: `https://antigravity-app.fly.dev` (**không có dấu `/` ở cuối**).
- `"workspaces"`: Phải dùng đường dẫn tuyệt đối tồn tại trên Ubuntu (không dùng `~`, dùng `/home/ten_user/...`).
- `"macros"` (tùy chọn): Nếu bỏ qua, Agent tự dùng 6 macro mặc định từ `config.json`. Anh có thể thêm mảng `"macros"` riêng vào `agent.config.json` nếu muốn nút riêng cho công việc ở công ty.

---

### Bước 4: Chạy thử Agent & kiểm tra kết nối
```bash
node agent.js
```

Thấy in ra:
```text
====================================================
 Antigravity Deck Local PC Agent READY
====================================================
 Machine ID   : pc-cong-ty
 Machine Name : PC Công Ty
 Local Hook   : http://127.0.0.1:3847/api/hook
 Relay Target : https://antigravity-app.fly.dev
====================================================
```

Mở thêm 1 tab Terminal khác để kiểm tra health:
```bash
curl -s http://127.0.0.1:3847/api/health
```
Kết quả trả về có `"agent":true,"machineId":"pc-cong-ty","relayConnected":true` là đã nối thông lên Fly.io!

---

## 3. Cho PC Công Ty (Ubuntu) tự chạy ngầm bằng systemd

Cách chuẩn và sạch nhất trên Ubuntu là tạo một **systemd user service** để `agent.js` tự chạy ngầm mỗi khi đăng nhập và tự khởi động lại nếu crash:

1. Lấy đường dẫn thật của `node` và `agy` trên máy Ubuntu:
   ```bash
   which node
   which agy
   ```
   *(Ví dụ `node` ở `/usr/bin/node` hoặc `/home/user/.nvm/versions/node/v22.x.x/bin/node`; `agy` ở `/home/user/.local/bin/agy` hoặc `/usr/local/bin/agy`).*

2. Tạo file service:
   ```bash
   mkdir -p ~/.config/systemd/user
   cat <<'EOF' > ~/.config/systemd/user/antigravity-deck-agent.service
   [Unit]
   Description=Antigravity Deck Local PC Agent
   After=network-online.target

   [Service]
   Type=simple
   WorkingDirectory=%h/tools/Antigravity-App
   ExecStart=/usr/bin/node agent.js
   Restart=always
   RestartSec=5
   Environment=PATH=%h/.local/bin:/usr/local/bin:/usr/bin:/bin

   [Install]
   WantedBy=default.target
   EOF
   ```
   *(Nhớ sửa `WorkingDirectory` nếu anh clone repo ở thư mục khác, và sửa `ExecStart` + `PATH` cho khớp với kết quả `which node` / `which agy` nếu anh cài qua `nvm` hoặc thư mục riêng).*

3. Bật và chạy service ngay:
   ```bash
   systemctl --user daemon-reload
   systemctl --user enable --now antigravity-deck-agent
   ```

4. Kiểm tra trạng thái & log:
   ```bash
   systemctl --user status antigravity-deck-agent
   journalctl --user -u antigravity-deck-agent -f
   ```

*(Nếu dùng `tmux` hoặc `screen` thay cho systemd: `tmux new -d -s deck 'cd ~/tools/Antigravity-App && node agent.js'` cũng chạy ngầm rất tiện).*

---

## 4. Cài đặt / chạy lại trên PC Nhà (Windows)

Trên PC Nhà (Windows):
1. Đảm bảo plugin đã cài: `agy plugin list` có `antigravity-deck-plugin`.
2. Đảm bảo `agent.config.json` có `"machineId": "pc-nha"`, `"relayUrl": "https://antigravity-app.fly.dev"`, và `"workspaces"` trỏ đúng thư mục Windows (`C:\\...`).
3. Chạy `node agent.js` (tránh lỗi Windows chặn `.ps1`).
4. Nếu muốn tự chạy khi đăng nhập Windows: dùng **Task Scheduler** tạo tác vụ `At log on` chạy `node.exe` với Arguments `agent.js` và `Start in` là `C:\Users\thaid\OneDrive\Desktop\antigravity-deck`.

---

## 5. Sử dụng trên iPhone 6 (iOS 12 Safari)

1. Mở Safari trên iPhone 6, truy cập:
   `https://antigravity-app.fly.dev`
2. Nhập mã PIN mặc định: **`2026`**.
3. Bấm **Share** -> **Add to Home Screen** để chạy toàn màn hình.
4. **Chọn máy ở tab `DECK`**:
   - Dropdown đầu tiên cho phép chọn **`PC Nhà`** hoặc **`PC Công Ty`**.
   - Nhãn **`ONLINE`** màu xanh là máy đang kết nối sẵn sàng.
5. **Chọn chế độ chạy lệnh (`agy -p`)**:
   - **`auto (chạy tool)`** *(mặc định)*: cho phép `agy -p` chạy lệnh shell / kiểm tra git / chạy test trong headless mode.
   - **`plan (chỉ hỏi)`**: chỉ lập kế hoạch/đọc, từ chối chạy lệnh shell rủi ro trong headless mode.
   - **`accept-edits`**: cho phép sửa file workspace trong headless mode.
6. **4 chế độ bảo vệ Hook (`GUARD` / `STRICT` / `AUTO` / `KILL`)**:
   - Áp dụng riêng cho từng PC (`PC Nhà` và `PC Công Ty` độc lập).
   - Khi đang làm việc trên PC Công Ty với chế độ `GUARD` hoặc `STRICT`, các tool `run_command` / `write_file` / `edit_file` sẽ bật popup **`ALLOW` / `DENY`** kèm nhãn **`PC Công Ty`** trên iPhone 6.
   - Bấm **`KILL`** để chặn khẩn cấp mọi tool call của AI trên PC đang chọn.

---

## 6. Cập nhật code khi có bản mới

Trên PC Công Ty (Ubuntu):
```bash
cd ~/tools/Antigravity-App
git pull origin main
systemctl --user restart antigravity-deck-agent
```
*(Nếu chạy tay bằng `node agent.js`, nhấn `Ctrl+C` rồi chạy lại `node agent.js`. File `agent.config.json` không bị ghi đè khi `git pull`).*

---

## 7. Deploy Cloud Relay 24/7 lên Fly.io / Docker (tham khảo)

Dự án đã có sẵn [Dockerfile](Dockerfile) và [fly.toml](fly.toml):
- `PORT` trong `[env]` và `internal_port` trong `[http_service]` phải trùng nhau (`8080`).
- `auto_stop_machines = "off"` và `min_machines_running = 1` để server chạy 24/7.
- **Chỉ giữ đúng `1` Machine duy nhất** ở tab **Machines** trên Fly.io Dashboard (nếu để 2 Machines HA chạy song song sẽ xảy ra lỗi *Mất kết nối stream tới PC Agent*).

---

## 8. Xử lý các lỗi thường gặp (Troubleshooting)

| Triệu chứng / Lỗi | Nguyên nhân | Cách khắc phục |
|---|---|---|
| `[spawn error] spawn agy ENOENT` trên Ubuntu | `systemd` không thấy `agy` trong `PATH` | Chạy `which agy` rồi điền đường dẫn tuyệt đối vào `"agyExecutable"` trong `agent.config.json`, hoặc bổ sung `Environment=PATH=...` vào file `.service` |
| `EADDRINUSE: address already in use 127.0.0.1:3847` | Đang chạy trùng 2 tiến trình `agent.js` hoặc `server.js` | Kiểm tra `ss -tulpn \| grep 3847` (Ubuntu) / đóng tiến trình cũ rồi chạy lại |
| `Mất kết nối stream tới PC Agent` hoặc không hiện workspaces | Fly.io đang chạy >= 2 Machines song song | Vào Fly.io Dashboard -> **Machines** -> xóa bớt để giữ đúng **1 Machine** |
| Chạy lệnh từ iPhone trả về rỗng / `headless mode cannot prompt` | Đang chọn mode `plan` cho lệnh cần chạy shell | Chọn **`auto (chạy tool)`** ở dropdown kế bên ô workspace trên iPhone |
| `relayConnected: false` ở `/api/health` | Sai `relayUrl`, mất mạng, hoặc firewall công ty chặn HTTPS | Kiểm tra `curl -s https://antigravity-app.fly.dev/api/health` trên máy Ubuntu |
| Sửa `agent.config.json` nhưng iPhone chưa cập nhật workspace mới | Agent chỉ đọc config khi khởi động | Khởi động lại `agent.js` (`systemctl --user restart antigravity-deck-agent`) |

---

## Chạy bộ kiểm thử
```bash
node --test tests/deck.test.js tests/relay.test.js
```
