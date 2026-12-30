// ─── ĐỒNG BỘ DANH SÁCH GIỮA CÁC MÁY ADMIN ─────────────────────────
// Dùng cho danh sách các mục có `id` (buổi chơi, thành viên). Mỗi máy nhớ bản
// đã đồng bộ gần nhất (base). So base với bản trên máy và bản trên Firebase thì
// biết bên nào đã sửa gì, nên sửa lúc mất mạng vẫn được gửi lại, và hai máy cùng
// sửa một mục thì được gộp thay vì ghi đè nhau.

// Firebase không lưu null, mảng rỗng, object rỗng → coi như không có.
function isBlank(v) {
  return v == null || (typeof v === "object" && !Object.keys(v).length);
}
// Chuỗi để so sánh nội dung, không phụ thuộc thứ tự khóa. undefined = không có.
function canonical(v) {
  if (isBlank(v)) return undefined;
  return JSON.stringify(v, (key, x) => {
    if (!x || typeof x !== "object" || Array.isArray(x)) return x;
    const sorted = {};
    Object.keys(x)
      .sort()
      .forEach((k) => {
        if (!isBlank(x[k])) sorted[k] = x[k];
      });
    return sorted;
  });
}
function isIdList(v) {
  return (
    Array.isArray(v) &&
    v.every((x) => x && x.id) &&
    new Set(v.map((x) => x.id)).size === v.length
  );
}
// Gộp ba bên. Một bên xóa, bên kia sửa → giữ bản sửa. Cả hai sửa cùng một ô →
// lấy bản của máy này.
function merge3(base, local, remote) {
  const b = canonical(base);
  const l = canonical(local);
  const r = canonical(remote);
  if (l === r || r === b) return local;
  if (l === b) return remote;
  if (local === undefined) return remote;
  if (remote === undefined) return local;
  if (isIdList(local) && isIdList(remote)) {
    const find = (list, id) =>
      Array.isArray(list) ? list.find((x) => x.id === id) : undefined;
    const ids = new Set([...local, ...remote].map((x) => x.id));
    return [...ids]
      .map((id) => merge3(find(base, id), find(local, id), find(remote, id)))
      .filter((x) => x !== undefined);
  }
  const isObject = (v) => v && typeof v === "object" && !Array.isArray(v);
  if (isObject(local) && isObject(remote)) {
    const out = {};
    new Set([...Object.keys(local), ...Object.keys(remote)]).forEach((k) => {
      const v = merge3(isObject(base) ? base[k] : undefined, local[k], remote[k]);
      if (v !== undefined) out[k] = v;
    });
    return out;
  }
  return local;
}

// opts:
//   root                   nhánh Firebase
//   listKey, baseKey       khóa localStorage của danh sách và của base
//   load(), save(list)     đọc / ghi danh sách trên máy (save trả false nếu lỗi)
//   encode(item), decode(value)
//   canMerge(), canPush()  có được trộn vào máy này / được ghi lên Firebase không
//   isBusy()               tạm hoãn (ví dụ đang mở form sửa)
//   firstBase(list, remote) base cho lần đồng bộ đầu tiên của máy này
//   onRemote(remote), onChange(), onMerged(id), onReady(), onStatus(), onError(err)
function createListSync(opts) {
  // { id: chuỗi canonical }. Danh sách trên máy đã mất thì bỏ luôn base, nếu
  // không sẽ tưởng là người dùng vừa xóa hết và xóa theo trên Firebase.
  let base = ls(opts.listKey) ? ls(opts.baseKey) : null;
  let remote = null; // { id: item }, null khi chưa đọc được
  let listening = false;
  let ready = false;
  let preparing = false;
  let retryTimer = null;
  const sending = new Set();
  const parse = (s) => (s === undefined ? undefined : JSON.parse(s));
  const localItem = (id) => opts.load().find((x) => x.id === id);
  const call = (name, ...args) => opts[name] && opts[name](...args);

  function start() {
    if (listening) return false;
    listening = true;
    ready = false;
    fdb.ref(opts.root).on(
      "value",
      (snap) => {
        const next = {};
        try {
          snap.forEach((child) => {
            next[child.key] = opts.decode(child.val());
          });
        } catch (err) {
          // Đừng coi mục không đọc được là đã xóa.
          remote = null;
          ready = false;
          call("onError", err);
          return;
        }
        remote = next;
        call("onRemote", remote);
        sync();
      },
      (err) => {
        listening = false; // Firebase đã bỏ listener này
        remote = null;
        ready = false;
        call("onError", err);
      },
    );
    return true;
  }

  async function sync() {
    if (!remote || preparing || !opts.canMerge()) return call("onStatus");
    if (call("isBusy")) {
      clearTimeout(retryTimer);
      retryTimer = setTimeout(sync, 1000);
      return call("onStatus");
    }
    if (!base) {
      preparing = true;
      const first = await opts.firstBase(opts.load(), remote);
      preparing = false;
      base = first;
      return sync();
    }
    const items = opts.load();
    const local = {};
    items.forEach((x) => (local[x.id] = x));
    const ids = new Set([
      ...items.map((x) => x.id),
      ...Object.keys(remote),
      ...Object.keys(base),
    ]);
    const nextList = [];
    const nextBase = {};
    const toPush = [];
    const merged = [];
    let changed = false;
    ids.forEach((id) => {
      const item = merge3(parse(base[id]), local[id], remote[id]);
      const now = canonical(item);
      const there = canonical(remote[id]);
      const here = canonical(local[id]);
      if (item !== undefined) nextList.push(item);
      if (there !== undefined) nextBase[id] = there;
      if (now !== here) changed = true;
      if (now !== there) toPush.push(id);
      if (now !== here && now !== there) merged.push(id);
    });
    // Lưu bản sao: app sửa thẳng vào các mục này, nếu dùng chung với `remote`
    // thì sẽ tưởng Firebase đã có thay đổi đó và không gửi đi.
    const copy = changed && JSON.parse(JSON.stringify(nextList));
    if (changed && opts.save(copy) === false) return call("onStatus");
    base = nextBase;
    ss(opts.baseKey, base);
    if (changed) call("onChange");
    merged.forEach((id) => call("onMerged", id));
    if (opts.canPush()) toPush.forEach(push);
    if (!ready) {
      ready = true;
      call("onReady");
    }
    call("onStatus");
  }

  // Transaction: nếu máy khác vừa ghi mục này thì gộp với bản mới nhất đó.
  async function push(id) {
    if (sending.has(id)) return; // gửi xong sẽ tự kiểm tra lại
    sending.add(id);
    let merged = false;
    try {
      await fdb.ref(opts.root + "/" + id).transaction(
        (value) => {
          const mine = localItem(id);
          const item = merge3(
            parse(base[id]),
            mine,
            value === null ? undefined : opts.decode(value),
          );
          merged = canonical(item) !== canonical(mine);
          return item === undefined ? null : opts.encode(item);
        },
        undefined,
        false,
      );
    } catch (err) {
      sending.delete(id);
      console.error("[sync] couldn't write " + opts.root + "/" + id, err);
      call("onError", err);
      return; // vẫn khác base nên lần sau sẽ được gửi lại
    }
    sending.delete(id);
    await sync(); // có thể đã sửa tiếp trong lúc gửi
    if (merged) call("onMerged", id);
  }

  // Còn thay đổi trên máy này chưa lên Firebase?
  function hasUnsent() {
    if (!base) return opts.load().length > 0;
    const items = opts.load();
    return (
      items.some((x) => canonical(x) !== base[x.id]) ||
      Object.keys(base).some((id) => !items.some((x) => x.id === id))
    );
  }

  return { start, sync, hasUnsent, isReady: () => ready && !!remote };
}
