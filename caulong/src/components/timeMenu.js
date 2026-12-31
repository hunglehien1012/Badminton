// ─── TIME FIELD: TYPE A TIME OR PICK IT ───────────────────────────
// Type any time ("8", "830", "8h20", "9pm") and the closest option is used, or
// press the arrow for the list. The list replaces <select>, whose own list can
// cover the whole screen. One list at a time, drawn on <body> so that a
// scrolling form can't cut it off.
let timeMenu = null; // { btn, el } while open; btn: what opened it
// The page fills in the value and handles kind/which: see leftEarly.js.
function timeFieldHtml(id, label, kind, which = "") {
  return `<span class="tm-field"><input type="text" class="tm-input" id="${esc(id)}" inputmode="numeric" enterkeyhint="done" autocomplete="off" role="combobox" aria-expanded="false" aria-label="${label}" data-kind="${kind}" data-which="${esc(String(which))}" onfocus="startTimeTyping(this)" oninput="typePlayTime(this)" onblur="endTimeTyping(this)" onkeydown="onTimeFieldKey(event,this)"><button type="button" class="tm-btn" id="${esc(id)}-list" tabindex="-1" aria-haspopup="listbox" aria-expanded="false" aria-label="${label}: show list" onclick="openPlayTimes(this)"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"></path></svg></button></span>`;
}
// "8", "830", "8:30", "8h30", "8.30", "8 pm" → minutes after midnight, or null.
// `exact`: the text itself says morning or evening.
function parseClock(text) {
  const t = text.toLowerCase().replace(/\(.*$/, "").trim();
  const m =
    t.match(/^(\d{1,2})(\d{2})\s*(am|pm)?$/) ||
    t.match(/^(\d{1,2})(?:\s*[:.,h]\s*(\d{1,2})?)?\s*(am|pm)?$/);
  if (!m) return null;
  let hour = +m[1];
  const minute = +(m[2] || 0);
  if (hour > 24 || minute > 59) return null;
  if (m[3] === "pm" && hour < 12) hour += 12;
  if (m[3] === "am" && hour === 12) hour = 0;
  return { minutes: (hour * 60 + minute) % 1440, exact: !!m[3] || hour > 12 };
}
// The option closest to what was typed, or null when it isn't a time.
// options: [{ value, label, clock }]; clock: minutes after midnight. `far`: the
// typed time isn't in the list, so this is only the nearest one.
function matchTime(text, options) {
  const typed = parseClock(text);
  if (!typed || !options.length) return null;
  const closest = (clock) =>
    options.reduce((best, option) => {
      const d = Math.abs(option.clock - clock) % 1440;
      const distance = Math.min(d, 1440 - d);
      return !best || distance < best.distance ? { option, distance } : best;
    }, null);
  let best = closest(typed.minutes);
  // "10" for a game that starts at 20:00 means 22:00.
  if (best.distance > 15 && !typed.exact) {
    const evening = closest(typed.minutes + 720);
    if (evening.distance < best.distance) best = evening;
  }
  return { ...best.option, far: best.distance > 15 };
}
// options: [{ value, label }]; onPick(value) runs when one is chosen.
// typing: the list follows a text field, which keeps the focus.
function openTimeMenu(btn, options, selected, onPick, typing = false) {
  const again = timeMenu && timeMenu.btn === btn;
  closeTimeMenu();
  if (again && !typing) return;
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
      onPick(value);
      // Not the text field: that would open the phone's keyboard.
      const arrow = btn.closest(".tm-field").querySelector(".tm-btn");
      arrow.focus();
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
  if (!typing) current.focus({ preventScroll: true });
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
  const r = btn.closest(".tm-field").getBoundingClientRect();
  // What is really visible: a phone's keyboard covers the rest.
  const view = window.visualViewport;
  const top = view ? view.offsetTop : 0;
  const bottom = view ? view.offsetTop + view.height : window.innerHeight;
  const gap = 6;
  const edge = 8;
  const below = bottom - r.bottom - gap - edge;
  const above = r.top - top - gap - edge;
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
  const active = items.indexOf(document.activeElement);
  const i =
    active >= 0
      ? active
      : items.findIndex((x) => x.getAttribute("aria-selected") === "true");
  const to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: items.length - 1 }[e.key];
  if (to !== undefined && (active >= 0 || e.key.startsWith("Arrow"))) {
    e.preventDefault();
    items[Math.max(0, Math.min(items.length - 1, to))].focus();
  } else if (e.key === "Escape" || e.key === "Tab") {
    if (active >= 0) e.preventDefault();
    closeTimeMenu();
    if (active >= 0) btn.focus();
  }
});
window.addEventListener("resize", placeTimeMenu);
if (window.visualViewport)
  window.visualViewport.addEventListener("resize", placeTimeMenu);
document.addEventListener(
  "scroll",
  (e) => {
    if (timeMenu && e.target !== timeMenu.el) placeTimeMenu();
  },
  true,
);
