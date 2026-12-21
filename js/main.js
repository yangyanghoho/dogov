// 入口：渲染器、基地界面、商店、设置、存档同步、主循环
import * as THREE from "three";
import { store, save, coins, earn, spend, addStat, Sync, requestPersist, persisted, exportData, importData, resetAll } from "./store.js";
import { DIFFS, DIFF_ORDER, diffOf, WEAPONS, WEAPON_ORDER, UPGRADES, UPGRADE_ORDER, DOGS, DOG_ORDER, LEVELS, levelById, ITEMS, TIERS } from "./data.js";
import { createGame } from "./game.js";
import { createFx } from "./fx.js";
import { createHud } from "./hud.js";
import { makeDog, animDog, G, mat, RIM, RIM_K } from "./models.js";
import { RoomEnvironment } from "./vendor/addons/RoomEnvironment.js";
import { input, setEnabled, consume, bindCanvas, bindTouch, setJoyScale, onMode } from "./input.js";
import * as Audio from "./audio.js";

const VERSION = "1.1.0";
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const S = store.set;
const DEBUG = new URLSearchParams(location.search).has("debug");
const isTouch = matchMedia("(pointer: coarse)").matches || navigator.maxTouchPoints > 0;
if (isTouch) input.mode = "touch";

/* ============ 渲染器 ============ */
function qualityOf(q) {
  if (q === "auto") q = isTouch ? "medium" : "high";
  return { id: q, pr: q === "low" ? 1 : q === "medium" ? 1.5 : 2, shadows: q !== "low", map: q === "high" ? 2048 : 1024, aa: q !== "low" };
}
const Q = qualityOf(S.quality);
const canvas = $("#gl");
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: Q.aa, alpha: true, powerPreference: "high-performance" });
} catch (e) {
  $("#loadText").textContent = "这台设备不支持 WebGL，没法运行 3D 游戏";
  throw e;
}
renderer.setPixelRatio(Math.min(devicePixelRatio || 1, Q.pr));
renderer.setSize(innerWidth, innerHeight, false);
renderer.setClearColor(0x000000, 0);
renderer.shadowMap.enabled = Q.shadows;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NeutralToneMapping; renderer.toneMappingExposure = 1.0;
// 环境反射：塑料玩具一样的柔和高光（和泡泡突击同一套做法）
const envTex = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;

// 游戏场景
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(42, innerWidth / innerHeight, 0.5, 240);
const hemi = new THREE.HemisphereLight(0xffffff, 0x8a7a66, 1.1);
const sun = new THREE.DirectionalLight(0xfff2dd, 2.1);
sun.castShadow = Q.shadows;
sun.shadow.mapSize.set(Q.map, Q.map);
Object.assign(sun.shadow.camera, { left: -26, right: 26, top: 26, bottom: -26, near: 1, far: 80 });
sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.04;
const lamp = new THREE.PointLight(0xffd9a0, 0, 14, 1.4);
scene.add(hemi, sun, sun.target, lamp);
scene.environment = envTex;
scene.fog = new THREE.Fog(0x9fd8ff, 60, 120);

// 基地场景：草地圆台 + 狗窝 + 当前狗狗
const menu = { scene: new THREE.Scene(), cam: new THREE.PerspectiveCamera(32, innerWidth / innerHeight, 0.1, 100), dog: null, dogId: "", gunId: "" };
{
  const m = menu.scene;
  m.environment = envTex;
  m.add(new THREE.HemisphereLight(0xffffff, 0xc9b49a, 1.1));
  const d = new THREE.DirectionalLight(0xfff4e6, 1.7); d.position.set(3, 6, 4); d.castShadow = Q.shadows; d.shadow.mapSize.set(1024, 1024);
  Object.assign(d.shadow.camera, { left: -4, right: 4, top: 4, bottom: -4 });
  m.add(d);
  const add = (geo, color, p, s, r) => { const o = new THREE.Mesh(G[geo], mat(color)); o.position.set(...p); o.scale.set(...s); if (r) o.rotation.set(...r); o.castShadow = o.receiveShadow = true; m.add(o); return o; };
  const base = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.4, 0.4, 32), mat(0x7cc35a)); base.position.y = -0.2; base.receiveShadow = true; m.add(base);
  add("cyl", 0x9a6a44, [0, -0.55, 0], [4.9, 0.4, 4.9]);
  // 狗窝
  add("box", 0xd9483b, [-1.2, 0.5, -1.2], [1.3, 1.0, 1.2], [0, 0.5, 0]);
  add("box", 0x6b3a2a, [-1.0, 0.36, -0.75], [0.5, 0.65, 0.05], [0, 0.5, 0]);
  add("box", 0xf2e2c0, [-1.42, 1.18, -1.05], [1.0, 0.1, 1.45], [0, 0.5, 0.65]);
  add("box", 0xf2e2c0, [-0.98, 1.18, -1.35], [1.0, 0.1, 1.45], [0, 0.5, -0.65]);
  add("cyl", 0x3b7fd9, [1.2, 0.08, 0.6], [0.5, 0.16, 0.5]);
  add("cyl", 0xa8622c, [1.2, 0.17, 0.6], [0.4, 0.04, 0.4]);
  add("box", 0xf2ede0, [0.9, 0.06, 1.3], [0.12, 0.1, 0.5], [0, 0.7, 0]);
  for (let i = 0; i < 9; i++) { const a = i * 0.7 + 0.3, r = 2.0 + (i % 3) * 0.15; add("sph", [0xff6b8a, 0xffd23a, 0xffffff, 0xb57bff][i % 4], [Math.cos(a) * r, 0.12, Math.sin(a) * r], [0.2, 0.2, 0.2]); }
  add("cyl", 0x7a5232, [1.7, 0.6, -1.3], [0.22, 1.2, 0.22]);
  add("sph", 0x5fb548, [1.7, 1.5, -1.3], [1.2, 1.1, 1.2]);
}
function setMenuDog() {
  const id = S.dog, gun = S.loadout[0] || "pistol";
  if (menu.dog && menu.dogId === id && menu.gunId === gun) return;
  if (menu.dog) menu.scene.remove(menu.dog);
  menu.dog = makeDog(DOGS[id] || DOGS.shiba);
  menu.dog.userData.setGun(gun);
  menu.dog.scale.setScalar(1.6);
  menu.dog.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  menu.scene.add(menu.dog);
  menu.dogId = id; menu.gunId = gun;
}
function layoutMenuCam() {
  const w = innerWidth, h = innerHeight, c = menu.cam;
  c.aspect = w / h;
  const land = w > h * 1.05;
  if (land) { c.position.set(0, 2.6, 6.8); c.setViewOffset(w, h, w * 0.22, h * 0.02, w, h); }
  else { const k = Math.min(2.2, 1.15 / c.aspect); c.position.set(0, 2.8 * k, 7.6 * k); c.setViewOffset(w, h, 0, h * 0.3, w, h); }
  c.lookAt(0, 0.7, 0);
  c.updateProjectionMatrix();
}

/* ============ 主题 / 场景光照 ============ */
const THEME_COLOR = { light: "#f4efe6", dark: "#12141c" };
const themeNow = () => (S.theme === "auto" ? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light") : S.theme);
function applyTheme() {
  const t = themeNow();
  document.documentElement.dataset.theme = t;
  $('meta[name="theme-color"]').setAttribute("content", THEME_COLOR[t]);
  lightScene();
}
matchMedia("(prefers-color-scheme: dark)").addEventListener?.("change", () => S.theme === "auto" && applyTheme());
let curLevel = levelById(S.level);
function lightScene() {
  const night = themeNow() === "dark", L = curLevel;
  const bg = new THREE.Color(night ? L.skyN : L.sky);
  scene.background = bg;
  scene.fog.color.copy(bg);
  scene.fog.near = L.fog[0] * (night ? 0.8 : 1); scene.fog.far = L.fog[1] * (night ? 0.8 : 1);
  hemi.color.set(night ? 0x8ea2ff : 0xffffff); hemi.groundColor.set(night ? 0x2a2440 : 0x8a7a66);
  hemi.intensity = night ? 0.5 : 0.95;
  sun.color.set(night ? 0xa9b8ff : 0xfff2dd); sun.intensity = night ? 0.8 : 1.8;
  scene.environmentIntensity = night ? 0.35 : 1;
  RIM.value.set(night ? 0x9fb4ff : 0xfff0e0); RIM_K.value = night ? 0.4 : 0.25;
  lamp.intensity = night ? 28 : 0;
}

/* ============ 游戏 ============ */
const fx = createFx(scene, { particles: Q.id === "low" ? 300 : 600, numbersEl: $("#numbers") });
let lastDiff = diffOf(S);
const hud = createHud({ lootK: () => (game.state ? game.state.diff.loot : lastDiff.loot) });
const game = createGame({ scene, camera, fx, hud, sun, set: S });
bindCanvas(canvas);
bindTouch({ zone: $("#tZone"), move: $("#joyMove"), moveKnob: $("#joyMoveKnob"), aim: $("#joyAim"), aimKnob: $("#joyAimKnob"), buttons: $$("#touch .tbtn") }, S.joy);
onMode(() => syncTouchUI());
function syncTouchUI() {
  const t = input.mode === "touch";
  document.body.classList.toggle("touch", t);
  document.body.classList.toggle("manual-fire", !S.autoFire);
  $("#touch").hidden = !(t && state === "play");
  document.body.classList.toggle("playing", state === "play");
}
if (DEBUG) window.__wk = { game, store, input, renderer };

let state = "loading";
const screens = ["loading", "home", "pause", "result", "shop", "settings", "help"];
function show(id, on = true) { $("#" + id).hidden = !on; }
function toast(msg) { hud.toast(msg); }

const levelUnlocked = (i) => DEBUG || i === 0 || (store.cleared[LEVELS[i - 1].id] || 0) > 0;
const rankOf = (d) => (d.id === "easy" ? 1 : d.id === "normal" ? 2 : d.id === "hard" ? 3 : d.id === "hell" ? 4 : d.loot >= 1.7 ? 4 : d.loot >= 1.3 ? 3 : d.loot >= 1 ? 2 : 1);
const RANK_NAME = ["", "轻松", "普通", "困难", "噩梦"];

let persistAsked = false;
function startRun() {
  Audio.unlock();
  if (!persistAsked) { persistAsked = true; requestPersist(); }
  const idx = LEVELS.findIndex((l) => l.id === S.level);
  if (idx < 0 || !levelUnlocked(idx)) { S.level = "park"; }
  if (!store.dogs.includes(S.dog)) S.dog = "shiba";
  S.loadout = S.loadout.map((w, i) => (w && store.owned.includes(w) ? w : i === 0 ? "pistol" : ""));
  curLevel = levelById(S.level);
  lastDiff = diffOf(S);
  screens.forEach((s) => show(s, false));
  show("loading");
  $("#loadText").textContent = `正在前往${curLevel.name}…`;
  setTimeout(() => {
    lightScene();
    game.start({ levelId: S.level, diff: lastDiff, dogId: S.dog, loadout: S.loadout, upg: store.upg, shadows: Q.shadows, end: onRunEnd });
    show("loading", false);
    show("hud");
    state = "play";
    setEnabled(true);
    syncTouchUI();
    if (input.mode === "touch") { $("#tHint").classList.add("show"); setTimeout(() => $("#tHint").classList.remove("show"), 4000); }
  }, 40);
}
function pauseGame() {
  if (state !== "play") return;
  state = "paused";
  setEnabled(false);
  const st = game.state;
  if (st) $("#pauseInfo").textContent = `${st.level.name} · ${st.diff.name} · 背包 ${st.p.bag.length}/${st.p.bagMax}（约 ¥${game.bagValue()}）· 已用时 ${fmtTime(st.t)}`;
  show("pause");
  syncTouchUI();
}
function resumeGame() {
  if (state !== "paused") return;
  show("pause", false); show("settings", false); show("help", false);
  state = "play";
  setEnabled(true);
  syncTouchUI();
}
const fmtTime = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
function quitRun() {
  if (!confirm("放弃任务等于阵亡：背包里的东西会丢掉（保险袋除外）。确定放弃？")) return;
  show("pause", false);
  state = "play"; setEnabled(false);
  game.abort();
  syncTouchUI();
}
function onRunEnd(res) {
  setEnabled(false);
  show("hud", false);
  state = "result";
  syncTouchUI();
  const rank = rankOf(res.diff);
  let bonus = 0, first = false, unlocked = "";
  if (res.success && res.bossKilled) {
    const prev = store.cleared[res.level] || 0;
    if (rank > prev) {
      store.cleared[res.level] = rank; first = true; bonus = 350 * rank;
      const i = LEVELS.findIndex((l) => l.id === res.level);
      if (!prev && LEVELS[i + 1]) unlocked = LEVELS[i + 1].name;
    }
  }
  addStat("runs"); addStat(res.success ? "extracts" : "deaths"); addStat("kills", res.kills);
  if (res.bossKilled) addStat("bosses");
  if (res.value > (store.best[res.level] || 0)) store.best[res.level] = res.value;
  earn(res.value + bonus);
  save();
  // 结算界面
  const L = levelById(res.level);
  $("#rBadge").className = "r-badge " + (res.success ? "ok" : "bad");
  $("#rBadge").innerHTML = res.success ? '<svg viewBox="0 0 24 24"><path d="m5 12 5 5 9-10"/></svg>' : '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>';
  $("#rTitle").textContent = res.success ? (res.bossKilled ? "通关！成功撤离" : "成功撤离") : "阵亡";
  $("#rSub").textContent = `${L.name} · ${res.diff.name}` + (res.success ? "" : res.kept.length ? ` · 保险袋保住了 ${res.kept.length} 件` : " · 背包全丢了");
  const keptSet = [...res.kept];
  const chips = res.items.slice().sort((a, b) => ITEMS[b].value - ITEMS[a].value).map((id) => {
    const i = keptSet.indexOf(id), kept = i >= 0;
    if (kept) keptSet.splice(i, 1);
    const it = ITEMS[id];
    return `<span class="chip t${it.tier}${kept ? "" : " lost"}"><i style="background:${TIERS[it.tier].css}"></i>${esc(it.name)}<em>¥${Math.round(it.value * res.diff.loot)}</em></span>`;
  });
  $("#rItems").innerHTML = chips.length ? chips.join("") : `<p class="hint">这次什么都没带出来</p>`;
  $("#rStats").innerHTML = [
    ["带出价值", "¥" + res.value],
    first ? ["首次通关奖励", "+¥" + bonus] : null,
    ["击败敌人", res.kills],
    ["用时", fmtTime(res.time)],
    ["现有金币", "¥" + coins()],
  ].filter(Boolean).map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join("") + (unlocked ? `<p class="unlock">解锁新地图：${esc(unlocked)}</p>` : "");
  show("result");
  Audio.music(Audio.BASE_TRACK);
}

/* ============ 基地界面 ============ */
function refreshHome() {
  $("#coinTxt").textContent = "¥ " + coins();
  setMenuDog();
  const d = DOGS[S.dog] || DOGS.shiba;
  $("#dogName").textContent = d.name;
  $("#dogPerk").textContent = `${d.perk} · 生命 ${d.hp + (store.upg.hp || 0) * 15}`;
  $("#dogPrev").disabled = $("#dogNext").disabled = store.dogs.length < 2;
  // 地图
  $("#levelList").innerHTML = LEVELS.map((L, i) => {
    const ok = levelUnlocked(i), c = store.cleared[L.id] || 0, best = store.best[L.id] || 0;
    const g = `linear-gradient(135deg, #${L.sky.toString(16).padStart(6, "0")}, #${L.ground.toString(16).padStart(6, "0")})`;
    return `<button type="button" class="lv${ok ? "" : " locked"}" data-id="${L.id}" aria-pressed="${S.level === L.id}" ${ok ? "" : 'aria-disabled="true"'}>
      <i class="lv-art" style="background:${g}"></i>
      <b>${esc(L.name)}</b><small>${esc(L.tag)}</small>
      <em>${ok ? (c ? `已通关 · ${RANK_NAME[c]}` : "未通关") + (best ? ` · 最高 ¥${best}` : "") : `通关「${esc(LEVELS[i - 1].name)}」解锁`}</em>
    </button>`;
  }).join("");
  $$("#levelList .lv").forEach((b) => b.addEventListener("click", () => {
    if (b.classList.contains("locked")) { toast("先在任意难度下击败上一张地图的 Boss 并撤离"); return; }
    S.level = b.dataset.id; curLevel = levelById(S.level); save(); Audio.play("click"); refreshHome();
  }));
  const L = levelById(S.level);
  // 难度
  $("#diffSeg").innerHTML = DIFF_ORDER.map((k) => `<button type="button" data-d="${k}" aria-pressed="${S.diff === k}">${DIFFS[k].name}</button>`).join("");
  $$("#diffSeg button").forEach((b) => b.addEventListener("click", () => { S.diff = b.dataset.d; save(); Audio.play("click"); refreshHome(); }));
  const D = diffOf(S);
  $("#diffDesc").textContent = S.diff === "custom" ? `战利品价值 ×${D.loot}（随难度自动换算）${D.regen ? "，会自动回血" : ""}` : DIFFS[S.diff].desc;
  $("#customBox").hidden = S.diff !== "custom";
  for (const k of ["cHp", "cDmg", "cCnt"]) { $("#" + k).value = S[k]; $("#" + k + "O").textContent = S[k] + "%"; }
  // 武器
  const slot = (i) => {
    const id = S.loadout[i], w = WEAPONS[id];
    return `<button type="button" class="slot" data-i="${i}"><small>${i ? "副武器" : "主武器"}</small><b>${w ? esc(w.name) : "空"}</b><span>${w ? `伤害 ${w.dmg}${w.pellets > 1 ? "×" + w.pellets : ""} · 射速 ${w.rate} · 弹匣 ${w.mag}` : store.owned.length > 1 ? "点击装备" : "在商店买第二把枪"}</span></button>`;
  };
  $("#loadout").innerHTML = slot(0) + slot(1);
  $$("#loadout .slot").forEach((b) => b.addEventListener("click", () => cycleWeapon(+b.dataset.i)));
  $("#playSub").textContent = `${L.name} · ${D.name}`;
  const st = store.stats, n = (k) => st[k] || 0;
  $("#statsTxt").textContent = `出击 ${n("runs")} 次 · 撤离 ${n("extracts")} · 阵亡 ${n("deaths")} · 击败 ${n("kills")} 只敌人 · 打倒 Boss ${n("bosses")} 次`;
}
function cycleWeapon(i) {
  const list = WEAPON_ORDER.filter((id) => store.owned.includes(id) && id !== S.loadout[1 - i]);
  if (i === 1) list.unshift("");
  if (list.length <= 1 && i === 0) { toast("在商店里买更多武器"); return; }
  const cur = list.indexOf(S.loadout[i] || "");
  S.loadout[i] = list[(cur + 1) % list.length];
  S.loadout = [...S.loadout];
  save(); Audio.play("reload"); refreshHome();
}
for (const k of ["cHp", "cDmg", "cCnt"]) $("#" + k).addEventListener("input", (e) => { S[k] = +e.target.value; $("#" + k + "O").textContent = S[k] + "%"; save(); const D = diffOf(S); $("#diffDesc").textContent = `战利品价值 ×${D.loot}（随难度自动换算）${D.regen ? "，会自动回血" : ""}`; });
function stepDog(dir) {
  const list = DOG_ORDER.filter((d) => store.dogs.includes(d));
  const i = list.indexOf(S.dog);
  S.dog = list[(i + dir + list.length) % list.length];
  save(); Audio.play("bark"); refreshHome();
}
$("#dogPrev").addEventListener("click", () => stepDog(-1));
$("#dogNext").addEventListener("click", () => stepDog(1));
$("#playBtn").addEventListener("click", startRun);
$("#againBtn").addEventListener("click", startRun);
$("#rHomeBtn").addEventListener("click", goHome);
function goHome() {
  screens.forEach((s) => show(s, false));
  show("home");
  state = "home";
  syncTouchUI();
  refreshHome();
  Audio.music(Audio.BASE_TRACK);
}
$("#pauseBtn").addEventListener("click", pauseGame);
$("#resumeBtn").addEventListener("click", resumeGame);
$("#quitBtn").addEventListener("click", quitRun);
const openHelp = () => show("help");
$("#helpBtn").addEventListener("click", openHelp);
$("#helpBtn2").addEventListener("click", openHelp);
$("#pHelpBtn").addEventListener("click", openHelp);
$("#helpClose").addEventListener("click", () => { show("help", false); if (!store.seenHelp) { store.seenHelp = true; save(); } });
$("#themeBtn").addEventListener("click", () => { S.theme = themeNow() === "dark" ? "light" : "dark"; save(); applyTheme(); });
addEventListener("keydown", (e) => {
  if (e.code === "Escape" && state === "paused" && $("#settings").hidden && $("#help").hidden) resumeGame();
  if (e.code === "Escape" && !$("#help").hidden) show("help", false);
});

/* ============ 商店 ============ */
let shopTab = "weapons";
function renderShop() {
  $("#shopCoin").textContent = "¥ " + coins();
  $$("#shopTabs button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.tab === shopTab));
  const money = coins();
  let html = "";
  if (shopTab === "weapons") {
    html = WEAPON_ORDER.map((id) => {
      const w = WEAPONS[id], own = store.owned.includes(id);
      const stat = `伤害 ${w.dmg}${w.pellets > 1 ? "×" + w.pellets : ""} · 射速 ${w.rate}/秒 · 弹匣 ${w.mag} · 射程 ${w.range}${w.explode ? " · 爆炸" : ""}${w.pierce ? " · 穿透 " + w.pierce : ""}`;
      return `<div class="item"><div class="lbl"><b>${esc(w.name)}</b><span>${esc(w.desc)}</span><small>${stat}</small></div>
        ${own ? `<span class="owned">已拥有</span>` : `<button class="btn sm buy" type="button" data-buy="w:${id}" ${money < w.price ? "disabled" : ""}>¥${w.price}</button>`}</div>`;
    }).join("");
  } else if (shopTab === "upg") {
    html = UPGRADE_ORDER.map((k) => {
      const u = UPGRADES[k], lv = store.upg[k] || 0, max = lv >= u.max;
      const pips = Array.from({ length: u.max }, (_, i) => `<i class="${i < lv ? "on" : ""}"></i>`).join("");
      return `<div class="item"><div class="lbl"><b>${esc(u.name)} <span class="pips">${pips}</span></b><span>现在：${lv ? esc(u.desc(lv)) : "未强化"}</span>${max ? "" : `<small>下一级：${esc(u.desc(lv + 1))}</small>`}</div>
        ${max ? `<span class="owned">已满级</span>` : `<button class="btn sm buy" type="button" data-buy="u:${k}" ${money < u.cost[lv] ? "disabled" : ""}>¥${u.cost[lv]}</button>`}</div>`;
    }).join("");
  } else {
    html = DOG_ORDER.map((id) => {
      const d = DOGS[id], own = store.dogs.includes(id), sel = S.dog === id;
      return `<div class="item"><div class="lbl"><b>${esc(d.name)}</b><span>${esc(d.perk)}</span><small>生命 ${d.hp} · 移速 ${Math.round(d.speed * 100)}%</small></div>
        ${own ? (sel ? `<span class="owned">出战中</span>` : `<button class="btn sm" type="button" data-pick="${id}">出战</button>`) : `<button class="btn sm buy" type="button" data-buy="d:${id}" ${money < d.price ? "disabled" : ""}>¥${d.price}</button>`}</div>`;
    }).join("");
  }
  $("#shopList").innerHTML = html;
  $$("#shopList [data-buy]").forEach((b) => b.addEventListener("click", () => buy(b.dataset.buy)));
  $$("#shopList [data-pick]").forEach((b) => b.addEventListener("click", () => { S.dog = b.dataset.pick; save(); Audio.play("bark"); renderShop(); refreshHome(); }));
}
function buy(key) {
  const [kind, id] = key.split(":");
  let price = 0, name = "";
  if (kind === "w") { price = WEAPONS[id].price; name = WEAPONS[id].name; }
  else if (kind === "u") { const lv = store.upg[id] || 0; price = UPGRADES[id].cost[lv]; name = UPGRADES[id].name; }
  else { price = DOGS[id].price; name = DOGS[id].name; }
  if (!spend(price)) { toast("金币不够，再去捡点东西吧"); return; }
  if (kind === "w") { store.owned.push(id); if (!S.loadout[1]) S.loadout = [S.loadout[0], id]; }
  else if (kind === "u") store.upg[id] = (store.upg[id] || 0) + 1;
  else { store.dogs.push(id); S.dog = id; }
  save();
  Audio.play("buy");
  toast(`买到了：${name}`);
  renderShop(); refreshHome();
}
$("#shopBtn").addEventListener("click", () => { renderShop(); show("shop"); });
$("#shopClose").addEventListener("click", () => show("shop", false));
$$("#shopTabs button").forEach((b) => b.addEventListener("click", () => { shopTab = b.dataset.tab; Audio.play("click"); renderShop(); }));

/* ============ 设置 ============ */
const SET_ROWS = [
  ["theme", "外观", "seg", [["auto", "跟随系统"], ["light", "白天"], ["dark", "夜晚"]], "夜晚模式下地图也会变成夜景"],
  ["quality", "画质", "seg", [["auto", "自动"], ["low", "省电"], ["medium", "中"], ["high", "高"]], "手机发热可以调低；阴影开关在重新打开游戏后生效"],
  ["autoFire", "触屏自动开火", "switch", null, "右摇杆推出去就开火；关掉后按住右下角的开火键（翻滚旁边）"],
  ["aimAssist", "辅助瞄准", "switch", null, "触屏和手柄：瞄准方向附近有敌人时自动对准"],
  ["joy", "摇杆大小", "seg", [["0.8", "小"], ["1", "中"], ["1.25", "大"]], ""],
  ["shake", "屏幕震动", "switch", null, "开枪、爆炸、受伤时镜头震动（手机上同时会振动）"],
  ["dmgNum", "伤害数字", "switch", null, ""],
  ["sfx", "音效", "range", [0, 1, 0.05], ""],
  ["music", "音乐", "range", [0, 1, 0.05], ""],
];
function renderSettings() {
  $("#setList").innerHTML = SET_ROWS.map(([k, label, type, opt, desc]) => {
    let ctl = "";
    if (type === "seg") ctl = `<div class="seg">${opt.map(([v, l]) => `<button type="button" data-k="${k}" data-v="${v}" aria-pressed="${String(S[k]) === v}">${l}</button>`).join("")}</div>`;
    else if (type === "range") ctl = `<input type="range" data-k="${k}" min="${opt[0]}" max="${opt[1]}" step="${opt[2]}" value="${S[k]}" aria-label="${label}"><output>${Math.round(S[k] * 100)}</output>`;
    else ctl = `<button type="button" class="switch" role="switch" data-k="${k}" aria-checked="${!!S[k]}" aria-label="${label}"></button>`;
    return `<div class="set-row"><div class="lbl"><b>${label}</b>${desc ? `<span>${desc}</span>` : ""}</div>${ctl}</div>`;
  }).join("") + syncPanelHTML() + `
    <div class="set-row"><div class="lbl"><b>持久化存储</b><span id="persistState">检查中…</span></div><button class="btn sm" type="button" id="persistBtn" hidden>申请</button></div>
    <div class="set-row"><div class="lbl"><b>存档备份</b><span>导出成文件保存；换设备或清理浏览器前记得导出</span></div>
      <div class="row"><button class="btn sm" type="button" id="expBtn">导出</button><button class="btn sm" type="button" id="impBtn">导入</button><button class="btn sm danger" type="button" id="rstBtn">清除</button></div></div>
    <input type="file" id="impFile" accept="application/json,.json" hidden>
    <p class="hint">逃离汪科夫 v${VERSION} · 存档只保存在这台设备的浏览器里，不需要登录</p>`;
  $$("#setList [data-k]").forEach((el) => {
    const k = el.dataset.k;
    if (el.tagName === "INPUT") el.addEventListener("input", () => {
      S[k] = +el.value; el.nextElementSibling.textContent = Math.round(S[k] * 100);
      Audio.setVol(S.sfx, S.music); save();
    });
    else if (el.classList.contains("switch")) el.addEventListener("click", () => { S[k] = !S[k]; el.setAttribute("aria-checked", S[k]); save(); syncTouchUI(); });
    else el.addEventListener("click", () => {
      S[k] = k === "joy" ? +el.dataset.v : el.dataset.v; save();
      $$(`#setList [data-k="${k}"]`).forEach((b) => b.setAttribute("aria-pressed", b === el));
      if (k === "theme") applyTheme();
      if (k === "joy") setJoyScale(S.joy);
      if (k === "quality") { const q = qualityOf(S.quality); renderer.setPixelRatio(Math.min(devicePixelRatio || 1, q.pr)); resize(); if (q.shadows !== Q.shadows) toast("阴影开关会在重新打开游戏后生效"); }
    });
  });
  const drawPersist = (on) => {
    const el = $("#persistState"), btn = $("#persistBtn");
    if (!el) return;
    if (on === null) { el.textContent = "这个浏览器不支持"; btn.hidden = true; return; }
    el.textContent = on ? "已开启，存档不会被浏览器自动清除" : "未开启，浏览器空间紧张时可能清掉存档"; btn.hidden = !!on;
  };
  persisted().then(drawPersist);
  $("#persistBtn").onclick = async () => { const ok = await requestPersist(); drawPersist(ok); if (!ok) toast("浏览器暂未批准，常玩一段时间或装到桌面后更容易获批"); };
  $("#expBtn").onclick = () => {
    const blob = new Blob([exportData()], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = `wangke-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const syncWarn = () => (Sync.account() ? "\n已开启同步，其他设备上的存档也会一起被替换。" : "");
  $("#impBtn").onclick = () => $("#impFile").click();
  $("#impFile").onchange = async (e) => {
    const f = e.target.files[0]; e.target.value = "";
    if (!f) return;
    if (!confirm("导入会替换现在的金币、解锁和强化。确定导入？" + syncWarn())) return;
    try { importData(await f.text()); applyTheme(); toast("存档已导入"); renderSettings(); refreshHome(); }
    catch (err) { toast(err.message || "导入失败：文件格式不对"); }
  };
  $("#rstBtn").onclick = () => {
    if (!confirm("清除全部金币、武器、狗狗、强化和通关记录？设置会保留。" + syncWarn())) return;
    resetAll(); toast("存档已清除"); renderSettings(); refreshHome();
  };
  bindSync();
}

/* ============ 存档同步（WebDAV） ============ */
function syncPanelHTML() {
  const a = Sync.account();
  if (!a) return `<div class="set-row col"><div class="lbl"><b>多设备同步（WebDAV）</b><span>填上你自己的 WebDAV，手机、平板、电脑之间同步金币、解锁、强化和通关记录。每台设备填一次，账号只存在这台设备上。</span></div>
    <form id="syncForm" class="sync-form">
      <label class="wide">WebDAV 文件夹地址<input class="input" id="dUrl" type="url" inputmode="url" autocomplete="url" autocapitalize="off" spellcheck="false" placeholder="https://dav.example.com/wangke/" required></label>
      <label>用户名<input class="input" id="dUser" autocomplete="username" autocapitalize="off" spellcheck="false" required></label>
      <label>密码<input class="input" id="dPass" type="password" autocomplete="current-password" required></label>
      <div class="wide"><button class="btn sm" id="dLogin">连接并同步</button></div>
    </form></div>`;
  return `<div class="set-row"><div class="lbl"><b>多设备同步（WebDAV）</b><span>${esc(a.user)} · ${esc(a.url)}</span><span class="sync-state" id="syncState"></span></div>
    <div class="row"><button class="btn sm" type="button" id="dNow">立即同步</button><button class="btn sm" type="button" id="dOut">退出</button></div></div>`;
}
function syncStateText() {
  const st = Sync.status(), a = Sync.account();
  if (st.state === "syncing") return ["", "同步中…"];
  if (st.state === "error") return ["error", st.msg || "同步失败"];
  if (st.state === "offline") return ["offline", st.msg || "离线"];
  if (!a || !a.lastSync) return ["", "还没有同步过"];
  const d = new Date(a.lastSync);
  return ["ok", `上次同步 ${d.getMonth() + 1}月${d.getDate()}日 ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}${a.dirty ? "，有改动等待上传" : ""}`];
}
function drawSyncState() {
  const a = Sync.account(), st = Sync.status(), btn = $("#syncBtn");
  btn.hidden = !a;
  btn.classList.toggle("spin", st.state === "syncing");
  btn.dataset.state = st.state === "error" ? "error" : st.state === "offline" ? "offline" : a && a.lastSync ? "ok" : "";
  const el = $("#syncState");
  if (!el) return;
  const [cls, t] = syncStateText();
  el.className = "sync-state " + cls; el.textContent = t;
}
function bindSync() {
  $("#syncForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = $("#dLogin"); btn.disabled = true; btn.textContent = "连接中…";
    try { await Sync.login($("#dUrl").value.trim(), $("#dUser").value.trim(), $("#dPass").value); toast("已连接，存档同步完成"); renderSettings(); refreshHome(); }
    catch (err) { toast(err.message || "连接失败"); btn.disabled = false; btn.textContent = "连接并同步"; }
  });
  $("#dNow")?.addEventListener("click", () => Sync.syncNow().then(() => { toast("同步完成"); refreshHome(); }).catch((err) => toast(err.message)));
  $("#dOut")?.addEventListener("click", () => { if (!confirm("退出后这台设备不再同步，本机存档保留。确定退出？")) return; Sync.logout(); toast("已退出同步"); renderSettings(); });
  drawSyncState();
}
Sync.on("status", drawSyncState);
// 别的设备的改动合并进来：基地界面刷新；游戏进行中不打扰，回到基地再刷新
Sync.on("applied", () => {
  if (state === "home") refreshHome();
  if (!$("#settings").hidden && !document.activeElement?.closest?.("#syncForm")) renderSettings();
  if (!$("#shop").hidden) renderShop();
});
$("#syncBtn").addEventListener("click", () => {
  if (Sync.status().state === "error") { renderSettings(); show("settings"); return; }
  Sync.syncNow().then(() => toast("同步完成")).catch((err) => toast(err.message));
});
const openSettings = () => { renderSettings(); show("settings"); };
$("#setBtn").addEventListener("click", openSettings);
$("#pSetBtn").addEventListener("click", openSettings);
$("#setClose").addEventListener("click", () => show("settings", false));

/* ============ 安装到桌面 ============ */
let installEvt = null;
addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvt = e; $("#installBtn").hidden = false; });
$("#installBtn").addEventListener("click", async () => { if (!installEvt) return; installEvt.prompt(); await installEvt.userChoice.catch(() => {}); installEvt = null; $("#installBtn").hidden = true; });

/* ============ 尺寸 / 前后台 ============ */
function resize() {
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  layoutMenuCam();
}
addEventListener("resize", resize);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) { pauseGame(); Audio.suspend(true); } else Audio.suspend(false);
});
addEventListener("pointerdown", () => { Audio.unlock(); }, { passive: true });
addEventListener("keydown", () => Audio.unlock(), { passive: true });
Audio.setVol(S.sfx, S.music);

/* ============ 主循环 ============ */
let last = performance.now(), mt = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (state === "play") {
    if (consume("pause")) { pauseGame(); }
    else {
      game.update(dt);
      const st = game.state;
      if (st) lamp.position.set(st.p.x, 3, st.p.z);
    }
    if (game.running) renderer.render(scene, camera);
  } else if (state === "paused") {
    renderer.render(scene, camera);
  } else if (state !== "loading" || !game.running) {
    mt += dt;
    if (menu.dog) {
      menu.dog.rotation.y = Math.sin(mt * 0.5) * 0.6 + 0.35;
      animDog(menu.dog, mt, 0, 0, Math.max(0, Math.sin(mt * 1.3) - 0.92) * 6, 0);
    }
    renderer.render(menu.scene, menu.cam);
  }
}

/* ============ 启动 ============ */
applyTheme();
layoutMenuCam();
setMenuDog();
resize();
Sync.init();
Sync.requestPersist();
drawSyncState();
requestAnimationFrame(frame);
setTimeout(() => {
  if (state !== "loading" || game.running) return; // 已经开始游戏了就别再盖上基地界面
  goHome();
  if (!store.seenHelp) show("help");
}, 60);
if ("serviceWorker" in navigator && location.protocol !== "file:") addEventListener("load", () => navigator.serviceWorker.register("./sw.js").catch(() => {}));
