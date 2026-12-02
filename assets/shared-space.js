/* shared-space.js — "Who goes first?": a shared street that organises itself.

   Algorithm 1 — Physarum transport network (Jeff Jones, "Characteristics of Pattern Formation and
   Evolution in Approximations of Physarum Transport Networks", Artificial Life 16(2), 2010), with
   three species as in multi-species slime-mould art. Thousands of tiny agents each sense the trail
   ahead at three points, turn toward the strongest, step, and leave trail behind. The trail spreads
   and fades. Out of that, lanes grow by themselves.
     Three kinds of road users (cars, delivery robots, cyclists): each follows its own kind's trail
     and avoids the other two, so they share the street by finding their own lanes.
   Algorithm 2 — steering away from a person (Craig Reynolds, "Steering Behaviors for Autonomous
   Characters", GDC 1999; The Nature of Code, ch. 5). The visitor is the person on foot: around the
   pointer every agent senses a strong "personal space" field and turns away, so the flows open a gap
   wherever you walk. A tap places a smart pole, a ring of shared signal all three kinds are drawn
   to, so the flows gather and circle around it.

   Drawn as coloured ink on the site's white paper (light on dark in night mode). Plain canvas, no
   libraries. Pauses off screen. With motion turned off it grows for a while, then shows one still picture. */
(function () {
  const canvas = document.querySelector('.shared-space canvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const still = window.matchMedia('(prefers-reduced-motion: reduce)');
  const root = document.documentElement;

  const KINDS = [
    { name: 'cars',     light: [222, 92, 58],  dark: [255, 138, 104] },   // coral
    { name: 'robots',   light: [24, 148, 136], dark: [86, 222, 200] },    // teal
    { name: 'cyclists', light: [104, 78, 196], dark: [170, 146, 255] },   // violet
  ];
  const CELL = 2;                                         // one trail cell is 2 x 2 CSS pixels
  const SENSE_ANGLE = 0.785, TURN = 0.785, SENSE_DIST = 12, STEP = 1.0, DEPOSIT = 5, DECAY = 0.9;   // Jones's 45 degree sensors
  const PERSONAL_R = 24;                                  // personal space, in cells (about 48 px)

  let gw = 0, gh = 0, trail, tmp, person, signal, agents, occ, n = 0;
  let img, off, octx, dark = false, paperRGB = [255, 255, 255];
  let pointer = null, pointerCell = null, poles = [], walker = { x: 0, y: 0, a: 0 };
  let running = false, visible = false, raf = 0, frame = 0;

  /* ---------- set up ---------- */
  function setup() {
    const r = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(r.width * dpr); canvas.height = Math.round(r.height * dpr);
    gw = Math.max(40, Math.round(r.width / CELL)); gh = Math.max(30, Math.round(r.height / CELL));
    trail = [0, 1, 2].map(() => new Float32Array(gw * gh));
    tmp = new Float32Array(gw * gh); person = new Float32Array(gw * gh); signal = new Float32Array(gw * gh);
    n = Math.round(gw * gh * 0.14);                       // about one agent per 7 cells
    agents = new Float32Array(n * 4);                     // x, y, heading, kind
    occ = new Uint8Array(gw * gh);                        // Jones: only one agent per cell
    for (let i = 0; i < n; i++) {
      const k = i % 3, a = Math.random() * 6.283, rad = Math.random() * gh * 0.35;
      agents[i * 4] = gw * (0.2 + 0.3 * k) + Math.cos(a) * rad * 1.4; agents[i * 4 + 1] = gh * 0.5 + Math.sin(a) * rad;
      agents[i * 4 + 2] = Math.random() * 6.283; agents[i * 4 + 3] = k;
      agents[i * 4] = ((agents[i * 4] % gw) + gw) % gw; agents[i * 4 + 1] = ((agents[i * 4 + 1] % gh) + gh) % gh;
      occ[(agents[i * 4 + 1] | 0) * gw + (agents[i * 4] | 0)] = 1;
    }
    off = document.createElement('canvas'); off.width = gw; off.height = gh;
    octx = off.getContext('2d'); img = octx.createImageData(gw, gh);
    walker = { x: -10, y: gh * 0.55, a: 0 };
    poles = poles.filter((p) => p.x < gw && p.y < gh);
    theme();
    if (still.matches) settle(); else { for (let i = 0; i < 160; i++) step(); render(); }
  }
  function theme() {
    dark = root.getAttribute('data-theme') === 'dark';
    const m = (getComputedStyle(root).getPropertyValue('--paper').trim()).match(/^#?([0-9a-f]{6})$/i);
    paperRGB = m ? [0, 2, 4].map((o) => parseInt(m[1].substr(o, 2), 16)) : (dark ? [21, 18, 14] : [255, 255, 255]);
  }

  /* ---------- one step: sense, turn, move, deposit (Jones 2010) ---------- */
  const at = (f, x, y) => { x |= 0; y |= 0; if (x < 0) x += gw; else if (x >= gw) x -= gw; if (y < 0) y += gh; else if (y >= gh) y -= gh; return f[y * gw + x]; };
  function sense(k, x, y) {
    // own kind pulls, the other two push a little, the person pushes a lot, a pole pulls everyone
    return at(trail[k], x, y) - 0.22 * (at(trail[(k + 1) % 3], x, y) + at(trail[(k + 2) % 3], x, y))
         - 9 * at(person, x, y) + 1.4 * at(signal, x, y);
  }
  function step() {
    frame++;
    stamp();
    for (let i = 0; i < n; i++) {
      const o = i * 4; let x = agents[o], y = agents[o + 1], h = agents[o + 2]; const k = agents[o + 3];
      const F = sense(k, x + Math.cos(h) * SENSE_DIST, y + Math.sin(h) * SENSE_DIST);
      const L = sense(k, x + Math.cos(h - SENSE_ANGLE) * SENSE_DIST, y + Math.sin(h - SENSE_ANGLE) * SENSE_DIST);
      const R = sense(k, x + Math.cos(h + SENSE_ANGLE) * SENSE_DIST, y + Math.sin(h + SENSE_ANGLE) * SENSE_DIST);
      if (F > L && F > R) { /* keep going */ }
      else if (F < L && F < R) h += (Math.random() < 0.5 ? -1 : 1) * TURN;
      else if (L > R) h -= TURN; else if (R > L) h += TURN;
      // Reynolds: inside someone's personal space, steer straight away from them
      if (pointerCell && at(person, x, y) > 0.05) {
        let d = Math.atan2(y - pointerCell.y, x - pointerCell.x) - h; d = Math.atan2(Math.sin(d), Math.cos(d)); h += d * 0.35;
      }
      h += (Math.random() - 0.5) * 0.12;                 // a little wobble keeps the network alive
      let nx = x + Math.cos(h) * STEP, ny = y + Math.sin(h) * STEP;
      if (nx < 0) nx += gw; else if (nx >= gw) nx -= gw;
      if (ny < 0) ny += gh; else if (ny >= gh) ny -= gh;
      const from = (y | 0) * gw + (x | 0), to = (ny | 0) * gw + (nx | 0);
      if (to !== from && occ[to]) { agents[o + 2] = Math.random() * 6.283; continue; }   // blocked: stay, face somewhere new
      occ[from] = 0; occ[to] = 1;
      agents[o] = nx; agents[o + 1] = ny; agents[o + 2] = h;
      trail[k][to] += DEPOSIT;
    }
    for (const f of trail) spread(f);
    for (let i = 0; i < person.length; i++) person[i] *= 0.8;
  }
  function spread(f) {                                    // 3 x 3 blur and fade: "diffuse and decay"
    for (let y = 0; y < gh; y++) {
      const up = ((y - 1 + gh) % gh) * gw, me = y * gw, dn = ((y + 1) % gh) * gw;
      for (let x = 0; x < gw; x++) {
        const l = x ? x - 1 : gw - 1, r = x < gw - 1 ? x + 1 : 0;
        tmp[me + x] = (f[up + l] + f[up + x] + f[up + r] + f[me + l] + f[me + x] + f[me + r] + f[dn + l] + f[dn + x] + f[dn + r]) * (DECAY / 9);
      }
    }
    f.set(tmp);
  }

  /* ---------- the person and the poles write into their own fields ---------- */
  function stamp() {
    pointerCell = pointer || wander();
    disc(person, pointerCell.x, pointerCell.y, PERSONAL_R);
    signal.fill(0);
    for (const p of poles) ring(signal, p.x, p.y, 16, 2.2);
  }
  function disc(f, cx, cy, r) {
    for (let y = Math.max(0, (cy - r) | 0); y <= Math.min(gh - 1, (cy + r) | 0); y++)
      for (let x = Math.max(0, (cx - r) | 0); x <= Math.min(gw - 1, (cx + r) | 0); x++) {
        const d = Math.hypot(x - cx, y - cy); if (d <= r) f[y * gw + x] = Math.max(f[y * gw + x], 1 - (d / r) ** 3);
      }
  }
  function ring(f, cx, cy, r, v) {
    for (let a = 0; a < 6.283; a += 0.05) {
      const x = Math.round(cx + Math.cos(a) * r), y = Math.round(cy + Math.sin(a) * r);
      if (x >= 0 && x < gw && y >= 0 && y < gh) f[y * gw + x] = v;
    }
  }
  function wander() {                                     // when nobody is here, someone still crosses
    walker.a += Math.sin(frame * 0.013) * 0.02;
    walker.x += 0.22; walker.y += Math.sin(walker.a) * 0.12;
    if (walker.x > gw + 10) { walker.x = -10; walker.y = gh * (0.3 + Math.random() * 0.4); }
    return walker;
  }

  /* ---------- draw: the three trail fields as ink on paper ---------- */
  function render() {
    const d = img.data, cols = KINDS.map((k) => (dark ? k.dark : k.light)), [pr, pg, pb] = paperRGB;
    for (let i = 0, j = 0; i < gw * gh; i++, j += 4) {
      let r = pr, g = pg, b = pb;
      for (let k = 0; k < 3; k++) {
        const v = trail[k][i]; if (v < 0.02) continue;
        const a = 0.96 * (1 - Math.exp(-v * 0.075));                // dense lanes are rich, thin ones pale
        r += (cols[k][0] - r) * a; g += (cols[k][1] - g) * a; b += (cols[k][2] - b) * a;
      }
      const s = signal[i];
      if (s > 0) { const a = Math.min(1, s * 0.45); r += ((dark ? 120 : 30) - r) * a; g += ((dark ? 230 : 140) - g) * a; b += ((dark ? 150 : 80) - b) * a; }
      d[j] = r; d[j + 1] = g; d[j + 2] = b; d[j + 3] = 255;
    }
    octx.putImageData(img, 0, 0);
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(off, 0, 0, canvas.width, canvas.height);
    if (pointerCell) {                                    // the person: a small mark at the centre of the clearing
      const sx = canvas.width / gw, x = pointerCell.x * sx, y = pointerCell.y * (canvas.height / gh), u = sx / CELL;
      ctx.strokeStyle = dark ? 'rgba(236,230,215,.55)' : 'rgba(26,25,22,.4)'; ctx.lineWidth = 1.2 * u;
      ctx.beginPath(); ctx.arc(x, y, 5 * u, 0, 6.283); ctx.stroke();
      ctx.fillStyle = dark ? 'rgba(236,230,215,.8)' : 'rgba(26,25,22,.65)';
      ctx.beginPath(); ctx.arc(x, y, 1.8 * u, 0, 6.283); ctx.fill();
    }
  }

  /* ---------- the visitor ---------- */
  const cell = (e) => { const r = canvas.getBoundingClientRect(); return { x: (e.clientX - r.left) / r.width * gw, y: (e.clientY - r.top) / r.height * gh }; };
  canvas.addEventListener('pointermove', (e) => { pointer = cell(e); start(); });
  canvas.addEventListener('pointerleave', () => { pointer = null; });
  canvas.addEventListener('pointerdown', (e) => {
    poles.push(cell(e)); if (poles.length > 3) poles.shift();
    if (still.matches) settle(); else start();
  });

  /* ---------- run only while it can be seen ---------- */
  function loop() { step(); step(); render(); raf = running ? requestAnimationFrame(loop) : 0; }
  function settle() {
    pointer = null; if (!poles.length) poles.push({ x: gw * 0.66, y: gh * 0.5 });
    for (let i = 0; i < 420; i++) step();
    render();
  }
  function start() { if (!still.matches && visible && !document.hidden && !running) { running = true; raf = requestAnimationFrame(loop); } }
  function stop() { running = false; cancelAnimationFrame(raf); }
  new IntersectionObserver((es) => { visible = es[0].isIntersecting; visible ? start() : stop(); }).observe(canvas);
  document.addEventListener('visibilitychange', () => (document.hidden ? stop() : start()));
  still.addEventListener('change', () => { stop(); setup(); start(); });
  new MutationObserver(() => { theme(); render(); }).observe(root, { attributes: true, attributeFilter: ['data-theme'] });
  let rw = 0; new ResizeObserver((es) => { const w = es[0].contentRect.width; if (Math.abs(w - rw) > 2) { rw = w; stop(); setup(); start(); } }).observe(canvas);
})();
