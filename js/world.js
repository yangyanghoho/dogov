// 关卡生成：每局随机布局。碰撞、寻路、视线都用同一张 1 米一格的网格
// 网格值：0 可走，1 实心（挡人挡子弹），2 坑（水面 / 虚空：挡人不挡子弹，飞行敌人可以过）
import * as THREE from "three";
import { G, mat, roundBox } from "./models.js";

export const FREE = 0, SOLID = 1, PIT = 2;
// 颜色变暗（k < 1）
const shade = (c, k) => (Math.round(((c >> 16) & 255) * k) << 16) | (Math.round(((c >> 8) & 255) * k) << 8) | Math.round((c & 255) * k);

export function rngOf(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ---------- 批量绘制 ---------- */
// 方块：按真实尺寸生成圆角方块（圆角半径是绝对值，大房子不会变成枕头），同颜色合并成一个网格
// 其他道具（球、圆柱、圆锥）：同几何体同颜色合成一个 InstancedMesh
const rbCache = new Map();
function rbGeo(w, h, d) {
  const key = w.toFixed(2) + "|" + h.toFixed(2) + "|" + d.toFixed(2);
  let g = rbCache.get(key);
  if (!g) {
    const m = Math.min(w, h, d);
    g = roundBox(w, h, d, Math.min(0.22, m * 0.32), m > 0.6 ? 2 : 1);
    rbCache.set(key, g);
  }
  return g;
}
export function rbox(w, h, d, color, opts) {
  return new THREE.Mesh(rbGeo(w, h, d), mat(color, opts));
}
function mergeGeos(items) {
  let nv = 0, ni = 0;
  for (const it of items) { nv += it.g.attributes.position.count; ni += it.g.index.count; }
  const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), idx = new Uint32Array(ni);
  const v = new THREE.Vector3(), nm = new THREE.Matrix3();
  let ov = 0, oi = 0;
  for (const { g, m } of items) {
    const p = g.attributes.position, n = g.attributes.normal, ix = g.index;
    nm.getNormalMatrix(m);
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(m); pos.set([v.x, v.y, v.z], (ov + i) * 3);
      v.fromBufferAttribute(n, i).applyMatrix3(nm).normalize(); nor.set([v.x, v.y, v.z], (ov + i) * 3);
    }
    for (let i = 0; i < ix.count; i++) idx[oi + i] = ix.getX(i) + ov;
    ov += p.count; oi += ix.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  out.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  out.computeBoundingSphere();
  return out;
}
class Batch {
  constructor() { this.map = new Map(); this.boxes = new Map(); this.o = new THREE.Object3D(); }
  add(geo, color, x, y, z, sx, sy = sx, sz = sx, ry = 0, rx = 0, rz = 0, shadow = true) {
    const o = this.o;
    if (geo === "box") {
      const key = color + "|" + (shadow ? 1 : 0);
      let list = this.boxes.get(key);
      if (!list) this.boxes.set(key, (list = []));
      o.position.set(x, y, z); o.rotation.set(rx, ry, rz); o.scale.set(1, 1, 1); o.updateMatrix();
      list.push({ g: rbGeo(Math.abs(sx), Math.abs(sy), Math.abs(sz)), m: o.matrix.clone() });
      return;
    }
    const key = geo + "|" + color + "|" + (shadow ? 1 : 0);
    let list = this.map.get(key);
    if (!list) this.map.set(key, (list = []));
    o.position.set(x, y, z); o.rotation.set(rx, ry, rz); o.scale.set(sx, sy, sz); o.updateMatrix();
    list.push(o.matrix.clone());
  }
  build(parent, shadows) {
    for (const [key, list] of this.map) {
      const [geo, color, sh] = key.split("|");
      const im = new THREE.InstancedMesh(G[geo], mat(+color), list.length);
      list.forEach((m, i) => im.setMatrixAt(i, m));
      im.castShadow = shadows && sh === "1";
      im.receiveShadow = shadows;
      im.computeBoundingSphere();
      parent.add(im);
    }
    for (const [key, list] of this.boxes) {
      const [color, sh] = key.split("|");
      // 分块合并，单个网格不要太大（视锥裁剪还能起作用）
      for (let i = 0; i < list.length; i += 160) {
        const m = new THREE.Mesh(mergeGeos(list.slice(i, i + 160)), mat(+color));
        m.castShadow = shadows && sh === "1"; m.receiveShadow = shadows;
        parent.add(m);
      }
    }
  }
}

export function buildWorld(level, { seed = Date.now(), shadows = true } = {}) {
  const rnd = rngOf(seed);
  const R = (a, b) => a + rnd() * (b - a);
  const RI = (a, b) => Math.floor(R(a, b + 1));
  const pickOne = (arr) => arr[Math.floor(rnd() * arr.length)];
  const H = level.size, N = H * 2;
  const grid = new Uint8Array(N * N);
  const reserved = new Uint8Array(N * N);
  const surf = new Uint8Array(N * N);     // 小地图上的地面类型：1 道路 2 木板
  const group = new THREE.Group();
  const B = new Batch();
  const theme = level.theme;

  const ci = (x) => Math.floor(x + H);
  const cx = (i) => i - H + 0.5;
  const inB = (i, j) => i >= 0 && j >= 0 && i < N && j < N;
  const at = (x, z) => { const i = ci(x), j = ci(z); return inB(i, j) ? grid[j * N + i] : SOLID; };
  const setCell = (i, j, v) => { if (inB(i, j)) grid[j * N + i] = v; };
  function markCircle(x, z, r, v, arr = grid) {
    for (let j = ci(z - r); j <= ci(z + r); j++) for (let i = ci(x - r); i <= ci(x + r); i++) {
      if (!inB(i, j)) continue;
      const dx = cx(i) - x, dz = cx(j) - z;
      if (dx * dx + dz * dz <= r * r) arr[j * N + i] = v;
    }
  }
  function markRect(x0, z0, x1, z1, v, arr = grid) {
    for (let j = ci(z0); j <= ci(z1 - 0.001); j++) for (let i = ci(x0); i <= ci(x1 - 0.001); i++) if (inB(i, j)) arr[j * N + i] = v;
  }
  function markSeg(x0, z0, x1, z1, w, v, arr = grid) {
    const minx = Math.min(x0, x1) - w, maxx = Math.max(x0, x1) + w, minz = Math.min(z0, z1) - w, maxz = Math.max(z0, z1) + w;
    const dx = x1 - x0, dz = z1 - z0, L2 = dx * dx + dz * dz || 1;
    for (let j = ci(minz); j <= ci(maxz); j++) for (let i = ci(minx); i <= ci(maxx); i++) {
      if (!inB(i, j)) continue;
      const px = cx(i), pz = cx(j);
      const t = Math.max(0, Math.min(1, ((px - x0) * dx + (pz - z0) * dz) / L2));
      const ex = x0 + dx * t - px, ez = z0 + dz * t - pz;
      if (ex * ex + ez * ez <= (w / 2) * (w / 2)) arr[j * N + i] = v;
    }
  }
  // 圆形区域内全是可走格，并且没被道路 / 关键区域预留
  function canPlace(x, z, r, margin = 3) {
    if (Math.abs(x) > H - margin || Math.abs(z) > H - margin) return false;
    for (let j = ci(z - r); j <= ci(z + r); j++) for (let i = ci(x - r); i <= ci(x + r); i++) {
      if (!inB(i, j)) return false;
      const dx = cx(i) - x, dz = cx(j) - z;
      if (dx * dx + dz * dz > r * r) continue;
      if (grid[j * N + i] !== FREE || reserved[j * N + i]) return false;
    }
    return true;
  }
  function canRect(x0, z0, x1, z1, m = 1) {
    if (x0 - m < -H + 2 || z0 - m < -H + 2 || x1 + m > H - 2 || z1 + m > H - 2) return false;
    for (let j = ci(z0 - m); j <= ci(z1 + m - 0.001); j++) for (let i = ci(x0 - m); i <= ci(x1 + m - 0.001); i++) {
      if (!inB(i, j) || grid[j * N + i] !== FREE || reserved[j * N + i]) return false;
    }
    return true;
  }
  const cellPos = () => cx(RI(3, N - 4)); // 随机格子中心

  /* ---------- 关键点：出生点左下，Boss 右上，两个撤离点 ---------- */
  const k = H * 0.72;
  const spawn = { x: -k + R(-2, 2), z: k + R(-2, 2) };
  const boss = { x: k + R(-3, 1), z: -k + R(-1, 3) };
  const extracts = [{ x: -k + R(-2, 4), z: -k + R(-2, 4) }, { x: k + R(-4, 2), z: k + R(-4, 2) }];
  if (rnd() < 0.5) extracts.reverse();
  const snap = (p) => { p.x = Math.floor(p.x) + 0.5; p.z = Math.floor(p.z) + 0.5; };
  [spawn, boss, ...extracts].forEach(snap);

  // 外圈边界
  const border = (w) => { for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) if (i < w || j < w || i >= N - w || j >= N - w) grid[j * N + i] = SOLID; };

  /* ---------- 地面 ---------- */
  const groundMat = (c) => mat(c, { roughness: 0.8, envMapIntensity: 0.35 });
  function addGround(color, size = N + 40) {
    const g = new THREE.Mesh(new THREE.PlaneGeometry(size, size), groundMat(color));
    g.rotation.x = -Math.PI / 2; g.receiveShadow = shadows;
    group.add(g);
    return g;
  }
  function addPath(x0, z0, x1, z1, w, color, y = 0.015) {
    const dx = x1 - x0, dz = z1 - z0, L = Math.hypot(dx, dz);
    const m = rbox(w, 0.03, L + w, color, { roughness: 0.75, envMapIntensity: 0.35 });
    m.position.set((x0 + x1) / 2, y, (z0 + z1) / 2);
    m.rotation.y = Math.atan2(dx, dz); m.receiveShadow = shadows;
    group.add(m);
    const c = new THREE.Mesh(new THREE.CircleGeometry(w / 2, 16), mat(color));
    c.rotation.x = -Math.PI / 2; c.position.set(x1, y + 0.001, z1); c.receiveShadow = shadows; group.add(c);
  }
  // 道路：两点之间走一个折点，预留成不能放障碍物的通道，保证一定走得通
  const roads = [];
  function road(a, b, w = 3.2) {
    const mx = (a.x + b.x) / 2 + R(-H * 0.3, H * 0.3), mz = (a.z + b.z) / 2 + R(-H * 0.3, H * 0.3);
    const m = { x: Math.max(-H + 6, Math.min(H - 6, mx)), z: Math.max(-H + 6, Math.min(H - 6, mz)) };
    for (const [p, q] of [[a, m], [m, b]]) {
      markSeg(p.x, p.z, q.x, q.z, w + 0.8, 1, reserved);
      markSeg(p.x, p.z, q.x, q.z, w, 1, surf);
      roads.push([p, q, w]);
    }
  }
  const reserveKey = (r) => { markCircle(spawn.x, spawn.z, 6, 1, reserved); markCircle(boss.x, boss.z, r, 1, reserved); extracts.forEach((e) => markCircle(e.x, e.z, 4.5, 1, reserved)); };

  /* ---------- 常用道具 ---------- */
  const tree = (x, z, s = 1, leaf = 0x4f9e3a, leaf2 = 0x5fb548) => {
    B.add("cyl", 0x7a5232, x, 0.8 * s, z, 0.38 * s, 1.6 * s, 0.38 * s);
    B.add("sph", leaf, x, 2.1 * s, z, 2.4 * s, 2.0 * s, 2.4 * s, rnd() * 6);
    B.add("sph", leaf2, x + 0.2 * s, 3.0 * s, z - 0.1 * s, 1.6 * s, 1.4 * s, 1.6 * s, rnd() * 6);
    markCircle(x, z, 0.6, SOLID);
  };
  const pine = (x, z, s = 1, c = 0x3f8a4a) => {
    B.add("cyl", 0x6b4a2e, x, 0.5 * s, z, 0.3 * s, 1 * s, 0.3 * s);
    B.add("cone", c, x, 1.7 * s, z, 2.0 * s, 1.8 * s, 2.0 * s, rnd() * 6);
    B.add("cone", c, x, 2.7 * s, z, 1.5 * s, 1.5 * s, 1.5 * s, rnd() * 6);
    markCircle(x, z, 0.6, SOLID);
  };
  const rock = (x, z, s, c = 0x9a9aa2) => { B.add("sph", c, x, 0.3 * s, z, 1.6 * s, 1.1 * s, 1.4 * s, rnd() * 6); markCircle(x, z, 0.75 * s, SOLID); };
  const boxOb = (x0, z0, x1, z1, h, c, y0 = 0) => { B.add("box", c, (x0 + x1) / 2, y0 + h / 2, (z0 + z1) / 2, x1 - x0, h, z1 - z0); markRect(x0, z0, x1, z1, SOLID); };
  const barrel = (x, z, c = 0xb5562c) => { B.add("cyl", c, x, 0.55, z, 0.8, 1.1, 0.8); B.add("cyl", 0x5c3a22, x, 0.8, z, 0.84, 0.08, 0.84); markCircle(x, z, 0.5, SOLID); };
  const crateOb = (x, z, s = 1) => { B.add("box", 0xb98a4f, x, 0.5 * s, z, 0.95 * s, 1 * s, 0.95 * s, RI(0, 3) * 0.2); B.add("box", 0x8a6236, x, 0.5 * s, z, 1.0 * s, 0.14, 1.0 * s); markCircle(x, z, 0.5 * s + 0.1, SOLID); };
  const bush = (x, z, s = 1, c = 0x4c9a3c) => B.add("sph", c, x, 0.35 * s, z, 1.3 * s, 0.9 * s, 1.3 * s, rnd() * 6);
  const flower = (x, z) => { const c = pickOne([0xff6b8a, 0xffd23a, 0xffffff, 0xb57bff, 0xff9a4a]); B.add("sph", c, x, 0.18, z, 0.22, 0.22, 0.22, 0, 0, 0, false); B.add("cyl", 0x3f8a3a, x, 0.08, z, 0.04, 0.16, 0.04, 0, 0, 0, false); };

  let water = null, clouds = [];
  const waterUniform = { value: 0 };
  function addWater(color, y = -0.35) {
    const geo = new THREE.PlaneGeometry(N + 120, N + 120, 70, 70);
    const m = new THREE.MeshStandardMaterial({ color, roughness: 0.12, metalness: 0, envMapIntensity: 1.1, transparent: true, opacity: 0.9 });
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uT = waterUniform;
      sh.vertexShader = "uniform float uT;\n" + sh.vertexShader.replace("#include <begin_vertex>",
        "#include <begin_vertex>\n transformed.z += sin(position.x*0.35+uT*1.3)*0.12 + cos(position.y*0.4+uT*1.1)*0.1;");
    };
    water = new THREE.Mesh(geo, m);
    water.rotation.x = -Math.PI / 2; water.position.y = y; water.receiveShadow = false;
    group.add(water);
  }

  /* ================= 各主题 ================= */
  let bossFloor = 0x9aa0a8;
  if (theme === "park") {
    addGround(level.ground);
    border(2);
    reserveKey(12);
    road(spawn, boss); road(spawn, extracts[0]); road(spawn, extracts[1]);
    // 草地斑块
    for (let i = 0; i < 70; i++) { const s = R(2, 6); const m = new THREE.Mesh(new THREE.CircleGeometry(s, 10), mat(level.ground2)); m.rotation.x = -Math.PI / 2; m.position.set(R(-H, H), 0.006, R(-H, H)); m.receiveShadow = shadows; group.add(m); }
    // 池塘
    for (let n = 0, t = 0; n < 3 && t < 200; t++) {
      const r = R(4, 7.5), x = R(-H + 10, H - 10), z = R(-H + 10, H - 10);
      if (!canPlace(x, z, r + 1.5)) continue;
      markCircle(x, z, r, PIT);
      const m = new THREE.Mesh(new THREE.CircleGeometry(r + 0.4, 28), mat(0x5fc0f0, { roughness: 0.1, envMapIntensity: 1.1 }));
      m.rotation.x = -Math.PI / 2; m.position.set(x, 0.03, z); group.add(m);
      const m2 = new THREE.Mesh(new THREE.RingGeometry(r + 0.3, r + 0.9, 28), mat(0xb9b3a4)); m2.rotation.x = -Math.PI / 2; m2.position.set(x, 0.05, z); group.add(m2);
      for (let i = 0; i < 5; i++) { const a = R(0, 6.3), d = R(0, r * 0.7); B.add("cyl", 0x5fbf5a, x + Math.cos(a) * d, 0.06, z + Math.sin(a) * d, 0.9, 0.03, 0.9, 0, 0, 0, false); }
      n++;
    }
    // 绿篱掩体
    for (let n = 0, t = 0; n < 20 && t < 400; t++) {
      const L = RI(3, 7), horiz = rnd() < 0.5, x = Math.round(R(-H + 6, H - 6)), z = Math.round(R(-H + 6, H - 6));
      const [x0, z0, x1, z1] = horiz ? [x, z, x + L, z + 1] : [x, z, x + 1, z + L];
      if (!canRect(x0, z0, x1, z1, 1)) continue;
      boxOb(x0, z0, x1, z1, 1.2, 0x3d8a35); n++;
    }
    // 长椅、路灯、垃圾桶
    for (let n = 0, t = 0; n < 14 && t < 300; t++) {
      const x = Math.round(R(-H + 5, H - 5)), z = Math.round(R(-H + 5, H - 5));
      if (!canRect(x, z, x + 2, z + 1, 1)) continue;
      B.add("box", 0xa86a3a, x + 1, 0.45, z + 0.5, 2, 0.12, 0.8); B.add("box", 0xa86a3a, x + 1, 0.8, z + 0.9, 2, 0.5, 0.1);
      B.add("box", 0x3a3a44, x + 0.2, 0.22, z + 0.5, 0.1, 0.45, 0.7); B.add("box", 0x3a3a44, x + 1.8, 0.22, z + 0.5, 0.1, 0.45, 0.7);
      markRect(x, z, x + 2, z + 1, SOLID); n++;
    }
    for (let n = 0, t = 0; n < 22 && t < 300; t++) {
      const x = cellPos(), z = cellPos();
      if (!canPlace(x, z, 1.2)) continue;
      if (n % 2) { B.add("cyl", 0x3a3f4a, x, 1.4, z, 0.14, 2.8, 0.14); B.add("sph", 0xfff4c2, x, 2.9, z, 0.45, 0.45, 0.45); }
      else { B.add("cyl", 0x4a8a5a, x, 0.45, z, 0.7, 0.9, 0.7); B.add("cyl", 0x3a6a46, x, 0.92, z, 0.76, 0.06, 0.76); }
      markCircle(x, z, 0.5, SOLID); n++;
    }
    // 树
    for (let n = 0, t = 0; n < 130 && t < 1500; t++) {
      const x = cellPos(), z = cellPos();
      if (!canPlace(x, z, 1.6)) continue;
      if (rnd() < 0.3) pine(x, z, R(0.9, 1.3)); else tree(x, z, R(0.85, 1.25), pickOne([0x4f9e3a, 0x5aa83c, 0x6db644]), pickOne([0x6cbf4c, 0x7fcc55]));
      n++;
    }
    for (let i = 0; i < 90; i++) { const x = R(-H + 3, H - 3), z = R(-H + 3, H - 3); if (at(x, z) === FREE) bush(x, z, R(0.7, 1.3), pickOne([0x4c9a3c, 0x58a845, 0x3f8a34])); }
    for (let i = 0; i < 160; i++) { const x = R(-H + 3, H - 3), z = R(-H + 3, H - 3); if (at(x, z) === FREE) flower(x, z); }
    // 外圈绿篱
    for (let i = -H; i < H; i += 2) for (const [x, z] of [[i + 1, -H + 1], [i + 1, H - 1], [-H + 1, i + 1], [H - 1, i + 1]]) B.add("box", 0x2f7a2f, x, 1.1, z, 2.05, 2.2, 2.05);
    for (let i = 0; i < 40; i++) { const a = rnd() * 6.3, d = H + R(4, 18); tree(Math.cos(a) * d, Math.sin(a) * d, R(1, 1.5)); }
    for (const [p, q, w] of roads) addPath(p.x, p.z, q.x, q.z, w, 0xe2cf9b);
    // Boss 广场：喷泉
    const plaza = new THREE.Mesh(new THREE.CircleGeometry(11, 32), mat(0xd8d2c4)); plaza.rotation.x = -Math.PI / 2; plaza.position.set(boss.x, 0.02, boss.z); plaza.receiveShadow = shadows; group.add(plaza);
    for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2 + Math.PI / 4, x = Math.floor(boss.x + Math.cos(a) * 7) + 0.5, z = Math.floor(boss.z + Math.sin(a) * 7) + 0.5; B.add("cyl", 0xe8e2d4, x, 1, z, 0.9, 2, 0.9); B.add("box", 0xd0c8b6, x, 2.05, z, 1.2, 0.15, 1.2); markCircle(x, z, 0.6, SOLID); }
    bossFloor = 0xd8d2c4;
  } else if (theme === "town") {
    addGround(level.ground);
    border(2);
    reserveKey(12);
    road(spawn, boss, 4); road(spawn, extracts[0]); road(spawn, extracts[1]); road(extracts[0], extracts[1], 3);
    for (let i = 0; i < 50; i++) { const s = R(2, 7); const m = new THREE.Mesh(new THREE.CircleGeometry(s, 9), mat(level.ground2)); m.rotation.x = -Math.PI / 2; m.position.set(R(-H, H), 0.006, R(-H, H)); m.receiveShadow = shadows; group.add(m); }
    // 西部木屋：带高高的假门脸
    const woods = [0xa8683a, 0x8f5530, 0xc28a52, 0x9a7048, 0xb5603a];
    for (let n = 0, t = 0; n < 16 && t < 500; t++) {
      const w = RI(5, 8), d = RI(5, 7), x = Math.round(R(-H + 4, H - 12)), z = Math.round(R(-H + 4, H - 12));
      if (!canRect(x, z, x + w, z + d, 2)) continue;
      const c = pickOne(woods), h = R(2.6, 3.4);
      boxOb(x, z, x + w, z + d, h, c);
      B.add("box", 0x6b4428, x + w / 2, h + 0.12, z + d / 2, w + 0.5, 0.25, d + 0.5);
      B.add("box", c, x + w / 2, h + 0.7, z + d - 0.1, w, 1.4, 0.2);                       // 门脸
      B.add("box", 0xf2e2c0, x + w / 2, h + 0.7, z + d + 0.01, w * 0.6, 0.5, 0.05, 0, 0, 0, false); // 招牌
      B.add("box", 0x3b2616, x + w / 2, 0.9, z + d + 0.01, 1.0, 1.8, 0.05, 0, 0, 0, false);  // 门
      for (const fx of [0.22, 0.78]) B.add("box", 0x2e3a4a, x + w * fx, 1.7, z + d + 0.01, 0.8, 0.7, 0.05, 0, 0, 0, false);
      B.add("box", 0x7a5232, x + w / 2, 2.0, z + d + 0.6, w, 0.1, 1.2, 0, 0, 0, true);       // 雨棚
      n++;
    }
    // 水塔
    for (let n = 0, t = 0; n < 2 && t < 100; t++) {
      const x = cellPos(), z = cellPos();
      if (!canPlace(x, z, 2.5)) continue;
      for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { B.add("box", 0x6b4428, x + dx, 2, z + dz, 0.2, 4, 0.2); markCircle(x + dx, z + dz, 0.4, SOLID); }
      B.add("cyl", 0x9a6a3e, x, 5, z, 3.2, 2.2, 3.2); B.add("cone", 0x6b4428, x, 6.6, z, 3.6, 1.0, 3.6); n++;
    }
    // 木箱堆、木桶、仙人掌、石头、栅栏
    for (let n = 0, t = 0; n < 18 && t < 400; t++) {
      const x = Math.round(R(-H + 4, H - 4)), z = Math.round(R(-H + 4, H - 4));
      if (!canRect(x, z, x + 2, z + 2, 1)) continue;
      crateOb(x + 0.5, z + 0.5); crateOb(x + 1.5, z + 0.5); crateOb(x + 0.5, z + 1.5);
      if (rnd() < 0.6) B.add("box", 0xb98a4f, x + 1, 1.5, z + 1, 0.95, 1, 0.95, 0.3);
      markRect(x, z, x + 2, z + 2, SOLID); n++;
    }
    for (let n = 0, t = 0; n < 30 && t < 400; t++) { const x = cellPos(), z = cellPos(); if (!canPlace(x, z, 1.2)) continue; barrel(x, z, pickOne([0xb5562c, 0x8a5a33, 0x6b7a3a])); n++; }
    for (let n = 0, t = 0; n < 45 && t < 600; t++) {
      const x = cellPos(), z = cellPos(); if (!canPlace(x, z, 1.4)) continue;
      const s = R(0.8, 1.3);
      B.add("cyl", 0x4f9a4a, x, 1.0 * s, z, 0.5 * s, 2 * s, 0.5 * s); B.add("sph", 0x4f9a4a, x, 2 * s, z, 0.5 * s, 0.5 * s, 0.5 * s);
      B.add("cyl", 0x4f9a4a, x + 0.45 * s, 1.2 * s, z, 0.3 * s, 0.8 * s, 0.3 * s); B.add("cyl", 0x4f9a4a, x - 0.4 * s, 1.0 * s, z, 0.28 * s, 0.6 * s, 0.28 * s);
      markCircle(x, z, 0.5, SOLID); n++;
    }
    for (let n = 0, t = 0; n < 24 && t < 400; t++) { const x = cellPos(), z = cellPos(), s = R(1, 1.8); if (!canPlace(x, z, s + 0.6)) continue; rock(x, z, s, pickOne([0xc4a27a, 0xb08e68, 0xa88660])); n++; }
    for (let n = 0, t = 0; n < 14 && t < 400; t++) {
      const L = RI(4, 8), horiz = rnd() < 0.5, x = Math.round(R(-H + 6, H - 6)), z = Math.round(R(-H + 6, H - 6));
      const [x0, z0, x1, z1] = horiz ? [x, z, x + L, z + 1] : [x, z, x + 1, z + L];
      if (!canRect(x0, z0, x1, z1, 1)) continue;
      B.add("box", 0x8f6a44, (x0 + x1) / 2, 0.55, (z0 + z1) / 2, horiz ? L : 0.15, 0.15, horiz ? 0.15 : L);
      B.add("box", 0x8f6a44, (x0 + x1) / 2, 0.95, (z0 + z1) / 2, horiz ? L : 0.15, 0.15, horiz ? 0.15 : L);
      for (let i = 0; i <= L; i++) B.add("box", 0x7a5232, horiz ? x0 + i : x0 + 0.5, 0.6, horiz ? z0 + 0.5 : z0 + i, 0.2, 1.2, 0.2);
      markRect(x0, z0, x1, z1, SOLID); n++;
    }
    for (let i = 0; i < 40; i++) { const x = R(-H + 3, H - 3), z = R(-H + 3, H - 3); if (at(x, z) === FREE) B.add("sph", 0xa88a58, x, 0.3, z, 0.6, 0.5, 0.6, rnd() * 6, 0, 0, false); }
    // 外圈峡谷
    for (let i = -H; i < H; i += 3) for (const [x, z] of [[i + 1.5, -H], [i + 1.5, H], [-H, i + 1.5], [H, i + 1.5]]) B.add("sph", pickOne([0xb57a4e, 0xa86c44, 0xc28a58]), x, R(1, 2.5), z, R(5, 7), R(4, 7), R(5, 7), rnd() * 6);
    for (const [p, q, w] of roads) addPath(p.x, p.z, q.x, q.z, w, 0xc99c62);
    const plaza = new THREE.Mesh(new THREE.CircleGeometry(11, 32), mat(0xc99c62)); plaza.rotation.x = -Math.PI / 2; plaza.position.set(boss.x, 0.02, boss.z); plaza.receiveShadow = shadows; group.add(plaza);
    for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2, x = Math.floor(boss.x + Math.cos(a) * 7.5) + 0.5, z = Math.floor(boss.z + Math.sin(a) * 7.5) + 0.5; if (i % 2) barrel(x, z); else { crateOb(x, z); } }
    bossFloor = 0xc99c62;
  } else if (theme === "harbor") {
    // 西边陆地、东边海面；海上有码头平台，用栈桥连起来
    addWater(level.water);
    grid.fill(PIT);
    const xs = Math.round(-H * 0.05);
    markRect(-H, -H, xs, H, FREE);
    border(2);
    // Boss 平台、撤离平台、中间平台
    boss.x = Math.floor(H * 0.68) + 0.5; boss.z = Math.floor(-H * 0.62) + 0.5;
    const sea = extracts.find((e) => e.x > 0) || extracts[1];
    sea.x = Math.floor(H * 0.62) + 0.5; sea.z = Math.floor(H * 0.55) + 0.5;
    const land = extracts.find((e) => e !== sea); land.x = Math.min(land.x, xs - 6); land.x = Math.floor(land.x) + 0.5;
    const mid = { x: Math.floor(H * 0.56) + 0.5, z: Math.floor(R(-6, 6)) + 0.5 };
    const plats = [[boss, 11, 0x8a8f99], [sea, 6, 0x9a7a52], [mid, 7, 0x8a8f99]];
    for (const [p, r] of plats) markRect(Math.floor(p.x - r), Math.floor(p.z - r), Math.ceil(p.x + r), Math.ceil(p.z + r), FREE);
    const piers = [
      [xs - 1, Math.floor(boss.z) - 1, Math.ceil(boss.x - 11), Math.floor(boss.z) + 2],
      [xs - 1, Math.floor(sea.z) - 1, Math.ceil(sea.x - 6), Math.floor(sea.z) + 2],
      [Math.floor(mid.x) - 1, Math.ceil(boss.z + 11), Math.floor(mid.x) + 2, Math.floor(mid.z - 7)],
      [Math.floor(mid.x) - 1, Math.ceil(mid.z + 7), Math.floor(mid.x) + 2, Math.floor(sea.z - 6)],
      [xs - 1, Math.floor(mid.z) - 1, Math.floor(mid.x - 7), Math.floor(mid.z) + 2],
    ];
    for (const [x0, z0, x1, z1] of piers) if (x1 > x0 && z1 > z0) { markRect(x0, z0, x1, z1, FREE); markRect(x0, z0, x1, z1, 2, surf); }
    // 地面模型
    const landM = rbox(xs + H + 30, 1.2, N + 60, level.ground, { roughness: 0.8, envMapIntensity: 0.35 }); landM.position.set((xs - H - 30) / 2, -0.6, 0); landM.receiveShadow = shadows; group.add(landM);
    const edge = rbox(0.5, 1.25, N + 60, 0x7a7f88); edge.position.set(xs - 0.25, -0.55, 0); group.add(edge);
    for (const [p, r, c] of plats) {
      const m = rbox(r * 2 + 1, 1, r * 2 + 1, c); m.position.set(p.x, -0.5, p.z); m.receiveShadow = shadows; group.add(m);
      for (const [dx, dz] of [[-r, -r], [r, -r], [-r, r], [r, r]]) B.add("cyl", 0x5a4a3a, p.x + dx, -0.8, p.z + dz, 0.7, 1.6, 0.7);
    }
    for (const [x0, z0, x1, z1] of piers) {
      if (x1 <= x0 || z1 <= z0) continue;
      const m = rbox(x1 - x0, 0.3, z1 - z0, 0x9a7448); m.position.set((x0 + x1) / 2, -0.15, (z0 + z1) / 2); m.receiveShadow = shadows; group.add(m);
      const horiz = x1 - x0 > z1 - z0, L = horiz ? x1 - x0 : z1 - z0;
      for (let i = 0; i < L; i += 3) for (const s of [0, 1]) {
        const px = horiz ? x0 + i : s ? x1 : x0, pz = horiz ? (s ? z1 : z0) : z0 + i;
        B.add("cyl", 0x6b4a2e, px, -0.4, pz, 0.3, 1.2, 0.3);
      }
    }
    reserveKey(10);
    markRect(xs - 2, -H, xs + 1, H, 1, reserved);
    road(spawn, land, 3.4);
    road(spawn, { x: xs - 3, z: boss.z }, 3.4); road(spawn, { x: xs - 3, z: sea.z }, 3.4); road(spawn, { x: xs - 3, z: mid.z }, 3);
    // 集装箱
    const cc = [0xd9483b, 0x3b7fd9, 0x3fae5a, 0xe6a33a, 0x7a4fd1, 0x2fb5b5];
    const container = (x0, z0, horiz, c, stack) => {
      const [x1, z1] = horiz ? [x0 + 6, z0 + 2] : [x0 + 2, z0 + 6];
      if (!canRect(x0, z0, x1, z1, 1)) return false;
      boxOb(x0, z0, x1, z1, 2.4, c);
      for (let i = 0; i < 6; i++) B.add("box", shade(c, 0.78), horiz ? x0 + 0.5 + i : x0 + 1, 1.2, horiz ? z0 + 1 : z0 + 0.5 + i, horiz ? 0.12 : 2.06, 2.1, horiz ? 2.06 : 0.12, 0, 0, 0, false);
      if (stack) B.add("box", pickOne(cc), (x0 + x1) / 2, 3.6, (z0 + z1) / 2, x1 - x0, 2.4, z1 - z0);
      return true;
    };
    for (let n = 0, t = 0; n < 22 && t < 500; t++) if (container(Math.round(R(-H + 4, xs - 8)), Math.round(R(-H + 4, H - 8)), rnd() < 0.5, pickOne(cc), rnd() < 0.4)) n++;
    for (let n = 0, t = 0; n < 6 && t < 200; t++) { const [p, r] = plats[RI(0, 2)]; if (p === boss) continue; if (container(Math.round(p.x + R(-r + 1, r - 7)), Math.round(p.z + R(-r + 1, r - 3)), true, pickOne(cc), false)) n++; }
    // 仓库
    for (let n = 0, t = 0; n < 3 && t < 200; t++) {
      const w = RI(8, 11), d = RI(6, 8), x = Math.round(R(-H + 4, xs - w - 4)), z = Math.round(R(-H + 4, H - d - 4));
      if (!canRect(x, z, x + w, z + d, 2)) continue;
      boxOb(x, z, x + w, z + d, 4, 0xb8bcc4);
      B.add("box", 0x6c7480, x + w / 2, 4.2, z + d / 2, w + 0.4, 0.4, d + 0.4);
      B.add("box", 0x50565f, x + w / 2, 1.6, z + d + 0.01, w * 0.5, 3.2, 0.05, 0, 0, 0, false);
      n++;
    }
    // 吊车
    for (let n = 0, t = 0; n < 2 && t < 100; t++) {
      const x = xs - 3.5, z = cellPos();
      if (!canPlace(x, z, 2)) continue;
      B.add("box", 0xe6a33a, x, 4, z, 0.6, 8, 0.6); B.add("box", 0xe6a33a, x + 3, 8, z, 8, 0.5, 0.5); B.add("box", 0x3a3a44, x + 6.5, 6, z, 0.05, 4, 0.05);
      markCircle(x, z, 0.6, SOLID); n++;
    }
    for (let n = 0, t = 0; n < 26 && t < 400; t++) { const x = cellPos(), z = cellPos(); if (!canPlace(x, z, 1.2)) continue; if (rnd() < 0.5) barrel(x, z, pickOne([0x3b7fd9, 0xd9483b, 0x3a3a44])); else crateOb(x, z); n++; }
    for (let i = 0; i < 30; i++) { const z = R(-H + 3, H - 3); if (at(xs - 0.5, z) === FREE && !reserved[(ci(z)) * N + ci(xs - 0.5)]) B.add("cyl", 0x3a3a44, xs - 0.5, 0.3, z, 0.4, 0.6, 0.4); }
    for (const [p, q, w] of roads) addPath(p.x, p.z, q.x, q.z, w, 0xb9ad90);
    // 海上的小船（装饰）
    for (let i = 0; i < 9; i++) {
      const x = R(xs + 4, H + 20), z = R(-H - 10, H + 10);
      if (at(x, z) !== PIT || at(x + 3, z) !== PIT || at(x - 3, z) !== PIT) continue;
      const g = new THREE.Group(); g.position.set(x, -0.3, z); g.rotation.y = R(0, 6.3);
      const hull = rbox(1.8, 0.7, 4.5, pickOne([0xffffff, 0xd9483b, 0x3b7fd9])); hull.position.y = 0.2; g.add(hull);
      const cab = rbox(1.3, 1, 1.4, 0xf2f2f2); cab.position.set(0, 1, -0.5); g.add(cab);
      g.userData.bob = R(0, 6); clouds.push(g); group.add(g);
    }
    bossFloor = 0x8a8f99;
  } else {
    // 云端浮岛
    grid.fill(PIT);
    const nodes = [];
    const M = 4, step = (N - 16) / (M - 1);
    for (let j = 0; j < M; j++) for (let i = 0; i < M; i++) nodes.push({ x: -H + 8 + i * step + R(-4, 4), z: -H + 8 + j * step + R(-4, 4), r: R(6, 9) });
    const nearest = (p) => nodes.reduce((b, n) => (Math.hypot(n.x - p.x, n.z - p.z) < Math.hypot(b.x - p.x, b.z - p.z) ? n : b));
    const kS = nearest(spawn), kB = nearest(boss), kE = extracts.map(nearest);
    kB.r = 13; kS.r = 8;
    const key = new Set([kS, kB, ...kE]);
    // 随机去掉 3 个非关键岛
    for (let n = 0; n < 3;) { const i = RI(0, nodes.length - 1); if (!key.has(nodes[i])) { nodes.splice(i, 1); n++; } }
    // 关键岛的中心就是关键点
    for (const [p, n] of [[spawn, kS], [boss, kB], ...extracts.map((e, i) => [e, kE[i]])]) { n.x = p.x; n.z = p.z; }
    // 最小生成树 + 几条额外的桥
    const edges = [];
    for (let a = 0; a < nodes.length; a++) for (let b = a + 1; b < nodes.length; b++) edges.push([Math.hypot(nodes[a].x - nodes[b].x, nodes[a].z - nodes[b].z), a, b]);
    edges.sort((p, q) => p[0] - q[0]);
    const par = nodes.map((_, i) => i), find = (i) => (par[i] === i ? i : (par[i] = find(par[i])));
    const bridges = [];
    for (const [d, a, b] of edges) { if (find(a) !== find(b)) { par[find(a)] = find(b); bridges.push([a, b]); } else if (d < step * 1.2 && rnd() < 0.25) bridges.push([a, b]); }
    for (const n of nodes) markCircle(n.x, n.z, n.r, FREE);
    for (const [a, b] of bridges) {
      const p = nodes[a], q = nodes[b];
      markSeg(p.x, p.z, q.x, q.z, 3, FREE);
      // 桥面在两个岛之间那一段
      const dx = q.x - p.x, dz = q.z - p.z, L = Math.hypot(dx, dz), ux = dx / L, uz = dz / L;
      const s0 = p.r - 0.5, s1 = L - q.r + 0.5;
      if (s1 <= s0) continue;
      markSeg(p.x + ux * s0, p.z + uz * s0, p.x + ux * s1, p.z + uz * s1, 3, 2, surf);
      const mx = p.x + ux * (s0 + s1) / 2, mz = p.z + uz * (s0 + s1) / 2, ry = Math.atan2(dx, dz);
      B.add("box", 0xa8784a, mx, -0.12, mz, 3, 0.24, s1 - s0, ry);
      for (let i = 0; i <= (s1 - s0); i += 1.2) {
        const bx = p.x + ux * (s0 + i), bz = p.z + uz * (s0 + i);
        B.add("box", 0x8a5f38, bx, -0.06, bz, 3.1, 0.06, 0.25, ry, 0, 0, false);
      }
      for (const s of [1, -1]) {
        B.add("box", 0xe8d8b0, mx + uz * 1.45 * s, 0.7, mz - ux * 1.45 * s, 0.08, 0.08, s1 - s0, ry, 0, 0, false);
        for (let i = 0; i <= (s1 - s0); i += 2.5) B.add("cyl", 0x7a5232, p.x + ux * (s0 + i) + uz * 1.45 * s, 0.35, p.z + uz * (s0 + i) - ux * 1.45 * s, 0.14, 0.8, 0.14);
      }
    }
    for (const n of nodes) {
      const top = new THREE.Mesh(new THREE.CylinderGeometry(n.r + 0.4, n.r + 0.2, 0.7, 40), mat(n === kB ? 0xb8c0d8 : level.ground)); top.position.set(n.x, -0.35, n.z); top.receiveShadow = shadows; group.add(top);
      const dirt = new THREE.Mesh(new THREE.CylinderGeometry(n.r + 0.2, n.r * 0.85, 1.4, 40), mat(0x9a6a44)); dirt.position.set(n.x, -1.4, n.z); group.add(dirt);
      const cone = new THREE.Mesh(new THREE.ConeGeometry(n.r * 0.85, n.r * 1.3, 24), mat(0x8a7f9a)); cone.rotation.x = Math.PI; cone.position.set(n.x, -2.1 - n.r * 0.65, n.z); group.add(cone);
    }
    border(2);
    reserveKey(12);
    for (const [a, b] of bridges) markSeg(nodes[a].x, nodes[a].z, nodes[b].x, nodes[b].z, 3.6, 1, reserved);
    // 岛上的东西：树、水晶、断柱、石头
    for (let n = 0, t = 0; n < 70 && t < 1500; t++) {
      const x = cellPos(), z = cellPos();
      if (!canPlace(x, z, 1.6)) continue;
      const r = rnd();
      if (r < 0.45) tree(x, z, R(0.8, 1.1), pickOne([0xff9ec7, 0xffc2e0, 0x9be7ff]), pickOne([0xffd6ea, 0xc8f2ff]));
      else if (r < 0.7) { const c = pickOne([0x8be9ff, 0xc59bff, 0xff9be6]); B.add("cone4", c, x, 1.0, z, 0.9, 2.2, 0.9, rnd()); B.add("cone4", c, x + 0.4, 0.6, z + 0.2, 0.5, 1.2, 0.5, rnd(), 0, 0.3); markCircle(x, z, 0.6, SOLID); }
      else if (r < 0.88) { const h = R(1.5, 3.5); B.add("cyl6", 0xe8e4f2, x, h / 2, z, 0.9, h, 0.9); B.add("box", 0xd6d0e6, x, h + 0.1, z, 1.2, 0.2, 1.2); markCircle(x, z, 0.6, SOLID); }
      else rock(x, z, R(1, 1.5), 0xb3aec4);
      n++;
    }
    for (let n = 0, t = 0; n < 16 && t < 400; t++) { const x = cellPos(), z = cellPos(); if (!canPlace(x, z, 1.3)) continue; crateOb(x, z); n++; }
    for (let i = 0; i < 90; i++) { const x = R(-H + 3, H - 3), z = R(-H + 3, H - 3); if (at(x, z) === FREE && !reserved[ci(z) * N + ci(x)]) flower(x, z); }
    // 云海
    for (let i = 0; i < 60; i++) {
      const c = new THREE.Mesh(G.ball, mat(pickOne([0xffffff, 0xf4f6ff, 0xeef0ff]), { basic: true, transparent: true, opacity: 0.82, depthWrite: false })); const s = R(6, 16);
      c.scale.set(s * 1.6, s * 0.6, s); c.position.set(R(-H - 30, H + 30), R(-34, -16), R(-H - 30, H + 30));
      c.userData.drift = R(0.4, 1.2); clouds.push(c); group.add(c);
    }
    for (let i = 0; i < 10; i++) { const r = R(1, 3); const m = new THREE.Mesh(G.sph, mat(0x9a8fb0)); m.scale.set(r, r * 0.8, r); m.position.set(R(-H, H), R(-6, -3), R(-H, H)); if (at(m.position.x, m.position.z) === PIT) { m.userData.bob = R(0, 6); clouds.push(m); group.add(m); } }
    bossFloor = 0xb8c0d8;
  }

  /* ---------- 可达性：从出生点 BFS，只在走得到的地方刷怪和放箱子 ---------- */
  const reach = new Int32Array(N * N).fill(-1);
  function bfsReach() {
    reach.fill(-1);
    const q = new Int32Array(N * N);
    let h = 0, t = 0;
    const s = ci(spawn.z) * N + ci(spawn.x);
    grid[s] = FREE;
    reach[s] = 0; q[t++] = s;
    while (h < t) {
      const c = q[h++], i = c % N, j = (c / N) | 0;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const ni = i + di, nj = j + dj;
        if (!inB(ni, nj)) continue;
        const n = nj * N + ni;
        if (reach[n] >= 0 || grid[n] !== FREE) continue;
        reach[n] = reach[c] + 1; q[t++] = n;
      }
    }
  }
  bfsReach();
  // 保险：关键点走不到就挖一条路（理论上道路预留已经保证了）
  for (const p of [boss, ...extracts]) {
    if (reach[ci(p.z) * N + ci(p.x)] < 0) { markSeg(spawn.x, spawn.z, p.x, p.z, 3, FREE); bfsReach(); }
  }
  const reachable = (x, z) => { const i = ci(x), j = ci(z); return inB(i, j) && reach[j * N + i] >= 0; };
  const distFromSpawn = (x, z) => Math.hypot(x - spawn.x, z - spawn.z);

  /* ---------- 营地和箱子 ---------- */
  const camps = [];
  const crates = [];
  const nCamps = Math.round(N * N / 900); // 100x100 的图约 11 个营地
  for (let t = 0; t < 3000 && camps.length < nCamps; t++) {
    const x = cellPos(), z = cellPos();
    if (!reachable(x, z) || distFromSpawn(x, z) < 18 || Math.hypot(x - boss.x, z - boss.z) < 15) continue;
    if (camps.some((c) => Math.hypot(c.x - x, c.z - z) < 13)) continue;
    if (extracts.some((e) => Math.hypot(e.x - x, e.z - z) < 8)) continue;
    const far = distFromSpawn(x, z) / (H * 2.2);
    camps.push({ x, z, tier: Math.min(3, Math.floor(far * 4)) });
  }
  const crateAt = (x, z, kind) => {
    if (!reachable(x, z) || reserved[ci(z) * N + ci(x)]) return false;
    // 周围 8 格必须可走，箱子不会堵死窄路
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) if (at(x + di, z + dj) !== FREE) return false;
    if (crates.some((c) => Math.hypot(c.x - x, c.z - z) < 2.5)) return false;
    setCell(ci(x), ci(z), SOLID);
    crates.push({ x, z, kind });
    return true;
  };
  for (const c of camps) {
    let n = 0;
    for (let t = 0; t < 40 && n < (c.tier >= 2 ? 2 : 1); t++) if (crateAt(Math.floor(c.x + R(-4, 4)) + 0.5, Math.floor(c.z + R(-4, 4)) + 0.5, c.tier >= 3 || (c.tier >= 2 && rnd() < 0.4) ? "rare" : rnd() < 0.4 ? "supply" : "box")) n++;
  }
  for (let t = 0, n = 0; t < 600 && n < 10; t++) {
    const x = cellPos(), z = cellPos();
    if (distFromSpawn(x, z) < 10) continue;
    if (crateAt(x, z, rnd() < 0.35 ? "supply" : "box")) n++;
  }
  // 出生点旁边一个补给箱
  for (let t = 0; t < 60; t++) if (crateAt(Math.floor(spawn.x + R(-4, 4)) + 0.5, Math.floor(spawn.z + R(-4, 4)) + 0.5, "supply")) break;

  // Boss 区域的地板颜色（小地图用）
  B.build(group, shadows);

  /* ---------- 撤离点光柱 ---------- */
  const extractFx = extracts.map((e) => {
    const g = new THREE.Group(); g.position.set(e.x, 0, e.z);
    const ring = new THREE.Mesh(new THREE.RingGeometry(2.6, 3, 40), new THREE.MeshBasicMaterial({ color: 0x5cff9a, transparent: true, opacity: 0.85, side: THREE.DoubleSide }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.06; g.add(ring);
    const disc = new THREE.Mesh(new THREE.CircleGeometry(2.6, 40), new THREE.MeshBasicMaterial({ color: 0x5cff9a, transparent: true, opacity: 0.18 }));
    disc.rotation.x = -Math.PI / 2; disc.position.y = 0.05; g.add(disc);
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 2.8, 14, 24, 1, true), new THREE.MeshBasicMaterial({ color: 0x5cff9a, transparent: true, opacity: 0.12, side: THREE.DoubleSide, depthWrite: false }));
    beam.position.y = 7; g.add(beam);
    const flag = new THREE.Group(); flag.position.set(2.2, 0, -1.6);
    const pole = new THREE.Mesh(G.cyl, mat(0xe8e8e8)); pole.scale.set(0.1, 3.4, 0.1); pole.position.y = 1.7; flag.add(pole);
    const cloth = new THREE.Mesh(G.box, mat(0x3fdc7a)); cloth.scale.set(1.1, 0.7, 0.04); cloth.position.set(0.6, 3, 0); flag.add(cloth);
    g.add(flag);
    group.add(g);
    return { g, ring, beam };
  });

  /* ---------- 小地图底图：一个像素一格 ---------- */
  const mapCanvas = document.createElement("canvas");
  mapCanvas.width = N; mapCanvas.height = N;
  {
    const cx2 = mapCanvas.getContext("2d"), img = cx2.createImageData(N, N);
    const hex = (c) => [(c >> 16) & 255, (c >> 8) & 255, c & 255];
    const cG = hex(level.ground), cS = hex(0x3a3f4a), cP = hex(theme === "sky" ? 0x9fb0e8 : 0x2f86c9), cR = hex(0xf2e3b8), cW = hex(0xb08a5a), cB = hex(bossFloor);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const v = grid[j * N + i], s = surf[j * N + i];
      const inBoss = Math.hypot(cx(i) - boss.x, cx(j) - boss.z) < 11 && v === FREE;
      const c = v === SOLID ? cS : v === PIT ? cP : inBoss ? cB : s === 1 ? cR : s === 2 ? cW : cG;
      const o = (j * N + i) * 4;
      img.data[o] = c[0]; img.data[o + 1] = c[1]; img.data[o + 2] = c[2]; img.data[o + 3] = v === PIT && theme === "sky" ? 90 : 255;
    }
    cx2.putImageData(img, 0, 0);
  }

  function update(t, dt) {
    waterUniform.value = t;
    for (const c of clouds) {
      if (c.userData.drift) { c.position.x += c.userData.drift * dt; if (c.position.x > H + 40) c.position.x = -H - 40; }
      if (c.userData.bob != null) c.position.y += Math.sin(t * 1.2 + c.userData.bob) * 0.004;
    }
    for (const e of extractFx) { e.ring.rotation.z = t * 0.6; e.beam.material.opacity = 0.1 + Math.sin(t * 3) * 0.04; }
  }
  function dispose() {
    // 共享几何体（G）和缓存材质（mat()）留着给下一关复用，其余释放
    const shared = new Set([...Object.values(G), ...rbCache.values()]);
    group.traverse((o) => {
      if (!o.isMesh) return;
      if (o.isInstancedMesh) o.dispose();
      if (!shared.has(o.geometry)) o.geometry.dispose();
      if (o.material && !o.material.userData.cached) o.material.dispose();
    });
    group.parent?.remove(group);
  }

  return {
    group, H, N, grid, surf, at, inB, ci, cx, setCell,
    spawn, boss, extracts, camps, crates, reach, reachable, theme, level,
    mapCanvas, extractFx, update, dispose, rnd,
  };
}
