// robots.js: humanoid robots at work. One fills the shelves of the 24h shop, one hangs
// the washing in the robotics showroom, one serves the café terrace. They walk, reach and
// carry with jointed arms and legs, show a face on a screen, and greet you when you come close.
import * as T from './three.bundle.js';
import { Kit, KERB, groundY } from './world.js';
const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), damp = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt)), wrap = (d) => Math.atan2(Math.sin(d), Math.cos(d)), v3 = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z), PI = Math.PI;
const kit = () => { const k = new Kit(); k.at(0, 0, 0); return k; }, R = (w, h, d, r) => new T.RoundedBoxGeometry(w, h, d, 4, r), caps = (r, l) => new T.CapsuleGeometry(r, l, 6, 20);
const WHITE = 0xf3f4f2, DARK = 0x23272b, GREY = 0x8d959b, CYAN = '#7fe9f5';

/* ---------- the face: a dark screen with eyes and a mouth, redrawn only when it changes ---------- */
class Face {
  constructor() {
    const c = this.c = document.createElement('canvas'); c.width = 320; c.height = 256; this.g = c.getContext('2d'); this.tex = new T.CanvasTexture(c); this.tex.colorSpace = T.SRGBColorSpace; this.tex.anisotropy = 4;
    this.o = new T.Mesh(new T.CylinderGeometry(0.15, 0.15, 0.158, 28, 1, true, -0.74, 1.48), new T.MeshBasicMaterial({ map: this.tex, transparent: true })); this.o.position.set(0, 0.005, -0.013); this.blink = 2; this.was = ''; this.draw('calm', 0, 0, false);
  }
  draw(mood, lx, ly, shut) {
    const key = mood + lx + '/' + ly + shut; if (key === this.was) return; this.was = key; const g = this.g, X = 160 + lx * 7, Y = 112 + ly * 6; g.clearRect(0, 0, 320, 256); g.fillStyle = '#0d1114'; g.beginPath(); g.roundRect(4, 4, 312, 248, 74); g.fill();
    g.strokeStyle = g.fillStyle = CYAN; g.lineCap = g.lineJoin = 'round'; g.shadowColor = '#35c9dc'; g.shadowBlur = 16;
    for (const s of [-1, 1]) { const x = X + s * 62; g.lineWidth = 15; g.beginPath(); if (mood === 'happy') { g.arc(x, Y + 12, 25, PI * 1.12, PI * 1.88); g.stroke(); } else if (shut) { g.moveTo(x - 20, Y); g.lineTo(x + 20, Y); g.stroke(); } else { g.ellipse(x, Y, 17, mood === 'busy' ? 17 : 26, 0, 0, 7); g.fill(); } }
    g.lineWidth = 10; g.beginPath(); if (mood === 'happy') { g.moveTo(X - 38, Y + 52); g.quadraticCurveTo(X, Y + 104, X + 38, Y + 52); g.closePath(); g.fill(); g.stroke(); g.shadowBlur = 0; g.fillStyle = 'rgba(255,140,120,.75)'; for (const s of [-1, 1]) { g.beginPath(); g.ellipse(X + s * 98, Y + 44, 18, 11, 0, 0, 7); g.fill(); } } else if (mood === 'busy') { g.moveTo(X - 17, Y + 66); g.lineTo(X + 17, Y + 66); g.stroke(); } else { g.moveTo(X - 27, Y + 58); g.quadraticCurveTo(X, Y + 80, X + 27, Y + 58); g.stroke(); }
    g.shadowBlur = 0; this.tex.needsUpdate = true;
  }
  step(dt, mood, lx, ly) { this.blink -= dt; if (this.blink < -0.13) this.blink = 2 + Math.random() * 3.5; this.draw(mood, Math.round(lx * 3), Math.round(ly * 3), this.blink < 0); }
}

/* ---------- two-part limbs ---------- */
const d = v3(), z1 = v3(), x1 = v3(), y1 = v3(), j = v3(), e = v3(), m4 = new T.Matrix4(), q1 = new T.Quaternion(), q2 = new T.Quaternion();
function along(dir, pole, q) { y1.copy(dir).negate(); z1.copy(pole).addScaledVector(dir, -pole.dot(dir)).normalize(); x1.crossVectors(y1, z1); return q.setFromRotationMatrix(m4.makeBasis(x1, y1, z1)); }
function bend(up, low, A, B, target, pole) {                                   // up hangs from its joint along -y; low hangs from its end
  d.copy(target).sub(up.position); const L = clamp(d.length(), 0.12, A + B - 0.002); d.normalize(); const c = (A * A + L * L - B * B) / (2 * A * L), h = A * Math.sqrt(Math.max(0, 1 - c * c));
  z1.copy(pole).addScaledVector(d, -pole.dot(d)).normalize(); j.copy(d).multiplyScalar(A * c).addScaledVector(z1, h); e.copy(d).multiplyScalar(L).sub(j).normalize(); j.normalize(); along(j, pole, q1); up.quaternion.copy(q1); along(e, pole, q2); low.quaternion.copy(q1).invert().multiply(q2);
}
const ARM = [0.27, 0.3], LEG = [0.4, 0.385], HIP = 0.828, SH = 0.425, STEP = 0.92, LEGP = v3(0, 0, 1), ARMP = [v3(-0.55, -0.6, -0.6), v3(0.55, -0.6, -0.6)];

export class Humanoid {
  constructor(M, accent, shadow) {
    const o = this.o = new T.Group(), part = (f) => { const k = kit(), g = new T.Group(); f(k); const b = k.build(M); b.traverse((n) => { if (n.isMesh) { n.castShadow = shadow && n.name !== 'lit'; n.receiveShadow = n.name !== 'lit'; } }); g.add(b); return g; };
    Object.assign(this, { kind: 'humanoid robot', h: 1.66, x: 0, z: 0, y: 0, dir: 0, v: 0, ph: 0, w: 0, lean: 0, hy: 0, hp: 0, mood: 'calm', goal: null, face: 0, want: [v3(), v3()], hand: [v3(-0.27, 0.8, 0.05), v3(0.27, 0.8, 0.05)], free: [true, true], hi: 0, hiAt: -99, look: 0 });
    /* hips, chest, neck */
    o.add(this.hips = part((k) => k.add('gloss', R(0.25, 0.15, 0.17, 0.06), WHITE, { p: [0, 0.01, 0] }).add('gloss', R(0.2, 0.07, 0.18, 0.03), DARK, { p: [0, 0.065, 0] }))); this.hips.position.y = HIP;
    o.add(this.chest = part((k) => { k.cyl('gloss', DARK, 0, 0.12, 0, 0.085, 0.095, 0.14, 24).add('gloss', R(0.35, 0.3, 0.21, 0.085), WHITE, { p: [0, 0.325, 0] }).add('gloss', R(0.25, 0.13, 0.19, 0.06), WHITE, { p: [0, 0.2, 0] }).add('gloss', R(0.235, 0.13, 0.03, 0.014), accent, { p: [0, 0.37, 0.098] }).cyl('gloss', DARK, 0, 0.5, 0, 0.045, 0.055, 0.1, 20).add('gloss', R(0.2, 0.2, 0.07, 0.03), GREY, { p: [0, 0.33, -0.12] }); k.add('lit', new T.SphereGeometry(0.014, 12, 8), 0x7fe9f5, { p: [0, 0.255, 0.098] }); for (const s of [-1, 1]) k.add('gloss', new T.SphereGeometry(0.07, 24, 16), DARK, { p: [s * 0.2, SH, 0] }); })); this.chest.position.y = HIP;
    /* head */
    this.head = part((k) => { k.add('gloss', R(0.245, 0.265, 0.25, 0.1), WHITE); for (const s of [-1, 1]) k.cyl('gloss', accent, s * 0.123, 0.005, -0.005, 0.045, 0.05, 0.025, 24, [0, 0, PI / 2]).add('lit', new T.TorusGeometry(0.03, 0.0035, 6, 24), 0x7fe9f5, { p: [s * 0.137, 0.005, -0.005], r: [0, PI / 2, 0] }); }); this.head.position.set(0, 0.665, 0.01); this.screen = new Face(); this.head.add(this.screen.o); this.chest.add(this.head);
    /* arms with hands, legs with feet */
    this.arms = [-1, 1].map((s) => { const up = part((k) => k.add('gloss', caps(0.047, 0.17), WHITE, { p: [0, -0.13, 0] }).add('gloss', new T.SphereGeometry(0.05, 20, 14), DARK, { p: [0, -ARM[0], 0] }).cyl('gloss', accent, 0, -0.075, 0, 0.0495, 0.0495, 0.02, 24)), low = part((k) => { k.add('gloss', caps(0.04, 0.13), WHITE, { p: [0, -0.115, 0] }).cyl('gloss', DARK, 0, -0.21, 0, 0.026, 0.03, 0.05, 16).add('gloss', R(0.035, 0.09, 0.075, 0.016), DARK, { p: [0, -0.265, 0] }); for (let i = 0; i < 4; i++) k.add('gloss', caps(0.0095, 0.045), DARK, { p: [-s * 0.008, -0.335, -0.028 + i * 0.0187], r: [0, 0, -s * 0.22] }); k.add('gloss', caps(0.0105, 0.035), DARK, { p: [-s * 0.014, -0.275, 0.05], r: [-0.6, 0, -s * 0.3] }); }); up.position.set(s * 0.215, SH, 0); low.position.y = -ARM[0]; up.add(low); this.chest.add(up); return [up, low]; });
    this.legs = [-1, 1].map((s) => { const up = part((k) => k.add('gloss', new T.SphereGeometry(0.07, 20, 14), DARK).add('gloss', caps(0.066, 0.24), WHITE, { p: [0, -0.19, 0] }).add('gloss', new T.SphereGeometry(0.056, 20, 14), DARK, { p: [0, -LEG[0], 0] }).add('gloss', R(0.07, 0.08, 0.04, 0.018), GREY, { p: [0, -LEG[0], 0.045] })), low = part((k) => k.add('gloss', caps(0.05, 0.22), WHITE, { p: [0, -0.18, 0] }).cyl('gloss', accent, 0, -0.09, 0, 0.0545, 0.0545, 0.02, 24).cyl('gloss', DARK, 0, -0.35, 0, 0.03, 0.035, 0.06, 16)), foot = part((k) => k.add('gloss', R(0.1, 0.065, 0.225, 0.028), DARK, { p: [0, -0.035, 0.035] }).add('gloss', R(0.09, 0.05, 0.13, 0.024), WHITE, { p: [0, 0.0, 0.03] })); up.position.set(s * 0.088, HIP - 0.01, 0); low.position.y = -LEG[0]; up.add(low); o.add(up, foot); return [up, low, foot]; });
    if (!shadow) { const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'), gr = g.createRadialGradient(32, 32, 2, 32, 32, 31); gr.addColorStop(0, 'rgba(0,0,0,.5)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(0, 0, 64, 64); const s = new T.Mesh(new T.PlaneGeometry(0.72, 0.72).rotateX(-PI / 2), new T.MeshBasicMaterial({ map: new T.CanvasTexture(c), transparent: true, depthWrite: false })); s.position.y = 0.016; o.add(s); }
  }
  mid(out) { return out.copy(this.hand[0]).add(this.hand[1]).multiplyScalar(0.5); }
  out(p) { const s = Math.sin(this.dir), c = Math.cos(this.dir); return p.set(this.x + p.x * c + p.z * s, p.y, this.z - p.x * s + p.z * c); }       // from the robot's own frame to the room's
  /* you: where the visitor is, in the same frame as the robot; greet: may it stop now and wave? */
  step(dt, t, you, greet) {
    const ux = you.x - this.x, uz = you.z - this.z, ud = Math.hypot(ux, uz), near = ud < 6.2; this.near = near;
    if (near && greet && this.hi <= 0 && t - this.hiAt > 24) { this.hi = 3; this.hiAt = t; this.onHi?.(); } const hi = this.hi > 0; if (hi) this.hi -= dt;
    let want = this.face, far = 0; if (this.goal && !hi && !this.hold) { const gx = this.goal[0] - this.x, gz = this.goal[1] - this.z; far = Math.hypot(gx, gz); if (far > 0.1) want = Math.atan2(gx, gz); const off = Math.abs(wrap(want - this.dir)), sp = far > 0.012 ? Math.min(0.72, far * 2.6 + 0.04) * (far > 0.1 ? clamp(1.35 - off, 0, 1) : 1) : 0; this.v = damp(this.v, sp, 7, dt); const s = Math.min(far, this.v * dt); if (far > 1e-4) { this.x += gx / far * s; this.z += gz / far * s; } this.ph += s / STEP * 2 * PI; } else this.v = damp(this.v, 0, 9, dt);
    if (hi) want = Math.atan2(ux, uz); const dd = wrap(want - this.dir); this.dir += dd * (1 - Math.exp(-5.5 * dt)); this.there = far < 0.03 && Math.abs(dd) < 0.12 && !hi && !this.hold; this.w = damp(this.w, clamp(this.v / 0.3, 0, 1), 9, dt); const turning = clamp(Math.abs(dd) * 1.2, 0, 1) * (1 - this.w); if (turning > 0.05) this.ph += dt * 6 * turning;
    const o = this.o, w = this.w, ph = this.ph; o.position.set(this.x, this.y, this.z); o.rotation.y = this.dir;
    /* legs: a foot on the ground moves back exactly as fast as the body moves on */
    const bob = -0.012 - 0.018 * w * (0.5 + 0.5 * Math.cos(2 * ph)); this.hips.position.y = HIP + bob; this.chest.position.y = HIP + bob; this.hips.rotation.y = 0.1 * w * Math.sin(ph);
    this.legs.forEach(([up, low, foot], i) => { let p = (ph / (2 * PI) + i * 0.5) % 1; if (p < 0) p += 1; const st = p < 0.5, k = st ? p * 2 : (p - 0.5) * 2, s = STEP / 4, fz = (st ? s - 2 * s * k : -s + 2 * s * (k * k * (3 - 2 * k))) * w, fy = st ? 0 : Math.sin(k * PI) * (0.075 * w + 0.03 * turning), tilt = (st ? (k > 0.75 ? (k - 0.75) * 1.3 : 0) : (1 - k) * 0.35 - k * 0.2) * w; up.position.y = HIP - 0.01 + bob; foot.position.set((i ? 1 : -1) * 0.092, 0.082 + fy, fz - 0.005); foot.rotation.x = tilt; bend(up, low, LEG[0], LEG[1], foot.position, LEGP); });
    /* arms: what the work asks for, or a loose swing */
    const breath = Math.sin(t * 1.6) * 0.004; this.chest.rotation.x = this.chestX = damp(this.chestX || 0, hi ? 0 : this.lean, 5, dt); this.chest.rotation.y = -0.1 * w * Math.sin(ph); this.chest.updateMatrix(); const inv = m5.copy(this.chest.matrix).invert();
    this.arms.forEach(([up, low], i) => { const s = i ? 1 : -1, T0 = tg; if (hi && i === 0) T0.set(-0.36 + 0.09 * Math.sin(t * 9), 1.58, 0.2); else if (this.free[i]) T0.set(s * 0.27, 0.775 + breath, 0.06 - s * 0.17 * w * Math.sin(ph + PI / 2)); else T0.copy(this.want[i]); this.hand[i].lerp(T0, 1 - Math.exp(-(hi ? 7 : 8.5) * dt)); e2.copy(this.hand[i]).applyMatrix4(inv); bend(up, low, ARM[0], ARM[1], e2, ARMP[i]); });
    /* the head follows the work, or you */
    let ty = this.look, tp = this.lean * 0.5 + (this.down || 0); const ry = wrap(Math.atan2(ux, uz) - this.dir), sees = near && Math.abs(ry) < 1.75; if (sees) { ty = clamp(ry, -1.15, 1.15); tp = clamp(-(1.6 - 1.5) / Math.max(1, ud), -0.3, 0.3) - this.chestX; } this.hy = damp(this.hy, ty, 5, dt); this.hp = damp(this.hp, tp, 5, dt); this.head.rotation.set(this.hp, this.hy, hi ? 0.07 * Math.sin(t * 4.5) : 0); this.screen.step(dt, hi || sees ? 'happy' : this.mood, clamp(ty - this.hy, -1, 1), this.down ? 0.7 : 0);
  }
}
const m5 = new T.Matrix4(), tg = v3(), e2 = v3(), P = v3(), U = v3();

/* ---------- a job is a list of steps. Each waits until the robot is there and the time is up ---------- */
class Job {
  constructor(bot, steps) { this.bot = bot; this.steps = steps; this.i = 0; this.u = 0; this.begun = false; }
  step(dt, t, you) {
    const b = this.bot, s = this.steps[this.i]; if (!this.begun) { this.begun = true; this.u = 0; b.goal = s.at || [b.x, b.z]; if (s.face != null) b.face = s.face; b.lean = s.lean || 0; b.down = s.down || 0; b.mood = s.mood || 'calm'; b.look = s.look || 0; for (const i of [0, 1]) { const h = s.hands ? s.hands[i] : null; b.free[i] = !h; if (h) b.want[i].set(...h); } s.start?.(); }
    b.step(dt, t, you, !!s.free); if (b.there) this.u += dt; if (b.there && this.u >= (s.d || 0)) { s.end?.(); this.begun = false; this.i = (this.i + 1) % this.steps.length; }
  }
}
/* something carried: it stays where it was put, or follows the hands */
class Thing { constructor(o) { this.o = o; this.by = null; this.off = v3(); this.p = v3(); this.ry = 0; } put(x, y, z, ry = 0) { this.by = null; this.to = v3(x, y, z); this.ry = ry; if (!this.seen) { this.seen = 1; this.o.position.copy(this.to); this.o.rotation.y = ry; } return this; } take(b, one, x = 0, y = 0, z = 0) { this.by = b; this.one = one; this.off.set(x, y, z); return this; }
  step(dt) { const o = this.o; if (this.by) { const b = this.by; (this.one == null ? b.mid(P) : P.copy(b.hand[this.one])).add(this.off); b.out(P); o.position.lerp(P, 1 - Math.exp(-26 * dt)); o.rotation.y += wrap(b.dir + this.ry - o.rotation.y) * (1 - Math.exp(-16 * dt)); } else if (this.to) { o.position.lerp(this.to, 1 - Math.exp(-14 * dt)); o.rotation.y += wrap(this.ry - o.rotation.y) * (1 - Math.exp(-14 * dt)); } } }
const mesh = (M, f) => { const k = kit(), g = new T.Group(); f(k); const b = k.build(M); b.traverse((n) => { if (n.isMesh) n.castShadow = false; }); g.add(b); return g; };
const two = (w, y, z) => [[-w, y, z], [w, y, z]];

class Room {                                                                     // a robot at work inside a shop; everything is in the shop's own frame
  constructor(M, s, parent, accent) { this.s = s; this.g = new T.Group(); this.g.applyMatrix4(s.frame); this.g.updateMatrixWorld(true); parent.add(this.g); this.inv = s.frame.clone().invert(); this.bot = new Humanoid(M, accent, false); this.bot.y = 0.004; this.g.add(this.bot.o); this.things = []; this.cx = s.x; }
  step(dt, W) { const you = U.set(W.you.x, 0, W.you.z).applyMatrix4(this.inv); this.bot.onHi ||= () => W.onHello?.(this.says); this.job.step(dt, W.t, you); for (const q of this.things) q.step(dt); this.after?.(dt, W.t); }
}
/* ---------- the 24h shop: from the delivery trolley to the shelf ---------- */
export class Shelves extends Room {
  constructor(M, s, parent) {
    super(M, s, parent, 0x1fa38a); this.says = 'a humanoid fills the shelves of the 24h shop. it saw you, and waved.'; const b = this.bot, T0 = [-1.28, -1.1], ROW = -1.84, TOP = 1.445, N = 6, C = [0xe2483d, 0xf0b429, 0x1f6fc9, 0x4b9b5a, 0xf08a72, 0x7a5bb5];
    this.g.add(mesh(M, (k) => { k.box('paint', 0xf4f5f4, -0.3, 1.43, -1.85, 2.2, 0.025, 0.3).box('gloss', 0xffffff, -0.3, 1.418, -1.697, 2.2, 0.05, 0.008);                      // the empty top shelf
      k.box('metal', 0x9aa2a8, -1.88, 0.17, -1.1, 0.52, 0.035, 0.66); for (const a of [-1, 1]) for (const c of [-1, 1]) k.cyl('paint', 0x1b1d1f, -1.88 + a * 0.2, 0.075, -1.1 + c * 0.27, 0.06, 0.06, 0.035, 16, [0, 0, PI / 2]); for (const c of [-1, 1]) k.cyl('metal', 0x9aa2a8, -2.13, 0.6, -1.1 + c * 0.3, 0.013, 0.013, 0.86, 10); k.cyl('metal', 0x9aa2a8, -2.13, 1.03, -1.1, 0.013, 0.013, 0.6, 10, [PI / 2, 0, 0]);
      const B = 0xc59a66; k.box('paint', B, -1.88, 0.35, -1.1, 0.46, 0.32, 0.56).box('paint', 0xe4cfa6, -1.88, 0.511, -1.1, 0.46, 0.002, 0.06); k.box('paint', B, -1.88, 0.525, -1.1, 0.44, 0.02, 0.54).box('paint', B, -2.09, 0.66, -1.1, 0.02, 0.26, 0.54).box('paint', B, -1.67, 0.66, -1.1, 0.02, 0.26, 0.54).box('paint', B, -1.88, 0.66, -1.36, 0.42, 0.26, 0.02).box('paint', B, -1.88, 0.66, -0.84, 0.42, 0.26, 0.02).box('paint', 0x8a6a40, -1.88, 0.535, -1.1, 0.4, 0.002, 0.5); }));   // an open box on a trolley
    const items = C.map((c, i) => { const q = new Thing(mesh(M, (k) => { k.add('gloss', R(0.25, 0.19, 0.14, 0.012), c, { p: [0, 0.095, 0] }).box('gloss', 0xfbf7ec, 0, 0.1, 0.0712, 0.19, 0.095, 0.001).cyl('gloss', [0xf0b429, 0xe2483d, 0xf3f1ea, 0xf0b429, 0x1f6fc9, 0xf3f1ea][i], -0.045, 0.1, 0.0722, 0.03, 0.03, 0.001, 20, [PI / 2, 0, 0]).box('gloss', 0x2a2d31, 0.04, 0.112, 0.0722, 0.06, 0.012, 0.001).box('gloss', 0x8d959b, 0.04, 0.088, 0.0722, 0.06, 0.008, 0.001); })); this.g.add(q.o); return q; }); this.things = items;
    const box = (q) => { q.seen = 0; q.put(-1.86, 0.6, -1.1, PI / 2); q.o.visible = false; }; items.forEach(box); const steps = [];
    items.forEach((q, i) => { const x = 0.55 - i * 0.34;
      steps.push({ at: T0, face: -PI / 2, d: 0.15, free: true }, { face: -PI / 2, hands: two(0.135, 0.8, 0.5), lean: 0.5, down: 0.25, d: 0.65, mood: 'busy', end: () => { q.o.visible = true; q.take(b, null, 0, -0.1, 0.02); q.ry = PI; } }, { face: -PI / 2, hands: two(0.135, 1.05, 0.33), d: 0.4 },
        { at: [x, -1.3], face: PI, hands: two(0.135, 1.1, 0.33), d: 0.15 }, { face: PI, hands: two(0.135, TOP + 0.12, 0.47), lean: 0.06, down: -0.1, mood: 'busy', d: 0.75, end: () => q.put(x, TOP, ROW, 0) }, { face: PI, hands: two(0.2, TOP + 0.05, 0.36), d: 0.25, mood: 'happy' }); });
    steps.push({ at: [-0.5, -1.02], face: 0, d: 3.2, mood: 'happy', free: true, end: () => items.forEach(box) }); b.x = T0[0]; b.z = T0[1]; b.dir = b.face = -PI / 2; this.job = new Job(b, steps);
  }
}
/* ---------- the showroom: a home robot takes the washing from the basket and hangs it up ---------- */
export class Laundry extends Room {
  constructor(M, s, parent) {
    super(M, s, parent, 0xf08a3c); this.says = 'a home robot shows how it hangs the washing. it saw you, and waved.'; const b = this.bot, Z = -1.3, Y = 1.3, X0 = 3.02, ZB = -2.02, TX = 2.42;
    this.g.add(mesh(M, (k) => { for (const x of [3.12, 5.34]) k.cyl('metal', 0xb9bec2, x, Y / 2 + 0.02, Z, 0.014, 0.014, Y, 12).cyl('metal', 0xb9bec2, x, 0.02, Z, 0.014, 0.014, 0.5, 12, [PI / 2, 0, 0]); k.cyl('metal', 0xb9bec2, 4.23, Y + 0.02, Z, 0.012, 0.012, 2.3, 12, [0, 0, PI / 2]);
      k.add('wood', R(0.5, 0.035, 0.5, 0.012), 0xd8b68c, { p: [TX, 0.56, ZB] }); for (const a of [-1, 1]) for (const c of [-1, 1]) k.cyl('wood', 0xc99a5e, TX + a * 0.2, 0.27, ZB + c * 0.2, 0.016, 0.013, 0.54, 10); k.add('wood', new T.CylinderGeometry(0.22, 0.18, 0.24, 28, 1, true), 0xb98452, { p: [TX, 0.7, ZB] }).add('wood', new T.TorusGeometry(0.22, 0.014, 8, 36), 0xa9774a, { p: [TX, 0.82, ZB], r: [PI / 2, 0, 0] }).cyl('wood', 0xa9774a, TX, 0.64, ZB, 0.19, 0.19, 0.02, 28); for (const [x, z, c] of [[-0.06, 0.05, 0xf3f1ea], [0.08, -0.03, 0x9fd0ee], [0, 0.1, 0xf6b7a8], [0.02, -0.1, 0xf9d77a]]) k.add('cloth', new T.SphereGeometry(0.105, 16, 10), c, { p: [TX + x, 0.79, ZB + z], s: [1, 0.6, 1] }); }));
    const shape = (p) => { const h = new T.Shape(); p.forEach(([x, y], i) => (i ? h.lineTo(x, y) : h.moveTo(x, y))); h.closePath(); return new T.ExtrudeGeometry(h, { depth: 0.014, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.006, bevelSegments: 2 }); }, mir = (p) => p.concat(p.slice().reverse().filter(([x]) => x).map(([x, y]) => [-x, y]));
    const S = [[mir([[0, -0.07], [0.07, -0.035], [0.18, -0.08], [0.29, -0.24], [0.22, -0.3], [0.165, -0.24], [0.17, -0.62]]), 0xe86a54], [mir([[0, -0.02], [0.2, -0.02], [0.2, -0.66]]), 0x7fb6dd], [mir([[0, -0.04], [0.155, -0.04], [0.18, -0.76], [0.04, -0.76], [0, -0.28]]), 0xf0c04a]];
    const wear = S.map(([p, c], i) => { const q = new Thing(mesh(M, (k) => { k.add('cloth', shape(p), c, { p: [0, 0, -0.007] }); if (i === 1) for (const y of [-0.55, -0.59]) k.box('cloth', 0xf6f3ea, 0, y, 0, 0.414, 0.018, 0.03); if (i === 2) k.box('cloth', 0xd9a52e, 0, -0.06, 0, 0.325, 0.035, 0.03); for (const a of [-1, 1]) k.box('wood', 0xa9774a, a * 0.12, 0.0, 0, 0.014, 0.065, 0.034); })); this.g.add(q.o); return q; }); this.things = wear;
    const back = (q) => { q.seen = 0; q.put(TX, 0.86, ZB, -PI / 2); q.o.scale.y = q.sy = 0.12; q.o.visible = false; }; wear.forEach(back); const steps = [];
    wear.forEach((q, i) => { const x = 4.98 - i * 0.6;
      steps.push({ at: [X0, ZB], face: -PI / 2, d: 0.2, free: true }, { face: -PI / 2, hands: two(0.13, 0.9, 0.52), lean: 0.38, down: 0.2, mood: 'busy', d: 0.7, end: () => { q.o.visible = true; q.take(b, null, 0, 0.03, 0.02); q.ry = 0; } }, { face: -PI / 2, hands: two(0.13, 1.46, 0.36), d: 0.7, mood: 'happy', start: () => { q.sy = 1; } },
        { at: [x, ZB], face: 0, hands: two(0.13, 1.42, 0.36), d: 0.15 }, { at: [x, Z - 0.42], face: 0, hands: two(0.12, Y + 0.06, 0.38), d: 0.3, mood: 'busy' }, { face: 0, hands: two(0.12, Y - 0.02, 0.41), lean: 0.05, down: 0.25, mood: 'busy', d: 0.7, end: () => q.put(x, Y + 0.02, Z, 0) }, { face: 0, hands: two(0.2, Y + 0.02, 0.26), d: 0.35, mood: 'happy' }, { at: [x, ZB], face: 0, d: 0 }); });
    steps.push({ at: [3.38, ZB + 0.1], face: 0, d: 3.6, mood: 'happy', free: true, end: () => wear.forEach(back) }); b.x = X0; b.z = ZB; b.dir = b.face = -PI / 2; this.job = new Job(b, steps); this.after = (dt, t) => wear.forEach((q, i) => { q.o.scale.y = damp(q.o.scale.y, q.sy, 4, dt); q.o.rotation.x = q.by ? 0 : 0.025 * Math.sin(t * 1.3 + i); });
  }
}
/* ---------- the café terrace: coffee to two tables, and the empty cups back ---------- */
export class Waiter {
  constructor(scene, M, sets) {
    const b = this.bot = new Humanoid(M, 0xd6483b, true), z = sets[0][1], A = sets[0][0], B = sets[1][0], TY = 0.75 + KERB; this.says = 'a humanoid serves the café terrace. it saw you, and waved.'; scene.add(b.o);
    Object.assign(this, { kind: 'humanoid robot', o: b.o, h: 1.66 }); b.x = (A + B) / 2; b.z = z; b.y = groundY(b.x, z); const cup = () => new Thing(mesh(M, (k) => k.cyl('gloss', 0xfdfbf5, 0, 0.006, 0, 0.07, 0.05, 0.012, 24).cyl('gloss', 0xfdfbf5, 0, 0.045, 0, 0.042, 0.03, 0.068, 20).cyl('gloss', 0x3a1f10, 0, 0.0775, 0, 0.037, 0.037, 0.004, 18).add('gloss', new T.TorusGeometry(0.018, 0.005, 6, 14), 0xfdfbf5, { p: [0.048, 0.045, 0] })));
    const tray = this.tray = new Thing(mesh(M, (k) => k.cyl('gloss', 0x5b3a24, 0, 0.006, 0, 0.17, 0.16, 0.014, 32).add('gloss', new T.TorusGeometry(0.168, 0.008, 8, 40), 0x3c2618, { p: [0, 0.014, 0], r: [PI / 2, 0, 0] }))), c = [cup(), cup()]; this.things = [tray, ...c]; for (const q of this.things) { q.o.position.set(b.x, 1, z); scene.add(q.o); }
    const HOLD = [0.25, 1.02, 0.33], dy = b.y, on = (q, i) => q.take(b, 1, -0.04 + i * 0.075 - 0.02, 0.045 + dy, 0.05 - i * 0.07); tray.take(b, 1, -0.03, 0.03 + dy, 0.02); c.forEach(on);
    const trip = (i, give) => { const s = i ? 1 : -1, tx = i ? B - 0.3 : A + 0.3, x = tx - s * 0.48, f = s * PI / 2, H = (p) => [p, HOLD]; return [{ at: [x, z], face: f, hands: H(null), d: 0.35, free: true }, ...(give ? [{ face: f, hands: H([0.12, 1.12, 0.36]), d: 0.5, mood: 'busy', down: 0.2, end: () => c[i].take(b, 0, 0, -0.04 + dy, 0.03) }, { face: f, hands: H([-0.06, 0.82, 0.47]), lean: 0.22, d: 0.8, mood: 'happy', end: () => c[i].put(tx, TY, z, 0) }] : [{ face: f, hands: H([-0.06, 0.82, 0.47]), lean: 0.22, d: 0.8, mood: 'busy', end: () => c[i].take(b, 0, 0, -0.04 + dy, 0.03) }, { face: f, hands: H([0.12, 1.12, 0.36]), d: 0.6, down: 0.2, end: () => on(c[i], i) }]), { face: f, hands: H(null), d: 1.1, mood: 'happy', free: true }]; };
    const wait = { at: [(A + B) / 2, z], face: 0, hands: [null, HOLD], d: 3, mood: 'happy', free: true }; this.job = new Job(b, [...trip(0, 1), ...trip(1, 1), wait, ...trip(0, 0), ...trip(1, 0), wait]); this.sync();
  }
  sync() { const b = this.bot; this.x = b.x; this.z = b.z; this.y = b.y; this.dir = b.dir; this.v = b.v; }
  step(dt, W) { const d = Math.hypot(this.x - W.eye.x, this.z - W.eye.z); this.o.visible = d < 60; for (const q of this.things) q.o.visible = d < 40; if (d > 46) return; this.bot.onHi ||= () => W.onHello?.(this.says); const b = this.bot, sx = Math.sin(b.dir), cz = Math.cos(b.dir); b.hold = W.people.some((p) => { const x = p.x - b.x, z = p.z - b.z, f = x * sx + z * cz; return !p.sitting && f > 0 && f < 0.95 && Math.abs(x * cz - z * sx) < 0.5; }); this.job.step(dt, W.t, W.you); for (const q of this.things) q.step(dt); this.sync(); }
}
