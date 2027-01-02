// ─── TẠO BUỔI CHƠI TỪ TIN NHẮN ────────────────────────────────────
// Dán tin nhắn tính tiền, xem lại rồi bấm tạo. Số tiền từng người được giữ
// đúng như đã ghi (session.amounts), app không chia lại.
let pasted = null; // kết quả parseSessionText()
let pastedPicks = {}; // nameKey → id thành viên hoặc "new", do người dùng chọn
const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function openPasteSession() {
  pastedPicks = {};
  document.getElementById("ps-text").value = "";
  document.getElementById("ps-date").value = "";
  readPastedSession();
  openModal("modal-paste-session");
  document.getElementById("ps-text").focus();
}
function findPastedMember(raw) {
  const picked = pastedPicks[nameKey(raw)];
  if (picked !== undefined) return picked;
  const list = members.filter((m) => !m.pending);
  return matchMessengerName(raw, list, ls("hl_messenger_aliases") || {});
}
function readPastedSession() {
  pasted = parseSessionText(
    document.getElementById("ps-text").value,
    (name) => !!findPastedMember(name),
  );
  document.getElementById("ps-date").value = pasted.date;
  renderPastedSession();
}
function pickPastedMember(i, id) {
  pastedPicks[nameKey(pasted.people[i].raw)] = id;
  renderPastedSession();
}
function weekdayOf(iso) {
  return new Date(iso + "T00:00:00").getDay();
}

function renderPastedSession() {
  const empty = !document.getElementById("ps-text").value.trim();
  document.getElementById("ps-preview").hidden = empty;
  const { costs, people, unread, weekday } = pasted;
  const date = document.getElementById("ps-date").value;
  const ids = people.map((p) => findPastedMember(p.raw));
  const keys = ids.map((id, i) => (id === "new" ? "new:" + nameKey(people[i].raw) : id));
  const isDuplicate = (i) => !!keys[i] && keys.indexOf(keys[i]) !== keys.lastIndexOf(keys[i]);

  document.getElementById("ps-costs").innerHTML = costs
    .map(
      (c) => `<div class="settle-row"><span>${esc(c.name)}${c.qty ? `<small>${esc(c.qty)}</small>` : ""}</span><b>${fmt(c.amount)}</b></div>`,
    )
    .join("");
  const options = members
    .filter((m) => !m.pending)
    .sort((a, b) => a.name.localeCompare(b.name, "vi"));
  document.getElementById("ps-people").innerHTML = people
    .map((p, i) => {
      const extra = [
        p.guests ? "+" + p.guests : "",
        p.noShow ? "no show" : "",
        p.note,
        isDuplicate(i) ? "⚠ same person twice" : "",
      ].filter(Boolean);
      const option = (id, label) =>
        `<option value="${esc(id)}" ${ids[i] === id ? "selected" : ""}>${esc(label)}</option>`;
      return `<div class="settle-row ps-person">
        <span>${esc(p.raw)}${extra.length ? `<small>${esc(extra.join(" · "))}</small>` : ""}</span>
        ${pickHtml(`<select aria-label="Member for ${esc(p.raw)}" onchange="pickPastedMember(${i},this.value)">
          ${option("", "Choose member…")}${option("new", `+ New: ${p.raw}`)}${options.map((m) => option(m.id, m.name)).join("")}
        </select>`, ids[i] && !isDuplicate(i) ? "" : "needed")}
        <b>${p.amount === null ? "auto" : fmt(p.amount)}</b>
      </div>`;
    })
    .join("");

  const problems = []; // phải sửa trước khi tạo
  if (!date) problems.push("Choose the date.");
  if (!costs.length) problems.push('No costs found. Write them like "Tiền sân: 200".');
  if (!people.length) problems.push('No players found. Write them like "Vĩ, Hào: 63,5".');
  const missing = ids.filter((id) => !id).length;
  if (missing) problems.push(`Choose a member for ${missing} name(s).`);
  if (people.some((_, i) => isDuplicate(i))) problems.push("The same person is listed twice.");

  const notes = []; // chỉ để lưu ý
  unread.forEach((line) => notes.push(`Not used: "${line}"`));
  if (date && weekday !== null && weekday !== weekdayOf(date))
    notes.push(`${fmtDate(date, false)} is a ${WEEKDAY_NAMES[weekdayOf(date)]}, but the message says ${WEEKDAY_NAMES[weekday]}. Check the date.`);
  if (date && sessions.some((s) => s.date === date))
    notes.push("There is already a session on this date.");
  const total = costs.reduce((sum, c) => sum + c.amount, 0);
  const typed = people.length > 0 && people.every((p) => p.amount !== null);
  const paying = people.reduce((sum, p) => sum + (p.amount || 0), 0);
  if (typed && costs.length && paying < total)
    notes.push(`Players pay ${fmt(total - paying)} less than the total cost.`);
  if (typed && costs.length && paying > total + people.length * 1000)
    notes.push(`Players pay ${fmt(paying - total)} more than the total cost.`);

  document.getElementById("ps-total").textContent =
    `Total cost ${fmt(total)}` + (typed ? ` · Players pay ${fmt(paying)}` : "");
  document.getElementById("ps-notes").innerHTML = [
    ...problems.map((x) => `<div class="ps-problem">${esc(x)}</div>`),
    ...notes.map((x) => `<div>${esc(x)}</div>`),
  ].join("");
  document.getElementById("ps-create").disabled = empty || problems.length > 0;
}

function createPastedSession() {
  renderPastedSession(); // danh sách thành viên có thể vừa đổi từ máy khác
  if (document.getElementById("ps-create").disabled) return;
  const aliases = ls("hl_messenger_aliases") || {};
  let addedMember = false;
  const players = pasted.people.map((p) => {
    let id = findPastedMember(p.raw);
    if (id === "new") {
      id = uid();
      members.push({ id, name: p.raw, type: "casual" });
      addedMember = true;
    } else if (pastedPicks[nameKey(p.raw)]) {
      aliases[nameKey(p.raw)] = id; // lần sau tự nhận ra
    }
    return { ...p, id };
  });
  if (addedMember) saveMembers();
  ss("hl_messenger_aliases", aliases);

  const date = document.getElementById("ps-date").value;
  const ids = players.map((p) => p.id);
  const amounts = {};
  players.forEach((p) => {
    if (p.amount !== null) amounts[p.id] = p.amount;
  });
  const emoji = (name) =>
    isCourtFeeCost(name) ? "🏟️" : isWaterCost(name) ? "💧" : isShuttleCost(name) ? "🏸" : "🗒️";
  const session = {
    id: uid(),
    date,
    note: WEEKDAY_NAMES[weekdayOf(date)],
    address: "",
    mapsUrl: "",
    costs: pasted.costs.map((c) => ({
      id: uid(),
      name: c.name,
      emoji: emoji(c.name),
      amount: c.amount,
      qty: c.qty,
      memberIds: [...ids],
    })),
    members: players.map((p) => ({
      id: p.id,
      name: members.find((m) => m.id === p.id).name,
      paid: false,
      guestCount: p.guests,
      noShowCount: p.noShow,
      ...(p.note ? { note: p.note } : {}),
    })),
    ...(Object.keys(amounts).length ? { amounts } : {}),
  };
  sessions.push(session);
  saveSessions();
  closeModal("modal-paste-session");
  renderSessions();
  openDetail(session.id);
  showToast("New session created");
}
