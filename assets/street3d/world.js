// world.js: the street itself (ground, buildings, trees, furniture).
// Units are metres. x runs along the street, z across it (negative = far side), y is up.
// Everything static is merged by material, so the whole street is a few dozen draw calls.
import * as T from './three.bundle.js';

export const ROAD = 3.5, FRONT = 8.6, KERB = 0.12, END = 74;
const TEX = new URL('./tex/', import.meta.url).href, MODELS = new URL('./models/', import.meta.url).href;

/* ---------- small helpers ---------- */
export function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
export function groundY(x, z) {
  const a = Math.abs(z); if (a <= ROAD) return 0;
  const drop = Math.max(0, Math.min(1, (Math.abs(x) - 2.6) / 0.7));        // dropped kerb at the crossing
  return KERB * Math.max(drop, Math.min(1, (a - ROAD) / 1.1));
}
export const shared = { night: { value: 0 }, time: { value: 0 }, street: { value: null }, streetOn: { value: 0 } };

const V = new T.Vector3(), N = new T.Vector3();
function boxUV(g, s) {                                                      // texture coordinates in metres, from the surface direction
  const p = g.attributes.position, n = g.attributes.normal, uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    V.fromBufferAttribute(p, i); N.fromBufferAttribute(n, i);
    const ax = Math.abs(N.x), ay = Math.abs(N.y), az = Math.abs(N.z);
    if (ay > ax && ay > az) { uv[2 * i] = V.x * s; uv[2 * i + 1] = V.z * s; }
    else if (ax > az) { uv[2 * i] = V.z * s; uv[2 * i + 1] = V.y * s; }
    else { uv[2 * i] = V.x * s; uv[2 * i + 1] = V.y * s; }
  }
  g.setAttribute('uv', new T.BufferAttribute(uv, 2));
}

class Kit {
  constructor() { this.parts = {}; this.frame = new T.Matrix4(); this.scale = {}; }
  at(x, y, z, ry = 0) { this.frame.compose(new T.Vector3(x, y, z), new T.Quaternion().setFromEuler(new T.Euler(0, ry, 0)), new T.Vector3(1, 1, 1)); return this; }
  add(key, geo, color, o = {}) {
    let g = geo.index ? geo.clone() : geo.clone();
    if (!g.index) { const ix = new Uint32Array(g.attributes.position.count); for (let i = 0; i < ix.length; i++) ix[i] = i; g.setIndex(new T.BufferAttribute(ix, 1)); }
    if (o.r || o.p || o.s) {
      const e = o.r ? new T.Euler(o.r[0], o.r[1], o.r[2]) : new T.Euler();
      g.applyMatrix4(new T.Matrix4().compose(new T.Vector3(...(o.p || [0, 0, 0])), new T.Quaternion().setFromEuler(e), new T.Vector3(...(o.s || [1, 1, 1]))));
    }
    if (!o.keepUV) boxUV(g, this.scale[key] || 0.5);
    g.applyMatrix4(this.frame);
    const n = g.attributes.position.count, c = new T.Color(color == null ? 0xffffff : color), col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { col[3 * i] = c.r; col[3 * i + 1] = c.g; col[3 * i + 2] = c.b; }
    g.setAttribute('color', new T.BufferAttribute(col, 3));
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'color', 'aRoom'].includes(k)) g.deleteAttribute(k);
    g.morphAttributes = {}; g.clearGroups();
    (this.parts[key] ||= []).push(g); return this;
  }
  box(key, color, x, y, z, w, h, d, r) { return this.add(key, new T.BoxGeometry(w, h, d), color, { p: [x, y, z], r }); }
  cyl(key, color, x, y, z, r0, r1, h, seg = 16, r) { return this.add(key, new T.CylinderGeometry(r0, r1, h, seg), color, { p: [x, y, z], r }); }
  room(x, y, z, w, h, kind, seed, depth = 4, r, key = 'room') {                         // a pane of glass with a room behind it
    const g = new T.PlaneGeometry(w, h), a = new Float32Array(16);
    for (let i = 0; i < 4; i++) a.set([w, h, kind + Math.min(0.98, Math.max(0.01, seed)), depth], i * 4);
    g.setAttribute('aRoom', new T.BufferAttribute(a, 4));
    return this.add(key, g, 0xffffff, { p: [x, y, z], r, keepUV: true });
  }
  build(mats, noShadow = {}) {
    const out = new T.Group();
    for (const k in this.parts) {
      const m = new T.Mesh(T.mergeGeometries(this.parts[k], false), mats[k]);
      if (!mats[k]) throw new Error('no material ' + k);
      m.castShadow = !noShadow[k]; m.receiveShadow = k !== 'glow'; m.name = k; m.matrixAutoUpdate = false; out.add(m);
    }
    this.parts = {}; return out;
  }
}

/* ---------- glass with rooms behind it (interior mapping: no extra geometry) ---------- */
function roomMaterial() {
  const m = new T.MeshPhysicalMaterial({ color: 0x050607, roughness: 0.04, metalness: 0, ior: 1.9, envMapIntensity: 1.15 });
  m.onBeforeCompile = (s) => {
    s.uniforms.uNight = shared.night;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aRoom; varying vec4 vRoom; varying vec2 vRuv; varying vec3 vRw; varying vec3 vRn;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRoom = aRoom; vRuv = uv; vRw = (modelMatrix * vec4(position, 1.)).xyz; vRn = normalize(mat3(modelMatrix) * normal);');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      varying vec4 vRoom; varying vec2 vRuv; varying vec3 vRw; varying vec3 vRn; uniform float uNight;
      float rh(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      vec3 pal(float t) { float i = floor(fract(t) * 8.); return i < 1. ? vec3(.72, .20, .14) : i < 2. ? vec3(.88, .62, .20) : i < 3. ? vec3(.16, .36, .34) : i < 4. ? vec3(.86, .80, .68) : i < 5. ? vec3(.15, .25, .45) : i < 6. ? vec3(.80, .42, .26) : i < 7. ? vec3(.36, .50, .30) : vec3(.62, .70, .74); }
      vec3 interior() {
        vec3 n = normalize(vRn), r = normalize(cross(vec3(0., 1., 0.), n)), v = normalize(vRw - cameraPosition);
        vec3 d = vec3(dot(v, r), v.y, max(.02, -dot(v, n)));
        vec2 sz = vRoom.xy; float kind = floor(vRoom.z), seed = fract(vRoom.z), dep = vRoom.w;
        vec3 o = vec3(vRuv * sz, 0.);
        d.xy = mix(vec2(1e-4), d.xy, step(1e-4, abs(d.xy)));
        vec3 t3 = (step(0., d) * vec3(sz, dep) - o) / d; float t = min(t3.x, min(t3.y, t3.z)); vec3 h = o + d * t;
        float s1 = rh(vec2(seed, 1.7)), s2 = rh(vec2(seed, 5.1)), s3 = rh(vec2(seed, 9.3));
        vec3 wall = mix(vec3(.86, .82, .74), pal(s1) * .5 + .4, .35), c; float lit;
        bool back = t == t3.z, side = t == t3.x;
        if (back || side) {
          vec2 q = back ? h.xy : h.zy; c = wall;
          if (kind > 1.5) {                                            // open room: panelled wall, art, a long counter, pendant lamps
            c = mix(vec3(.8, .74, .64), pal(s1) * .45 + .3, .55); c *= .9 + .1 * step(.04, fract(q.x / .6));
            vec2 cell = vec2(floor(q.x / 2.1), 0.), e = abs(vec2(fract(q.x / 2.1) - .5, q.y - 1.85)); float a = rh(cell + seed);
            if (e.x < .2 + .1 * a && e.y < .5) c = (e.x > .17 + .1 * a || e.y > .46) ? vec3(.12) : mix(vec3(.93, .89, .8), pal(a), step(length((vec2(fract(q.x / 2.1) - .5, q.y - 1.8 - .2 * a)) * vec2(2.1, 1.)), .2 + .12 * a));
            if (q.y < 1.05) c = q.y > .98 ? vec3(.93, .9, .84) : vec3(.42, .27, .16) * (.8 + .4 * step(.5, fract(q.x * 3.)));
          } else if (kind > .5) {                                      // shop: shelves of goods
            float row = floor(q.y / .42), inRow = fract(q.y / .42); float cell = floor(q.x / .16);
            float gi = rh(vec2(floor(cell / 4.), row) + seed * 7.); vec3 g = mix(pal(gi * .55 + .02) , vec3(.93, .9, .82), .25 + .5 * rh(vec2(cell, row) + seed)) * (.55 + .45 * rh(vec2(cell * 3., row))); float hh = .45 + .4 * rh(vec2(cell, row * 3.) + seed);
            c = mix(wall * .55, g, step(inRow, hh) * step(.08, fract(q.x / .16)) * step(.05, inRow)); c = mix(c, vec3(.9), step(inRow, .05));
            c = mix(c, wall, step(2.1, q.y));
          } else {                                                       // home or office: picture, door, furniture
            vec2 pc = vec2((back ? sz.x : dep) * (.3 + .4 * s2), 1.55);
            vec2 e = abs(q - pc); if (max(e.x / .42, e.y / .3) < 1.) c = mix(vec3(.9, .86, .78), pal(s3), step(q.y, 1.5 + .2 * sin(q.x * 5. + s1 * 9.)));
            if (q.y < .8 && abs(q.x - (back ? sz.x : dep) * (.7 - .4 * s2)) < .75) c = vec3(.36, .25, .17) * (.7 + s3 * .6);
          }
        } else if (d.y < 0.) c = vec3(.34, .24, .16) * (.8 + .3 * step(.5, fract(h.x * 3.)));
        else { vec2 l = abs(fract(h.xz / vec2(1.5, 1.8)) - .5); c = vec3(.92); if (l.x < .32 && l.y < .06) c = vec3(3.2); }
        lit = .55 + .45 * h.y / sz.y; lit *= 1. - .35 * h.z / dep;
        float on = kind > .5 ? 1. : step(.42, s2);
        vec3 lamp = mix(vec3(1., .74, .45), vec3(1., .95, .86), kind > .5 ? .7 : s3);
        c *= lit * (mix(.34, .20, uNight * (1. - on)) + on * lamp * mix(kind > .5 ? .42 : .06, kind > .5 ? .62 : .8, uNight));
        if (kind < .5) {                                                 // curtains
          float w = .1 + .33 * s1, x = vRuv.x, k = step(x, w) + step(1. - w * .8, x);
          float f = .72 + .28 * sin(x * sz.x * 46.); vec3 cu = mix(vec3(.93, .9, .84), pal(s3) * .5 + .45, .45);
          c = mix(c, cu * f * (mix(.5, .1, uNight) + on * uNight * lamp * .55), min(k, 1.));
        }
        if (kind > 1.5) {                                                // pendant lamps hang between the glass and the back wall
          float tz = dep * .42 / max(d.z, .02); vec2 lp = o.xy + d.xy * tz; if (tz < t && lp.x > 0. && lp.x < sz.x) { vec2 q2 = vec2((fract(lp.x / 1.5) - .5) * 1.5, lp.y - 2.35); if (length(q2 * vec2(1., 1.5)) < .17) c = lamp * mix(1.3, 2.4, uNight); else if (abs(q2.x) < .012 && q2.y > 0.) c = vec3(.05); }
          float t2 = dep * .55 / max(d.z, .02); vec2 tp = o.xy + d.xy * t2; if (t2 < t && tp.x > 0. && tp.x < sz.x && tp.y < .78) { float fx = fract(tp.x / 1.9); if (fx < .55 && (tp.y > .72 || abs(fx - .28) < .02)) c = vec3(.55, .36, .2) * mix(.5, 1., uNight); }
        }
        return c;
      }`).replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += interior();');
  };
  return m;
}

/* ---------- signs: one shared canvas ---------- */
class Signs {
  constructor() { this.c = document.createElement('canvas'); this.c.width = 2048; this.c.height = 3072; this.g = this.c.getContext('2d'); this.g.fillStyle = '#fff'; this.g.fillRect(0, 0, 2048, 3072); this.x = 0; this.y = 0; this.rowH = 0; }
  draw(w, h, fn) {                                                         // returns the uv rectangle of a slot drawn by fn(ctx, w, h)
    if (this.x + w > 2048) { this.x = 0; this.y += this.rowH + 4; this.rowH = 0; }
    const g = this.g; g.save(); g.beginPath(); g.rect(this.x, this.y, w, h); g.clip(); g.translate(this.x, this.y); fn(g, w, h); g.restore();
    const r = [this.x / 2048, 1 - (this.y + h) / 3072, (this.x + w) / 2048, 1 - this.y / 3072]; this.x += w + 4; this.rowH = Math.max(this.rowH, h); return r;
  }
  text(s, w, h, bg, fg, o = {}) {
    const q = this.draw(w, h, (g) => {
      if (bg) { g.fillStyle = bg; g.fillRect(0, 0, w, h); } else g.clearRect(0, 0, w, h); if (o.deco) o.deco(g, w, h); g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle';
      const fam = o.font || '"Hiragino Sans","Noto Sans JP","Yu Gothic",Helvetica,Arial,sans-serif';
      if (o.vertical) { const ch = [...s], st = h / (ch.length + 0.35); g.font = `${o.weight || 700} ${Math.min(w * 0.72, st * 0.86)}px ${fam}`; ch.forEach((k, i) => g.fillText(k, w / 2, st * (i + 0.68))); }
      else { let f = h * (o.size || 0.62); g.font = `${o.weight || 700} ${f}px ${fam}`; const m = g.measureText(s).width; if (m > w * 0.9) { f *= w * 0.9 / m; g.font = `${o.weight || 700} ${f}px ${fam}`; } g.fillText(s, w / 2, h * 0.53); }
    }), e = bg ? 0 : 5; return [q[0] + e / 2048, q[1] + e / 3072, q[2] - e / 2048, q[3] - e / 3072];
  }
  panel(kit, uv, x, y, z, w, h, r, key = 'sign') {
    const g = new T.PlaneGeometry(w, h), a = g.attributes.uv; const [u0, v0, u1, v1] = uv;
    for (let i = 0; i < 4; i++) a.setXY(i, a.getX(i) ? u1 : u0, a.getY(i) ? v1 : v0);
    kit.add(key, g, 0xffffff, { p: [x, y, z], r, keepUV: true });
  }
}

/* ---------- facade parts (local frame: x along the front, y up, +z towards the street) ---------- */
function rectPath(P, x, y, w, h) { const p = new P(); p.moveTo(x - w / 2, y); p.lineTo(x - w / 2, y + h); p.lineTo(x + w / 2, y + h); p.lineTo(x + w / 2, y); p.closePath(); return p; }
function holePath(P, o) {
  if (o.t === 'round') { const p = new P(); p.absarc(o.x, o.y + o.h / 2, o.h / 2, 0, Math.PI * 2, true); return p; }
  if (o.t === 'arch') { const p = new P(), r = o.w / 2; p.moveTo(o.x - r, o.y); p.lineTo(o.x - r, o.y + o.h - r); p.absarc(o.x, o.y + o.h - r, r, Math.PI, 0, true); p.lineTo(o.x + r, o.y); p.closePath(); return p; }
  return rectPath(P, o.x, o.y, o.w, o.h);
}
function grown(o, d) { return { ...o, x: o.x, y: o.t === 'round' ? o.y - d : o.y - (o.t === 'arch' ? 0 : d), w: o.w + 2 * d, h: o.h + (o.t === 'arch' ? d : 2 * d) }; }
function wall(k, key, color, W, y0, H, holes, o = {}) {                     // a wall with real openings, frames, sills and rooms
  const th = o.th || 0.3, s = rectPath(T.Shape, 0, y0, W, H); holes.forEach((h) => s.holes.push(holePath(T.Path, h)));
  k.add(key, new T.ExtrudeGeometry(s, { depth: th, bevelEnabled: false, curveSegments: 14 }), color, { p: [0, 0, -th] });
  const fc = o.frame == null ? 0x2b2d30 : o.frame, R = o.rnd;
  holes.forEach((h) => {
    const z = -th + 0.07;
    k.room(h.x, h.y + h.h / 2, z, h.w, h.h, h.kind || 0, R(), h.dep || 3.6, null, h.key);
    if (h.t === 'round' || h.t === 'arch') {
      const f = holePath(T.Shape, h); f.holes.push(holePath(T.Path, grown(h, -0.07)));
      k.add('paint', new T.ExtrudeGeometry(f, { depth: 0.09, bevelEnabled: false, curveSegments: 14 }), fc, { p: [0, 0, z] });
      if (o.trim != null) { const g = holePath(T.Shape, grown(h, 0.13)); g.holes.push(holePath(T.Path, grown(h, 0.012))); k.add('paint', new T.ExtrudeGeometry(g, { depth: 0.08, bevelEnabled: false, curveSegments: 14 }), o.trim, { p: [0, 0, -0.02] }); }
    } else {
      k.box('paint', fc, h.x, h.y + 0.035, z + 0.05, h.w, 0.07, 0.1).box('paint', fc, h.x, h.y + h.h - 0.035, z + 0.05, h.w, 0.07, 0.1)
        .box('paint', fc, h.x - h.w / 2 + 0.035, h.y + h.h / 2, z + 0.05, 0.07, h.h, 0.1).box('paint', fc, h.x + h.w / 2 - 0.035, h.y + h.h / 2, z + 0.05, 0.07, h.h, 0.1);
      if (o.sill !== false) k.box('concrete', o.sillC || 0xe8e4da, h.x, h.y - 0.04, 0.03, h.w + 0.16, 0.08, 0.2);
    }
    const nm = h.mull == null ? Math.max(0, Math.round(h.w / 1.1) - 1) : h.mull;
    for (let i = 1; i <= nm; i++) k.box('paint', fc, h.x - h.w / 2 + h.w * i / (nm + 1), h.y + (h.t === 'arch' ? h.h - h.w * 0.25 : h.h) / 2, z + 0.04, 0.05, h.t === 'arch' ? h.h - h.w * 0.25 : h.h, 0.07);
    if (h.t === 'arch') k.box('paint', fc, h.x, h.y + h.h - h.w / 2, z + 0.04, h.w, 0.05, 0.07);
  });
}
const SHOPS = [];
function body(k, key, color, W, H, cw, ch, D = 9, z = -0.28) {                // the solid building behind the front, hollow where the shop is (cw wide, ch high), with a parapet
  k.box(key, color, 0, (H + ch) / 2, z - D / 2 - 0.02, W, H - ch, D - 0.04).box(key, color, 0, ch / 2, (z - D - 5.52) / 2, W, ch, D + z - 5.52);
  for (const s of [-1, 1]) k.box(key, color, s * (W + cw) / 4, ch / 2, (z - 0.02 - 5.52) / 2, (W - cw) / 2, ch, 5.52 + z - 0.02);
  k.box(key, color, 0, H + 0.35, z + 0.14, W, 0.7, 0.28).box(key, color, -W / 2 + 0.12, H + 0.35, z - D / 2, 0.24, 0.7, D).box(key, color, W / 2 - 0.12, H + 0.35, z - D / 2, 0.24, 0.7, D);
  k.box('metal', 0xcfd2d4, 0, H + 0.72, z + 0.14, W + 0.06, 0.05, 0.36);
}
function roof(k, W, H, r) {                                                 // things that live on Tokyo roofs
  k.box('paint', 0xc9ccca, -W * 0.22, H + 0.8, -4.2, 1.9, 1.6, 1.4); k.cyl('paint', 0xe7e4da, W * 0.2, H + 1.9, -4.6, 1, 1, 1.9, 20); for (const a of [-0.7, 0.7]) for (const b of [-0.7, 0.7]) k.box('metal', 0x9aa0a4, W * 0.2 + a, H + 0.5, -4.6 + b, 0.1, 1, 0.1);
  for (let i = 0; i < 3; i++) ac(k, -W * 0.3 + i * 1.15, H + 0.42, -1.9);
  if (r() > 0.5) { k.cyl('metal', 0xb9bec2, W * 0.38, H + 2.2, -2.5, 0.03, 0.04, 4.4, 6); for (let i = 0; i < 4; i++) k.box('metal', 0xb9bec2, W * 0.38, H + 3 + i * 0.35, -2.5, 0.9 - i * 0.16, 0.03, 0.03); }
}
function ac(k, x, y, z) { k.box('paint', 0xe4e3dc, x, y, z, 0.86, 0.62, 0.32); k.cyl('paint', 0x4a4d50, x - 0.14, y, z + 0.165, 0.23, 0.23, 0.02, 20, [Math.PI / 2, 0, 0]); k.cyl('metal', 0x8a8f94, x - 0.14, y, z + 0.18, 0.06, 0.06, 0.02, 12, [Math.PI / 2, 0, 0]); }
function shop(k, W, h, o) {                                                   // glazed shop front with a door you could walk through, base and fascia
  const z = -0.22, r = o.rnd, n = o.n || Math.round(W / 1.7), fc = o.frame == null ? 0x26282b : o.frame, dw = W / n, dx = -W / 2 + W * (Math.floor(n / 2) + 0.5) / n, a = dx - dw / 2, b = dx + dw / 2, key = o.baseKey || 'concrete', bc = o.base || 0x8d8b86;
  k.room(0, h / 2, z, W, h, o.kind || 1, r(), o.dep || 6, null, 'front');
  SHOPS.push({ trade: o.trade, W, h, frame: k.frame.clone(), x: k.frame.elements[12], side: Math.sign(k.frame.elements[14]), door: [dx, dw], panes: [[(a - W / 2) / 2, (h + 0.35) / 2, a + W / 2, h - 0.35, z], [dx, h / 2, dw, h, z], [(b + W / 2) / 2, (h + 0.35) / 2, W / 2 - b, h - 0.35, z]] });
  k.box(key, bc, (a - W / 2) / 2, 0.175, -0.12, a + W / 2, 0.35, 0.24).box(key, bc, (b + W / 2) / 2, 0.175, -0.12, W / 2 - b, 0.35, 0.24).box('metal', 0xb4b8ba, dx, 0.012, -0.16, dw, 0.024, 0.3);
  for (let i = 0; i <= n; i++) k.box('paint', fc, -W / 2 + W * i / n, h / 2, z + 0.06, 0.08, h, 0.12);
  k.box('paint', fc, 0, h - 0.04, z + 0.06, W, 0.09, 0.12).box('paint', fc, 0, 2.35, z + 0.05, W, 0.06, 0.1);
  const dc = o.door || fc; k.box('paint', dc, dx, 0.09, z + 0.05, dw - 0.1, 0.13, 0.05).box('paint', dc, dx, 2.27, z + 0.05, dw - 0.1, 0.09, 0.05).box('paint', dc, a + 0.08, 1.18, z + 0.05, 0.07, 2.2, 0.05).box('paint', dc, b - 0.08, 1.18, z + 0.05, 0.07, 2.2, 0.05).cyl('metal', 0xd8d8d2, b - 0.2, 1.12, z + 0.13, 0.016, 0.016, 0.7, 12).cyl('metal', 0xd8d8d2, b - 0.2, 1.4, z + 0.1, 0.01, 0.01, 0.07, 8, [Math.PI / 2, 0, 0]).cyl('metal', 0xd8d8d2, b - 0.2, 0.84, z + 0.1, 0.01, 0.01, 0.07, 8, [Math.PI / 2, 0, 0]);
  openSign(k, o.signs, dx - dw * 0.22, 1.42, z + 0.04);
  if (o.sign) o.signs.panel(k, o.sign, 0, h + (o.sh || 0.7) / 2, o.trade === 'konbini' ? 0.135 : 0.16, W * (o.sw || 1), o.sh || 0.7, null, o.trade === 'konbini' ? 'sign' : 'letters');
  k.box('paint', o.fascia == null ? fc : o.fascia, 0, h + (o.sh || 0.7) / 2, -0.1, W, (o.sh || 0.7) + 0.06, 0.46);
}
function openSign(k, S, x, y, z) { const u = S.openUV ||= S.text('営業中', 200, 90, '#fbf6ea', '#b8322a'); S.panel(k, u, x, y, z + 0.012, 0.34, 0.153, null, 'sign'); k.box('wood', 0x7a4f30, x, y, z, 0.37, 0.18, 0.018); }
function awning(k, x, y, W, d, c1, c2, n = 11) {
  const w = W / n, a = 0.42; for (let i = 0; i < n; i++) { const c = i % 2 ? c2 : c1, X = x - W / 2 + w * (i + 0.5); k.box('cloth', c, X, y - Math.sin(a) * d / 2, Math.cos(a) * d / 2, w, 0.03, d, [a, 0, 0]); k.add('cloth', new T.CylinderGeometry(w / 2, w / 2, 0.025, 24), c, { p: [X, y - Math.sin(a) * d - 0.02, Math.cos(a) * d], r: [Math.PI / 2, 0, 0], s: [1, 1, 0.26] }); k.box('cloth', c, X, y - Math.sin(a) * d + 0.03, Math.cos(a) * d, w, 0.12, 0.025); }
}
function rail(k, x, y, z, W, c = 0x3a3d40, step = 0.14) { k.box('metal', c, x, y + 1.05, z, W, 0.05, 0.05).box('metal', c, x, y + 0.1, z, W, 0.04, 0.04); for (let i = 0, n = Math.round(W / step); i <= n; i++) k.box('metal', c, x - W / 2 + W * i / n, y + 0.57, z, 0.02, 0.92, 0.02); }

/* ---------- twelve buildings ---------- */
const B = {
  arches(k, W, c, S, r) {                                                      // cafe: plaster arches
    const H = 11.4; body(k, 'plaster', c, W, H, W - 0.24, 3.6);
    const n = Math.round(W / 2.9), g = []; for (let i = 0; i < n; i++) g.push({ t: 'arch', x: -W / 2 + W * (i + 0.5) / n, y: i === 2 ? 0.03 : 0.35, w: W / n - 0.7, h: i === 2 ? 3.32 : 3, kind: 2, dep: 6, mull: 1, key: 'front' });
    SHOPS.push({ trade: 'cafe', W, h: 3.6, frame: k.frame.clone(), x: k.frame.elements[12], side: Math.sign(k.frame.elements[14]), door: [g[2].x, g[2].w], panes: g.map((q) => [q.x, q.y + q.h / 2, q.w, q.h, -0.27]) }); for (const q of [-0.09, 0.09]) k.cyl('metal', 0xd8b25a, g[2].x + q, 1.12, -0.15, 0.015, 0.015, 0.6, 12); openSign(k, S, g[2].x - 0.5, 1.5, -0.2);
    wall(k, 'plaster', c, W, 0, 4.3, g, { rnd: r, frame: 0x24463f, trim: 0xfff3e2, th: 0.34 });
    for (let f = 0; f < 2; f++) { const a = [], m = n + 1; for (let i = 0; i < m; i++) a.push({ t: 'arch', x: -W / 2 + W * (i + 0.5) / m, y: 5.2 + f * 3.15, w: 1.15, h: 2, mull: 1 }); wall(k, 'plaster', c, W, 4.3 + f * 3.55, 3.55, a, { rnd: r, frame: 0x24463f, trim: 0xfff3e2, th: 0.34 }); }
    k.box('concrete', 0xfff3e2, 0, 4.36, 0.07, W + 0.1, 0.22, 0.34).box('concrete', 0xfff3e2, 0, 11.3, 0.1, W + 0.16, 0.3, 0.42);
    awning(k, 0, 3.95, W - 0.5, 1.5, 0xd6483b, 0xfff6ea, 15);
    S.panel(k, S.text('珈琲  CAFÉ', 720, 110, '#24463f', '#fff3e2'), 0, 4.72, 0.05, 4.6, 0.66); k.box('paint', 0x24463f, 0, 4.72, 0, 4.7, 0.74, 0.08);
    blade(k, S, '喫茶', W / 2 - 0.5, 6.7, '#d6483b', '#fff6ea'); roof(k, W, H, r); return H;
  },
  studio(k, W, c, S, r) {                                                      // the studio: coloured window boxes pushed out of timber
    const H = 14.6, C = [0xf2b233, 0xe8683a, 0x2f8f8b, 0xd9485f, 0x3f6fb5, 0xf2b233]; body(k, 'wood', 0xb98a5c, W, H, W - 0.64, 3.6);
    const s = rectPath(T.Shape, 0, 4.2, W, H - 4.2); k.add('wood', new T.ExtrudeGeometry(s, { depth: 0.12, bevelEnabled: false }), c, { p: [0, 0, -0.3] });
    for (let i = 0; i < W / 0.42; i++) k.box('wood', c, -W / 2 + 0.2 + i * 0.42, 4.2 + (H - 4.2) / 2, -0.12, 0.07, H - 4.2, 0.14);
    shop(k, W - 0.4, 3.6, { trade: 'studio', kind: 2, rnd: r, frame: 0x1f2326, sign: S.text('STUDIO  design + prototyping', 1100, 96, null, '#fdf7ea', { weight: 600 }), signs: S, dep: 7 });
    let q = 0; for (let f = 0; f < 3; f++) for (let i = 0; i < 3; i++) {
      const w = 1.5 + r() * 1.2, h = 1.6 + r() * 0.7, x = -W / 2 + W * (i + 0.5) / 3 + (r() - 0.5) * 0.7, y = 5 + f * 3.15 + r() * 0.35, d = 0.45 + r() * 0.6, col = C[q++ % 6];
      k.box('paint', col, x, y + h, d / 2 - 0.1, w + 0.2, 0.1, d + 0.2).box('paint', col, x, y, d / 2 - 0.1, w + 0.2, 0.1, d + 0.2).box('paint', col, x - w / 2 - 0.05, y + h / 2, d / 2 - 0.1, 0.1, h, d + 0.2).box('paint', col, x + w / 2 + 0.05, y + h / 2, d / 2 - 0.1, 0.1, h, d + 0.2);
      k.room(x, y + h / 2, d - 0.14, w, h, 0, r(), 3.6); k.box('paint', 0x26282b, x + w * 0.16, y + h / 2, d - 0.1, 0.05, h, 0.05);
    }
    roof(k, W, H, r); return H;
  },
  konbini(k, W, c, S, r) {                                                    // 24h shop below, round windows above
    const H = 11.2; body(k, 'tile', c, W, H, W - 0.24, 3.1);
    const st = S.draw(1200, 100, (g, w, h) => { g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); ['#1fa38a', '#f29a2e', '#e2483d'].forEach((q, i) => { g.fillStyle = q; g.fillRect(0, 10 + i * 28, w, 22); }); g.fillStyle = '#fff'; g.fillRect(w / 2 - 170, 0, 340, h); g.fillStyle = '#17665a'; g.font = '800 82px Helvetica,Arial'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('24h', w / 2, h * 0.54); });
    shop(k, W, 3.1, { trade: 'konbini', rnd: r, frame: 0xdfe3e4, sign: st, signs: S, sh: 0.8, dep: 8, fascia: 0xf4f4f0 });
    for (let f = 0; f < 2; f++) { const a = []; const n = Math.round(W / 2.3); for (let i = 0; i < n; i++) a.push({ t: 'round', x: -W / 2 + W * (i + 0.5) / n, y: 4.75 + f * 3.2, w: 1.6, h: 1.6, mull: 0 }); wall(k, 'tile', c, W, 3.9 + f * 3.65, 3.65, a, { rnd: r, frame: 0x1fa38a, trim: 0xffffff }); }
    roof(k, W, H, r); return H;
  },
  books(k, W, c, S, r) {                                                     // bookshop: the front is a shelf of giant book spines
    const H = 12.2, C = [0xb5403a, 0x1f5f6b, 0xe0a33a, 0x3f7d57, 0x6a4c8c, 0xe9dcc0, 0x27466e, 0xd9774a, 0x8c2f45, 0x7fa8a3]; body(k, 'concrete', 0x5c5a58, W, H, W - 0.24, 3.4);
    shop(k, W, 3.4, { trade: 'books', rnd: r, frame: 0x3a2a20, sign: S.text('本  BOOKS', 900, 100, null, '#f3dfb4'), signs: S, sw: 0.8, dep: 7, base: 0x5a4334, baseKey: 'wood' });
    for (let f = 0; f < 2; f++) {
      const y = 4.3 + f * 3.95; k.room(0, y + 1.8, -0.25, W, 3.6, 0, r(), 4); k.box('wood', 0x9c6b41, 0, y - 0.08, 0.05, W, 0.2, 0.75);
      for (let x = -W / 2 + 0.12; x < W / 2 - 0.2;) {
        const w = 0.2 + r() * 0.42, h = 2.2 + r() * 1.25, col = C[Math.floor(r() * 10)]; if (x + w > W / 2) break;
        if (r() > 0.2) { const tilt = r() > 0.92 ? 0.1 : 0; k.add('paint', new T.BoxGeometry(w - 0.02, h, 0.5), col, { p: [x + w / 2, y + h / 2, 0.02], r: [0, 0, tilt] }); k.box('metal', 0xe8cf8e, x + w / 2, y + h * 0.82, 0.275, w - 0.03, 0.045, 0.012).box('metal', 0xe8cf8e, x + w / 2, y + h * 0.18, 0.275, w - 0.03, 0.045, 0.012); if (w > 0.4) k.box('paint', 0xf5ecd8, x + w / 2, y + h * 0.55, 0.275, w * 0.45, h * 0.3, 0.01); x += w; } else x += 0.65;
      }
    }
    k.box('wood', 0x9c6b41, 0, H - 0.05, 0.05, W, 0.24, 0.8).box('wood', 0x9c6b41, -W / 2 + 0.06, 8.1, 0.05, 0.14, 8, 0.75).box('wood', 0x9c6b41, W / 2 - 0.06, 8.1, 0.05, 0.14, 8, 0.75); roof(k, W, H, r); return H;
  },
  fins(k, W, c, S, r) {                                                         // glass block with fins that shift from blue to pink
    const H = 17.5; body(k, 'concrete', 0xd9d6cf, W, H, W - 0.24, 3.5); const A = new T.Color(0x2a6fdb), M = new T.Color(0x9b5bd0), Z = new T.Color(0xff6f91), q = new T.Color();
    for (let f = 0; f < 4; f++) { k.box('concrete', 0xf0eee8, 0, 4 + f * 3.35, -0.05, W, 0.3, 0.5); for (let i = 0; i < 4; i++) k.room(-W / 2 + W * (i + 0.5) / 4, 5.82 + f * 3.35, -0.24, W / 4, 3.05, 0, r(), 4.5); }
    shop(k, W, 3.5, { trade: 'gallery', kind: 2, rnd: r, sign: S.text('GALLERY 光', 900, 90, null, '#2a3f7a', { weight: 600 }), signs: S, sw: 0.7, sh: 0.5, fascia: 0xf0eee8, dep: 8 });
    const n = Math.round(W / 0.36); for (let i = 0; i <= n; i++) { const u = i / n; q.copy(u < 0.5 ? A : M).lerp(u < 0.5 ? M : Z, (u < 0.5 ? u : u - 0.5) * 2); const w = 0.32 + 0.24 * Math.sin(u * Math.PI * 3.2); k.box('paint', q.getHex(), -W / 2 + W * u, 10.6, 0.1 + w / 2, 0.05, 13.4, w, [0, 0.35 * Math.sin(u * 7), 0]); }
    k.box('concrete', 0xf0eee8, 0, H - 0.05, 0.25, W, 0.3, 1.1); roof(k, W, H, r); return H;
  },
  waves(k, W, c, S, r) {                                                        // flowing white balconies, coral undersides
    const H = 16.4; body(k, 'plaster', 0xfaf5ec, W, H, W - 0.24, 3.5);
    shop(k, W, 3.5, { trade: 'flower', kind: 2, rnd: r, sign: S.text('花  flower', 760, 100, null, '#d2506c', { weight: 600 }), signs: S, sw: 0.7, fascia: 0xfff7ee, frame: 0xd8d2c6 });
    for (let f = 0; f < 4; f++) {
      const y = 4.35 + f * 3.05, ph = f * 1.35, d = (x) => 0.75 + 0.42 * Math.sin(x * 0.95 + ph), sh = (y0, off) => { const s = new T.Shape(); s.moveTo(-W / 2, 0); for (let i = 0; i <= 28; i++) { const x = -W / 2 + W * i / 28; s.lineTo(x, -d(x) - off); } s.lineTo(W / 2, 0); s.closePath(); return s; };
      k.add('plaster', new T.ExtrudeGeometry(sh(y, 0), { depth: 0.2, bevelEnabled: false }), 0xfffaf2, { r: [-Math.PI / 2, 0, 0], p: [0, y, 0] }); k.add('paint', new T.ExtrudeGeometry(sh(y, -0.06), { depth: 0.02, bevelEnabled: false }), c, { r: [-Math.PI / 2, 0, 0], p: [0, y - 0.022, 0] });
      for (let i = 0; i < 28; i++) { const x0 = -W / 2 + W * i / 28, x1 = x0 + W / 28, z0 = d(x0), z1 = d(x1), L = Math.hypot(x1 - x0, z1 - z0), a = -Math.atan2(z1 - z0, x1 - x0); k.box('plaster', 0xfffaf2, (x0 + x1) / 2, y + 0.55, (z0 + z1) / 2 - 0.05, L + 0.02, 0.75, 0.08, [0, a, 0]); }
      for (let i = 0; i < 3; i++) { k.room(-W / 2 + W * (i + 0.5) / 3, y + 1.5, -0.2, W / 3, 2.6, 0, r(), 4); k.box('plaster', 0xfaf5ec, -W / 2 + W * i / 3, y + 1.6, -0.1, 0.25, 2.9, 0.3); k.box('paint', 0x3a3d40, -W / 2 + W * (i + 0.5) / 3, y + 1.5, -0.16, 0.05, 2.6, 0.05); }
    }
    k.box('plaster', 0xfaf5ec, W / 2 - 0.12, 10, -0.1, 0.25, 12.6, 0.3); roof(k, W, H, r); return H;
  },
  cubes(k, W, c, S, r) {                                                          // stacked, shifted rooms in primary colours
    const H = 14.2, C = [0xe8483f, 0xf6c12e, 0x2c7fc4, 0x35a06b, 0xf08a3c, 0xf3efe6, 0x8b5fbf]; body(k, 'plaster', 0xf3efe6, W, H, W - 0.24, 3.3);
    shop(k, W, 3.3, { trade: 'playlab', kind: 2, rnd: r, sign: S.text('PLAY LAB', 800, 100, null, '#243b6b', { weight: 800 }), signs: S, sw: 0.75, fascia: 0xf6c12e, frame: 0x243b6b });
    let q = 0; for (let f = 0; f < 3; f++) { const n = 3 + (f % 2), w = W / n; for (let i = 0; i < n; i++) { const x = -W / 2 + w * (i + 0.5), y = 4.15 + f * 3.35, d = 0.35 + 0.9 * r(), col = C[(q += 1 + (r() > 0.6 ? 1 : 0)) % 7], t = (i + f) % 3;
      k.frame.multiply(new T.Matrix4().makeTranslation(x, 0, d)); const h = t === 0 ? { t: 'round', x: 0, y: y + 0.75, w: 1.7, h: 1.7, mull: 0 } : t === 1 ? { t: 'rect', x: 0, y: y + 0.65, w: w * 0.62, h: 1.9 } : { t: 'arch', x: 0, y: y + 0.6, w: 1.5, h: 2.1, mull: 1 };
      wall(k, 'plaster', col, w - 0.06, y, 3.25, [h], { rnd: r, frame: 0x2a2c30, trim: 0xfff8ec, sillC: 0xfff8ec }); for (const s of [-1, 1]) k.box('plaster', col, s * (w / 2 - 0.13), y + 1.625, -0.3 - d / 2, 0.2, 3.25, d); k.box('plaster', col, 0, y + 3.16, -0.3 - d / 2, w - 0.06, 0.18, d).box('plaster', col, 0, y + 0.08, -0.3 - d / 2, w - 0.06, 0.16, d);
      k.frame.multiply(new T.Matrix4().makeTranslation(-x, 0, -d)); } }
    roof(k, W, H, r); return H;
  },
  terrace(k, W, c, S, r) {                                                      // green tiled housing with planted balconies
    const H = 14.8; body(k, 'tile', c, W, H, W - 0.24, 3.3); const n = 3, w = W / n;
    shop(k, W, 3.3, { trade: 'pharmacy', rnd: r, sign: S.text('くすり  PHARMACY', 900, 90, null, '#1c7a55'), signs: S, sw: 0.8, fascia: 0xffffff });
    for (let f = 0; f < 3; f++) { const y = 4 + f * 3.55, a = []; for (let i = 0; i < n; i++) a.push({ x: -W / 2 + w * (i + 0.5), y: y + 0.12, w: w - 1.1, h: 2.35, mull: 1 }); wall(k, 'tile', c, W, y, 3.55, a, { rnd: r, sill: false, frame: 0xf4f1ea });
      for (let i = 0; i < n; i++) { const x = -W / 2 + w * (i + 0.5), bw = w - 0.5; k.box('concrete', 0xefeae0, x, y, 0.55, bw, 0.16, 1.2); rail(k, x, y + 0.05, 1.1, bw, 0xf4f1ea); k.box('metal', 0xf4f1ea, x - bw / 2, y + 1.1, 0.55, 0.04, 0.05, 1.1).box('metal', 0xf4f1ea, x + bw / 2, y + 1.1, 0.55, 0.04, 0.05, 1.1); k.box('wood', 0xa9713f, x, y + 0.28, 0.86, bw - 0.3, 0.32, 0.3); this.green.push([x, y + 0.42, 0.88, bw - 0.4, k.frame.clone()]); if (r() > 0.5) ac(k, x + bw / 2 - 0.55, y + 0.4, 0.3); } }
    blade(k, S, '薬', -W / 2 + 0.5, 6.2, '#1c7a55', '#fff'); roof(k, W, H, r); return H;
  },
  capsules(k, W, c, S, r) {                                                      // rounded pods, one porthole each
    const H = 15.6, C = [0x8fd0cf, 0xf6b7a8, 0xf7e2a6, 0xb9c8ee]; body(k, 'concrete', 0xb9b6b0, W, H, W - 0.24, 3.3);
    shop(k, W, 3.3, { trade: 'hotel', kind: 2, rnd: r, sign: S.text('HOTEL 1F', 700, 90, null, '#bfe9e7', { weight: 600 }), signs: S, sw: 0.6, fascia: 0x2d3440 });
    const n = Math.round(W / 2.35), w = W / n; for (let f = 0; f < 5; f++) for (let i = 0; i < n; i++) { const x = -W / 2 + w * (i + 0.5), y = 5.3 + f * 2.28, d = 0.25 + 0.35 * ((i + f) % 2); k.add('gloss', new T.RoundedBoxGeometry(w - 0.14, 2.14, 1.7, 3, 0.26), C[(i * 2 + f * 3) % 4], { p: [x, y, d - 0.5] }); k.add('metal', new T.TorusGeometry(0.62, 0.07, 10, 28), 0xe9e9e4, { p: [x, y, d + 0.36] });
      const g = new T.CircleGeometry(0.6, 28), a = new Float32Array(g.attributes.position.count * 4), sd = r(); for (let v = 0; v < a.length; v += 4) a.set([1.2, 1.2, Math.min(0.98, sd + 0.01), 2.4], v); g.setAttribute('aRoom', new T.BufferAttribute(a, 4)); k.add('room', g, 0xffffff, { p: [x, y, d + 0.365], keepUV: true }); }
    roof(k, W, H, r); return H;
  },
  folded(k, W, c, S, r) {                                                         // folded facets in sky, cobalt and white
    const H = 16; body(k, 'concrete', 0xe6e6e4, W, H, W - 0.24, 3.5); const C = [0x1f4fa8, 0x4c9be0, 0xf4f6f7, 0x9fd0ee, 0xf9c846];
    shop(k, W, 3.5, { trade: 'robotics', kind: 2, rnd: r, sign: S.text('ROBOTICS', 800, 90, null, '#ffffff', { weight: 700 }), signs: S, sw: 0.7, fascia: 0x1f4fa8 });
    const n = Math.round(W / 1.7), w = W / n, m = 6, h = (H - 4.1) / m; const tri = (a, b, d, col) => { const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute([...a, ...b, ...d], 3)); g.computeVertexNormals(); k.add('gloss', g, col); };
    for (let f = 0; f < m; f++) for (let i = 0; i < n; i++) { const x = -W / 2 + w * i, y = 4.15 + h * f, p = [x + w * (0.25 + 0.5 * r()), y + h * (0.3 + 0.4 * r()), 0.35 + 0.3 * r()], a = [x, y, 0], b = [x + w, y, 0], d = [x + w, y + h, 0], e = [x, y + h, 0]; if ((i * 3 + f * 2) % 5 < 2) { k.room(x + w / 2, y + h / 2, 0, w - 0.1, h - 0.1, 0, r(), 4); k.box('paint', 0xf4f6f7, x + w / 2, y + 0.03, 0.03, w, 0.08, 0.1).box('paint', 0xf4f6f7, x + w / 2, y + h - 0.03, 0.03, w, 0.08, 0.1).box('paint', 0xf4f6f7, x + 0.03, y + h / 2, 0.03, 0.08, h, 0.1).box('paint', 0xf4f6f7, x + w - 0.03, y + h / 2, 0.03, 0.08, h, 0.1); }
      else { const q = Math.floor(r() * 9); tri(a, b, p, C[q % 5]); tri(b, d, p, C[(q + 1) % 4]); tri(d, e, p, C[(q + 2) % 4]); tri(e, a, p, C[(q + 1) % 4]); } }
    k.box('paint', 0xf4f6f7, 0, H + 0.02, 0.1, W, 0.3, 0.7); roof(k, W, H, r); return H;
  },
  brick(k, W, c, S, r) {                                                             // warm brick, tall arched windows, green shop front
    const H = 13; body(k, 'brick', c, W, H, W - 0.24, 3.4); shop(k, W, 3.4, { trade: 'bakery', kind: 2, rnd: r, frame: 0x1f4d3d, sign: S.text('BAKERY  パン', 820, 100, null, '#f6dfa8'), signs: S, sw: 0.86, fascia: 0x1f4d3d, base: 0x1f4d3d, baseKey: 'paint', dep: 6 });
    const n = Math.round(W / 2.2); for (let f = 0; f < 2; f++) { const a = []; for (let i = 0; i < n; i++) a.push({ t: 'arch', x: -W / 2 + W * (i + 0.5) / n, y: 5.1 + f * 4.35, w: 1.25, h: 2.7, mull: 1 }); wall(k, 'brick', c, W, 4.1 + f * 4.45, 4.45, a, { rnd: r, frame: 0xf4efe2, trim: 0xe9dcc2 }); k.box('concrete', 0xe9dcc2, 0, 4.18 + f * 4.45, 0.06, W + 0.06, 0.2, 0.26); }
    for (let i = 0; i < W / 0.5; i++) k.box('concrete', 0xe9dcc2, -W / 2 + 0.25 + i * 0.5, H - 0.28, 0.12, 0.2, 0.26, 0.26); k.box('concrete', 0xe9dcc2, 0, H - 0.04, 0.16, W + 0.2, 0.22, 0.5); awning(k, 0, 3.35, W * 0.55, 1.1, 0x1f4d3d, 0xf6e7c4, 9); roof(k, W, H, r); return H;
  },
  pixels(k, W, c, S, r) {                                                            // ceramic mosaic: a sunset over water in tiles
    const H = 15, st = [0x17365c, 0x1f6f8b, 0x46a6a0, 0xf6c667, 0xf28a4b, 0xe0524f, 0x8c3b6f].map((v) => new T.Color(v)), q = new T.Color(); body(k, 'tile', 0x2a3a4a, W, H, W - 0.24, 3.4);
    shop(k, W, 3.4, { trade: 'sento', kind: 2, rnd: r, sign: S.text('銭湯  SENTO', 860, 100, null, '#ffd98a'), signs: S, sw: 0.8, fascia: 0x17365c });
    const s = 0.42, nx = Math.floor(W / s), ny = Math.floor((H - 4.2) / s), win = (i, j) => (j % 8 >= 2 && j % 8 <= 5 && i % 6 >= 1 && i % 6 <= 3);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { if (win(i, j)) continue; const u = j / ny + 0.07 * Math.sin(i * 0.5 + j * 0.25) + 0.05 * (r() - 0.5); const dx = i - nx * 0.62, dy = (j - ny * 0.62); let f = Math.max(0, Math.min(5.999, u * 6)); q.copy(st[Math.floor(f)]).lerp(st[Math.floor(f) + 1], f % 1); if (dx * dx + dy * dy < 18) q.set(0xffe9a8); k.add('gloss', new T.BoxGeometry(s - 0.035, s - 0.035, 0.1), q.getHex(), { p: [-W / 2 + s * (i + 0.5) + (W - nx * s) / 2, 4.2 + s * (j + 0.5), 0.02 + 0.05 * r()] }); }
    for (let j = 2; j < ny; j += 8) for (let i = 1; i + 2 < nx; i += 6) { const x = -W / 2 + s * (i + 1.5) + (W - nx * s) / 2, y = 4.2 + s * (j + 2), hh = Math.min(4, ny - j) * s; k.room(x, 4.2 + s * j + hh / 2, -0.06, 3 * s, hh, 0, r(), 4); k.box('paint', 0xf4f1ea, x, y, 0, 0.06, hh, 0.08); }
    k.box('concrete', 0xf4f1ea, 0, H, 0.05, W, 0.25, 0.5); roof(k, W, H, r); return H;
  },
  green: [],
};
function blade(k, S, s, x, y, bg, fg) {                                                // vertical sign sticking out over the pavement
  const h = 0.62 * [...s].length + 0.35, uv = S.text(s, 110, Math.round(110 * h / 0.62), bg, fg, { vertical: true });
  k.box('paint', bg, x, y, 0.62, 0.16, h + 0.06, 0.68).box('metal', 0x777c80, x, y + h * 0.35, 0.15, 0.05, 0.05, 0.35).box('metal', 0x777c80, x, y - h * 0.35, 0.15, 0.05, 0.05, 0.35);
  S.panel(k, uv, x + 0.085, y, 0.62, 0.62, h, [0, Math.PI / 2, 0]); S.panel(k, uv, x - 0.085, y, 0.62, 0.62, h, [0, -Math.PI / 2, 0]);
}
// [design, width, colour]; the order is the order along the street, left to right as seen from the road
const FAR = [['capsules', 9.4, 0], ['brick', 10.6, 0xd9694a], ['terrace', 10.4, 0x7fc4a1], ['arches', 11.8, 0xf08a72], ['studio', 10.6, 0xd6a870], ['konbini', 10.8, 0xffffff], ['books', 10.2, 0], ['cubes', 11.4, 0], ['fins', 10.2, 0], ['pixels', 9.6, 0], ['waves', 10.2, 0xff8f7a]];
const NEAR = [['folded', 10.4, 0], ['konbini', 9.8, 0xffe9b8], ['pixels', 11.2, 0], ['waves', 11, 0xf7b733], ['brick', 11.2, 0xc9573f], ['folded', 11.4, 0], ['arches', 11.6, 0x6fb7c9], ['capsules', 9.4, 0], ['terrace', 10.2, 0xf3b0a0], ['cubes', 10.6, 0], ['fins', 9.8, 0]];

/* ---------- canvas textures for the ground ---------- */
function canvas(w, h, fn, srgb = true) { const c = document.createElement('canvas'); c.width = w; c.height = h; fn(c.getContext('2d'), w, h); const t = new T.CanvasTexture(c); t.wrapS = t.wrapT = T.RepeatWrapping; if (srgb) t.colorSpace = T.SRGBColorSpace; t.anisotropy = 8; return t; }
function wear(g, w, h, r, n, a) { g.globalCompositeOperation = 'destination-out'; for (let i = 0; i < n; i++) { g.fillStyle = `rgba(0,0,0,${a * r()})`; const s = 1 + r() * r() * 9; g.beginPath(); g.ellipse(r() * w, r() * h, s * (1 + r() * 2), s * 0.6, r() * 3, 0, 7); g.fill(); } g.globalCompositeOperation = 'source-over'; }
function plazaTexture() {                                                                   // the coloured shared space around the crossing
  const r = rng(8); return canvas(2048, 1024, (g, w, h) => {
    g.fillStyle = '#e58a66'; g.fillRect(0, 0, w, h);
    const C = ['#f3c98b', '#d96a55', '#f6e3c5', '#5fa8a0', '#eda55d', '#c95a52', '#8cc3b8'];
    C.forEach((c, i) => { g.fillStyle = c; g.beginPath(); const y0 = h * (i + 0.4) / C.length, f = (x) => y0 + 95 * Math.sin(x / w * 6.28 * 1.25 + i * 0.9) + 38 * Math.sin(x / w * 6.28 * 3 + i * 2); g.moveTo(0, f(0)); for (let x = 0; x <= w; x += 16) g.lineTo(x, f(x)); for (let x = w; x >= 0; x -= 16) g.lineTo(x, f(x) + 62 + 40 * Math.sin(x / w * 6.28 + i)); g.fill(); });
    const im = g.getImageData(0, 0, w, h), d = im.data; for (let i = 0; i < d.length; i += 4) { const n = 0.86 + 0.14 * r(); d[i] *= n; d[i + 1] *= n; d[i + 2] *= n; } g.putImageData(im, 0, 0);
    g.strokeStyle = 'rgba(50,30,20,.22)'; g.lineWidth = 2; const s = 1024 / 7; for (let x = 0; x < w; x += s / 2) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); } for (let y = 0; y < h; y += s / 4) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
    wear(g, w, h, r, 900, 0.25);
  });
}

/* ---------- Tokyo ---------- */
/* Tokyo Tower, in its real proportions (333 m tall; built at about a third of its size and distance) */
function tokyoTower(scene) {
  const k = new Kit(), O = new T.Color(0xf04a1c), W = new T.Color(0xf6f1e8), haze = new T.Color(0xcfdeee), q = 0.4, P = [[0, 88], [12, 77], [28, 63], [50, 50], [80, 38.5], [115, 29.5], [145, 24], [160, 21], [200, 15], [240, 10], [252, 8]];
  const w = (h) => { for (let i = 1; i < P.length; i++) if (h <= P[i][0]) { const [a, b] = [P[i - 1], P[i]]; return (b[1] + (a[1] - b[1]) * (b[0] - h) / (b[0] - a[0])) / 2; } return 4; }, col = (h) => { const c = (h < 145 ? Math.floor(h / 48.4) % 2 : Math.floor((h - 145) / 35) % 2) ? W : O; return c.clone().lerp(haze, 0.13).getHex(); };
  const bar = (a, b, t) => { const A = new T.Vector3(...a).multiplyScalar(q), D = new T.Vector3(...b).multiplyScalar(q).sub(A), L = D.length(), g = new T.BoxGeometry(t * q, L, t * q); g.applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), D.normalize())); k.add('lattice', g, col((a[1] + b[1]) / 2), { p: A.addScaledVector(D, L / 2).toArray() }); };
  const lv = [0]; while (lv[lv.length - 1] < 250) { const h = lv[lv.length - 1]; lv.push(Math.min(252, h + Math.max(5.2, w(h) * 0.42))); }
  for (let i = 0; i + 1 < lv.length; i++) { const a = lv[i], b = lv[i + 1], A = w(a), B = w(b), t = a < 60 ? 3.4 : a < 145 ? 2.6 : 1.7;
    for (const [x, z] of [[1, 1], [1, -1], [-1, -1], [-1, 1]]) { bar([x * A, a, z * A], [x * B, b, z * B], t); const [X, Z] = [-z, x]; if (b > 30) { bar([x * B, b, z * B], [X * B, b, Z * B], t * 0.5); bar([x * A, a, z * A], [X * B, b, Z * B], t * 0.42); bar([X * A, a, Z * A], [x * B, b, z * B], t * 0.42); } else { const n = 0.3; bar([x * A, a, z * A], [x * B + (X - x) * B * n, b, z * B + (Z - z) * B * n], t * 0.5); bar([x * A + (X - x) * A * n, a, z * A + (Z - z) * A * n], [x * B, b, z * B], t * 0.5); bar([x * A + (X - x) * A * n, a, z * A + (Z - z) * A * n], [x * B + (X - x) * B * n, b, z * B + (Z - z) * B * n], t * 0.7); } } }
  for (const s of [-1, 1]) for (const e of [0, 1]) { let p = null; for (let i = 0; i <= 12; i++) { const a = Math.PI * i / 12, hw = w(20) * 0.66, c = -Math.cos(a) * hw, y = 4 + 25 * Math.sin(a), d = w(y) * s, n = e ? [d, y, c] : [c, y, d]; if (p) bar(p, n, 2.2); p = n; } }                    // the arches between the legs
  const V0 = new T.Color(0xf4f2ec).lerp(haze, 0.13).getHex(), G = 0x4d6577; for (const [y, a, h] of [[146, 30, 4.6], [153, 28, 4.6]]) k.box('lattice', V0, 0, y * q, 0, a * q, h * q, a * q).box('deck', G, 0, (y + 0.4) * q, 0, (a + 0.3) * q, 2 * q, (a + 0.3) * q); k.box('lattice', V0, 0, 158 * q, 0, 22 * q, 3 * q, 22 * q).cyl('lattice', V0, 0, 250 * q, 0, 7.4 * q, 6.2 * q, 6.5 * q, 16).cyl('deck', G, 0, 250.6 * q, 0, 7.5 * q, 7.1 * q, 2.6 * q, 16);
  for (const [a, b, r0, c] of [[252, 285, 2.6, W], [285, 303, 1.9, O], [303, 319, 1.3, W], [319, 333, 0.9, O]]) k.cyl('lattice', c.clone().lerp(haze, 0.13).getHex(), 0, (a + b) / 2 * q, 0, r0 * 0.8 * q, r0 * q, (b - a) * q, 10);
  const lit = { value: 0 }, m = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, fog: false }), d = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.3, fog: false }); m.onBeforeCompile = (h) => { h.uniforms.uLit = lit; h.vertexShader = h.vertexShader.replace('#include <common>', '#include <common>\nvarying float vH;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvH = position.y;'); h.fragmentShader = h.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vH; uniform float uLit;').replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += (vColor.rgb * .75 + .25) * vec3(1., .5, .18) * uLit * (.75 + .5 * smoothstep(134., 0., vH));'); };
  const g = k.build({ lattice: m, deck: d }); g.traverse((o) => { o.castShadow = o.receiveShadow = false; }); g.position.set(302, 0, -9); g.scale.setScalar(0.84); scene.add(g); return (n) => { lit.value = n * 2.1; d.emissive.set(0xffd9a0); d.emissiveIntensity = n * 1.6; };
}
/* paper lanterns: red and white, lit from inside in the evening */
function lantern(k, x, y, z, s, c) { const g = new T.SphereGeometry(1, 20, 14), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const f = 1 - 0.035 * (0.5 + 0.5 * Math.cos(p.getY(i) * 34)); p.setX(i, p.getX(i) * f); p.setZ(i, p.getZ(i) * f); } g.computeVertexNormals(); k.add('lantern', g, c, { p: [x, y, z], s: [0.2 * s, 0.25 * s, 0.2 * s] }); for (const q of [-1, 1]) k.cyl('paint', 0x1b1c1e, x, y + q * 0.235 * s, z, 0.1 * s, 0.1 * s, 0.05 * s, 16); }

/* ---------- loading ---------- */
export function makeLoader() { const l = new T.GLTFLoader(); l.setMeshoptDecoder(T.MeshoptDecoder); const cache = {}; return (n) => cache[n] ||= l.loadAsync(MODELS + n + '.glb'); }

export async function buildWorld(scene, load, lite) {
  /* the surface pictures come after the shapes: until then each is one plain dot, and the street is still a pencil drawing */
  const tl = new T.ImageLoader(), later = [], got = {}, dot = (c) => canvas(1, 1, (g) => { g.fillStyle = c; g.fillRect(0, 0, 1, 1); }).image, DOT = { Diffuse: dot('#c8c4bc'), nor_gl: dot('#8080ff'), arm: dot('#ffd000') };
  const tex = (n, k, rep) => { const t = new T.Texture(DOT[k]), u = `${TEX}${n}_${k}.webp`; t.needsUpdate = true; later.push(() => (got[u] ||= tl.loadAsync(u)).then((i) => { t.dispose(); t.image = i; t.needsUpdate = true; }).catch((e) => console.warn(e))); t.wrapS = t.wrapT = T.RepeatWrapping; if (k === 'Diffuse') t.colorSpace = T.SRGBColorSpace; t.anisotropy = 8; if (rep) t.repeat.set(rep, rep); return t; };
  const pbr = (n, o = {}) => new T.MeshStandardMaterial({ map: tex(n, 'Diffuse'), normalMap: tex(n, 'nor_gl'), roughnessMap: tex(n, 'arm'), roughness: 1, vertexColors: true, ...o });
  const signs = new Signs(), S = signs;
  const mats = {
    plaster: pbr('painted_plaster_wall', { normalScale: new T.Vector2(0.7, 0.7) }), tile: pbr('long_white_tiles', { roughness: 0.55 }), brick: pbr('brick_wall_10'), concrete: pbr('concrete_wall_006', { normalScale: new T.Vector2(0.5, 0.5) }), wood: pbr('plank_flooring_02', { roughness: 0.95 }),
    pave: pbr('concrete_pavement'), paver: pbr('brick_pavement_02'),
    paint: new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.48 }), gloss: new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.2 }), metal: new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.34, metalness: 0.85 }), cloth: new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, side: T.DoubleSide }),
    room: roomMaterial(), front: null, sign: new T.MeshStandardMaterial({ roughness: 0.5 }), letters: new T.MeshStandardMaterial({ roughness: 0.45, alphaTest: 0.5, alphaToCoverage: true }), glow: new T.MeshBasicMaterial({ vertexColors: true }),
  };
  mats.front = mats.room; SHOPS.length = 0;
  const k = new Kit(); k.scale = { plaster: 0.4, tile: 0.5, brick: 0.42, concrete: 0.4, wood: 0.5, pave: 0.42, paver: 0.42 };
  const north = new T.Group(), south = new T.Group(); scene.add(north, south);
  const tops = [];

  /* buildings */
  B.green = [];
  const place = (list, side) => {
    const gap = 0.55, total = list.reduce((a, b) => a + b[1] + gap, -gap); let x = -total / 2;
    list.forEach(([d, w, c], i) => { const cx = x + w / 2; k.at(side < 0 ? cx : -cx, KERB, side * FRONT, side < 0 ? 0 : Math.PI); const h = B[d](k, w, c, S, rng(100 * i + (side < 0 ? 3 : 57))); tops.push([side < 0 ? cx : -cx, h, side]); x += w + gap; });
  };
  place(FAR, -1); north.add(k.build(mats)); const g1 = B.green.splice(0); place(NEAR, 1); south.add(k.build(mats)); const g2 = B.green.splice(0);

  /* the city beyond: simple towers behind and at both ends */
  const tw = canvas(256, 256, (g) => { const r = rng(4); g.fillStyle = '#fff'; g.fillRect(0, 0, 256, 256); for (let y = 0; y < 8; y++) { g.fillStyle = '#d9d7d2'; g.fillRect(0, y * 32 + 27, 256, 2); for (let x = 0; x < 8; x++) { const q = g.createLinearGradient(0, y * 32 + 6, 0, y * 32 + 24), l = 48 + r() * 18; q.addColorStop(0, `hsl(${205 + r() * 16} 26% ${l + 12}%)`); q.addColorStop(1, `hsl(${208 + r() * 16} 22% ${l - 6}%)`); g.fillStyle = q; g.fillRect(x * 32 + 5, y * 32 + 6, 22, 18); g.fillStyle = 'rgba(255,255,255,.7)'; g.fillRect(x * 32 + 15, y * 32 + 6, 2, 18); if (r() > 0.6) { g.fillStyle = 'rgba(245,240,228,.75)'; g.fillRect(x * 32 + 5, y * 32 + 6, 22, 5 + r() * 9); } } } });
  const te = canvas(256, 256, (g) => { const r = rng(9); g.fillStyle = '#000'; g.fillRect(0, 0, 256, 256); for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) if (r() > 0.5) { g.fillStyle = `hsl(${32 + r() * 18} 85% ${50 + r() * 22}%)`; g.fillRect(x * 32 + 5, y * 32 + 7, 22, 19); } });
  mats.tower = new T.MeshStandardMaterial({ map: tw, emissiveMap: te, emissive: 0xffffff, emissiveIntensity: 0, vertexColors: true, roughness: 0.6 }); k.scale.tower = 1 / 22;
  { const r = rng(21), C = [0xe6d5c6, 0xdfe6ea, 0xe8dfc6, 0xd3deda, 0xdcc6bc, 0xd6d6e0, 0xeae7df]; k.at(0, 0, 0);
    for (let i = 0; i < 26; i++) { const s = i % 2 ? 1 : -1, x = -78 + 156 * (i / 25) + r() * 4, h = 15 + r() * 24, w = 9 + r() * 6; k.box('tower', C[Math.floor(r() * 7)], x, h / 2, s * (27 + r() * 13), w, h, 11); }
    for (const s of [-1, 1]) for (let i = 0; i < 6; i++) { const mid = s > 0 && (i === 2 || i === 3), h = mid ? 4.5 + r() * 2 : 13 + r() * 22; k.box('tower', C[Math.floor(r() * 7)], s * (END + 13 + r() * 6), h / 2, -27 + i * 11, 13, h, mid ? 11.2 : 10.4); } north.add(k.build(mats)); }

  /* ground */
  const flat = (key, x0, x1, z0, z1, y, c) => k.add(key, new T.PlaneGeometry(x1 - x0, z1 - z0), c, { r: [-Math.PI / 2, 0, 0], p: [(x0 + x1) / 2, y, (z0 + z1) / 2] });
  const asphalt = new T.MeshStandardMaterial({ map: tex('asphalt_02', 'Diffuse'), normalMap: tex('asphalt_02', 'nor_gl'), roughnessMap: tex('asphalt_02', 'arm'), roughness: 1, color: 0xb9bcc2 });
  { const g = new T.PlaneGeometry(2 * END + 30, 2 * ROAD); g.rotateX(-Math.PI / 2); boxUV(g, 0.3); const m = new T.Mesh(g, asphalt); m.receiveShadow = true; scene.add(m); const e = g.clone(); for (const s of [-1, 1]) { const q = new T.Mesh(new T.PlaneGeometry(12, 70).rotateX(-Math.PI / 2), asphalt); boxUV(q.geometry, 0.3); q.position.set(s * (END + 1), -0.005, 0); q.receiveShadow = true; scene.add(q); } }
  k.at(0, 0, 0);
  for (const s of [-1, 1]) {
    const Z = (a, b) => [Math.min(s * a, s * b), Math.max(s * a, s * b)], X = 3.3;
    for (const q of [[-END + 5, -X], [X, END - 5]]) { flat('paver', q[0], q[1], ...Z(ROAD + 0.18, 5.35), KERB, 0xd8a58c); flat('pave', q[0], q[1], ...Z(5.35, FRONT + 0.1), KERB, 0xe9e2d6); k.box('concrete', 0xd9d6cf, (q[0] + q[1]) / 2, KERB / 2, s * (ROAD + 0.09), q[1] - q[0], KERB + 0.004, 0.18); }
    flat('pave', -X, X, ...Z(5.35, FRONT + 0.1), KERB, 0xe9e2d6);
    const g = new T.PlaneGeometry(2 * X, 5.35 - ROAD, 44, 12); g.rotateX(-Math.PI / 2); g.translate(0, 0, s * (ROAD + 5.35) / 2); const p = g.attributes.position; for (let i = 0; i < p.count; i++) p.setY(i, groundY(p.getX(i), p.getZ(i) * 1.0001)); g.computeVertexNormals(); k.add('paver', g, 0xd8a58c);
    k.box('concrete', 0xd9d6cf, s * 0, KERB / 2, s * 60, 0.01, 0.01, 0.01);
    for (let x = -60; x <= 60; x += 10) if (Math.abs(x) > 6) k.box('metal', 0x4a4d50, x, 0.004, s * (ROAD - 0.2), 0.7, 0.012, 0.3);
  }
  /* tactile paving */
  const tac = canvas(256, 256, (g) => { g.fillStyle = '#e9b52c'; g.fillRect(0, 0, 256, 256); for (let y = 0; y < 5; y++) for (let x = 0; x < 5; x++) { const cx = 25 + x * 51, cy = 25 + y * 51, q = g.createRadialGradient(cx - 5, cy - 5, 2, cx, cy, 17); q.addColorStop(0, '#ffdf78'); q.addColorStop(0.75, '#e4ab20'); q.addColorStop(1, '#a87a10'); g.fillStyle = q; g.beginPath(); g.arc(cx, cy, 17, 0, 7); g.fill(); } g.strokeStyle = 'rgba(80,55,0,.5)'; g.lineWidth = 3; g.strokeRect(0, 0, 256, 256); });
  const tacL = canvas(256, 256, (g) => { g.fillStyle = '#e9b52c'; g.fillRect(0, 0, 256, 256); for (let y = 0; y < 4; y++) { const Y = 32 + y * 64, q = g.createLinearGradient(0, Y - 13, 0, Y + 13); q.addColorStop(0, '#ffdf78'); q.addColorStop(0.7, '#e4ab20'); q.addColorStop(1, '#a87a10'); g.fillStyle = q; g.beginPath(); g.roundRect(14, Y - 13, 228, 26, 13); g.fill(); } g.strokeStyle = 'rgba(80,55,0,.5)'; g.lineWidth = 3; g.strokeRect(0, 0, 256, 256); });
  mats.tac = new T.MeshStandardMaterial({ map: tac, bumpMap: tac, bumpScale: 1.2, roughness: 0.75 }); mats.tacL = new T.MeshStandardMaterial({ map: tacL, bumpMap: tacL, bumpScale: 1.2, roughness: 0.75 }); k.scale.tac = k.scale.tacL = 1 / 0.3;
  for (const s of [-1, 1]) { const g = new T.PlaneGeometry(4.2, 0.6, 1, 4); g.rotateX(-Math.PI / 2); g.translate(0, 0, s * 4.35); const p = g.attributes.position; for (let i = 0; i < p.count; i++) p.setY(i, groundY(0, p.getZ(i)) + 0.008); g.computeVertexNormals(); k.add('tac', g); flat('tacL', -END + 6, -0.3, s * 6.6 - 0.15, s * 6.6 + 0.15, KERB + 0.006); flat('tacL', 0.3, END - 6, s * 6.6 - 0.15, s * 6.6 + 0.15, KERB + 0.006); flat('tac', -0.3, 0.3, s * 6.6 - 0.3, s * 6.6 + 0.3, KERB + 0.006); }
  /* paint on the road */
  const plaza = new T.Mesh(new T.PlaneGeometry(14, 7).rotateX(-Math.PI / 2), new T.MeshStandardMaterial({ map: plazaTexture(), normalMap: tex('asphalt_02', 'nor_gl', 4), normalScale: new T.Vector2(0.6, 0.6), roughness: 0.82, transparent: true, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 })); plaza.position.y = 0.004; plaza.receiveShadow = true; scene.add(plaza);
  const worn = canvas(512, 512, (g) => { const r = rng(3); g.fillStyle = '#f7f6f1'; g.fillRect(0, 0, 512, 512); wear(g, 512, 512, r, 1500, 0.55); });
  mats.mark = new T.MeshStandardMaterial({ map: worn, roughness: 0.6, transparent: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }); k.scale.mark = 0.5;
  for (let z = -3.15; z <= 3.2; z += 0.9) flat('mark', -2, 2, z - 0.225, z + 0.225, 0.009);
  for (let x = 9; x < END - 4; x += 5) { flat('mark', x, x + 3, -0.07, 0.07, 0.008); flat('mark', -x - 3, -x, -0.07, 0.07, 0.008); }
  flat('mark', 7.4, 7.85, 0.15, ROAD - 0.25, 0.009); flat('mark', -7.85, -7.4, -ROAD + 0.25, -0.15, 0.009);           // stop lines: traffic keeps left, as in Japan
  for (const s of [-1, 1]) { flat('mark', 8.5, END - 4, s * 3.12 - 0.06, s * 3.12 + 0.06, 0.008); flat('mark', -END + 4, -8.5, s * 3.12 - 0.06, s * 3.12 + 0.06, 0.008); }
  { const uv = S.draw(256, 512, (g, w, h) => { g.clearRect(0, 0, w, h); g.strokeStyle = '#f5f4ee'; g.lineWidth = 26; g.beginPath(); g.moveTo(w / 2, 24); g.lineTo(w - 24, h / 2); g.lineTo(w / 2, h - 24); g.lineTo(24, h / 2); g.closePath(); g.stroke(); wear(g, w, h, rng(5), 500, 0.5); }); mats.text = new T.MeshStandardMaterial({ transparent: true, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const put = (x, z, a) => { const g = new T.PlaneGeometry(1.7, 4.4), q = g.attributes.uv; for (let i = 0; i < 4; i++) q.setXY(i, q.getX(i) ? uv[2] : uv[0], q.getY(i) ? uv[3] : uv[1]); g.rotateX(-Math.PI / 2); g.rotateY(a); k.add('text', g, 0xffffff, { p: [x, 0.01, z], keepUV: true }); }; for (const x of [19, 31]) { put(x, 1.75, Math.PI / 2); put(-x, -1.75, Math.PI / 2); } }
  mats.lid = new T.MeshStandardMaterial({ map: canvas(256, 256, (g) => { g.fillStyle = '#6a6c6e'; g.fillRect(0, 0, 256, 256); g.strokeStyle = '#3f4143'; g.lineWidth = 7; for (let i = 1; i < 6; i++) { g.beginPath(); g.arc(128, 128, i * 22, 0, 7); g.stroke(); } for (let a = 0; a < 16; a++) { g.beginPath(); g.moveTo(128, 128); g.lineTo(128 + 122 * Math.cos(a * 0.3927), 128 + 122 * Math.sin(a * 0.3927)); g.stroke(); } }), roughness: 0.55, metalness: 0.5 });
  for (const [x, z] of [[-15, 1.6], [19, -1.7], [38, 1.5]]) k.add('lid', new T.CircleGeometry(0.33, 28), 0xffffff, { r: [-Math.PI / 2, 0, 0], p: [x, 0.008, z], keepUV: true });
  const ground = k.build(mats, { mark: 1, text: 1, tac: 1, tacL: 1, pave: 1, paver: 1, lid: 1 }); scene.add(ground);

  /* street furniture */
  const lamps = [];
  const F = (side) => { const grp = side < 0 ? north : south; return grp; };
  for (const s of [-1, 1]) {
    for (const x of [-42, -27, -9.2, 9.2, 27, 42]) { const X = x + (s > 0 ? 3 * Math.sign(x) : 0); k.at(X, KERB, s * 3.95, s < 0 ? 0 : Math.PI); k.cyl('metal', 0x2f3438, 0, 2.7, 0, 0.055, 0.085, 5.4, 14).cyl('metal', 0x2f3438, 0, 0.14, 0, 0.13, 0.15, 0.28, 16).box('metal', 0x2f3438, 0, 5.38, 0.62, 0.09, 0.07, 1.35).box('metal', 0x2f3438, 0, 5.36, 1.2, 0.24, 0.06, 0.75).box('glow', 0xfff0d6, 0, 5.325, 1.2, 0.19, 0.012, 0.66); lamps.push(new T.Vector3(X, KERB + 5.2, s * 3.95 - s * 1.2)); }
    k.at(0, KERB, 0); for (const x of [-3.7, -4.9, 3.7, 4.9]) { k.cyl('metal', 0x43484c, x, 0.4, s * 3.92, 0.055, 0.055, 0.85, 14).add('metal', new T.SphereGeometry(0.056, 14, 8), 0x43484c, { p: [x, 0.825, s * 3.92] }).cyl('glow', 0xffc46b, x, 0.7, s * 3.92, 0.057, 0.057, 0.05, 14); }
    for (const x of [-50, -18.4, 16.6, 50]) {                                                  // utility poles and cables, very Tokyo
      if (s > 0) continue; k.at(x, KERB, s * 8.05); k.cyl('concrete', 0xc6c1b8, 0, 5, 0, 0.12, 0.19, 10, 14); for (const y of [8.7, 9.4]) k.box('metal', 0x8f9599, 0, y, 0, 0.09, 0.09, 1.9); k.cyl('paint', 0xb9bdbd, 0.42, 7.7, 0, 0.28, 0.28, 0.85, 18).box('metal', 0x8f9599, 0.2, 7.7, 0, 0.4, 0.08, 0.1);
      for (const [y, z] of [[8.78, -0.8], [8.78, 0.8], [9.48, -0.8], [9.48, 0.8]]) k.cyl('gloss', 0xf4f2ea, 0, y + 0.07, z, 0.04, 0.05, 0.14, 8);
    }
  }
  k.at(0, KERB, -8.05); { const P = [-72, -50, -18.4, 16.6, 50, 72]; for (let i = 0; i < 5; i++) for (const [y, z, q] of [[8.9, -0.8, 0.5], [8.9, 0.8, 0.6], [9.6, -0.8, 0.45], [9.6, 0.8, 0.5], [7.4, 0.1, 0.8]]) { const a = [], n = 14; for (let j = 0; j <= n; j++) { const u = j / n; a.push(new T.Vector3(P[i] + (P[i + 1] - P[i]) * u, y - 4 * q * u * (1 - u), z)); } k.add('paint', new T.TubeGeometry(new T.CatmullRomCurve3(a), n * 2, y < 8 ? 0.03 : 0.014, 5), 0x1b1c1e, { keepUV: true }); } }
  /* drinks machines and their bottle bins (built in shops.js) */
  const machines = [[6.7, -1, 208], [7.75, -1, 356], [-29, 1, 150], [-30.05, 1, 32]], bins = [[5.72, -1, 0x2f6fb0], [-31.05, 1, 0x3f8a5a]];
  /* parasols at the cafe */
  const cafeX = tops[3][0], sets = [[cafeX - 3.3, -5.25], [cafeX + 0.1, -5.2], [cafeX + 3.4, -5.25]];
  sets.forEach(([x, z], i) => { k.at(x, KERB, z); k.cyl('wood', 0xc79a66, 0, 1.25, 0, 0.022, 0.026, 2.5, 10).cyl('concrete', 0x77746e, 0, 0.04, 0, 0.26, 0.3, 0.08, 20); const n = 8, R = 1.35; for (let a = 0; a < n; a++) { const t0 = a * 2 * Math.PI / n, t1 = t0 + 2 * Math.PI / n, g = new T.BufferGeometry(), c = [0, 2.56, 0], p = [R * Math.cos(t0), 2.12, R * Math.sin(t0)], q = [R * Math.cos(t1), 2.12, R * Math.sin(t1)], f = p.map((v, j) => j === 1 ? 1.96 : v), e = q.map((v, j) => j === 1 ? 1.96 : v); g.setAttribute('position', new T.Float32BufferAttribute([...c, ...q, ...p, ...p, ...q, ...e, ...p, ...e, ...f], 3)); g.computeVertexNormals(); k.add('cloth', g, a % 2 ? 0xfff6ea : [0xe2574a, 0xf0a63c, 0x3f8f88][i]); } });
  /* planters with flowers; menu board */
  k.at(cafeX - 5.2, KERB, -7.3, 0.3); k.box('wood', 0x8a5b37, 0, 0.5, 0, 0.62, 1, 0.05, [-0.18, 0, 0]); S.panel(k, S.draw(220, 330, (g, w, h) => { g.fillStyle = '#22302b'; g.fillRect(0, 0, w, h); g.fillStyle = '#f7f1e0'; g.font = '600 40px "Caveat",cursive'; g.textAlign = 'center'; ['today', 'coffee  450', 'matcha  520', 'cake  480', 'you walk,', 'they wait'].forEach((s, i) => g.fillText(s, w / 2, 52 + i * 50)); }), 0, 0.51, 0.032, 0.54, 0.86, [-0.18, 0, 0]);
  /* a ramen stall with a red lantern and a split curtain */
  const ramen = [10.2, 8.22];
  { k.at(ramen[0], KERB, 7.7, Math.PI); const D = 0x6b4128, L = 0x9a6238; k.box('wood', L, 0, 0.98, 0.1, 2.5, 0.06, 0.55).box('wood', D, 0, 0.5, 0.1, 2.3, 0.92, 0.06).box('wood', D, -1.12, 0.5, -0.12, 0.06, 0.92, 0.5).box('wood', D, 1.12, 0.5, -0.12, 0.06, 0.92, 0.5); for (const a of [-1.18, 1.18]) for (const b of [0.3, -0.74]) k.box('wood', D, a, 1.2, b, 0.075, 2.4, 0.075); for (const e of [-1, 1]) for (let i = 0; i < 9; i++) k.box('wood', i % 2 ? 0x7c2f22 : 0x8f3a2a, -1.32 + i * 0.33, 2.6, -0.2 + e * 0.42, 0.325, 0.045, 0.92, [e * 0.34, 0, 0]); k.box('wood', D, 0, 2.76, -0.2, 2.98, 0.08, 0.12);
    'らーめん'.split('').forEach((t, i) => S.panel(k, S.draw(120, 130, (g, w, h) => { g.fillStyle = '#b5281f'; g.fillRect(0, 0, w, h); g.fillStyle = '#fff6e4'; g.font = '700 86px "Hiragino Mincho ProN","Yu Mincho",serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(t, w / 2, h / 2 + 4); }), -0.87 + i * 0.58, 2.06, 0.37, 0.555, 0.5, [0.05, 0, 0])); k.cyl('wood', D, 0, 2.32, 0.36, 0.018, 0.018, 2.5, 8, [0, 0, Math.PI / 2]);
    for (const [x, c] of [[-0.75, 0xf3efe4], [-0.2, 0xc9d9e4]]) { k.cyl('gloss', c, x, 1.06, 0.14, 0.11, 0.055, 0.09, 24).cyl('gloss', 0xc98b43, x, 1.1, 0.14, 0.1, 0.1, 0.012, 24).box('cloth', 0x2f5c33, x + 0.03, 1.12, 0.12, 0.05, 0.02, 0.03).box('wood', 0xd9b27c, x, 1.12, 0.16, 0.25, 0.008, 0.008, [0, 0.4, 0]); } k.cyl('metal', 0xc9ced2, 0.68, 1.17, 0, 0.2, 0.2, 0.33, 28).cyl('metal', 0x8b9195, 0.68, 1.34, 0, 0.21, 0.21, 0.02, 28); for (const x of [-0.8, 0, 0.8]) k.cyl('wood', L, x, 0.55, 0.68, 0.16, 0.16, 0.045, 20).cyl('metal', 0x3a3d40, x, 0.27, 0.68, 0.025, 0.12, 0.54, 10); lantern(k, 1.36, 1.86, 0.42, 1.25, 0xd8301f); k.box('metal', 0x2f3438, 1.36, 2.32, 0.2, 0.02, 0.02, 0.5); lantern(k, -1.36, 1.86, 0.42, 1.25, 0xd8301f); k.box('metal', 0x2f3438, -1.36, 2.32, 0.2, 0.02, 0.02, 0.5); }
  /* lantern strings over the street, and a vermilion gate at the west end */
  k.at(0, KERB, 0); for (const x of [-16.2, 25.4]) { const a = []; for (let i = 0; i <= 24; i++) { const u = i / 12 - 1; a.push(new T.Vector3(x, 5.5 + 0.9 * u * u, u * 8.5)); } k.add('paint', new T.TubeGeometry(new T.CatmullRomCurve3(a), 40, 0.012, 5), 0x1b1c1e, { keepUV: true }); for (let i = 1; i < 24; i += 2) lantern(k, x, a[i].y - 0.32, a[i].z, 1, i % 4 === 1 ? 0xd8301f : 0xf3e6cf); }
  { const R0 = 0xd9391e, K0 = 0x1d1c1c, X = -64; for (const s of [-1, 1]) k.cyl('paint', R0, X, 3.9, s * 4.55, 0.3, 0.36, 7.8, 28).cyl('paint', K0, X, 0.3, s * 4.55, 0.42, 0.44, 0.6, 28); k.box('paint', R0, X, 6.35, 0, 0.34, 0.5, 11.2).box('paint', R0, X, 7.05, 0, 0.3, 0.95, 0.7); const c = []; for (let i = 0; i <= 20; i++) { const u = i / 10 - 1, y = 8.05 + 0.42 * Math.pow(Math.abs(u), 2.6); if (i < 20) { const u1 = (i + 1) / 10 - 1, y1 = 8.05 + 0.42 * Math.pow(Math.abs(u1), 2.6), a = Math.atan2(y1 - y, 0.62); k.box('paint', R0, X, (y + y1) / 2 - 0.2, (u + u1) / 2 * 6.2, 0.5, 0.42, 0.64, [-a, 0, 0]).box('paint', K0, X, (y + y1) / 2 + 0.1, (u + u1) / 2 * 6.35, 0.72, 0.2, 0.66, [-a, 0, 0]); } } }
  mats.lantern = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }); mats.lantern.onBeforeCompile = (h) => { h.uniforms.uN = shared.night; h.fragmentShader = h.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uN;').replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += vColor.rgb * vec3(1., .66, .42) * (.12 + 1.25 * uN);'); };
  north.add(k.build(mats, { glow: 1 })); const towerNight = tokyoTower(scene);

  signs.tex = new T.CanvasTexture(signs.c); signs.tex.colorSpace = T.SRGBColorSpace; signs.tex.anisotropy = 8;
  mats.sign.map = signs.tex; mats.sign.emissiveMap = signs.tex; mats.sign.emissive = new T.Color(0xffffff); mats.sign.emissiveIntensity = 0.12; mats.text.map = signs.tex; mats.letters.map = mats.letters.emissiveMap = signs.tex; mats.letters.emissive = new T.Color(0xffffff);

  /* models: trees, seats, tables, plants */
  const treePos = [[-35, -1, 'a', 6.4], [-22.6, -1, 'c', 6.6], [-12.6, -1, 'b', 5], [12.8, -1, 'a', 6.2], [22.4, -1, 'b', 5.2], [34.6, -1, 'c', 6.4], [46, -1, 'a', 6], [-47, -1, 'b', 5.4], [-40, 1, 'a', 6], [-21, 1, 'c', 6.6], [-15, 1, 'b', 4.8], [16.5, 1, 'a', 6.3], [36, 1, 'c', 6.2], [48, 1, 'b', 5.4], [-52, 1, 'c', 6]];
  const wind = (m) => { m.onBeforeCompile = (s) => { s.uniforms.uTime = shared.time; s.vertexShader = 'uniform float uTime;\n' + s.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      vec3 wp = (modelMatrix * instanceMatrix * vec4(position, 1.)).xyz; float wv = sin(uTime * 1.3 + wp.x * .7 + wp.z * .5) + .5 * sin(uTime * 2.7 + wp.y * 1.9 + wp.x); transformed += vec3(wv, .3 * wv, .6 * wv) * .035 / length(instanceMatrix[0].xyz);`); }; };
  /* street trees are pruned: low branches go, and with them every twig and leaf that hung on them */
  const prune = (root, y0, s) => {
    const C = 0.16, par = new Map(), key = (v) => `${Math.floor(v.x * s / C)},${Math.floor((v.y - y0) * s / C)},${Math.floor(v.z * s / C)}`, find = (a) => { while (par.get(a) !== a) { par.set(a, par.get(par.get(a))); a = par.get(a); } return a; }, join = (a, b) => { a = find(a); b = find(b); if (a !== b) par.set(a, b); }, M = [], near = (k, f) => { const [a, b, c] = k.split(',').map(Number); for (let x = -1; x < 2; x++) for (let y = -1; y < 2; y++) for (let z = -1; z < 2; z++) if (f(`${a + x},${b + y},${c + z}`)) return true; return false; };
    root.traverse((o) => { if (!o.isMesh) return; const P = o.geometry.attributes.position, K = [], Y = [], R = []; for (let i = 0; i < P.count; i++) { V.fromBufferAttribute(P, i).applyMatrix4(o.matrixWorld); K.push(key(V)); Y.push((V.y - y0) * s); R.push(Math.hypot(V.x, V.z) * s); } M.push({ o, K, Y, R, leaf: /leaf/.test(o.material.name), t: [] }); });
    let base = null, low = 9; for (const m of M) { const I = m.o.geometry.index; for (let i = 0; i < I.count; i += 3) { const t = [I.getX(i), I.getX(i + 1), I.getX(i + 2)], y = Math.min(...t.map((q) => m.Y[q])), r = Math.max(...t.map((q) => m.R[q])); if (m.leaf ? y < 2.5 : y < 2.4 && r > 0.36) continue; m.t.push(t); if (m.leaf) continue; for (const q of t) { const k = m.K[q]; if (!par.has(k)) par.set(k, k); if (m.Y[q] < low) { low = m.Y[q]; base = k; } } join(m.K[t[0]], m.K[t[1]]); join(m.K[t[0]], m.K[t[2]]); } }
    for (const k of [...par.keys()]) near(k, (n) => { if (par.has(n)) join(k, n); return false; }); const B = find(base), alive = (k) => par.has(k) && find(k) === B, memo = new Map(), held = (k) => { if (!memo.has(k)) memo.set(k, near(k, alive)); return memo.get(k); }, out = new Map();
    for (const m of M) { const g = m.o.geometry.clone(); g.setIndex(m.t.filter((t) => m.leaf ? t.some((q) => held(m.K[q])) : alive(m.K[t[0]])).flat()); out.set(m.o, g); } return out;
  };
  const instances = (gltf, list, fix, tree) => { gltf.scene.updateMatrixWorld(true); const box = new T.Box3().setFromObject(gltf.scene), H = box.max.y - box.min.y, out = [], cut = tree && prune(gltf.scene, box.min.y, Math.min(...list.map((q) => q.h / H))); gltf.scene.traverse((o) => { if (!o.isMesh) return; const im = new T.InstancedMesh(o.geometry, o.material, list.length); list.forEach((q, i) => { const s = q.s || q.h / H; im.setMatrixAt(i, new T.Matrix4().compose(new T.Vector3(q.x, q.y - box.min.y * s, q.z), new T.Quaternion().setFromEuler(new T.Euler(0, q.a || 0, 0)), new T.Vector3(s, s, s)).multiply(o.matrixWorld)); }); if (cut) im.geometry = cut.get(o); im.castShadow = im.receiveShadow = true; im.frustumCulled = false; if (fix) fix(im, o); out.push(im); }); return out; };
  const [ta, tb, tc] = await Promise.all(['tree_a', 'tree_b', 'tree_c'].map(load)), small = [];
  for (const [n, g] of [['a', ta], ['b', tb], ['c', tc]]) for (const s of [-1, 1]) { const list = treePos.filter((t) => t[2] === n && t[1] === s).map((t, i) => ({ x: t[0], y: KERB, z: s * 4.55, h: t[3], a: i * 2.1 + t[0] })); if (list.length) instances(g, list, (im, o) => { if (/leaf/.test(o.material.name)) { const m = im.material = o.material.clone(); m.alphaTest = 0.45; m.alphaToCoverage = true; m.transparent = false; m.side = T.DoubleSide; m.color.set(0xffffff); if (n === 'a') m.color.setRGB(0.95, 1.25, 0.6); else if (n === 'b') m.color.setRGB(2.1, 1.2, 0.36); else m.color.setRGB(1.15, 1.3, 0.55); const gg = im.geometry, P = gg.attributes.position, NN = new Float32Array(P.count * 3); gg.computeBoundingBox(); const ct = gg.boundingBox.getCenter(new T.Vector3()); ct.y -= (gg.boundingBox.max.y - gg.boundingBox.min.y) * 0.25; for (let i = 0; i < P.count; i++) { V.fromBufferAttribute(P, i).sub(ct).normalize(); NN.set([V.x, V.y, V.z], i * 3); } gg.setAttribute('normal', new T.BufferAttribute(NN, 3)); m.roughness = 0.75; wind(m); } }, true).forEach((m) => F(s).add(m)); }
  const pits = new Kit(); pits.scale = k.scale; treePos.forEach(([x, s]) => { pits.at(x, KERB, s * 4.55); pits.box('concrete', 0xbab4a8, 0, 0.012, -0.6, 1.3, 0.05, 0.1).box('concrete', 0xbab4a8, 0, 0.012, 0.6, 1.3, 0.05, 0.1).box('concrete', 0xbab4a8, -0.6, 0.012, 0, 0.1, 0.05, 1.3).box('concrete', 0xbab4a8, 0.6, 0.012, 0, 0.1, 0.05, 1.3).box('paver', 0x5a4030, 0, 0.006, 0, 1.14, 0.02, 1.14); }); scene.add(pits.build(mats));
  const obstacles = treePos.map(([x, s]) => [x, s * 4.55, 0.42]);
  if (!lite) {
    const pl = []; g1.forEach(([x, y, z, w, m]) => { for (let i = 0; i < 2; i++) { const v = new T.Vector3(x - w / 4 + i * w / 2, y, z).applyMatrix4(m); pl.push({ x: v.x, y: v.y, z: v.z, h: 0.42, a: i * 2 + x }); } });
    small.push(['periwinkle_plant', (g) => instances(g, pl).forEach((m) => { m.castShadow = false; north.add(m); })]);
  }
  small.push(['outdoor_table_chair_set_01', (g) => instances(g, sets.map(([x, z]) => ({ x, y: KERB, z, s: 1, a: 0 }))).forEach((m) => north.add(m))]); sets.forEach(([x, z]) => obstacles.push([x, z, 1.05])); for (const x of [-0.9, 0, 0.9]) obstacles.push([ramen[0] + x, 7.55, 0.68]); obstacles.push([-64, 4.55, 0.4], [-64, -4.55, 0.4], [tops[5][0] + 3.6, -7.35, 0.3]);
  const pots = [[cafeX + 5.3, -7.7], [16.4, -7.7], [-26.6, -7.7], [6.4, 7.7], [-13.4, 7.7]].map(([x, z], i) => ({ x, y: KERB, z, h: 0.95, a: i })); small.push(['potted_plant_02', (g) => instances(g, lite ? pots.slice(0, 2) : pots).forEach((m) => scene.add(m))]); pots.forEach((p) => obstacles.push([p.x, p.z, 0.4]));
  [[6.7, -8.1, 0.65], [7.75, -8.1, 0.65], [-18.4, -8.05, 0.3], [16.6, -8.05, 0.3], [-29, 8.1, 0.65], [-30, 8.1, 0.65], [5.72, -8.2, 0.32], [-31.05, 8.2, 0.32]].forEach((o) => obstacles.push(o));
  for (const s of [-1, 1]) for (const x of [-9.2, 9.2, 27, -27, 42, -42]) obstacles.push([x + (s > 0 ? 3 * Math.sign(x) : 0), s * 3.95, 0.25]);

  /* lamp light for the evening */
  const lights = []; const L = lite ? [2, 9] : [2, 3, 8, 9]; L.forEach((i) => { const l = new T.PointLight(0xffd2a0, 0, 17, 1.7); l.position.copy(lamps[i]); scene.add(l); lights.push(l); });
  const poolT = canvas(256, 256, (g) => { const q = g.createRadialGradient(128, 128, 0, 128, 128, 128); q.addColorStop(0, 'rgba(255,205,150,.85)'); q.addColorStop(0.35, 'rgba(255,190,125,.38)'); q.addColorStop(1, 'rgba(255,180,110,0)'); g.fillStyle = q; g.fillRect(0, 0, 256, 256); });
  const poolM = new T.MeshBasicMaterial({ map: poolT, transparent: true, blending: T.AdditiveBlending, depthWrite: false, opacity: 0, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }), pools = new T.Group(); for (const p of lamps) { const g = new T.PlaneGeometry(9, 9, 12, 60).rotateX(-Math.PI / 2), a = g.attributes.position; for (let i = 0; i < a.count; i++) a.setXYZ(i, a.getX(i) + p.x, groundY(a.getX(i) + p.x, a.getZ(i) + p.z) + 0.012, a.getZ(i) + p.z); const m = new T.Mesh(g, poolM); m.frustumCulled = false; pools.add(m); }      // the light lies on the ground, down the curb and across the road
  scene.add(pools);

  return {
    north, south, mats, obstacles, shops: [...SHOPS], machines, bins,
    paneOff() { for (const g of [north, south]) g.traverse((o) => { if (o.name === 'front') o.visible = false; }); },
    cafe: sets, asphalt, ramen, parcel: [tops[5][0] + 3.6, -7.35],
    /* everything that must be there before the drawing turns real */
    finish: () => Promise.all([...later.map((f) => f()), ...small.map(([n, put]) => load(n).then(put).catch((e) => console.warn(e)))]),
    setNight(n) { shared.night.value = n; towerNight(n); mats.tower.emissiveIntensity = n * 0.75; mats.sign.emissiveIntensity = 0.1 + n * 0.62; mats.letters.emissiveIntensity = 0.06 + n * 1.5; mats.glow.color.setScalar(0.85 + n * 5); lights.forEach((l) => { l.intensity = n * 42; l.visible = n > 0.01; }); poolM.opacity = n * 0.42; pools.visible = n > 0.01; asphalt.roughness = 1 - n * 0.42; asphalt.color.set(n > 0.5 ? 0x9a9ca3 : 0xb9bcc2); },
  };
}
export { TEX, Kit };
