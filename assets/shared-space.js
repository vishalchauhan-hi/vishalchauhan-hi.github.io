/* shared-space.js — "Who goes first?": a small living painting of a shared space, seen from above.
   Each vehicle and delivery robot draws a coloured line of where it means to go. The visitor is the
   pedestrian: their footsteps are left on the ground, and anything that comes close slows, turns aside
   and shows a green light, the way an eHMI says "after you". A tap places a smart pole; traffic
   learns to circle around it, and the lines turn into rings.
   Plain canvas, no libraries. Pauses off screen; draws one still picture when motion is turned off. */
(function () {
  const canvas = document.querySelector('.shared-space canvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const still = window.matchMedia('(prefers-reduced-motion: reduce)');
  const root = document.documentElement;

  const HUES = [208, 14, 40, 268, 176];          // blue, coral, amber, violet, teal: one per vehicle
  const GO = 146;                                // the green "after you" light
  const PERSONAL = 78;                           // how close is too close to a person, in px
  let W = 0, H = 0, dpr = 1, paper = '#fff', ink = '#1A1916', dark = false;
  let agents = [], poles = [], walker, pointer = null, lastStep = null, stepSide = 1;
  let running = false, visible = false, raf = 0, frame = 0;

  /* ---------- set up ---------- */
  function colours() {
    const cs = getComputedStyle(root);
    paper = cs.getPropertyValue('--paper').trim() || '#fff';
    ink = cs.getPropertyValue('--ink').trim() || '#1A1916';
    dark = root.getAttribute('data-theme') === 'dark';
  }
  function resize() {
    const r = canvas.getBoundingClientRect();
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = r.width; H = r.height;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    colours();
    const n = Math.max(6, Math.round(W * H / 26000));
    agents = Array.from({ length: n }, (_, i) => agent(i));
    walker = { x: W * 0.2, y: H * 0.5, a: 0 };
    poles = poles.filter((p) => p.x < W && p.y < H);
    if (still.matches) paintStill(); else if (!running) drawOnce();
  }
  function agent(i) {
    const robot = i % 3 === 2;
    return {
      x: Math.random() * W, y: Math.random() * H, a: Math.random() * 6.283,
      v: robot ? 0.9 : 1.6, vNow: 0, robot, hue: HUES[i % HUES.length],
      seed: Math.random() * 1000, yieldT: 0, trail: [],
    };
  }
  function clear() { ctx.clearRect(0, 0, W, H); }
  const TRAIL = 150;                               // how many steps of each line stay on the ground
  let steps = [];                                  // footprints: {x, y, a, age}

  /* ---------- one step of the world ---------- */
  function step() {
    frame++;

    const person = pointer || wander();
    footsteps(person);

    for (const g of agents) {
      // drift: each one has its own slow, smooth wish to turn
      let turn = Math.sin(frame * 0.012 + g.seed) * 0.018 + Math.sin(frame * 0.031 + g.seed * 2) * 0.01;
      let speed = g.v;
      // the person: slow down, turn away, show the green light
      const dx = g.x - person.x, dy = g.y - person.y, d = Math.hypot(dx, dy);
      if (d < PERSONAL * 1.6) {
        const away = Math.atan2(dy, dx);
        turn += angleTo(g.a, away) * 0.09 * (1 - d / (PERSONAL * 1.6));
        speed *= Math.max(0.18, d / (PERSONAL * 1.6));
        g.yieldT = Math.min(1, g.yieldT + 0.08);
      } else g.yieldT = Math.max(0, g.yieldT - 0.02);
      // smart poles: traffic swings round them in an orbit
      for (const p of poles) {
        const ex = g.x - p.x, ey = g.y - p.y, e = Math.hypot(ex, ey);
        if (e < 150) {
          const tangent = Math.atan2(ey, ex) + (p.dir * Math.PI) / 2;
          const pull = (e - 62) / 150;                                     // settle at about 62 px out
          turn += angleTo(g.a, tangent - pull * p.dir) * 0.07 * (1 - e / 150);
          p.busy = Math.min(1, p.busy + 0.02);
        }
      }
      g.a += turn;
      g.vNow += (speed - g.vNow) * 0.08;
      g.x += Math.cos(g.a) * g.vNow; g.y += Math.sin(g.a) * g.vNow;
      // leave on one side, come back on the other; a break in the line marks the jump
      let wrapped = false;
      if (g.x < -10) { g.x = W + 10; wrapped = true; } else if (g.x > W + 10) { g.x = -10; wrapped = true; }
      if (g.y < -10) { g.y = H + 10; wrapped = true; } else if (g.y > H + 10) { g.y = -10; wrapped = true; }
      g.trail.push(wrapped ? null : { x: g.x, y: g.y, y2: g.yieldT });
      if (g.trail.length > TRAIL) g.trail.shift();
    }
    for (const p of poles) p.busy = Math.max(0, p.busy - 0.01);
    for (const f of steps) f.age++;
    steps = steps.filter((f) => f.age < 900);
  }
  function render() {
    clear();
    for (const f of steps) footprint(f);
    for (const g of agents) ribbon(g);
    for (const p of poles) drawPole(p);
  }
  const angleTo = (a, b) => { let d = (b - a) % 6.283; if (d > 3.1416) d -= 6.283; if (d < -3.1416) d += 6.283; return d; };

  /* ---------- drawing ---------- */
  function ribbon(g) {
    const t = g.trail, n = t.length, sat = dark ? 72 : 66, lum = dark ? 62 : 52;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (let k = 1; k < n; k++) {
      const a = t[k - 1], b = t[k]; if (!a || !b) continue;
      const life = k / n;                                   // 0 = oldest, 1 = the vehicle itself
      const h = g.hue + (GO - g.hue) * b.y2 * 0.9;          // the line turns green where it gave way
      ctx.strokeStyle = `hsla(${h},${sat}%,${lum}%,${life * life * (dark ? 0.9 : 0.8)})`;
      ctx.lineWidth = (g.robot ? 1.4 : 2.2) + (g.robot ? 1.2 : 2.6) * life;
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    }
    const head = t[n - 1]; if (!head) return;
    if (g.yieldT > 0.2) {                                   // the "after you" light
      ctx.fillStyle = `hsla(${GO},80%,${dark ? 62 : 46}%,${0.22 * g.yieldT})`;
      ctx.beginPath(); ctx.arc(head.x, head.y, 7 + 7 * g.yieldT, 0, 6.283); ctx.fill();
    }
    ctx.fillStyle = `hsl(${g.hue + (GO - g.hue) * g.yieldT},${sat}%,${lum - 8}%)`;
    ctx.beginPath(); ctx.arc(head.x, head.y, g.robot ? 2.6 : 3.8, 0, 6.283); ctx.fill();
  }
  function footsteps(p) {
    if (!lastStep) { lastStep = { x: p.x, y: p.y }; return; }
    const d = Math.hypot(p.x - lastStep.x, p.y - lastStep.y);
    if (d < 20) return;
    const a = Math.atan2(p.y - lastStep.y, p.x - lastStep.x), side = (stepSide = -stepSide) * 5.5;
    steps.push({ x: p.x + Math.cos(a + Math.PI / 2) * side, y: p.y + Math.sin(a + Math.PI / 2) * side, a, age: 0 });
    lastStep = { x: p.x, y: p.y };
  }
  function footprint(f) {
    ctx.save(); ctx.translate(f.x, f.y); ctx.rotate(f.a);
    ctx.fillStyle = ink; ctx.globalAlpha = (dark ? 0.7 : 0.55) * (1 - f.age / 900);
    ctx.beginPath(); ctx.ellipse(1, 0, 4.6, 2.5, 0, 0, 6.283); ctx.fill();               // sole
    ctx.beginPath(); ctx.ellipse(-5.4, 0, 2, 1.9, 0, 0, 6.283); ctx.fill();              // heel
    ctx.restore(); ctx.globalAlpha = 1;
  }
  function drawPole(p) {
    const h = GO + (40 - GO) * p.busy;                     // green when the way is clear, amber when traffic is near
    ctx.fillStyle = `hsla(${h},75%,55%,${0.12 + 0.1 * Math.sin(frame / 20)})`; ctx.beginPath(); ctx.arc(p.x, p.y, 20, 0, 6.283); ctx.fill();
    ctx.fillStyle = paper; ctx.beginPath(); ctx.arc(p.x, p.y, 9, 0, 6.283); ctx.fill();
    ctx.strokeStyle = `hsla(${h},75%,${dark ? 62 : 44}%,0.95)`; ctx.lineWidth = 2.4;
    ctx.beginPath(); ctx.arc(p.x, p.y, 8, 0, 6.283); ctx.stroke();
    ctx.fillStyle = ink; ctx.beginPath(); ctx.arc(p.x, p.y, 2.4, 0, 6.283); ctx.fill();
  }

  /* ---------- when nobody is here, someone still crosses ---------- */
  function wander() {
    walker.a += Math.sin(frame * 0.01) * 0.02;
    walker.x += Math.cos(walker.a) * 0.55; walker.y += Math.sin(walker.a * 0.7) * 0.25;
    if (walker.x > W + 20) { walker.x = -20; walker.y = H * (0.3 + Math.random() * 0.4); lastStep = null; }
    if (walker.y < 20 || walker.y > H - 20) walker.a = -walker.a;
    return walker;
  }

  /* ---------- the visitor ---------- */
  const local = (e) => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  canvas.addEventListener('pointermove', (e) => { if (!pointer) lastStep = null; pointer = local(e); start(); });
  canvas.addEventListener('pointerleave', () => { pointer = null; lastStep = null; });
  canvas.addEventListener('pointerdown', (e) => {
    const p = local(e);
    poles.push({ x: p.x, y: p.y, dir: poles.length % 2 ? -1 : 1, busy: 0 });
    if (poles.length > 3) poles.shift();
    if (still.matches) paintStill(); else start();
  });

  /* ---------- run only while it can be seen ---------- */
  function loop() { step(); step(); render(); raf = running ? requestAnimationFrame(loop) : 0; }
  function drawOnce() { for (let i = 0; i < 200; i++) step(); render(); }
  function paintStill() {                                // motion off: settle the scene, then show it once
    clear(); pointer = null;
    if (!poles.length) poles.push({ x: W * 0.62, y: H * 0.5, dir: 1, busy: 0 });
    for (let i = 0; i < 400; i++) step();
    render();
  }
  function start() { if (!still.matches && visible && !document.hidden && !running) { running = true; raf = requestAnimationFrame(loop); } }
  function stop() { running = false; cancelAnimationFrame(raf); }
  new IntersectionObserver((es) => { visible = es[0].isIntersecting; visible ? start() : stop(); }).observe(canvas);
  document.addEventListener('visibilitychange', () => (document.hidden ? stop() : start()));
  still.addEventListener('change', () => { stop(); resize(); start(); });
  new MutationObserver(() => { colours(); render(); }).observe(root, { attributes: true, attributeFilter: ['data-theme'] });
  let rw = 0; new ResizeObserver((es) => { const w = es[0].contentRect.width; if (Math.abs(w - rw) > 2) { rw = w; resize(); } }).observe(canvas);
})();
