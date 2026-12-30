// ─── EXPORT PAGE ──────────────────────────────────────────────────
function renderExportPage() {
  // Default range: first of this month to today
  const today = new Date();
  const firstDay = new Date(today.getFullYear(), today.getMonth(), 1);
  document.getElementById("ex-from").value = firstDay
    .toISOString()
    .slice(0, 10);
  document.getElementById("ex-to").value = today.toISOString().slice(0, 10);
  const exSearch = document.getElementById("ex-search");
  if (exSearch) exSearch.value = "";
  const noResult = document.getElementById("ex-no-result");
  if (noResult) noResult.style.display = "none";
  renderExportMembers();
}

function renderExportMembers() {
  const wrap = document.getElementById("export-member-list");
  if (members.length === 0) {
    wrap.innerHTML =
      '<div class="empty-text" style="font-size:12px;color:var(--hint)">No members yet.</div>';
    return;
  }
  wrap.innerHTML = members
    .map(
      (m) => `
    <div class="export-player-card" id="exp-card-${m.id}" onclick="toggleExportMember('${m.id}')">
      <div class="export-check" id="exp-chk-${m.id}"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6L9 17l-5-5"></path></svg></div>
      <div class="avatar" style="width:30px;height:30px;font-size:11px">${initials(m.name)}</div>
      <div style="flex:1">
        <div class="export-name">${esc(m.name)}</div>
        <div class="export-stats">${memberStats(m.id)}</div>
      </div>
    </div>`,
    )
    .join("");
  // Select all by default
  members.forEach((m) =>
    document.getElementById("exp-card-" + m.id).classList.add("selected"),
  );
}

function toggleExportMember(id) {
  document.getElementById("exp-card-" + id).classList.toggle("selected");
}

function selectAllExport(select) {
  members.forEach((m) => {
    const card = document.getElementById("exp-card-" + m.id);
    if (card) {
      if (select) card.classList.add("selected");
      else card.classList.remove("selected");
    }
  });
}

function filterExportMembers(query) {
  const q = query.trim().toLowerCase();
  let visibleCount = 0;
  members.forEach((m) => {
    const card = document.getElementById("exp-card-" + m.id);
    if (!card) return;
    const match = !q || m.name.toLowerCase().includes(q);
    card.style.display = match ? "" : "none";
    if (match) visibleCount++;
  });
  const noResult = document.getElementById("ex-no-result");
  if (noResult) noResult.style.display = visibleCount === 0 ? "block" : "none";
}
