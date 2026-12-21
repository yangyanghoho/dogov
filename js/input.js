// 输入：键鼠、触屏双摇杆、手柄，统一成一份状态给游戏逻辑读
// 坐标约定：摄像机朝 -Z 看，屏幕向右 = 世界 +X，屏幕向下 = 世界 +Z
export const input = {
  mode: "kb",                  // kb / touch / pad
  mx: 0, mz: 0,                // 移动方向（-1..1）
  sprint: false,
  fire: false,
  mouse: { x: innerWidth / 2, y: innerHeight / 2, in: false },
  aim: { x: 0, z: 1, mag: 0 }, // 触屏 / 手柄的瞄准方向（屏幕空间换算成世界方向），mag 是推杆力度
  edges: new Set(),            // 本帧按下的一次性动作：roll reload swap slot1 slot2 nade heal bite pause map
};
let enabled = false;
export const setEnabled = (on) => { enabled = on; if (!on) resetAll(); };
export const consume = (k) => input.edges.delete(k);
const press = (k) => { if (enabled) input.edges.add(k); };
let modeCb = null;
export const onMode = (fn) => (modeCb = fn);
function setMode(m) { if (input.mode !== m) { input.mode = m; modeCb?.(m); } }

/* ---------- 键盘 ---------- */
const keys = new Set();
const KEYMAP = { Space: "roll", KeyR: "reload", KeyQ: "swap", Digit1: "slot1", Digit2: "slot2", KeyG: "nade", KeyF: "heal", KeyV: "bite", KeyE: "bite", Escape: "pause", KeyP: "pause", Tab: "map", KeyM: "map" };
addEventListener("keydown", (e) => {
  if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA")) return;
  if (!enabled) return;
  keys.add(e.code);
  if (KEYMAP[e.code] && !e.repeat) press(KEYMAP[e.code]);
  if (["Space", "Tab", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.code)) e.preventDefault();
  setMode("kb");
});
addEventListener("keyup", (e) => keys.delete(e.code));
addEventListener("blur", () => { keys.clear(); input.fire = false; });

/* ---------- 鼠标 ---------- */
let canvasEl = null;
export function bindCanvas(el) {
  canvasEl = el;
  el.addEventListener("mousemove", (e) => { input.mouse.x = e.clientX; input.mouse.y = e.clientY; input.mouse.in = true; if (input.mode !== "kb" && Math.abs(e.movementX) + Math.abs(e.movementY) > 2) setMode("kb"); });
  el.addEventListener("mousedown", (e) => {
    if (!enabled) return;
    setMode("kb");
    if (e.button === 0) input.fire = true;
    if (e.button === 2) press("bite");
  });
  addEventListener("mouseup", (e) => { if (e.button === 0) input.fire = false; });
  el.addEventListener("contextmenu", (e) => e.preventDefault());
  el.addEventListener("wheel", (e) => { if (enabled && Math.abs(e.deltaY) > 10) press("swap"); }, { passive: true });
  el.addEventListener("mouseleave", () => (input.mouse.in = false));
}

/* ---------- 触屏：左边浮动摇杆移动，右边浮动摇杆瞄准（推出去就开火） ---------- */
const sticks = { move: null, aim: null };
let joyEls = null, joyScale = 1;
export function bindTouch(els, scale = 1) {
  joyEls = els; joyScale = scale;
  const zone = els.zone;
  zone.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" || !enabled) return;
    setMode("touch");
    const left = e.clientX < innerWidth * 0.5;
    const k = left ? "move" : "aim";
    if (sticks[k]) return;
    sticks[k] = { id: e.pointerId, ox: e.clientX, oy: e.clientY, x: 0, y: 0 };
    try { zone.setPointerCapture(e.pointerId); } catch {}
    drawStick(k);
    e.preventDefault();
  }, { passive: false });
  zone.addEventListener("pointermove", (e) => {
    for (const k of ["move", "aim"]) {
      const s = sticks[k];
      if (!s || s.id !== e.pointerId) continue;
      const R = 60 * joyScale;
      let dx = e.clientX - s.ox, dy = e.clientY - s.oy;
      const d = Math.hypot(dx, dy);
      if (d > R) {
        // 拖得太远时摇杆中心跟着手指走，手感更自然
        const over = d - R;
        s.ox += (dx / d) * over; s.oy += (dy / d) * over;
        dx = e.clientX - s.ox; dy = e.clientY - s.oy;
      }
      s.x = dx / R; s.y = dy / R;
      drawStick(k);
    }
  });
  const end = (e) => {
    for (const k of ["move", "aim"]) if (sticks[k] && sticks[k].id === e.pointerId) { sticks[k] = null; drawStick(k); }
  };
  zone.addEventListener("pointerup", end);
  zone.addEventListener("pointercancel", end);
  // 按钮：按下即触发；开火按钮按住连发
  for (const b of els.buttons) {
    b.addEventListener("pointerdown", (e) => {
      e.preventDefault(); e.stopPropagation();
      if (!enabled) return;
      setMode("touch");
      const act = b.dataset.act;
      if (act === "fire") { input.touchFire = true; b.classList.add("on"); }
      else press(act);
      b.classList.add("on");
      try { b.setPointerCapture(e.pointerId); } catch {}
    }, { passive: false });
    const up = () => { if (b.dataset.act === "fire") input.touchFire = false; b.classList.remove("on"); };
    b.addEventListener("pointerup", up); b.addEventListener("pointercancel", up);
  }
}
export const setJoyScale = (s) => (joyScale = s);
function drawStick(k) {
  if (!joyEls) return;
  const s = sticks[k], base = joyEls[k], knob = joyEls[k + "Knob"];
  if (!s) { base.hidden = true; return; }
  base.hidden = false;
  const R = 60 * joyScale;
  base.style.width = base.style.height = R * 2 + "px";
  base.style.transform = `translate(${s.ox - R}px, ${s.oy - R}px)`;
  knob.style.transform = `translate(${s.x * R}px, ${s.y * R}px)`;
}
function resetAll() {
  keys.clear(); input.fire = false; input.touchFire = false; input.edges.clear();
  sticks.move = sticks.aim = null; drawStick("move"); drawStick("aim");
}

/* ---------- 手柄 ---------- */
let padPrev = [];
const dz = (v, d = 0.18) => (Math.abs(v) < d ? 0 : (v - Math.sign(v) * d) / (1 - d));
function pollPad() {
  const pads = navigator.getGamepads ? navigator.getGamepads() : [];
  const p = [...pads].find((x) => x && x.connected);
  if (!p) return null;
  const b = p.buttons.map((x) => x.pressed);
  const any = b.some(Boolean) || p.axes.some((a) => Math.abs(a) > 0.3);
  if (any) setMode("pad");
  const edge = (i) => b[i] && !padPrev[i];
  if (enabled) {
    if (edge(0)) press("roll");
    if (edge(2)) press("reload");
    if (edge(3)) press("swap");
    if (edge(4)) press("nade");
    if (edge(5)) press("bite");
    if (edge(1)) press("heal");
    if (edge(9)) press("pause");
    if (edge(8)) press("map");
  }
  padPrev = b;
  return { lx: dz(p.axes[0] || 0), ly: dz(p.axes[1] || 0), rx: dz(p.axes[2] || 0, 0.25), ry: dz(p.axes[3] || 0, 0.25), rt: (p.buttons[7]?.value || 0) > 0.3, ls: !!b[10] };
}

/* ---------- 每帧汇总 ---------- */
export function poll(autoFire) {
  const pad = pollPad();
  let mx = 0, mz = 0;
  if (keys.has("KeyA") || keys.has("ArrowLeft")) mx -= 1;
  if (keys.has("KeyD") || keys.has("ArrowRight")) mx += 1;
  if (keys.has("KeyW") || keys.has("ArrowUp")) mz -= 1;
  if (keys.has("KeyS") || keys.has("ArrowDown")) mz += 1;
  input.sprint = keys.has("ShiftLeft") || keys.has("ShiftRight");
  input.aim.mag = 0;
  if (input.mode === "touch") {
    const m = sticks.move, a = sticks.aim;
    if (m) { mx = m.x; mz = m.y; input.sprint = Math.hypot(m.x, m.y) > 0.98; }
    if (a) {
      const mag = Math.min(1, Math.hypot(a.x, a.y));
      if (mag > 0.15) { input.aim.x = a.x / mag; input.aim.z = a.y / mag; }
      input.aim.mag = mag;
    }
    input.fire = !!input.touchFire || (autoFire && input.aim.mag > 0.35);
  } else if (input.mode === "pad" && pad) {
    mx = pad.lx; mz = pad.ly; input.sprint = pad.ls;
    const mag = Math.min(1, Math.hypot(pad.rx, pad.ry));
    if (mag > 0.2) { input.aim.x = pad.rx / mag; input.aim.z = pad.ry / mag; }
    input.aim.mag = mag;
    input.fire = pad.rt || (autoFire && mag > 0.6);
  }
  const l = Math.hypot(mx, mz);
  if (l > 1) { mx /= l; mz /= l; }
  input.mx = mx; input.mz = mz;
  return input;
}
