// ─── FIREBASE (VOTE) ──────────────────────────────────────────────
let fdb = null;
let fauth = null;
let _authReadyPromise = null;
// Đăng nhập ẩn danh cho MỌI người dùng (member bình thường) ngay khi trang
// tải xong, để Firebase Rules có thể yêu cầu "auth != null" mà không chặn
// người vote bình thường. Không cần chờ hàm này xong mới cho phép tương tác —
// nó chạy song song, và trong thực tế người dùng luôn mất vài trăm ms để bấm
// nút đầu tiên nên auth thường đã sẵn sàng.
function ensureFirebaseAuth() {
  if (_authReadyPromise) return _authReadyPromise;
  _authReadyPromise = new Promise((resolve) => {
    if (!fauth) return resolve(null);
    // Lần ĐẦU TIÊN mở trang trên một thiết bị, Firebase phải gọi mạng để tạo
    // tài khoản ẩn danh — trên mạng di động chậm hoặc trình duyệt trong app
    // (Zalo/Messenger) request này hay bị chậm/fail tạm thời. Vì vậy:
    // - Thử signInAnonymously tối đa 3 lần, giãn cách 1s → 2s (backoff).
    // - Tổng thời gian chờ tối đa 20s thay vì 8s.
    // - Nếu vẫn fail thì resolve(null) NHƯNG xóa cache promise, để lần gọi
    //   ensureFirebaseAuth() tiếp theo (ví dụ khi người dùng bấm "Thử lại")
    //   được phép thử đăng nhập lại từ đầu thay vì dính kết quả fail mãi mãi.
    let settled = false;
    const finish = (user) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (!user) _authReadyPromise = null; // đừng cache thất bại
      resolve(user);
    };
    const timeout = setTimeout(() => {
      console.error(
        "Firebase Auth timeout — mạng chậm hoặc chưa bật 'Anonymous' sign-in trong Firebase Console.",
      );
      finish(null);
    }, 20000);
    let signingIn = false;
    let lastUser = null;
    const unsubscribe = fauth.onAuthStateChanged((user) => {
      const wasAdmin = !!lastUser && lastUser.email === ADMIN_EMAIL;
      if (user) {
        const isAdmin = user.email === ADMIN_EMAIL;
        // Tab khác có thể đổi phiên dùng chung (thành ẩn danh, hoặc admin lại).
        if (wasAdmin && !isAdmin) warnAdminSessionLost();
        if (isAdmin) hideAdminExpiredBanner();
        lastUser = user;
        return finish(user);
      }
      if (settled) {
        logSessionLoss(lastUser);
        if (wasAdmin) warnAdminSessionLost();
        // Phiên đã mất khi trang đang mở → bỏ kết quả cũ để lần gọi
        // ensureFirebaseAuth() sau đăng nhập lại thay vì tưởng vẫn còn phiên.
        unsubscribe();
        _authReadyPromise = null;
        return;
      }
      if (signingIn) return; // đã có vòng retry đang chạy
      signingIn = true;
      const trySignIn = (attempt) => {
        if (settled) return;
        fauth.signInAnonymously().catch((e) => {
          console.error(
            "Anonymous sign-in failed (attempt " + attempt + ")",
            e,
          );
          if (attempt >= 3 || settled) {
            finish(null);
            return;
          }
          setTimeout(() => trySignIn(attempt + 1), attempt * 1000);
        });
        // thành công → onAuthStateChanged sẽ fire với user → finish(user)
      };
      trySignIn(1);
    });
  });
  return _authReadyPromise;
}
// Báo ngay khi mất phiên, không đợi đến lần lưu kế tiếp mới phát hiện.
function warnAdminSessionLost() {
  if (ls("hl_admin") && !IS_LOCAL_ENV) showAdminExpiredBanner();
}
// SDK tự đăng xuất mà không báo lý do. Thử làm mới token của phiên vừa mất để
// phân biệt: máy chủ từ chối (có mã lỗi) hay chỉ dữ liệu trong trình duyệt bị xóa.
function logSessionLoss(user) {
  if (!user) return;
  const who = user.isAnonymous ? "anonymous" : "admin";
  user.getIdToken(true).then(
    () =>
      console.warn(
        `[auth] ${who} session lost: account still valid, so the browser's saved login was removed`,
      ),
    (e) => console.warn(`[auth] ${who} session lost: ${e.code || e.message}`),
  );
}
// Resolves this device's Firebase Auth uid (anonymous is fine) — used to
// stamp/verify ownership of self-serve hosted polls (creatorUid).
async function getMyAuthUid() {
  const user = await ensureFirebaseAuth();
  return user ? user.uid : null;
}

// Cờ hl_admin trong localStorage không bao giờ hết hạn, còn phiên Firebase thì
// có thể mất và bị thay bằng phiên ẩn danh → UI vẫn là admin nhưng mọi lệnh ghi
// đều bị Rules từ chối. Chỉ trả về true khi CHẮC CHẮN đang đăng nhập bằng tài
// khoản khác admin; chưa có user (mất mạng, timeout) không tính là hết hạn.
// Môi trường local dùng test_members, Rules cho phép ẩn danh ghi nên bỏ qua.
async function isAdminSessionExpired() {
  if (IS_LOCAL_ENV) return false;
  await ensureFirebaseAuth();
  const user = fauth && fauth.currentUser;
  return !!user && user.email !== ADMIN_EMAIL;
}

function isPermissionDenied(err) {
  return /permission.?denied/i.test((err && (err.code || err.message)) || "");
}
// Phiên Firebase có thể mất khi trang đang mở. Khôi phục mà KHÔNG tải lại trang
// để không mất dữ liệu đang nhập dở: làm mới token nếu vẫn là admin, nếu không
// thì hỏi lại mã. Trả về false nếu người dùng hủy hoặc nhập sai.
async function restoreAdminSession() {
  let ok = false;
  const user = fauth.currentUser;
  if (user && user.email === ADMIN_EMAIL) {
    ok = await user.getIdToken(true).then(
      () => true,
      () => false,
    );
  }
  if (!ok) ok = await promptAdminLogin();
  if (!ok) return false;
  // Kết nối lại để database chắc chắn dùng token mới trước lệnh ghi kế tiếp.
  fdb.goOffline();
  fdb.goOnline();
  hideAdminExpiredBanner();
  // Gắn lại các listener đã bị Firebase thu hồi (không làm gì nếu còn sống).
  listenPolls();
  // Gửi luôn những thay đổi chưa đồng bộ.
  await initMembersSync();
  membersSync.sync();
  startSessionSync();
  return true;
}

function fbReady() {
  if (fdb) return true;
  if (
    !window.firebase ||
    !FIREBASE_CONFIG.apiKey ||
    FIREBASE_CONFIG.apiKey.indexOf("DÁN") === 0
  )
    return false;
  try {
    firebase.initializeApp(FIREBASE_CONFIG);
    fdb = firebase.database();
    fauth = firebase.auth();
    ensureFirebaseAuth();
    return true;
  } catch (e) {
    console.error("Firebase init failed", e);
    return false;
  }
}
