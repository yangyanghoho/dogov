// 游戏内界面：血条、弹药、背包、小地图、方向指示、搜箱进度、撤离进度、提示
import * as THREE from "three";
import { ITEMS, TIERS } from "./data.js";
import { input } from "./input.js";

const $ = (s) => document.querySelector(s);
const v3 = new THREE.Vector3();
const cache = new Map();
// 只有内容变化时才写 DOM
function txt(el, s) { if (cache.get(el) !== s) { cache.set(el, s); el.textContent = s; } }
function wid(el, k) { const s = (Math.max(0, Math.min(1, k)) * 100).toFixed(1) + "%"; if (cache.get(el) !== s) { cache.set(el, s); el.style.width = s; } }

export function createHud({ lootK }) {
  const E = {
    hud: $("#hud"), hp: $("#hHp"), hpT: $("#hHpT"), ar: $("#hAr"), arBox: $("#hArBox"), st: $("#hSt"), dog: $("#hDog"),
    gun: $("#hGun"), ammo: $("#hAmmo"), res: $("#hRes"), reload: $("#hReload"), slots: $("#hSlots"),
    bag: $("#hBag"), val: $("#hVal"), cans: $("#hCans"), nades: $("#hNades"),
    obj: $("#hObj"), bossBar: $("#bossBar"), bossName: $("#bossName"), bossFill: $("#bossFill"),
    mini: $("#mini"), arrows: $("#arrows"), search: $("#searchRing"), ext: $("#extBar"), extFill: $("#extFill"), extTxt: $("#extTxt"),
    banner: $("#banner"), toast: $("#toast"), feed: $("#lootFeed"), vig: $("#hurtVig"), cursor: $("#cursor"), curRing: $("#curRing"),
  };
  const mctx = E.mini.getContext("2d");
  let boss = null, bigMap = false, miniT = 0, toastT = 0, bannerT = 0, W0 = null;
  const arrowEls = [];
  function arrowEl(i) {
    if (!arrowEls[i]) { const d = document.createElement("div"); d.className = "arrow"; d.innerHTML = "<i></i><span></span>"; E.arrows.appendChild(d); arrowEls[i] = d; }
    return arrowEls[i];
  }

  function start(S, W) {
    W0 = W; boss = null; bigMap = false;
    E.mini.classList.remove("big");
    E.bossBar.hidden = true;
    E.feed.innerHTML = "";
    txt(E.dog, S.p.def.name);
    E.arBox.hidden = S.p.maxArmor <= 0;
    E.slots.innerHTML = S.p.weapons.map((w, i) => `<span data-i="${i}">${i + 1}</span>`).join("");
    for (const a of arrowEls) a.hidden = true;
  }
  function banner(t, sub = "") {
    E.banner.innerHTML = `<b></b><small></small>`;
    E.banner.firstChild.textContent = t; E.banner.lastChild.textContent = sub;
    E.banner.classList.remove("show"); void E.banner.offsetWidth; E.banner.classList.add("show");
    clearTimeout(bannerT); bannerT = setTimeout(() => E.banner.classList.remove("show"), 2600);
  }
  function toast(msg) {
    E.toast.textContent = msg; E.toast.classList.add("show");
    clearTimeout(toastT); toastT = setTimeout(() => E.toast.classList.remove("show"), 2200);
  }
  function hurt(ang, dmg) {
    E.vig.style.setProperty("--a", ang + "rad");
    E.vig.classList.remove("on"); void E.vig.offsetWidth; E.vig.classList.add("on");
  }
  function lootFeed(it) {
    const d = document.createElement("div");
    d.className = "feed t" + it.tier;
    d.innerHTML = `<i style="background:${TIERS[it.tier].css}"></i><b></b><span></span>`;
    d.querySelector("b").textContent = it.name;
    d.querySelector("span").textContent = "¥" + Math.round(it.value * lootK());
    E.feed.prepend(d);
    while (E.feed.children.length > 4) E.feed.lastChild.remove();
    setTimeout(() => d.classList.add("out"), 2600);
    setTimeout(() => d.remove(), 3200);
  }
  function setBoss(e) { boss = e; E.bossBar.hidden = !e; if (e) txt(E.bossName, e.bdef.name); }
  function toggleMap() { bigMap = !bigMap; E.mini.classList.toggle("big", bigMap); }
  E.mini.addEventListener("click", toggleMap);

  function project(x, z, y, camera) {
    v3.set(x, y, z).project(camera);
    return [(v3.x * 0.5 + 0.5) * innerWidth, (-v3.y * 0.5 + 0.5) * innerHeight];
  }

  function update(S, W, camera) {
    const p = S.p, w = p.weapons[p.cur];
    // 状态条
    wid(E.hp, p.hp / p.maxHp);
    txt(E.hpT, `${Math.ceil(p.hp)} / ${p.maxHp}`);
    E.hp.parentNode.classList.toggle("low", p.hp / p.maxHp < 0.3);
    if (p.maxArmor > 0) wid(E.ar, p.armor / p.maxArmor);
    wid(E.st, p.stamina / 100);
    txt(E.gun, w.def.name);
    txt(E.ammo, w.reload > 0 ? "换弹" : String(w.mag));
    txt(E.res, w.ammo === Infinity ? "/ ∞" : `/ ${w.ammo}`);
    E.ammo.classList.toggle("empty", w.mag === 0);
    wid(E.reload, w.reload > 0 ? 1 - w.reload / (w.reloadMax || 1) : 0);
    [...E.slots.children].forEach((s, i) => s.classList.toggle("on", i === p.cur));
    txt(E.bag, `${p.bag.length}/${p.bagMax}`);
    txt(E.val, "¥" + Math.round(p.bag.reduce((s, id) => s + ITEMS[id].value, 0) * S.diff.loot));
    txt(E.cans, "×" + p.cans);
    txt(E.nades, "×" + p.nades);
    txt(E.obj, S.ended ? "" : S.bossKilled ? "Boss 已击败 · 前往任意撤离点 ⬆" : `击败${S.boss.bdef.name}，或随时前往撤离点带走战利品`);
    if (boss) wid(E.bossFill, boss.hp / boss.maxHp);
    // 撤离进度
    if (S.ext.i >= 0 && !S.ended) {
      E.ext.hidden = false;
      wid(E.extFill, S.ext.t / S.extNeed);
      txt(E.extTxt, `撤离中 ${Math.max(0, S.extNeed - S.ext.t).toFixed(1)} 秒`);
    } else E.ext.hidden = true;
    // 搜箱进度圈
    if (S.search) {
      const [sx, sy] = project(S.search.x, S.search.z, 1.3, camera);
      E.search.hidden = false;
      E.search.style.transform = `translate(${sx}px, ${sy}px) translate(-50%, -50%)`;
      E.search.style.setProperty("--p", (S.search.prog * 100).toFixed(0) + "%");
    } else E.search.hidden = true;
    // 屏幕边缘方向指示：撤离点（绿）、Boss（红）
    const marks = W.extracts.map((e) => ({ x: e.x, z: e.z, cls: "ext", label: "撤离" }));
    if (!S.bossKilled && S.boss && !S.boss.dead) marks.push({ x: S.boss.x, z: S.boss.z, cls: "boss", label: "Boss" });
    const m = 34;
    marks.forEach((k, i) => {
      const el = arrowEl(i);
      const d = Math.hypot(k.x - p.x, k.z - p.z);
      const [sx, sy] = project(k.x, k.z, 0, camera);
      const on = sx > m && sx < innerWidth - m && sy > m + 40 && sy < innerHeight - m;
      if (on || S.ended) { el.hidden = true; return; }
      const cx = innerWidth / 2, cy = innerHeight / 2, dx = sx - cx, dy = sy - cy;
      const s = Math.min((cx - m) / Math.abs(dx || 1e-6), (cy - m - 30) / Math.abs(dy || 1e-6));
      el.hidden = false;
      el.className = "arrow " + k.cls;
      el.style.transform = `translate(${cx + dx * s}px, ${cy + dy * s}px) translate(-50%, -50%)`;
      el.firstChild.style.transform = `rotate(${Math.atan2(dy, dx)}rad)`;
      txt(el.lastChild, `${k.label} ${Math.round(d)}m`);
    });
    for (let i = marks.length; i < arrowEls.length; i++) arrowEls[i].hidden = true;
    // 准星
    const kb = input.mode === "kb";
    E.cursor.hidden = !kb || p.dead;
    if (kb) {
      E.cursor.style.transform = `translate(${input.mouse.x}px, ${input.mouse.y}px)`;
      E.curRing.style.setProperty("--p", w.reload > 0 ? ((1 - w.reload / (w.reloadMax || 1)) * 100).toFixed(0) + "%" : "100%");
      E.cursor.classList.toggle("reloading", w.reload > 0);
    }
    // 小地图（约 15 帧每秒）
    miniT -= 1;
    if (miniT <= 0) { miniT = 4; drawMini(S, W); }
  }
  function drawMini(S, W) {
    const c = E.mini, dpr = Math.min(2, devicePixelRatio || 1);
    let size;
    if (bigMap) { size = Math.round(Math.min(innerWidth, innerHeight) * 0.8); c.style.width = c.style.height = size + "px"; }
    else { c.style.width = c.style.height = ""; size = c.clientWidth || 140; }
    const px = Math.round(size * dpr);
    if (c.width !== px) c.width = c.height = px;
    const g = mctx, N = W.N, p = S.p;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, px, px);
    g.imageSmoothingEnabled = false;
    // 小地图以玩家为中心显示 60 米范围；大地图显示全图
    const view = bigMap ? N : 60;
    const k = px / view;
    const ox = bigMap ? 0 : p.x + W.H - view / 2, oz = bigMap ? 0 : p.z + W.H - view / 2;
    g.save();
    g.beginPath(); g.roundRect ? g.roundRect(0, 0, px, px, 12 * dpr) : g.rect(0, 0, px, px); g.clip();
    g.fillStyle = "rgba(10,14,22,.55)"; g.fillRect(0, 0, px, px);
    g.globalAlpha = 0.92;
    g.drawImage(W.mapCanvas, -ox * k, -oz * k, N * k, N * k);
    g.globalAlpha = 1;
    const P = (x, z) => [(x + W.H - ox) * k, (z + W.H - oz) * k];
    // 箱子
    for (const cr of S.crates) if (!cr.opened) { const [x, y] = P(cr.x, cr.z); g.fillStyle = cr.kind === "rare" ? "#c07bff" : cr.kind === "supply" ? "#6be07a" : "#e8c48a"; g.fillRect(x - 2 * dpr, y - 2 * dpr, 4 * dpr, 4 * dpr); }
    // 撤离点
    for (const e of W.extracts) { const [x, y] = P(e.x, e.z); g.fillStyle = "#5cff9a"; g.beginPath(); g.arc(x, y, Math.max(4 * dpr, 2.8 * k), 0, 6.3); g.fill(); g.strokeStyle = "#0b3"; g.lineWidth = dpr; g.stroke(); }
    // 敌人：附近 22 米内才显示（雷达）
    for (const e of S.enemies) {
      if (e.dead) continue;
      if (!e.boss && Math.hypot(e.x - p.x, e.z - p.z) > 22) continue;
      const [x, y] = P(e.x, e.z);
      g.fillStyle = e.boss ? "#ff3b4a" : e.elite ? "#ffc23d" : "#ff7a6a";
      g.beginPath(); g.arc(x, y, (e.boss ? 4.5 : 2.2) * dpr, 0, 6.3); g.fill();
    }
    // 玩家
    const [x, y] = P(p.x, p.z);
    g.translate(x, y); g.rotate(-p.face + Math.PI);
    g.fillStyle = "#fff"; g.beginPath(); g.moveTo(0, -6 * dpr); g.lineTo(4.5 * dpr, 5 * dpr); g.lineTo(0, 2.5 * dpr); g.lineTo(-4.5 * dpr, 5 * dpr); g.closePath(); g.fill();
    g.restore();
  }
  return { start, banner, toast, hurt, lootFeed, boss: setBoss, toggleMap, update, get bigMap() { return bigMap; } };
}
