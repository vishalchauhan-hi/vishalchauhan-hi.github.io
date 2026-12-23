// pole3d.js: the smart pole on spiu.html, drawn from the real 3D model.
// hci.js owns the scroll story and the labels; this file moves the real parts and tells it where they are.
// Until the model has arrived (or if the browser cannot show it) the pencil drawing stays.
import * as T from './street3d/three.bundle.js';

// loaded on its own (async) so the pencil drawing never waits for it; it starts once the page and hci.js are ready
if (!document.getElementById('spiu')?.td) await new Promise((r) => document.addEventListener('DOMContentLoaded', r, { once: true }));
const sec = document.getElementById('spiu'), svg = sec.querySelector('svg'), fig = svg.parentNode, BOX = [80, -140, 780, 920], FLOOR = 684, MID = 262;
const damp = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt)), V = new T.Vector3();
// which model pieces belong to each label, how far (m) they travel, and the point the label's line starts from
const PARTS = [
  { names: ['Camera_Head'], up: 0.47, at: [0.07, 1.84, 0] },
  { names: ['LED_Display'], up: 0.36, at: [0.19, 1.63, 0] },
  { names: ['Display_Head'], up: 0.15, at: [0.17, 1.53, 0] },
  { names: ['Pole_Tube'], up: 0.1, at: [0.06, 0.95, 0] },
  { names: ['Base_Plate', 'Mobile_Box', 'Mobile_Chassis', 'Status_Light', 'Wheel_FL', 'Wheel_FR', 'Wheel_RL', 'Wheel_RR'], up: 0, at: [0.27, 0.42, 0] },
];

/* a photo studio: big soft lamps around the pole, seen only as reflections in its paint and metal */
function studio(r) {
  const s = new T.Scene(), lamp = (w, h, x, y, z, k, c = 0xffffff) => { const m = new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({ color: new T.Color(c).multiplyScalar(k), side: T.DoubleSide })); m.position.set(x, y, z); m.lookAt(0, 1, 0); s.add(m); };
  s.add(new T.Mesh(new T.SphereGeometry(20, 24, 12), new T.MeshBasicMaterial({ color: 0x8b9098, side: T.BackSide })));
  lamp(5, 7, -7, 4, 4, 9, 0xfff4e6); lamp(1.6, 8, 7, 3, 2.5, 13, 0xeaf2ff); lamp(8, 3, 0, 9, 0, 6); lamp(2, 7, 4, 3, -7, 10); lamp(2, 7, -5, 3, -7, 7); lamp(30, 30, 0, -6, 0, 0.5, 0xd8d4cc);
  const p = new T.PMREMGenerator(r), t = p.fromScene(s, 0.02).texture; p.dispose(); return t;
}

async function start() {
  const canvas = document.createElement('canvas'); canvas.className = 'td-3d'; canvas.setAttribute('aria-hidden', 'true');
  const r = new T.WebGLRenderer({ canvas, antialias: true, alpha: true }); r.toneMapping = T.NeutralToneMapping; r.shadowMap.enabled = true; r.shadowMap.type = T.PCFShadowMap;
  const scene = new T.Scene(), cam = new T.PerspectiveCamera(20, 1, 1, 30); scene.environment = studio(r);
  const loader = new T.GLTFLoader(); loader.setMeshoptDecoder(T.MeshoptDecoder); const pole = (await loader.loadAsync(new URL('./street3d/models/pole.glb', import.meta.url).href)).scene;

  const key = new T.DirectionalLight(0xfff3e2, 2.4); key.position.set(0.8, 7, 3.2); key.target.position.set(0, 1, 0); key.castShadow = true; key.shadow.mapSize.setScalar(2048); Object.assign(key.shadow.camera, { left: -1.6, right: 1.6, top: 1.9, bottom: -1.9, near: 1, far: 12 }); key.shadow.radius = 9; key.shadow.normalBias = 0.01; key.shadow.bias = -0.0003;
  const rim = new T.DirectionalLight(0xdfeaff, 1.6); rim.position.set(3, 3, -4); scene.add(key, key.target, rim);

  /* the ring's own picture: the words, made of small lamps */
  const lc = document.createElement('canvas'); lc.width = 2048; lc.height = 256; const g = lc.getContext('2d', { willReadFrequently: true }), words = new T.CanvasTexture(lc); words.colorSpace = T.SRGBColorSpace; words.flipY = false; words.wrapS = T.RepeatWrapping; words.anisotropy = 8;
  const say = (w) => {
    const on = w === 'WALK' ? '#28eb6e' : '#ff3024', W = 256, H = 32, s = document.createElement('canvas'); s.width = W; s.height = H; const q = s.getContext('2d'); q.fillStyle = '#fff'; q.textAlign = 'center'; q.textBaseline = 'middle'; q.font = 'bold 24px Arial, Helvetica, sans-serif'; for (let i = 0; i < 4; i++) q.fillText(w, 32 + i * 64, 17, 56);
    const d = q.getImageData(0, 0, W, H).data; g.fillStyle = '#060708'; g.fillRect(0, 0, 2048, 256); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const a = d[(y * W + x) * 4 + 3] / 255; if (a > 0.35) { g.globalAlpha = 0.62; g.fillStyle = on; g.fillRect(x * 8, y * 8, 8, 8); } g.globalAlpha = 1; g.fillStyle = a > 0.35 ? on : '#15171a'; g.beginPath(); g.arc(x * 8 + 4, y * 8 + 4, a > 0.35 ? 3.4 : 2.2, 0, 7); g.fill(); } g.globalAlpha = 1; words.needsUpdate = true;
  };

  const by = {}, home = {}; pole.traverse((m) => { if (m.name) by[m.name] = m; if (!m.isMesh) return; m.castShadow = m.receiveShadow = true; if (m.material.name === 'SP_LED') { m.material = new T.MeshBasicMaterial({ map: words, side: m.material.side, toneMapped: false }); m.castShadow = false; } });
  PARTS.forEach((p) => p.names.forEach((n) => { if (by[n]) home[n] = by[n].position.clone(); }));
  const turn = new T.Group(); turn.add(pole); scene.add(turn);

  /* the floor shows only shadow, so the pole stands on the page itself */
  const floor = new T.Mesh(new T.PlaneGeometry(12, 12).rotateX(-Math.PI / 2), new T.ShadowMaterial({ opacity: 0.3 })); floor.receiveShadow = true; scene.add(floor);
  const sc = document.createElement('canvas'); sc.width = sc.height = 256; { const q = sc.getContext('2d'), gr = q.createRadialGradient(128, 128, 0, 128, 128, 128); gr.addColorStop(0, 'rgba(0,0,0,.75)'); gr.addColorStop(0.45, 'rgba(0,0,0,.42)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); q.fillStyle = gr; q.fillRect(0, 0, 256, 256); }
  const under = new T.Mesh(new T.PlaneGeometry(0.95, 1.1).rotateX(-Math.PI / 2), new T.MeshBasicMaterial({ map: new T.CanvasTexture(sc), transparent: true, depthWrite: false })); under.position.y = 0.002; turn.add(under);

  const theme = () => { const d = document.documentElement.getAttribute('data-theme') === 'dark'; scene.environmentIntensity = d ? 1.35 : 1.7; key.intensity = d ? 3 : 4; rim.intensity = d ? 5 : 3; floor.material.opacity = d ? 0.55 : 0.28; under.material.opacity = d ? 0.9 : 0.75; ask(); };

  let w = 0, h = 0, s = 1, ox = 0, oy = 0, now = { p: 0, outs: [0, 0, 0, 0, 0], open: 0 }, spin = 0, want = 0, drag = null, word = '', asked = 0;
  const size = () => { w = svg.clientWidth; h = svg.clientHeight; if (!w || !h) return; canvas.style.left = svg.offsetLeft + 'px'; canvas.style.top = svg.offsetTop + 'px'; canvas.style.width = w + 'px'; canvas.style.height = h + 'px'; r.setPixelRatio(Math.min(devicePixelRatio || 1, 2)); r.setSize(w, h, false); s = Math.min(w / BOX[2], h / BOX[3]); ox = (w - BOX[2] * s) / 2; oy = (h - BOX[3] * s) / 2; };
  const toBox = (v) => { v.project(cam); return [((v.x + 1) / 2 * w - ox) / s + BOX[0], ((1 - v.y) / 2 * h - oy) / s + BOX[1]]; };
  function pose() {
    const { p, outs, open } = now; PARTS.forEach((q, i) => q.names.forEach((n) => { const m = by[n]; if (!m) return; m.position.copy(home[n]); m.position.y += q.up * outs[i]; if (/^Wheel/.test(n)) m.position.x += Math.sign(home[n].x) * 0.1 * outs[4]; }));
    turn.rotation.y = -0.5 + p * 1.5 + spin; words.offset.x = -p * 1.1;
    const D = 7.5, el = 0.2, m = 408 - 74 * open; cam.aspect = w / h; cam.fov = 2 * Math.atan(h / (m * s) / 2 / D) * 180 / Math.PI; cam.position.set(0, 1 + D * Math.sin(el), D * Math.cos(el)); cam.lookAt(0, 1, 0); cam.clearViewOffset(); cam.updateProjectionMatrix(); cam.updateMatrixWorld();
    V.set(0, 0, 0).project(cam); cam.setViewOffset(w, h, (V.x + 1) / 2 * w - (ox + (MID - BOX[0]) * s), (1 - V.y) / 2 * h - (oy + (FLOOR - BOX[1]) * s), w, h); cam.updateProjectionMatrix();
  }
  /* the side of the part that faces the labels, whichever way the pole is turned */
  const at = (i) => { const q = PARTS[i]; return toBox(V.set(q.at[0], q.at[1] + q.up * now.outs[i], 0)); };
  const set = (p, outs, walk) => { now = { p, outs, open: Math.max(...outs) }; const n = walk ? 'WALK' : 'STOP'; if (n !== word) say(word = n); pose(); ask(); };
  const draw = () => { asked = 0; if (Math.abs(want - spin) > 0.0005) { spin = damp(spin, want, 9, 0.016); pose(); sec.td.again(); ask(); } r.render(scene, cam); };
  function ask() { if (!asked) asked = requestAnimationFrame(draw); }

  fig.insertBefore(canvas, svg); size(); theme(); sec.td3 = { set, at }; sec.td.again(); r.render(scene, cam); requestAnimationFrame(() => sec.classList.add('is-real'));
  new ResizeObserver(() => { size(); sec.td.again(); }).observe(svg); new MutationObserver(theme).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  /* drag sideways to look around it */
  svg.addEventListener('pointerdown', (e) => { drag = [e.clientX, want]; svg.setPointerCapture(e.pointerId); }); svg.addEventListener('pointermove', (e) => { if (drag) { want = drag[1] + (e.clientX - drag[0]) * 0.01; ask(); } }); for (const n of ['pointerup', 'pointercancel']) svg.addEventListener(n, () => { drag = null; });
}
start().catch((e) => console.warn('the pencil drawing stays:', e));
