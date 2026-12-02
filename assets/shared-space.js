/* shared-space.js — "Who goes first?": a drawing of a shared street that draws itself.

   Method, from two generative artists' published notes:
   - Flow fields (Tyler Hobbs, "Flow Fields", tylerxhobbs.com): a grid of angles covers the page;
     each line starts at a point (often just outside the frame) and follows the angles. Lines keep
     a minimum distance from every other line, so they flow side by side and never cross.
   - Palette and weight (Hobbs, "Working with Color in Generative Art"): white paper, a small
     palette chosen by weighted chance (ink 58%, the site's green 24%, coral 11%, blue 7%), and a
     mix of hairlines, pen lines and a few bold strokes.
   - Grain (Anders Hoff, "Sand Spline", inconvergent.net): bold strokes are laid down as many faint
     dots, so they read like pencil on paper rather than flat vector.

   What it says: the street's traffic is one flow. You are the person on foot. Where you move, the
   field turns around you, so the lines being drawn bend away and leave your path open. A tap plants
   a smart pole; the field circles it and lines wrap around it in rings. When the drawing is full it
   rests, fades, and starts a new one.

   Plain canvas, no libraries. Pauses off screen. With motion turned off it draws the whole picture at once. */
(function () {
  const canvas = document.querySelector('.shared-space canvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const still = window.matchMedia('(prefers-reduced-motion: reduce)');
  const root = document.documentElement;

  const PALETTE = {
    light: [['#23211D', 58], ['#4A6D5C', 24], ['#D9603B', 11], ['#3B6CB4', 7]],
    dark:  [['#ECE6D7', 58], ['#A3C2B0', 24], ['#FF8A68', 11], ['#8FB4F2', 7]],
  };
  const WEIGHTS = [[0.7, 56], [1.5, 30], [3.6, 14]];   // hairline, pen, bold (px, chance)
  const SEP = 8.5, STEP = 2, MAX_STEPS = 520, ACTIVE = 16, STEPS_PER_FRAME = 1;
  const BUBBLE = 70;                                    // the person's space, in px

  let W = 0, H = 0, dpr = 1, dark = false, seed = 1;
  let grid, gcols, grows, seeds = [], active = [], poles = [], pointer = null, walker;
  let phase = 'draw', restUntil = 0, fade = 1, running = false, visible = false, raf = 0;

  /* ---------- small helpers ---------- */
  let rs = 1; const rnd = () => { rs = (rs * 16807) % 2147483647; return (rs - 1) / 2147483646; };
  function pick(list) { const t = rnd() * list.reduce((a, x) => a + x[1], 0); let s = 0; for (const x of list) { s += x[1]; if (t <= s) return x[0]; } return list[0][0]; }
  // smooth value noise for the base flow
  const perm = new Uint8Array(512);
  function reseedNoise() { const p = [...Array(256).keys()]; for (let i = 255; i > 0; i--) { const j = (rnd() * (i + 1)) | 0; [p[i], p[j]] = [p[j], p[i]]; } for (let i = 0; i < 512; i++) perm[i] = p[i & 255]; }
  const fadeF = (t) => t * t * (3 - 2 * t);
  function noise(x, y) {
    const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
    const h = (a, b) => perm[(perm[a & 255] + b) & 511] / 255;
    const a = h(xi, yi), b = h(xi + 1, yi), c = h(xi, yi + 1), d = h(xi + 1, yi + 1), u = fadeF(xf), v = fadeF(yf);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  }

  /* ---------- the field: a street's flow, turned by people and poles ---------- */
  let tilt = 0, scale = 1;
  function angle(x, y) {
    // traffic runs along the street (left to right), meandering
    let a = tilt + (noise(x / (260 * scale), y / (200 * scale)) - 0.5) * 2.6;
    const near = [];
    const person = pointer || walker; if (person) near.push([person.x, person.y, BUBBLE * 1.7, 1, true]);
    for (const p of poles) near.push([p.x, p.y, 120, p.dir, false]);
    for (const [px, py, R, dir, isPerson] of near) {
      const dx = x - px, dy = y - py, d = Math.hypot(dx, dy);
      if (d > R) continue;
      const around = Math.atan2(dy, dx) + dir * Math.PI / 2;       // go round, not through
      const w = isPerson ? (1 - d / R) ** 1.2 : Math.exp(-(((d - 46) / 40) ** 2)) * 0.95 + (d < 46 ? 0.5 : 0);
      let diff = around - a; diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      a += diff * Math.min(1, w);
    }
    return a;
  }

  /* ---------- collision grid: lines keep their distance ---------- */
  function free(x, y, owner) {
    const c = (x / SEP) | 0, r = (y / SEP) | 0;
    for (let j = r - 1; j <= r + 1; j++) for (let i = c - 1; i <= c + 1; i++) {
      if (i < 0 || j < 0 || i >= gcols || j >= grows) continue;
      const cell = grid[j * gcols + i]; if (!cell) continue;
      for (const q of cell) if (q.o !== owner && (q.x - x) ** 2 + (q.y - y) ** 2 < SEP * SEP) return false;
    }
    if (pointer || walker) { const p = pointer || walker; if ((x - p.x) ** 2 + (y - p.y) ** 2 < (BUBBLE * 0.55) ** 2) return false; }
    for (const p of poles) if ((x - p.x) ** 2 + (y - p.y) ** 2 < 15 * 15) return false;
    return true;
  }
  function mark(x, y, owner) {
    const c = (x / SEP) | 0, r = (y / SEP) | 0; if (c < 0 || r < 0 || c >= gcols || r >= grows) return;
    const k = r * gcols + c; (grid[k] || (grid[k] = [])).push({ x, y, o: owner });
  }

  /* ---------- a new drawing ---------- */
  let lineId = 0;
  function newDrawing() {
    rs = seed++ * 7919 + 13; reseedNoise();
    tilt = (rnd() - 0.5) * 0.5; scale = 0.8 + rnd() * 0.6;
    gcols = Math.ceil(W / SEP) + 1; grows = Math.ceil(H / SEP) + 1; grid = new Array(gcols * grows);
    // seeds: a loose grid with jitter, plus a column just off the left edge so lines flow in
    seeds = [];
    const g = 22;
    for (let y = g / 2; y < H; y += g) for (let x = g / 2; x < W; x += g) seeds.push([x + (rnd() - 0.5) * g, y + (rnd() - 0.5) * g]);
    for (let i = seeds.length - 1; i > 0; i--) { const j = (rnd() * (i + 1)) | 0; [seeds[i], seeds[j]] = [seeds[j], seeds[i]]; }
    for (let y = 6; y < H; y += SEP * 2.2) seeds.unshift([-4, y]);
    active = []; phase = 'draw'; fade = 1;
    ctx.clearRect(0, 0, W, H);
  }
  function startLine() {
    while (seeds.length) {
      const [x, y] = seeds.shift();
      if (!free(x < 0 ? 0 : x, y, -1)) continue;
      const pal = PALETTE[dark ? 'dark' : 'light'];
      const width = pick(WEIGHTS), colour = width > 2 ? pick(pal.slice(1)) : pick(pal);
      return { id: lineId++, x, y, steps: 0, width, colour, dir: rnd() < 0.08 ? -1 : 1 };
    }
    return null;
  }
  function grow(l) {
    const a = angle(l.x, l.y) + (l.dir < 0 ? Math.PI : 0);
    const nx = l.x + Math.cos(a) * STEP, ny = l.y + Math.sin(a) * STEP;
    if (nx > W + 4 || ny < -4 || ny > H + 4 || nx < -6 || l.steps > MAX_STEPS || (nx >= 0 && !free(nx, ny, l.id))) return false;
    drawSeg(l, l.x, l.y, nx, ny);
    if (nx >= 0) mark(nx, ny, l.id);
    l.x = nx; l.y = ny; l.steps++;
    return true;
  }
  function drawSeg(l, x0, y0, x1, y1) {
    const taper = Math.min(1, l.steps / 10);              // lines start thin, like a pen landing
    if (l.width > 2) {                                    // bold strokes: sand-like grain (Hoff)
      ctx.fillStyle = l.colour;
      for (let k = 0; k < 7; k++) {
        const t = rnd(), off = (rnd() - 0.5) * l.width * taper * 1.6;
        const nxp = -(y1 - y0) / STEP, nyp = (x1 - x0) / STEP;
        ctx.globalAlpha = 0.28 + rnd() * 0.3;
        ctx.fillRect(x0 + (x1 - x0) * t + nxp * off, y0 + (y1 - y0) * t + nyp * off, 1, 1);
      }
      ctx.globalAlpha = 0.55; ctx.strokeStyle = l.colour; ctx.lineWidth = l.width * taper * 0.7;
    } else { ctx.globalAlpha = l.width < 1 ? 0.7 : 0.9; ctx.strokeStyle = l.colour; ctx.lineWidth = l.width * (0.4 + 0.6 * taper); }
    ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
    ctx.globalAlpha = 1;
  }

  /* ---------- the person and the poles ---------- */
  function moveWalker() {
    if (!walker) return;
    walker.t += 0.004;
    walker.x = W * (0.15 + 0.7 * ((Math.sin(walker.t * 0.9) + 1) / 2));
    walker.y = H * (0.5 + 0.32 * Math.sin(walker.t * 1.7 + 1));
  }
  function drawPoles() {
    for (const p of poles) {
      ctx.fillStyle = getComputedStyle(root).getPropertyValue('--paper').trim() || '#fff';
      ctx.beginPath(); ctx.arc(p.x, p.y, 9, 0, 6.283); ctx.fill();
      ctx.strokeStyle = dark ? '#A3C2B0' : '#4A6D5C'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(p.x, p.y, 8, 0, 6.283); ctx.stroke();
      ctx.fillStyle = dark ? '#ECE6D7' : '#23211D'; ctx.beginPath(); ctx.arc(p.x, p.y, 2.4, 0, 6.283); ctx.fill();
    }
  }

  /* ---------- the loop ---------- */
  function tick(now) {
    if (!pointer) moveWalker();
    if (phase === 'draw') {
      while (active.length < ACTIVE) { const l = startLine(); if (!l) break; active.push(l); }
      for (let s = 0; s < STEPS_PER_FRAME; s++) active = active.filter(grow);
      drawPoles();
      if (!active.length && !seeds.length) { phase = 'rest'; restUntil = now + 14000; }
    } else if (phase === 'rest') {
      if (now > restUntil) phase = 'fade';
    } else if (phase === 'fade') {                        // the paper slowly wipes clean
      ctx.globalCompositeOperation = 'destination-out'; ctx.fillStyle = 'rgba(0,0,0,0.06)'; ctx.fillRect(0, 0, W, H);
      ctx.globalCompositeOperation = 'source-over';
      fade -= 0.02; if (fade <= 0) newDrawing();
    }
  }
  function drawAll() { newDrawing(); let guard = 0; while (guard++ < 20000) { while (active.length < ACTIVE) { const l = startLine(); if (!l) break; active.push(l); } if (!active.length) break; active = active.filter(grow); } drawPoles(); }

  /* ---------- set up and the visitor ---------- */
  function setup() {
    const r = canvas.getBoundingClientRect();
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = r.width; H = r.height;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    dark = root.getAttribute('data-theme') === 'dark';
    walker = still.matches ? null : { x: W * 0.3, y: H * 0.5, t: 0 };
    poles = poles.filter((p) => p.x < W && p.y < H);
    if (still.matches) { if (!poles.length) poles.push({ x: W * 0.64, y: H * 0.5, dir: 1 }); drawAll(); } else newDrawing();
  }
  const local = (e) => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  canvas.addEventListener('pointermove', (e) => { pointer = local(e); start(); });
  canvas.addEventListener('pointerleave', () => { pointer = null; });
  canvas.addEventListener('pointerdown', (e) => {
    const p = local(e); poles.push({ ...p, dir: poles.length % 2 ? -1 : 1 }); if (poles.length > 3) poles.shift();
    if (still.matches) drawAll(); else if (phase !== 'draw') newDrawing();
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
