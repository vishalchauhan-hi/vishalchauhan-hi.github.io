// life.js: whoever moves on the street. People, cars, the smart pole, a delivery robot.
import * as T from './three.bundle.js';
import { groundY, ROAD, FRONT, END, Kit, rng } from './world.js';
import { Person } from './people.js';
import { buildWonders } from './wonders.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), lerp = (a, b, t) => a + (b - a) * t, damp = (a, b, k, dt) => lerp(a, b, 1 - Math.exp(-k * dt));
const turn = (a, b, k, dt) => { let d = (b - a + Math.PI) % (2 * Math.PI) - Math.PI; if (d < -Math.PI) d += 2 * Math.PI; return a + d * (1 - Math.exp(-k * dt)); };
export const CROSS = 2.4, KERBZ = ROAD + 0.75;                            // half width of the crossing; where people wait
const LANE = 1.75, CYAN = 0x24a9b8, X0 = END - 1, R = 4;

/* ---------- people ---------- */
const inRoad = (p) => Math.abs(p.z) < ROAD + 0.15;
export const atKerb = (p) => Math.abs(p.x) < CROSS + 0.5 && Math.abs(p.z) >= ROAD + 0.15 && Math.abs(p.z) < ROAD + 1.75;

/* ---------- cars ---------- */
const STREET = 2 * (X0 - R), ARC = R * Math.PI / 2, LEAD = 16, LOOP = 2 * (LEAD + ARC) + STREET;
function track(s) {                                                         // eastbound lane; the other direction is this turned by 180 degrees
  if (s < LEAD) return [-X0, -LANE - R - LEAD + s, 0]; s -= LEAD;
  if (s < ARC) { const a = s / R; return [-X0 + R - R * Math.cos(a), -LANE - R + R * Math.sin(a), a]; } s -= ARC;
  if (s < STREET) return [-X0 + R + s, -LANE, Math.PI / 2]; s -= STREET;
  if (s < ARC) { const a = s / R; return [X0 - R + R * Math.sin(a), -LANE - R + R * Math.cos(a), Math.PI / 2 + a]; } s -= ARC;
  return [X0, -LANE - R - s, Math.PI];
}
const S0 = LEAD + ARC + STREET / 2;                                          // track position of the crossing
class Car {
  constructor(gltf, scene, way, s, paint, second) {
    const g = this.o = new T.Group(), b = this.body = gltf.scene.clone(true); g.add(b); this.way = way; this.s = s; this.v = 8; this.vmax = 7.6 + Math.random() * 1.2; this.kind = 'car'; this.wheels = []; this.state = 'cruise'; this.wait = 0; this.h = 1.2; this.pitch = 0; this.brakeM = [];
    b.traverse((m) => { if (/^Wheel(Front|Rear)[LR]$/.test(m.name)) { m.rotation.set(0, 0, 0); this.wheels.push(m); } if (!m.isMesh) return; m.castShadow = m.receiveShadow = true; const n = m.material.name; if (/^Paint 1/.test(n)) { m.material = m.material.clone(); Object.assign(m.material, { metalness: 0.25, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.04 }); m.material.color.set(paint); } if (/^Paint 2/.test(n)) { m.material = m.material.clone(); m.material.color.set(second); m.material.metalness = 0.6; m.material.roughness = 0.35; } if (n === 'Glass') { m.castShadow = false; m.renderOrder = 2; } if (n === 'Brakelight') { m.material = m.material.clone(); this.brakeM.push(m.material); } if (n === 'Headlight') { m.material = m.material.clone(); this.head = m.material; } if (/Interior 3/.test(n)) { m.material = m.material.clone(); m.material.color.set(0xb9a58a); } });
    // the car's own light: a slim bar under the windscreen, and the same colour laid on the road ahead of it
    this.barM = new T.MeshBasicMaterial({ color: CYAN, fog: false }); if (!Car.pts) { gltf.scene.updateMatrixWorld(true); const rc = new T.Raycaster(); Car.pts = []; for (let i = 0; i <= 20; i++) { const u = i / 10 - 1, x = u * 0.7, z = 1.72 - 0.22 * u * u; rc.set(new T.Vector3(x, 3, z), new T.Vector3(0, -1, 0)); const h = rc.intersectObject(gltf.scene, true)[0]; Car.pts.push(new T.Vector3(x, (h ? h.point.y : 0.7) + 0.012, z)); } } const pts = Car.pts; this.bar = new T.Mesh(new T.TubeGeometry(new T.CatmullRomCurve3(pts), 30, 0.02, 8), this.barM); g.add(this.bar);
    this.beamM = new T.ShaderMaterial({ transparent: true, depthWrite: false, blending: T.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -5, uniforms: { a: { value: 0 }, t: { value: 0 } }, vertexShader: 'varying vec2 u; void main() { u = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }', fragmentShader: 'varying vec2 u; uniform float a, t; void main() { float s = smoothstep(.36, .5, abs(fract(u.y * 5. - t) - .5) * 1.) ; float e = smoothstep(0., .16, u.x) * smoothstep(1., .84, u.x) * smoothstep(0., .1, u.y) * smoothstep(1., .55, u.y); gl_FragColor = vec4(vec3(.05, .62, .74) * (s * 1.5 + .22) * e * a, 1.); }' }); this.beam = new T.Mesh(new T.PlaneGeometry(1.9, 5.2).rotateX(-Math.PI / 2).rotateY(Math.PI), this.beamM); this.beam.position.set(0, 0.02, 4.9); g.add(this.beam);
    const sh = document.createElement('canvas'); sh.width = 64; sh.height = 128; const c = sh.getContext('2d'); c.filter = 'blur(7px)'; c.fillStyle = '#000'; c.fillRect(13, 14, 38, 100); this.under = new T.Mesh(new T.PlaneGeometry(2.6, 5.2).rotateX(-Math.PI / 2), new T.MeshBasicMaterial({ map: new T.CanvasTexture(sh), transparent: true, opacity: 0.75, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 })); this.under.position.y = 0.012; g.add(this.under);
    this.beams = new T.Mesh(new T.PlaneGeometry(5, 11).rotateX(-Math.PI / 2), Car.lampMat()); this.beams.position.set(0, 0.016, 7.4); g.add(this.beams); scene.add(g); this.yaw = 0;
  }
  static lampMat() { if (!Car.lm) { const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d'); for (const x of [44, 84]) { const q = g.createRadialGradient(x, 84, 2, x, 78, 60); q.addColorStop(0, 'rgba(225,235,255,.8)'); q.addColorStop(1, 'rgba(225,235,255,0)'); g.fillStyle = q; g.fillRect(0, 0, 128, 128); } Car.lm = new T.MeshBasicMaterial({ map: new T.CanvasTexture(c), transparent: true, opacity: 0, blending: T.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }); } return Car.lm; }
  get lane() { return -LANE * this.way; }
  step(dt, W) {
    const rel = this.s - S0, A = 2.6; let tgt = this.vmax, hard = false; const people = W.people, stopAt = (d) => { tgt = Math.min(tgt, Math.sqrt(Math.max(0, 2 * A * (d - 0.15)))); if (d < this.v * this.v / (2 * 5.2)) hard = true; };
    if (this.s < LEAD + ARC || this.s > LEAD + ARC + STREET - 6) tgt = 4.2;
    let need = false; for (const p of people) { if (p.sitting) continue; const on = inRoad(p) && Math.abs(p.x) < CROSS + 1.1; if (on && !(Math.sign(p.vz || 0) === Math.sign(this.lane) === false && 0)) { const past = Math.sign(p.vz || 0) !== 0 && (p.z - this.lane) * Math.sign(p.vz) > 1.9; if (!past) need = true; } if (p.intent && atKerb(p)) need = true; }
    if (W.poleBusy) need = true;
    const toLine = -9.95 - rel; if (need && toLine > -1.1 && (this.state !== 'cruise' || toLine > this.v * this.v / (2 * 4.6))) { stopAt(Math.max(0, toLine)); this.state = this.v < 0.15 ? 'wait' : 'yield'; } else if (this.state !== 'cruise') { this.state = this.v < 5 ? 'go' : 'cruise'; }
    const px = this.o.position.x, pz = this.o.position.z, hx = Math.sin(this.yaw), hz = Math.cos(this.yaw); let blocked = false; for (const p of [...people, ...W.things]) { if (p.sitting) continue; const dx = p.x - px, dz = p.z - pz, f = dx * hx + dz * hz, l = Math.abs(dx * hz - dz * hx); if (f > 0 && f < 26 && l < 1.55 + (inRoad(p) ? 0.25 : -0.3) && Math.abs(p.z) < ROAD + 0.1) { stopAt(f - 3.7); blocked = true; } }
    let gap = 1e9; for (const c of W.cars) if (c !== this && c.way === this.way) { const d = ((c.s - this.s) % LOOP + LOOP) % LOOP; gap = Math.min(gap, d - 4.5); } if (gap < 30) { tgt = Math.min(tgt, Math.sqrt(Math.max(0, 2 * 2 * (gap - 1.6)))); }
    const a = tgt > this.v ? 1.9 : hard ? 8.5 : 3.4, v0 = this.v; this.v = tgt > this.v ? Math.min(tgt, this.v + a * dt) : Math.max(tgt, this.v - a * dt); if (hard && blocked && v0 > 2.5) W.onHard?.(this);
    this.wait = this.v < 0.15 ? this.wait + dt : 0; this.s = (this.s + this.v * dt) % LOOP; const acc = (this.v - v0) / Math.max(dt, 1e-3); this.pitch = damp(this.pitch, clamp(-acc * 0.0042, -0.02, 0.035), 6, dt); this.braking = acc < -0.4 || this.v < 0.1;
    let [x, z, yaw] = track(this.s); if (this.way < 0) { x = -x; z = -z; yaw += Math.PI; } this.x = x; this.z = z; this.yaw = yaw; this.o.position.set(x, 0, z); this.o.rotation.y = yaw; this.body.rotation.x = this.base + this.pitch; for (const w of this.wheels) w.rotation.x += this.v * dt / 0.36;
    const on = W.carLight && (this.state === 'yield' || this.state === 'wait') ? 1 : 0; this.glow = damp(this.glow || 0, on, 7, dt); const pulse = this.state === 'wait' ? 1 : 0.72 + 0.28 * Math.sin(W.t * 9); this.bar.visible = W.carLight; this.barM.color.setHex(CYAN).multiplyScalar(0.12 + this.glow * pulse * (W.night ? 3.6 : 4.5)); this.beam.visible = this.glow > 0.02; this.beamM.uniforms.a.value = this.glow * (W.night ? 1.1 : 1.5); this.beamM.uniforms.t.value = W.t * 0.9;
    for (const m of this.brakeM) m.emissiveIntensity = this.braking ? 7 : W.night ? 1.6 : 0.5; if (this.head) this.head.emissiveIntensity = W.night ? 9 : 2.5; this.beams.visible = W.night;
  }
}

/* ---------- the smart pole (the real model, always on its wheeled base) ---------- */
class Pole {
  constructor(gltf, scene) {
    this.o = gltf.scene; this.kind = 'smart pole'; this.h = 1.9; this.home = [3.15, 5.25]; [this.x, this.z] = this.home; this.dir = Math.PI; this.v = 0; this.wheels = []; this.word = ''; this.st = 'home';
    this.c = document.createElement('canvas'); this.c.width = 512; this.c.height = 64; this.tex = new T.CanvasTexture(this.c); this.tex.colorSpace = T.SRGBColorSpace; this.tex.flipY = false;
    this.o.traverse((m) => { if (!m.isMesh) return; m.castShadow = m.receiveShadow = true; if (/^Wheel/.test(m.name)) { m.rotation.order = 'YXZ'; this.wheels.push(m); } if (m.material.name === 'SP_LED' || m.name === 'LED_Display') { this.led = m; m.material = new T.MeshBasicMaterial({ map: this.tex, side: m.material.side }); m.castShadow = false; } }); scene.add(this.o); this.say('');
  }
  say(w) { if (w === this.word && this.said) return; this.said = true; this.word = w; const g = this.c.getContext('2d'); g.fillStyle = '#07080a'; g.fillRect(0, 0, 512, 64); if (w) { g.fillStyle = w === 'WALK' ? 'rgb(40,235,110)' : 'rgb(255,48,36)'; g.font = 'bold 40px Arial, Helvetica, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; for (const x of [0, 128, 256, 384, 512]) { g.save(); g.translate(x, 34); const k = 92 / g.measureText(w).width; g.scale(k, 1.15); g.fillText(w, 0, 0); g.restore(); } } g.fillStyle = 'rgba(0,0,0,.42)'; for (let x = 0; x < 512; x += 2.6) g.fillRect(x, 0, 0.9, 64); for (let y = 0; y < 64; y += 2.6) g.fillRect(0, y, 512, 0.9); this.tex.needsUpdate = true; }
  step(dt, W) {
    const mine = (q) => q.me ? Math.abs(q.x) < CROSS + 1.6 && Math.abs(q.z) < ROAD + 2.6 && (inRoad(q) || (atKerb(q) ? (q.still || 0) < 20 : (q.vz || 0) * Math.sign(q.z) < -0.2)) : q.mode === 'cross' && Math.abs(q.x) < 7;
    if (this.st === 'home' || !this.p || (this.st === 'meet' && !mine(this.p))) this.p = mine(W.you) ? W.you : W.walkers.filter((q) => mine(q) && !inRoad(q)).sort((a, b) => Math.abs(a.x) - Math.abs(b.x))[0] || this.p || W.you;
    const p = this.p, on = W.poleOn; let tx = this.home[0], tz = this.home[1], face = 0, sp = 1.3; const side = p.z > 0 ? 1 : -1, near = mine(p), clear = W.cars.every((c) => { const d = S0 - 9.95 - c.s; return c.v < 0.4 ? true : d > 26 || d < -13; }); this.o.visible = on; let word = '';
    if (!on) { this.st = 'home'; W.poleBusy = false; [this.x, this.z] = this.home; this.helping = null; } else {
      if (this.st === 'home' && near && !inRoad(p)) { this.st = 'meet'; this.side = side; }
      if (this.st === 'meet') { tx = 2.55; tz = this.side * (ROAD + 0.65); word = 'STOP'; sp = 2.5; if (!near) this.st = 'home'; else if (Math.hypot(this.x - tx, this.z - tz) < 0.3) { this.hold = (this.hold || 0) + dt; if (clear && this.hold > 0.9 && atKerb(p)) this.walk = p; if (this.walk === p) word = 'WALK'; if (word === 'WALK') { const f = inRoad(p) ? p : W.people.find((q) => inRoad(q) && Math.abs(q.x) < CROSS + 1); if (f) { this.p = f; this.st = 'go'; } } } else { this.hold = 0; this.walk = null; } if (inRoad(p) && word !== 'WALK') word = 'STOP'; }
      if (this.st === 'go') { word = 'WALK'; tx = 2.55; const to = -this.side; tz = clamp(p.z + to * 0.55, -ROAD - 0.65, ROAD + 0.65); sp = 2.6; const rest = inRoad(p) ? null : W.people.find((q) => q !== p && inRoad(q) && Math.abs(q.x) < CROSS + 1); if (rest) this.p = rest; else if (Math.abs(p.z) > ROAD + 0.4 && Math.sign(p.z) === to) { this.st = 'done'; this.hold = 0; W.onCross?.('pole'); } else if (Math.abs(p.z) > ROAD + 1 && Math.sign(p.z) === this.side) this.st = 'meet'; if (Math.abs(p.x) > 6) this.st = 'home'; }
      if (this.st !== 'meet') this.walk = null; if (this.st === 'done') { this.hold += dt; tx = 2.9; tz = Math.sign(this.z) * 4.6; if (this.hold > 3) { this.home = [3.15, Math.sign(this.z) * 5.25]; this.st = 'home'; } }
      W.poleBusy = this.st === 'meet' && this.hold > 0 || this.st === 'go' || Math.abs(this.z) < ROAD + 0.3; this.helping = this.st === 'meet' || this.st === 'go' ? p : null; const dx = tx - this.x, dz = tz - this.z, d = Math.hypot(dx, dz), want = d < 0.06 ? 0 : Math.min(sp, d * 2.4); this.v = damp(this.v, want, 6, dt); if (d > 0.03) { const m = Math.min(d, this.v * dt); this.x += dx / d * m; this.z += dz / d * m; this.wa = Math.atan2(dx, dz); }
      face = this.st === 'home' ? (this.z > 0 ? Math.PI : 0) : Math.atan2(p.x - this.x, p.z - this.z); this.dir = turn(this.dir, face, 3, dt);
    }
    this.say(word); this.vz = 0; this.y = groundY(this.x, this.z); this.o.position.set(this.x, this.y, this.z); this.o.rotation.y = this.dir; if (this.led) this.led.material.color.setScalar(W.night ? 2.2 : 3.2); for (const w of this.wheels) { w.rotation.y = turn(w.rotation.y, (this.wa || 0) - this.dir, 8, dt); w.rotation.x += this.v * dt / 0.125; }
  }
}

/* ---------- a small delivery robot that shows where it will go ---------- */
function smallMats() { return { body: new T.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.35, clearcoat: 0.7 }), dark: new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.7 }), lit: new T.MeshBasicMaterial({ vertexColors: true }) }; }
class Robot {
  constructor(scene) {
    const k = new Kit(), g = this.o = new T.Group(); this.kind = 'delivery robot'; this.h = 1.1; k.at(0, 0, 0); const O = 0xf26a3d, C = 0xfff5e6;
    k.add('body', new T.RoundedBoxGeometry(0.56, 0.42, 0.78, 5, 0.13), C, { p: [0, 0.45, 0] }).add('body', new T.RoundedBoxGeometry(0.58, 0.12, 0.8, 4, 0.055), O, { p: [0, 0.68, 0] }).add('body', new T.RoundedBoxGeometry(0.5, 0.1, 0.72, 4, 0.05), C, { p: [0, 0.76, -0.01] }).add('dark', new T.RoundedBoxGeometry(0.42, 0.2, 0.06, 4, 0.028), 0x101316, { p: [0, 0.5, 0.375] }).box('dark', 0x2a2d30, 0, 0.23, 0, 0.44, 0.09, 0.66);
    for (const s of [-1, 1]) { k.add('lit', new T.RoundedBoxGeometry(0.055, 0.085, 0.02, 3, 0.01), 0xfff0c8, { p: [s * 0.09, 0.51, 0.405] }); k.box('lit', 0xff4a30, s * 0.19, 0.5, -0.392, 0.07, 0.035, 0.01); } k.cyl('dark', 0x2a2d30, 0.2, 1, -0.3, 0.008, 0.01, 0.55, 8).add('body', new T.BoxGeometry(0.17, 0.11, 0.008), O, { p: [0.11, 1.2, -0.3] }).cyl('dark', 0x1b1d1f, 0, 0.845, 0.16, 0.055, 0.06, 0.07, 20);
    const M = smallMats(); g.add(k.build(M)); this.wheels = []; for (const s of [-1, 1]) for (const z of [-0.27, 0, 0.27]) { const w = new Kit(); w.at(0, 0, 0); w.cyl('dark', 0x1d1f21, 0, 0, 0, 0.125, 0.125, 0.09, 24, [0, 0, Math.PI / 2]).cyl('body', O, s * 0.048, 0, 0, 0.06, 0.06, 0.012, 16, [0, 0, Math.PI / 2]).box('dark', 0x55585b, s * 0.05, 0, 0, 0.01, 0.1, 0.02); const m = w.build(M); m.position.set(s * 0.29, 0.125, z); g.add(m); this.wheels.push(m); } scene.add(g);
    this.pathM = new T.ShaderMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -5, uniforms: { t: { value: 0 }, k: { value: 1 } }, vertexShader: 'varying vec2 u; void main() { u = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }', fragmentShader: 'varying vec2 u; uniform float t, k; void main() { float c = abs(u.x - .5) * 2.; float ch = smoothstep(.3, .38, abs(fract(u.y * 6. - c * .35 - t) - .5)); float a = ch * smoothstep(1., .75, c) * smoothstep(1., .35, u.y) * smoothstep(0., .1, u.y); gl_FragColor = vec4(vec3(1., .78, .35) * k, a * .85); }' });
    this.path = new T.Mesh(new T.PlaneGeometry(1, 1, 1, 18), this.pathM); this.path.frustumCulled = false; scene.add(this.path); this.x = -30; this.z = -6; this.dir = Math.PI / 2; this.go = 1; this.v = 0; this.lz = -6;
  }
  step(dt, W) {
    let tz = -6, sp = 1.25, note = null; for (const p of [...W.people, W.pole]) { if (p.sitting) continue; const f = (p.x - this.x) * this.go, l = p.z - this.z; if (f > -0.4 && f < 5 && Math.abs(l) < 1.5) { tz = p.z + (p.z < -6.3 ? 1.75 : -1.75); tz = clamp(tz, -7.7, -5.5); sp = Math.min(sp, f < 1.5 ? (Math.abs(l) < 0.9 ? 0 : 0.5) : 0.85); if (p === W.you) note = 1; } } if (note && !this.noted) W.onRobot?.(); this.noted = note;
    for (const o of W.obstacles) { const f = (o[0] - this.x) * this.go; if (f > -0.8 && f < 3 && Math.abs(o[1] - tz) < o[2] + 0.45) tz = o[1] + (o[1] < -6 ? 1 : -1) * (o[2] + 0.5); }
    this.lz = damp(this.lz, tz, 1.6, dt); this.v = damp(this.v, sp, 3, dt); const z0 = this.z; this.z = damp(this.z, this.lz, this.v * 1.1, dt); this.x += this.go * this.v * dt; if (this.x * this.go > 40) this.go *= -1; this.dir = turn(this.dir, Math.atan2(this.go * Math.max(this.v, 0.25), (this.z - z0) / Math.max(dt, 1e-3)), 5, dt); this.y = groundY(this.x, this.z); this.o.position.set(this.x, this.y, this.z); this.o.rotation.y = this.dir; for (const w of this.wheels) w.rotation.x += this.v * dt / 0.125;
    const p = this.path.geometry.attributes.position; for (let i = 0; i <= 18; i++) { const u = i / 18, X = this.x + this.go * (0.45 + u * 3.6), e = u * u * (3 - 2 * u), Z = lerp(this.z, this.lz, e); for (let j = 0; j < 2; j++) p.setXYZ(i * 2 + j, X, groundY(X, Z) + 0.012, Z + (j ? 0.24 : -0.24) * this.go); } p.needsUpdate = true; const uv = this.path.geometry.attributes.uv; if (!this.uvd) { this.uvd = 1; for (let i = 0; i <= 18; i++) for (let j = 0; j < 2; j++) uv.setXY(i * 2 + j, j, i / 18); uv.needsUpdate = true; this.pathM.side = T.DoubleSide; } this.pathM.uniforms.t.value = W.t * 0.9; this.pathM.uniforms.k.value = W.night ? 1 : 1.25;
  }
}
/* ---------- everyone together ---------- */
export { S0 };
export async function buildLife(scene, load, world, lite) {
  const NOW = ['you', 'elder', 'parent', 'child', 'suit', 'office', 'green'], L = [...NOW, 'car', 'pole'], got = await Promise.all(L.map(load)), G = {}; L.forEach((n, i) => { G[n] = got[i]; }); const carG = G.car, poleG = G.pole, r = rng(77);
  const mk = (who, x, z, dir, tint) => new Person(who, G[who], scene, x, z, dir, tint), you = mk('you', -4.4, 5.3, 1.9); you.me = true; const walkers = [], sitters = [], still = [];
  const walk = (who, x, side, goal, o = {}) => { const p = mk(who, x, side * (o.z || 5.75 + r() * 1.6), goal * Math.PI / 2, o.tint); Object.assign(p, { goal, sp: o.sp || p.stride * (0.9 + r() * 0.12), lz: p.z, next: o.next ?? 8 + r() * 26, mode: null }); walkers.push(p); return p; };
  walk('elder', 9.4, 1, -1, { sp: 0.82, z: 6.2, next: 0 }); const parent = walk('parent', -15, -1, 1, { sp: 1.0, z: 6.1, next: 5 }), child = mk('child', -15, -5.6, Math.PI / 2); Object.assign(child, { lead: parent, side: 0.62 }); walk('suit', 30, 1, -1, { next: 14 }); walk('office', -34, -1, 1); if (!lite) walk('green', 26, -1, -1);
  const [sa, sb, sc] = world.cafe, seat = (who, set, k, tint) => { const p = mk(who, set[0] + (k > 0 ? 0.03 : -0.07), set[1] + (k > 0 ? 0.6 : -0.54), k > 0 ? Math.PI : 0, tint); p.sit(world.sitY); sitters.push(p); return p; };
  const cars = [], paints = [[0xe2402f, 0x2a2c30], [0xf3f1ea, 0x23262a], [0x1f6fc9, 0xe8e8e6], [0xf0b429, 0x26282b], [0x2f8f7a, 0xe9e6dc]]; for (let i = 0; i < (lite ? 3 : 5); i++) { const way = i % 2 ? -1 : 1, c = new Car(carG, scene, way, S0 - 34 - Math.floor(i / 2) * 58 - (i % 2) * 14 + LOOP, ...paints[i]); c.s %= LOOP; c.base = c.body.rotation.x; cars.push(c); }
  const pole = new Pole(poleG, scene), robot = new Robot(scene);
  const W = { you, people: [you, ...walkers, child, ...sitters], walkers, cars, pole, robot, child, n: 0, things: [pole, robot], obstacles: world.obstacles, carLight: true, poleOn: true, poleBusy: false, night: false, t: 0 };
  const wonders = buildWonders(scene, W, world, lite); const blocked = (x, z) => { for (const o of world.obstacles) { const d = Math.hypot(x - o[0], z - o[1]); if (d < o[2] + 0.26) return o; } return null; };
  const apart = (p) => { for (const o of world.obstacles) { const dx = p.x - o[0], dz = p.z - o[1], d = Math.hypot(dx, dz) || 0.01, m = o[2] + 0.18; if (d < m) { p.x += dx / d * (m - d) * 0.3; p.z += dz / d * (m - d) * 0.3; } } };
  function stroll(p, dt) {
    const s = Math.sign(p.z) || 1; p.next -= dt; let vx = p.goal * p.sp, vz = 0; p.intent = false;
    if (p.mode === 'cross') { const near = Math.abs(p.z) > ROAD + 0.5 && Math.sign(p.z) === p.from; if (near && !p.ok) { const dx = p.cx - p.x, dz = p.from * (Math.abs(dx) > 0.5 ? 6.2 : KERBZ) - p.z, d = Math.hypot(dx, dz); if (d > 0.15) { vx = dx / d * p.sp; vz = dz / d * p.sp; } else { vx = vz = 0; p.dir = turn(p.dir, p.from > 0 ? Math.PI : 0, 6, dt); } if (Math.abs(p.x) < CROSS && Math.abs(p.z) < ROAD + 1.4) { p.intent = true; p.held = (p.held || 0) + dt; } if (W.poleOn && p.held < 25 ? pole.word === 'WALK' && Math.sign(pole.z) === p.from && Math.abs(pole.z) > ROAD - 1 && atKerb(p) : p.held > 1 && W.cars.every((c) => { const g = S0 - 9.95 - c.s; return c.v < 0.5 || g > 24 || g < -13; })) p.ok = true; } else { p.ok = true; vx = (p.cx - p.x) * 0.8; vz = -p.from * p.sp * 1.12; if (Math.sign(p.z) === -p.from && Math.abs(p.z) > 5.9) { p.mode = null; p.ok = false; p.held = 0; p.next = 14 + Math.random() * 24; p.goal = Math.random() > 0.5 ? 1 : -1; p.lz = -p.from * (5.75 + Math.random() * 1.6); } } }
    else { if (Math.abs(p.x) > 43) p.goal = -Math.sign(p.x); if (p.next < 0 && Math.abs(p.x) > 3 && Math.abs(p.x) < 14 && p.goal === -Math.sign(p.x)) { p.mode = 'cross'; p.from = s; p.cx = (Math.random() - 0.7) * 2.2; }
      let tz = p.lz; for (const o of world.obstacles) { const f = (o[0] - p.x) * p.goal; if (f > -0.6 && f < 2.6 && Math.abs(o[1] - tz) < o[2] + 0.42) tz = o[1] + (Math.abs(o[1]) < 6 ? s : -s) * (o[2] + 0.46); } for (const q of [...W.people, W.pole, W.robot, ...W.things.slice(2)]) if (q !== p && !q.sitting && q.lead !== p) { const f = (q.x - p.x) * p.goal, l = q.z - tz; if (f > -0.2 && f < 2.6 && Math.abs(l) < 0.75) { tz = q.z + (l > 0 ? -0.8 : 0.8); if (f < 0.75 && Math.abs(q.z - p.z) < 0.5) vx *= 0.15; } } tz = s * clamp(Math.abs(tz), 5.15, 8.1); vz = clamp((tz - p.z) * 1.3, -0.7, 0.7); }
    for (const q of W.people) if (q !== p && !q.sitting && q.lead !== p) { const dx = p.x - q.x, dz = p.z - q.z, d = Math.hypot(dx, dz) || 0.01; if (d < 0.62) { const k = (0.62 - d) * 3; vx += dx / d * k; if (!inRoad(p)) vz += dz / d * k * 0.6; } }
    p.x += vx * dt; p.z += vz * dt; apart(p); if (p.mode !== 'cross') p.z = s * Math.max(Math.abs(p.z), 5); else if (!p.ok) p.z = p.from * Math.max(Math.abs(p.z), KERBZ - 0.2); p.vz = vz; p.v = damp(p.v, Math.hypot(vx, vz), 8, dt); if (Math.hypot(vx, vz) > 0.12) p.dir = turn(p.dir, Math.atan2(vx, vz), 6, dt); p.lookCar = p.mode === 'cross' && Math.abs(p.z) < ROAD + 1.2; p.step(dt, W, walkers.indexOf(p));
  }
  function follow(p, dt) {                                                   // a child, a dog or a companion robot stays beside someone
    const l = p.lead, s = Math.sin(l.dir), c = Math.cos(l.dir), tx = l.x + c * p.side - s * (p.back || 0), tz = l.z - s * p.side - c * (p.back || 0), k = 1 - Math.exp(-2.6 * dt), dx = (tx - p.x) * k, dz = (tz - p.z) * k; p.x += dx; p.z += dz; apart(p); const v = Math.hypot(dx, dz) / Math.max(dt, 1e-3); p.vz = dz / Math.max(dt, 1e-3); p.v = damp(p.v, v, 8, dt); p.dir = turn(p.dir, v > 0.15 ? Math.atan2(dx, dz) : l.dir, 5, dt); p.y = p.kind === 'person' ? p.y : groundY(p.x, p.z);
  }
  W.follow = follow;
  W.move = (dt, mx, mz, run) => {                                            // the visitor
    const p = you, m = Math.min(1, Math.hypot(mx, mz)), sp = m * (run ? 3 : 1.85); if (m > 0.05) { const l = Math.hypot(mx, mz), dx = mx / l * sp * dt, dz = mz / l * sp * dt; p.dir = turn(p.dir, Math.atan2(mx, mz), 9, dt); let x = clamp(p.x + dx, -45, 45), z = clamp(p.z + dz, -FRONT + 0.4, FRONT - 0.4); const o = blocked(x, z) || (W.poleOn && Math.hypot(x - pole.x, z - pole.z) < 0.55 ? [pole.x, pole.z, 0.3] : null) || (Math.hypot(x - robot.x, z - robot.z) < 0.6 ? [robot.x, robot.z, 0.34] : null); if (o) { const a = Math.atan2(z - o[1], x - o[0]), R1 = o[2] + 0.265; x = o[0] + Math.cos(a + 0.03) * R1; z = o[1] + Math.sin(a + 0.03) * R1; } for (const c of cars) { const hx = Math.sin(c.yaw), hz = Math.cos(c.yaw), f = (x - c.x) * hx + (z - c.z) * hz, q = (x - c.x) * hz - (z - c.z) * hx; if (Math.abs(f) < 2.4 && Math.abs(q) < 1.25) { x = p.x; z = p.z; } } p.vz = (z - p.z) / Math.max(dt, 1e-3); p.x = x; p.z = z; } else p.vz = 0;
    p.v = damp(p.v, m > 0.05 ? sp : 0, 12, dt); const k = atKerb(p); p.still = k ? (p.still || 0) + dt : 0; p.intent = k && p.still > 0.35 && p.still < 60; p.step(dt, W);
  };
  W.step = (dt) => { W.t += dt; W.n++; for (const p of walkers) stroll(p, dt); follow(child, dt); child.arm = damp(child.arm || 0, inRoad(child) ? 1 : 0, 5, dt); child.step(dt, W, 1); sitters.forEach((p, i) => p.step(dt, W, i)); still.forEach((p, i) => { p.step(dt, W, i); if (p.greets && Math.hypot(p.x - you.x, p.z - you.z) < 4.6 && W.t - (p.waved ?? -99) > 25) { p.waved = W.t; p.play('wave'); W.onWave?.(p); } }); pole.step(dt, W); robot.step(dt, W); wonders.step(dt); for (const c of cars) c.step(dt, W); };
  /* the rest of the neighbourhood arrives while you are already walking */
  W.late = async () => {
    const M = ['purple', 'red', 'mint', 'fringe', 'chef', 'dog'], g = await Promise.all(M.map(load)); M.forEach((n, i) => { G[n] = g[i]; }); const add = (p) => { W.people.push(p); return p; };
    const chef = add(mk('chef', world.ramen[0] - 0.2, world.ramen[1], Math.PI)); chef.greets = true; still.push(chef); [seat('green', sa, 1), seat('fringe', sa, -1), seat('mint', sb, 1), seat('purple', sc, -1, 0xffe0c0)].forEach(add); if (sitters.length > 1) { sitters[0].partner = sitters[1]; sitters[1].partner = sitters[0]; }
    const f1 = add(mk('red', 14.1, 7.35, Math.PI / 2)), f2 = add(mk('purple', 15.15, 7.45, -Math.PI / 2)); f1.partner = f2; f2.partner = f1; f1.phase = 0; f2.phase = Math.PI; f1.hold('talk'); f2.hold('talk'); still.push(f1, f2); f1.greets = f2.greets = false;
    const pm = new T.MeshStandardMaterial({ color: 0x15171a, roughness: 0.25, metalness: 0.4 }), ph = add(mk('office', 8.95, -7.55, 0.25, 0xe8dcd0)); ph.hold('phone'); ph.phone(pm); still.push(ph);
    if (!lite) { const s2 = add(mk('suit', -24, 7.5, Math.PI + 0.3)); s2.hold('phone'); s2.phone(pm); still.push(s2); add(walk('red', -28, 1, 1, { tint: 0xd9e6ff })); }
    const own = add(walk('fringe', 21, 1, -1, { z: 6.3, next: 30 })); wonders.late(G, mk, own, walkers[0]);
  };
  W.wonders = wonders; W.setNight = (n) => { W.night = !!n; wonders.night(!!n); Car.lampMat().opacity = n ? 0.5 : 0; };
  return W;
}
export { inRoad, clamp, damp, turn, lerp };
