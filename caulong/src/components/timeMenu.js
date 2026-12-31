// ─── TIME DROPDOWN ────────────────────────────────────────────────
// Replaces <select> for long lists of times: the browser's own list can cover
// the whole screen. One menu at a time, drawn on <body> so that a scrolling
// form can't cut it off.
let timeMenu = null; // { btn, el } while open
// The button; `open` is the onclick code, which calls openTimeMenu(this, …).
function timeButtonHtml(id, label, text, open) {
  return `<button type="button" class="tm-btn" id="${esc(id)}" aria-haspopup="listbox" aria-expanded="false" aria-label="${label}: ${text}" onclick="${open}">${text}<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"></path></svg></button>`;
}
// options: [{ value, label }]; onPick(value) runs when a different one is chosen.
function openTimeMenu(btn, options, selected, onPick) {
  const again = timeMenu && timeMenu.btn === btn;
  closeTimeMenu();
  if (again) return;
  const el = document.createElement("div");
  el.className = "tm-menu";
  el.setAttribute("role", "listbox");
  el.setAttribute("aria-label", btn.getAttribute("aria-label"));
  options.forEach(({ value, label }) => {
    const item = document.createElement("button");
    item.type = "button";
    item.className = "tm-item";
    item.tabIndex = -1;
    item.setAttribute("role", "option");
    item.setAttribute("aria-selected", value === selected);
    item.textContent = label;
    item.onclick = () => {
      closeTimeMenu();
      if (value !== selected) onPick(value);
      // Picking redraws the form, so look the button up again.
      const now = document.getElementById(btn.id);
      if (now) now.focus();
    };
    el.appendChild(item);
  });
  document.body.appendChild(el);
  btn.setAttribute("aria-expanded", "true");
  timeMenu = { btn, el };
  placeTimeMenu();
  const current = el.querySelector("[aria-selected=true]") || el.firstElementChild;
  if (!current) return;
  el.scrollTop = current.offsetTop - (el.clientHeight - current.offsetHeight) / 2;
  current.focus({ preventScroll: true });
}
function closeTimeMenu() {
  if (!timeMenu) return;
  timeMenu.btn.setAttribute("aria-expanded", "false");
  timeMenu.el.remove();
  timeMenu = null;
}
// Below the button, or above it when there is more room there.
function placeTimeMenu() {
  if (!timeMenu) return;
  const { btn, el } = timeMenu;
  if (!btn.isConnected) return closeTimeMenu();
  const r = btn.getBoundingClientRect();
  const gap = 6;
  const edge = 8;
  const below = window.innerHeight - r.bottom - gap - edge;
  const above = r.top - gap - edge;
  const up = below < 240 && above > below;
  el.style.maxHeight = Math.max(96, Math.min(240, up ? above : below)) + "px";
  el.style.minWidth = Math.max(140, r.width) + "px";
  el.style.top = (up ? r.top - gap - el.offsetHeight : r.bottom + gap) + "px";
  el.style.left =
    Math.max(edge, Math.min(r.left, window.innerWidth - el.offsetWidth - edge)) + "px";
}
document.addEventListener("pointerdown", (e) => {
  if (timeMenu && !timeMenu.el.contains(e.target) && !timeMenu.btn.contains(e.target))
    closeTimeMenu();
});
document.addEventListener("keydown", (e) => {
  if (!timeMenu) return;
  const { btn, el } = timeMenu;
  const items = [...el.children];
  const i = items.indexOf(document.activeElement);
  const to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: items.length - 1 }[e.key];
  if (to !== undefined) {
    e.preventDefault();
    items[Math.max(0, Math.min(items.length - 1, to))].focus();
  } else if (e.key === "Escape" || e.key === "Tab") {
    e.preventDefault();
    closeTimeMenu();
    btn.focus();
  }
});
window.addEventListener("resize", placeTimeMenu);
document.addEventListener(
  "scroll",
  (e) => {
    if (timeMenu && e.target !== timeMenu.el) placeTimeMenu();
  },
  true,
);
