// ─── MEMBERS TAB ──────────────────────────────────────────────────
// The roster is shared through Firebase (MEMBERS_ROOT): voters read it to
// validate names, and every admin device keeps the same list (see listSync.js).
// Call after EVERY change to `members`.
async function saveMembers() {
  ss("hl_members", members);
  if (!fbReady()) return;
  // Also waits for sign-in to settle, so the write can't race it.
  if (await isAdminSessionExpired()) {
    showAdminExpiredBanner();
    return; // kept on this device; sent by restoreAdminSession()
  }
  membersSync.sync();
}
const membersSync = createListSync({
  root: MEMBERS_ROOT,
  listKey: "hl_members",
  baseKey: "hl_members_base",
  load: () => members,
  save: (list) => {
    members = list;
    ss("hl_members", members);
  },
  encode: (m) => JSON.parse(JSON.stringify(m)), // Firebase rejects undefined
  decode: (v) => v,
  // A voter's device must never push its own, mostly empty list.
  canMerge: () => !!ls("hl_admin"),
  canPush: () => IS_LOCAL_ENV || isAdminSignedIn(),
  firstBase: firstMembersBase,
  onRemote: showRemoteMembers,
  onChange: refreshMembersTab,
  onError: (err) => {
    console.error("[sync] members", err);
    if (!ls("hl_admin")) return;
    if (isPermissionDenied(err)) showAdminExpiredBanner();
    else showToast("Couldn't sync members to Firebase (see console)");
  },
});
// First sync on this device. Only the computer that already holds sessions can
// have members Firebase has never seen; anywhere else, extra names are leftovers
// from visiting as a voter, so the shared list wins.
function firstMembersBase(list, remote) {
  // Edits an older version of the app couldn't send.
  if (ls("hl_unsynced_members")) {
    localStorage.removeItem("hl_unsynced_members");
    return {};
  }
  const base = {};
  list.forEach((m) => {
    if (remote[m.id] || !sessions.length) base[m.id] = canonical(m);
  });
  return base;
}
function refreshMembersTab() {
  const tab = document.getElementById("tab-members");
  if (tab.classList.contains("active")) renderMembers();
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
async function initMembersSync() {
  if (!fbReady()) return;
  await ensureFirebaseAuth(); // "auth != null" must hold before touching MEMBERS_ROOT
  membersSync.start();
}
function showRemoteMembers(remote) {
  publicMembers = Object.values(remote);
  if (!ls("hl_admin")) {
    // Voters just remember every name they have seen.
    const added = publicMembers.filter(
      (rm) => !members.some((m) => m.id === rm.id),
    );
    if (added.length) {
      members.push(...added);
      ss("hl_members", members);
    }
  }
  const picker = document.getElementById("modal-name-picker");
  if (picker && picker.classList.contains("open")) {
    const q = document.getElementById("np-search");
    renderNamePickerList(q ? q.value : "");
  }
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
  saveSessions();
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
