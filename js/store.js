// 本地存档：设置、金币、解锁、强化、通关记录；可选 WebDAV 多设备同步
// js/sync.js 和 js/docsync.js 是普通脚本（各应用共用），在 index.html 里先于本模块加载，提供 createSync / createDocAdapter
const KEY = "wangke.v1";
export const DEF_SET = {
  theme: "auto", quality: "auto", sfx: 0.8, music: 0.45, shake: true, dmgNum: true,
  aimAssist: true, autoFire: true, joy: 1,
  diff: "normal", cHp: 100, cDmg: 100, cCnt: 100,
  level: "park", dog: "shiba", loadout: ["pistol", ""],
};
const isObj = (o) => o && typeof o === "object" && !Array.isArray(o);
function normalize(d) {
  d = isObj(d) ? d : {};
  const set = { ...DEF_SET, ...(isObj(d.set) ? d.set : {}) };
  if (!Array.isArray(set.loadout) || set.loadout.length !== 2) set.loadout = [...DEF_SET.loadout];
  return {
    set,
    bank: { earned: 0, spent: 0, ...(isObj(d.bank) ? d.bank : {}) },   // 金币 = 累计获得 - 累计花费（两项都只增不减，多设备可以安全相加）
    owned: Array.isArray(d.owned) ? d.owned : ["pistol"],               // 已买的武器
    dogs: Array.isArray(d.dogs) ? d.dogs : ["shiba"],                    // 已解锁的狗狗
    upg: isObj(d.upg) ? d.upg : {},                                       // { 强化: 等级 }
    cleared: isObj(d.cleared) ? d.cleared : {},                           // { 关卡: 通关的最高难度等级 }
    best: isObj(d.best) ? d.best : {},                                    // { 关卡: 单局最高带出价值 }
    stats: { runs: 0, extracts: 0, deaths: 0, kills: 0, bosses: 0, ...(isObj(d.stats) ? d.stats : {}) },
    seenHelp: !!d.seenHelp,
  };
}
function load() {
  try { return normalize(JSON.parse(localStorage.getItem(KEY) || "{}")); } catch { return normalize({}); }
}
export const store = load();
if (!store.owned.includes("pistol")) store.owned.push("pistol");
if (!store.dogs.includes("shiba")) store.dogs.push("shiba");

export const coins = () => Math.max(0, Math.round((store.bank.earned || 0) - (store.bank.spent || 0)));
export const earn = (n) => { store.bank.earned = (store.bank.earned || 0) + Math.max(0, Math.round(n)); };
export const spend = (n) => {
  if (coins() < n) return false;
  store.bank.spent = (store.bank.spent || 0) + n;
  return true;
};
export const addStat = (k, n = 1) => { store.stats[k] = (store.stats[k] || 0) + n; };

const writeRaw = () => { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch {} };
// 同步规则：金币和累计数据按设备分开记再相加；解锁取并集；强化等级、通关难度、最高价值取最大；
// 只同步难度相关设置，画质、音量、手感等跟着设备走
export const SYNC = window.createDocAdapter({
  store, metaKey: "wangke.syncmeta", deviceKey: "wangke.device",
  fields: { bank: "counter", stats: "counter", owned: "set", dogs: "set", upg: "maxmap", cleared: "maxmap", best: "maxmap" },
  settings: ["diff", "cHp", "cDmg", "cCnt"], settingsKey: "set",
  write: writeRaw,
});
export const save = () => {
  const changed = SYNC.track();
  writeRaw();
  if (changed) dispatchEvent(new Event("wangke:changed"));
};
export const Sync = window.createSync({ app: "wangke", file: "wangke.json", accountKey: "wangke.sync", changeEvent: "wangke:changed", ...SYNC.adapter });

/* ---------- 备份 ---------- */
export function exportData() {
  const { seenHelp, ...rest } = store;
  return JSON.stringify({ app: "wangke", v: 1, at: new Date().toISOString(), ...rest }, null, 2);
}
// 导入 / 清除：先 reset()，让其他设备上的旧数据作废
export function importData(text) {
  const d = JSON.parse(text);
  if (!d || d.app !== "wangke") throw new Error("这不是汪科夫的存档文件");
  const n = normalize(d);
  SYNC.reset();
  replaceAll(n);
  save();
}
export function resetAll() {
  SYNC.reset();
  replaceAll(normalize({ set: store.set, seenHelp: true }));
  save();
}
function replaceAll(n) {
  const keepSet = store.set;
  for (const k of Object.keys(store)) delete store[k];
  Object.assign(store, n);
  store.set = Object.assign(keepSet, n.set); // 设置对象原地更新，别处持有的引用不失效
  if (!store.owned.includes("pistol")) store.owned.push("pistol");
  if (!store.dogs.includes("shiba")) store.dogs.push("shiba");
}

export const requestPersist = () => Sync.requestPersist();
export const persisted = () => Sync.persisted();
