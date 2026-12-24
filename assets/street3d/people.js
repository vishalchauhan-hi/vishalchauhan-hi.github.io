// people.js: bodies, faces and small habits. Blinking, glancing, smiling, talking.
import * as T from './three.bundle.js';
import { groundY, shared } from './world.js';
const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), damp = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt));
// walking speed at which each person's feet do not slide (measured from the recorded motion)
export const STRIDE = { you: 1.35, suit: 1.53, elder: 1.01, parent: 1.32, child: 0.8, mint: 1.4, red: 1.35, purple: 0.935, office: 1.21, green: 1.32, fringe: 0.935, chef: 1 };
const ball = new T.Sphere(new T.Vector3(), 2.2), a = new T.Vector3(), b = new T.Vector3(), c = new T.Vector3(), q = new T.Quaternion(), q2 = new T.Quaternion(), UP = new T.Vector3(0, 1, 0);

/* turn a bone so that the next joint lies in a given direction; the rest of the limb follows */
export function aim(bone, tip, dir) { bone.updateWorldMatrix(true, false); tip.updateWorldMatrix(true, false); a.setFromMatrixPosition(bone.matrixWorld); b.setFromMatrixPosition(tip.matrixWorld).sub(a).normalize(); q.setFromUnitVectors(b, c.copy(dir).normalize()); rotW(bone, q); }
export function rotW(bone, w) { bone.getWorldQuaternion(q2); q2.premultiply(w); bone.parent.getWorldQuaternion(bone.quaternion).invert().multiply(q2); bone.updateMatrixWorld(true); }
export function reach(up, low, end, target, bend) {                           // two-bone reach, for hands and feet
  const A = up.getWorldPosition(new T.Vector3()), l1 = A.distanceTo(low.getWorldPosition(b)), l2 = low.getWorldPosition(new T.Vector3()).distanceTo(end.getWorldPosition(c)), D = target.clone().sub(A), d = Math.min(D.length(), (l1 + l2) * 0.999); D.normalize(); const x = (l1 * l1 - l2 * l2 + d * d) / (2 * d), h = Math.sqrt(Math.max(0, l1 * l1 - x * x)), n = bend.clone().addScaledVector(D, -bend.dot(D)).normalize(), E = A.clone().addScaledVector(D, x).addScaledVector(n, h); aim(up, low, E.clone().sub(A)); aim(low, end, target.clone().sub(low.getWorldPosition(new T.Vector3())));
}

/* skin lets a little light through: soft, warm edges where sun turns to shade */
const skins = new Map();
function skin(m, face = true) { if (skins.has(m)) return skins.get(m); const s = m.clone(); s.name = m.name; s.envMapIntensity = face ? 1.6 : 1.4; s.onBeforeCompile = (h) => { h.fragmentShader = h.fragmentShader.replace('#include <opaque_fragment>', !face ? `
    #if NUM_DIR_LIGHTS > 0
      outgoingLight += diffuseColor.rgb * .14 * directionalLights[0].color;
    #endif
    #include <opaque_fragment>` : `
    #if NUM_DIR_LIGHTS > 0
      outgoingLight += diffuseColor.rgb * vec3(.95, 1., 1.02) * .2 * directionalLights[0].color; float sk = dot(normal, directionalLights[0].direction); vec3 through = vec3(1., .36, .2) * smoothstep(-.4, .15, sk) * smoothstep(.55, .05, sk); outgoingLight += diffuseColor.rgb * directionalLights[0].color * through * .055;
      float rim = pow(1. - saturate(dot(normal, normalize(vViewPosition))), 3.); outgoingLight += diffuseColor.rgb * vec3(1., .72, .6) * rim * .22;
    #endif
    #include <opaque_fragment>`); }; s.customProgramCacheKey = () => 'skin' + face; skins.set(m, s); return s; }

export class Person {
  constructor(who, gltf, scene, x, z, dir = 0, tint) {
    this.who = who; const o = this.o = T.cloneSkinned(gltf.scene); this.bone = {}; this.faces = [];
    o.traverse((m) => { if (m.isBone) this.bone[m.name.replace(/^Bip01_?/, '')] = m; if (!m.isMesh) return; m.castShadow = m.receiveShadow = true; m.frustumCulled = false; const n = m.material.name; if (m.morphTargetInfluences) { m.morphTargetInfluences = m.morphTargetInfluences.slice(); this.faces.push(m); } if (n === 'head') m.material = skin(m.material); if (n === 'body') { const s = m.material = skin(m.material, false); if (tint) { const c = m.material = s.clone(); c.onBeforeCompile = s.onBeforeCompile; c.customProgramCacheKey = s.customProgramCacheKey; c.color.set(tint); } } if (n === 'opacity') { m.material.alphaTest = 0.3; m.material.transparent = false; m.material.alphaToCoverage = true; m.material.side = T.DoubleSide; } });
    this.mix = new T.AnimationMixer(o); this.act = {}; for (const k of gltf.animations) { const A = this.act[k.name] = this.mix.clipAction(k); A.play(); A.setEffectiveWeight(k.name === 'idle' ? 1 : 0); A.time = Math.random() * k.duration; }
    Object.assign(this, { x, z, y: groundY(x, z), dir, v: 0, w: 0, vz: 0, kind: 'person', stride: STRIDE[who] || 1.2, h: who === 'child' ? 1.42 : 1.75, blink: Math.random() * 4, hy: 0, hp: 0, glance: 0, gt: 0, smile: 0, special: 0, mood: 0 }); scene.add(o); this.place();
  }
  /* people outside the picture are not drawn or animated; distant ones cast no shadow */
  seen(W) { if (!W || !W.frustum) return true; ball.center.set(this.x, this.y + 0.9, this.z); const d = Math.hypot(this.x - W.eye.x, this.z - W.eye.z), v = d < 4 || W.frustum.intersectsSphere(ball), sh = d < 28 && !this.inside; this.o.visible = v; if (sh !== this.sh) { this.sh = sh; this.o.traverse((m) => { if (m.isMesh) m.castShadow = sh && m.material.name !== 'opacity'; }); } return v; }
  place() { this.o.position.set(this.x, this.y, this.z); this.o.rotation.y = this.dir; }
  hold(clip) { for (const k in this.act) this.act[k].setEffectiveWeight(k === clip ? 1 : 0); this.fixed = clip; }
  sit(y) { this.hold('sit'); this.sitting = true; this.y = y; this.h = 1.3; this.place(); }
  play(clip) { if (!this.act[clip] || this.once) return; const A = this.act[clip]; A.reset(); A.play(); this.once = { A, t: 0, d: A.getClip().duration }; }
  phone(mat) { const h = this.bone.R_Hand, f = this.bone.R_Finger21 || this.bone.R_Finger2; if (!h || !f) return; const m = new T.Mesh(new T.RoundedBoxGeometry(0.072, 0.15, 0.011, 2, 0.005), mat); this.o.updateMatrixWorld(true); h.getWorldPosition(a); f.getWorldPosition(b); const s = h.getWorldScale(c).x; h.add(m); m.scale.setScalar(1 / s); m.position.copy(h.worldToLocal(a.lerp(b, 0.75))); m.castShadow = true; }
  step(dt, W, i = 0) {
    this.skip = (this.skip || 0) + dt; const cam = W && W.eye, far = cam ? Math.hypot(this.x - cam.x, this.z - cam.z) : 0; if (!this.fixed) this.y = damp(this.y, groundY(this.x, this.z), 14, dt); this.place(); if (!this.seen(W) && !this.lead && !this.once) { this.skip = Math.min(this.skip, 0.1); return; } if (far > 22 && (W.n + i) % (far > 40 ? 4 : 2)) return; const D = this.skip; this.skip = 0;
    let once = 0; if (this.once) { const e = this.once; e.t += D; once = Math.min(1, e.t * 4, (e.d - e.t) * 3); if (e.t >= e.d) { this.once = null; once = 0; } e.A.setEffectiveWeight(once); }
    if (!this.fixed) { this.w = damp(this.w, clamp(this.v / 0.6, 0, 1), 9, D); if (this.act.walk) { this.act.walk.setEffectiveWeight(this.w * (1 - once)); this.act.walk.setEffectiveTimeScale(clamp(this.v / this.stride, 0.5, 2.3)); } this.act.idle.setEffectiveWeight((1 - this.w) * (1 - once)); } else if (this.act[this.fixed]) this.act[this.fixed].setEffectiveWeight(1 - once);
    this.mix.update(D); if (far < 30) this.face(D, W, far);
    if (this.arm > 0.01) { const B = this.bone; this.o.updateMatrixWorld(true); const s = new T.Vector3(-0.12 * Math.cos(this.dir), 1, 0.12 * Math.sin(this.dir)); q.copy(B.R_UpperArm.quaternion); const r0 = q.clone(), r1 = B.R_Forearm.quaternion.clone(); aim(B.R_UpperArm, B.R_Forearm, s); aim(B.R_Forearm, B.R_Hand, s); B.R_UpperArm.quaternion.slerpQuaternions(r0, B.R_UpperArm.quaternion.clone(), this.arm); B.R_Forearm.quaternion.slerpQuaternions(r1, B.R_Forearm.quaternion.clone(), this.arm); }
  }
  face(dt, W) {
    /* where to look: at whoever comes close, at a car before crossing, at the sky when something flies past; otherwise a wandering glance */
    let ty = 0, tp = 0, near = 0; const see = (o, y) => { let d = Math.atan2(o.x - this.x, o.z - this.z) - this.dir; d = Math.atan2(Math.sin(d), Math.cos(d)); const l = Math.hypot(o.x - this.x, o.z - this.z); return { d, p: Math.atan2(y - this.y - this.h * 0.92, l), l }; }; this.gt -= dt; if (this.gt < 0) { this.gt = 1.2 + Math.random() * 3.5; this.glance = Math.random() < 0.45 ? 0 : (Math.random() - 0.5) * 1.1; } ty = this.glance;
    if (W) { const you = W.you; let s; if (this !== you && (s = see(you, 1.6)).l < 5.5 && Math.abs(s.d) < 1.35) { ty = s.d; tp = s.p; near = s.l < 4 ? 1 : 0.4; } else if (this.partner && (s = see(this.partner, this.partner.h * 0.92 + this.partner.y))) { ty = s.d; tp = s.p; } else if (this.intent || this.lookCar) { let bst = null; for (const k of W.cars) { const e = see(k, 0.9); if (e.l < 40 && e.l > 3 && (!bst || e.l < bst.l)) bst = e; } if (bst) { ty = bst.d; tp = bst.p; } } else if (W.sky && (this.who === 'child' || this.gt > 2.2)) { s = see(W.sky, W.sky.y); if (s.l < 34 && Math.abs(s.d) < 1.4) { ty = s.d; tp = s.p; near = this.who === 'child' ? 1 : 0; } } }
    if (this.who === 'you') { ty *= 0.6; } if (this.fixed === 'phone' && !near) { ty = 0; tp = 0; } ty = clamp(ty, -1.15, 1.15); tp = clamp(tp, -0.4, 0.75); this.hy = damp(this.hy, ty, 4.2, dt); this.hp = damp(this.hp, tp, 4.2, dt);
    const B = this.bone, right = c.set(Math.cos(this.dir + this.hy), 0, -Math.sin(this.dir + this.hy)).clone(); this.o.updateMatrixWorld(true); for (const [n, k] of [[B.Neck, 0.4], [B.Head, 0.5]]) if (n) { rotW(n, new T.Quaternion().setFromAxisAngle(UP, this.hy * k)); rotW(n, new T.Quaternion().setFromAxisAngle(right, -this.hp * k)); }
    this.blink -= dt; if (this.blink < -0.16) this.blink = Math.random() < 0.15 ? 0.12 : 2 + Math.random() * 4.2; const bl = this.blink < 0 ? Math.sin(-this.blink / 0.16 * Math.PI) : 0; this.smile = damp(this.smile, near * 0.85 + this.mood, 3, dt); const talk = this.fixed === 'talk' && Math.sin(shared.time.value * 0.7 + this.phase) > 0 || this.who === 'suit' && this.fixed === 'phone' ? 0.1 + 0.28 * Math.abs(Math.sin(shared.time.value * 9.1 + this.x) * Math.sin(shared.time.value * 5.3)) : 0, e = clamp((ty - this.hy) * 1.1 + ty * 0.18, -0.9, 0.9);
    for (const m of this.faces) { const d = m.morphTargetDictionary, f = m.morphTargetInfluences, set = (n, v) => { if (n in d) f[d[n]] = v; }; set('blink', bl); set('smile', this.smile); set('jaw', talk); set('brow', this.smile * 0.35 + (this.hp > 0.3 ? 0.5 : 0)); set('eyeL', Math.max(0, e)); set('eyeR', Math.max(0, -e)); }
  }
}
