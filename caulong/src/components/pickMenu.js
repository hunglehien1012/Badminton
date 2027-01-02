// ─── DROPDOWN: A SHEET INSTEAD OF THE PHONE'S OWN <select> LIST ───
// pickHtml() wraps a normal <select>: the select stays in the page, hidden, and
// keeps the options, the value and the onchange. What people see is a button
// that opens a sheet with the same options.
// On the <select>: data-title = heading of the sheet, data-clear = text of the
// button that goes back to the first, empty option.
// On an <option>: data-date="2026-06-28" shows it as a day, grouped by month,
// with data-note as its name.
const PICK_SEARCH_FROM = 9; // fewer options than this need no search box
const PICK_CHEVRON =
  '<svg class="pick-chev" width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 8l5 5 5-5"></path></svg>';
function pickHtml(selectHtml, cls = "") {
  const t = document.createElement("template");
  t.innerHTML = selectHtml;
  const select = t.content.querySelector("select");
  const name = select.getAttribute("aria-label") || select.dataset.title || "";
  const title = select.title ? ` title="${esc(select.title)}"` : "";
  return `<span class="pick ${cls}"><button type="button" class="pick-btn" aria-haspopup="dialog"${name ? ` aria-label="${esc(name)}: ${esc(pickText(select))}"` : ""}${title} onclick="openPick(this)"><span class="pick-text">${esc(pickText(select))}</span>${PICK_CHEVRON}</button>${select.outerHTML}</span>`;
}
function pickText(select) {
  const option = select.options[select.selectedIndex];
  return option ? option.text : "";
}
// Accent-free, so "thu 7" finds "Thứ 7".
function pickPlain(s) {
  return s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d");
}
// → [{ label, items: [{ value, title, on, strong, day, dow, find }] }]
function pickGroups(select) {
  const items = [...select.options]
    .filter((o) => o.value !== "")
    .map((o) => {
      const item = { value: o.value, title: o.text, on: o.value === select.value };
      const iso = o.dataset.date;
      if (!iso) return { ...item, strong: item.on, find: pickPlain(o.text) };
      const d = new Date(iso + "T00:00:00");
      const part = (options) => d.toLocaleDateString("en-GB", options);
      const weekday = part({ weekday: "long" });
      const title = o.dataset.note || weekday;
      const [, mm, dd] = iso.split("-");
      return {
        ...item,
        iso,
        title,
        strong: item.on || !!o.dataset.note,
        day: d.getDate(),
        dow: part({ weekday: "short" }),
        month: part({ month: "long", year: "numeric" }),
        find: pickPlain(`${dd}/${mm} ${+dd}/${+mm} ${title} ${weekday}`),
      };
    });
  if (!items.some((i) => i.iso)) return [{ label: "", items }];
  const months = new Map();
  items
    .sort((a, b) => b.iso.localeCompare(a.iso))
    .forEach((i) => months.set(i.month, [...(months.get(i.month) || []), i]));
  return [...months].map(([label, list]) => ({ label, items: list }));
}
function openPick(btn) {
  const select = btn.parentElement.querySelector("select");
  const groups = pickGroups(select);
  const count = groups.reduce((n, g) => n + g.items.length, 0);
  const dated = groups.some((g) => g.label);
  const title = select.dataset.title || select.getAttribute("aria-label") || "Choose";
  const canClear = select.value !== "" && [...select.options].some((o) => o.value === "");
  const row = (i) => `<button type="button" class="pick-item${i.strong ? " strong" : ""}" aria-pressed="${i.on}" data-value="${esc(i.value)}" data-find="${esc(i.find)}">
      ${i.iso ? `<span class="pick-date"><b>${i.day}</b><small>${i.dow}</small></span>` : ""}
      <span class="pick-name">${esc(i.title)}</span>
      ${i.on ? '<svg width="22" height="22" viewBox="0 0 22 22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 11.5l4.5 4.5L18 6.5"></path></svg>' : ""}
    </button>`;
  // <dialog> keeps the focus inside, closes on Escape or the phone's Back
  // gesture, and sits above every open form.
  const el = document.createElement("dialog");
  el.className = "pick-dialog";
  el.setAttribute("aria-label", title);
  el.innerHTML = `<div class="pick-sheet${count >= PICK_SEARCH_FROM ? " tall" : ""}">
    <div class="pick-grip" aria-hidden="true"></div>
    <div class="pick-hd"><h2>${esc(title)}</h2>${canClear ? `<button type="button" class="pick-clear">${esc(select.dataset.clear || "Clear")}</button>` : ""}</div>
    ${
      count >= PICK_SEARCH_FROM
        ? `<label class="pick-search"><svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><circle cx="9" cy="9" r="5.25"></circle><path d="M13 13l3.8 3.8"></path></svg><input type="text" autocomplete="off" enterkeyhint="search" aria-label="Search" placeholder="${dated ? "Search name or date, e.g. 18/06" : "Search…"}"></label>`
        : ""
    }
    <div class="pick-list">${groups
      .map(
        (g) =>
          `<section>${g.label ? `<h3>${esc(g.label)}</h3>` : ""}<div class="pick-rows">${g.items.map(row).join("")}</div></section>`,
      )
      .join("")}<div class="pick-empty"${count ? " hidden" : ""}>Nothing found.</div></div>
  </div>`;

  const choose = (value) => {
    el.close();
    if (select.value === value) return;
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
    // The form may have been redrawn, or the onchange may have reset the value.
    const text = pickText(select);
    btn.querySelector(".pick-text").textContent = text;
    const name = select.getAttribute("aria-label") || select.dataset.title;
    if (name) btn.setAttribute("aria-label", `${name}: ${text}`);
  };
  el.addEventListener("click", (e) => {
    if (e.target === el) return el.close();
    const item = e.target.closest(".pick-item");
    if (item) choose(item.dataset.value);
    else if (e.target.closest(".pick-clear")) choose("");
  });
  const input = el.querySelector("input");
  if (input)
    input.addEventListener("input", () => {
      const q = pickPlain(input.value.trim());
      let found = 0;
      el.querySelectorAll("section").forEach((s) => {
        let here = 0;
        s.querySelectorAll(".pick-item").forEach((x) => {
          x.hidden = !x.dataset.find.includes(q);
          if (!x.hidden) here++;
        });
        s.hidden = !here;
        found += here;
      });
      el.querySelector(".pick-empty").hidden = found > 0;
      el.querySelector(".pick-list").scrollTop = 0;
    });
  el.addEventListener("keydown", (e) => {
    e.stopPropagation(); // the form underneath has its own keys
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const rows = [...el.querySelectorAll(".pick-item")].filter((x) => !x.hidden);
    const next = rows.indexOf(document.activeElement) + step;
    if (next < 0 && input) input.focus();
    else if (rows.length) rows[Math.max(0, Math.min(rows.length - 1, next))].focus();
  });

  // Cover only what is really visible: a phone's keyboard hides the rest.
  const view = window.visualViewport;
  const fit = () => {
    el.style.top = view.offsetTop + "px";
    el.style.height = view.height + "px";
  };
  if (view) {
    fit();
    view.addEventListener("resize", fit);
    view.addEventListener("scroll", fit);
  }
  el.addEventListener("close", () => {
    if (view) {
      view.removeEventListener("resize", fit);
      view.removeEventListener("scroll", fit);
    }
    btn.setAttribute("aria-expanded", "false");
    el.remove();
  });

  // Start on the chosen row, not on the search box: that opens the keyboard.
  const first =
    el.querySelector(".pick-item[aria-pressed=true]") || el.querySelector(".pick-item");
  if (first) first.autofocus = true;
  document.body.appendChild(el);
  btn.setAttribute("aria-expanded", "true");
  el.showModal();
  if (first) {
    const list = el.querySelector(".pick-list");
    list.scrollTop +=
      first.getBoundingClientRect().top -
      list.getBoundingClientRect().top -
      (list.clientHeight - first.offsetHeight) / 2;
  }
}
