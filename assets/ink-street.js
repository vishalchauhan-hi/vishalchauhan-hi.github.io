/* ink-street.js — "Write it into the street": a word dropped like ink onto water, stirred by traffic.

   A real-time fluid simulation on the graphics card (WebGL2), drawn as ink on white paper:
   - Stable Fluids (Jos Stam, SIGGRAPH 1999): every frame the velocity of the water is carried along
     by itself (semi-Lagrangian advection), then made incompressible: its divergence is measured, a
     pressure field is solved with Jacobi iterations, and the pressure gradient is subtracted.
   - Vorticity confinement (Fedkiw, Stam & Jensen, SIGGRAPH 2001): the swirl that the numerical method
     would otherwise smear away is measured and pushed back in, so eddies stay crisp.
   - Ink on paper (Beer–Lambert law): the dye is stored as how much light each pigment absorbs, and
     the page shows paper × e^(−absorbance), so colours darken and mix like real ink, not like light.

   What it says: the word is the ink. Traffic passes along the street's lanes and its wake stirs the
   word into a marbled print, like Japanese suminagashi. Your mouse or finger is the person on foot:
   it stirs too, with its own colour. The word is a spring of ink: the letters keep giving back
   what the street carries away, so it is pulled into plumes but never erased. Type a word to drop it in.

   If the browser has no WebGL2 with float textures, it loads the plain-canvas flow drawing instead.
   With motion turned off, it runs the water for a few seconds and shows one still print. */
(function () {
  let canvas = document.querySelector('.shared-space canvas');
  if (!canvas) return;
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, preserveDrawingBuffer: true, premultipliedAlpha: false });
  if (!gl || !gl.getExtension('EXT_color_buffer_float')) {            // fallback: the canvas drawing
    if (gl) { const fresh = canvas.cloneNode(false); canvas.replaceWith(fresh); canvas = fresh; }   // a canvas keeps its first context type
    const s = document.createElement('script'); s.src = 'assets/shared-space.js'; s.defer = true; document.body.appendChild(s); return;
  }
  gl.getExtension('OES_texture_float_linear');
  const form = document.querySelector('.shared-space-form');
  const input = form && form.querySelector('input');
  const save = document.querySelector('.shared-space-save');
  const still = window.matchMedia('(prefers-reduced-motion: reduce)');
  const root = document.documentElement;

  const WORDS = ['after you', 'who goes first?', 'shared space', 'hello'];
  const INKS = ['#23211D', '#2E4A8C', '#4A6D5C', '#D9603B'];          // sumi, indigo, the site's green, coral
  const SIM = 160, DYE_DESKTOP = 1024, DYE_PHONE = 640;
  const PRESSURE_ITER = 22, CURL = 14, VEL_KEEP = 0.985, DYE_KEEP = 0.9975;

  /* ---------- shaders ---------- */
  const VERT = `#version 300 es
  in vec2 aPos; uniform vec2 texel; out vec2 vUv, vL, vR, vT, vB;
  void main(){ vUv=aPos*.5+.5; vL=vUv-vec2(texel.x,0.); vR=vUv+vec2(texel.x,0.); vT=vUv+vec2(0.,texel.y); vB=vUv-vec2(0.,texel.y); gl_Position=vec4(aPos,0.,1.); }`;
  const HEAD = `#version 300 es
  precision highp float; precision highp sampler2D; in vec2 vUv, vL, vR, vT, vB; out vec4 o;`;
  const FRAG = {
    splat: `${HEAD} uniform sampler2D uTarget; uniform float aspect, radius; uniform vec3 color; uniform vec2 point;
      void main(){ vec2 p=vUv-point; p.x*=aspect; o=vec4(texture(uTarget,vUv).xyz+exp(-dot(p,p)/radius)*color,1.); }`,
    word: `${HEAD} uniform sampler2D uTarget, uWord; uniform vec3 c0, c1, c2; uniform float amount, rate;
      void main(){ float m=texture(uWord,vUv).r; float t=vUv.x*2.;
        vec3 c = t<1. ? mix(c0,c1,smoothstep(0.,1.,t)) : mix(c1,c2,smoothstep(1.,2.,t));
        vec3 have=texture(uTarget,vUv).xyz, want=m*c*amount;
        o=vec4(have+max(want-have,0.)*rate,1.); }`,
    advect: `${HEAD} uniform sampler2D uVelocity, uSource; uniform vec2 velTexel; uniform float dt, keep;
      void main(){ vec2 c=vUv-dt*texture(uVelocity,vUv).xy*velTexel; o=vec4(keep*texture(uSource,c).xyz,1.); }`,
    divergence: `${HEAD} uniform sampler2D uVelocity;
      void main(){ float L=texture(uVelocity,vL).x, R=texture(uVelocity,vR).x, T=texture(uVelocity,vT).y, B=texture(uVelocity,vB).y; vec2 C=texture(uVelocity,vUv).xy;
        if(vL.x<0.)L=-C.x; if(vR.x>1.)R=-C.x; if(vT.y>1.)T=-C.y; if(vB.y<0.)B=-C.y; o=vec4(.5*(R-L+T-B),0.,0.,1.); }`,
    curl: `${HEAD} uniform sampler2D uVelocity;
      void main(){ float L=texture(uVelocity,vL).y, R=texture(uVelocity,vR).y, T=texture(uVelocity,vT).x, B=texture(uVelocity,vB).x; o=vec4(.5*(R-L-T+B),0.,0.,1.); }`,
    vorticity: `${HEAD} uniform sampler2D uVelocity, uCurl; uniform float curl, dt;
      void main(){ float L=texture(uCurl,vL).x, R=texture(uCurl,vR).x, T=texture(uCurl,vT).x, B=texture(uCurl,vB).x, C=texture(uCurl,vUv).x;
        vec2 f=.5*vec2(abs(T)-abs(B),abs(R)-abs(L)); f/=length(f)+1e-4; f*=curl*C; f.y*=-1.;
        o=vec4(clamp(texture(uVelocity,vUv).xy+f*dt,-1000.,1000.),0.,1.); }`,
    pressure: `${HEAD} uniform sampler2D uPressure, uDivergence;
      void main(){ float L=texture(uPressure,vL).x, R=texture(uPressure,vR).x, T=texture(uPressure,vT).x, B=texture(uPressure,vB).x;
        o=vec4((L+R+B+T-texture(uDivergence,vUv).x)*.25,0.,0.,1.); }`,
    gradient: `${HEAD} uniform sampler2D uPressure, uVelocity;
      void main(){ float L=texture(uPressure,vL).x, R=texture(uPressure,vR).x, T=texture(uPressure,vT).x, B=texture(uPressure,vB).x;
        o=vec4(texture(uVelocity,vUv).xy-vec2(R-L,T-B),0.,1.); }`,
    scale: `${HEAD} uniform sampler2D uTexture; uniform float value; void main(){ o=value*texture(uTexture,vUv); }`,
    display: `${HEAD} uniform sampler2D uDye; uniform vec3 paper; uniform float dark;
      float hash(vec2 p){ return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453); }
      void main(){ vec3 A=max(texture(uDye,vUv).rgb,0.); vec3 ink=exp(-A); vec3 col;
        if(dark<.5) col=paper*ink;
        else { float d=1.-dot(ink,vec3(1./3.)); vec3 h=ink/max(max(ink.r,max(ink.g,ink.b)),.02); h=mix(vec3(.93,.9,.84),h,.75); col=mix(paper,h,clamp(d*1.7,0.,1.)); }
        col+=(hash(gl_FragCoord.xy)-.5)*.018;            // a little paper grain
        o=vec4(col,1.); }`,
  };

  function compile(type, src) { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; }
  const vs = compile(gl.VERTEX_SHADER, VERT);
  const P = {};
  for (const k in FRAG) {
    const p = gl.createProgram(); gl.attachShader(p, vs); gl.attachShader(p, compile(gl.FRAGMENT_SHADER, FRAG[k]));
    gl.bindAttribLocation(p, 0, 'aPos'); gl.linkProgram(p);
    const u = {}; const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const name = gl.getActiveUniform(p, i).name; u[name] = gl.getUniformLocation(p, name); }
    P[k] = { p, u };
  }
  const quad = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0); gl.enableVertexAttribArray(0);

  /* ---------- render targets ---------- */
  function target(w, h, internal, format) {
    const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, gl.HALF_FLOAT, null);
    const fbo = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fbo); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.viewport(0, 0, w, h); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
    return { tex, fbo, w, h };
  }
  const double = (w, h, i, f) => { let a = target(w, h, i, f), b = target(w, h, i, f); return { get read() { return a; }, get write() { return b; }, swap() { [a, b] = [b, a]; }, w, h }; };

  let velocity, dye, pressure, divergence, curlT, wordTex, simW, simH, dyeW, dyeH, aspect = 1;
  function buildTargets() {
    aspect = canvas.width / canvas.height;
    simH = SIM; simW = Math.round(SIM * aspect);
    const D = canvas.clientWidth < 600 ? DYE_PHONE : DYE_DESKTOP; dyeW = D; dyeH = Math.round(D / aspect);
    velocity = double(simW, simH, gl.RG16F, gl.RG); pressure = double(simW, simH, gl.R16F, gl.RED);
    divergence = target(simW, simH, gl.R16F, gl.RED); curlT = target(simW, simH, gl.R16F, gl.RED);
    dye = double(dyeW, dyeH, gl.RGBA16F, gl.RGBA);
    wordTex = gl.createTexture();
  }

  function run(prog, out, texel, set) {
    gl.useProgram(prog.p); gl.uniform2f(prog.u.texel, texel[0], texel[1]);
    let unit = 0;
    for (const [name, v] of Object.entries(set)) {
      const loc = prog.u[name]; if (loc == null) continue;
      if (v && v.tex) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, v.tex); gl.uniform1i(loc, unit++); }
      else if (v instanceof WebGLTexture) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, v); gl.uniform1i(loc, unit++); }
      else if (typeof v === 'number') gl.uniform1f(loc, v);
      else if (v.length === 2) gl.uniform2f(loc, v[0], v[1]);
      else if (v.length === 3) gl.uniform3f(loc, v[0], v[1], v[2]);
    }
    if (out) { gl.bindFramebuffer(gl.FRAMEBUFFER, out.fbo); gl.viewport(0, 0, out.w, out.h); }
    else { gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, canvas.width, canvas.height); }
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
  const simTexel = () => [1 / simW, 1 / simH], dyeTexel = () => [1 / dyeW, 1 / dyeH];

  /* ---------- one step of Stable Fluids ---------- */
  function step(dt) {
    run(P.curl, curlT, simTexel(), { uVelocity: velocity.read });
    run(P.vorticity, velocity.write, simTexel(), { uVelocity: velocity.read, uCurl: curlT, curl: CURL, dt }); velocity.swap();
    run(P.divergence, divergence, simTexel(), { uVelocity: velocity.read });
    run(P.scale, pressure.write, simTexel(), { uTexture: pressure.read, value: 0.8 }); pressure.swap();
    for (let i = 0; i < PRESSURE_ITER; i++) { run(P.pressure, pressure.write, simTexel(), { uPressure: pressure.read, uDivergence: divergence }); pressure.swap(); }
    run(P.gradient, velocity.write, simTexel(), { uPressure: pressure.read, uVelocity: velocity.read }); velocity.swap();
    run(P.advect, velocity.write, simTexel(), { uVelocity: velocity.read, uSource: velocity.read, velTexel: simTexel(), dt, keep: VEL_KEEP }); velocity.swap();
    run(P.advect, dye.write, dyeTexel(), { uVelocity: velocity.read, uSource: dye.read, velTexel: simTexel(), dt, keep: DYE_KEEP }); dye.swap();
  }

  /* ---------- ink, stirring and the word ---------- */
  const absorb = (hex, k) => [1, 3, 5].map((o) => -Math.log(Math.max(parseInt(hex.substr(o, 2), 16) / 255, 0.03)) * k);
  function splat(x, y, dx, dy, ink, inkAmount, radius) {
    run(P.splat, velocity.write, simTexel(), { uTarget: velocity.read, aspect, point: [x, y], color: [dx, dy, 0], radius }); velocity.swap();
    if (inkAmount > 0) { run(P.splat, dye.write, dyeTexel(), { uTarget: dye.read, aspect, point: [x, y], color: absorb(ink, inkAmount), radius: radius * 0.6 }); dye.swap(); }
  }
  let word = WORDS[0], wordIdx = 0, typed = false, lastDrop = 0;
  function dropWord(w) {
    const c = document.createElement('canvas'); c.width = dyeW; c.height = dyeH; const x = c.getContext('2d');
    let size = dyeH * 0.42; const font = (s) => `900 ${s}px "Arial Black", "Helvetica Neue", system-ui, sans-serif`;
    x.font = font(size); const mw = x.measureText(w).width; if (mw > dyeW * 0.86) size *= dyeW * 0.86 / mw;
    x.font = font(size); x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillStyle = '#fff'; x.fillText(w, dyeW / 2, dyeH * 0.52);
    gl.bindTexture(gl.TEXTURE_2D, wordTex); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    // the word's colour runs across it, indigo to green to coral, picked fresh each time
    wordInks = [INKS[1], INKS[2], INKS[3]].sort(() => Math.random() - 0.5).map((h) => absorb(h, 1));
    bleed(1);
    lastDrop = performance.now();
  }
  // the word is a spring of ink: whatever the street carries away, the letters slowly give back
  let wordInks = null;
  function bleed(rate) {
    if (!wordInks) return;
    run(P.word, dye.write, dyeTexel(), { uTarget: dye.read, uWord: wordTex, c0: wordInks[0], c1: wordInks[1], c2: wordInks[2], amount: 1.35, rate }); dye.swap();
  }

  // traffic: a car passes along one of three lanes; its wake is what stirs the word
  const cars = [];
  function traffic(dt) {
    if (cars.length < 2 && Math.random() < 0.01) {
      const dir = Math.random() < 0.5 ? 1 : -1, lane = [0.3, 0.5, 0.7][(Math.random() * 3) | 0] + (Math.random() - 0.5) * 0.06;
      cars.push({ x: dir > 0 ? -0.05 : 1.05, y: lane, dir, v: 0.12 + Math.random() * 0.1, wob: Math.random() * 6 });
    }
    for (let i = cars.length - 1; i >= 0; i--) {
      const c = cars[i]; c.x += c.dir * c.v * dt; c.wob += dt * 3;
      splat(c.x, c.y + Math.sin(c.wob) * 0.01, c.dir * 46 * c.v, Math.sin(c.wob) * 2.4, INKS[0], 0.004, 0.0007);
      if (c.x < -0.1 || c.x > 1.1) cars.splice(i, 1);
    }
  }

  // the person on foot: stirring with the pointer, leaving a little of its own colour
  let pointer = null, inkTurn = 0;
  const pos = (e) => { const r = canvas.getBoundingClientRect(); return { x: (e.clientX - r.left) / r.width, y: 1 - (e.clientY - r.top) / r.height }; };
  canvas.addEventListener('pointerdown', (e) => { pointer = pos(e); pointer.down = true; inkTurn = (inkTurn + 1) % 3; start(); });
  canvas.addEventListener('pointermove', (e) => {
    const p = pos(e);
    if (pointer) {
      const dx = p.x - pointer.x, dy = p.y - pointer.y;
      if (Math.abs(dx) + Math.abs(dy) > 0.0005) splat(p.x, p.y, dx * 1500, dy * 1500, INKS[1 + inkTurn], pointer.down ? 0.06 : 0.018, 0.0016);
    }
    pointer = { x: p.x, y: p.y, down: pointer && pointer.down }; start();
  });
  canvas.addEventListener('pointerup', () => { if (pointer) pointer.down = false; });
  canvas.addEventListener('pointerleave', () => { pointer = null; });

  /* ---------- draw ---------- */
  let dark = false, paper = [1, 1, 1];
  function theme() {
    dark = root.getAttribute('data-theme') === 'dark';
    const m = getComputedStyle(root).getPropertyValue('--paper').trim().match(/^#?([0-9a-f]{6})$/i);
    paper = m ? [0, 2, 4].map((o) => parseInt(m[1].substr(o, 2), 16) / 255) : (dark ? [0.08, 0.07, 0.055] : [1, 1, 1]);
  }
  function display() { run(P.display, null, dyeTexel(), { uDye: dye.read, paper, dark: dark ? 1 : 0 }); }

  /* ---------- the loop ---------- */
  let running = false, visible = false, raf = 0, last = 0;
  function loop(now) {
    const dt = Math.min(0.033, (now - (last || now)) / 1000) || 0.016; last = now;
    traffic(dt); step(dt); bleed(0.05); display();
    if (now - lastDrop > 26000 && !typed) { word = WORDS[(wordIdx = (wordIdx + 1) % WORDS.length)]; dropWord(word); }
    if (save) save.hidden = false;
    raf = running ? requestAnimationFrame(loop) : 0;
  }
  function start() { if (!still.matches && visible && !document.hidden && !running) { running = true; last = 0; raf = requestAnimationFrame(loop); } }
  function stop() { running = false; cancelAnimationFrame(raf); }
  function stillPrint() {                                       // motion off: let the water move for a while, then show one print
    dropWord(word); cars.push({ x: -0.05, y: 0.46, dir: 1, v: 0.22, wob: 0 }, { x: 1.05, y: 0.6, dir: -1, v: 0.18, wob: 2 });
    for (let i = 0; i < 150; i++) { traffic(0.016); step(0.016); bleed(0.05); }
    bleed(0.7);                                              // the print keeps the word readable
    display(); if (save) save.hidden = false;
  }

  function setup() {
    const r = canvas.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(r.width * dpr); canvas.height = Math.round(r.height * dpr);
    theme(); buildTargets(); cars.length = 0;
    if (still.matches) stillPrint(); else { dropWord(word); display(); }
  }
  if (form) form.addEventListener('submit', (e) => {
    e.preventDefault(); const v = (input.value || '').trim().slice(0, 18); if (!v) return;
    word = v; typed = true;
    // a new word clears the water and is dropped onto fresh paper
    run(P.scale, dye.write, dyeTexel(), { uTexture: dye.read, value: 0 }); dye.swap();
    run(P.scale, velocity.write, simTexel(), { uTexture: velocity.read, value: 0 }); velocity.swap();
    if (still.matches) stillPrint(); else { dropWord(word); display(); start(); }
  });
  if (save) save.addEventListener('click', () => {
    display();
    const a = document.createElement('a'); a.download = 'street-' + word.replace(/[^a-z0-9]+/gi, '-').toLowerCase() + '.png'; a.href = canvas.toDataURL('image/png'); a.click();
  });

  new IntersectionObserver((es) => { visible = es[0].isIntersecting; visible ? start() : stop(); }).observe(canvas);
  document.addEventListener('visibilitychange', () => (document.hidden ? stop() : start()));
  still.addEventListener('change', () => { stop(); setup(); start(); });
  new MutationObserver(() => { theme(); display(); }).observe(root, { attributes: true, attributeFilter: ['data-theme'] });
  let rw = 0; new ResizeObserver((es) => { const w = es[0].contentRect.width; if (Math.abs(w - rw) > 2) { rw = w; stop(); setup(); start(); } }).observe(canvas);
})();
