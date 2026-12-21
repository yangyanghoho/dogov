// 通用「文档型」同步适配器：应用的数据是一个普通对象 store，按字段声明合并方式，
// 生成给 createSync（js/sync.js）用的 payload / parse / merge / canon / adopt。
// 业务代码不用改：每次 save() 前调用 track()，它和上次的快照对比，自动记录修改时间和删除。
//
// 字段类型：
//   "set"      id 数组（已读、收藏）：每个 id 记「在 / 不在」和时间，较新的为准
//   "map"      对象 { key: 值 }（最好成绩）：每个 key 较新的为准，删除记标记
//   "value"    单个值（当前音域）：较新的为准
//   "max"      数字（最好成绩秒数）：取最大
//   "maxmap"   对象 { key: 数字 }（各模式最高分）：每个 key 取所有设备里最大的
//   "counter"  { 日期: 数量 }（每日练习秒数）：按设备分开记，显示时相加，避免重复累加
//   { type: "list", sortBy, uniq, max }  对象数组（打卡记录、体重、歌单）：每条自动加 _id/_u，
//              较新的为准，删除记标记；uniq 指定字段相同只留最新一条；按 sortBy 倒序；最多 max 条
// 没声明的字段（如进行中的训练）只留在本机，不同步。settings 里只同步 settings 列出的项。
// 元数据（时间戳、删除标记、其他设备的计数）存在单独的 metaKey，不进入导出的备份。
function createDocAdapter({ store, metaKey, deviceKey, fields, settings: SYNC_KEYS = [], settingsKey = "settings", write }) {
  const F = Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, typeof v === "string" ? { type: v } : v]));
  const isObj = (o) => o && typeof o === "object" && !Array.isArray(o);
  const now = () => Date.now();
  const rid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  // 键排序后再序列化，结果和对象键顺序无关
  const stable = (v) => {
    if (Array.isArray(v)) return "[" + v.map(stable).join(",") + "]";
    if (isObj(v)) return "{" + Object.keys(v).sort().map((k) => JSON.stringify(k) + ":" + stable(v[k])).join(",") + "}";
    return JSON.stringify(v === undefined ? null : v);
  };
  const hash = (s) => { let x = 0x811c9dc5; for (let i = 0; i < s.length; i++) x = Math.imul(x ^ s.charCodeAt(i), 0x01000193); return (x >>> 0).toString(36); };
  const sigNoU = (e) => { const { _u, ...rest } = e; return stable(rest); };
  const pick = () => Object.fromEntries(SYNC_KEYS.map((k) => [k, store[settingsKey]?.[k]]));
  const blankMeta = () => ({ v: 1, resetAt: 0, settingsU: 0, sets: {}, maps: {}, mapDel: {}, listDel: {}, vals: {}, maxT: {}, own: {}, peers: {} });

  const DEVICE = (() => {
    let id;
    try { id = localStorage.getItem(deviceKey); } catch {}
    if (!id) { id = rid(); try { localStorage.setItem(deviceKey, id); } catch {} }
    return id;
  })();

  let meta, snap;
  const saveMeta = () => { try { localStorage.setItem(metaKey, JSON.stringify(meta)); } catch {} };
  const bucket = (k, f) => (meta[k][f] ||= {});
  const peerSum = (f, day) => Object.values(meta.peers[f] || {}).reduce((s, log) => s + (log[day]?.n || 0), 0);

  function takeSnapshot() {
    snap = { resetAt: meta.resetAt, settings: stable(pick()), f: {} };
    for (const [f, spec] of Object.entries(F)) {
      const v = store[f];
      if (spec.type === "set") snap.f[f] = new Set(Array.isArray(v) ? v : []);
      else if ((spec.type === "map" || spec.type === "maxmap")) snap.f[f] = new Map(Object.entries(isObj(v) ? v : {}).map(([k, x]) => [k, stable(x)]));
      else if (spec.type === "list") snap.f[f] = new Map((Array.isArray(v) ? v : []).filter((e) => e && e._id).map((e) => [e._id, sigNoU(e)]));
      else snap.f[f] = stable(v);
    }
  }
  const emptySnapshot = () => {
    snap = { resetAt: -1, settings: "", f: {} };
    for (const [f, spec] of Object.entries(F)) snap.f[f] = spec.type === "set" ? new Set() : (spec.type === "map" || spec.type === "maxmap") || spec.type === "list" ? new Map() : "\u0000";
  };

  /* ---------- 初始化 / 旧数据迁移 ---------- */
  try { const m = JSON.parse(localStorage.getItem(metaKey)); if (isObj(m) && m.v === 1) meta = { ...blankMeta(), ...m }; } catch {}
  if (!meta) {
    // 第一次运行：已有数据的时间戳记为 0（和其他设备合并时让位给真实修改，但不会丢）
    meta = blankMeta();
    for (const [f, spec] of Object.entries(F)) {
      const v = store[f];
      if (spec.type === "set") for (const id of Array.isArray(v) ? v : []) bucket("sets", f)[id] = { on: 1, t: 0 };
      else if ((spec.type === "map" || spec.type === "maxmap")) for (const k of Object.keys(isObj(v) ? v : {})) bucket("maps", f)[k] = 0;
      else if (spec.type === "list") {
        const used = new Set();
        for (const e of Array.isArray(v) ? v : []) {
          if (!isObj(e)) continue;
          if (!e._id) { let id = "h" + hash(stable(e)), n = 1; while (used.has(id)) id = id.replace(/-\d+$/, "") + "-" + n++; e._id = id; } // 内容相同的旧记录在各设备上得到相同 id
          used.add(e._id);
          if (e._u == null) e._u = 0;
        }
      } else if (spec.type === "counter") for (const [d, n] of Object.entries(isObj(v) ? v : {})) bucket("own", f)[d] = { n: +n || 0, t: 0 };
      else if (spec.type === "value") meta.vals[f] = 0;
      else if (spec.type === "max") meta.maxT[f] = 0;
    }
    saveMeta();
    write();
  }
  takeSnapshot();

  /* ---------- 修改跟踪：save() 前调用 ---------- */
  function track() {
    const t = now();
    let changed = meta.resetAt !== snap.resetAt;
    for (const [f, spec] of Object.entries(F)) {
      const v = store[f], old = snap.f[f];
      if (spec.type === "set") {
        const cur = new Set(Array.isArray(v) ? v : []);
        for (const id of cur) if (!old.has(id)) { bucket("sets", f)[id] = { on: 1, t }; changed = true; }
        for (const id of old) if (!cur.has(id)) { bucket("sets", f)[id] = { on: 0, t }; changed = true; }
      } else if ((spec.type === "map" || spec.type === "maxmap")) {
        const cur = isObj(v) ? v : {};
        for (const [k, x] of Object.entries(cur)) if (old.get(k) !== stable(x)) { bucket("maps", f)[k] = t; delete bucket("mapDel", f)[k]; changed = true; }
        for (const k of old.keys()) if (!(k in cur)) { bucket("mapDel", f)[k] = t; delete bucket("maps", f)[k]; changed = true; }
      } else if (spec.type === "list") {
        const seen = new Set();
        for (const e of Array.isArray(v) ? v : []) {
          if (!isObj(e)) continue;
          if (!e._id || seen.has(e._id)) e._id = rid();
          seen.add(e._id);
          if (old.get(e._id) !== sigNoU(e)) { e._u = t; delete bucket("listDel", f)[e._id]; changed = true; }
        }
        for (const id of old.keys()) if (!seen.has(id)) { bucket("listDel", f)[id] = t; changed = true; }
      } else if (stable(v) !== old) {
        changed = true;
        if (spec.type === "value") meta.vals[f] = t;
        else if (spec.type === "max") meta.maxT[f] = t;
        else if (spec.type === "counter") {
          // 本设备的计数 = 显示的合计 - 其他设备的计数
          const cur = isObj(v) ? v : {}, own = bucket("own", f);
          for (const d of new Set([...Object.keys(cur), ...Object.keys(own)])) {
            const n = Math.max(0, (+cur[d] || 0) - peerSum(f, d));
            if ((own[d]?.n || 0) !== n) own[d] = { n, t };
          }
        }
      }
    }
    if (stable(pick()) !== snap.settings) { meta.settingsU = t; changed = true; }
    if (changed) { takeSnapshot(); saveMeta(); }
    return changed;
  }

  /** 清空 / 导入替换之前调用：早于现在的数据在所有设备上都作废，之后的 track() 把当前数据全部当成新的 */
  function reset() {
    const keep = { settingsU: meta.settingsU };
    meta = { ...blankMeta(), ...keep, resetAt: now() };
    emptySnapshot();
    snap.settings = stable(pick()); // 设置照常比较，不因清空而强制同步
  }

  /* ---------- 适配器 ---------- */
  function payload() {
    const out = { resetAt: meta.resetAt, settings: pick(), settingsU: meta.settingsU, fields: {} };
    for (const [f, spec] of Object.entries(F)) {
      const v = store[f];
      if (spec.type === "set") out.fields[f] = { ...(meta.sets[f] || {}) };
      else if ((spec.type === "map" || spec.type === "maxmap")) {
        const items = {};
        for (const [k, x] of Object.entries(isObj(v) ? v : {})) items[k] = { v: x, t: meta.maps[f]?.[k] || 0 };
        out.fields[f] = { items, del: { ...(meta.mapDel[f] || {}) } };
      } else if (spec.type === "list") out.fields[f] = { items: (Array.isArray(v) ? v : []).filter(isObj), del: { ...(meta.listDel[f] || {}) } };
      else if (spec.type === "value") out.fields[f] = { v: v ?? null, t: meta.vals[f] || 0 };
      else if (spec.type === "max") out.fields[f] = { v: +v || 0, t: meta.maxT[f] || 0 };
      else if (spec.type === "counter") out.fields[f] = { ...(meta.peers[f] || {}), [DEVICE]: { ...(meta.own[f] || {}) } };
    }
    return out;
  }

  function parse(d) {
    if (!isObj(d.fields)) throw new Error("缺少 fields");
    const num = (x) => (Number.isFinite(+x) ? +x : 0);
    const out = { resetAt: num(d.resetAt), settings: isObj(d.settings) ? d.settings : {}, settingsU: num(d.settingsU), fields: {} };
    for (const [f, spec] of Object.entries(F)) {
      const x = d.fields[f];
      if (spec.type === "set") {
        const o = {};
        if (isObj(x)) for (const [id, e] of Object.entries(x)) if (isObj(e)) o[id] = { on: e.on ? 1 : 0, t: num(e.t) };
        out.fields[f] = o;
      } else if ((spec.type === "map" || spec.type === "maxmap")) {
        const items = {}, del = {};
        if (isObj(x?.items)) for (const [k, e] of Object.entries(x.items)) if (isObj(e) && "v" in e) items[k] = { v: e.v, t: num(e.t) };
        if (isObj(x?.del)) for (const [k, t] of Object.entries(x.del)) del[k] = num(t);
        out.fields[f] = { items, del };
      } else if (spec.type === "list") {
        const del = {};
        if (isObj(x?.del)) for (const [k, t] of Object.entries(x.del)) del[k] = num(t);
        out.fields[f] = { items: Array.isArray(x?.items) ? x.items.filter((e) => isObj(e) && typeof e._id === "string") : [], del };
      } else if (spec.type === "value" || spec.type === "max") {
        out.fields[f] = isObj(x) ? { v: spec.type === "max" ? num(x.v) : x.v ?? null, t: num(x.t) } : { v: spec.type === "max" ? 0 : null, t: 0 };
      } else if (spec.type === "counter") {
        const o = {};
        if (isObj(x)) for (const [dev, log] of Object.entries(x)) if (isObj(log)) {
          o[dev] = {};
          for (const [day, e] of Object.entries(log)) if (isObj(e)) o[dev][day] = { n: Math.max(0, num(e.n)), t: num(e.t) };
        }
        out.fields[f] = o;
      }
    }
    return out;
  }

  function merge(a, b) {
    const R = Math.max(a.resetAt, b.resetAt);
    const newerS = b.settingsU > a.settingsU ? b : a;
    const out = { resetAt: R, settings: { ...a.settings, ...newerS.settings }, settingsU: Math.max(a.settingsU, b.settingsU), fields: {} };
    for (const [f, spec] of Object.entries(F)) {
      const A = a.fields[f], B = b.fields[f];
      if (spec.type === "set") {
        const o = {};
        for (const id of new Set([...Object.keys(A), ...Object.keys(B)])) {
          const x = A[id], y = B[id];
          const w = !x ? y : !y ? x : y.t > x.t || (y.t === x.t && y.on > x.on) ? y : x;
          if (w.t >= R) o[id] = w;
        }
        out.fields[f] = o;
      } else if (spec.type === "maxmap") {
        // 每个 key 取最大值（最高分、最远波次）；早于最近一次清空的不算
        const items = {};
        for (const k of new Set([...Object.keys(A.items), ...Object.keys(B.items)])) {
          const c = [A.items[k], B.items[k]].filter((x) => x && x.t >= R);
          if (c.length) items[k] = c.reduce((p, q) => (+q.v > +p.v || (+q.v === +p.v && q.t > p.t) ? q : p));
        }
        out.fields[f] = { items, del: {} };
      } else if ((spec.type === "map" || spec.type === "maxmap")) {
        const items = {}, del = {};
        for (const k of new Set([...Object.keys(A.del), ...Object.keys(B.del)])) {
          const t = Math.max(A.del[k] || 0, B.del[k] || 0);
          if (t >= R) del[k] = t;
        }
        for (const k of new Set([...Object.keys(A.items), ...Object.keys(B.items)])) {
          const x = A.items[k], y = B.items[k];
          const w = !x ? y : !y ? x : y.t > x.t || (y.t === x.t && stable(y.v) > stable(x.v)) ? y : x;
          if (w.t < R || (k in del && del[k] >= w.t)) continue;
          delete del[k];
          items[k] = w;
        }
        out.fields[f] = { items, del };
      } else if (spec.type === "list") {
        const del = {};
        for (const k of new Set([...Object.keys(A.del), ...Object.keys(B.del)])) {
          const t = Math.max(A.del[k] || 0, B.del[k] || 0);
          if (t >= R) del[k] = t;
        }
        const map = new Map();
        for (const e of [...B.items, ...A.items]) {
          const o = map.get(e._id), eu = e._u || 0, ou = o ? o._u || 0 : -1;
          if (!o || eu > ou || (eu === ou && stable(e) > stable(o))) map.set(e._id, e);
        }
        let items = [];
        for (const e of map.values()) {
          if ((e._u || 0) < R || (e._id in del && del[e._id] >= (e._u || 0))) continue;
          delete del[e._id];
          items.push(e);
        }
        const later = (x, y) => (y._u || 0) - (x._u || 0) || (x._id < y._id ? -1 : x._id > y._id ? 1 : 0);
        if (spec.uniq) {
          const best = new Map();
          for (const e of items) { const k = stable(e[spec.uniq]), o = best.get(k); if (!o || later(e, o) < 0) best.set(k, e); }
          items = [...best.values()];
        }
        items.sort(spec.sortBy ? (x, y) => (String(y[spec.sortBy]) > String(x[spec.sortBy]) ? 1 : String(y[spec.sortBy]) < String(x[spec.sortBy]) ? -1 : later(x, y)) : later);
        if (spec.max) items = items.slice(0, spec.max);
        out.fields[f] = { items, del };
      } else if (spec.type === "value") {
        const w = B.t > A.t || (B.t === A.t && stable(B.v) > stable(A.v)) ? B : A;
        out.fields[f] = w.t >= R ? w : { v: null, t: R };
      } else if (spec.type === "max") {
        const c = [A, B].filter((x) => x.t >= R);
        out.fields[f] = c.length ? c.reduce((p, q) => (q.v > p.v || (q.v === p.v && q.t > p.t) ? q : p)) : { v: 0, t: R };
      } else if (spec.type === "counter") {
        const o = {};
        for (const dev of new Set([...Object.keys(A), ...Object.keys(B)])) {
          const log = {};
          for (const src of [B[dev] || {}, A[dev] || {}]) for (const [day, e] of Object.entries(src)) {
            if (e.t < R) continue;
            const p = log[day];
            if (!p || e.t > p.t || (e.t === p.t && e.n > p.n)) log[day] = e;
          }
          if (Object.keys(log).length) o[dev] = log;
        }
        out.fields[f] = o;
      }
    }
    return out;
  }

  // 规范化：列表按 _id 排序，和本地显示顺序无关
  function canon(d) {
    const fieldsC = {};
    for (const [f, spec] of Object.entries(F)) {
      const x = d.fields[f];
      fieldsC[f] = spec.type === "list" ? { items: [...x.items].sort((p, q) => (p._id < q._id ? -1 : 1)), del: x.del } : x;
    }
    return stable({ resetAt: d.resetAt, settings: SYNC_KEYS.map((k) => d.settings[k] ?? null), settingsU: d.settingsU, fields: fieldsC });
  }

  function adopt(m) {
    meta.resetAt = m.resetAt;
    meta.settingsU = m.settingsU;
    if (store[settingsKey]) for (const k of SYNC_KEYS) if (m.settings[k] !== undefined) store[settingsKey][k] = m.settings[k];
    for (const [f, spec] of Object.entries(F)) {
      const x = m.fields[f];
      if (spec.type === "set") {
        meta.sets[f] = x;
        const on = new Set(Object.keys(x).filter((id) => x[id].on));
        const kept = (Array.isArray(store[f]) ? store[f] : []).filter((id) => on.has(id));
        const added = [...on].filter((id) => !kept.includes(id)).sort((p, q) => x[q].t - x[p].t);
        store[f] = [...added, ...kept]; // 新同步来的放前面（收藏列表按最近收藏排）
      } else if ((spec.type === "map" || spec.type === "maxmap")) {
        store[f] = Object.fromEntries(Object.entries(x.items).map(([k, e]) => [k, e.v]));
        meta.maps[f] = Object.fromEntries(Object.entries(x.items).map(([k, e]) => [k, e.t]));
        meta.mapDel[f] = x.del;
      } else if (spec.type === "list") {
        store[f] = x.items;
        meta.listDel[f] = x.del;
      } else if (spec.type === "value") {
        store[f] = x.v; meta.vals[f] = x.t;
      } else if (spec.type === "max") {
        store[f] = x.v; meta.maxT[f] = x.t;
      } else if (spec.type === "counter") {
        meta.own[f] = x[DEVICE] || {};
        meta.peers[f] = Object.fromEntries(Object.entries(x).filter(([dev]) => dev !== DEVICE));
        const sum = {};
        for (const log of Object.values(x)) for (const [day, e] of Object.entries(log)) if (e.n) sum[day] = (sum[day] || 0) + e.n;
        store[f] = sum;
      }
    }
    takeSnapshot();
    saveMeta();
    write();
  }

  return { track, reset, device: DEVICE, adapter: { payload, parse, merge, canon, adopt } };
}
