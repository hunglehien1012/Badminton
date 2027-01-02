// ─── IMPORT VOTERS FROM A MESSENGER SCREENSHOT ────────────────────
// Messenger has no official API for reading group polls, so the admin feeds in
// screenshots of a poll option's voter list instead. Text is recognized right
// in the browser (Tesseract.js, loaded only when first needed) — the images
// are never uploaded. Nothing is saved until the admin reviews the names.
const TESSERACT_SRC =
  "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js";
const TESSERACT_SRI =
  "sha384-GJqSu7vueQ9qN0E9yLPb3Wtpd7OrgK8KmYzC8T1IysG1bcvxvIO4qtYR/D3A991F";
let miPid = null;
// One group per poll option found in the screenshots:
// [{label, expected, optionId, rows: [{raw, confidence, memberId, newName, skipped, manual}]}]
// label/expected come from Messenger's "7 votes for Go" title (null if unread);
// optionId "" = not chosen yet; memberId "" = nobody, "new" = create newName on save.
let miGroups = [];
// Open member picker: {gi, i, index}, i = null for "add someone", index = the
// highlighted list entry (-1 = none).
let miPicker = null;
let miBusy = false;
let miRun = 0; // bumped on every open, so OCR results of a closed import are dropped
let _tesseractPromise = null;

function loadTesseract() {
  if (!_tesseractPromise) {
    _tesseractPromise = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = TESSERACT_SRC;
      s.integrity = TESSERACT_SRI;
      s.crossOrigin = "anonymous";
      s.onload = () => resolve(window.Tesseract);
      s.onerror = () => {
        _tesseractPromise = null; // allow a retry
        s.remove();
        reject(new Error("Couldn't load the text reader"));
      };
      document.head.appendChild(s);
    });
  }
  return _tesseractPromise;
}

// Upscale small screenshots, go grayscale, and invert dark mode: Tesseract
// reads dark text on a light background far more reliably.
async function prepareImageForOcr(file) {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(3, Math.max(1, 1600 / bmp.width));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * scale);
  c.height = Math.round(bmp.height * scale);
  const ctx = c.getContext("2d");
  ctx.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  const img = ctx.getImageData(0, 0, c.width, c.height);
  const d = img.data;
  let sum = 0;
  for (let i = 0; i < d.length; i += 4) {
    d[i] = d[i + 1] = d[i + 2] =
      0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    sum += d[i];
  }
  if (sum / (d.length / 4) < 110) {
    for (let i = 0; i < d.length; i += 4)
      d[i] = d[i + 1] = d[i + 2] = 255 - d[i];
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

function editDistance(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++)
      cur[j] = Math.min(
        prev[j] + 1,
        cur[j - 1] + 1,
        prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    prev = cur;
  }
  return prev[b.length];
}
// Longer names tolerate more misread letters; short ones must be exact.
function isCloseKey(a, b) {
  const len = Math.min(a.length, b.length);
  return editDistance(a, b) <= (len >= 10 ? 2 : len >= 5 ? 1 : 0);
}

// Returns a member id only when exactly one member fits; anything ambiguous
// is left for the admin to choose.
function matchMessengerName(raw, list, aliases) {
  const key = nameKey(raw);
  const only = (arr) => (arr.length === 1 ? arr[0].id : "");
  const aliased = aliases[key];
  if (aliased && list.some((m) => m.id === aliased)) return aliased;
  const exact = list.filter((m) => nameKey(m.name) === key);
  if (exact.length) return only(exact);
  const nicknames = Object.entries(NICKNAMES).map(([k, v]) => [nameKey(k), nameKey(v)]);
  const nicknamed = (test) =>
    list.filter((m) =>
      nicknames.some(([nick, name]) => name === nameKey(m.name) && test(nick)),
    );
  const exactNick = nicknamed((nick) => nick === key);
  if (exactNick.length) return only(exactNick);
  const aliasIds = new Set(
    Object.keys(aliases)
      .filter((k) => isCloseKey(k, key))
      .map((k) => aliases[k]),
  );
  const closeAlias = list.filter((m) => aliasIds.has(m.id));
  if (closeAlias.length) return only(closeAlias);
  // A remembered full name with stray letters read from the photo next to it:
  // "Vy Thang Kiến Tường".
  const insideIds = new Set(
    Object.keys(aliases)
      .filter((k) => k.includes("_") && `_${key}_`.includes(`_${k}_`))
      .map((k) => aliases[k]),
  );
  const insideAlias = list.filter((m) => insideIds.has(m.id));
  if (insideAlias.length) return only(insideAlias);
  const close = list.filter((m) => isCloseKey(nameKey(m.name), key));
  if (close.length) return only(close);
  // "Nguyễn Văn Hào" on Facebook ↔ "Hào" in the app: every word of the
  // member's name has to appear. The most specific name wins.
  const words = key.split("_");
  const inside = list.filter((m) =>
    nameKey(m.name)
      .split("_")
      .every((w) => words.includes(w)),
  );
  // Nicknames must be read exactly: "Trường" is one letter away from "Tường".
  const nickInside = nicknames.filter(([nick]) => `_${key}_`.includes(`_${nick}_`));
  const size = (k) => k.split("_").length;
  const found = [
    ...inside.map((m) => ({ id: m.id, size: size(nameKey(m.name)) })),
    ...nickInside.flatMap(([nick, name]) =>
      list
        .filter((m) => nameKey(m.name) === name)
        .map((m) => ({ id: m.id, size: size(nick) })),
    ),
  ];
  const best = Math.max(0, ...found.map((f) => f.size));
  const ids = new Set(found.filter((f) => f.size === best).map((f) => f.id));
  return ids.size === 1 ? [...ids][0] : "";
}

function cleanOcrLine(line) {
  return line
    .normalize("NFC")
    .replace(/[^\p{L}\p{M}\s'’.\-]/gu, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s'’.\-]+|[\s'’.\-]+$/g, "");
}

// Below this, unmatched text is almost always shapes in a profile photo.
const MI_MIN_CONFIDENCE = 50;
function miMembers() {
  return members.filter((m) => !m.pending);
}
// Title of Messenger's voter list: "7 votes for Go" / "1 vote for Sủi".
const MI_TITLE_RE = /(\d+)\s+votes?\s+for\s+(.+)$/i;
function matchMessengerOption(label) {
  const options = pollOptions(pollsCache[miPid]);
  const remembered = (ls("hl_messenger_option_aliases") || {})[label];
  // By label, not id: every poll has its own option ids.
  const wanted = [label, remembered].filter(Boolean).map(optionKey);
  const hit = options.find((o) => wanted.includes(optionKey(o.label)));
  return hit ? hit.id : "";
}
// Unlike nameKey, keeps "+" so "+1" and "1" stay different options.
function optionKey(label) {
  return stripDiacritics(label).toLowerCase().replace(/\s+/g, " ").trim();
}
// Drops everything read from the profile photos. Names all start at the same x,
// so that column is found first, then any word left of it is thrown away. The
// title sits above the photos and is kept whole.
function dropAvatarText(lines, imageWidth) {
  const near = imageWidth * 0.015;
  const isTitle = (line) => MI_TITLE_RE.test(line.text.trim());
  const rows = lines.filter((line) => !isTitle(line));
  const starts = rows
    .flatMap((line) => line.words.filter((w) => w.confidence >= 70))
    .map((w) => w.bbox.x0)
    .sort((a, b) => a - b);
  // The x shared by the most lines; the leftmost one when tied.
  let column = null;
  let most = 1; // a single line can't show where the column is
  starts.forEach((x) => {
    const count = rows.filter((line) =>
      line.words.some(
        (w) => w.confidence >= 70 && w.bbox.x0 >= x && w.bbox.x0 <= x + near,
      ),
    ).length;
    if (count > most) {
      most = count;
      column = x;
    }
  });
  if (column === null) return lines;
  return lines.flatMap((line) => {
    if (isTitle(line)) return [line];
    const words = line.words.filter((w) => w.bbox.x0 >= column - near);
    if (!words.length) return [];
    return [
      {
        text: words.map((w) => w.text).join(" "),
        confidence: words.reduce((sum, w) => sum + w.confidence, 0) / words.length,
      },
    ];
  });
}
// Adds the lines ({text, confidence}) of ONE screenshot. Screenshots of the same option (a long
// list captured in parts) are merged into one group.
function addMiImage(lines) {
  let label = null;
  let expected = null;
  const nameLines = lines.filter((line) => {
    const m = label === null && MI_TITLE_RE.exec(line.text.trim());
    if (!m) return true;
    expected = parseInt(m[1], 10);
    label = m[2].trim();
    return false;
  });
  let group = miGroups.find(
    (g) =>
      (g.label === null ? null : optionKey(g.label)) ===
      (label === null ? null : optionKey(label)),
  );
  if (!group) {
    group = {
      label,
      expected,
      optionId: label === null ? "" : matchMessengerOption(label),
      rows: [],
    };
    miGroups.push(group);
  }
  const aliases = ls("hl_messenger_aliases") || {};
  const seen = new Set(group.rows.map((r) => nameKey(r.raw)));
  nameLines.forEach((line) => {
    const raw = cleanOcrLine(line.text);
    const key = nameKey(raw);
    if (key.replace(/_/g, "").length < 2 || seen.has(key)) return;
    const memberId = matchMessengerName(raw, miMembers(), aliases);
    if (!memberId && line.confidence < MI_MIN_CONFIDENCE) return;
    seen.add(key);
    group.rows.push({ raw, confidence: line.confidence, memberId });
  });
}

function openMessengerImport(pid) {
  if (!pollsCache[pid]) return;
  miPid = pid;
  miGroups = [];
  miPicker = null;
  miBusy = false;
  miRun++;
  document.getElementById("mi-popover").hidden = true;
  clearMiPreviews();
  setMiStatus("");
  renderMiRows();
  openModal("modal-messenger-import");
}

async function readMessengerImages(fileList) {
  const files = Array.from(fileList || []).filter((f) =>
    f.type.startsWith("image/"),
  );
  if (!files.length || miBusy) return;
  const run = miRun;
  const say = (msg, tone) => {
    if (run === miRun) setMiStatus(msg, tone);
  };
  miBusy = true;
  addMiPreviews(files);
  renderMiRows();
  let worker = null;
  try {
    say("Loading the text reader… (the first time can take a while)");
    const T = await loadTesseract();
    worker = await T.createWorker("vie");
    // Sparse text: a voter list is short separate lines, not paragraphs.
    await worker.setParameters({ tessedit_pageseg_mode: "11" });
    for (let i = 0; i < files.length; i++) {
      say(`Reading image ${i + 1}/${files.length}…`);
      const canvas = await prepareImageForOcr(files[i]);
      const { data } = await worker.recognize(canvas);
      if (run !== miRun) return;
      addMiImage(dropAvatarText(data.lines, canvas.width));
    }
    if (miGroups.some((g) => g.rows.length)) say("");
    else say("No names found. Try a clearer screenshot.", "warn");
  } catch (err) {
    console.error("[messenger-import]", err);
    say(
      "Couldn't read the image. Check your connection and try again.",
      "warn",
    );
  } finally {
    if (worker) worker.terminate();
    if (run === miRun) {
      miBusy = false;
      renderMiRows();
    }
  }
}

// ── Member picker: one floating, searchable list shared by every row ──
const MI_CHECK = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 13l4 4L19 7"/></svg>`;
const MI_CHEVRON = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 9l-7 7-7-7"/></svg>`;
function miAvatar(name) {
  const tone = avatarToneFor({ name });
  return `<span class="mi-avatar" style="background:${tone.bg};color:${tone.text}">${esc(initials(name))}</span>`;
}
function miTriggerId(gi, i) {
  return `mi-trigger-${gi}-${i === null ? "add" : i}`;
}
function miActiveRow() {
  return miPicker && miPicker.i !== null
    ? miGroups[miPicker.gi].rows[miPicker.i]
    : null;
}
function toggleMiPicker(gi, i) {
  if (miPicker && miPicker.gi === gi && miPicker.i === i) {
    closeMiPicker();
    return;
  }
  miPicker = { gi, i, index: -1 };
  renderMiRows();
  const row = miActiveRow();
  document.getElementById("mi-skip").hidden = !row;
  document.getElementById("mi-skip-check").hidden = !(row && row.skipped);
  document.getElementById("mi-new-form").hidden = true;
  const search = document.getElementById("mi-search");
  search.value = "";
  // Start on the current choice; with none, nothing is highlighted, so a stray
  // Enter can't pick somebody.
  miPicker.index = row
    ? miPickerItems("").findIndex((m) => m.id === row.memberId)
    : -1;
  renderMiPickerList();
  document.getElementById("mi-popover").hidden = false;
  positionMiPicker();
  search.focus();
}
function closeMiPicker() {
  if (!miPicker) return;
  const id = miTriggerId(miPicker.gi, miPicker.i);
  miPicker = null;
  document.getElementById("mi-popover").hidden = true;
  renderMiRows();
  const trigger = document.getElementById(id);
  if (trigger) trigger.focus();
}
function positionMiPicker() {
  if (!miPicker) return;
  const pop = document.getElementById("mi-popover");
  const r = document
    .getElementById(miTriggerId(miPicker.gi, miPicker.i))
    .getBoundingClientRect();
  const { offsetWidth: w, offsetHeight: h } = pop;
  const left = Math.min(Math.max(12, r.right - w), innerWidth - w - 12);
  const below = r.bottom + 8;
  const top = below + h <= innerHeight - 12 ? below : Math.max(12, r.top - h - 8);
  pop.style.left = left + "px";
  pop.style.top = top + "px";
}
// Ignores accents and case, so "hung" finds "Hùng".
function miPickerItems(query) {
  const q = optionKey(query);
  return miMembers()
    .filter((m) => optionKey(m.name).includes(q))
    .sort((a, b) => a.name.localeCompare(b.name, "vi"));
}
function renderMiPickerList() {
  const search = document.getElementById("mi-search");
  const query = search.value.trim();
  const row = miActiveRow();
  const items = miPickerItems(query);
  const used = new Set(
    miGroups[miPicker.gi].rows.filter((r) => r !== row).map((r) => r.memberId),
  );
  document.getElementById("mi-search-clear").hidden = !query;
  const list = document.getElementById("mi-list");
  list.innerHTML = items.length
    ? items
        .map((m, n) => {
          const selected = !!row && row.memberId === m.id;
          return `<div class="mi-item ${n === miPicker.index ? "active" : ""}" id="mi-item-${n}" role="option" aria-selected="${selected}" data-id="${esc(m.id)}" onclick="pickMiMember(this.dataset.id)">
        ${miAvatar(m.name)}<span class="mi-item-name">${esc(m.name)}</span>
        ${used.has(m.id) ? '<span class="mi-used">used</span>' : ""}${selected ? MI_CHECK : ""}
      </div>`;
        })
        .join("")
    : `<div class="mi-none">No members match “${esc(query)}”.<button type="button" class="mi-soft-btn" onclick="openMiNewForm()">+ Add “${esc(query)}”</button></div>`;
  const active = document.getElementById("mi-item-" + miPicker.index);
  if (active) {
    active.scrollIntoView({ block: "nearest" });
    search.setAttribute("aria-activedescendant", active.id);
  } else search.removeAttribute("aria-activedescendant");
}
function onMiSearch() {
  const has = document.getElementById("mi-search").value.trim();
  miPicker.index = has ? 0 : -1;
  renderMiPickerList();
}
function clearMiSearch() {
  const search = document.getElementById("mi-search");
  search.value = "";
  onMiSearch();
  search.focus();
}
function onMiSearchKey(e) {
  if (e.isComposing) return; // Vietnamese input method still building a letter
  const items = miPickerItems(e.target.value);
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    const next = miPicker.index + (e.key === "ArrowDown" ? 1 : -1);
    miPicker.index = Math.max(0, Math.min(items.length - 1, next));
    renderMiPickerList();
  } else if (e.key === "Enter") {
    e.preventDefault();
    const m = items[miPicker.index];
    if (m) pickMiMember(m.id);
  }
}
function pickMiMember(id) {
  const row = miActiveRow();
  if (row) Object.assign(row, { memberId: id, skipped: false });
  else {
    const m = members.find((x) => x.id === id);
    miGroups[miPicker.gi].rows.push({ raw: m.name, memberId: id, manual: true });
  }
  closeMiPicker();
}
function skipMiRow() {
  Object.assign(miActiveRow(), { memberId: "", skipped: true });
  closeMiPicker();
}
function openMiNewForm() {
  const row = miActiveRow();
  document.getElementById("mi-new-form").hidden = false;
  const input = document.getElementById("mi-new-name");
  input.value =
    document.getElementById("mi-search").value.trim() || (row ? row.raw : "");
  positionMiPicker();
  input.focus();
  input.select();
}
// Only marks the row: the member is created when the import is saved, so
// Cancel really does discard everything.
function confirmMiNewMember() {
  const name = document.getElementById("mi-new-name").value.trim();
  if (!name) return;
  const existing = miMembers().find((m) => nameKey(m.name) === nameKey(name));
  if (existing) {
    pickMiMember(existing.id);
    return;
  }
  if (isNameBlocked(name)) {
    showToast(`"${name}" isn't allowed as a name`);
    return;
  }
  const row = miActiveRow();
  const choice = { memberId: "new", newName: name, skipped: false };
  if (row) Object.assign(row, choice);
  else miGroups[miPicker.gi].rows.push({ raw: name, manual: true, ...choice });
  closeMiPicker();
}
function setMiOption(gi, optionId) {
  miGroups[gi].optionId = optionId;
  renderMiRows();
}
function miRowName(r) {
  if (r.memberId === "new") return r.newName;
  const m = r.memberId && members.find((x) => x.id === r.memberId);
  return m ? m.name : "";
}
// nameKey → name for one group; several rows can point at the same person.
function miGroupNames(group) {
  const byKey = new Map();
  group.rows.forEach((r) => {
    const name = miRowName(r);
    if (name) byKey.set(nameKey(name), name);
  });
  return byKey;
}
function miRowHtml(r, gi, i, duplicate) {
  const name = miRowName(r);
  const [tone, chip] = r.skipped
    ? ["grey", "Skipped"]
    : duplicate
      ? ["amber", "Duplicate"]
      : r.memberId === "new"
        ? ["blue", "New member"]
        : name
          ? ["green", "Matched"]
          : ["red", "Unmatched"];
  const meta = r.manual
    ? "Added by hand"
    : r.confidence === undefined
      ? ""
      : `OCR confidence: ${Math.round(r.confidence)}%`;
  const open = !!miPicker && miPicker.gi === gi && miPicker.i === i;
  return `<div class="mi-row ${open ? "open" : ""}">
    <div class="mi-row-text">
      <div class="mi-row-title"><span class="mi-raw">${esc(r.raw)}</span><span class="mi-chip ${tone}">${chip}</span></div>
      ${meta ? `<div class="mi-meta">${meta}</div>` : ""}
    </div>
    <button type="button" class="mi-trigger ${duplicate ? "dup" : ""}" id="${miTriggerId(gi, i)}" aria-haspopup="listbox" aria-expanded="${open}" aria-label="Member for ${esc(r.raw)}: ${esc(name || (r.skipped ? "skipped" : "not selected"))}" onclick="toggleMiPicker(${gi}, ${i})">
      ${name ? `${miAvatar(name)}<span class="mi-trigger-name">${esc(name)}</span>` : `<span class="mi-trigger-name empty">${r.skipped ? "— Skip —" : "Select member…"}</span>`}${MI_CHEVRON}
    </button>
  </div>`;
}
function renderMiRows() {
  const p = pollsCache[miPid];
  let total = 0;
  let missingOption = false;
  document.getElementById("mi-rows").innerHTML = miGroups
    .map((g, gi) => {
      const n = miGroupNames(g).size;
      total += n;
      if (n && !g.optionId) missingOption = true;
      const title = g.label === null ? "Voters" : `Messenger: ${g.label}`;
      const off = g.expected !== null && n !== g.expected;
      const seen = {};
      g.rows.forEach((r) => {
        const key = nameKey(miRowName(r) || "");
        seen[key] = (seen[key] || 0) + 1;
      });
      const addOpen = !!miPicker && miPicker.gi === gi && miPicker.i === null;
      return `<section class="mi-group">
      <div class="mi-group-hd">
        <div class="mi-row-text">
          <div class="mi-raw">${esc(title)}</div>
          <span class="mi-badge ${off ? "amber" : "green"}">${g.expected === null ? `${n} matched` : `${n} / ${g.expected} matched`}</span>
        </div>
        ${pickHtml(`<select data-title="Choose option" onchange="setMiOption(${gi}, this.value)" aria-label="Vote option for ${esc(title)}">
          <option value="">Choose option…</option>
          ${pollOptions(p)
            .map(
              (o) =>
                `<option value="${esc(o.id)}" ${o.id === g.optionId ? "selected" : ""}>${esc(o.label)}</option>`,
            )
            .join("")}
        </select>`, g.optionId ? "" : "needed")}
      </div>
      ${g.rows
        .map((r, i) => {
          const name = miRowName(r);
          return miRowHtml(r, gi, i, !!name && seen[nameKey(name)] > 1);
        })
        .join("")}
      <button type="button" class="mi-add" id="${miTriggerId(gi, null)}" aria-haspopup="listbox" aria-expanded="${addOpen}" onclick="toggleMiPicker(${gi}, null)"><span class="mi-plus">+</span>Add someone who was missed…</button>
    </section>`;
    })
    .join("");
  document.getElementById("mi-intro").hidden = !miGroups.length;
  document.getElementById("mi-empty").hidden = miBusy || miGroups.length > 0;
  const btn = document.getElementById("mi-save-btn");
  btn.disabled = miBusy || total === 0 || missingOption;
  btn.textContent = missingOption
    ? "Choose an option first"
    : total
      ? `Save (${total})`
      : "Save";
}
function setMiStatus(msg, tone) {
  const el = document.getElementById("mi-status");
  el.textContent = msg;
  el.className = tone || "";
}
function clearMiPreviews() {
  const wrap = document.getElementById("mi-previews");
  wrap.querySelectorAll("img").forEach((img) => URL.revokeObjectURL(img.src));
  wrap.innerHTML = "";
}
function addMiPreviews(files) {
  const wrap = document.getElementById("mi-previews");
  files.forEach((f) => {
    const img = document.createElement("img");
    img.src = URL.createObjectURL(f);
    img.alt = f.name || "Pasted screenshot";
    wrap.appendChild(img);
  });
}
function onMiDrag(e) {
  e.preventDefault();
  const over = e.type === "dragover";
  e.currentTarget.classList.toggle("over", over);
  if (e.type === "drop") readMessengerImages(e.dataTransfer.files);
}

async function saveMessengerImport() {
  const pid = miPid;
  const p = pollsCache[pid];
  if (!p || miBusy) return;
  // Collect per person first: one person may appear under several options.
  const people = new Map(); // nameKey → {name, optionIds}
  for (const g of miGroups) {
    const names = miGroupNames(g);
    if (!names.size) continue;
    if (!pollOptions(p).some((o) => o.id === g.optionId)) {
      showToast("Choose a vote option for every list first");
      return;
    }
    names.forEach((name, key) => {
      if (!people.has(key)) people.set(key, { name, optionIds: new Set() });
      people.get(key).optionIds.add(g.optionId);
    });
  }
  const votes = Object.entries(p.votes || {});
  const updates = {};
  const changes = []; // [name, added option labels]
  people.forEach(({ name, optionIds }, key) => {
    // Someone may already have voted in the app: extend that entry rather
    // than creating a second one for the same person.
    const found = votes.find(([, v]) => nameKey(v.name || "") === key);
    const current = found ? voteChoices(found[1]) : [];
    const added = [...optionIds].filter((id) => !current.includes(id));
    if (!added.length) return;
    if (found) {
      updates[`votes/${found[0]}/choices`] = [...current, ...added];
    } else {
      updates[`votes/msgr_${key}`] = {
        name,
        choices: added,
        at: Date.now(),
        nameKey: key,
      };
    }
    changes.push([
      name,
      pollOptions(p)
        .filter((o) => added.includes(o.id))
        .map((o) => o.label),
    ]);
  });
  miBusy = true;
  renderMiRows();
  try {
    if (changes.length) {
      // Session died while the page was open: sign in again first. Cancelling
      // leaves the list on screen.
      if ((await isAdminSessionExpired()) && !(await restoreAdminSession()))
        return;
      const save = () => fdb.ref(POLLS_ROOT + "/" + pid).update(updates);
      try {
        await save();
      } catch (err) {
        // Still signed in here, but Firebase rejected the token: retry once.
        if (!isPermissionDenied(err)) throw err;
        if (!(await restoreAdminSession())) return;
        await save();
      }
      changes.forEach(([name, labels]) =>
        logVoteChangeEvent(pid, name, labels, []),
      );
    }
    createMiNewMembers();
    rememberMessengerNames(p);
    closeModal("modal-messenger-import");
    const already = people.size - changes.length;
    showToast(
      `Saved ${changes.length} voter${changes.length === 1 ? "" : "s"}` +
        (already ? ` · ${already} already up to date` : ""),
    );
  } catch (err) {
    console.error("[messenger-import]", err);
    showToast(
      "Error: " + (err && err.message ? err.message : "couldn't connect"),
    );
  } finally {
    miBusy = false;
    renderMiRows();
  }
}
// Names typed into "Add as new member" join the member list as Casual.
function createMiNewMembers() {
  const rows = miGroups.flatMap((g) => g.rows).filter((r) => r.memberId === "new");
  if (!rows.length) return;
  rows.forEach((r) => {
    let m = members.find((x) => nameKey(x.name) === nameKey(r.newName));
    if (!m) {
      m = { id: uid(), name: r.newName, type: "casual" };
      members.push(m);
    }
    r.memberId = m.id;
  });
  saveMembers();
}
// Remember who each Messenger name is, and which app option each Messenger
// option stands for (e.g. "Sủi" → "Bận"), so next time needs no choosing.
function rememberMessengerNames(p) {
  const aliases = ls("hl_messenger_aliases") || {};
  const optionAliases = ls("hl_messenger_option_aliases") || {};
  miGroups.forEach((g) => {
    g.rows.forEach((r) => {
      if (r.memberId && !r.manual)
        aliases[nameKey(r.raw)] = r.memberId;
    });
    const option = pollOptions(p).find((o) => o.id === g.optionId);
    if (g.label !== null && option) optionAliases[g.label] = option.label;
  });
  ss("hl_messenger_aliases", aliases);
  ss("hl_messenger_option_aliases", optionAliases);
}

// Screenshots can be pasted straight from the clipboard while the modal is open.
document.addEventListener("paste", (e) => {
  const modal = document.getElementById("modal-messenger-import");
  if (!modal.classList.contains("open") || !e.clipboardData) return;
  if (e.clipboardData.files.length) {
    e.preventDefault();
    readMessengerImages(e.clipboardData.files);
  }
});
// While the picker is open, a click elsewhere or Escape closes only the picker.
document.addEventListener(
  "click",
  (e) => {
    if (!miPicker || !e.target.isConnected) return;
    if (e.target.closest("#mi-popover, .mi-trigger, .mi-add")) return;
    e.stopPropagation();
    e.preventDefault();
    closeMiPicker();
  },
  true,
);
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !e.isComposing) closeMiPicker();
});
window.addEventListener("resize", positionMiPicker);
document
  .querySelector("#modal-messenger-import .modal-bd")
  .addEventListener("scroll", positionMiPicker);
