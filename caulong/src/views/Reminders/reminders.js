// ─── PAYMENT REMINDERS ────────────────────────────────────────────
// Who is late paying (see utils/overdue.js): a line on the Sessions tab,
// a window with ready-made messages, and notifications on the admin's
// phone (sent by scripts/reminder/send.js, shown by sw.js).
function overdueNow(roster = members) {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return overdueMembers(
    sessions,
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
    roster,
  );
}
// Text for when there is nobody to remind.
function nobodyLateText() {
  const hidden = overdueNow([]).length;
  return hidden
    ? `Nobody to remind · ${hidden} late but turned off`
    : "Nobody is late paying";
}
function renderReminderBar() {
  const list = overdueNow();
  const bar = document.getElementById("reminder-bar");
  bar.dataset.tone = list.length ? "late" : "ok";
  const total = list.reduce((sum, p) => sum + p.amount, 0);
  document.getElementById("reminder-text").textContent = list.length
    ? `${list.length} ${list.length > 1 ? "people" : "person"} late paying · ${fmt(total)}`
    : nobodyLateText();
  if (document.getElementById("modal-reminders").classList.contains("open"))
    renderReminders();
}
function openReminders() {
  renderReminders();
  toggleRemindWho(false);
  renderRemindWho();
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
    : `<div class="settle-none">${nobodyLateText()}. Late means over ${OVERDUE_DAYS} days, or ${MONTHLY_OVERDUE_DAYS} for monthly payers.</div>`;
}

// ─── Who to remind about ──────────────────────────────────────────
// `remindOff: true` on a member is shared with every admin device and read by
// scripts/reminder/send.js. What they owe does not change.
function toggleRemindWho(open) {
  const btn = document.getElementById("rm-who-btn");
  open ??= btn.getAttribute("aria-expanded") !== "true";
  btn.setAttribute("aria-expanded", open);
  document.getElementById("rm-who-list").hidden = !open;
}
function renderRemindWho() {
  const list = members
    .filter((m) => !m.pending)
    .sort((a, b) => a.name.localeCompare(b.name, "vi"));
  const off = list.filter((m) => m.remindOff).length;
  document.getElementById("rm-who-count").textContent = off ? `${off} off` : "Everyone";
  document.getElementById("rm-who-list").innerHTML = list
    .map(
      (m) => `<button type="button" class="rm-switch" role="switch" id="rm-switch-${m.id}" aria-checked="${!m.remindOff}" onclick="toggleRemind('${m.id}')">
        <span>${esc(m.name)}</span><i></i>
      </button>`,
    )
    .join("");
}
function toggleRemind(mid) {
  const m = members.find((x) => x.id === mid);
  if (!m) return;
  if (m.remindOff) delete m.remindOff;
  else m.remindOff = true;
  saveMembers();
  refreshReminders();
  showToast(`Reminders ${m.remindOff ? "off" : "on"} for ${m.name}`);
}
function refreshReminders() {
  renderReminderBar();
  if (!document.getElementById("modal-reminders").classList.contains("open")) return;
  const focused = document.activeElement?.id;
  renderRemindWho();
  if (focused?.startsWith("rm-switch-")) document.getElementById(focused)?.focus();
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
    `🏸 Tiền cầu lông chưa trả (đã quá hạn):\n${lines.join("\n")}\nMọi người chuyển giúp mình nhé, cảm ơn cả nhà!`,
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
  if (on) show("On for this device: morning and evening while somebody is late.", "Turn off");
  else show("Morning and evening on your lock screen, even when the app is closed.", "Turn on");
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
    body: `Mỗi sáng và tối bạn sẽ nhận một thông báo nếu có người quá hạn trả tiền.`,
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
