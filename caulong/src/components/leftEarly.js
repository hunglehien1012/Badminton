// ─── "COURT TIME" FORM SECTION: PRICES + LEAVING EARLY ────────────
// Shared by the Manage page of a vote and the Session form; only one of them
// is on screen at a time. The page passes:
//   wrapId    element to draw into
//   play      saved play object or null (see utils/playTime.js)
//   people    () => [{ key, name, weight, noShow }] who can be picked
//   lines     () => [{ amount, people }] court-fee lines, for the preview
//   setAmount (v) => void: put the calculated total into the court-fee line
//   onChange  called after every edit
let leftEarly = null;
function startLeftEarly(opts) {
  const last = ls("hl_play_time") || {}; // court time used last on this device
  const play = opts.play
    ? JSON.parse(JSON.stringify(opts.play))
    : {
        start: last.start || 480,
        minutes: last.minutes || 120,
        prices: last.prices,
      };
  play.prices = play.prices || [];
  play.early = play.early || [];
  play.courts = play.courts || {};
  // Closed until needed, so remembered prices never change an old vote.
  leftEarly = { ...opts, play, open: !!opts.play };
  renderLeftEarly();
}
// What to save: null when the section wasn't used.
function leftEarlyValue() {
  if (!leftEarly || !leftEarly.open) return null;
  const { start, minutes, early } = leftEarly.play;
  const prices = leftEarly.play.prices.filter((p) => p.price > 0);
  if (!validEarly(leftEarly.play).length && !prices.length) return null;
  const courts = {};
  playSlots(leftEarly.play).forEach((s) => (courts["m" + s.from] = s.courts));
  return {
    start,
    minutes,
    early: early.map(({ key, out, count }) => ({ key, out, count })),
    courts,
    prices: prices.map(({ from, price }) => ({ from, price })),
  };
}
function rememberPlayTime(play) {
  if (!play) return;
  const { prices } = ls("hl_play_time") || {};
  ss("hl_play_time", {
    start: play.start,
    minutes: play.minutes,
    prices: play.prices.length ? play.prices : prices || [],
  });
}
// Edits that can move, add or remove time slots: the number of courts entered
// for a slot stays with that slot.
function editSlots(change) {
  const { play } = leftEarly;
  const before = playSlots(play);
  const old = play.courts;
  change(play);
  const after = playSlots(play);
  play.courts = {};
  after.forEach((s, i) => {
    const from = before.length === after.length ? before[i].from : s.from;
    if (old["m" + from]) play.courts["m" + s.from] = old["m" + from];
  });
  if (!play.early.length && !play.prices.length) leftEarly.open = false;
}
function leftEarlyChanged() {
  renderLeftEarly();
  if (leftEarly.onChange) leftEarly.onChange();
}
function addLeftEarly(key) {
  const p = leftEarly.people().find((x) => x.key === key);
  if (!p) return;
  leftEarly.open = true;
  editSlots((play) => {
    const lastEntry = play.early[play.early.length - 1];
    play.early.push({
      key,
      out: lastEntry ? lastEntry.out : Math.max(15, play.minutes - 30),
      count: Math.max(1, p.weight - (p.noShow || 0)),
    });
  });
  leftEarlyChanged();
}
function removeLeftEarly(key) {
  editSlots((play) => {
    play.early = play.early.filter((e) => e.key !== key);
  });
  leftEarlyChanged();
}
function setLeftEarlyCount(key, count) {
  leftEarly.play.early.find((e) => e.key === key).count = +count;
  leftEarlyChanged();
}
function setLeftEarlyTime(key, out) {
  editSlots((play) => {
    play.early.find((x) => x.key === key).out = +out;
  });
  leftEarlyChanged();
}
function setPlayStart(start) {
  editSlots((play) => {
    play.start = +start;
  });
  leftEarlyChanged();
}
function setPlayMinutes(minutes) {
  editSlots((play) => {
    play.minutes = +minutes;
    play.early
      .filter((e) => e.out >= play.minutes)
      .forEach((e) => (e.out = Math.max(15, play.minutes - 30)));
  });
  leftEarlyChanged();
}
// Opens the section with the remembered prices, or adds one more price.
function addCourtPrice() {
  const { play } = leftEarly;
  if (leftEarly.open || !play.prices.length) {
    const last = play.prices[play.prices.length - 1];
    play.prices.push({
      from: last ? Math.min(1425, last.from + 120) : play.start,
      price: 0,
    });
  }
  leftEarly.open = true;
  leftEarlyChanged();
  const inputs = document.querySelectorAll(".le-price");
  if (inputs.length) inputs[inputs.length - 1].focus();
}
function removeCourtPrice(i) {
  editSlots((play) => play.prices.splice(i, 1));
  leftEarlyChanged();
}
function setCourtPriceFrom(i, from) {
  editSlots((play) => {
    play.prices[i].from = +from;
  });
  leftEarlyChanged();
}
function setCourtPrice(i, el) {
  const digits = el.value.replace(/[^\d]/g, "");
  editSlots((play) => {
    play.prices[i].price = digits ? parseInt(digits, 10) : 0;
  });
  leftEarlyChanged();
}
function useCourtFeeByPrice() {
  leftEarly.setAmount(courtFeeByPrice(leftEarly.play));
  leftEarlyChanged();
}
function changeSlotCourts(from, delta) {
  const slot = playSlots(leftEarly.play).find((s) => s.from === from);
  leftEarly.play.courts["m" + from] = Math.max(1, slot.courts + delta);
  leftEarlyChanged();
}
// What a time field can be set to. which: the price's index or the person's key.
function playTimeField(el) {
  const { play } = leftEarly;
  const { kind, which } = el.closest(".tm-field").firstElementChild.dataset;
  const times = (from, to, start, label = clockLabel) => {
    const list = [];
    for (let m = from; m <= to; m += 15)
      list.push({ value: m, label: label(start + m), clock: (start + m) % 1440 });
    return list;
  };
  if (kind === "start")
    return { kind, options: times(0, 1425, 0), selected: play.start, set: setPlayStart };
  if (kind === "end")
    return {
      kind,
      options: times(30, 480, play.start, (m) => endTimeLabel(play, m - play.start)),
      selected: play.minutes,
      set: setPlayMinutes,
    };
  if (kind === "price")
    return {
      kind,
      options: times(0, 1425, 0),
      selected: play.prices[which].from,
      set: (m) => setCourtPriceFrom(which, m),
    };
  return {
    kind,
    options: times(15, play.minutes - 15, play.start),
    selected: play.early.find((e) => e.key === which).out,
    set: (m) => setLeftEarlyTime(which, m),
  };
}
function openPlayTimes(btn) {
  const field = playTimeField(btn);
  const before = copyPlay();
  openTimeMenu(btn, field.options, field.selected, (value) =>
    applyPlayTime(field, before, value),
  );
}
function copyPlay() {
  return JSON.parse(JSON.stringify(leftEarly.play));
}
function applyPlayTime(field, before, value) {
  leftEarly.play = JSON.parse(JSON.stringify(before));
  field.set(value);
  if (field.kind === "end") warnMovedLeavers(before);
}
// A shorter game can push people's leaving times forward.
function warnMovedLeavers(before) {
  const moved = leftEarly.play.early.some((e, i) => e.out !== before.early[i].out);
  if (moved) showToast("Leaving times moved — please check them");
}
// Typing a time. Every key starts again from `before`: on the way to "10:30",
// the "1" must not push anybody's leaving time around.
let timeTyping = null; // { el, before, match, edited }
function startTimeTyping(el) {
  timeTyping = { el, before: copyPlay(), match: null, edited: false };
  el.select();
}
function typePlayTime(el) {
  if (!timeTyping || timeTyping.el !== el) return;
  const { before } = timeTyping;
  leftEarly.play = JSON.parse(JSON.stringify(before));
  const field = playTimeField(el);
  const match = matchTime(el.value, field.options);
  timeTyping.edited = true;
  timeTyping.match = match;
  if (match) field.set(match.value);
  else leftEarlyChanged();
  openTimeMenu(
    el,
    field.options,
    match ? match.value : field.selected,
    (value) => applyPlayTime(field, before, value),
    true,
  );
}
function endTimeTyping(el) {
  if (!timeTyping || timeTyping.el !== el) return;
  const { before, match, edited } = timeTyping;
  timeTyping = null;
  if (!edited) return;
  renderLeftEarly(); // shows the matched time instead of what was typed
  if (!match) {
    if (el.value) showToast("Type a time such as 8:30");
  } else if (match.far) showToast("Closest available time: " + match.label);
  else if (el.dataset.kind === "end") warnMovedLeavers(before);
}
function onTimeFieldKey(e, el) {
  if (e.key === "Enter") {
    e.preventDefault();
    closeTimeMenu();
    el.blur();
  } else if (e.key === "ArrowDown" && !timeMenu) {
    e.preventDefault();
    e.stopPropagation();
    openPlayTimes(el.nextElementSibling);
  }
}
function endTimeLabel(play, minutes) {
  const hours = (minutes / 60).toFixed(2).replace(/\.?0+$/, "");
  return `${clockLabel(play.start + minutes)} (${hours}h)`;
}
// Redraws only on a real change: leaving a cost field triggers a render too,
// and replacing the button being pressed at that moment would lose the click.
function drawLeftEarly(wrap, html) {
  if (wrap.leftEarlyHtml === html && wrap.childElementCount) return;
  wrap.leftEarlyHtml = html;
  wrap.innerHTML = html;
}
function renderLeftEarly() {
  const wrap = leftEarly && document.getElementById(leftEarly.wrapId);
  if (!wrap) return;
  const { play } = leftEarly;
  const people = leftEarly.people();
  const option = (value, label, selected) =>
    `<option value="${value}" ${selected ? "selected" : ""}>${label}</option>`;
  const addable = people.filter(
    (p) =>
      p.weight > (p.noShow || 0) && !play.early.some((e) => e.key === p.key),
  );
  const picker = addable.length
    ? pickHtml(`<select data-title="Who left early?" aria-label="Add someone who left early" onchange="if(this.value)addLeftEarly(this.value)">
        <option value="">+ Who left early?</option>
        ${addable.map((p) => option(p.key, esc(p.name))).join("")}
      </select>`, "le-add")
    : people.length
      ? ""
      : `<div class="le-hint">Nobody to pick yet.</div>`;
  const section = (title, body) =>
    `<div class="le-section"><div class="le-title">${title}</div>${body}</div>`;
  const priceButton = `<button type="button" class="btn btn-ghost btn-sm le-add-price" onclick="addCourtPrice()">${leftEarly.open && play.prices.length ? "+ Another price" : "+ Court price by hour"}</button>`;
  if (!leftEarly.open) {
    drawLeftEarly(
      wrap,
      `<div class="le-box">${section("Court price per hour", priceButton)}${section("Who left early", picker)}</div>`,
    );
    return;
  }
  // Values are filled in after drawing, so typing never redraws the inputs.
  const priceRows = play.prices
    .map(
      (p, i) => `<div class="le-row">
        <span class="le-controls"><span class="le-hint">From</span>
        ${timeFieldHtml(`le-price-from-${i}`, "Price starts at", "price", i)}</span>
        <span class="le-controls le-price-wrap"><input type="text" inputmode="numeric" class="le-price" placeholder="100,000" aria-label="Price per hour" oninput="setCourtPrice(${i},this)">
        <span class="le-hint">₫/h</span>
        <button type="button" class="le-remove" onclick="removeCourtPrice(${i})" aria-label="Remove price">✕</button></span>
      </div>`,
    )
    .join("");
  const rows = play.early
    .map((e) => {
      const p = people.find((x) => x.key === e.key);
      const name = esc(p ? p.name : e.key);
      const max = p ? Math.max(1, p.weight - (p.noShow || 0)) : 1;
      const count = Math.min(e.count, max);
      return `<div class="le-row">
        <span class="le-name">${name}</span>
        <span class="le-controls">${
          max > 1
            ? pickHtml(`<select data-title="How many left?" aria-label="How many people left" onchange="setLeftEarlyCount('${e.key}',this.value)">${Array.from(
                { length: max },
                (_, i) => option(i + 1, `${i + 1} of ${max}`, count === i + 1),
              ).join("")}</select>`)
            : ""
        }
        <span class="le-hint">at</span>
        ${timeFieldHtml(`le-out-${e.key}`, `${name} left at`, "out", e.key)}
        <button type="button" class="le-remove" onclick="removeLeftEarly('${e.key}')" aria-label="Remove ${name}">✕</button></span>
      </div>`;
    })
    .join("");
  const lines = leftEarly.lines();
  const splits = lines
    .map((l) => ({ amount: l.amount, split: splitSlots(play, l.people) }))
    .filter((l) => l.split);
  const slotRows = playSlots(play)
    .map((s, i) => {
      const parts = splits.map((l) => slotAmounts(l.split, l.amount)[i]);
      const perPerson = parts.reduce((sum, x) => sum + x.perPerson, 0);
      return `<div class="le-slot">
        <div class="le-slot-info"><b>${s.label}</b><div class="le-hint">${s.price ? fmt(s.price) + "/h · " : ""}${parts.length ? parts[0].people + " people" : ""}${perPerson > 0 ? " · " + fmt(perPerson) + "/person" : ""}</div></div>
        <span class="le-courts">
          <button type="button" onclick="changeSlotCourts(${s.from},-1)" aria-label="Fewer courts" ${s.courts <= 1 ? "disabled" : ""}>−</button>
          <span>${s.courts} court${s.courts > 1 ? "s" : ""}</span>
          <button type="button" onclick="changeSlotCourts(${s.from},1)" aria-label="More courts">+</button>
        </span>
      </div>`;
    })
    .join("");
  const lineTotal = lines.reduce((sum, l) => sum + l.amount, 0);
  const byPrice = courtFeeByPrice(play);
  // The typed total stays in charge (discounts…); offer the calculated one.
  const totalNote = byPrice
    ? `<div class="le-total"><span>Court fee by price: <b>${fmt(byPrice)}</b></span>${
        lines.length !== 1
          ? ""
          : Math.abs(byPrice - lineTotal) < 1000
            ? `<span class="le-ok">✓ Used</span>`
            : `<button type="button" class="btn btn-primary btn-sm" onclick="useCourtFeeByPrice()">Use this amount</button>`
      }</div>`
    : lineTotal > 0
      ? ""
      : `<div class="le-hint">Enter the total court fee above to see the split.</div>`;
  drawLeftEarly(wrap, `<div class="le-box">
    <div class="le-section le-time">
      <span class="le-title">Time</span>
      <span class="le-controls">
        ${timeFieldHtml("le-start", "Start time", "start")}
        <span class="le-hint">to</span>
        ${timeFieldHtml("le-end", "End time", "end")}
      </span>
    </div>
    ${section("Court price per hour", priceRows + priceButton)}
    ${section("Who left early", rows + picker)}
    <div class="le-section le-result"></div>
  </div>`);
  wrap.querySelectorAll(".tm-input").forEach((el) => {
    if (timeTyping && timeTyping.el === el && timeTyping.edited) return;
    const { options, selected } = playTimeField(el);
    const now = options.find((o) => o.value === selected);
    const text = now ? now.label : clockLabel(selected);
    if (el.value !== text) el.value = text;
  });
  wrap.querySelectorAll(".le-price").forEach((el, i) => {
    const { price } = play.prices[i];
    const text = price > 0 ? price.toLocaleString("en-US") : "";
    if (el.value !== text) el.value = text;
  });
  drawLeftEarly(
    wrap.querySelector(".le-result"),
    `<div class="le-title">Courts used in each time slot</div>${slotRows}${totalNote}`,
  );
}
