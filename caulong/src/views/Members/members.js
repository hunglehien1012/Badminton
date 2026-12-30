// ─── MEMBERS TAB ──────────────────────────────────────────────────
// Persists the local member list AND mirrors it to Firebase (best-effort —
// silently no-ops if Firebase isn't configured/reachable) so that voters on
// other devices can read the real Fixed/Casual roster to validate names
// against (see resolveNameForAction / MEMBERS_ROOT). Any failure (e.g.
// Firebase Rules rejecting the write) is now logged loudly instead of
// swallowed — a silent .catch(()=>{}) here was hiding exactly this kind of
// problem before.
async function saveMembers() {
  ss("hl_members", members);
  ss("hl_unsynced_members", true); // cleared once Firebase has accepted them
  if (!fbReady()) return;
  // Also waits for sign-in to settle, so the write can't race it.
  if (await isAdminSessionExpired()) {
    showAdminExpiredBanner();
    return; // already saved locally; pushed by restoreAdminSession()
  }
  const obj = {};
  members.forEach((m) => (obj[m.id] = m));
  try {
    await fdb.ref(MEMBERS_ROOT).set(obj);
    ss("hl_unsynced_members", false);
    console.log("[name-picker] saveMembers(): pushed", members.length, "member(s) to", MEMBERS_ROOT);
  } catch (err) {
    console.error("[name-picker] saveMembers(): FAILED to write to", MEMBERS_ROOT, "—", err);
    showToast("Couldn't sync members to Firebase — check Firebase Rules (see console)");
  }
}
// Sends member edits made while logged out, right after logging in again.
async function pushUnsyncedMembers() {
  if (!ls("hl_unsynced_members")) return;
  try {
    // Keep people who asked to join in the meantime: saving replaces the list.
    const snap = await fdb.ref(MEMBERS_ROOT).once("value");
    Object.values(snap.val() || {}).forEach((rm) => {
      if (rm.pending && !members.some((m) => m.id === rm.id)) members.push(rm);
    });
  } catch (err) {
    console.error("Couldn't read members before saving", err);
    return; // still marked as unsynced
  }
  await saveMembers();
}
function showAdminExpiredBanner() {
  document.getElementById("admin-expired-banner").hidden = false;
}
function hideAdminExpiredBanner() {
  document.getElementById("admin-expired-banner").hidden = true;
}
// Banner button: logs in without a reload, so an open form keeps its contents.
async function reloginFromBanner() {
  if (await restoreAdminSession()) showToast("Đã đăng nhập lại");
}
let _membersSyncStarted = false;
let _adminInitialSyncDone = false; // ensures the admin-device auto-push (see initMembersSync) only runs once per page load
// Keeps `publicMembers` (read by any device, incl. voters with no local
// admin data) live-synced from Firebase, and folds in any member a voter
// requested-to-add from a DIFFERENT device (pending admin approval) into
// this device's local `members` list too, so the admin sees it in the
// Members tab without needing to refresh.
async function initMembersSync() {
  if (_membersSyncStarted || !fbReady()) return;
  _membersSyncStarted = true;
  await ensureFirebaseAuth(); // make sure "auth != null" is already true before we ever touch MEMBERS_ROOT
  fdb.ref(MEMBERS_ROOT).on(
    "value",
    (snap) => {
      const val = snap.val() || {};
      publicMembers = Object.values(val);
      console.log("[name-picker] initMembersSync(): loaded", publicMembers.length, "member(s) from", MEMBERS_ROOT);
      let changed = false;
      publicMembers.forEach((rm) => {
        if (!members.find((m) => m.id === rm.id)) {
          members.push(rm);
          changed = true;
        }
      });
      if (changed) {
        ss("hl_members", members); // local only — don't re-push, avoids a sync loop
        const tab = document.getElementById("tab-members");
        if (tab && tab.classList.contains("active")) renderMembers();
      }
      // One-time-per-load safety net: if this is the ADMIN's device and its
      // local list has members that never made it to Firebase (e.g. they were
      // added before this sync feature existed), push the full merged list up
      // now so voters on other devices can actually see them. Deliberately
      // gated to admin only — a random voter's mostly-empty local `members`
      // array must never overwrite the real list.
      if (ls("hl_admin") && !_adminInitialSyncDone) {
        _adminInitialSyncDone = true;
        saveMembers();
      }
      const picker = document.getElementById("modal-name-picker");
      if (picker && picker.classList.contains("open")) {
        const q = document.getElementById("np-search");
        renderNamePickerList(q ? q.value : "");
      }
    },
    (err) => {
      console.error("[name-picker] initMembersSync(): FAILED to read", MEMBERS_ROOT, "—", err);
      _membersSyncStarted = false; // Firebase dropped this listener; allow re-attaching
      if (ls("hl_admin") && isPermissionDenied(err)) showAdminExpiredBanner();
    },
  );
}
function addMember() {
  const inp = document.getElementById("new-member-name");
  const type = document.getElementById("new-member-type").value;
  const name = inp.value.trim();
  if (!name) return;
  members.push({ id: uid(), name, type: type || "fixed" });
  saveMembers();
  inp.value = "";
  inp.focus();
  renderMembers();
  showToast("Added " + name);
}
document.getElementById("new-member-name").addEventListener("keydown", (e) => {
  if (e.key === "Enter") addMember();
});

function toggleMemberType(id) {
  const m = members.find((m) => m.id === id);
  if (!m) return;
  const isFixed = m.type !== "casual"; // undefined hoặc 'fixed' đều là cố định
  m.type = isFixed ? "casual" : "fixed";
  saveMembers();
  renderMembers();
  showToast(m.name + " → " + (m.type === "fixed" ? "Fixed" : "Casual"));
}

async function deleteMember(id) {
  const m = members.find((m) => m.id === id);
  if (
    !(await showConfirm({
      title: "Delete member",
      message: `Delete member "${m.name}"? Data in sessions will be kept.`,
    }))
  )
    return;
  members = members.filter((m) => m.id !== id);
  saveMembers();
  renderMembers();
  showToast("Deleted");
}

let memberFilter = "all"; // all | fixed | casual | unpaid
function setMemberFilter(filter) {
  memberFilter = filter;
  renderMembers();
}
function renderMembers() {
  const set = (id, text) => (document.getElementById(id).textContent = text);
  const pending = members.filter((m) => m.pending);
  document.getElementById("lg-pending").innerHTML = pending.length
    ? `<div class="lg-label">Pending approval (${pending.length})</div>` +
      pending.map(pendingMemberRow).join("")
    : "";

  // Fixed members first, each group in the order they were added.
  const isFixed = (m) => m.type !== "casual";
  const roster = members
    .filter((m) => !m.pending)
    .map((m) => ({ ...m, fixed: isFixed(m), ...memberTotals(m.id) }))
    .sort((a, b) => b.fixed - a.fixed);
  const sum = (key) => roster.reduce((total, m) => total + m[key], 0);
  const fixedCount = roster.filter((m) => m.fixed).length;
  const unpaidCount = roster.filter((m) => m.owed > 0).length;
  set("lg-total", roster.length);
  set("lg-split", `${fixedCount} fixed · ${roster.length - fixedCount} casual`);
  set("lg-owed", fmt(sum("owed")));
  set("lg-unpaid", `${unpaidCount} unpaid`);
  set("lg-paid", fmt(sum("paid")));

  document.querySelectorAll("#lg-tabs button").forEach((b) => {
    b.setAttribute("aria-pressed", String(b.dataset.filter === memberFilter));
  });
  const query = stripDiacritics(
    document.getElementById("lg-search").value.trim(),
  ).toLowerCase();
  const rows = roster.filter(
    (m) =>
      stripDiacritics(m.name).toLowerCase().includes(query) &&
      (memberFilter === "all" ||
        (memberFilter === "fixed" && m.fixed) ||
        (memberFilter === "casual" && !m.fixed) ||
        (memberFilter === "unpaid" && m.owed > 0)),
  );
  document.getElementById("member-list-wrap").innerHTML = rows
    .map(memberRow)
    .join("");
  const empty = document.getElementById("lg-empty");
  empty.hidden = rows.length > 0;
  empty.textContent = roster.length
    ? "No members match your current filter."
    : "No members yet.";
}

function memberRow(m) {
  return `<tr>
    <td class="lg-name"><span class="lg-dot ${m.owed > 0 ? "owed" : ""}"></span>${esc(m.name)}</td>
    <td class="lg-role"><span class="lg-badge ${m.fixed ? "fixed" : "casual"}">${m.fixed ? "Fixed" : "Casual"}</span></td>
    <td class="r" data-label="Sessions">${m.played}</td>
    <td class="r ${m.owed > 0 ? "lg-owed" : "lg-zero"}" data-label="Owed">${fmt(m.owed)}</td>
    <td class="r" data-label="Paid">${fmt(m.paid)}</td>
    <td class="r lg-actions">
      ${m.owed > 0 ? `<button type="button" class="lg-settle" onclick="markMemberPaidAll('${m.id}')" title="Mark paid in every unpaid session">Settle</button>` : `<span class="lg-cleared">${m.played ? "Cleared" : ""}</span>`}
      <button type="button" class="lg-swap" onclick="toggleMemberType('${m.id}')" title="Change to ${m.fixed ? "Casual" : "Fixed"}">Swap</button>
      <button type="button" class="lg-del" onclick="deleteMember('${m.id}')" aria-label="Delete ${esc(m.name)}">✕</button>
    </td>
  </tr>`;
}

function pendingMemberRow(m) {
  return `<div class="pending-row">
    <div class="avatar" style="background:var(--amber-l);color:var(--amber)">${initials(m.name)}</div>
    <div style="flex:1">
      <div class="pi-name">${esc(m.name)}</div>
      <div class="pi-detail">Requested by a voter — not yet in Fixed/Casual list</div>
    </div>
    <button class="btn btn-green btn-xs" onclick="approveMember('${m.id}')">✓ Approve</button>
    <button class="btn btn-danger btn-xs" onclick="rejectMember('${m.id}')">✕ Reject</button>
  </div>`;
}
function approveMember(id) {
  const m = members.find((m) => m.id === id);
  if (!m) return;
  delete m.pending;
  if (!m.type) m.type = "casual";
  saveMembers();
  renderMembers();
  showToast(`Approved "${m.name}" as ${m.type === "fixed" ? "Fixed" : "Casual"} member`);
}
async function rejectMember(id) {
  const m = members.find((m) => m.id === id);
  if (!m) return;
  if (
    !(await showConfirm({
      title: "Reject request",
      message: `Reject "${m.name}"'s request to be added as a member? They'll need to pick an existing name (or request again) to vote.`,
    }))
  )
    return;
  members = members.filter((mm) => mm.id !== id);
  saveMembers();
  renderMembers();
  showToast("Rejected");
}

function memberDebt(mid) {
  let total_debt = 0;
  sessions.forEach((s) => {
    const p = s.members.find((m) => m.id === mid);
    if (!p || p.paid) return;
    total_debt += calcMemberAmount(s, mid);
  });
  return total_debt;
}

async function markMemberPaidAll(mid) {
  const m = members.find((x) => x.id === mid);
  if (!m) return;
  const debt = memberDebt(mid);
  if (debt <= 0) {
    showToast(m.name + " has no outstanding sessions");
    return;
  }
  if (
    !(await showConfirm({
      title: "Mark all as paid",
      tone: "info",
      message: `Mark "${m.name}" as Paid in every unpaid session (outstanding ${fmt(debt)})?`,
      yesText: "Yes!",
      noText: "Cancel",
    }))
  )
    return;
  let count = 0;
  sessions.forEach((s) => {
    const sm = s.members.find((x) => x.id === mid);
    if (sm && !sm.paid && calcMemberAmount(s, mid) > 0) {
      sm.paid = true;
      count++;
    }
  });
  ss("hl_sessions", sessions);
  renderMembers();
  renderSessions();
  showToast(
    "✓ " +
      m.name +
      " marked paid in " +
      count +
      " session" +
      (count > 1 ? "s" : ""),
  );
}

function memberTotals(mid) {
  let played = 0,
    owed = 0,
    paid = 0;
  sessions.forEach((s) => {
    const p = s.members.find((m) => m.id === mid);
    if (!p) return;
    played++;
    const amt = calcMemberAmount(s, mid);
    if (p.paid) paid += amt;
    else owed += amt;
  });
  return { played, owed, paid };
}
function memberStats(mid) {
  const { played, owed, paid } = memberTotals(mid);
  if (played === 0) return "No sessions played";
  return played + " sessions · Owed: " + fmt(owed) + " · Paid: " + fmt(paid);
}
