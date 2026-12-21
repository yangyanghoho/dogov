// 程序化模型：狗狗、枪、敌人、Boss。模型统一面朝 +Z
// 美术风格参考泡泡突击：圆角方块、光滑球面、亮面塑料材质 + 边缘柔光、大眼睛带高光
import * as THREE from "three";

/* ---------- 圆滑几何体 ---------- */
// 圆角方块：在细分的方块上把每个顶点推到「内缩方块 + 半径 r」的表面上，法线连续，没有硬边
export function roundBox(w, h, d, r, k = 2) {
  const s = 2 * k + 1;
  const g = new THREE.BoxGeometry(1, 1, 1, s, s, s);
  const p = g.attributes.position, n = g.attributes.normal;
  const hx = w / 2, hy = h / 2, hz = d / 2;
  const rr = Math.max(0, Math.min(r, hx * 0.98, hy * 0.98, hz * 0.98));
  const map = (u, hh) => {
    const j = Math.round((u + 0.5) * s);
    if (j <= k) return -(hh - rr) - rr * Math.cos((j / k) * Math.PI / 2);
    return hh - rr + rr * Math.cos(((s - j) / k) * Math.PI / 2);
  };
  for (let i = 0; i < p.count; i++) {
    const x = map(p.getX(i), hx), y = map(p.getY(i), hy), z = map(p.getZ(i), hz);
    const cx = Math.max(-(hx - rr), Math.min(hx - rr, x)), cy = Math.max(-(hy - rr), Math.min(hy - rr, y)), cz = Math.max(-(hz - rr), Math.min(hz - rr, z));
    let dx = x - cx, dy = y - cy, dz = z - cz;
    const l = Math.hypot(dx, dy, dz);
    if (l > 1e-6 && rr > 0) {
      dx /= l; dy /= l; dz /= l;
      p.setXYZ(i, cx + dx * rr, cy + dy * rr, cz + dz * rr);
      n.setXYZ(i, dx, dy, dz);
    } else p.setXYZ(i, x, y, z);
  }
  g.deleteAttribute("uv");
  return g;
}
// 车削曲线：圆角圆柱、软圆锥
function arc(pts, cx, cy, r, a0, a1, n = 4) { for (let i = 0; i <= n; i++) { const a = a0 + ((a1 - a0) * i) / n; pts.push(new THREE.Vector2(cx + Math.cos(a) * r, cy + Math.sin(a) * r)); } }
function roundCyl(rb, rt, cr, seg) {
  const pts = [new THREE.Vector2(0.0001, -0.5)];
  arc(pts, rb - cr, -0.5 + cr, cr, -Math.PI / 2, 0);
  arc(pts, rt - cr, 0.5 - cr, cr, 0, Math.PI / 2);
  pts.push(new THREE.Vector2(0.0001, 0.5));
  return new THREE.LatheGeometry(pts, seg);
}
function softCone(seg) {
  const pts = [new THREE.Vector2(0.0001, -0.5)];
  arc(pts, 0.42, -0.42, 0.08, -Math.PI / 2, 0, 3);
  arc(pts, 0.05, 0.42, 0.06, -0.2, Math.PI / 2, 3);
  pts.push(new THREE.Vector2(0.0001, 0.48));
  return new THREE.LatheGeometry(pts, seg);
}
export const G = {
  box: roundBox(1, 1, 1, 0.2),
  sph: new THREE.SphereGeometry(0.5, 22, 16),
  ball: new THREE.SphereGeometry(0.5, 16, 12),
  cyl: roundCyl(0.5, 0.5, 0.12, 20),
  cyl6: roundCyl(0.5, 0.5, 0.1, 8),
  cone: softCone(18),
  cone4: softCone(10),
  taper: roundCyl(0.5, 0.25, 0.1, 16),
  ring: new THREE.TorusGeometry(0.5, 0.08, 10, 28),
  cap: new THREE.CapsuleGeometry(0.5, 1, 8, 18),                         // 竖直胶囊，高 2
  capz: new THREE.CapsuleGeometry(0.5, 1, 8, 18).rotateX(Math.PI / 2),    // 朝前的胶囊，长 2
  dome: new THREE.SphereGeometry(0.5, 22, 10, 0, Math.PI * 2, 0, Math.PI / 2),
};

/* ---------- 亮面塑料材质 ---------- */
// 低粗糙度 + 环境反射（main.js 里给场景设了 RoomEnvironment），再加一圈边缘柔光让圆东西更「鼓」
export const RIM = { value: new THREE.Color(0xfff0e0) };
export const RIM_K = { value: 0.25 };
function plastic(params) {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.4, metalness: 0, envMapIntensity: 0.7, ...params });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uRim = RIM; sh.uniforms.uRimK = RIM_K;
    sh.fragmentShader = sh.fragmentShader
      .replace("void main() {", "uniform vec3 uRim; uniform float uRimK;\nvoid main() {")
      .replace("#include <opaque_fragment>",
        "float rimF = 1.0 - clamp(dot(normalize(vViewPosition), normal), 0.0, 1.0);\noutgoingLight += uRim * pow(rimF, 3.0) * uRimK;\n#include <opaque_fragment>");
  };
  m.customProgramCacheKey = () => "plastic-rim";
  return m;
}
const MATS = new Map();
export function mat(color, opts) {
  const key = color + (opts ? JSON.stringify(opts) : "");
  let m = MATS.get(key);
  if (!m) {
    if (opts && opts.basic) { const { basic, ...o } = opts; m = new THREE.MeshBasicMaterial({ color, ...o }); }
    else m = plastic({ color, ...(opts || {}) });
    m.userData.cached = true;
    MATS.set(key, m);
  }
  return m;
}
export const FLASH = new THREE.MeshBasicMaterial({ color: 0xffffff });
export const FLASH_RED = new THREE.MeshBasicMaterial({ color: 0xff6a5a });

function P(parent, geo, color, pos, scl, rot, opts) {
  const m = new THREE.Mesh(G[geo], typeof color === "number" ? mat(color, opts) : color);
  if (pos) m.position.set(pos[0], pos[1], pos[2]);
  if (scl) m.scale.set(scl[0], scl[1] ?? scl[0], scl[2] ?? scl[0]);
  if (rot) m.rotation.set(rot[0], rot[1], rot[2]);
  m.castShadow = true;
  parent.add(m);
  return m;
}
const grp = (parent, pos) => { const g = new THREE.Group(); if (pos) g.position.set(pos[0], pos[1], pos[2]); parent.add(g); return g; };
function finish(root) {
  const meshes = [];
  root.traverse((o) => { if (o.isMesh) { meshes.push(o); o.userData.mat = o.material; } });
  root.userData.meshes = meshes;
  return root;
}
// 受击闪白：临时换材质
export function flash(root, on, red) {
  for (const m of root.userData.meshes || []) m.material = on ? (red ? FLASH_RED : FLASH) : m.userData.mat;
}

const BLACK = 0x1d1b22, WHITE = 0xffffff, EYE = 0x2b1733, BLUSH = 0xff8fa8;
// 大眼睛：亮面黑眼珠 + 两个白色高光（同一侧，更可爱），可选腮红
const eyes = (head, z, y, dx, s = 0.07, color = EYE, blush = false) => {
  for (const sx of [1, -1]) {
    P(head, "sph", color, [sx * dx, y, z], [s * 1.25, s * 1.55, s * 0.9], null, { roughness: 0.12 });
    P(head, "sph", WHITE, [sx * dx - s * 0.22, y + s * 0.32, z + s * 0.36], [s * 0.5, s * 0.5, s * 0.3], null, { basic: true });
    P(head, "sph", WHITE, [sx * dx + s * 0.2, y - s * 0.3, z + s * 0.38], [s * 0.22, s * 0.22, s * 0.16], null, { basic: true });
    if (blush) P(head, "sph", BLUSH, [sx * (dx + s * 0.9), y - s * 1.35, z - s * 0.25], [s * 1.1, s * 0.55, s * 0.4], null, { roughness: 0.6 });
  }
};

/* ============ 枪 ============ */
// 返回 group，userData.muzzle 是枪口相对枪的 z
export function makeGun(id) {
  const g = new THREE.Group();
  const dark = 0x2b2f3a, metal = 0x59606e;
  let muzzle = 0.4;
  if (id === "pistol") {
    P(g, "box", 0xf2c23a, [0, 0.02, 0.12], [0.1, 0.1, 0.32]);
    P(g, "box", dark, [0, -0.08, 0.02], [0.08, 0.16, 0.09], [-0.3, 0, 0]);
    P(g, "cyl", metal, [0, 0.03, 0.3], [0.05, 0.08, 0.05], [Math.PI / 2, 0, 0]);
    muzzle = 0.34;
  } else if (id === "smg") {
    P(g, "box", 0x3d7fbf, [0, 0.02, 0.15], [0.11, 0.12, 0.42]);
    P(g, "box", dark, [0, -0.12, 0.18], [0.06, 0.2, 0.08]);
    P(g, "box", dark, [0, -0.07, -0.02], [0.08, 0.14, 0.08], [-0.3, 0, 0]);
    P(g, "cyl", metal, [0, 0.03, 0.42], [0.05, 0.14, 0.05], [Math.PI / 2, 0, 0]);
    muzzle = 0.5;
  } else if (id === "shotgun") {
    P(g, "box", 0x8a5a33, [0, -0.02, -0.05], [0.1, 0.12, 0.3]);
    P(g, "cyl", metal, [0.035, 0.04, 0.3], [0.06, 0.55, 0.06], [Math.PI / 2, 0, 0]);
    P(g, "cyl", metal, [-0.035, 0.04, 0.3], [0.06, 0.55, 0.06], [Math.PI / 2, 0, 0]);
    P(g, "box", 0xb8743d, [0, -0.01, 0.25], [0.12, 0.06, 0.18]);
    muzzle = 0.58;
  } else if (id === "rifle") {
    P(g, "box", 0x4f6b3a, [0, 0.02, 0.15], [0.1, 0.13, 0.55]);
    P(g, "box", 0xf1e6c8, [0, 0.0, -0.18], [0.09, 0.12, 0.2]);
    P(g, "box", dark, [0, -0.13, 0.15], [0.07, 0.2, 0.09], [0.25, 0, 0]);
    P(g, "cyl", metal, [0, 0.04, 0.52], [0.045, 0.26, 0.045], [Math.PI / 2, 0, 0]);
    P(g, "box", dark, [0, 0.12, 0.12], [0.05, 0.05, 0.14]);
    muzzle = 0.66;
  } else if (id === "sniper") {
    P(g, "box", 0x6b3f7a, [0, 0.0, 0.1], [0.1, 0.12, 0.6]);
    P(g, "cyl", metal, [0, 0.03, 0.62], [0.045, 0.5, 0.045], [Math.PI / 2, 0, 0]);
    P(g, "cyl", BLACK, [0, 0.14, 0.12], [0.07, 0.3, 0.07], [Math.PI / 2, 0, 0]);
    P(g, "box", dark, [0, -0.1, -0.22], [0.08, 0.18, 0.2]);
    muzzle = 0.88;
  } else {
    P(g, "cyl", 0x3c8a4a, [0, 0.04, 0.2], [0.2, 0.62, 0.2], [Math.PI / 2, 0, 0]);
    P(g, "cyl", 0xd7ff3a, [0, 0.04, 0.52], [0.21, 0.06, 0.21], [Math.PI / 2, 0, 0]);
    P(g, "box", dark, [0, -0.12, 0.08], [0.07, 0.18, 0.09]);
    muzzle = 0.56;
  }
  g.userData.muzzle = muzzle;
  return g;
}

/* ============ 狗狗 ============ */
// 圆滚滚的身体（胶囊）、大圆头、亮晶晶的大眼睛和腮红、小圆爪子；def.fluff 是博美那种蓬蓬毛
export function makeDog(def) {
  const root = new THREE.Group();
  const rig = grp(root);
  const S = def.size || 1, L = 0.28 * (def.legs || 1), fluff = !!def.fluff;
  rig.scale.setScalar(S);
  const ty = L + 0.25;
  const fur = def.fur, belly = def.belly, soft = { roughness: fluff ? 0.75 : 0.45 };
  const body = grp(rig, [0, ty, 0]);
  if (fluff) {
    P(body, "sph", fur, [0, 0.02, -0.02], [0.62, 0.56, 0.74], null, soft);
    for (let i = 0; i < 9; i++) { const a = (i / 9) * Math.PI * 2; P(body, "sph", fur, [Math.cos(a) * 0.26, 0.04 + Math.sin(a) * 0.22, 0.24 + Math.abs(Math.sin(a)) * 0.04], [0.24, 0.24, 0.2], null, soft); } // 脖子一圈蓬毛
  } else {
    P(body, "capz", fur, [0, 0, 0], [0.5, 0.44, 0.36], null, soft);
  }
  P(body, "sph", belly, [0, -0.09, 0.08], [0.38, 0.28, 0.56], null, soft);
  P(body, "box", 0x7a8a44, [0, 0.24, -0.1], [0.38, 0.22, 0.34]);        // 小背包
  P(body, "box", 0x5f6d33, [0, 0.29, -0.28], [0.3, 0.14, 0.08]);
  P(body, "ring", 0xe8524a, [0, 0.08, 0.32], [0.46, 0.42, 0.7]);        // 红领巾
  P(body, "sph", 0xe8524a, [0.09, -0.02, 0.44], [0.11, 0.09, 0.05]);
  // 头
  const hz = fluff ? 0.38 : 0.42;
  const head = grp(body, [0, 0.27, hz]);
  P(head, "sph", fur, [0, 0.04, 0], [0.56, 0.5, 0.5], null, soft);
  if (fluff) for (const [x, y] of [[0.22, 0.12], [-0.22, 0.12], [0.24, -0.06], [-0.24, -0.06], [0, 0.24]]) P(head, "sph", fur, [x, y, -0.06], [0.2, 0.2, 0.2], null, soft);
  P(head, "sph", belly, [0, -0.07, 0.18], [0.3, fluff ? 0.18 : 0.22, 0.26], null, soft);   // 嘴筒
  P(head, "sph", BLACK, [0, -0.03, fluff ? 0.3 : 0.31], [0.1, 0.075, 0.07], null, { roughness: 0.15 }); // 鼻子
  P(head, "ring", BLACK, [0, -0.12, 0.27], [0.08, 0.06, 0.2], [0.3, 0, 0]);                         // 小嘴
  eyes(head, 0.215, 0.08, 0.12, 0.072, def.eye || EYE, true);
  if (def.ear === "flop") {
    for (const s of [1, -1]) P(head, "sph", def.ear2 || fur, [s * 0.26, -0.02, -0.02], [0.1, 0.32, 0.2], [0, 0, s * 0.28], soft);
  } else {
    const k = def.ear === "big" ? 1.35 : def.ear === "small" ? 0.75 : 1;
    for (const s of [1, -1]) {
      P(head, "cone4", fur, [s * 0.15, 0.27 + 0.03 * k, -0.04], [0.17 * k, 0.24 * k, 0.11 * k], [0, 0, -s * 0.28], soft);
      P(head, "cone4", 0xffb3c2, [s * 0.15, 0.26 + 0.03 * k, -0.005], [0.09 * k, 0.15 * k, 0.04], [0, 0, -s * 0.28], { roughness: 0.6 });
    }
  }
  P(head, "dome", 0x6aa443, [0, 0.11, -0.03], [0.5, 0.4, 0.48]);    // 小头盔
  P(head, "sph", 0x527f33, [0, 0.12, 0.2], [0.3, 0.05, 0.1]);       // 帽檐
  // 尾巴
  const tail = grp(body, [0, 0.1, fluff ? -0.32 : -0.36]);
  if (fluff) P(tail, "sph", fur, [0, 0.2, 0.06], [0.36, 0.3, 0.38], null, soft);              // 博美的大毛尾巴翻在背上
  else {
    P(tail, "cap", fur, [0, 0.12, -0.05], [0.11, 0.1, 0.11], [-0.55, 0, 0], soft);
    P(tail, "sph", belly, [0, 0.24, -0.1], [0.13, 0.13, 0.13], null, soft);
  }
  // 腿
  const legs = [];
  const lx = fluff ? 0.15 : 0.15, lz = fluff ? 0.2 : 0.22;
  for (const [x, z] of [[lx, lz], [-lx, lz], [lx, -lz], [-lx, -lz]]) {
    const pv = grp(rig, [x, L, z]);
    P(pv, "cap", fur, [0, -L / 2 + 0.02, 0], [0.12, Math.max(0.04, L / 2 - 0.02), 0.12], null, soft);
    P(pv, "sph", belly, [0, -L + 0.04, 0.03], [0.16, 0.1, 0.19], null, soft);
    legs.push(pv);
  }
  // 枪挂点
  const gunMount = grp(body, [0.22, 0.0, 0.36]);
  const dog = finish(root);
  dog.userData.parts = { rig, body, head, tail, legs, gunMount, L, ty, hz };
  dog.userData.setGun = (id) => {
    flash(dog, false); // 先恢复原材质，避免受击闪色时换枪把闪色材质记成原材质
    gunMount.clear();
    const g = makeGun(id);
    gunMount.add(g);
    dog.userData.gun = g;
    finish(dog);
  };
  return dog;
}
// 狗狗动画：speed 0..1，roll 0..1 翻滚进度，bite 0..1
export function animDog(dog, t, speed, roll, bite, recoil) {
  const { rig, body, head, tail, legs, hz } = dog.userData.parts;
  const f = t * 13;
  const sw = Math.sin(f) * 0.75 * speed;
  legs[0].rotation.x = sw; legs[3].rotation.x = sw;
  legs[1].rotation.x = -sw; legs[2].rotation.x = -sw;
  rig.position.y = Math.abs(Math.sin(f)) * 0.06 * speed + Math.sin(t * 3) * 0.008;
  // 走路时左右轻摇、呼吸时微微挤压，像泡泡突击里的蛋仔
  body.rotation.z = Math.sin(f) * 0.07 * speed;
  const br = 1 + Math.sin(t * 3) * 0.02 * (1 - Math.min(1, speed));
  body.scale.set(1 / Math.sqrt(br), br, 1 / Math.sqrt(br));
  tail.rotation.z = Math.sin(t * (speed > 0.1 ? 16 : 9)) * 0.6;
  head.rotation.x = -bite * 0.5 + Math.sin(t * 2) * 0.03;
  head.position.z = hz + bite * 0.12;
  rig.rotation.x = roll > 0 ? roll * Math.PI * 2 : 0;
  rig.position.y += roll > 0 ? Math.sin(roll * Math.PI) * 0.35 : 0;
  const g = dog.userData.gun;
  if (g) g.position.z = -recoil * 0.12;
}

/* ============ 敌人 ============ */
// 每个模型返回 root（userData.parts 给动画用），flying 的模型自带高度
const B = {};
B.squirrel = (r) => {
  const c = 0xa8622c, l = 0xf2d2a8;
  const body = grp(r, [0, 0.42, 0]);
  P(body, "sph", c, [0, 0, 0], [0.55, 0.6, 0.6]);
  P(body, "sph", l, [0, -0.05, 0.12], [0.38, 0.45, 0.4]);
  const head = grp(body, [0, 0.38, 0.12]);
  P(head, "sph", c, [0, 0, 0], [0.42, 0.38, 0.4]);
  P(head, "cone4", c, [0.12, 0.22, -0.02], [0.1, 0.16, 0.08]);
  P(head, "cone4", c, [-0.12, 0.22, -0.02], [0.1, 0.16, 0.08]);
  P(head, "box", WHITE, [0, -0.12, 0.2], [0.08, 0.06, 0.03]);
  eyes(head, 0.18, 0.04, 0.1, 0.07);
  const tail = grp(body, [0, -0.05, -0.28]);
  P(tail, "sph", 0xc27a3a, [0, 0.28, -0.12], [0.36, 0.55, 0.3], [-0.3, 0, 0]);
  P(tail, "sph", 0xc27a3a, [0, 0.62, 0.02], [0.3, 0.36, 0.28]);
  const legs = [];
  for (const x of [0.15, -0.15]) { const pv = grp(r, [x, 0.18, 0.05]); P(pv, "box", c, [0, -0.08, 0], [0.12, 0.2, 0.16]); legs.push(pv); }
  return { body, head, tail, legs };
};
B.pigeon = (r, col = 0x8f96a8, neck = 0x4fb58a) => {
  const body = grp(r, [0, 1.5, 0]);
  P(body, "sph", col, [0, 0, 0], [0.5, 0.45, 0.7]);
  P(body, "sph", neck, [0, 0.18, 0.22], [0.36, 0.3, 0.3]);
  const head = grp(body, [0, 0.32, 0.3]);
  P(head, "sph", col, [0, 0, 0], [0.3, 0.28, 0.3]);
  P(head, "cone", 0xe8a33a, [0, -0.02, 0.2], [0.08, 0.16, 0.08], [Math.PI / 2, 0, 0]);
  eyes(head, 0.12, 0.05, 0.08, 0.05, 0xd94b3d);
  const wings = [];
  for (const s of [1, -1]) { const pv = grp(body, [0.22 * s, 0.08, 0]); P(pv, "box", col, [0.3 * s, 0, 0], [0.6, 0.06, 0.4]); P(pv, "box", 0x5b6070, [0.55 * s, 0, -0.08], [0.2, 0.05, 0.3]); wings.push(pv); }
  P(body, "box", 0x5b6070, [0, 0, -0.4], [0.3, 0.05, 0.25]);
  return { body, head, wings, fly: 1.5 };
};
B.crow = (r) => B.pigeon(r, 0x24222d, 0x3b3256);
B.seagull = (r) => {
  const p = B.pigeon(r, 0xf4f6fa, 0xf4f6fa);
  p.wings.forEach((w) => w.children.forEach((m) => { m.material = mat(0xa9b4c4); }));
  return p;
};
B.vulture = (r) => {
  const p = B.pigeon(r, 0x5a3e2b, 0xe9dccb);
  p.head.children[0].material = mat(0xe58f8f);
  p.wings.forEach((w) => w.scale.set(1.4, 1, 1.2));
  return p;
};
B.raccoon = (r) => {
  const c = 0x8d929c, d = 0x3a3c44;
  const body = grp(r, [0, 0.5, 0]);
  P(body, "box", c, [0, 0, 0], [0.6, 0.55, 0.7]);
  P(body, "box", 0xd5d7dc, [0, -0.05, 0.2], [0.44, 0.4, 0.35]);
  const head = grp(body, [0, 0.42, 0.2]);
  P(head, "box", c, [0, 0, 0], [0.5, 0.38, 0.4]);
  P(head, "box", d, [0, 0.04, 0.2], [0.5, 0.12, 0.05]);
  P(head, "box", 0xd5d7dc, [0, -0.1, 0.24], [0.2, 0.14, 0.14]);
  P(head, "box", BLACK, [0, -0.06, 0.32], [0.08, 0.06, 0.04]);
  P(head, "cone4", c, [0.17, 0.24, -0.05], [0.12, 0.16, 0.08]);
  P(head, "cone4", c, [-0.17, 0.24, -0.05], [0.12, 0.16, 0.08]);
  eyes(head, 0.23, 0.05, 0.12, 0.06, 0xfff07a);
  const tail = grp(body, [0, -0.05, -0.35]);
  for (let i = 0; i < 4; i++) P(tail, "cyl", i % 2 ? d : c, [0, 0.05 + i * 0.05, -0.1 - i * 0.14], [0.2, 0.15, 0.2], [Math.PI / 2 - 0.3, 0, 0]);
  const gun = grp(body, [0.3, 0.05, 0.35]);
  P(gun, "box", 0x6b9e3f, [0, 0, 0.1], [0.12, 0.12, 0.3]);
  const legs = [];
  for (const x of [0.18, -0.18]) { const pv = grp(r, [x, 0.24, 0]); P(pv, "box", d, [0, -0.1, 0], [0.16, 0.26, 0.2]); legs.push(pv); }
  return { body, head, tail, legs };
};
B.hedgehog = (r) => {
  const body = grp(r, [0, 0.45, 0]);
  P(body, "sph", 0x6b4a33, [0, 0, 0], [0.95, 0.75, 1.0]);
  for (let i = 0; i < 18; i++) {
    const a = (i / 18) * Math.PI * 2, b = 0.4 + (i % 3) * 0.35;
    const x = Math.cos(a) * Math.sin(b) * 0.45, y = Math.cos(b) * 0.36 + 0.05, z = Math.sin(a) * Math.sin(b) * 0.48 - 0.05;
    const m = P(body, "cone4", 0x3e2a1e, [x, y, z], [0.1, 0.3, 0.1]);
    m.lookAt(x * 4, y * 4 + 0.2, z * 4); m.rotateX(Math.PI / 2);
  }
  const head = grp(body, [0, -0.05, 0.42]);
  P(head, "sph", 0xe8c89a, [0, 0, 0], [0.42, 0.36, 0.42]);
  P(head, "box", BLACK, [0, -0.02, 0.22], [0.08, 0.07, 0.06]);
  eyes(head, 0.15, 0.06, 0.1, 0.06);
  return { body, head };
};
B.cat = (r, col = 0xf0a04b, hatCol = 0x7a4a26, sz = 1) => {
  const body = grp(r, [0, 0.5 * sz, 0]);
  P(body, "box", col, [0, 0, 0], [0.55 * sz, 0.6 * sz, 0.6 * sz]);
  P(body, "box", 0xfff1dc, [0, -0.05, 0.22 * sz], [0.38 * sz, 0.42 * sz, 0.2 * sz]);
  for (let i = 0; i < 3; i++) P(body, "box", 0xc8742c, [0, 0.2 * sz - i * 0.15 * sz, -0.31 * sz], [0.5 * sz, 0.05 * sz, 0.02]);
  const head = grp(body, [0, 0.5 * sz, 0.08 * sz]);
  P(head, "box", col, [0, 0, 0], [0.55 * sz, 0.45 * sz, 0.45 * sz]);
  P(head, "cone4", col, [0.18 * sz, 0.3 * sz, 0], [0.18 * sz, 0.2 * sz, 0.1 * sz], [0, Math.PI / 4, 0]);
  P(head, "cone4", col, [-0.18 * sz, 0.3 * sz, 0], [0.18 * sz, 0.2 * sz, 0.1 * sz], [0, Math.PI / 4, 0]);
  P(head, "box", 0xfff1dc, [0, -0.1 * sz, 0.22 * sz], [0.24 * sz, 0.14 * sz, 0.06]);
  P(head, "box", 0xf58fa0, [0, -0.04 * sz, 0.24 * sz], [0.06 * sz, 0.05 * sz, 0.04]);
  eyes(head, 0.23 * sz, 0.05 * sz, 0.13 * sz, 0.07 * sz, 0x3fbf5f);
  P(head, "cyl", hatCol, [0, 0.26 * sz, 0], [0.75 * sz, 0.05 * sz, 0.65 * sz]);
  P(head, "cyl", hatCol, [0, 0.38 * sz, 0], [0.38 * sz, 0.24 * sz, 0.38 * sz]);
  P(head, "cyl", 0x2a1b10, [0, 0.29 * sz, 0], [0.4 * sz, 0.05 * sz, 0.4 * sz]);
  const tail = grp(body, [0, 0.1 * sz, -0.3 * sz]);
  P(tail, "box", col, [0, 0.25 * sz, -0.05], [0.08 * sz, 0.5 * sz, 0.08 * sz], [-0.3, 0, 0]);
  const gun = grp(body, [0.32 * sz, 0.02, 0.3 * sz]);
  P(gun, "box", 0x3a3a44, [0, 0, 0.12 * sz], [0.1 * sz, 0.12 * sz, 0.4 * sz]);
  const legs = [];
  for (const x of [0.16, -0.16]) { const pv = grp(r, [x * sz, 0.22 * sz, 0]); P(pv, "box", col, [0, -0.1 * sz, 0], [0.16 * sz, 0.24 * sz, 0.2 * sz]); legs.push(pv); }
  return { body, head, tail, legs };
};
B.gopher = (r) => {
  const c = 0xb88a5a;
  const body = grp(r, [0, 0.45, 0]);
  P(body, "sph", c, [0, 0, 0], [0.62, 0.8, 0.6]);
  P(body, "sph", 0xe6cfa6, [0, -0.08, 0.14], [0.4, 0.55, 0.36]);
  const head = grp(body, [0, 0.42, 0.08]);
  P(head, "sph", c, [0, 0, 0], [0.46, 0.4, 0.42]);
  P(head, "box", WHITE, [0, -0.13, 0.2], [0.12, 0.1, 0.03]);
  P(head, "box", BLACK, [0, -0.02, 0.21], [0.07, 0.05, 0.04]);
  eyes(head, 0.18, 0.06, 0.11, 0.06);
  const legs = [];
  for (const x of [0.16, -0.16]) { const pv = grp(r, [x, 0.16, 0.05]); P(pv, "box", 0x8a6640, [0, -0.06, 0], [0.14, 0.16, 0.18]); legs.push(pv); }
  return { body, head, legs };
};
B.armadillo = (r) => {
  const body = grp(r, [0, 0.45, 0]);
  for (let i = 0; i < 5; i++) P(body, "cyl", i % 2 ? 0x8b8f9a : 0x9da2ad, [0, 0, -0.4 + i * 0.2], [0.95, 0.22, 0.8], [Math.PI / 2, 0, 0]);
  const head = grp(body, [0, -0.05, 0.52]);
  P(head, "cone", 0xd8b8a0, [0, 0, 0.1], [0.3, 0.4, 0.3], [Math.PI / 2, 0, 0]);
  P(head, "cone4", 0xd8b8a0, [0.1, 0.18, -0.02], [0.08, 0.16, 0.06]);
  P(head, "cone4", 0xd8b8a0, [-0.1, 0.18, -0.02], [0.08, 0.16, 0.06]);
  eyes(head, 0.08, 0.08, 0.1, 0.05);
  const legs = [];
  for (const [x, z] of [[0.3, 0.25], [-0.3, 0.25], [0.3, -0.25], [-0.3, -0.25]]) { const pv = grp(r, [x, 0.18, z]); P(pv, "box", 0xb59a86, [0, -0.08, 0], [0.12, 0.18, 0.14]); legs.push(pv); }
  return { body, head, legs, roll: true };
};
B.crab = (r) => {
  const c = 0xe0523a;
  const body = grp(r, [0, 0.45, 0]);
  P(body, "sph", c, [0, 0, 0], [1.1, 0.45, 0.8]);
  const head = grp(body, [0, 0.2, 0.25]);
  for (const s of [1, -1]) {
    P(head, "cyl", c, [0.14 * s, 0.12, 0], [0.05, 0.25, 0.05]);
    P(head, "ball", WHITE, [0.14 * s, 0.27, 0], [0.12]);
    P(head, "ball", EYE, [0.14 * s, 0.27, 0.05], [0.06]);
  }
  const claws = [];
  for (const s of [1, -1]) {
    const pv = grp(body, [0.48 * s, 0.02, 0.32]);
    P(pv, "box", c, [0.05 * s, 0, 0.12], [0.16, 0.14, 0.3], [0, -0.4 * s, 0]);
    P(pv, "box", 0xf27a5e, [0.12 * s, 0.04, 0.32], [0.28, 0.2, 0.22]);
    P(pv, "box", 0xf27a5e, [0.18 * s, -0.08, 0.42], [0.12, 0.08, 0.16]);
    claws.push(pv);
  }
  const legs = [];
  for (const s of [1, -1]) for (let i = 0; i < 3; i++) {
    const pv = grp(r, [0.45 * s, 0.38, -0.15 + i * 0.16]);
    P(pv, "box", 0xc7442f, [0.15 * s, -0.16, 0], [0.06, 0.38, 0.06], [0, 0, 0.5 * s]);
    legs.push(pv);
  }
  return { body, head, legs, claws };
};
B.otter = (r) => {
  const c = 0x7b5235;
  const body = grp(r, [0, 0.55, 0]);
  P(body, "box", c, [0, 0, 0], [0.48, 0.75, 0.48]);
  P(body, "box", 0xe0c3a0, [0, -0.05, 0.2], [0.36, 0.55, 0.14]);
  const head = grp(body, [0, 0.5, 0.05]);
  P(head, "box", c, [0, 0, 0], [0.46, 0.36, 0.4]);
  P(head, "box", 0xe0c3a0, [0, -0.06, 0.18], [0.3, 0.18, 0.12]);
  P(head, "box", BLACK, [0, -0.02, 0.25], [0.09, 0.06, 0.04]);
  eyes(head, 0.2, 0.07, 0.12, 0.06);
  const tail = grp(body, [0, -0.3, -0.25]);
  P(tail, "box", c, [0, -0.05, -0.2], [0.2, 0.1, 0.45], [0.3, 0, 0]);
  const gun = grp(body, [0.3, 0.05, 0.3]);
  P(gun, "box", 0x3fa7ff, [0, 0, 0.1], [0.14, 0.18, 0.32]);
  P(gun, "cyl", 0xffd23a, [0, 0.14, 0.02], [0.12, 0.12, 0.12]);
  const legs = [];
  for (const x of [0.13, -0.13]) { const pv = grp(r, [x, 0.18, 0]); P(pv, "box", 0x5a3b25, [0, -0.06, 0.03], [0.14, 0.16, 0.22]); legs.push(pv); }
  return { body, head, tail, legs };
};
B.puffer = (r) => {
  const body = grp(r, [0, 1.0, 0]);
  P(body, "ball", 0xf5d04a, [0, 0, 0], [0.95]);
  P(body, "ball", 0xfff3c4, [0, -0.15, 0.1], [0.7, 0.55, 0.75]);
  for (let i = 0; i < 14; i++) {
    const a = i * 2.4, b = Math.acos(1 - 2 * (i + 0.5) / 14);
    const x = Math.cos(a) * Math.sin(b) * 0.46, y = Math.cos(b) * 0.46, z = Math.sin(a) * Math.sin(b) * 0.46;
    const m = P(body, "cone4", 0xb08a20, [x, y, z], [0.07, 0.18, 0.07]);
    m.lookAt(x * 4, y * 4, z * 4); m.rotateX(Math.PI / 2);
  }
  const head = grp(body, [0, 0.05, 0.4]);
  eyes(head, 0.02, 0.06, 0.16, 0.09);
  P(head, "box", 0xe07a5a, [0, -0.12, 0.03], [0.1, 0.06, 0.04]);
  return { body, head, fly: 1.0, puff: true };
};
B.drone = (r) => {
  const body = grp(r, [0, 1.6, 0]);
  P(body, "box", 0x3a3f4f, [0, 0, 0], [0.6, 0.25, 0.6]);
  P(body, "box", 0x262a35, [0, -0.15, 0.1], [0.3, 0.15, 0.3]);
  P(body, "box", 0xff3355, [0, -0.15, 0.26], [0.16, 0.06, 0.03], null, { basic: true });
  const rotors = [];
  for (const [x, z] of [[0.42, 0.42], [-0.42, 0.42], [0.42, -0.42], [-0.42, -0.42]]) {
    P(body, "box", 0x262a35, [x / 2, 0, z / 2], [0.08, 0.06, 0.6], [0, Math.atan2(x, z), 0]);
    const pv = grp(body, [x, 0.1, z]);
    P(pv, "box", 0xbfc6d6, [0, 0, 0], [0.5, 0.02, 0.07]);
    rotors.push(pv);
  }
  const head = grp(body, [0, 0, 0]);
  return { body, head, rotors, fly: 1.6 };
};
B.mduck = (r, sz = 1) => {
  const y = 0xffd23a, m = 0x5d6576;
  const body = grp(r, [0, 0.55 * sz, 0]);
  P(body, "box", m, [0, 0, 0], [0.7 * sz, 0.6 * sz, 0.65 * sz]);
  P(body, "box", 0x434a58, [0, 0.1 * sz, -0.38 * sz], [0.45 * sz, 0.4 * sz, 0.15 * sz]);
  P(body, "box", 0xff5470, [0, 0.15 * sz, -0.46 * sz], [0.12 * sz, 0.12 * sz, 0.02], null, { basic: true });
  const head = grp(body, [0, 0.55 * sz, 0.05 * sz]);
  P(head, "sph", y, [0, 0, 0], [0.55 * sz, 0.5 * sz, 0.55 * sz]);
  P(head, "box", 0xff8a2a, [0, -0.06 * sz, 0.32 * sz], [0.28 * sz, 0.08 * sz, 0.22 * sz]);
  P(head, "box", 0x2a2f3a, [0, 0.08 * sz, 0.22 * sz], [0.42 * sz, 0.1 * sz, 0.1 * sz]);
  P(head, "box", 0x6ff0ff, [0, 0.08 * sz, 0.27 * sz], [0.36 * sz, 0.05 * sz, 0.02], null, { basic: true });
  P(head, "cyl", 0x5b8f3a, [0, 0.24 * sz, 0], [0.5 * sz, 0.12 * sz, 0.5 * sz]);
  const gun = grp(body, [0.42 * sz, 0.05, 0.25 * sz]);
  P(gun, "box", 0x2a2f3a, [0, 0, 0.15 * sz], [0.16 * sz, 0.16 * sz, 0.5 * sz]);
  P(gun, "cyl", 0x9aa3b5, [0, 0, 0.45 * sz], [0.1 * sz, 0.12 * sz, 0.1 * sz], [Math.PI / 2, 0, 0]);
  const legs = [];
  for (const x of [0.2, -0.2]) { const pv = grp(r, [x * sz, 0.28 * sz, 0]); P(pv, "box", 0x434a58, [0, -0.12 * sz, 0], [0.16 * sz, 0.3 * sz, 0.2 * sz]); P(pv, "box", 0xff8a2a, [0, -0.26 * sz, 0.08 * sz], [0.2 * sz, 0.05 * sz, 0.3 * sz]); legs.push(pv); }
  return { body, head, legs };
};
B.balloon = (r) => {
  const body = grp(r, [0, 1.4, 0]);
  P(body, "ball", 0xff4d6d, [0, 0.4, 0], [0.8, 0.95, 0.8]);
  P(body, "ball", 0xffffff, [0.18, 0.6, 0.2], [0.14], null, { basic: true });
  P(body, "cyl", 0xdddddd, [0, -0.15, 0], [0.02, 0.5, 0.02]);
  P(body, "ball", 0x2a2a33, [0, -0.5, 0], [0.38]);
  P(body, "cyl", 0xffb340, [0, -0.28, 0], [0.04, 0.15, 0.04]);
  const head = grp(body, [0, 0.4, 0.38]);
  eyes(head, 0, 0.05, 0.12, 0.08);
  return { body, head, fly: 1.4 };
};
B.gosling = (r) => {
  const body = grp(r, [0, 0.32, 0]);
  P(body, "sph", 0xffe26a, [0, 0, 0], [0.5, 0.45, 0.55]);
  const head = grp(body, [0, 0.3, 0.12]);
  P(head, "sph", 0xffe26a, [0, 0, 0], [0.34]);
  P(head, "box", 0xff8a2a, [0, -0.04, 0.2], [0.16, 0.06, 0.14]);
  eyes(head, 0.15, 0.05, 0.08, 0.05);
  const legs = [];
  for (const x of [0.1, -0.1]) { const pv = grp(r, [x, 0.12, 0]); P(pv, "box", 0xff8a2a, [0, -0.05, 0.03], [0.06, 0.14, 0.12]); legs.push(pv); }
  return { body, head, legs };
};

/* ============ Boss ============ */
B.goose = (r) => {
  const body = grp(r, [0, 1.0, 0]);
  P(body, "sph", 0xffffff, [0, 0, 0], [1.6, 1.3, 2.0]);
  P(body, "sph", 0xe8ecf2, [0, 0.2, -0.75], [1.0, 0.7, 0.8], [-0.4, 0, 0]);
  const wings = [];
  for (const s of [1, -1]) { const pv = grp(body, [0.7 * s, 0.2, 0]); P(pv, "sph", 0xeef1f6, [0.15 * s, 0, -0.1], [0.4, 0.8, 1.5]); wings.push(pv); }
  const neck = grp(body, [0, 0.4, 0.75]);
  P(neck, "cyl", 0xffffff, [0, 0.55, 0.1], [0.38, 1.2, 0.38], [0.25, 0, 0]);
  const head = grp(neck, [0, 1.2, 0.28]);
  P(head, "sph", 0xffffff, [0, 0, 0], [0.62, 0.55, 0.7]);
  P(head, "box", 0xff8a1f, [0, -0.08, 0.48], [0.26, 0.16, 0.5]);
  P(head, "box", 0xe86f10, [0, -0.17, 0.42], [0.22, 0.06, 0.4]);
  eyes(head, 0.27, 0.1, 0.18, 0.09);
  P(head, "box", BLACK, [0.18, 0.2, 0.26], [0.16, 0.04, 0.03], [0, 0, -0.4]);
  P(head, "box", BLACK, [-0.18, 0.2, 0.26], [0.16, 0.04, 0.03], [0, 0, 0.4]);
  const crown = grp(head, [0, 0.35, 0]);
  P(crown, "cyl6", 0xffc23d, [0, 0, 0], [0.4, 0.14, 0.4]);
  for (let i = 0; i < 5; i++) { const a = (i / 5) * Math.PI * 2; P(crown, "cone4", 0xffc23d, [Math.cos(a) * 0.16, 0.14, Math.sin(a) * 0.16], [0.08, 0.16, 0.08]); }
  P(crown, "ball", 0xff4d6d, [0, 0.02, 0.2], [0.07], null, { basic: true });
  const legs = [];
  for (const x of [0.35, -0.35]) { const pv = grp(r, [x, 0.45, 0]); P(pv, "box", 0xff8a1f, [0, -0.2, 0], [0.12, 0.5, 0.12]); P(pv, "box", 0xff8a1f, [0, -0.44, 0.12], [0.36, 0.06, 0.42]); legs.push(pv); }
  return { body, head, neck, wings, legs };
};
B.catboss = (r) => {
  const p = B.cat(r, 0xf28c28, 0x4a2c16, 2.4);
  P(p.body, "box", 0xffd23a, [-0.35, 0.3, 0.75], [0.25, 0.3, 0.05], null, { basic: true }); // 警长星
  const mg = grp(p.body, [0.85, 0.0, 0.6]);
  for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; P(mg, "cyl", 0x3a3a44, [Math.cos(a) * 0.12, Math.sin(a) * 0.12, 0.5], [0.08, 1.0, 0.08], [Math.PI / 2, 0, 0]); }
  P(mg, "cyl", 0x59606e, [0, 0, 0], [0.42, 0.4, 0.42], [Math.PI / 2, 0, 0]);
  p.spin = mg;
  return p;
};
B.octopus = (r) => {
  const c = 0xd9485f;
  const body = grp(r, [0, 1.0, 0]);
  P(body, "sph", c, [0, 0.9, -0.2], [2.2, 2.4, 2.2]);
  P(body, "ball", 0xf07a8c, [0.5, 1.4, 0.6], [0.3], null);
  P(body, "ball", 0xf07a8c, [-0.6, 1.0, 0.7], [0.22], null);
  const head = grp(body, [0, 0.5, 0.85]);
  for (const s of [1, -1]) { P(head, "ball", WHITE, [0.4 * s, 0, 0], [0.48]); P(head, "ball", EYE, [0.4 * s, 0, 0.2], [0.24]); }
  P(head, "box", BLACK, [0.4, 0.32, 0.12], [0.45, 0.08, 0.05], [0, 0, -0.3]);
  P(head, "box", BLACK, [-0.4, 0.32, 0.12], [0.45, 0.08, 0.05], [0, 0, 0.3]);
  const hat = grp(body, [0, 2.1, -0.2]);
  P(hat, "cyl", 0x1f2a4a, [0, 0, 0], [1.9, 0.12, 1.5]);
  P(hat, "cyl", 0x1f2a4a, [0, 0.3, 0], [1.2, 0.5, 1.0]);
  P(hat, "box", 0xffc23d, [0, 0.32, 0.5], [0.4, 0.25, 0.05], null, { basic: true });
  const tents = [];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const pv = grp(body, [Math.cos(a) * 0.8, -0.2, Math.sin(a) * 0.8 - 0.1]);
    pv.rotation.y = -a + Math.PI / 2;
    let seg = pv;
    for (let k = 0; k < 3; k++) {
      const s = grp(seg, k ? [0, 0, 0.55] : [0, 0, 0]);
      P(s, "taper", k % 2 ? 0xf07a8c : c, [0, 0, 0.28], [0.36 - k * 0.08, 0.6, 0.36 - k * 0.08], [Math.PI / 2, 0, 0]);
      seg = s; tents.push(s);
    }
  }
  return { body, head, tents, swim: true };
};
B.mechduck = (r) => {
  const p = B.mduck(r, 2.4);
  const cannon = grp(p.body, [-1.0, 0.25, 0.2]);
  P(cannon, "box", 0x2a2f3a, [0, 0, 0.3], [0.45, 0.45, 1.1]);
  for (const [x, y] of [[0.1, 0.1], [-0.1, 0.1], [0.1, -0.1], [-0.1, -0.1]]) P(cannon, "cyl", 0xff5470, [x, y, 0.88], [0.1, 0.06, 0.1], [Math.PI / 2, 0, 0], { basic: true });
  P(p.body, "box", 0xffc23d, [0, 0.95, -0.5], [0.12, 0.8, 0.12]);
  P(p.body, "ball", 0xff3355, [0, 1.4, -0.5], [0.2], null, { basic: true });
  return p;
};

export function makeEnemy(model, scale = 1) {
  const root = new THREE.Group();
  const inner = grp(root);
  inner.scale.setScalar(scale);
  const parts = (B[model] || B.squirrel)(inner);
  parts.inner = inner;
  root.userData.parts = parts;
  return finish(root);
}
// 敌人动画：move 0..1 移动程度，wind 0..1 蓄力
export function animEnemy(e, t, move, wind, ph) {
  const p = e.userData.parts;
  const f = t * 12 + ph;
  if (p.legs) p.legs.forEach((l, i) => (l.rotation.x = Math.sin(f + (i % 2) * Math.PI) * 0.7 * move));
  if (p.wings) p.wings.forEach((w, i) => (w.rotation.z = Math.sin(t * (wind > 0 ? 30 : 16) + ph) * 0.7 * (i ? -1 : 1)));
  if (p.rotors) p.rotors.forEach((r) => (r.rotation.y += 0.9));
  if (p.tail) p.tail.rotation.z = Math.sin(t * 6 + ph) * 0.3;
  if (p.claws) p.claws.forEach((c, i) => (c.rotation.y = (Math.sin(t * 5 + ph + i) * 0.2 + wind * 0.5) * (i ? -1 : 1)));
  if (p.tents) p.tents.forEach((s, i) => (s.rotation.x = Math.sin(t * 2.5 + i * 0.7 + ph) * 0.25 - 0.08));
  if (p.spin) p.spin.rotation.z += 0.05 + wind * 0.5;
  if (p.neck) p.neck.rotation.x = Math.sin(t * 3) * 0.1 - wind * 0.5;
  const base = p.fly || 0;
  p.body.position.y = (p.body.userData.y0 ??= p.body.position.y) + (base ? Math.sin(t * 3 + ph) * 0.15 : Math.abs(Math.sin(f)) * 0.06 * move);
  p.body.rotation.z = p.fly ? 0 : Math.sin(f) * 0.08 * move;
  if (p.roll) p.body.rotation.x = wind > 0.5 ? p.body.rotation.x + 0.6 : 0;
  const s = 1 + wind * 0.18 * (p.puff ? 3 : 1);
  p.inner.scale.y = (p.inner.userData.s ??= p.inner.scale.x) * (1 - wind * 0.1 + (s - 1) * 0.3);
  if (p.puff) { const b = 1 + wind * 0.5; p.body.scale.setScalar(b); }
}
