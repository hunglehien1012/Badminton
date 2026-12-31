// 👉 DÁN cấu hình Firebase của bạn vào đây (Project settings → Your apps → SDK setup and configuration)
const FIREBASE_CONFIG = {
  apiKey: "AIzaSyApWkFa71IuWWveIYOlvAwaUd82UUtWBwc",
  authDomain: "badminton-7db14.firebaseapp.com",
  databaseURL:
    "https://badminton-7db14-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "badminton-7db14",
};
// Local testing safety net: when this file is opened locally (localhost or a
// plain file:// double-click) instead of the real deployed site, all vote
// data is written under a separate "test_polls" node in the SAME Firebase
// project/database — so anything you create while testing locally never
// touches, and can never get overwritten by, the real "polls" data your
// members actually vote on. No extra setup needed — the real deployed site
// (any other domain) still reads/writes "polls" exactly as before.
const IS_LOCAL_ENV =
  location.hostname === "localhost" ||
  location.hostname === "127.0.0.1" ||
  location.protocol === "file:";
const POLLS_ROOT = IS_LOCAL_ENV ? "test_polls" : "polls";
// Buổi chơi, chỉ admin đọc/ghi được. Khi chạy local thì không đồng bộ.
const SESSIONS_ROOT = IS_LOCAL_ENV ? null : "sessions";
// Public, read-by-everyone mirror of the admin's local Fixed/Casual member
// list. Needed so a voter opening the vote link on their OWN device/phone
// (which has none of the admin's localStorage data) can still validate their
// typed name against the real member list — see saveMembers()/initMembersSync().
const MEMBERS_ROOT = IS_LOCAL_ENV ? "test_members" : "members";
// 👉 Mã quản trị: mật khẩu của tài khoản admin bạn tạo trong Firebase Console
// (Authentication → Users → Add user). Email cố định bên dưới, mật khẩu chính
// là "mã quản trị" mà bạn sẽ gõ khi bấm nút Admin. Đổi cả hai theo ý bạn,
// miễn khớp với tài khoản đã tạo trên Firebase.
const ADMIN_EMAIL = "admin@badminton.local";

// Thông báo nhắc nợ trên điện thoại: khóa CÔNG KHAI (VAPID). Khóa bí mật đi kèm
// nằm trong GitHub Secrets (VAPID_PRIVATE_KEY), không được đưa vào đây.
const VAPID_PUBLIC_KEY =
  "BO7dTXmTfvNag68DmyGI1RQG3BTZBT5ptrE-qhS8wFWtIHJvV_xqyC-3dSPZTV-SJhB6NO-hI8IvhaXZBOX1kzI";
// Điện thoại nào của admin đã bật thông báo. Khi chạy local thì không dùng.
const PUSH_ROOT = IS_LOCAL_ENV ? null : "pushSubs";
