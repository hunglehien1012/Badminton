// ─── WHO IS LATE PAYING ───────────────────────────────────────────
// Shared by the app and by the daily phone reminder (scripts/reminder/send.js,
// which runs outside the browser), so this file must not touch the page.
const OVERDUE_DAYS = 3; // late once MORE than this many days have passed
function daysBetween(fromIso, toIso) {
  return Math.round((Date.parse(toIso) - Date.parse(fromIso)) / 86400000);
}
// → [{ id, name, amount, days, sessions: [{ id, date, amount }] }], latest payer
// first; sessions oldest first; days: age of the oldest one.
function overdueMembers(sessions, todayIso) {
  const late = {};
  [...sessions]
    .sort((a, b) => a.date.localeCompare(b.date))
    .forEach((s) => {
      const days = daysBetween(s.date, todayIso);
      if (!(days > OVERDUE_DAYS)) return;
      s.members.forEach((m) => {
        if (m.paid) return;
        const amount = calcMemberAmount(s, m.id);
        if (!(amount > 0)) return;
        const person = (late[m.id] ||= { id: m.id, amount: 0, days, sessions: [] });
        person.name = m.name;
        person.amount += amount;
        person.sessions.push({ id: s.id, date: s.date, amount });
      });
    });
  return Object.values(late).sort((a, b) => b.days - a.days || b.amount - a.amount);
}
// Short text for a notification: { title, body }.
function overdueSummary(list) {
  const k = (n) => Math.round(n / 1000).toLocaleString("en-US") + "k";
  const total = list.reduce((sum, p) => sum + p.amount, 0);
  const shown = list.slice(0, 6).map((p) => `${p.name} ${k(p.amount)}`);
  const more = list.length - shown.length;
  return {
    title: `${list.length} người chưa trả quá ${OVERDUE_DAYS} ngày · ${k(total)}`,
    body: shown.join(", ") + (more > 0 ? ` và ${more} người khác` : ""),
  };
}
