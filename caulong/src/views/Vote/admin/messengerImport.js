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
// [{label, expected, optionId, rows: [{raw, memberId}]}]
// label/expected come from Messenger's "7 votes for Go" title (null if unread);
// optionId "" = not chosen yet; memberId "" = skip, "new" = use raw name as is.
let miGroups = [];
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
  const aliasIds = new Set(
    Object.keys(aliases)
      .filter((k) => isCloseKey(k, key))
      .map((k) => aliases[k]),
  );
  const closeAlias = list.filter((m) => aliasIds.has(m.id));
  if (closeAlias.length) return only(closeAlias);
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
  const size = (m) => nameKey(m.name).split("_").length;
  const best = Math.max(0, ...inside.map(size));
  return only(inside.filter((m) => size(m) === best));
}

function cleanOcrLine(line) {
  return line
    .normalize("NFC")
    .replace(/[^\p{L}\p{M}\s'’.\-]/gu, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s'’.\-]+|[\s'’.\-]+$/g, "");
}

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
// Adds the text of ONE screenshot. Screenshots of the same option (a long
// list captured in parts) are merged into one group.
function addMiImage(lines) {
  let label = null;
  let expected = null;
  const nameLines = lines.filter((line) => {
    const m = label === null && MI_TITLE_RE.exec(line.trim());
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
    const raw = cleanOcrLine(line);
    const key = nameKey(raw);
    if (key.replace(/_/g, "").length < 2 || seen.has(key)) return;
    seen.add(key);
    group.rows.push({
      raw,
      memberId: matchMessengerName(raw, miMembers(), aliases),
    });
  });
}

function openMessengerImport(pid) {
  if (!pollsCache[pid]) return;
  miPid = pid;
  miGroups = [];
  miBusy = false;
  miRun++;
  document.getElementById("mi-status").textContent = "";
  renderMiRows();
  openModal("modal-messenger-import");
}

async function readMessengerImages(fileList) {
  const files = Array.from(fileList || []).filter((f) =>
    f.type.startsWith("image/"),
  );
  if (!files.length || miBusy) return;
  const run = miRun;
  const status = document.getElementById("mi-status");
  const say = (msg) => {
    if (run === miRun) status.textContent = msg;
  };
  miBusy = true;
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
      addMiImage(data.text.split("\n"));
    }
    say(
      miGroups.some((g) => g.rows.length)
        ? "Check the names below, then save."
        : "No names found. Try a clearer screenshot.",
    );
  } catch (err) {
    console.error("[messenger-import]", err);
    say("Couldn't read the image. Check your connection and try again.");
  } finally {
    if (worker) worker.terminate();
    if (run === miRun) {
      miBusy = false;
      renderMiRows();
    }
  }
}

function setMiRow(gi, i, memberId) {
  miGroups[gi].rows[i].memberId = memberId;
  renderMiRows();
}
function setMiOption(gi, optionId) {
  miGroups[gi].optionId = optionId;
  renderMiRows();
}
function addMiMember(gi, id) {
  const m = members.find((x) => x.id === id);
  if (m) miGroups[gi].rows.push({ raw: m.name, memberId: m.id });
  renderMiRows();
}
// nameKey → name for one group; several rows can point at the same person.
function miGroupNames(group) {
  const byKey = new Map();
  group.rows.forEach((r) => {
    if (!r.memberId) return;
    const m = members.find((x) => x.id === r.memberId);
    const name = r.memberId === "new" ? r.raw : m && m.name;
    if (name) byKey.set(nameKey(name), name);
  });
  return byKey;
}
function renderMiRows() {
  const p = pollsCache[miPid];
  const list = miMembers().sort((a, b) => a.name.localeCompare(b.name, "vi"));
  const memberOpts = (sel) =>
    list
      .map(
        (m) =>
          `<option value="${esc(m.id)}" ${m.id === sel ? "selected" : ""}>${esc(m.name)}</option>`,
      )
      .join("");
  let total = 0;
  let missingOption = false;
  document.getElementById("mi-rows").innerHTML = miGroups
    .map((g, gi) => {
      const n = miGroupNames(g).size;
      total += n;
      if (n && !g.optionId) missingOption = true;
      const title = g.label === null ? "Voters" : `Messenger: ${g.label}`;
      const count =
        g.expected === null ? `${n} selected` : `${n} of ${g.expected} selected`;
      return `<div class="mi-group">
      <div class="mi-group-hd">
        <span class="mi-raw">${esc(title)}<span class="mi-count ${g.expected !== null && n !== g.expected ? "off" : ""}">${count}</span></span>
        <select onchange="setMiOption(${gi}, this.value)" aria-label="Vote option for ${esc(title)}">
          <option value="">— Choose option —</option>
          ${pollOptions(p)
            .map(
              (o) =>
                `<option value="${esc(o.id)}" ${o.id === g.optionId ? "selected" : ""}>${esc(o.label)}</option>`,
            )
            .join("")}
        </select>
      </div>
      ${g.rows
        .map(
          (r, i) => `<div class="mi-row ${r.memberId ? "on" : ""}">
        <span class="mi-raw">${esc(r.raw)}</span>
        <select onchange="setMiRow(${gi}, ${i}, this.value)" aria-label="Member for ${esc(r.raw)}">
          <option value="">— Skip —</option>
          <option value="new" ${r.memberId === "new" ? "selected" : ""}>Use this name as is</option>
          ${memberOpts(r.memberId)}
        </select>
      </div>`,
        )
        .join("")}
      <select class="mi-add" onchange="addMiMember(${gi}, this.value)" aria-label="Add a missing member">
        <option value="">+ Add someone who was missed…</option>${memberOpts("")}
      </select>
    </div>`;
    })
    .join("");
  const btn = document.getElementById("mi-save-btn");
  btn.disabled = miBusy || total === 0 || missingOption;
  btn.textContent = missingOption
    ? "Choose an option first"
    : total
      ? `Save ${total} vote${total > 1 ? "s" : ""}`
      : "Save";
}

async function saveMessengerImport() {
  const pid = miPid;
  const p = pollsCache[pid];
  if (!p || miBusy) return;
  const blocked = miGroups
    .flatMap((g) => g.rows)
    .find((r) => r.memberId === "new" && isNameBlocked(r.raw));
  if (blocked) {
    showToast(`"${blocked.raw}" isn't allowed as a name`);
    return;
  }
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
      await ensureFirebaseAuth();
      await fdb.ref(POLLS_ROOT + "/" + pid).update(updates);
      changes.forEach(([name, labels]) =>
        logVoteChangeEvent(pid, name, labels, []),
      );
    }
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
// Remember who each Messenger name is, and which app option each Messenger
// option stands for (e.g. "Sủi" → "Bận"), so next time needs no choosing.
function rememberMessengerNames(p) {
  const aliases = ls("hl_messenger_aliases") || {};
  const optionAliases = ls("hl_messenger_option_aliases") || {};
  miGroups.forEach((g) => {
    g.rows.forEach((r) => {
      if (r.memberId && r.memberId !== "new")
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
