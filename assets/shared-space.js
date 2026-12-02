/* shared-space.js — "Write with the street": type a word, and the paths of a shared street draw it.

   How it works (all plain canvas, no libraries):
   1. The word is set in bold type on a hidden canvas: a mask of what is inside the letters.
   2. Distance field: a two-pass chamfer distance transform (Borgefors, 1986) gives, for every point,
      how far it is from the nearest letter edge, inside and outside.
   3. Flow: inside a letter, lines follow the contours of that distance, so each letter fills with
      rings like a topographic map. Outside, lines follow the street's flow (smooth noise, after
      Tyler Hobbs's "Flow Fields") and bend to hug the letters as they pass, like water round stones.
   4. Lines keep a minimum distance from every other line and never cross a letter's edge, so the
      word appears out of hundreds of separate paths. Bold strokes are laid as grain (after Anders
      Hoff's "Sand Spline").
   5. You are the person on foot: the paths being drawn turn around the pointer and leave your way
      open.
   When a drawing is finished it rests, fades, and draws the next word. With motion turned off it
   draws the whole picture at once. */
(function () {
  const canvas = document.querySelector('.shared-space canvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const form = document.querySelector('.shared-space-form');
  const input = form && form.querySelector('input');
  const save = document.querySelector('.shared-space-save');
  const still = window.matchMedia('(prefers-reduced-motion: reduce)');
  const root = document.documentElement;

  const WORDS = ['hello', 'after you', 'who goes first?', 'shared space'];
  const INK = { light: ['#23211D', '#4A6D5C', '#D9603B', '#3B6CB4'], dark: ['#ECE6D7', '#A3C2B0', '#FF8A68', '#8FB4F2'] };
  let SEP = 5, OUT_SEP = 9; const STEP = 1.6, MAX_STEPS = 700, BUBBLE = 60;

  let W = 0, H = 0, dpr = 1, dark = false, word = WORDS[0], wordIdx = 0, typed = false;
  let MW = 0, MH = 0, M = 2;                       // the field grid: one cell is M x M px
  let inside, dist, grid, gcols, grows, seeds = [], active = [], pointer = null;
  let phase = 'draw', restUntil = 0, fade = 0, running = false, visible = false, raf = 0, lineId = 0;

  /* ---------- randomness and smooth noise ---------- */
  let rs = 7; const rnd = () => { rs = (rs * 16807) % 2147483647; return (rs - 1) / 2147483646; };
  const perm = new Uint8Array(512);
  function reseed(s) { rs = s; const p = [...Array(256).keys()]; for (let i = 255; i > 0; i--) { const j = (rnd() * (i + 1)) | 0; [p[i], p[j]] = [p[j], p[i]]; } for (let i = 0; i < 512; i++) perm[i] = p[i & 255]; }
  const sm = (t) => t * t * (3 - 2 * t);
  function noise(x, y) {
    const xi = Math.floor(x), yi = Math.floor(y), u = sm(x - xi), v = sm(y - yi), h = (a, b) => perm[(perm[a & 255] + b) & 511] / 255;
    const a = h(xi, yi), b = h(xi + 1, yi), c = h(xi, yi + 1), d = h(xi + 1, yi + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  }

  /* ---------- 1 + 2: the word, and how far each point is from a letter edge ---------- */
  function buildField() {
    MW = Math.ceil(W / M); MH = Math.ceil(H / M);
    const off = document.createElement('canvas'); off.width = MW; off.height = MH;
    const o = off.getContext('2d');
    let size = MH * 0.8; const font = (s) => `900 ${s}px "Arial Black", "Helvetica Neue", system-ui, sans-serif`;
    o.font = font(size); const w = o.measureText(word).width; if (w > MW * 0.9) size *= MW * 0.9 / w;
    o.font = font(size); o.textAlign = 'center'; o.textBaseline = 'middle'; o.fillStyle = '#000';
    o.fillText(word, MW / 2, MH * 0.54);
    const px = o.getImageData(0, 0, MW, MH).data;
    inside = new Uint8Array(MW * MH);
    for (let i = 0; i < MW * MH; i++) inside[i] = px[i * 4 + 3] > 127 ? 1 : 0;
    // chamfer 3-4 distance, computed twice: inside letters (to the outside) and outside (to the letters)
    const din = chamfer((i) => inside[i] === 0), dout = chamfer((i) => inside[i] === 1);
    dist = new Float32Array(MW * MH);
    for (let i = 0; i < MW * MH; i++) dist[i] = (inside[i] ? din[i] : -dout[i]) * (M / 3);   // px, + inside, - outside
    blur(dist);
  }
  function chamfer(isEdge) {
    const d = new Float32Array(MW * MH), BIG = 1e6;
    for (let i = 0; i < MW * MH; i++) d[i] = isEdge(i) ? 0 : BIG;
    for (let y = 0; y < MH; y++) for (let x = 0; x < MW; x++) {
      const i = y * MW + x; let v = d[i];
      if (x > 0) v = Math.min(v, d[i - 1] + 3);
      if (y > 0) { v = Math.min(v, d[i - MW] + 3); if (x > 0) v = Math.min(v, d[i - MW - 1] + 4); if (x < MW - 1) v = Math.min(v, d[i - MW + 1] + 4); }
      d[i] = v;
    }
    for (let y = MH - 1; y >= 0; y--) for (let x = MW - 1; x >= 0; x--) {
      const i = y * MW + x; let v = d[i];
      if (x < MW - 1) v = Math.min(v, d[i + 1] + 3);
      if (y < MH - 1) { v = Math.min(v, d[i + MW] + 3); if (x < MW - 1) v = Math.min(v, d[i + MW + 1] + 4); if (x > 0) v = Math.min(v, d[i + MW - 1] + 4); }
      d[i] = v;
    }
    return d;
  }
  function blur(f) {
    const t = new Float32Array(f.length);
    for (let pass = 0; pass < 2; pass++) {
      for (let y = 0; y < MH; y++) for (let x = 0; x < MW; x++) { let s = 0, c = 0; for (let k = -2; k <= 2; k++) { const xx = x + k; if (xx >= 0 && xx < MW) { s += f[y * MW + xx]; c++; } } t[y * MW + x] = s / c; }
      for (let y = 0; y < MH; y++) for (let x = 0; x < MW; x++) { let s = 0, c = 0; for (let k = -2; k <= 2; k++) { const yy = y + k; if (yy >= 0 && yy < MH) { s += t[yy * MW + x]; c++; } } f[y * MW + x] = s / c; }
    }
  }
  const D = (x, y) => { const cx = Math.min(MW - 1, Math.max(0, (x / M) | 0)), cy = Math.min(MH - 1, Math.max(0, (y / M) | 0)); return dist[cy * MW + cx]; };
  const isIn = (x, y) => { const cx = (x / M) | 0, cy = (y / M) | 0; return cx >= 0 && cy >= 0 && cx < MW && cy < MH && inside[cy * MW + cx] === 1; };

  /* ---------- 3: the flow ---------- */
  let tilt = 0;
  function angle(x, y, inLetter) {
    const e = 3, gx = D(x + e, y) - D(x - e, y), gy = D(x, y + e) - D(x, y - e);
    const contour = Math.atan2(gy, gx) + Math.PI / 2;               // along the lines of equal distance
    let a;
    if (inLetter) a = contour;
    else {
      const street = tilt + (noise(x / 240, y / 170) - 0.5) * 2.2;
      const d = -D(x, y), w = Math.max(0, 1 - d / 34) ** 2;          // hug the letters when close
      let diff = contour - street; diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      if (Math.abs(diff) > Math.PI / 2) diff = Math.atan2(Math.sin(diff + Math.PI), Math.cos(diff + Math.PI));   // go the street's way round
      a = street + diff * w;
    }
    // 5: the person on foot
    if (pointer) {
      const dx = x - pointer.x, dy = y - pointer.y, d = Math.hypot(dx, dy), R = BUBBLE * 1.8;
      if (d < R) { let diff = Math.atan2(dy, dx) + Math.PI / 2 - a; diff = Math.atan2(Math.sin(diff), Math.cos(diff)); a += diff * (1 - d / R); }
    }
    return a;
  }

  /* ---------- 4: lines keep their distance ---------- */
  function free(x, y, owner, sep = SEP) {
    const c = (x / OUT_SEP) | 0, r = (y / OUT_SEP) | 0;
    for (let j = r - 1; j <= r + 1; j++) for (let i = c - 1; i <= c + 1; i++) {
      if (i < 0 || j < 0 || i >= gcols || j >= grows) continue;
      const cell = grid[j * gcols + i]; if (!cell) continue;
      for (const q of cell) if (q.o !== owner && (q.x - x) ** 2 + (q.y - y) ** 2 < sep * sep) return false;
    }
    return !(pointer && (x - pointer.x) ** 2 + (y - pointer.y) ** 2 < (BUBBLE * 0.5) ** 2);
  }
  function mark(x, y, owner) { const c = (x / OUT_SEP) | 0, r = (y / OUT_SEP) | 0; if (c < 0 || r < 0 || c >= gcols || r >= grows) return; const k = r * gcols + c; (grid[k] || (grid[k] = [])).push({ x, y, o: owner }); }

  /* ---------- a new drawing ---------- */
  function newDrawing() {
    reseed(1 + ((Math.random() * 1e6) | 0)); tilt = (rnd() - 0.5) * 0.4;
    buildField();
    gcols = Math.ceil(W / OUT_SEP) + 1; grows = Math.ceil(H / OUT_SEP) + 1; grid = new Array(gcols * grows);
    const ins = [], outs = [];
    for (let y = 2; y < H; y += 4) for (let x = 2; x < W; x += 4) (isIn(x, y) ? ins : outs).push([x + (rnd() - 0.5) * 3, y + (rnd() - 0.5) * 3]);
    shuffle(ins); shuffle(outs);
    const edge = []; for (let y = 4; y < H; y += OUT_SEP * 1.4) edge.push([0.5, y]);
    seeds = [...ins, ...edge, ...outs.filter((_, i) => i % 3 === 0)];   // letters first, then the street
    active = []; phase = 'draw'; fade = 0; lineId = 0;
    ctx.clearRect(0, 0, W, H);
    if (save) save.hidden = true;
  }
  function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = (rnd() * (i + 1)) | 0; [a[i], a[j]] = [a[j], a[i]]; } }
  function startLine() {
    const ink = INK[dark ? 'dark' : 'light'];
    while (seeds.length) {
      const [x, y] = seeds.shift();
      const inL = isIn(x, y);
      if (!free(x, y, -1, inL ? SEP : OUT_SEP)) continue;
      let colour, width, alpha;
      if (inL) {                                       // the word: colour, pen and bold, picked by weight
        const t = rnd(); colour = t < 0.38 ? ink[1] : t < 0.66 ? ink[2] : t < 0.86 ? ink[3] : ink[0];
        width = rnd() < 0.2 ? 2.6 : 1.3; alpha = 0.95;
      } else { colour = ink[0]; width = rnd() < 0.08 ? 1 : 0.6; alpha = dark ? 0.34 : 0.24; }
      return { id: lineId++, x, y, inL, colour, width, alpha, steps: 0, back: false, sx: x, sy: y };
    }
    return null;
  }
  function grow(l) {
    let a = angle(l.x, l.y, l.inL); if (l.back) a += Math.PI;
    const nx = l.x + Math.cos(a) * STEP, ny = l.y + Math.sin(a) * STEP;
    const ok = nx > -2 && ny > -2 && nx < W + 2 && ny < H + 2 && l.steps < MAX_STEPS && isIn(nx, ny) === l.inL && free(nx, ny, l.id, l.inL ? SEP : OUT_SEP);
    if (!ok) {
      if (!l.back) { l.back = true; l.x = l.sx; l.y = l.sy; l.steps = 0; return true; }   // then grow the other way from the start
      return false;
    }
    seg(l, l.x, l.y, nx, ny); mark(nx, ny, l.id); l.x = nx; l.y = ny; l.steps++;
    return true;
  }
  function seg(l, x0, y0, x1, y1) {
    const taper = Math.min(1, (l.steps + 1) / 8);
    ctx.strokeStyle = l.colour; ctx.lineCap = 'round';
    if (l.width > 2) {                                // grain (Hoff): bold strokes laid as faint dots
      ctx.fillStyle = l.colour; const nx = -(y1 - y0) / STEP, ny = (x1 - x0) / STEP;
      for (let k = 0; k < 5; k++) { const t = rnd(), off = (rnd() - 0.5) * l.width * 1.5 * taper; ctx.globalAlpha = 0.3 + rnd() * 0.35; ctx.fillRect(x0 + (x1 - x0) * t + nx * off, y0 + (y1 - y0) * t + ny * off, 1, 1); }
      ctx.globalAlpha = 0.6; ctx.lineWidth = l.width * 0.65 * taper;
    } else { ctx.globalAlpha = l.alpha; ctx.lineWidth = l.width * (0.4 + 0.6 * taper); }
    ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke(); ctx.globalAlpha = 1;
  }

  /* ---------- the loop ---------- */
  function tick(now) {
    if (phase === 'draw') {
      const want = 34;
      while (active.length < want) { const l = startLine(); if (!l) break; active.push(l); }
      for (let s = 0; s < 2; s++) active = active.filter(grow);
      if (!active.length && !seeds.length) { phase = 'rest'; restUntil = now + 12000; if (save) save.hidden = false; }
    } else if (phase === 'rest') {
      if (now > restUntil) phase = 'fade';
    } else if (phase === 'fade') {
      ctx.globalCompositeOperation = 'destination-out'; ctx.fillStyle = 'rgba(0,0,0,0.07)'; ctx.fillRect(0, 0, W, H); ctx.globalCompositeOperation = 'source-over';
      if (++fade > 60) { if (!typed) word = WORDS[(wordIdx = (wordIdx + 1) % WORDS.length)]; newDrawing(); }
    }
  }
  function drawAll() { newDrawing(); for (let g = 0; g < 400000; g++) { while (active.length < 34) { const l = startLine(); if (!l) break; active.push(l); } if (!active.length) break; active = active.filter(grow); } phase = 'rest'; restUntil = Infinity; if (save) save.hidden = false; }

  /* ---------- set up and the visitor ---------- */
  function setup() {
    const r = canvas.getBoundingClientRect();
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = r.width; H = r.height;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    dark = root.getAttribute('data-theme') === 'dark';
    SEP = W < 520 ? 3.4 : 5; OUT_SEP = W < 520 ? 7 : 9;       // small screens: finer lines so letters still fill
    if (still.matches) drawAll(); else newDrawing();
  }
  const local = (e) => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  canvas.addEventListener('pointermove', (e) => { pointer = local(e); start(); });
  canvas.addEventListener('pointerleave', () => { pointer = null; });
  if (form) form.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = (input.value || '').trim().slice(0, 18);
    if (!v) return;
    word = v; typed = true; stop();
    if (still.matches) drawAll(); else { newDrawing(); start(); }
  });
  if (save) save.addEventListener('click', () => {
    // a copy on solid paper, so the saved picture is not transparent
    const c = document.createElement('canvas'); c.width = canvas.width; c.height = canvas.height;
    const x = c.getContext('2d'); x.fillStyle = getComputedStyle(root).getPropertyValue('--paper').trim() || '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(canvas, 0, 0);
    const a = document.createElement('a'); a.download = 'street-' + word.replace(/[^a-z0-9]+/gi, '-').toLowerCase() + '.png'; a.href = c.toDataURL('image/png'); a.click();
  });

  function loop(now) { tick(now); raf = running ? requestAnimationFrame(loop) : 0; }
  function start() { if (!still.matches && visible && !document.hidden && !running) { running = true; raf = requestAnimationFrame(loop); } }
  function stop() { running = false; cancelAnimationFrame(raf); }
  new IntersectionObserver((es) => { visible = es[0].isIntersecting; visible ? start() : stop(); }).observe(canvas);
  document.addEventListener('visibilitychange', () => (document.hidden ? stop() : start()));
  still.addEventListener('change', () => { stop(); setup(); start(); });
  new MutationObserver(() => { stop(); setup(); start(); }).observe(root, { attributes: true, attributeFilter: ['data-theme'] });
  let rw = 0; new ResizeObserver((es) => { const w = es[0].contentRect.width; if (Math.abs(w - rw) > 2) { rw = w; stop(); setup(); start(); } }).observe(canvas);
})();
