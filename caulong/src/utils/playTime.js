// ─── PLAY TIME: SPLIT THE COURT FEE BY TIME SLOT ──────────────────
// Used by votes (poll.play, keys = nameKey) and sessions (session.play,
// keys = member id). It only exists when someone left early or the
// court price per hour was entered:
//   { start: 480,              // minutes after midnight (08:00)
//     minutes: 120,            // how long the courts were booked
//     early: [{ key, out: 90, count: 1 }],  // left 90 min after the start
//     courts: { m0: 2, m90: 1 },            // courts used from that minute on
//     prices: [{ from: 480, price: 100000 }, // per court per hour, from 08:00
//              { from: 600, price: 70000 }] } // and from 10:00 on
// A new slot starts each time someone leaves or the price changes. The court
// fee is shared between the slots by courts × minutes × price, then each slot
// is split between the people still playing in it.
function roundUpToThousand(amount) {
  // Tiny tolerance: sums of fractions like 33,333.33 can land a hair above.
  return Math.ceil(amount / 1000 - 1e-6) * 1000;
}
function clockLabel(minutes) {
  const m = ((minutes % 1440) + 1440) % 1440;
  return (
    String(Math.floor(m / 60)).padStart(2, "0") +
    ":" +
    String(m % 60).padStart(2, "0")
  );
}
function validEarly(play) {
  return ((play && play.early) || []).filter(
    (e) => e && e.count > 0 && e.out > 0 && e.out < play.minutes,
  );
}
// Price per court per hour, `minute` minutes after the start. Each price holds
// until the next one; the last one also holds after midnight.
function priceAt(play, minute) {
  const list = ((play && play.prices) || []).filter((p) => p && p.price > 0);
  if (!list.length) return 0;
  const at = play.start + minute;
  let best = null;
  list.forEach((p) => {
    [p.from, p.from + 1440].forEach((from) => {
      if (from <= at && (!best || from > best.from))
        best = { from, price: p.price };
    });
  });
  if (best) return best.price;
  return list.reduce((a, b) => (b.from < a.from ? b : a)).price;
}
// Total court fee from the prices, or 0 when no price was entered.
function courtFeeByPrice(play) {
  if (!priceAt(play, 0)) return 0;
  return Math.round(playSlots(play).reduce((s, x) => s + x.fee, 0));
}
function playSlots(play) {
  const priceChanges = [];
  for (let m = 15; m < play.minutes; m += 15) {
    if (priceAt(play, m) !== priceAt(play, m - 15)) priceChanges.push(m);
  }
  const starts = [
    ...new Set([0, ...validEarly(play).map((e) => e.out), ...priceChanges]),
  ].sort((a, b) => a - b);
  let courts = 1;
  const slots = starts.map((from, i) => {
    // A slot without its own number keeps the courts of the slot before it.
    courts = (play.courts && play.courts["m" + from]) || courts;
    const to = i + 1 < starts.length ? starts[i + 1] : play.minutes;
    const price = priceAt(play, from); // 0 = no price entered
    const fee = (courts * (to - from) * (price || 60)) / 60;
    return { from, to, courts, price, fee };
  });
  const total = slots.reduce((s, x) => s + x.fee, 0);
  return slots.map((x) => ({
    ...x,
    label: clockLabel(play.start + x.from) + "–" + clockLabel(play.start + x.to),
    part: x.fee / total,
  }));
}
// people: [{ key, weight, noShow }] — weight counts the person and their
// guests; no-shows booked their place, so they pay for the whole time.
// Returns null when nobody left early (= split evenly, as usual), otherwise
// { shares: {key: 0..1}, slots: [{label, courts, part, people}], fullShare }.
function splitCourtByTime(play, people) {
  return validEarly(play).length ? splitSlots(play, people) : null;
}
function splitSlots(play, people) {
  const booked = people.reduce((s, p) => s + p.weight, 0);
  if (booked <= 0) return null;
  const shares = {};
  people.forEach((p) => (shares[p.key] = 0));
  let fullShare = 0;
  const slots = playSlots(play).map((slot) => {
    let still = people.map((p) => p.weight - leftBefore(play, p, slot.from));
    let count = still.reduce((s, n) => s + n, 0);
    if (count <= 0) {
      // Everyone had gone: the empty court is still paid for, by all of them.
      still = people.map((p) => p.weight);
      count = booked;
    }
    people.forEach((p, i) => (shares[p.key] += (slot.part * still[i]) / count));
    fullShare += slot.part / count;
    return { ...slot, people: count };
  });
  return { shares, slots, fullShare };
}
function leftBefore(play, person, minute) {
  const e = validEarly(play).find((x) => x.key === person.key);
  if (!e || e.out > minute) return 0;
  return Math.max(0, Math.min(e.count, person.weight - (person.noShow || 0)));
}
// { leftAt: "09:30", leftCount: 1 } for someone who left early, otherwise {}.
function leftInfo(play, person) {
  const e = validEarly(play).find((x) => x.key === person.key);
  const leftCount = e ? leftBefore(play, person, e.out) : 0;
  return leftCount > 0
    ? { leftAt: clockLabel(play.start + e.out), leftCount }
    : {};
}
// Per-slot amounts of one court-fee line, in the shape the pages display.
function slotAmounts(split, amount) {
  return split.slots.map((s) => ({
    label: s.label,
    courts: s.courts,
    people: s.people,
    amount: amount * s.part,
    perPerson: (amount * s.part) / s.people,
  }));
}
