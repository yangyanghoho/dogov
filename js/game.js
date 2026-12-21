// 游戏逻辑：玩家、敌人 AI、Boss 技能、子弹、战利品、搜箱、撤离
import * as THREE from "three";
import { WEAPONS, ENEMIES, BOSSES, ITEMS, TIER_WEIGHTS, DOGS, TIERS, levelById } from "./data.js";
import { buildWorld, FREE, SOLID, PIT } from "./world.js";
import { makeDog, animDog, makeEnemy, animEnemy, flash, mat, G } from "./models.js";
import { input, poll, consume } from "./input.js";
import * as Audio from "./audio.js";

const TAU = Math.PI * 2;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const angDiff = (a, b) => { let d = (b - a) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; };
const rand = (a, b) => a + Math.random() * (b - a);
const BODY_COL = {
  squirrel: 0xa8622c, pigeon: 0x8f96a8, raccoon: 0x8d929c, hedgehog: 0x6b4a33, cat: 0xf0a04b, gopher: 0xb88a5a, vulture: 0x5a3e2b,
  armadillo: 0x9da2ad, crab: 0xe0523a, seagull: 0xf4f6fa, otter: 0x7b5235, puffer: 0xf5d04a, drone: 0x3a3f4f, crow: 0x24222d,
  mduck: 0xffd23a, balloon: 0xff4d6d, gosling: 0xffe26a, goose: 0xffffff, catboss: 0xf28c28, octopus: 0xd9485f, mechduck: 0xffd23a,
};

export function createGame({ scene, camera, fx, hud, sun, set }) {
  let W = null, S = null, onEnd = null;
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.7), hitP = new THREE.Vector3();
  const camT = new THREE.Vector3();
  let shake = 0, timeScale = 1;
  let flowQ = null;

  /* ============ 网格工具 ============ */
  function collide(o, r, pitBlocks) {
    const N = W.N, H = W.H, g = W.grid;
    let hit = false;
    for (let it = 0; it < 2; it++) {
      const i0 = Math.floor(o.x - r + H), i1 = Math.floor(o.x + r + H), j0 = Math.floor(o.z - r + H), j1 = Math.floor(o.z + r + H);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const v = i < 0 || j < 0 || i >= N || j >= N ? SOLID : g[j * N + i];
        if (v === FREE || (v === PIT && !pitBlocks)) continue;
        const x0 = i - H, z0 = j - H;
        const px = clamp(o.x, x0, x0 + 1), pz = clamp(o.z, z0, z0 + 1);
        const dx = o.x - px, dz = o.z - pz, d2 = dx * dx + dz * dz;
        if (d2 >= r * r) continue;
        hit = true;
        if (d2 > 1e-8) { const d = Math.sqrt(d2), k = (r - d) / d; o.x += dx * k; o.z += dz * k; }
        else {
          const l = o.x - x0, rr = x0 + 1 - o.x, t = o.z - z0, b = z0 + 1 - o.z, m = Math.min(l, rr, t, b);
          if (m === l) o.x = x0 - r; else if (m === rr) o.x = x0 + 1 + r; else if (m === t) o.z = z0 - r; else o.z = z0 + 1 + r;
        }
      }
    }
    return hit;
  }
  function moveBody(o, vx, vz, dt, r, mode) {
    // mode：walk 挡坑；swim 不挡坑；fly 只挡地图边界
    const dist = Math.max(Math.abs(vx), Math.abs(vz)) * dt;
    const n = Math.max(1, Math.ceil(dist / 0.3));
    let hit = false;
    for (let s = 0; s < n; s++) {
      o.x += (vx * dt) / n; o.z += (vz * dt) / n;
      if (mode === "fly") { const L = W.H - 2; o.x = clamp(o.x, -L, L); o.z = clamp(o.z, -L, L); }
      else if (collide(o, r, mode === "walk")) hit = true;
    }
    return hit;
  }
  function los(x0, z0, x1, z1) {
    const dx = x1 - x0, dz = z1 - z0, n = Math.ceil(Math.hypot(dx, dz) / 0.45);
    for (let i = 1; i < n; i++) if (W.at(x0 + (dx * i) / n, z0 + (dz * i) / n) === SOLID) return false;
    return true;
  }
  function rayLen(x, z, a, max) {
    const sx = Math.sin(a), sz = Math.cos(a);
    for (let d = 0.6; d < max; d += 0.4) if (W.at(x + sx * d, z + sz * d) === SOLID) return d;
    return max;
  }
  function freeNear(x, z, r, fly) {
    for (let t = 0; t < 30; t++) {
      const a = Math.random() * TAU, d = Math.random() * r;
      const px = Math.floor(x + Math.cos(a) * d) + 0.5, pz = Math.floor(z + Math.sin(a) * d) + 0.5;
      if (fly ? W.at(px, pz) !== SOLID : W.reachable(px, pz) && W.at(px, pz) === FREE) return { x: px, z: pz };
    }
    return null;
  }
  // 寻路：从玩家所在格做 BFS，敌人沿距离递减的方向走
  function updateFlow(dt) {
    S.flowT -= dt;
    const N = W.N, c = W.ci(S.p.z) * N + W.ci(S.p.x);
    if (S.flowT > 0 || c === S.flowCell) return;
    S.flowCell = c; S.flowT = 0.3;
    const f = S.flow, g = W.grid;
    f.fill(65535);
    if (c < 0 || c >= N * N) return;
    let h = 0, t = 0;
    f[c] = 0; flowQ[t++] = c;
    while (h < t) {
      const k = flowQ[h++], i = k % N, j = (k / N) | 0, d = f[k] + 1;
      if (i > 0 && g[k - 1] === FREE && f[k - 1] > d) { f[k - 1] = d; flowQ[t++] = k - 1; }
      if (i < N - 1 && g[k + 1] === FREE && f[k + 1] > d) { f[k + 1] = d; flowQ[t++] = k + 1; }
      if (j > 0 && g[k - N] === FREE && f[k - N] > d) { f[k - N] = d; flowQ[t++] = k - N; }
      if (j < N - 1 && g[k + N] === FREE && f[k + N] > d) { f[k + N] = d; flowQ[t++] = k + N; }
    }
  }
  const tmpDir = { x: 0, z: 0 };
  function steer(e) {
    const p = S.p;
    let dx = p.x - e.x, dz = p.z - e.z;
    if (!e.fly && !e.los) {
      const N = W.N, i = W.ci(e.x), j = W.ci(e.z), f = S.flow, g = W.grid;
      const here = W.inB(i, j) ? f[j * N + i] : 65535;
      if (here !== 65535) {
        let best = here, bi = i, bj = j;
        for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
          if (!di && !dj) continue;
          const ni = i + di, nj = j + dj;
          if (!W.inB(ni, nj)) continue;
          if (di && dj && (g[j * N + ni] !== FREE || g[nj * N + i] !== FREE)) continue;
          const v = f[nj * N + ni];
          if (v < best) { best = v; bi = ni; bj = nj; }
        }
        dx = W.cx(bi) - e.x; dz = W.cx(bj) - e.z;
      } else { dx = e.seenX - e.x; dz = e.seenZ - e.z; }
    }
    const l = Math.hypot(dx, dz) || 1;
    tmpDir.x = dx / l; tmpDir.z = dz / l;
    return tmpDir;
  }

  /* ============ 开局 ============ */
  function start(o) {
    stop();
    onEnd = o.end;
    const level = levelById(o.levelId), diff = o.diff, upg = o.upg || {};
    W = buildWorld(level, { seed: o.seed ?? (Math.random() * 1e9) | 0, shadows: o.shadows });
    scene.add(W.group);
    flowQ = new Int32Array(W.N * W.N);
    const dog = DOGS[o.dogId] || DOGS.shiba;
    const ids = [...new Set(o.loadout.filter((id) => WEAPONS[id]))];
    if (!ids.length) ids.push("pistol");
    const p = {
      x: W.spawn.x, z: W.spawn.z, vx: 0, vz: 0, r: dog.radius || 0.42, face: Math.PI, def: dog, id: o.dogId,
      maxHp: dog.hp + (upg.hp || 0) * 15, maxArmor: (upg.armor || 0) * 20,
      spd: 6.2 * dog.speed, stamina: 100, staminaT: 0, rollT: 0, rollCd: 0, rollDx: 0, rollDz: 1, rollMax: 0.32,
      biteCd: 0, biteT: 0, healCd: 0, hurtT: 0, inv: 0, calm: 0,
      dmgK: (1 + (upg.dmg || 0) * 0.08) * (dog.dmg || 1), reloadK: dog.reloadK || 1, healK: dog.heal || 1, pickR: dog.pickup || 1.25, rollCdMax: dog.roll || 0.85,
      weapons: ids.map((id) => ({ id, def: WEAPONS[id], mag: WEAPONS[id].mag, ammo: WEAPONS[id].ammo, cd: 0, reload: 0 })),
      cur: 0, nades: 2 + (upg.nade || 0), cans: 2 + (upg.meds || 0), bag: [], bagMax: 8 + (upg.bag || 0) * 2, pouch: upg.pouch || 0,
      recoil: 0, dead: false, aimX: 0, aimZ: 0,
    };
    p.hp = p.maxHp; p.armor = p.maxArmor;
    p.aimX = p.x; p.aimZ = p.z - 3;
    p.model = makeDog(dog); p.model.userData.setGun(p.weapons[0].id); p.model.position.set(p.x, 0, p.z);
    scene.add(p.model);
    S = {
      level, diff, p, t: 0, enemies: [], pb: [], eb: [], nades: [], hazards: [], waves: [], lasers: [], loot: [], crates: [],
      kills: 0, bossKilled: false, boss: null, ext: { i: -1, t: 0 }, extNeed: diff.id === "easy" ? 3 : 4.5,
      flow: new Uint16Array(W.N * W.N), flowCell: -1, flowT: 0, reinfT: 95 / diff.aggro, reinfN: 0,
      ended: false, endT: 0, success: false, search: null, hint: {},
    };
    for (const c of W.crates) makeCrate(c);
    // 营地里的敌人：越远越多、越容易出精英
    for (const c of W.camps) {
      const n = Math.max(1, Math.round((2 + c.tier * 0.8 + Math.random() * 1.4) * diff.count));
      for (let i = 0; i < n; i++) {
        const type = pickType(), def = ENEMIES[type], pos = freeNear(c.x, c.z, 4, def.fly);
        if (pos) spawnEnemy(type, pos.x, pos.z, { elite: c.tier >= 2 && i === 0 && Math.random() < 0.55, tier: c.tier });
      }
    }
    // Boss 和护卫
    spawnBoss();
    for (let i = 0; i < Math.round(3 * diff.count); i++) { const type = pickType(), pos = freeNear(W.boss.x, W.boss.z, 9, ENEMIES[type].fly); if (pos) spawnEnemy(type, pos.x, pos.z, { tier: 3 }); }
    camT.set(p.x, 0, p.z);
    updateCamera(1, true);
    timeScale = 1; shake = 0;
    hud.start(S, W);
    hud.banner(level.name, `${level.tag} · ${diff.name}`);
    Audio.music(level.music);
  }
  function stop() {
    if (!S) return;
    for (const e of S.enemies) scene.remove(e.model);
    for (const l of S.loot) scene.remove(l.mesh);
    for (const c of S.crates) scene.remove(c.g);
    for (const n of S.nades) scene.remove(n.mesh);
    for (const l of S.lasers) scene.remove(l.g);
    scene.remove(S.p.model);
    W.dispose();
    fx.clear();
    S = null; W = null;
  }

  function pickType() {
    const list = Object.entries(S.level.enemies), tot = list.reduce((s, [, w]) => s + w, 0);
    let r = Math.random() * tot;
    for (const [k, w] of list) { r -= w; if (r <= 0) return k; }
    return list[0][0];
  }
  const ringGeo = new THREE.RingGeometry(0.75, 0.95, 24);
  function spawnEnemy(type, x, z, { elite = false, alert = 0, tier = 0, minion = false } = {}) {
    const def = ENEMIES[type], sc = elite ? 1.3 : 1;
    const m = makeEnemy(def.model, sc);
    m.position.set(x, 0, z);
    if (elite) { const ring = new THREE.Mesh(ringGeo, mat(0xffc23d, { basic: true })); ring.rotation.x = -Math.PI / 2; ring.position.y = 0.05; ring.scale.setScalar(def.r * 1.6); m.add(ring); }
    scene.add(m);
    const hp = def.hp * S.diff.hp * (elite ? 2.2 : 1);
    const e = {
      type, def, x, z, vx: 0, vz: 0, r: def.r * sc, hp, maxHp: hp, model: m, face: Math.random() * TAU,
      homeX: x, homeZ: z, wx: x, wz: z, wT: Math.random() * 3, alert, atkCd: 1 + Math.random(), wind: 0, windMax: 1, atk: "",
      dash: 0, ddx: 0, ddz: 0, dashHit: false, fireCd: 1 + Math.random() * 1.5, burst: 0, burstT: 0, fuse: 0,
      elite, fly: !!def.fly, hitT: 0, ph: Math.random() * 10, losT: Math.random() * 0.2, los: false, seenX: x, seenZ: z,
      strafe: Math.random() < 0.5 ? 1 : -1, strafeT: 1, dmgK: elite ? 1.3 : 1, tier: Math.min(3, tier + (elite ? 1 : 0)), minion, sleep: false,
    };
    if (alert) { e.seenX = S.p.x; e.seenZ = S.p.z; }
    S.enemies.push(e);
    return e;
  }
  function spawnBoss() {
    const bd = BOSSES[S.level.boss];
    const m = makeEnemy(bd.model, 1);
    m.position.set(W.boss.x, 0, W.boss.z);
    scene.add(m);
    const hp = bd.hp * S.diff.hp;
    const e = {
      boss: true, bdef: bd, def: { name: bd.name, dmg: bd.dmg, spd: bd.spd, r: bd.r, model: bd.model }, type: bd.model,
      x: W.boss.x, z: W.boss.z, vx: 0, vz: 0, r: bd.r, hp, maxHp: hp, model: m, face: Math.PI,
      homeX: W.boss.x, homeZ: W.boss.z, engaged: false, phase: 1, moves: [...bd.moves], moveCd: 1.5, act: null, last: "",
      contactCd: 0, hitT: 0, ph: 0, fly: false, swim: !!bd.swim, wind: 0, windMax: 1, seenX: 0, seenZ: 0, los: true, alert: 0, tier: 3, dmgK: 1,
    };
    S.boss = e;
    S.enemies.push(e);
  }

  /* ============ 箱子和战利品 ============ */
  function makeCrate(c) {
    const g = new THREE.Group(); g.position.set(c.x, 0, c.z);
    const C = { box: [0xc8955a, 0xa8763f], supply: [0x4f8a4a, 0x3d6e3a], rare: [0x6b3fa0, 0xffc23d] }[c.kind];
    const body = new THREE.Mesh(G.box, mat(C[0])); body.scale.set(0.9, 0.6, 0.72); body.position.y = 0.3; body.castShadow = true; g.add(body);
    const lid = new THREE.Group(); lid.position.set(0, 0.6, -0.36); g.add(lid);
    const lm = new THREE.Mesh(G.box, mat(C[1])); lm.scale.set(0.96, 0.12, 0.76); lm.position.set(0, 0.06, 0.36); lm.castShadow = true; lid.add(lm);
    if (c.kind === "supply") { const x1 = new THREE.Mesh(G.box, mat(0xffffff)); x1.scale.set(0.4, 0.02, 0.12); x1.position.set(0, 0.13, 0.36); lid.add(x1); const x2 = x1.clone(); x2.scale.set(0.12, 0.02, 0.4); lid.add(x2); }
    if (c.kind === "rare") { const b = new THREE.Mesh(G.cyl, mat(0xc07bff, { basic: true, transparent: true, opacity: 0.25, depthWrite: false })); b.scale.set(0.9, 5, 0.9); b.position.y = 2.5; g.add(b); c.beam = b; }
    scene.add(g);
    Object.assign(c, { g, lid, prog: 0, opened: false, time: c.kind === "rare" ? 2.2 : 1.1 });
    S.crates.push(c);
  }
  function rollItem(tier) {
    const w = TIER_WEIGHTS[clamp(tier, 0, 3)], tot = w.reduce((a, b) => a + b, 0);
    let r = Math.random() * tot, t = 0;
    for (; t < 4; t++) { r -= w[t]; if (r <= 0) break; }
    const pool = Object.entries(ITEMS).filter(([, d]) => d.tier === t && !d.boss && (!d.lv || d.lv.includes(S.level.id)));
    return (pool.length ? pool[Math.floor(Math.random() * pool.length)][0] : "bone");
  }
  const lootGeo = { item0: G.box, item1: G.box, item2: G.sph, item3: G.cone4, item4: G.cone4 };
  function dropLoot(kind, x, z, id) {
    const g = new THREE.Group();
    if (kind === "item") {
      const tier = ITEMS[id].tier, col = TIERS[tier].color;
      const m = new THREE.Mesh(lootGeo["item" + tier], mat(col, tier >= 3 ? { emissive: col, emissiveIntensity: 0.35 } : undefined));
      m.scale.setScalar(tier >= 3 ? 0.5 : 0.38); m.castShadow = true; g.add(m); g.userData.spin = m;
      if (tier >= 2) { const b = new THREE.Mesh(G.cyl, mat(col, { basic: true, transparent: true, opacity: 0.22, depthWrite: false })); b.scale.set(0.35, 3, 0.35); b.position.y = 1.5; g.add(b); }
      const ring = new THREE.Mesh(ringGeo, mat(col, { basic: true, transparent: true, opacity: 0.7 })); ring.rotation.x = -Math.PI / 2; ring.position.y = -0.48; ring.scale.setScalar(0.55); g.add(ring);
    } else if (kind === "ammo") {
      const m = new THREE.Mesh(G.box, mat(0x6b7a3a)); m.scale.set(0.5, 0.3, 0.34); m.castShadow = true; g.add(m);
      const s = new THREE.Mesh(G.box, mat(0xffd23a)); s.scale.set(0.52, 0.08, 0.36); g.add(s); g.userData.spin = m;
    } else if (kind === "can") {
      const m = new THREE.Mesh(G.cyl, mat(0xd94b3d)); m.scale.set(0.34, 0.36, 0.34); m.castShadow = true; g.add(m);
      const s = new THREE.Mesh(G.cyl, mat(0xffffff)); s.scale.set(0.35, 0.12, 0.35); g.add(s); g.userData.spin = m;
    } else {
      const m = new THREE.Group();
      const a = new THREE.Mesh(G.box, mat(0xf2ede0)); a.scale.set(0.12, 0.12, 0.5); m.add(a);
      for (const [dx, dz] of [[0.07, 0.25], [-0.07, 0.25], [0.07, -0.25], [-0.07, -0.25]]) { const b = new THREE.Mesh(G.sph, mat(0xf2ede0)); b.scale.setScalar(0.16); b.position.set(dx, 0, dz); m.add(b); }
      const f = new THREE.Mesh(G.cyl, mat(0xff5a3a, { basic: true })); f.scale.set(0.04, 0.2, 0.04); f.position.y = 0.12; m.add(f);
      g.add(m); g.userData.spin = m;
    }
    const a = Math.random() * TAU, d = rand(0.7, 1.5);
    let tx = x + Math.cos(a) * d, tz = z + Math.sin(a) * d;
    if (W.at(tx, tz) !== FREE) { tx = x; tz = z; }
    if (W.at(tx, tz) !== FREE) { const q = freeNear(x, z, 2.5, false); if (q) { tx = q.x; tz = q.z; } }
    g.position.set(x, 0.5, z);
    scene.add(g);
    S.loot.push({ kind, id, x0: x, z0: z, x: tx, z: tz, t: 0, mesh: g, noPick: 0.4, ph: Math.random() * 6 });
  }
  function openCrate(c) {
    c.opened = true;
    Audio.play("crate");
    if (c.beam) { c.g.remove(c.beam); c.beam = null; }
    const far = Math.hypot(c.x - W.spawn.x, c.z - W.spawn.z) / (W.H * 2.2);
    const tier = Math.min(3, Math.floor(far * 4));
    if (c.kind === "box") {
      const n = Math.random() < 0.45 ? 2 : 1;
      for (let i = 0; i < n; i++) dropLoot("item", c.x, c.z, rollItem(tier));
      if (Math.random() < 0.4) dropLoot("ammo", c.x, c.z);
    } else if (c.kind === "supply") {
      dropLoot("ammo", c.x, c.z);
      dropLoot(Math.random() < 0.55 ? "can" : "nade", c.x, c.z);
      if (Math.random() < 0.5) dropLoot("item", c.x, c.z, rollItem(tier));
    } else {
      const n = 2 + (Math.random() < 0.5 ? 1 : 0);
      for (let i = 0; i < n; i++) dropLoot("item", c.x, c.z, rollItem(Math.min(3, tier + 1)));
      dropLoot(Math.random() < 0.5 ? "can" : "ammo", c.x, c.z);
    }
    fx.burst(c.x, 0.7, c.z, c.kind === "rare" ? 0xffc23d : 0xf2d2a8, 12, 3, 0.12, 0.6);
  }
  const bagValue = () => S.p.bag.reduce((s, id) => s + ITEMS[id].value, 0);
  function pickLoot(l) {
    const p = S.p;
    if (l.kind === "item") {
      const it = ITEMS[l.id];
      if (p.bag.length >= p.bagMax) {
        // 背包满：新东西更值钱就换掉最便宜的
        let mi = 0;
        p.bag.forEach((id, i) => { if (ITEMS[id].value < ITEMS[p.bag[mi]].value) mi = i; });
        if (ITEMS[p.bag[mi]].value >= it.value) {
          if (!l.warned) { hud.toast(`背包满了（${p.bagMax} 格），${it.name} 没有更值钱`); l.warned = true; }
          l.noPick = 2.5;
          return false;
        }
        const out = p.bag.splice(mi, 1)[0];
        hud.toast(`背包满了：丢下 ${ITEMS[out].name}，换成 ${it.name}`);
        dropLoot("item", p.x, p.z, out);
        S.loot[S.loot.length - 1].noPick = 3;
      }
      p.bag.push(l.id);
      Audio.play(it.tier >= 3 ? "rare" : "pickup");
      fx.text(p.x, 1.8, p.z, `+${it.name} ¥${Math.round(it.value * S.diff.loot)}`, "loot t" + it.tier);
      hud.lootFeed(it);
      return true;
    }
    if (l.kind === "ammo") {
      const w = p.weapons.find((x) => x.ammo !== Infinity && x.ammo < x.def.ammo) || null;
      if (!w) { if (!l.warned) { hud.toast(p.weapons.every((x) => x.ammo === Infinity) ? "豆豆手枪子弹无限，用不上弹药" : "弹药满了"); l.warned = true; } l.noPick = 2; return false; }
      const add = Math.ceil(w.def.ammo * 0.4);
      w.ammo = Math.min(w.def.ammo, w.ammo + add);
      Audio.play("ammo");
      fx.text(p.x, 1.8, p.z, `${w.def.name} 弹药 +${add}`, "info");
      return true;
    }
    if (l.kind === "can") {
      if (p.cans >= 5) { l.noPick = 2; return false; }
      p.cans++; Audio.play("pickup"); fx.text(p.x, 1.8, p.z, "+肉罐头", "info"); return true;
    }
    if (p.nades >= 5) { l.noPick = 2; return false; }
    p.nades++; Audio.play("pickup"); fx.text(p.x, 1.8, p.z, "+骨头炸弹", "info"); return true;
  }

  /* ============ 伤害 ============ */
  function hurtPlayer(dmg, sx, sz) {
    const p = S.p;
    if (p.dead || S.ended || p.inv > 0 || p.rollT > 0) return false;
    dmg *= S.diff.dmg;
    if (p.armor > 0) { const a = Math.min(p.armor, dmg * 0.6); p.armor -= a; dmg -= a; Audio.play("armor"); }
    p.hp -= dmg; p.inv = 0.15; p.hurtT = 0.25; p.calm = 0;
    shake = Math.max(shake, 0.35 * (set.shake ? 1 : 0));
    Audio.play("hurt");
    hud.hurt(Math.atan2(sx - p.x, sz - p.z), dmg);
    flash(p.model, true, true);
    if (navigator.vibrate && set.shake) try { navigator.vibrate(25); } catch {}
    if (p.hp <= 0) die();
    return true;
  }
  function hurtEnemy(e, dmg, kx = 0, kz = 0) {
    if (e.dead || S.ended) return;
    const crit = Math.random() < 0.08;
    if (crit) dmg *= 1.8;
    dmg *= 1 - (e.def.armor || 0);
    e.hp -= dmg; e.hitT = 0.07;
    flash(e.model, true);
    if (!e.boss) { e.vx += kx; e.vz += kz; }
    if (set.dmgNum) fx.text(e.x, e.boss ? 3 : 1.6, e.z, Math.round(dmg), crit ? "crit" : "");
    Audio.play("hit");
    if (e.boss) { if (!e.engaged) engage(e); }
    else {
      if (e.alert <= 0) alertMark(e);
      e.alert = Math.max(e.alert, 8); e.seenX = S.p.x; e.seenZ = S.p.z;
      for (const o of S.enemies) if (!o.boss && o !== e && o.alert <= 0 && Math.abs(o.x - e.x) < 9 && Math.abs(o.z - e.z) < 9) { o.alert = 6; o.seenX = S.p.x; o.seenZ = S.p.z; alertMark(o); }
    }
    if (e.hp <= 0) killEnemy(e);
  }
  function alertMark(e) { fx.text(e.x, (e.fly ? 2.6 : 1.9) * (e.elite ? 1.2 : 1), e.z, "!", "alert"); }
  function killEnemy(e) {
    e.dead = true;
    scene.remove(e.model);
    const col = BODY_COL[e.def.model] || 0xffffff;
    fx.burst(e.x, e.fly ? 1.4 : 0.6, e.z, col, e.boss ? 60 : 14, e.boss ? 8 : 4, e.boss ? 0.3 : 0.16, 0.8);
    fx.burst(e.x, 0.6, e.z, 0xffffff, 6, 3, 0.1, 0.4);
    Audio.play("kill");
    S.kills++;
    if (e.boss) return bossDown(e);
    if (e.type === "puffer" || e.type === "balloon") fx.wave(e.x, e.z, 0.5, 2, 0.3, 0xffd23a);
    const drop = e.elite ? 1 : e.minion ? 0.08 : 0.24;
    if (Math.random() < drop) dropLoot("item", e.x, e.z, rollItem(e.tier));
    if (Math.random() < (e.minion ? 0.1 : 0.26)) dropLoot("ammo", e.x, e.z);
    if (Math.random() < 0.06) dropLoot("can", e.x, e.z);
    if (Math.random() < 0.04) dropLoot("nade", e.x, e.z);
  }
  function explode(x, z, r, dmg, byPlayer, color = 0xff9a3a) {
    fx.burst(x, 0.5, z, color, 26, 7, 0.22, 0.7, 6);
    fx.burst(x, 0.5, z, 0x555555, 10, 3, 0.3, 0.9, 2);
    fx.wave(x, z, 0.3, r, 0.28, color, 1);
    Audio.play("boom");
    shake = Math.max(shake, set.shake ? 0.5 : 0);
    if (byPlayer) {
      for (const e of S.enemies) {
        if (e.dead) continue;
        const d = Math.hypot(e.x - x, e.z - z);
        if (d < r + e.r) { const k = 1 - 0.45 * clamp(d / r, 0, 1); hurtEnemy(e, dmg * k, ((e.x - x) / (d || 1)) * 8, ((e.z - z) / (d || 1)) * 8); }
      }
    } else if (Math.hypot(S.p.x - x, S.p.z - z) < r + S.p.r) hurtPlayer(dmg, x, z);
  }

  /* ============ 子弹 ============ */
  function eb(x, z, a, speed, r, color, dmg, life = 4) {
    S.eb.push({ x, y: 0.8, z, vx: Math.sin(a) * speed, vz: Math.cos(a) * speed, r, color, dmg, life });
  }
  function firePlayer(w) {
    const p = S.p, d = w.def;
    const sx = Math.sin(p.face), sz = Math.cos(p.face);
    const mx = p.x + sx * 0.8 + sz * 0.18, mz = p.z + sz * 0.8 - sx * 0.18;
    const moving = Math.hypot(p.vx, p.vz) > 1;
    for (let i = 0; i < d.pellets; i++) {
      const a = p.face + (Math.random() - 0.5) * 2 * d.spread * (moving ? 1.25 : 1);
      S.pb.push({ x: mx, y: 0.7, z: mz, vx: Math.sin(a) * d.speed * rand(0.92, 1.05), vz: Math.cos(a) * d.speed * rand(0.92, 1.05), dmg: d.dmg * p.dmgK, life: (d.range / d.speed) * rand(0.9, 1.05), pierce: d.pierce || 0, hits: d.pierce ? new Set() : null, explode: d.explode || 0, color: d.color, big: !!d.explode, knock: d.knock || 1.2 });
    }
    w.mag--; w.cd = 1 / d.rate;
    Audio.play(w.id);
    shake = Math.max(shake, d.kick * (set.shake ? 0.6 : 0));
    p.recoil = 1;
    fx.burst(mx, 0.75, mz, 0xfff2a0, 2, 2, 0.1, 0.12, 0);
    // 枪声会惊动附近的敌人
    for (const e of S.enemies) if (!e.boss && !e.dead && e.alert <= 0 && Math.abs(e.x - p.x) < 15 && Math.abs(e.z - p.z) < 15) { e.alert = 4; e.seenX = p.x; e.seenZ = p.z; alertMark(e); }
  }
  function fireEnemy(e, f) {
    const p = S.p;
    // 稍微预判玩家走位，难度越高越准
    const d = Math.hypot(p.x - e.x, p.z - e.z), lead = (d / (f.speed * S.diff.bullet)) * 0.5 * Math.min(1, S.diff.fire);
    const base = Math.atan2(p.x + p.vx * lead - e.x, p.z + p.vz * lead - e.z);
    for (let i = 0; i < f.n; i++) {
      const a = f.n > 1 ? base + (i / (f.n - 1) - 0.5) * f.spread * 2 : base + (Math.random() - 0.5) * 2 * f.spread;
      eb(e.x + Math.sin(a) * e.r, e.z + Math.cos(a) * e.r, a, f.speed * S.diff.bullet, f.size, f.color, e.def.dmg * e.dmgK);
    }
    Audio.play("eshot");
  }
  function updateBullets(dt) {
    const p = S.p;
    for (let i = S.pb.length - 1; i >= 0; i--) {
      const b = S.pb[i];
      let dead = false;
      const steps = Math.max(1, Math.ceil(Math.hypot(b.vx, b.vz) * dt / 0.45));
      for (let s = 0; s < steps && !dead; s++) {
        b.x += (b.vx * dt) / steps; b.z += (b.vz * dt) / steps;
        if (W.at(b.x, b.z) === SOLID) {
          dead = true;
          if (b.explode) explode(b.x - b.vx * 0.01, b.z - b.vz * 0.01, b.explode, b.dmg, true, 0xd7ff3a);
          else fx.spark(b.x, b.y, b.z, -b.vx / 40, -b.vz / 40, 0xffe9a0, 3);
          break;
        }
        for (const e of S.enemies) {
          if (e.dead) continue;
          const rr = e.r + (b.big ? 0.3 : 0.15);
          const dx = e.x - b.x, dz = e.z - b.z;
          if (dx * dx + dz * dz > rr * rr) continue;
          if (b.hits && b.hits.has(e)) continue;
          if (b.explode) { explode(b.x, b.z, b.explode, b.dmg, true, 0xd7ff3a); dead = true; break; }
          const sp = Math.hypot(b.vx, b.vz) || 1;
          hurtEnemy(e, b.dmg, (b.vx / sp) * b.knock, (b.vz / sp) * b.knock);
          fx.spark(b.x, b.y, b.z, -b.vx / sp, -b.vz / sp, 0xffffff, 3);
          if (b.hits) { b.hits.add(e); if (b.pierce-- <= 0) { dead = true; break; } }
          else { dead = true; break; }
        }
      }
      b.life -= dt;
      if (!dead && b.life <= 0) { dead = true; if (b.explode) explode(b.x, b.z, b.explode, b.dmg, true, 0xd7ff3a); }
      if (dead) S.pb.splice(i, 1);
    }
    for (let i = S.eb.length - 1; i >= 0; i--) {
      const b = S.eb[i];
      b.x += b.vx * dt; b.z += b.vz * dt; b.life -= dt;
      let dead = b.life <= 0 || W.at(b.x, b.z) === SOLID;
      if (!dead && !p.dead) {
        const dx = p.x - b.x, dz = p.z - b.z, rr = p.r + b.r * 0.8;
        if (dx * dx + dz * dz < rr * rr && hurtPlayer(b.dmg, b.x - b.vx, b.z - b.vz)) dead = true;
      }
      if (dead) { if (b.life > 0) fx.spark(b.x, b.y, b.z, -b.vx / 20, -b.vz / 20, b.color, 2); S.eb.splice(i, 1); }
    }
  }

  /* ============ 玩家 ============ */
  function aimPoint() {
    ndc.set((input.mouse.x / innerWidth) * 2 - 1, -(input.mouse.y / innerHeight) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    return ray.ray.intersectPlane(plane, hitP) ? hitP : null;
  }
  function assistTarget(dirA, maxAng, range) {
    const p = S.p;
    let best = null, bs = Infinity;
    for (const e of S.enemies) {
      if (e.dead || (e.boss && !e.engaged)) continue;
      const dx = e.x - p.x, dz = e.z - p.z, d = Math.hypot(dx, dz);
      if (d > range) continue;
      const da = dirA == null ? 0 : Math.abs(angDiff(dirA, Math.atan2(dx, dz)));
      if (da > maxAng) continue;
      const score = d + da * 12;
      if (score < bs && los(p.x, p.z, e.x, e.z)) { bs = score; best = e; }
    }
    return best;
  }
  function updatePlayer(dt) {
    const p = S.p;
    poll(set.autoFire);
    p.rollCd -= dt; p.biteCd -= dt; p.healCd -= dt; p.inv -= dt; p.hurtT -= dt; p.recoil = Math.max(0, p.recoil - dt * 8); p.calm += dt;
    if (p.hurtT <= 0 && p.hurtT > -dt * 2) flash(p.model, false);
    // 一次性动作
    if (consume("swap") && p.weapons.length > 1) switchTo(1 - p.cur);
    if (consume("slot1")) switchTo(0);
    if (consume("slot2") && p.weapons.length > 1) switchTo(1);
    const w = p.weapons[p.cur], dd = w.def;
    if (consume("reload")) startReload(w);
    if (consume("heal")) useCan();
    if (consume("nade")) throwNade();
    if (consume("bite")) bite();
    if (consume("roll")) roll();
    // 移动
    let mx = input.mx, mz = input.mz;
    const moving = Math.hypot(mx, mz) > 0.1;
    let sprint = input.sprint && moving && p.stamina > 0 && !input.fire;
    if (sprint) { p.stamina -= 28 * dt; p.staminaT = 0.8; if (p.stamina <= 0) { p.stamina = 0; } }
    else { p.staminaT -= dt; if (p.staminaT <= 0) p.stamina = Math.min(100, p.stamina + 22 * dt); }
    if (p.rollT > 0) {
      p.rollT -= dt;
      const sp = 5.6 / p.rollMax;
      p.vx = p.rollDx * sp; p.vz = p.rollDz * sp;
    } else if (p.biteT > 0) {
      p.biteT -= dt;
      p.vx = Math.sin(p.face) * 9; p.vz = Math.cos(p.face) * 9;
    } else {
      const sp = p.spd * (sprint ? 1.45 : 1) * (input.fire ? 0.82 : 1) * (w.reload > 0 ? 0.9 : 1);
      const k = Math.min(1, dt * 14);
      p.vx += (mx * sp - p.vx) * k; p.vz += (mz * sp - p.vz) * k;
    }
    moveBody(p, p.vx, p.vz, dt, p.r, "walk");
    // 瞄准
    let want = p.face, aiming = false;
    if (input.mode === "kb") {
      const a = aimPoint();
      if (a) { p.aimX = a.x; p.aimZ = a.z; want = Math.atan2(a.x - p.x, a.z - p.z); aiming = true; }
    } else if (input.aim.mag > 0.15) {
      want = Math.atan2(input.aim.x, input.aim.z); aiming = true;
      if (set.aimAssist) { const t = assistTarget(want, 0.45, dd.range); if (t) want = Math.atan2(t.x - p.x, t.z - p.z); }
      p.aimX = p.x + Math.sin(want) * 8; p.aimZ = p.z + Math.cos(want) * 8;
    } else if (moving) { want = Math.atan2(mx, mz); p.aimX = p.x + mx * 8; p.aimZ = p.z + mz * 8; }
    if (p.rollT <= 0) p.face += angDiff(p.face, want) * Math.min(1, dt * (aiming ? 30 : 12));
    // 射击 / 换弹
    w.cd -= dt;
    if (w.reload > 0) {
      w.reload -= dt;
      if (w.reload <= 0) {
        const need = dd.mag - w.mag, take = w.ammo === Infinity ? need : Math.min(need, w.ammo);
        w.mag += take; if (w.ammo !== Infinity) w.ammo -= take;
        Audio.play("reload");
      }
    } else if (input.fire && p.rollT <= 0 && p.biteT <= 0 && !p.dead) {
      if (w.mag > 0) { if (w.cd <= 0) firePlayer(w); }
      else if (w.ammo > 0) startReload(w);
      else if (w.cd <= 0) { Audio.play("empty"); w.cd = 0.3; if (!S.hint.noAmmo) { hud.toast("没子弹了！按 Q / 换枪 切到另一把"); S.hint.noAmmo = 1; } }
    }
    if (w.mag === 0 && w.reload <= 0 && w.ammo > 0 && !input.fire) startReload(w);
    // 轻松难度：一段时间没受伤会慢慢回血
    if (S.diff.regen && p.calm > 4 && p.hp < p.maxHp) p.hp = Math.min(p.maxHp, p.hp + S.diff.regen * dt);
    // 模型
    p.model.position.set(p.x, 0, p.z);
    p.model.rotation.y = p.face;
    const spd = Math.hypot(p.vx, p.vz) / p.spd;
    animDog(p.model, S.t, Math.min(1.3, spd), p.rollT > 0 ? 1 - p.rollT / p.rollMax : 0, p.biteT > 0 ? 1 : Math.max(0, p.biteCd - 0.35), p.recoil);
  }
  function switchTo(i) {
    const p = S.p;
    if (i === p.cur || !p.weapons[i]) return;
    p.weapons[p.cur].reload = 0;
    p.cur = i;
    p.weapons[i].cd = Math.max(p.weapons[i].cd, 0.25);
    p.model.userData.setGun(p.weapons[i].id);
    Audio.play("reload");
  }
  function startReload(w) {
    if (w.reload > 0 || w.mag >= w.def.mag || w.ammo <= 0) return;
    w.reload = w.def.reload * S.p.reloadK;
    w.reloadMax = w.reload;
    Audio.play("ammo");
  }
  function roll() {
    const p = S.p;
    if (p.rollCd > 0 || p.rollT > 0 || p.dead) return;
    let dx = input.mx, dz = input.mz;
    if (Math.hypot(dx, dz) < 0.2) { dx = Math.sin(p.face); dz = Math.cos(p.face); }
    const l = Math.hypot(dx, dz);
    p.rollDx = dx / l; p.rollDz = dz / l;
    p.rollT = p.rollMax; p.rollCd = p.rollCdMax + p.rollMax;
    Audio.play("roll");
    fx.burst(p.x, 0.15, p.z, 0xd8cfc0, 6, 2, 0.12, 0.4, 3);
  }
  function bite() {
    const p = S.p;
    if (p.biteCd > 0 || p.dead || p.rollT > 0) return;
    p.biteCd = 0.65; p.biteT = 0.12;
    Audio.play("bark"); Audio.play("bite");
    let hit = false;
    for (const e of S.enemies) {
      if (e.dead) continue;
      const dx = e.x - p.x, dz = e.z - p.z, d = Math.hypot(dx, dz);
      if (d > 2.1 + e.r) continue;
      if (Math.abs(angDiff(p.face, Math.atan2(dx, dz))) > 1.0) continue;
      hurtEnemy(e, 34 * p.dmgK, (dx / (d || 1)) * 7, (dz / (d || 1)) * 7);
      hit = true;
    }
    fx.burst(p.x + Math.sin(p.face) * 1.2, 0.7, p.z + Math.cos(p.face) * 1.2, hit ? 0xffffff : 0xdddddd, hit ? 10 : 4, 3, 0.12, 0.3);
  }
  function useCan() {
    const p = S.p;
    if (p.cans <= 0) { hud.toast("没有罐头了"); return; }
    if (p.hp >= p.maxHp) { hud.toast("生命是满的"); return; }
    if (p.healCd > 0) return;
    const add = 45 * p.healK;
    p.hp = Math.min(p.maxHp, p.hp + add); p.cans--; p.healCd = 0.8;
    Audio.play("heal");
    fx.text(p.x, 2, p.z, `+${Math.round(add)}`, "heal");
    fx.burst(p.x, 0.8, p.z, 0x6be07a, 12, 2.5, 0.12, 0.6, -2);
  }
  function throwNade() {
    const p = S.p;
    if (p.nades <= 0) { hud.toast("没有骨头炸弹了"); return; }
    if (p.dead) return;
    let tx = p.aimX, tz = p.aimZ;
    if (input.mode !== "kb" && input.aim.mag < 0.15) { const t = assistTarget(null, 9, 11); if (t) { tx = t.x; tz = t.z; } }
    let dx = tx - p.x, dz = tz - p.z, d = Math.hypot(dx, dz);
    if (d < 0.1) { dx = Math.sin(p.face); dz = Math.cos(p.face); d = 1; tx = p.x + dx * 7; tz = p.z + dz * 7; }
    const dist = clamp(d, 2, 11);
    tx = p.x + (dx / d) * dist; tz = p.z + (dz / d) * dist;
    p.nades--;
    const m = new THREE.Group();
    const a = new THREE.Mesh(G.box, mat(0xf2ede0)); a.scale.set(0.14, 0.14, 0.55); m.add(a);
    for (const z of [0.27, -0.27]) for (const x of [0.08, -0.08]) { const b = new THREE.Mesh(G.sph, mat(0xf2ede0)); b.scale.setScalar(0.18); b.position.set(x, 0, z); m.add(b); }
    scene.add(m);
    S.nades.push({ x0: p.x, z0: p.z, tx, tz, t: 0, dur: 0.5 + dist * 0.035, mesh: m });
    Audio.play("roll");
  }
  function die() {
    const p = S.p;
    p.dead = true; p.hp = 0;
    S.ended = true; S.endT = 1.8; S.success = false;
    timeScale = 0.35;
    Audio.play("lose");
    Audio.music(null);
    p.model.rotation.z = Math.PI / 2;
    p.model.position.y = 0.2;
    hud.banner("阵亡了…", "背包里的东西掉了一地");
  }

  /* ============ 敌人 AI ============ */
  function updateEnemy(e, dt) {
    const p = S.p;
    const dx = p.x - e.x, dz = p.z - e.z, dist = Math.hypot(dx, dz);
    // 离玩家很远又没被惊动的敌人休眠，省性能
    if (dist > 46 && e.alert <= 0) { if (!e.sleep) { e.sleep = true; } return; }
    e.sleep = false;
    e.losT -= dt;
    if (e.losT <= 0) { e.losT = 0.2; e.los = dist < 32 && los(e.x, e.z, p.x, p.z); }
    const sight = (e.def.sight || 13) * S.diff.aggro * (e.alert > 0 ? 1.7 : 1);
    if (!p.dead && e.los && dist < sight) {
      if (e.alert <= 0) { alertMark(e); e.atkCd = Math.max(e.atkCd, 0.5); e.fireCd = Math.max(e.fireCd, 0.6); }
      e.alert = Math.max(e.alert, 4); e.seenX = p.x; e.seenZ = p.z;
    }
    if (e.alert > 0) e.alert -= dt;
    e.atkCd -= dt; e.fireCd -= dt;
    const def = e.def, ai = def.ai;
    let tx = 0, tz = 0, spd = def.spd * (0.9 + 0.1 * S.diff.aggro);
    let mode = e.fly ? "fly" : "walk";
    if (e.wind > 0) {
      e.wind -= dt;
      if (ai === "flyer" || ai === "charger") { const l = dist || 1; e.ddx = dx / l; e.ddz = dz / l; }
      if (e.wind <= 0) attack(e, dist);
    } else if (e.dash > 0) {
      e.dash -= dt;
      tx = e.ddx; tz = e.ddz; spd = def.dash;
      e.vx = tx * spd; e.vz = tz * spd;
      if (!e.dashHit && dist < e.r + p.r + 0.2) {
        if (hurtPlayer(def.dmg * e.dmgK, e.x, e.z)) { e.dashHit = true; p.vx += e.ddx * 9; p.vz += e.ddz * 9; }
      }
      if (e.dash <= 0) endDash(e);
    } else if (e.fuse > 0) {
      e.fuse -= dt;
      flash(e.model, Math.sin(e.fuse * 40) > 0, true);
      if (e.fuse <= 0) { e.hp = 0; e.dead = true; scene.remove(e.model); explode(e.x, e.z, def.boom, def.dmg * e.dmgK, false, 0xffb340); return; }
    } else if (e.alert > 0 && !p.dead) {
      if (ai === "melee") {
        const reach = e.r + p.r + (def.atk || 0.8);
        if (dist < reach && e.atkCd <= 0) { e.wind = e.windMax = def.windup; e.atk = "melee"; }
        else if (dist > reach * 0.8) { const d = steer(e); tx = d.x; tz = d.z; }
      } else if (ai === "charger") {
        if (e.los && dist < 10 && e.atkCd <= 0) { e.wind = e.windMax = def.windup; e.atk = "dash"; fx.tele(e.x + dx / dist * Math.min(dist, 6), e.z + dz / dist * Math.min(dist, 6), 0.8, def.windup, 0xff6a3a); }
        else { const d = steer(e); tx = d.x; tz = d.z; }
      } else if (ai === "flyer") {
        if (e.atkCd <= 0 && dist < 9) { e.wind = e.windMax = def.windup; e.atk = "dash"; }
        else {
          const a = Math.atan2(e.x - p.x, e.z - p.z) + 0.9 * e.strafe;
          const ox = p.x + Math.sin(a) * 5.5 - e.x, oz = p.z + Math.cos(a) * 5.5 - e.z, l = Math.hypot(ox, oz) || 1;
          tx = ox / l; tz = oz / l;
        }
      } else if (ai === "bomber") {
        if (dist < e.r + p.r + 0.9) { e.fuse = 0.55; Audio.play("warn"); }
        else { const d = steer(e); tx = d.x; tz = d.z; }
      } else if (ai === "ranged") {
        const f = def.fire, keep = def.keep || 9;
        if (e.los && dist < keep * 1.9) {
          const ux = dx / dist, uz = dz / dist;
          if (dist < keep * 0.6) { tx = -ux; tz = -uz; }
          else if (dist > keep * 1.15) { tx = ux; tz = uz; }
          else { tx = -uz * e.strafe * 0.75; tz = ux * e.strafe * 0.75; spd *= 0.7; }
          e.strafeT -= dt;
          if (e.strafeT <= 0) { e.strafe *= -1; e.strafeT = 1.2 + Math.random() * 2; }
          if (e.burst > 0) { e.burstT -= dt; spd *= 0.5; if (e.burstT <= 0) { fireEnemy(e, f); e.burst--; e.burstT = f.gap; } }
          else if (e.fireCd <= 0) { e.wind = e.windMax = 0.32; e.atk = "shoot"; }
        } else { const d = steer(e); tx = d.x; tz = d.z; }
      }
    } else {
      // 闲逛
      e.wT -= dt;
      if (e.wT <= 0) { e.wT = 2 + Math.random() * 4; const q = freeNear(e.homeX, e.homeZ, 4, e.fly); if (q) { e.wx = q.x; e.wz = q.z; } }
      const ox = e.wx - e.x, oz = e.wz - e.z, l = Math.hypot(ox, oz);
      if (l > 0.5) { tx = ox / l; tz = oz / l; spd *= 0.35; }
    }
    if (e.dash <= 0) {
      const k = Math.min(1, dt * 8);
      e.vx += (tx * spd - e.vx) * k; e.vz += (tz * spd - e.vz) * k;
    }
    const hitWall = moveBody(e, e.vx, e.vz, dt, e.r, mode);
    if (hitWall && e.dash > 0) { e.dash = 0; endDash(e); }
    // 朝向
    const want = e.alert > 0 && !p.dead ? Math.atan2(dx, dz) : Math.hypot(e.vx, e.vz) > 0.3 ? Math.atan2(e.vx, e.vz) : e.face;
    e.face += angDiff(e.face, e.dash > 0 ? Math.atan2(e.ddx, e.ddz) : want) * Math.min(1, dt * 10);
  }
  function attack(e, dist) {
    const p = S.p, def = e.def;
    if (e.atk === "melee") {
      if (dist < e.r + p.r + (def.atk || 0.8) + 0.45) hurtPlayer(def.dmg * e.dmgK, e.x, e.z);
      e.atkCd = def.atkCd;
      const l = dist || 1; e.vx += ((p.x - e.x) / l) * 5; e.vz += ((p.z - e.z) / l) * 5;
    } else if (e.atk === "dash") {
      e.dash = e.fly ? 0.42 : 0.48; e.dashHit = false;
      Audio.play("roll");
    } else if (e.atk === "shoot") {
      e.burst = def.fire.burst; e.burstT = 0;
      e.fireCd = (def.fire.cd / S.diff.fire) * rand(0.8, 1.25);
    }
  }
  function endDash(e) {
    e.atkCd = e.def.atkCd * rand(0.85, 1.2);
    if (e.def.radial) {
      const n = e.def.radial;
      for (let i = 0; i < n; i++) eb(e.x, e.z, (i / n) * TAU, 9 * S.diff.bullet, 0.2, 0xd9a06a, e.def.dmg * 0.6 * e.dmgK);
    }
  }
  function separate() {
    const E = S.enemies, p = S.p;
    for (let i = 0; i < E.length; i++) {
      const a = E[i];
      if (a.dead || a.sleep) continue;
      for (let j = i + 1; j < E.length; j++) {
        const b = E[j];
        if (b.dead || b.sleep || a.fly !== b.fly) continue;
        const dx = b.x - a.x, dz = b.z - a.z, rr = a.r + b.r;
        if (Math.abs(dx) > rr || Math.abs(dz) > rr) continue;
        const d = Math.hypot(dx, dz);
        if (d >= rr || d < 1e-4) continue;
        const push = (rr - d) / d * 0.5;
        if (a.boss) { b.x += dx * push * 2; b.z += dz * push * 2; }
        else if (b.boss) { a.x -= dx * push * 2; a.z -= dz * push * 2; }
        else { a.x -= dx * push; a.z -= dz * push; b.x += dx * push; b.z += dz * push; }
      }
      if (!a.fly && !p.dead) {
        const dx = p.x - a.x, dz = p.z - a.z, rr = a.r + p.r, d = Math.hypot(dx, dz);
        if (d < rr && d > 1e-4) {
          const k = (rr - d) / d;
          if (a.boss) { p.x += dx * k; p.z += dz * k; }
          else { a.x -= dx * k * 0.7; a.z -= dz * k * 0.7; p.x += dx * k * 0.3; p.z += dz * k * 0.3; }
        }
      }
    }
  }

  /* ============ Boss ============ */
  function engage(e) {
    if (e.engaged) return;
    e.engaged = true;
    Audio.play("roar");
    Audio.music(S.level.music, true);
    hud.boss(e);
    hud.banner(e.bdef.name, e.bdef.title);
    shake = Math.max(shake, set.shake ? 0.4 : 0);
  }
  function bossDown(e) {
    S.bossKilled = true;
    timeScale = 0.3;
    for (let i = 0; i < 3; i++) setTimeout(() => S && fx.burst(e.x + rand(-1.5, 1.5), 1.5, e.z + rand(-1.5, 1.5), 0xffc23d, 30, 7, 0.25, 0.9), i * 200);
    Audio.play("boom");
    dropLoot("item", e.x, e.z, "crown");
    for (let i = 0; i < 4; i++) dropLoot("item", e.x, e.z, rollItem(3));
    dropLoot("can", e.x, e.z); dropLoot("ammo", e.x, e.z); dropLoot("ammo", e.x, e.z);
    for (const l of S.lasers) scene.remove(l.g);
    S.lasers.length = 0;
    S.hazards.length = 0;
    hud.boss(null);
    hud.banner(`击败了 ${e.bdef.name}！`, "捡起皇冠，前往撤离点");
    Audio.music(S.level.music, false);
    S.reinfT = Math.min(S.reinfT, 30);
  }
  const MOVES = {
    charge: {
      init: (e, a) => { a.n = e.phase > 1 ? 3 : 2; a.s = "wind"; a.t = 0.75; aimDash(e, a); },
      step(e, a, dt) {
        a.t -= dt;
        if (a.s === "wind") { e.wind = 1 - a.t / 0.75; if (a.t <= 0) { a.s = "dash"; a.t = 0.75; a.hit = false; Audio.play(e.bdef.model === "goose" ? "honk" : "roar"); } }
        else if (a.s === "dash") {
          e.wind = 0;
          const hit = moveBody(e, a.dx * 17, a.dz * 17, dt, e.r, e.swim ? "swim" : "walk");
          fx.burst(e.x, 0.2, e.z, 0xd8cfc0, 1, 2, 0.2, 0.4, 3);
          if (!a.hit && Math.hypot(S.p.x - e.x, S.p.z - e.z) < e.r + S.p.r + 0.2 && hurtPlayer(e.bdef.dmg * 1.3, e.x, e.z)) { a.hit = true; S.p.vx += a.dx * 12; S.p.vz += a.dz * 12; }
          if (hit || a.t <= 0 || Math.hypot(e.x - e.homeX, e.z - e.homeZ) > 15) { a.s = "rest"; a.t = 0.45; shake = Math.max(shake, hit && set.shake ? 0.3 : 0); }
        } else if (a.t <= 0) { if (--a.n <= 0) return true; a.s = "wind"; a.t = 0.6; aimDash(e, a); }
      },
    },
    fan: {
      init: (e, a) => { a.n = e.phase > 1 ? 4 : 3; a.t = 0.3; },
      step(e, a, dt) {
        a.t -= dt; e.wind = 0.5;
        if (a.t <= 0) {
          const base = Math.atan2(S.p.x - e.x, S.p.z - e.z), k = e.phase > 1 ? 9 : 7;
          for (let i = 0; i < k; i++) eb(e.x, e.z, base + (i / (k - 1) - 0.5) * 1.25 + (a.n % 2) * 0.07, 10 * S.diff.bullet, 0.3, e.bdef.bullet, e.bdef.dmg * 0.7);
          Audio.play("eshot");
          a.t = 0.42;
          if (--a.n <= 0) return true;
        }
      },
    },
    spiral: {
      init: (e, a) => { a.dur = 2.6; a.ang = Math.random() * TAU; a.t = 0; a.arms = 2; a.rot = 0.27; },
      step: (e, a, dt) => spiralStep(e, a, dt),
    },
    spiral2: {
      init: (e, a) => { a.dur = 3.2; a.ang = Math.random() * TAU; a.t = 0; a.arms = 4; a.rot = 0.21; a.alt = true; },
      step: (e, a, dt) => spiralStep(e, a, dt),
    },
    radial: {
      init: (e, a) => { a.n = e.phase > 1 ? 4 : 3; a.t = 0.4; a.off = 0; },
      step(e, a, dt) {
        a.t -= dt; e.wind = 0.6;
        if (a.t <= 0) {
          const k = e.phase > 1 ? 24 : 20;
          for (let i = 0; i < k; i++) eb(e.x, e.z, ((i + a.off) / k) * TAU, 8.5 * S.diff.bullet, 0.32, e.bdef.bullet, e.bdef.dmg * 0.7);
          a.off = a.off ? 0 : 0.5; a.t = 0.55;
          Audio.play("eshot");
          if (--a.n <= 0) return true;
        }
      },
    },
    honk: {
      init: (e, a) => { a.n = e.phase > 1 ? 2 : 1; a.t = 0.6; Audio.play("warn"); },
      step(e, a, dt) {
        a.t -= dt; e.wind = 1;
        if (a.t <= 0) {
          Audio.play("honk");
          S.waves.push({ x: e.x, z: e.z, r0: 1.5, r1: 18, t: 0, dur: 1.9, hit: false, dmg: e.bdef.dmg });
          fx.wave(e.x, e.z, 1.5, 18, 1.9, 0xffffff, 0.9);
          shake = Math.max(shake, set.shake ? 0.25 : 0);
          a.t = 0.7;
          if (--a.n <= 0) return true;
        }
      },
    },
    summon: {
      init: (e, a) => { a.t = 0.8; Audio.play("roar"); },
      step(e, a, dt) {
        a.t -= dt; e.wind = 1;
        if (a.t <= 0) {
          const alive = S.enemies.filter((x) => x.minion && !x.dead).length;
          const n = Math.min(7 - alive, (e.phase > 1 ? 4 : 3) + (S.diff.count > 1.2 ? 1 : 0));
          for (let i = 0; i < n; i++) {
            const type = e.bdef.summon, pos = freeNear(e.x, e.z, 4, ENEMIES[type].fly);
            if (!pos) continue;
            spawnEnemy(type, pos.x, pos.z, { alert: 10, minion: true, tier: 1 });
            fx.burst(pos.x, 0.5, pos.z, 0xffffff, 10, 3, 0.15, 0.5);
          }
          return true;
        }
      },
    },
    grenades: {
      init: (e, a) => { a.n = e.phase > 1 ? 2 : 1; a.t = 0.2; },
      step(e, a, dt) {
        a.t -= dt; e.wind = 0.8;
        if (a.t <= 0) {
          const p = S.p;
          for (let i = 0; i < 5; i++) {
            const r = i ? rand(1.5, 4.5) : 0, ang = Math.random() * TAU;
            hazard(p.x + p.vx * 0.5 + Math.cos(ang) * r, p.z + p.vz * 0.5 + Math.sin(ang) * r, 2.1, 1.1 + i * 0.08, e.bdef.dmg * 1.2, 0xff8a3a);
          }
          Audio.play("launcher");
          a.t = 0.9;
          if (--a.n <= 0) return true;
        }
      },
    },
    missiles: {
      init: (e, a) => { a.t = 0.5; Audio.play("warn"); },
      step(e, a, dt) {
        a.t -= dt; e.wind = 1;
        if (a.t <= 0) {
          const p = S.p, n = e.phase > 1 ? 12 : 9;
          hazard(p.x, p.z, 2.4, 1.0, e.bdef.dmg * 1.3, 0xff3b4a);
          hazard(p.x + p.vx * 0.9, p.z + p.vz * 0.9, 2.4, 1.2, e.bdef.dmg * 1.3, 0xff3b4a);
          for (let i = 0; i < n; i++) hazard(p.x + rand(-9, 9), p.z + rand(-9, 9), 2.4, 1.0 + i * 0.1, e.bdef.dmg * 1.3, 0xff3b4a);
          Audio.play("launcher");
          return true;
        }
      },
    },
    slam: {
      init: (e, a) => { a.n = 3; a.t = 0.3; },
      step(e, a, dt) {
        a.t -= dt; e.wind = 0.7;
        if (a.t <= 0) {
          const p = S.p;
          hazard(p.x, p.z, 3.0, 0.95, e.bdef.dmg * 1.4, 0x8a4cff);
          hazard(p.x + p.vx * 0.7, p.z + p.vz * 0.7, 3.0, 1.05, e.bdef.dmg * 1.4, 0x8a4cff);
          a.t = 0.75;
          if (--a.n <= 0) return true;
        }
      },
    },
    laser: { init: (e, a) => laserInit(e, a, 1, 1.0, 1.7), step: (e, a, dt) => laserStep(e, a, dt) },
    sweep: { init: (e, a) => laserInit(e, a, 2, 3.6, 3.2), step: (e, a, dt) => laserStep(e, a, dt) },
  };
  function aimDash(e, a) {
    const p = S.p, dx = p.x - e.x, dz = p.z - e.z, l = Math.hypot(dx, dz) || 1;
    a.dx = dx / l; a.dz = dz / l;
    for (let i = 1; i <= 6; i++) fx.tele(e.x + a.dx * i * 2, e.z + a.dz * i * 2, 0.7, a.t, 0xff6a3a);
    Audio.play("warn");
  }
  function spiralStep(e, a, dt) {
    a.t += dt; e.wind = 0.4;
    a.cd = (a.cd || 0) - dt;
    if (a.cd <= 0) {
      a.cd = 0.08 / Math.min(1.3, S.diff.fire);
      for (let k = 0; k < a.arms; k++) {
        const ang = a.ang + (k / a.arms) * TAU;
        eb(e.x, e.z, ang, 8 * S.diff.bullet, 0.28, e.bdef.bullet, e.bdef.dmg * 0.6);
        if (a.alt) eb(e.x, e.z, -ang + 0.3, 6.5 * S.diff.bullet, 0.24, 0xffffff, e.bdef.dmg * 0.5);
      }
      a.ang += a.rot;
      Audio.play("eshot");
    }
    return a.t >= a.dur;
  }
  function laserInit(e, a, beams, arc, dur) {
    a.s = "wind"; a.t = 0.9; a.beams = [];
    const base = Math.atan2(S.p.x - e.x, S.p.z - e.z), dir = Math.random() < 0.5 ? 1 : -1;
    a.a0 = base - (arc / 2) * dir; a.av = (arc / dur) * dir; a.dur = dur; a.tick = 0;
    const col = e.bdef.model === "octopus" ? 0x6a4cff : 0xff3355;
    for (let i = 0; i < beams; i++) {
      const g = new THREE.Group(); g.position.set(e.x, 1.2, e.z);
      const warn = new THREE.Mesh(G.box, mat(col, { basic: true, transparent: true, opacity: 0.35, depthWrite: false })); warn.scale.set(0.12, 0.05, 1); g.add(warn);
      const beam = new THREE.Mesh(G.box, mat(col, { basic: true, transparent: true, opacity: 0.9 })); beam.scale.set(0.9, 0.5, 1); beam.visible = false; g.add(beam);
      const core = new THREE.Mesh(G.box, mat(0xffffff, { basic: true })); core.scale.set(0.3, 0.3, 1); core.visible = false; g.add(core);
      scene.add(g);
      const L = { g, warn, beam, core, off: (i / beams) * TAU };
      a.beams.push(L); S.lasers.push(L);
    }
    Audio.play("warn");
  }
  function laserStep(e, a, dt) {
    a.t -= dt;
    let ang = a.a0;
    if (a.s === "wind") { e.wind = 1 - a.t / 0.9; if (a.t <= 0) { a.s = "fire"; a.t = a.dur; Audio.play("laser"); a.beams.forEach((L) => { L.warn.visible = false; L.beam.visible = L.core.visible = true; }); } }
    else { e.wind = 0.3; ang = a.a0 + a.av * (a.dur - a.t); }
    const p = S.p;
    a.tick -= dt;
    for (const L of a.beams) {
      const an = ang + L.off, len = rayLen(e.x, e.z, an, 26);
      L.g.position.set(e.x, 1.2, e.z); L.g.rotation.y = an;
      for (const m of [L.warn, L.beam, L.core]) { m.scale.z = len; m.position.z = len / 2; }
      if (a.s === "fire") {
        // 玩家到光束线段的距离
        const sx = Math.sin(an), sz = Math.cos(an), px = p.x - e.x, pz = p.z - e.z, t = clamp(px * sx + pz * sz, 0, len);
        const d = Math.hypot(px - sx * t, pz - sz * t);
        if (d < 0.55 + p.r && a.tick <= 0 && hurtPlayer(e.bdef.dmg * 0.65, e.x, e.z)) a.tick = 0.3;
        if (Math.random() < 0.5) fx.spark(e.x + sx * len, 0.6, e.z + sz * len, -sx, -sz, 0xffb0b0, 1);
      }
    }
    if (a.s === "fire" && a.t <= 0) {
      for (const L of a.beams) { scene.remove(L.g); S.lasers.splice(S.lasers.indexOf(L), 1); }
      return true;
    }
  }
  function hazard(x, z, r, delay, dmg, color) {
    if (W.at(x, z) === SOLID && W.at(x + 1, z) === SOLID) return;
    const t = fx.tele(x, z, r, delay, color);
    S.hazards.push({ x, z, r, t: delay, dmg, color, tele: t });
  }
  function updateBoss(e, dt) {
    const p = S.p, dx = p.x - e.x, dz = p.z - e.z, dist = Math.hypot(dx, dz);
    if (!e.engaged) { if (dist < 17 && !p.dead) engage(e); else return; }
    if (p.dead) return;
    e.contactCd -= dt;
    if (dist < e.r + p.r + 0.1 && e.contactCd <= 0 && hurtPlayer(10, e.x, e.z)) e.contactCd = 0.8;
    if (e.phase === 1 && e.hp < e.maxHp * 0.5) {
      e.phase = 2; e.moves = [...e.bdef.moves, ...e.bdef.p2];
      Audio.play("roar"); hud.banner(`${e.bdef.name} 发怒了！`, "攻击变得更猛烈");
      fx.wave(e.x, e.z, 1, 10, 0.6, 0xff3b4a, 1.5);
      shake = Math.max(shake, set.shake ? 0.5 : 0);
    }
    e.wind = 0;
    if (e.act) {
      if (MOVES[e.act.name].step(e, e.act, dt)) { e.act = null; e.moveCd = rand(1.0, 1.8) * (e.phase > 1 ? 0.7 : 1) / Math.min(1.4, S.diff.fire); }
    } else {
      // 走位：保持中距离，绕着玩家转
      const keep = 6.5, ux = dx / (dist || 1), uz = dz / (dist || 1);
      let tx = dist > keep + 2 ? ux : dist < keep - 2 ? -ux : -uz * 0.8, tz = dist > keep + 2 ? uz : dist < keep - 2 ? -uz : ux * 0.8;
      const hx = e.homeX - e.x, hz = e.homeZ - e.z, hd = Math.hypot(hx, hz);
      if (hd > 12) { tx = hx / hd; tz = hz / hd; }
      const sp = e.bdef.spd * (e.phase > 1 ? 1.2 : 1);
      const k = Math.min(1, dt * 5);
      e.vx += (tx * sp - e.vx) * k; e.vz += (tz * sp - e.vz) * k;
      moveBody(e, e.vx, e.vz, dt, e.r, e.swim ? "swim" : "walk");
      e.moveCd -= dt;
      if (e.moveCd <= 0 && dist < 30) {
        let name;
        do name = e.moves[Math.floor(Math.random() * e.moves.length)]; while (name === e.last && e.moves.length > 1);
        e.last = name;
        e.act = { name };
        MOVES[name].init(e, e.act);
      }
    }
    if (!e.act || e.act.name !== "charge" || e.act.s !== "dash") e.face += angDiff(e.face, Math.atan2(dx, dz)) * Math.min(1, dt * 6);
    else e.face = Math.atan2(e.act.dx, e.act.dz);
  }
  function updateHazards(dt) {
    const p = S.p;
    for (let i = S.hazards.length - 1; i >= 0; i--) {
      const h = S.hazards[i];
      h.t -= dt;
      if (h.t <= 0) {
        fx.burst(h.x, 0.4, h.z, h.color, 16, 6, 0.2, 0.6, 6);
        fx.wave(h.x, h.z, 0.3, h.r, 0.2, h.color, 1);
        Audio.play("boom");
        if (!p.dead && Math.hypot(p.x - h.x, p.z - h.z) < h.r + p.r * 0.5) hurtPlayer(h.dmg, h.x, h.z);
        S.hazards.splice(i, 1);
      }
    }
    for (let i = S.waves.length - 1; i >= 0; i--) {
      const w = S.waves[i];
      w.t += dt;
      const k = w.t / w.dur, r = w.r0 + (w.r1 - w.r0) * k;
      const d = Math.hypot(p.x - w.x, p.z - w.z);
      if (!w.hit && Math.abs(d - r) < 0.6 + p.r * 0.5 && hurtPlayer(w.dmg, w.x, w.z)) { w.hit = true; p.vx += ((p.x - w.x) / (d || 1)) * 10; p.vz += ((p.z - w.z) / (d || 1)) * 10; }
      if (k >= 1) S.waves.splice(i, 1);
    }
    for (let i = S.nades.length - 1; i >= 0; i--) {
      const n = S.nades[i];
      n.t += dt;
      const k = Math.min(1, n.t / n.dur);
      n.mesh.position.set(n.x0 + (n.tx - n.x0) * k, 0.8 + Math.sin(k * Math.PI) * 2.6 - k * 0.6, n.z0 + (n.tz - n.z0) * k);
      n.mesh.rotation.set(n.t * 12, n.t * 7, 0);
      if (k >= 1) { scene.remove(n.mesh); S.nades.splice(i, 1); explode(n.tx, n.tz, 3.6, 95 * S.p.dmgK, true); }
    }
  }

  /* ============ 增援 ============ */
  function reinforce(dt) {
    S.reinfT -= dt;
    if (S.reinfT > 0) return;
    S.reinfN++;
    S.reinfT = (S.bossKilled ? 42 : 80) / S.diff.aggro * rand(0.85, 1.15);
    const alive = S.enemies.filter((e) => !e.dead).length;
    if (alive > 46 * S.diff.count) return;
    const p = S.p;
    for (let t = 0; t < 40; t++) {
      const a = Math.random() * TAU, d = rand(22, 32);
      const x = Math.floor(p.x + Math.cos(a) * d) + 0.5, z = Math.floor(p.z + Math.sin(a) * d) + 0.5;
      if (!W.reachable(x, z)) continue;
      const n = Math.round(rand(2, 3.6) * S.diff.count + S.reinfN * 0.3);
      for (let i = 0; i < n; i++) { const type = pickType(), q = freeNear(x, z, 3, ENEMIES[type].fly); if (q) spawnEnemy(type, q.x, q.z, { alert: 25, tier: 2 }); }
      hud.toast("⚠ 附近出现了一队增援");
      Audio.play("warn");
      break;
    }
  }

  /* ============ 摄像机 ============ */
  function updateCamera(dt, snap) {
    const p = S.p, aspect = innerWidth / innerHeight;
    const zoom = aspect < 0.75 ? 1.5 : aspect < 1.1 ? 1.25 : 1;
    let lx = (p.aimX - p.x) * 0.18, lz = (p.aimZ - p.z) * 0.18;
    const ll = Math.hypot(lx, lz); if (ll > 3.5) { lx *= 3.5 / ll; lz *= 3.5 / ll; }
    if (input.mode !== "kb") { lx *= 0.6; lz *= 0.6; }
    const k = snap ? 1 : Math.min(1, dt * 6);
    camT.x += (p.x + lx - camT.x) * k; camT.z += (p.z + lz - camT.z) * k;
    shake = Math.max(0, shake - dt * 1.6);
    const sx = (Math.random() - 0.5) * shake * 0.8, sz = (Math.random() - 0.5) * shake * 0.8;
    camera.position.set(camT.x + sx, 14 * zoom, camT.z + 10 * zoom + sz);
    camera.lookAt(camT.x + sx, 0, camT.z + sz);
    sun.position.set(camT.x + 10, 26, camT.z + 8);
    sun.target.position.set(camT.x, 0, camT.z);
    sun.target.updateMatrixWorld();
  }

  /* ============ 每帧 ============ */
  function update(rdt) {
    if (!S) return;
    timeScale += (1 - timeScale) * Math.min(1, rdt * (S.ended ? 0.5 : 1.5));
    const dt = Math.min(0.05, rdt) * timeScale;
    S.t += dt;
    const p = S.p;
    if (!p.dead) updatePlayer(dt);
    else poll(false);
    updateFlow(dt);
    for (const e of S.enemies) {
      if (e.dead) continue;
      if (e.boss) updateBoss(e, dt); else updateEnemy(e, dt);
      if (e.dead) continue;
      if (e.hitT > 0) { e.hitT -= dt; if (e.hitT <= 0 && !(e.fuse > 0)) flash(e.model, false); }
      if (!e.sleep) {
        e.model.position.set(e.x, 0, e.z);
        e.model.rotation.y = e.face;
        const mv = Math.min(1, Math.hypot(e.vx, e.vz) / (e.def.spd || 1));
        animEnemy(e.model, S.t, mv, e.wind > 0 ? (e.boss ? e.wind : 1 - e.wind / e.windMax) : e.fuse > 0 ? 1 : 0, e.ph);
      }
    }
    if (S.enemies.length > 80) S.enemies = S.enemies.filter((e) => !e.dead);
    else if (S.t % 2 < dt) S.enemies = S.enemies.filter((e) => !e.dead);
    separate();
    updateBullets(dt);
    updateHazards(dt);
    // 战利品：先飞出来，再上下浮动
    for (let i = S.loot.length - 1; i >= 0; i--) {
      const l = S.loot[i];
      l.t += dt; l.noPick -= dt;
      const k = Math.min(1, l.t / 0.35);
      l.mesh.position.set(l.x0 + (l.x - l.x0) * k, 0.55 + Math.sin(k * Math.PI) * 1.2 + Math.sin(S.t * 3 + l.ph) * 0.08, l.z0 + (l.z - l.z0) * k);
      if (l.mesh.userData.spin) l.mesh.userData.spin.rotation.y += dt * 2;
      if (!p.dead && l.noPick <= 0 && Math.hypot(p.x - l.x, p.z - l.z) < p.pickR && pickLoot(l)) { scene.remove(l.mesh); S.loot.splice(i, 1); }
    }
    // 搜箱子
    S.search = null;
    if (!p.dead) for (const c of S.crates) {
      if (c.opened) { c.lid.rotation.x += (-1.9 - c.lid.rotation.x) * Math.min(1, dt * 10); continue; }
      if (c.beam) c.beam.material.opacity = 0.18 + Math.sin(S.t * 3) * 0.07;
      const d = Math.hypot(p.x - c.x, p.z - c.z);
      if (d < 1.75) {
        c.prog += dt / c.time;
        S.search = c;
        if (!S.hint.crate) { hud.toast("站在箱子旁边就会自动翻找"); S.hint.crate = 1; }
        if (Math.floor(c.prog * 6) !== Math.floor((c.prog - dt / c.time) * 6)) Audio.play("tick");
        if (c.prog >= 1) openCrate(c);
      }
    }
    // 撤离
    if (!p.dead && !S.ended) {
      let inside = -1;
      W.extracts.forEach((x, i) => { if (Math.hypot(p.x - x.x, p.z - x.z) < 2.8) inside = i; });
      if (inside >= 0) {
        if (S.ext.i !== inside) { S.ext = { i: inside, t: 0 }; hud.toast("站在绿圈里不要离开…"); }
        const before = Math.ceil(S.extNeed - S.ext.t);
        S.ext.t += dt;
        if (Math.ceil(S.extNeed - S.ext.t) !== before) Audio.play("tick");
        if (S.ext.t >= S.extNeed) {
          S.ended = true; S.success = true; S.endT = 1.2;
          Audio.play("extract"); Audio.music(null);
          hud.banner("撤离成功！", `带出 ${p.bag.length} 件战利品`);
          p.inv = 99;
        }
      } else S.ext = { i: -1, t: 0 };
    }
    if (!S.ended) reinforce(dt);
    if (S.ended) {
      S.endT -= rdt;
      if (S.success) { p.model.position.y += rdt * 3; p.model.rotation.y += rdt * 8; }
      if (S.endT <= 0) return finish();
    }
    // 消耗掉没用到的一次性输入
    if (consume("map")) hud.toggleMap();
    W.update(S.t, dt);
    fx.drawBullets(S.pb, S.eb);
    fx.update(dt, camera);
    updateCamera(rdt, false);
    hud.update(S, W, camera);
  }
  function finish() {
    const p = S.p, lootK = S.diff.loot;
    const items = p.bag.slice();
    const kept = S.success ? items : items.slice().sort((a, b) => ITEMS[b].value - ITEMS[a].value).slice(0, p.pouch);
    const value = Math.round(kept.reduce((s, id) => s + ITEMS[id].value, 0) * lootK);
    const res = { success: S.success, items, kept, value, kills: S.kills, time: S.t, bossKilled: S.bossKilled, level: S.level.id, diff: S.diff };
    const cb = onEnd;
    stop();
    cb && cb(res);
  }
  return {
    start, stop, update,
    abort() { if (S && !S.ended) die(); },
    get running() { return !!S; },
    get state() { return S; },
    bagValue: () => (S ? Math.round(bagValue() * S.diff.loot) : 0),
    debug: () => ({ S, W, hurtEnemy, hurtPlayer }),
  };
}
