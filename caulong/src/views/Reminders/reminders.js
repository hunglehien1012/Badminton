// ─── PAYMENT REMINDERS ────────────────────────────────────────────
// Who hasn't paid for more than OVERDUE_DAYS days: a line on the Sessions tab,
// a window with ready-made messages, and a daily notification on the admin's
// phone (sent by scripts/reminder/send.js, shown by sw.js).
function overdueNow() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return overdueMembers(
    sessions,
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
  );
}
function renderReminderBar() {
  const list = overdueNow();
  const bar = document.getElementById("reminder-bar");
  bar.dataset.tone = list.length ? "late" : "ok";
  const total = list.reduce((sum, p) => sum + p.amount, 0);
  document.getElementById("reminder-text").textContent = list.length
    ? `${list.length} ${list.length > 1 ? "people" : "person"} unpaid for over ${OVERDUE_DAYS} days · ${fmt(total)}`
    : `Nobody is over ${OVERDUE_DAYS} days late`;
  if (document.getElementById("modal-reminders").classList.contains("open"))
    renderReminders();
}
function openReminders() {
  renderReminders();
  openModal("modal-reminders");
  renderPushState();
}
function renderReminders() {
  const list = overdueNow();
  document.getElementById("reminder-copy-all").disabled = !list.length;
  document.getElementById("reminder-list").innerHTML = list.length
    ? list
        .map(
          (p) => `<div class="rm-row">
        <span class="rm-who"><b>${esc(p.name)}</b><small>${p.sessions.length} session${p.sessions.length > 1 ? "s" : ""} · oldest ${p.days} days ago</small></span>
        <b class="rm-amount">${fmt(p.amount)}</b>
        <span class="rm-actions">
          <button type="button" class="btn btn-ghost btn-sm" onclick="copyReminder('${p.id}')">📋 Copy message</button>
          ${members.some((m) => m.id === p.id) ? `<button type="button" class="btn btn-green btn-sm" onclick="openSettle('${p.id}')">✓ Mark paid…</button>` : ""}
        </span>
      </div>`,
        )
        .join("")
    : `<div class="settle-none">🎉 Nobody has been unpaid for more than ${OVERDUE_DAYS} days.</div>`;
}
// Messages for the members, so in Vietnamese.
function copyReminder(mid) {
  const p = overdueNow().find((x) => x.id === mid);
  if (!p) return;
  const lines = p.sessions.map((s) => `- ${fmtDate(s.date, false)}: ${fmt(s.amount)}`);
  copyReminderText(
    `${p.name} ơi, bạn còn ${fmt(p.amount)} tiền cầu lông chưa trả:\n${lines.join("\n")}\nBạn chuyển giúp mình nhé, cảm ơn bạn! 🏸`,
  );
}
function copyAllReminders() {
  const lines = overdueNow().map((p) => `- ${p.name}: ${fmt(p.amount)}`);
  copyReminderText(
    `🏸 Tiền cầu lông chưa trả (quá ${OVERDUE_DAYS} ngày):\n${lines.join("\n")}\nMọi người chuyển giúp mình nhé, cảm ơn cả nhà!`,
  );
}
function copyReminderText(text) {
  const manual = () => prompt("Copy this text:", text);
  if (!navigator.clipboard) return manual();
  navigator.clipboard
    .writeText(text)
    .then(() => showToast("Message copied"), manual);
}

// ─── Notifications on this device ─────────────────────────────────
function pushSupported() {
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}
async function currentPushSub() {
  const reg = await navigator.serviceWorker.getRegistration("./");
  return reg ? reg.pushManager.getSubscription() : null;
}
async function savePushSub(sub) {
  await fdb.ref(`${PUSH_ROOT}/${getDeviceId()}`).set({
    sub: JSON.stringify(sub),
    at: Date.now(),
  });
  ss("hl_push_endpoint", sub.endpoint);
}
async function renderPushState() {
  const btn = document.getElementById("push-toggle");
  const hint = document.getElementById("push-hint");
  const show = (text, label = "") => {
    hint.textContent = text;
    btn.hidden = !label;
    btn.textContent = label;
  };
  if (!PUSH_ROOT) return show("Only available on the live website.");
  if (!pushSupported())
    return show("This browser can't show them. On iPhone, add the app to the Home Screen first.");
  if (Notification.permission === "denied")
    return show("Blocked: allow notifications for this site in your browser's settings.");
  const on = !!(await currentPushSub()) && !!ls("hl_push_endpoint");
  btn.dataset.on = on ? "1" : "";
  if (on) show("On for this device: once a day while somebody is late.", "Turn off");
  else show("Once a day on your lock screen, even when the app is closed.", "Turn on");
}
async function togglePush() {
  const btn = document.getElementById("push-toggle");
  btn.disabled = true;
  try {
    if (btn.dataset.on) await turnOffPush();
    else await turnOnPush();
  } catch (e) {
    console.error("[push]", e);
    showToast(
      isPermissionDenied(e)
        ? "Not saved: publish the new Firebase Rules or log in as admin again"
        : "Couldn't change notifications, please try again",
    );
  }
  btn.disabled = false;
  renderPushState();
}
async function turnOnPush() {
  if ((await Notification.requestPermission()) !== "granted") return;
  await navigator.serviceWorker.register("sw.js");
  const reg = await navigator.serviceWorker.ready;
  const sub =
    (await reg.pushManager.getSubscription()) ||
    (await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: VAPID_PUBLIC_KEY,
    }));
  await savePushSub(sub);
  await reg.showNotification("Đã bật nhắc thu tiền 🏸", {
    body: `Mỗi ngày bạn sẽ nhận một thông báo nếu có người chưa trả quá ${OVERDUE_DAYS} ngày.`,
    icon: "public/icons/icon-192.png",
    badge: "public/icons/badge-96.png",
    tag: "payment-reminder",
  });
}
async function turnOffPush() {
  await fdb.ref(`${PUSH_ROOT}/${getDeviceId()}`).remove();
  ss("hl_push_endpoint", null);
  const sub = await currentPushSub();
  if (sub) await sub.unsubscribe();
}
// Browsers replace a device's push address now and then: send the new one.
async function refreshPushSub() {
  if (!PUSH_ROOT || !pushSupported() || !ls("hl_push_endpoint")) return;
  try {
    const sub = await currentPushSub();
    if (sub && sub.endpoint !== ls("hl_push_endpoint")) await savePushSub(sub);
  } catch (e) {
    console.error("[push]", e);
  }
}
if ("serviceWorker" in navigator)
  navigator.serviceWorker.addEventListener("message", (e) => {
    if (e.data === "open-reminders" && ls("hl_admin")) openReminders();
  });
