// ─── ĐỌC TIN NHẮN TÍNH TIỀN → DỮ LIỆU BUỔI CHƠI ───────────────────
// Ngược lại với buildSessionText(). Ví dụ:
//   T7--- 2/ 10
//
//   Tiền sân: 200 (37k 25p)
//   Tiền nước: 20
//
//   Vĩ, Hào, Mike: 63,5
//   Dương: 56 (ko đánh 25p)
// Số dưới 1000 là nghìn đồng. Trả về
//   { date, weekday, costs: [{name, amount, qty}],
//     people: [{raw, guests, amount|null, note, noShow}], unread: [dòng] }
const AMOUNT_RE = "(\\d[\\d.,]*)\\s*(k|nghìn|ngàn|đ|₫|vnd|vnđ)?(?![\\p{L}\\d/])(.*)$";
const LINE_WITH_COLON = new RegExp("^(.+?)\\s*[:=]\\s*" + AMOUNT_RE, "iu");
const LINE_NO_COLON = new RegExp("^([^\\d]+?)[\\s–-]+" + AMOUNT_RE, "iu");
const NOT_COMING_RE = /^(\d+)?\s*(ko|k|không|khong|hok)\s+(đi|di)$/iu;

function parseAmount(digits, unit) {
  const s = digits.replace(/[.,]+$/, "");
  const isK = /^(k|nghìn|ngàn)$/i.test(unit || "");
  const grouped = /^\d{1,3}([.,]\d{3})+$/.test(s); // 200.000
  const n = grouped
    ? Number(s.replace(/[.,]/g, ""))
    : parseFloat(s.replace(",", "."));
  const inK = isK || (!unit && !grouped && n < 1000);
  return Math.round(inK ? n * 1000 : n);
}
function isoDay(d) {
  const two = (n) => String(n).padStart(2, "0");
  return d.getFullYear() + "-" + two(d.getMonth() + 1) + "-" + two(d.getDate());
}
// Không ghi năm → ngày gần nhất đã qua (cho phép tối đa 7 ngày tới).
function parseHeader(line, today) {
  const m = line.match(/(\d{1,2})\s*[/.-]\s*(\d{1,2})(?:\s*[/.-]\s*(\d{4}|\d{2}))?(?!\d)/);
  if (!m) return null;
  const build = (year) => {
    const d = new Date(year, m[2] - 1, +m[1]);
    return d.getMonth() === m[2] - 1 && d.getDate() === +m[1] ? d : null;
  };
  const limit = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 7);
  const years = m[3]
    ? [m[3].length === 2 ? 2000 + +m[3] : +m[3]]
    : [1, 0, -1, -2, -3, -4].map((n) => limit.getFullYear() + n);
  const date = years.map(build).find((d) => d && (m[3] || d <= limit));
  if (!date) return null;
  const day = line.match(/(?:^|[^\p{L}])(?:(cn|chủ nhật)|(?:t|thứ)\s*([2-7]))(?![\p{L}\d/])/iu);
  return {
    date: isoDay(date),
    weekday: day ? (day[1] ? 0 : day[2] - 1) : null, // như Date.getDay()
  };
}
function parseNames(text) {
  return text
    .split(/[,;&]|\+(?!\s*\d)|\s+và\s+/iu)
    .map((x) => x.trim())
    .filter(Boolean)
    .map((x) => {
      // "Huy(3)" = 3 người tính cả Huy; "Huy +2" = Huy và 2 khách
      const m = x.match(/^(.*?)\s*(?:\(\s*(\d+)\s*\)|\+\s*(\d+))$/);
      if (!m || !m[1]) return { raw: x, guests: 0 };
      return { raw: m[1], guests: m[2] ? Math.max(0, m[2] - 1) : +m[3] };
    });
}
// isMember(name) → có phải tên thành viên không
function parseSessionText(text, isMember, today = new Date()) {
  const out = { date: "", weekday: null, costs: [], people: [], unread: [] };
  const looksLikeCost = (label) =>
    /^(tien|phi|chi phi)(_|$)|^(san|nuoc|cau|court|water|shuttle)(_|$)/.test(nameKey(label)) &&
    !isMember(label);
  let lines = text
    .normalize("NFC")
    .split(/\r?\n/)
    .map((x) => x.replace(/\s+/g, " ").trim());
  const first = lines.findIndex(Boolean);
  const header = first >= 0 && parseHeader(lines[first], today);
  if (header) {
    Object.assign(out, header);
    lines = lines.slice(first + 1);
  }
  const blocks = lines.join("\n").split(/\n{2,}/);
  blocks.forEach((block) => {
    const rows = block.split("\n").filter(Boolean).map((line) => {
      const m = line.match(LINE_WITH_COLON) || (!/[:=]/.test(line) && line.match(LINE_NO_COLON));
      return { line, m };
    });
    const hasCosts = rows.some((r) => r.m && looksLikeCost(r.m[1]));
    rows.forEach(({ line, m }) => {
      if (!m) {
        // Chỉ có tên, không có số tiền → để app tự chia.
        const names = parseNames(line);
        if (names.length && names.every((n) => isMember(n.raw)))
          names.forEach((n) => out.people.push({ ...n, amount: null, note: "", noShow: 0 }));
        else out.unread.push(line);
        return;
      }
      const amount = parseAmount(m[2], m[3]);
      let note = m[4].trim();
      if (/^\([^()]*\)$/.test(note)) note = note.slice(1, -1).trim();
      const names = parseNames(m[1]);
      if (
        looksLikeCost(m[1]) ||
        (hasCosts && names.length === 1 && !isMember(names[0].raw))
      ) {
        out.costs.push({ name: m[1], amount, qty: note });
        return;
      }
      const absent = note.match(NOT_COMING_RE);
      names.forEach((n) =>
        out.people.push({
          ...n,
          amount,
          note: absent ? "" : note,
          noShow: absent ? Math.min(+absent[1] || 1 + n.guests, 1 + n.guests) : 0,
        }),
      );
    });
  });
  return out;
}
