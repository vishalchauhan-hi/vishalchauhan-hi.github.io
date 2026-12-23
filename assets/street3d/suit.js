// suit.js: the flight suit of the flying person. A thin ribbed undersuit, ceramic plates that follow the body,
// a helmet with a sliding visor, wings that fold, and jets in the back and behind the shins.
// The shapes are in models/flightsuit.glb, already fitted to the skeleton of red.glb.
import * as T from './three.bundle.js';
const v3 = (a) => new T.Vector3(...a), flip = (a) => [-a[0], a[1], a[2]];

/* the undersuit: ribs where the body bends, a fine knit everywhere else */
const cloth = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0.05 });
cloth.onBeforeCompile = (h) => {
  h.vertexShader = h.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 uv1; varying vec2 vRib; varying vec3 vKnit;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvRib = uv1; vKnit = (bindMatrix * vec4(position, 1.)).xyz;');
  h.fragmentShader = h.fragmentShader.replace('#include <common>', `#include <common>
    varying vec2 vRib; varying vec3 vKnit;
    float knit() { float near = smoothstep(9., 2., vViewPosition.z), r = vRib.x * 6.2832 / .0125; return clamp(vRib.y, 0., 1.) * .0016 * pow(abs(sin(r * .5)), .6) * smoothstep(1.6, .5, fwidth(r)) + near * .00022 * sin(vKnit.x * 1500.) * sin(vKnit.y * 1500.) * smoothstep(1.6, .4, fwidth(vKnit.y * 1500.)); }`)
    .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
    { vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition), a = cross(sy, normal), b = cross(normal, sx); float k = knit(), det = dot(sx, a); vec3 g = sign(det) * (dFdx(k) * a + dFdy(k) * b); normal = normalize(abs(det) * normal - g); }`)
    .replace('#include <color_fragment>', '#include <color_fragment>\n{ float r = vRib.x * 6.2832 / .0125; diffuseColor.rgb *= 1. - .45 * clamp(vRib.y, 0., 1.) * (1. - pow(abs(sin(r * .5)), .5)) * smoothstep(1.6, .5, fwidth(r)); }');
};
const MAT = {
  cloth, shell: new T.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.36, clearcoat: 0.9, clearcoatRoughness: 0.12 }), lit: new T.MeshBasicMaterial({ vertexColors: true, color: new T.Color(2.2, 2.2, 2.2) }),
  visor: new T.MeshPhysicalMaterial({ color: 0x120d0a, metalness: 0.35, roughness: 0.05, ior: 2.2, clearcoat: 1, clearcoatRoughness: 0.02 }),
};
const flame = () => new T.ShaderMaterial({ transparent: true, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide, uniforms: { t: { value: 0 }, k: { value: 1 } },
  vertexShader: 'varying float y; varying float e; void main() { y = uv.y; vec4 p = modelViewMatrix * vec4(position, 1.); e = abs(dot(normalize(normalMatrix * normal), normalize(-p.xyz))); gl_Position = projectionMatrix * p; }',
  fragmentShader: 'varying float y; varying float e; uniform float t, k; void main() { float f = .82 + .18 * sin(t * 53. - y * 30.), d = .75 + .5 * pow(.5 + .5 * cos(y * 34.), 3.); vec3 c = mix(vec3(3., 2.7, 2.4), vec3(2.6, .8, .16), smoothstep(.0, .55, y)); gl_FragColor = vec4(c * pow(1. - y, 1.9) * f * d * smoothstep(.0, .85, e) * k, 1.); }' });

export function wear(person, B, gltf) {
  let body; const faces = []; person.traverse((m) => { if (!m.isMesh) return; if (m.material.name === 'body') { body = m; m.visible = false; } if (m.material.name === 'opacity') m.visible = false; if (m.material.name === 'head') { m.receiveShadow = true; if (m.morphTargetInfluences) { m.morphTargetInfluences = m.morphTargetInfluences.slice(); faces.push(m); } } });
  const X = gltf.scene.userData, A = new T.Matrix4().fromArray(X.A).premultiply(body.bindMatrix), shape = {}; gltf.scene.updateMatrixWorld(true); gltf.scene.traverse((m) => { if (m.isMesh) (shape[m.parent.name in { suit: 1, visor: 1, wing: 1 } ? m.parent.name : m.name] ||= []).push(m); });
  for (const m of shape.suit) { const s = new T.SkinnedMesh(m.geometry, MAT[m.material.name]); s.bind(body.skeleton, A.clone().multiply(m.matrixWorld)); s.castShadow = m.material.name !== 'lit'; s.receiveShadow = true; s.frustumCulled = false; body.parent.add(s); }
  /* a place on a bone, measured in the same metres as the suit */
  const on = (n) => { const h = new T.Group(), i = body.skeleton.bones.indexOf(B[n]); h.matrixAutoUpdate = false; h.matrix.copy(body.skeleton.boneInverses[i]).multiply(A); B[n].add(h); return h; };
  const part = (name, hinge) => { const p = new T.Group(); p.position.copy(v3(hinge)); for (const m of shape[name]) { const q = new T.Mesh(m.geometry, MAT[m.material.name]); q.matrixAutoUpdate = false; q.matrix.makeTranslation(...hinge.map((v) => -v)).multiply(m.matrixWorld); q.castShadow = q.receiveShadow = true; q.frustumCulled = false; p.add(q); } return p; };
  const back = on('Spine2'), visor = part('visor', X.visor), wings = [0, 1].map((i) => { const w = part('wing', X.wing), side = new T.Group(); side.scale.x = i ? -1 : 1; side.add(w); back.add(side); return w; }); on('Head').add(visor);
  const geo = new T.ConeGeometry(1, 1, 20, 8, true).rotateX(Math.PI).translate(0, -0.5, 0), fire = [], jet = (h, at, dir, r, l) => { for (const k of [1, 0.5]) { const f = new T.Mesh(geo, flame()); f.position.copy(v3(at)); f.quaternion.setFromUnitVectors(new T.Vector3(0, -1, 0), v3(dir).normalize()); f.scale.set(r * k, l, r * k); f.userData = { r: r * k, l: l * (k < 1 ? 0.6 : 1) }; f.frustumCulled = false; h.add(f); fire.push(f); } };
  jet(back, X.jet, X.jdir, 0.036, 0.62); jet(back, flip(X.jet), flip(X.jdir), 0.036, 0.62); jet(on('L_Calf'), X.calf, X.cdir, 0.019, 0.3); jet(on('R_Calf'), flip(X.calf), flip(X.cdir), 0.019, 0.3);
  const tail = v3(X.jet).setX(0); tail.y -= 0.5;
  return {
    behind: () => back.localToWorld(tail.clone()),
    step(t, power, open, up, speed) {
      wings.forEach((w, i) => { w.rotation.set(0.05 * (1 - open), -0.1 * (1 - open), -0.98 * (1 - open) + open * 0.03 * Math.sin(t * 5 + i)); w.position.x = X.wing[0] + 0.065 * (1 - open); w.position.z = X.wing[2] - 0.055 * (1 - open); }); visor.rotation.x = -1.12 * up; const bl = Math.max(0, Math.sin(t * 1.9) - 0.985) * 66; for (const m of faces) { const d = m.morphTargetDictionary; if ('smile' in d) m.morphTargetInfluences[d.smile] = 0.85 * up; if ('blink' in d) m.morphTargetInfluences[d.blink] = Math.min(1, bl); }
      fire.forEach((f, i) => { f.visible = power > 0.03; const j = 0.9 + 0.16 * Math.sin(t * 37 + i * 2) * Math.sin(t * 19 + i); f.scale.y = f.userData.l * power * (0.5 + 0.5 * speed) * j; f.material.uniforms.t.value = t + i; f.material.uniforms.k.value = Math.min(1, power * 1.4); });
    },
  };
}
