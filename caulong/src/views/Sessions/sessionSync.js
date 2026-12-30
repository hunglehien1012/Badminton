// ─── ĐỒNG BỘ BUỔI CHƠI GIỮA CÁC MÁY ADMIN ─────────────────────────
// Mỗi buổi là một chuỗi JSON tại sessions/{id}: Firebase bỏ mảng rỗng và đổi
// kiểu một số khóa, còn chuỗi thì giữ nguyên. Rules chỉ cho admin đọc/ghi.
let sessionSyncError = null; // null | "rules" | "login" | "other"
let isOnline = true;
let _connectionWatched = false;

const sessionSync = createListSync({
  root: SESSIONS_ROOT,
  listKey: "hl_sessions",
  baseKey: "hl_sessions_base",
  load: () => sessions,
  save: (list) => {
    sessions = list;
    return storeSessions();
  },
  encode: (s) => JSON.stringify(s),
  decode: (v) => JSON.parse(v),
  canMerge: () => !!ls("hl_admin"),
  canPush: isAdminSignedIn,
  isBusy: () =>
    document.getElementById("modal-session").classList.contains("open"),
  firstBase: chooseFirstSessions,
  onChange: refreshSessionViews,
  onMerged: (id) => syncSessionCostToPoll(sessions.find((s) => s.id === id)),
  onReady: () => {
    sessionSyncError = null;
    pushUnsyncedSessionCosts();
  },
  onStatus: renderSyncStatus,
  onError: (err) => {
    console.error("[sync] sessions", err);
    sessionSyncError = !isPermissionDenied(err)
      ? "other"
      : isAdminSignedIn()
        ? "rules"
        : "login";
    renderSyncStatus();
    pushUnsyncedSessionCosts();
  },
});

function isAdminSignedIn() {
  const user = fauth && fauth.currentUser;
  return !!user && user.email === ADMIN_EMAIL;
}
// Trả về false nếu trình duyệt không lưu được (hết dung lượng).
function storeSessions() {
  ss("hl_sessions", sessions);
  return canonical(ls("hl_sessions") || []) === canonical(sessions);
}
// Gọi sau MỌI thay đổi của `sessions`.
function saveSessions() {
  if (!storeSessions()) showToast("Couldn't save: this browser's storage is full");
  if (SESSIONS_ROOT) sessionSync.sync();
}

async function startSessionSync() {
  if (!SESSIONS_ROOT || !fbReady()) return pushUnsyncedSessionCosts();
  watchConnection();
  await ensureFirebaseAuth();
  if (!isAdminSignedIn()) {
    sessionSyncError = "login";
    if (await isAdminSessionExpired()) showAdminExpiredBanner();
    renderSyncStatus();
    return;
  }
  sessionSyncError = null;
  // Đang chạy sẵn thì onReady không gọi lại nữa.
  if (!sessionSync.start()) {
    sessionSync.sync();
    pushUnsyncedSessionCosts();
  }
  renderSyncStatus();
}
function watchConnection() {
  if (_connectionWatched) return;
  _connectionWatched = true;
  fdb.ref(".info/connected").on("value", (snap) => {
    isOnline = !!snap.val();
    renderSyncStatus();
  });
}

// Máy này chưa từng đồng bộ. Buổi nào chỉ có ở một bên thì giữ cả. Buổi có ở cả
// hai bên mà khác nhau (ví dụ từng Restore file cũ) thì không đoán được bản nào
// mới hơn → hỏi.
async function chooseFirstSessions(list, remote) {
  const differs = list.filter(
    (s) => remote[s.id] && canonical(s) !== canonical(remote[s.id]),
  );
  if (!differs.length) return {};
  ss("hl_sessions_before_sync", list);
  const keepMine = await showConfirm({
    title: "Which version is right?",
    tone: "info",
    message: `${differs.length} session(s) on this device are different from your other device. Which version should be used on all devices?`,
    yesText: "This device",
    noText: "Other device",
  });
  const base = {};
  differs.forEach((s) => {
    base[s.id] = canonical(keepMine ? remote[s.id] : s);
  });
  return base;
}

// Vẽ lại những gì đang mở khi máy khác vừa sửa.
function refreshSessionViews() {
  renderSessions();
  const isActive = (tab) =>
    document.getElementById("tab-" + tab).classList.contains("active");
  if (isActive("members")) renderMembers();
  if (isActive("vote")) renderPollList(); // "Create Session" / "Open Session"
  const isOpen = (id) => document.getElementById(id).classList.contains("open");
  if (isOpen("modal-settle")) renderSettle();
  if (!isOpen("modal-detail")) return;
  if (sessions.some((s) => s.id === detailSessionId)) openDetail(detailSessionId);
  else closeModal("modal-detail");
}

function renderSyncStatus() {
  const el = document.getElementById("sync-status");
  el.hidden = !SESSIONS_ROOT || !ls("hl_admin");
  if (el.hidden) return;
  const ok = sessionSync.isReady() && !sessionSyncError;
  const [tone, text] =
    sessionSyncError === "rules"
      ? ["warn", "Not syncing: publish the new Firebase Rules, then reload"]
      : sessionSyncError === "login"
        ? ["warn", "Not syncing: log in as admin again"]
        : sessionSyncError
          ? ["warn", "Not syncing: something went wrong, reload to try again"]
          : !isOnline
            ? ["wait", "Offline: changes are kept here and sent later"]
            : !ok
              ? ["wait", "Connecting…"]
              : sessionSync.hasUnsent()
                ? ["wait", "Syncing…"]
                : ["ok", "Synced with all your devices"];
  el.dataset.tone = tone;
  el.textContent = text;
}
