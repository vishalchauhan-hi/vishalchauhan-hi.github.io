// look.js: everything between the 3D scene and the pixels.
// Sky light, sun, moon, shadows, contact shading, glow, wet road, the pencil view and the machine view.
import * as T from './three.bundle.js';
import { TEX, shared } from './world.js';

const QUAD = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }';
const pass = (uniforms, fragmentShader, defines = {}) => new T.ShaderMaterial({ uniforms, vertexShader: QUAD, fragmentShader, defines, depthTest: false, depthWrite: false });
const U = (value) => ({ value });

const AO = `
  varying vec2 vUv; uniform sampler2D tDepth; uniform mat4 uInv, uProj; uniform vec2 uPx; uniform float uFar;
  vec3 vp(vec2 u) { vec4 p = uInv * vec4(u * 2. - 1., texture2D(tDepth, u).r * 2. - 1., 1.); return p.xyz / p.w; }
  void main() {
    float d = texture2D(tDepth, vUv).r; if (d >= .99999) { gl_FragColor = vec4(1.); return; }
    vec3 p = vp(vUv), a = vp(vUv + vec2(uPx.x, 0.)) - p, b = p - vp(vUv - vec2(uPx.x, 0.)), c = vp(vUv + vec2(0., uPx.y)) - p, e = p - vp(vUv - vec2(0., uPx.y));
    vec3 n = normalize(cross(abs(a.z) < abs(b.z) ? a : b, abs(c.z) < abs(e.z) ? c : e));
    float ig = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))), occ = 0.;
    float R = mix(.55, 1.6, smoothstep(6., 40., -p.z)), rp = R * uProj[1][1] * .5 / -p.z; rp = min(rp, .16);
    for (int i = 0; i < N; i++) {
      float f = (float(i) + ig) / float(N), an = (float(i) * 2.39996) + ig * 6.2831; vec2 o = vec2(cos(an), sin(an)) * sqrt(f) * rp; o.x *= uProj[0][0] / uProj[1][1];
      vec2 q = vUv + o; if (q.x < 0. || q.y < 0. || q.x > 1. || q.y > 1.) continue; vec3 v = vp(q) - p; float l = length(v); occ += max(0., dot(v, n) / (l + 1e-4) - .08) * smoothstep(R * 1.25, R * .3, l);
    }
    gl_FragColor = vec4(clamp(1. - 1.75 * occ / float(N) * smoothstep(1., 3., -p.z), 0., 1.), 0., 0., 1.);
  }`;

const BRIGHT = 'varying vec2 vUv; uniform sampler2D t; uniform float uT; uniform vec2 uPx; void main() { vec3 c = vec3(0.); for (int i = 0; i < 4; i++) { vec3 s = min(texture2D(t, vUv + uPx * (vec2(i % 2, i / 2) * 2. - 1.)).rgb, vec3(14.)); float l = max(s.r, max(s.g, s.b)); c += s * smoothstep(uT, uT * 1.8, l); } gl_FragColor = vec4(c * .25, 1.); }';
const BLUR = 'varying vec2 vUv; uniform sampler2D t; uniform vec2 uD; void main() { vec3 c = texture2D(t, vUv).rgb * .1964; c += (texture2D(t, vUv + uD * 1.4117).rgb + texture2D(t, vUv - uD * 1.4117).rgb) * .2969; c += (texture2D(t, vUv + uD * 3.2941).rgb + texture2D(t, vUv - uD * 3.2941).rgb) * .0945; c += (texture2D(t, vUv + uD * 5.17).rgb + texture2D(t, vUv - uD * 5.17).rgb) * .0104; gl_FragColor = vec4(c, 1.); }';

const FINAL = `
  varying vec2 vUv; uniform sampler2D tC, tDepth, tAO, tB0, tB1, tB2; uniform mat4 uInv, uCam; uniform vec2 uPx, uAoPx;
  uniform float uExp, uBloom, uAO, uReal, uLidar, uTime, uNight; uniform vec3 uSensor, uEye;
  float h1(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
  float ns(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(h1(i), h1(i + vec2(1., 0.)), f.x), mix(h1(i + vec2(0., 1.)), h1(i + 1.), f.x), f.y); }
  float dz(vec2 u) { return 1. - texture2D(tDepth, u).r; }
  vec3 wp(vec2 u) { vec4 p = uInv * vec4(u * 2. - 1., texture2D(tDepth, u).r * 2. - 1., 1.); return (uCam * vec4(p.xyz / p.w, 1.)).xyz; }
  vec3 tone(vec3 c) {                                              // Khronos PBR neutral: keeps the paint colours honest
    float x = min(c.r, min(c.g, c.b)), o = x < .08 ? x - 6.25 * x * x : .04; c -= o; float p = max(c.r, max(c.g, c.b)); const float s = .76;
    if (p < s) return c; float d = 1. - s, q = 1. - d * d / (p + d - s); c *= q / p; return mix(vec3(q), c, 1. / (.15 * (p - q) + 1.)); }
  vec3 srgb(vec3 c) { return mix(c * 12.92, 1.055 * pow(max(c, 0.), vec3(1. / 2.4)) - .055, step(.0031308, c)); }
  vec3 shade(vec2 u) {
    vec3 c = texture2D(tC, u).rgb;
    #ifdef USE_AO
    float a = 0., w = 0., d0 = dz(u); for (int i = 0; i < 9; i++) { vec2 q = u + (vec2(i % 3, i / 3) - 1.) * uAoPx * 1.15; float k = 1. / (.02 + abs(dz(q) - d0) / (d0 + 1e-6)); a += texture2D(tAO, q).r * k; w += k; } a /= w;
    c *= mix(vec3(1.), mix(vec3(a), vec3(1.), c * .35), uAO);
    #endif
    c += (texture2D(tB0, u).rgb * .5 + texture2D(tB1, u).rgb * .32 + texture2D(tB2, u).rgb * .28) * uBloom;
    return srgb(tone(c * uExp));
  }
  float lum(vec3 c) { return dot(c, vec3(.299, .587, .114)); }
  vec3 pencil(vec2 u, vec3 real, vec3 w) {
    vec2 g = gl_FragCoord.xy / 1.0; vec2 q = u + (vec2(ns(g * .021), ns(g * .021 + 40.)) - .5) * uPx * 5.; float c = dz(q), e = 0., f = 0.;
    for (int i = 0; i < 2; i++) { vec2 o = uPx * (i == 0 ? vec2(1.3, 0.) : vec2(0., 1.3)); e += abs(dz(q + o) + dz(q - o) - 2. * c); f += abs(lum(shade(q + o)) - lum(shade(q - o))); }
    float far = c < 1e-5 ? 1. : 0.; e = e / (c + 1e-6); float ink = max(smoothstep(.012, .06, e), smoothstep(.1, .42, f) * .85) * (.72 + .28 * ns(g * .35));
    float L = lum(real); float s1 = sin((g.x + g.y) * .62 + ns(g * .03) * 5.), s2 = sin((g.x - g.y) * .7 + ns(g * .04) * 5.);
    float hatch = smoothstep(.35, .95, s1) * smoothstep(.46, .22, L) * .5 + smoothstep(.4, .95, s2) * smoothstep(.24, .08, L) * .5; hatch *= 1. - far;
    vec3 paper = vec3(.984, .972, .945) - .025 * ns(g * .5) - .015 * ns(g * .06); vec3 wash = mix(paper, paper * mix(vec3(1.), real / max(L, .25), .55), .55 * (1. - far) * smoothstep(.2, .7, ns(w.xz * .8 + w.y) + .25));
    return mix(wash, vec3(.17, .17, .2), clamp(max(ink, hatch * .8), 0., .93)); }
  vec3 turbo(float t) { t = clamp(t, 0., 1.); return clamp(vec3(.13572 + t * (4.6153 - t * (42.6603 - t * (132.1311 - t * (152.9424 - t * 59.2866)))), .0914 + t * (2.1942 + t * (4.8430 - t * (14.1850 - t * (4.2773 + t * 2.8296)))), .1067 + t * (12.6419 - t * (60.5820 - t * (110.3628 - t * (89.9031 - t * 27.3483))))), 0., 1.); }
  vec3 lidar(vec2 u, vec3 real, vec3 w) {
    vec3 v = w - uSensor; float r = length(v), hr = length(v.xz), el = atan(v.y, hr), az = atan(v.z, v.x), k = length(w - uEye);
    float ring = .0175, st = .0105; if (hr < 3.) { ring *= 2.; st *= 2.; } float nz = max(.12, abs(dot(normalize(vec3(v.xz, 0.)), vec3(0., 0., 1.))) + abs(v.y) / r);
    float row = floor(el / ring), px = k * uPx.y * 1.15; float dE = (fract(el / ring) - .5) * ring * r / nz, dA = (fract(az / st + .5 * mod(row, 2.)) - .5) * st * hr, rad = max(px * 1.9, .011 * sqrt(r));
    float pt = smoothstep(rad, rad * .45, length(vec2(dE * min(1., nz * 1.6), dA))) * step(r, 70.) * step(.4, r) * step(-1.2, el) * step(el, .75);
    float sw = fract((az / 6.2831) - uTime * .4), glow = .95 + 1.3 * pow(1. - sw, 9.);
    vec3 col = turbo(.9 - .74 * pow(min(r, 60.) / 60., .55)); col = mix(col, vec3(1.), .12); vec3 bg = vec3(.016, .026, .042) + vec3(.17, .23, .30) * pow(lum(real), 1.25);
    return bg + col * pt * glow * smoothstep(75., 45., r); }
  void main() {
    vec3 real = shade(vUv), w = wp(vUv), c = real; float sky = step(.99999, texture2D(tDepth, vUv).r);
    if (uLidar > .001) c = mix(c, lidar(vUv, real, w), uLidar);
    if (uReal < 150.) { float d = mix(length(w.xz) + w.y * .35, 140., sky) + 3.2 * (ns(w.xz * 1.1 + w.y) - .5); float m = smoothstep(uReal, uReal - .5, d); if (m < 1.) { vec3 p = pencil(vUv, real, w); c = mix(p, c, m); c += vec3(1., .72, .35) * .55 * smoothstep(1.3, 0., abs(d - uReal)) * (1. - sky) * step(.5, uReal); } }
    vec2 q = vUv - .5; c *= 1. - .34 * dot(q, q) * step(150., uReal); c += (h1(gl_FragCoord.xy + fract(uTime) * 91.) - .5) / 190.; gl_FragColor = vec4(c, 1.);
  }`;

/* a wet surface: reflects a mirrored picture of the street, broken up by the roughness of the road */
export function wet(mat, L, k = 1) {
  const old = mat.onBeforeCompile; mat.onBeforeCompile = (s, r) => {
    if (old) old(s, r); Object.assign(s.uniforms, { tRefl: L.refl.tex, uReflM: L.refl.mat, uWet: L.refl.wet });
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWW;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvWW = (modelMatrix * vec4(position, 1.)).xyz;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      varying vec3 vWW; uniform sampler2D tRefl; uniform mat4 uReflM; uniform float uWet;
      float wh(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); } float wn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(wh(i), wh(i + vec2(1., 0.)), f.x), mix(wh(i + vec2(0., 1.)), wh(i + 1.), f.x), f.y); }`)
      .replace('#include <opaque_fragment>', `if (uWet > .001) { vec4 rc = uReflM * vec4(vWW, 1.); vec2 ru = rc.xy / rc.w; float pud = smoothstep(.5, .72, wn(vWW.xz * .55) * .65 + wn(vWW.xz * 1.7) * .35);
        vec3 nw = inverseTransformDirection(normal, viewMatrix); ru += nw.xz * mix(.05, .008, pud); float fr = .05 + .95 * pow(1. - saturate(dot(normalize(cameraPosition - vWW), vec3(0., 1., 0.))), 4.);
        vec3 rf = textureLod(tRefl, ru, mix(2.6, .6, pud)).rgb; outgoingLight = outgoingLight * (1. - .35 * uWet * pud) + min(rf, vec3(6.)) * fr * uWet * mix(.55, 1., pud) * ${k.toFixed(2)}; }
        #include <opaque_fragment>`);
  }; mat.needsUpdate = true;
}

/* the sky: a photograph by day; by night a drawn one, with the moon, stars and the glow of the city (uN 2: the same sky as a light source) */
const MOON = new T.Vector3(1, 0.3, -0.13).normalize();
const DOME = `
  varying vec3 vD; uniform sampler2D t; uniform float uS, uK, uN; uniform vec3 uM;
  float h3(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
  float n3(vec3 p) { vec3 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(mix(h3(i), h3(i + vec3(1., 0., 0.)), f.x), mix(h3(i + vec3(0., 1., 0.)), h3(i + vec3(1., 1., 0.)), f.x), f.y), mix(mix(h3(i + vec3(0., 0., 1.)), h3(i + vec3(1., 0., 1.)), f.x), mix(h3(i + vec3(0., 1., 1.)), h3(i + 1.), f.x), f.y), f.z); }
  void main() {
    vec3 d = normalize(vD);
    if (uN < .5) { float u = atan(d.z, d.x) * .15915494 + .5 - uS, v = acos(clamp(d.y, -1., 1.)) / 3.14159265 / .5625; gl_FragColor = vec4(textureLod(t, vec2(u, 1. - min(v, .999)), 0.).rgb * uK, 1.); return; }
    float h = max(d.y, 0.); vec3 c = mix(vec3(.030, .046, .115), vec3(.006, .011, .036), smoothstep(0., .55, h)) + vec3(.105, .060, .062) * exp(-h * 8.);
    if (uN > 1.5) { gl_FragColor = vec4(c * 2.2 + vec3(.05, .06, .10), 1.); return; }
    vec3 q = d * 150., k = floor(q); float s = h3(k); vec3 o = vec3(h3(k + 7.), h3(k + 13.), h3(k + 19.)) * .5 + .25; c += mix(vec3(.75, .85, 1.), vec3(1., .88, .7), h3(k + 3.)) * step(.986, s) * smoothstep(.26, .05, length(q - k - o)) * (.25 + 1.1 * h3(k + 5.)) * smoothstep(.04, .3, h);
    float a = acos(clamp(dot(d, uM), -1., 1.)), R = .021; float cl = smoothstep(.5, .85, n3(vec3(d.x * 3., d.y * 11., d.z * 5.)) * .65 + n3(vec3(d.x * 8., d.y * 26., d.z * 13.)) * .35); c = mix(c, vec3(.05, .055, .085) + vec3(.16, .17, .2) * exp(-a * 5.), cl * .7);
    c += vec3(.55, .62, .8) * (.22 * exp(-a * 16.) + .05 * exp(-a * 4.)); float m = smoothstep(R, R - .0012, a); c = mix(c, vec3(1.9, 1.85, 1.65) * (.62 + .38 * smoothstep(.3, .62, n3(d * 95.) * .7 + n3(d * 230.) * .3)), m);
    gl_FragColor = vec4(c, 1.);
  }`;

export class Look {
  constructor(canvas, lite) {
    this.lite = lite; this.r = new T.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
    const r = this.r; r.shadowMap.enabled = true; r.shadowMap.type = T.PCFShadowMap; r.toneMapping = T.NoToneMapping; r.info.autoReset = false;
    this.cam = new T.PerspectiveCamera(50, 1, 0.12, 420); this.quad = new T.FullScreenQuad(); this.q = 1; this.bg = null;
    this.sun = new T.DirectionalLight(0xffffff, 3); this.sun.castShadow = true; const s = this.sun.shadow; s.mapSize.setScalar(lite ? 2048 : 4096); s.camera.near = 1; s.camera.far = 150; s.normalBias = 0.035; s.bias = -0.0002; s.radius = 2.2; this.span = lite ? 24 : 34; Object.assign(s.camera, { left: -this.span, right: this.span, top: this.span, bottom: -this.span });
    this.refl = { tex: U(null), mat: U(new T.Matrix4()), wet: U(0) }; this.rcam = new T.PerspectiveCamera(); this.rt = new T.WebGLRenderTarget(4, 4, { type: T.HalfFloatType, generateMipmaps: true, minFilter: T.LinearMipmapLinearFilter }); this.refl.tex.value = this.rt.texture;
    this.f = { tC: U(null), tDepth: U(null), tAO: U(null), tB0: U(null), tB1: U(null), tB2: U(null), uInv: U(new T.Matrix4()), uCam: U(new T.Matrix4()), uPx: U(new T.Vector2()), uAoPx: U(new T.Vector2()), uExp: U(1), uBloom: U(0.25), uAO: U(1), uReal: U(999), uLidar: U(0), uTime: shared.time, uNight: shared.night, uSensor: U(new T.Vector3()), uEye: U(new T.Vector3()) };
    this.ao = pass({ tDepth: U(null), uInv: this.f.uInv, uProj: U(new T.Matrix4()), uPx: U(new T.Vector2()), uFar: U(1) }, AO, { N: lite ? 8 : 14 }); this.fin = pass(this.f, FINAL, lite ? {} : { USE_AO: 1 }); this.br = pass({ t: U(null), uT: U(1.4), uPx: U(new T.Vector2()) }, BRIGHT); this.bl = pass({ t: U(null), uD: U(new T.Vector2()) }, BLUR);
    this.hide = [];
  }
  async sky(scene, manager) {
    const hl = new T.HDRLoader(manager), tl = new T.TextureLoader(manager), pm = new T.PMREMGenerator(this.r), roll = (t, s) => { const { data, width: w, height: h } = t.image, k = Math.round(s * w), o = data.slice(); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const a = (y * w + x) * 4, b = (y * w + ((x + k) % w)) * 4; for (let c = 0; c < 4; c++) data[b + c] = o[a + c]; } t.needsUpdate = true; };
    // sun position measured from each sky picture; the shift turns the sky so the light rakes along the street
    const S = { day: { shift: -0.026, u: 0.5947, v: 0.2324, sun: 0xfff1dc, int: 4.3, env: 1.3, exp: 1.12, fog: 0xcfdeee, near: 45, far: 260, bloom: 0.12, th: 1.6 }, night: { sky: 1, sun: 0xa9bfff, int: 0.55, env: 0.8, exp: 1.2, fog: 0x10162a, near: 30, far: 240, bloom: 0.5, th: 1.0, dir: MOON } };
    this.S = S; await Promise.all(['day'].map(async (n) => {
      const [env, img] = await Promise.all([hl.loadAsync(TEX + n + '_env.hdr'), tl.loadAsync(TEX + n + '_sky.webp')]); env.mapping = T.EquirectangularReflectionMapping; roll(env, S[n].shift); S[n].env3 = pm.fromEquirectangular(env).texture; env.dispose();
      img.colorSpace = T.SRGBColorSpace; img.wrapS = T.RepeatWrapping; img.generateMipmaps = false; img.minFilter = T.LinearFilter; S[n].img = img; const ph = (S[n].u + S[n].shift - 0.5) * 2 * Math.PI, el = Math.PI / 2 - S[n].v * Math.PI; S[n].dir = new T.Vector3(Math.cos(ph) * Math.cos(el), Math.sin(el), Math.sin(ph) * Math.cos(el));
    }));
    this.dome = new T.Mesh(new T.SphereGeometry(380, 48, 24), new T.ShaderMaterial({ side: T.BackSide, depthWrite: false, fog: false, uniforms: { t: U(null), uS: U(0), uK: U(1), uN: U(0), uM: U(MOON) }, vertexShader: 'varying vec3 vD; void main() { vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); gl_Position.z = gl_Position.w * .999999; }', fragmentShader: DOME }));
    { const e = new T.Scene(), m = this.dome.material.clone(); m.uniforms.uN.value = 2; m.uniforms.t.value = S.day.img; e.add(new T.Mesh(this.dome.geometry, m)); S.night.env3 = pm.fromScene(e, 0, 1, 500).texture; m.dispose(); } pm.dispose();
    this.dome.frustumCulled = false; this.dome.renderOrder = -1; scene.add(this.dome, this.sun, this.sun.target); scene.fog = new T.Fog(0xffffff, 40, 200); this.scene = scene;
  }
  time(night) {
    const s = this.S[night ? 'night' : 'day'], sc = this.scene, u = this.dome.material.uniforms; this.cur = s; sc.environment = s.env3; sc.environmentIntensity = s.env; u.t.value = this.S.day.img; u.uS.value = this.S.day.shift; u.uK.value = 1.75; u.uN.value = night ? 1 : 0;
    this.sun.color.set(s.sun); this.sun.intensity = s.int; sc.fog.color.set(s.fog); sc.fog.near = s.near; sc.fog.far = s.far; this.f.uExp.value = s.exp; this.f.uBloom.value = s.bloom; this.br.uniforms.uT.value = s.th; this.refl.wet.value = night && !this.lite ? 1 : 0;
  }
  size(w, h, pr) {
    this.w = w; this.h = h; this.pr = pr; this.r.setPixelRatio(pr); this.r.setSize(w, h, false); const W = Math.max(2, Math.round(w * pr)), H = Math.max(2, Math.round(h * pr)); this.cam.aspect = w / h; this.cam.updateProjectionMatrix();
    for (const k of ['main', 'aoT', 'b']) [].concat(this[k] || []).forEach((t) => t.dispose()); const mk = (a, b, o = {}) => new T.WebGLRenderTarget(Math.max(1, a | 0), Math.max(1, b | 0), { type: T.HalfFloatType, depthBuffer: false, ...o });
    this.main = mk(W, H, { samples: this.lite ? 2 : 4, depthBuffer: true, depthTexture: new T.DepthTexture(W, H, T.UnsignedIntType) }); this.aoT = mk(W / 2, H / 2, { type: T.UnsignedByteType }); this.b = []; for (let i = 0; i < 3; i++) for (let j = 0; j < 2; j++) this.b.push(mk(W / (4 << i), H / (4 << i)));
    this.rt.setSize(Math.max(2, W * 0.42 | 0), Math.max(2, H * 0.42 | 0)); this.f.uPx.value.set(1 / W, 1 / H); this.f.uAoPx.value.set(2 / W, 2 / H); this.ao.uniforms.uPx.value.set(1 / W, 1 / H); this.br.uniforms.uPx.value.set(1 / W, 1 / H);
  }
  draw(m, t) { this.quad.material = m; this.r.setRenderTarget(t); this.quad.render(this.r); }
  render(focus) {
    const { r, cam, scene, f } = this; r.info.reset(); cam.updateMatrixWorld(); const d = this.cur.dir, st = this.span * 2 / this.sun.shadow.mapSize.x;
    // follow the visitor with the shadow map, in whole texels so edges do not crawl
    const side = new T.Vector3(0, 1, 0).cross(d).normalize(), up = d.clone().cross(side), p = focus.clone(); p.addScaledVector(side, Math.round(p.dot(side) / st) * st - p.dot(side)); p.addScaledVector(up, Math.round(p.dot(up) / st) * st - p.dot(up)); this.sun.target.position.copy(p); this.sun.position.copy(p).addScaledVector(d, 70);
    this.dome.position.copy(cam.position);
    if (this.refl.wet.value > 0) {                                      // mirrored camera under the road
      const c = this.rcam, P = cam.position, D = cam.getWorldDirection(new T.Vector3()); c.projectionMatrix.copy(cam.projectionMatrix); c.projectionMatrixInverse.copy(cam.projectionMatrixInverse); c.position.set(P.x, -P.y, P.z); c.up.set(0, -1, 0); c.lookAt(P.x + D.x, -P.y - D.y, P.z + D.z); c.updateMatrixWorld();
      this.refl.mat.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(c.projectionMatrix).multiply(c.matrixWorldInverse); const off = [...this.hide, ...(this.hideFar?.() || [])], vis = off.map((o) => o.visible); off.forEach((o) => { o.visible = false; }); const w = this.refl.wet.value; this.refl.wet.value = 0; r.shadowMap.autoUpdate = false; r.setRenderTarget(this.rt); r.render(scene, c); r.shadowMap.autoUpdate = true; this.refl.wet.value = w; off.forEach((o, i) => { o.visible = vis[i]; });
    }
    r.setRenderTarget(this.main); r.render(scene, cam); f.tC.value = this.main.texture; f.tDepth.value = this.main.depthTexture; f.uInv.value.copy(cam.projectionMatrixInverse); f.uCam.value.copy(cam.matrixWorld); f.uEye.value.copy(cam.position);
    if (!this.lite) { this.ao.uniforms.tDepth.value = this.main.depthTexture; this.ao.uniforms.uProj.value.copy(cam.projectionMatrix); this.draw(this.ao, this.aoT); f.tAO.value = this.aoT.texture; }
    let src = this.main.texture; for (let i = 0; i < 3; i++) { const [a, b] = [this.b[2 * i], this.b[2 * i + 1]]; if (i === 0) { this.br.uniforms.t.value = src; this.draw(this.br, a); } else { this.bl.uniforms.t.value = src; this.bl.uniforms.uD.value.set(1 / a.width, 0); this.draw(this.bl, a); } for (let k = 0; k < 2; k++) { this.bl.uniforms.t.value = a.texture; this.bl.uniforms.uD.value.set(1 / a.width, 0); this.draw(this.bl, b); this.bl.uniforms.t.value = b.texture; this.bl.uniforms.uD.value.set(0, 1 / a.height); this.draw(this.bl, a); } src = a.texture; f['tB' + i].value = src; }
    this.draw(this.fin, null);
  }
}
