// ─── LIÊN KẾT BUỔI ↔ VOTE: đồng bộ chi phí lên Firebase ────────────
// Sessions sống trong localStorage (riêng từng máy admin), nhưng trang vote
// công khai chỉ đọc được Firebase. Vì vậy khi 1 session được gắn với 1 poll
// (session.pollId), ta đẩy 1 bản snapshot chi phí lên polls/{pid}/sessionCost
// để BẤT KỲ ai có link vote cũng xem được (tab "Thanh toán"), dù họ không
// phải là admin và không có quyền truy cập localStorage của admin.
function syncSessionCostToPoll(session) {
  if (!session || !session.pollId) return;
  writeSessionCost(session.pollId, sessionCostSnapshot(session));
}
// Ghi (hoặc xóa, khi cost = null) phần chi phí trên poll. Poll được đánh dấu
// "chưa đồng bộ" cho tới khi Firebase nhận, để nếu mất phiên admin hay mất mạng
// thì gửi lại sau thay vì trang vote giữ số tiền cũ mà không ai biết.
async function writeSessionCost(pollId, cost) {
  setCostUnsynced(pollId, true);
  if (!fbReady()) return;
  if (await isAdminSessionExpired()) {
    showAdminExpiredBanner();
    return;
  }
  try {
    await fdb.ref(POLLS_ROOT + "/" + pollId + "/sessionCost").set(cost);
    setCostUnsynced(pollId, false);
  } catch (err) {
    console.error("Sync session cost to poll failed", err);
    setCostUnsynced(pollId, true);
    if (isPermissionDenied(err)) showAdminExpiredBanner();
    else showToast("Couldn't update the vote's Payment page");
  }
}
function setCostUnsynced(pollId, unsynced) {
  const list = (ls("hl_unsynced_costs") || []).filter((id) => id !== pollId);
  if (unsynced) list.push(pollId);
  ss("hl_unsynced_costs", list);
}
// Gửi lại những gì chưa đồng bộ: sau khi đăng nhập lại và mỗi lần mở app.
async function pushUnsyncedSessionCosts() {
  const list = ls("hl_unsynced_costs") || [];
  if (!list.length || !fbReady() || (await isAdminSessionExpired())) return;
  for (const pollId of list) {
    try {
      const snap = await fdb
        .ref(POLLS_ROOT + "/" + pollId + "/status")
        .once("value");
      if (!snap.val()) {
        setCostUnsynced(pollId, false); // vote đã bị xóa, đừng tạo lại
        continue;
      }
    } catch (err) {
      console.error("Couldn't check poll before syncing", err);
      continue;
    }
    const session = sessions.find((s) => s.pollId === pollId);
    await writeSessionCost(
      pollId,
      session ? sessionCostSnapshot(session) : null,
    );
  }
}
function sessionCostSnapshot(session) {
  const activeMembers = session.members.filter(
    (m) => calcMemberAmount(session, m.id) > 0,
  );
  const costs = session.costs.map((c) => {
    const names = c.memberIds.map((id) => {
      const m = session.members.find((mm) => mm.id === id);
      const nm = m ? m.name : id;
      const g = m && m.guestCount ? m.guestCount : 0;
      return g > 0 ? `${nm} +${g}` : nm;
    });
    // Divide by weighted headcount (each member's seat + their guests, minus
    // any no-show weight on non-court-fee lines) so the /person figure
    // matches what members actually owe — see memberWeightForCost.
    const lineWeight = c.memberIds.reduce(
      (sum, id) => sum + memberWeightForCost(session, id, c),
      0,
    );
    const split = sessionCourtSplit(session, c);
    // With early leavers, /person is the price for staying the whole time.
    // Amounts typed by hand don't come from an even split: no /person price.
    const perPerson = session.amounts
      ? null
      : split
      ? c.amount * split.fullShare
      : lineWeight > 0
        ? c.amount / lineWeight
        : 0;
    return {
      name: c.name || "Cost",
      emoji: c.emoji || "🗒️",
      amount: c.amount,
      perPerson,
      names,
      ...(split ? { slots: slotAmounts(split, c.amount) } : {}),
    };
  });
  const membersSnap = activeMembers.map((m) => ({
    name: m.name,
    avatar: defaultAvatarFor(m.name) || null,
    amount: calcMemberAmount(session, m.id),
    paid: !!m.paid,
    extra: m.guestCount || 0,
    noShow: !!(m.noShowCount && m.noShowCount > 0),
    noShowCount: m.noShowCount || 0,
    ...sessionLeftInfo(session, m.id),
  }));
  const total = session.costs.reduce((s, c) => s + (c.amount || 0), 0);
  const collected = membersSnap
    .filter((m) => m.paid)
    .reduce((s, m) => s + m.amount, 0);
  const splitCount = activeMembers.reduce(
    (sum, m) => sum + memberWeight(session, m.id),
    0,
  );
  return {
    sessionId: session.id,
    date: session.date,
    note: session.note || "",
    total,
    collected,
    pending: total - collected,
    costs,
    members: membersSnap,
    splitCount,
    updatedAt: Date.now(),
  };
}

function clearPollSessionCost(pollId) {
  if (pollId) writeSessionCost(pollId, null);
}

// Link/unlink an existing session to a poll from the admin's Vote list, so
// the "Thanh toán" tab on the public vote page can show its cost breakdown.
// Passing sid="" unlinks whichever session is currently attached to pid.
function linkPollToSession(pid, sid) {
  if (!sid) {
    const cur = sessions.find((x) => x.pollId === pid);
    if (cur) {
      delete cur.pollId;
      saveSessions();
    }
    clearPollSessionCost(pid);
    renderPollList();
    showToast("Session unlinked");
    return;
  }
  const s = sessions.find((x) => x.id === sid);
  if (!s) return;
  // A poll can only be linked to one session — clear any previous link
  sessions.forEach((x) => {
    if (x.pollId === pid && x.id !== sid) delete x.pollId;
  });
  // The vote it was linked to before goes back to its own costs.
  if (s.pollId && s.pollId !== pid) clearPollSessionCost(s.pollId);
  s.pollId = pid;
  saveSessions();
  syncSessionCostToPoll(s);
  renderPollList();
  showToast("Session linked to vote");
}

