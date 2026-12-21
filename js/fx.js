// 特效：子弹、粒子、地面预警圈、冲击波、飘字。全部用对象池，避免每帧创建对象
import * as THREE from "three";

export function createFx(scene, { particles = 600, numbersEl }) {
  const o = new THREE.Object3D();
  const col = new THREE.Color();

  /* ---------- 子弹 ---------- */
  const pbMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: 0xffffff }), 400);
  const ebMesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.5, 1), new THREE.MeshBasicMaterial({ color: 0xffffff }), 700);
  const ebCore = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.5, 0), new THREE.MeshBasicMaterial({ color: 0xffffff }), 700);
  for (const m of [pbMesh, ebMesh, ebCore]) { m.frustumCulled = false; m.count = 0; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); scene.add(m); }
  pbMesh.setColorAt(0, col.set(0xffffff)); ebMesh.setColorAt(0, col.set(0xffffff));
  function drawBullets(pbs, ebs) {
    let n = 0;
    for (const b of pbs) {
      if (n >= 400) break;
      o.position.set(b.x, b.y, b.z); o.rotation.set(0, Math.atan2(b.vx, b.vz), 0);
      const s = b.big ? 0.32 : 0.12;
      o.scale.set(s, s, b.big ? 0.32 : 0.75); o.updateMatrix();
      pbMesh.setMatrixAt(n, o.matrix); pbMesh.setColorAt(n, col.set(b.color)); n++;
    }
    pbMesh.count = n; pbMesh.instanceMatrix.needsUpdate = true; if (pbMesh.instanceColor) pbMesh.instanceColor.needsUpdate = true;
    n = 0;
    for (const b of ebs) {
      if (n >= 700) break;
      o.position.set(b.x, b.y, b.z); o.rotation.set(0, 0, 0);
      o.scale.setScalar(b.r * 2.2); o.updateMatrix();
      ebMesh.setMatrixAt(n, o.matrix); ebMesh.setColorAt(n, col.set(b.color));
      o.scale.setScalar(b.r * 1.1); o.updateMatrix(); ebCore.setMatrixAt(n, o.matrix);
      n++;
    }
    ebMesh.count = ebCore.count = n;
    ebMesh.instanceMatrix.needsUpdate = ebCore.instanceMatrix.needsUpdate = true;
    if (ebMesh.instanceColor) ebMesh.instanceColor.needsUpdate = true;
  }

  /* ---------- 粒子 ---------- */
  const P = particles;
  const pMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: 0xffffff }), P);
  pMesh.frustumCulled = false; pMesh.count = 0; pMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  pMesh.setColorAt(0, col.set(0xffffff));
  scene.add(pMesh);
  const parts = [];
  function burst(x, y, z, color, n = 8, spd = 4, size = 0.14, life = 0.5, grav = 9) {
    for (let i = 0; i < n; i++) {
      if (parts.length >= P) parts.shift();
      const a = Math.random() * Math.PI * 2, u = Math.random() * 0.9 + 0.1;
      parts.push({ x, y, z, vx: Math.cos(a) * spd * u, vy: (Math.random() * 0.8 + 0.4) * spd, vz: Math.sin(a) * spd * u, life, max: life, size: size * (0.6 + Math.random() * 0.8), color, grav, rot: Math.random() * 6 });
    }
  }
  function spark(x, y, z, dx, dz, color, n = 4) {
    for (let i = 0; i < n; i++) {
      if (parts.length >= P) parts.shift();
      const s = 3 + Math.random() * 4, j = (Math.random() - 0.5) * 1.4;
      parts.push({ x, y, z, vx: (dx + j * dz) * s, vy: Math.random() * 3, vz: (dz - j * dx) * s, life: 0.25, max: 0.25, size: 0.08, color, grav: 6, rot: 0 });
    }
  }

  /* ---------- 地面预警圈 / 冲击波 ---------- */
  const discGeo = new THREE.CircleGeometry(1, 40), ringGeo = new THREE.RingGeometry(0.92, 1, 48);
  const teles = [];
  function tele(x, z, r, dur, color = 0xff3b4a) {
    const g = new THREE.Group(); g.position.set(x, 0.07, z);
    const m1 = new THREE.Mesh(discGeo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.16, depthWrite: false }));
    const m2 = new THREE.Mesh(discGeo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.35, depthWrite: false }));
    const m3 = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, depthWrite: false }));
    for (const m of [m1, m2, m3]) { m.rotation.x = -Math.PI / 2; g.add(m); }
    m1.scale.setScalar(r); m3.scale.setScalar(r); m2.scale.setScalar(0.01);
    scene.add(g);
    const t = { g, m2, r, t: 0, dur, kind: "tele" };
    teles.push(t);
    return t;
  }
  function wave(x, z, r0, r1, dur, color = 0xffffff, width = 0.6) {
    const g = new THREE.Mesh(new THREE.RingGeometry(1 - width / Math.max(r1, 1), 1, 56), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false }));
    g.rotation.x = -Math.PI / 2; g.position.set(x, 0.12, z);
    scene.add(g);
    const t = { g, r0, r1, t: 0, dur, kind: "wave" };
    teles.push(t);
    return t;
  }

  /* ---------- 飘字 ---------- */
  const nums = [];
  const v3 = new THREE.Vector3();
  function text(x, y, z, str, cls = "") {
    if (!numbersEl) return;
    let n = nums.find((q) => q.life <= 0);
    if (!n) {
      if (nums.length > 40) return;
      const el = document.createElement("div"); el.className = "num"; numbersEl.appendChild(el);
      n = { el, life: 0 }; nums.push(n);
    }
    n.el.className = "num " + cls; n.el.textContent = str;
    n.x = x + (Math.random() - 0.5) * 0.4; n.y = y; n.z = z; n.life = n.max = cls.includes("big") ? 1.1 : 0.75;
    n.el.style.display = "block";
  }

  function update(dt, camera) {
    // 粒子
    let n = 0;
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i];
      p.life -= dt;
      if (p.life <= 0) { parts.splice(i, 1); continue; }
      p.vy -= p.grav * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      if (p.y < 0.05) { p.y = 0.05; p.vy *= -0.3; p.vx *= 0.7; p.vz *= 0.7; }
      p.rot += dt * 8;
      const s = p.size * Math.min(1, p.life / p.max * 1.5);
      o.position.set(p.x, p.y, p.z); o.rotation.set(p.rot, p.rot * 0.7, 0); o.scale.setScalar(s); o.updateMatrix();
      pMesh.setMatrixAt(n, o.matrix); pMesh.setColorAt(n, col.set(p.color)); n++;
    }
    pMesh.count = n; pMesh.instanceMatrix.needsUpdate = true; if (pMesh.instanceColor) pMesh.instanceColor.needsUpdate = true;
    // 预警圈 / 冲击波
    for (let i = teles.length - 1; i >= 0; i--) {
      const t = teles[i];
      t.t += dt;
      const k = Math.min(1, t.t / t.dur);
      if (t.kind === "tele") { t.m2.scale.setScalar(Math.max(0.01, t.r * k)); }
      else { const r = t.r0 + (t.r1 - t.r0) * k; t.g.scale.setScalar(Math.max(0.01, r)); t.g.material.opacity = 0.85 * (1 - k * 0.6); }
      if (t.t >= t.dur || t.dead) {
        scene.remove(t.g);
        t.g.traverse((m) => { if (m.isMesh) { m.material.dispose(); if (t.kind === "wave") m.geometry.dispose(); } });
        teles.splice(i, 1);
      }
    }
    // 飘字
    for (const q of nums) {
      if (q.life <= 0) continue;
      q.life -= dt; q.y += dt * 1.6;
      if (q.life <= 0) { q.el.style.display = "none"; continue; }
      v3.set(q.x, q.y, q.z).project(camera);
      const sx = (v3.x * 0.5 + 0.5) * innerWidth, sy = (-v3.y * 0.5 + 0.5) * innerHeight;
      q.el.style.transform = `translate(${sx}px, ${sy}px) translate(-50%, -50%) scale(${0.8 + Math.min(1, (q.max - q.life) * 8) * 0.3})`;
      q.el.style.opacity = Math.min(1, q.life * 3);
    }
  }
  function clear() {
    parts.length = 0;
    for (const t of teles) {
      scene.remove(t.g);
      t.g.traverse((m) => { if (m.isMesh) { m.material.dispose(); if (t.kind === "wave") m.geometry.dispose(); } });
    }
    teles.length = 0;
    for (const q of nums) { q.life = 0; q.el.style.display = "none"; }
    pbMesh.count = ebMesh.count = ebCore.count = pMesh.count = 0;
  }
  return { drawBullets, burst, spark, tele, wave, text, update, clear };
}
