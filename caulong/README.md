# 🏸 Badminton Club Manager

Ứng dụng quản lý CLB cầu lông: buổi chơi, thành viên, chia tiền, vote lịch chơi (Firebase Realtime Database).

## Cấu trúc thư mục (Feature-based + Separation of Concerns)

```
caulong_stg/
├── public/                  # File tĩnh không thay đổi
│   ├── avatars/             # Ảnh đại diện thành viên
│   └── icons/               # Biểu tượng khi cài app lên điện thoại
├── src/
│   ├── assets/
│   │   └── styles.css       # CSS toàn dự án
│   ├── constants/           # Biến cố định
│   │   ├── config.js        # Cấu hình Firebase, POLLS_ROOT, ADMIN_EMAIL
│   │   └── avatars.js       # Bảng map Tên → ảnh mặc định
│   ├── context/
│   │   └── state.js         # Trạng thái toàn cục (members, sessions, temp*)
│   ├── services/            # Tầng giao tiếp dữ liệu (API/storage)
│   │   ├── storage.js       # localStorage (ls/ss)
│   │   ├── firebase.js      # Khởi tạo + auth Firebase
│   │   ├── listSync.js      # Đồng bộ hai chiều giữa các máy admin (gộp khi cùng sửa)
│   │   ├── device.js        # Device ID (chống vote trùng)
│   │   └── backup.js        # Backup / Restore JSON
│   ├── utils/               # Hàm bổ trợ thuần túy
│   │   ├── helpers.js       # uid, fmt, esc, fmtDate, autoK…
│   │   ├── name.js          # Chuẩn hóa tên, chặn tên cấm
│   │   ├── playTime.js      # Giá sân theo giờ, chia tiền sân khi có người về sớm
│   │   ├── overdue.js       # Ai quá hạn trả tiền, ai đóng theo tháng (dùng chung với scripts/reminder)
│   │   ├── sessionParser.js # Đọc tin nhắn tính tiền → buổi chơi
│   │   └── protection.js    # Bản quyền, chặn chuột phải/DevTools
│   ├── components/          # UI nhỏ, tái sử dụng
│   │   ├── modal.js
│   │   ├── toast.js
│   │   ├── leftEarly.js     # Mục "Court price & leaving early" (trang quản lý vote + form buổi chơi)
│   │   ├── timeMenu.js      # Ô giờ: gõ tự do hoặc chọn từ danh sách, dùng trong leftEarly.js
│   │   └── confirmDialog.js
│   ├── layout/
│   │   ├── tabs.js          # Điều hướng tab (Sessions/Members/Export/Vote)
│   │   └── theme.js         # Chuyển giao diện sáng / tối (màu nằm trong styles.css)
│   ├── views/               # Gom theo TÍNH NĂNG (Feature-based)
│   │   ├── Sessions/        # Buổi chơi
│   │   │   ├── sessionList.js      # Danh sách + thống kê
│   │   │   ├── sessionModal.js     # Modal tạo / sửa buổi
│   │   │   ├── sessionDetail.js    # Modal chi tiết
│   │   │   ├── costCalc.js         # Tính tiền theo trọng số (guest/no-show)
│   │   │   ├── sessionPollSync.js  # Đồng bộ chi phí Buổi ↔ Vote lên Firebase
│   │   │   ├── sessionSync.js      # Đồng bộ buổi chơi giữa các máy admin
│   │   │   ├── sessionPaste.js     # Tạo buổi từ tin nhắn dán vào
│   │   │   └── sessionText.js      # Xuất text dán Messenger/Zalo
│   │   ├── Reminders/
│   │   │   └── reminders.js        # Nhắc nợ + bật thông báo trên điện thoại
│   │   ├── Members/
│   │   │   └── members.js          # Thêm/sửa/xóa + sync roster lên Firebase
│   │   ├── Export/
│   │   │   ├── exportPage.js       # Trang tổng hợp công nợ
│   │   │   └── exportImage.js      # Xuất ảnh (html2canvas)
│   │   └── Vote/
│   │       ├── i18n.js             # Chuyển ngữ EN/VI trang vote
│   │       ├── activityLog.js      # Nhật ký hoạt động
│   │       ├── admin/              # Tính năng dành cho admin
│   │       │   ├── voteAdminTab.js
│   │       │   ├── pollEditor.js
│   │       │   ├── adminActions.js
│   │       │   └── adminRateLimit.js
│   │       ├── voter/              # Trang người chơi (?poll=...)
│   │       │   ├── voterPage.js
│   │       │   ├── detailTab.js
│   │       │   ├── participantsTab.js
│   │       │   ├── paymentTab.js
│   │       │   ├── voterIdentity.js
│   │       │   └── voterAvatar.js
│   │       └── hosting/
│   │           └── selfServe.js    # Ai cũng tự tạo & quản lý vote riêng
│   └── main.js              # KHỞI TẠO: migrate dữ liệu, render, routing URL
├── sw.js                    # Service worker: hiện thông báo nhắc nợ
├── scripts/reminder/        # Gửi thông báo mỗi ngày (GitHub Actions chạy)
├── index.html               # Nạp script theo thứ tự phụ thuộc
├── manifest.webmanifest    # Tên, biểu tượng khi cài app lên điện thoại
├── firebase-rules.json      # Security Rules mẫu
├── .env.example             # Mẫu cấu hình môi trường (không chứa key thật)
├── .gitignore
├── HUONG_DAN.md
└── README.md
```

## Nguyên tắc tổ chức

1. **Separation of Concerns** — mỗi tầng một trách nhiệm:
   - `constants` chỉ chứa giá trị cố định; `services` chỉ giao tiếp dữ liệu (localStorage / Firebase); `utils` là hàm thuần không phụ thuộc DOM/state; `components` là UI dùng chung; `views` là logic màn hình.
2. **Feature-based** — mọi thứ thuộc một tính năng nằm chung một thư mục (`views/Sessions`, `views/Vote/voter`…), khi sửa tính năng nào chỉ cần mở đúng thư mục đó.
3. **Thứ tự nạp script** trong `index.html` đi từ tầng thấp → cao: constants → services → utils → context → components → layout → views → `main.js`. **`main.js` luôn cuối cùng** vì nó là file duy nhất thực thi khởi tạo.

## Chạy dự án

Đây là static site, không cần build:

```bash
# Cách 1: mở trực tiếp index.html (chế độ local sẽ ghi vào test_polls, an toàn)
# Cách 2: chạy server tĩnh
npx serve .
```

## Cấu hình

- Firebase: sửa `src/constants/config.js` (API key, databaseURL, ADMIN_EMAIL).
- Avatar mặc định theo tên: thêm cặp `"Tên": "public/avatars/xxx.jpg"` vào `src/constants/avatars.js`.
- Security Rules: dán nội dung `firebase-rules.json` vào Firebase Console. Nhánh `sessions` phải có trong Rules thì buổi chơi mới đồng bộ giữa các máy; chưa có thì app vẫn chạy và chỉ lưu trên máy.

## Thông báo nhắc nợ trên điện thoại

Tối đa hai lần mỗi ngày, sáng (8–12 giờ) và tối (19–22 giờ), `.github/workflows/payment-reminder.yml` đọc các buổi chơi và gửi thông báo cho điện thoại của admin nếu có người chưa trả quá 3 ngày, hoặc quá 30 ngày với người đóng tiền theo tháng (đổi số ngày và danh sách tên ở `src/utils/overdue.js`, đổi khung giờ ở `SLOTS` trong `scripts/reminder/send.js`; lịch của GitHub hay chạy trễ nên dòng `cron` hẹn nhiều lượt, lượt thừa tự bỏ qua). Bật/tắt nhắc cho từng người trong app: 🔔 → **Remind me about**.

Cài đặt một lần:

1. **Firebase Rules:** dán lại nội dung `firebase-rules.json` vào Firebase Console → Realtime Database → Rules → Publish (có thêm nhánh `pushSubs`).
2. **Khóa Firebase:** Firebase Console → Project settings → Service accounts → Generate new private key. File JSON này có toàn quyền với dự án: không gửi cho ai, không commit, xóa sau khi làm xong bước 3.
3. **GitHub:** repository → Settings → Secrets and variables → Actions → New repository secret, tạo hai secret:
   - `FIREBASE_SERVICE_ACCOUNT`: toàn bộ nội dung file JSON ở bước 2.
   - `VAPID_PRIVATE_KEY`: khóa bí mật đi cặp với `VAPID_PUBLIC_KEY` trong `src/constants/config.js`.
4. **Điện thoại:** mở app, đăng nhập admin → bấm dòng 🔔 ở tab Sessions → **Turn on** → cho phép thông báo.
5. **Thử:** GitHub → Actions → Payment reminder → Run workflow. Chỉ có thông báo khi đang có người quá hạn.

GitHub tự tắt lịch chạy nếu repository công khai không có hoạt động nào trong 60 ngày; khi đó vào tab Actions bấm Enable lại.

## Cập nhật website

GitHub Pages cho trình duyệt giữ file cũ tối đa 10 phút. Mỗi lần sửa file JS/CSS, hãy tăng số phiên bản của **tất cả** file trong `index.html` để người dùng không bị trộn file cũ với file mới. Ví dụ từ 10 lên 11 (chạy trong thư mục `caulong`):

```bash
perl -pi -e 's/\?v=10"/?v=11"/g' index.html
```

## Lộ trình nâng cấp (gợi ý)

Khi dự án lớn hơn, chuyển sang Vite + ES Modules: đổi mỗi file thành `export`/`import` thay vì biến toàn cục, đưa cấu hình vào `.env` (đã có sẵn `.env.example`), và các hàm gọi từ `onclick` trong HTML chuyển sang `addEventListener`.
