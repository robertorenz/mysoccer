// Builds the footballer model from the CC0 MakeHuman base mesh.
//
//   node tools/build-player.mjs <dir with base.obj, default.mhskel, default_weights.mhw, t/*.target>
//
// The body is morphed to an athletic build, its 139-bone rig is collapsed to 22 bones, and every
// garment (jersey, shorts, socks, boots, gloves, collar, hair) is tailored from the body surface so
// it fits and inherits skin weights. Ambient occlusion is baked per vertex.
// Output: assets/player.bin + assets/player.json
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { MeshoptSimplifier } from 'meshoptimizer';

let clock = performance.now();
const mark = n => { console.log(`[${n}] ${((performance.now() - clock) / 1000).toFixed(1)}s`); clock = performance.now(); };
const SRC = process.argv[2];
if (!SRC) throw new Error('usage: node tools/build-player.mjs <makehuman source dir>');
const OUT = path.resolve(import.meta.dirname, '../assets');
const read = f => fs.readFileSync(path.join(SRC, f), 'utf8');

// ---------------------------------------------------------------- vector helpers
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = a => Math.hypot(...a);
const norm = a => { const l = len(a) || 1; return mul(a, 1 / l); };
const mix = (a, b, t) => a + (b - a) * t;
const mix3 = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const hash = (x, y, z) => { const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return s - Math.floor(s); };
function noise(x, y, z) {
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z);
  const f = t => t * t * (3 - 2 * t), u = f(x - i), v = f(y - j), w = f(z - k);
  const c = (a, b, d) => hash(i + a, j + b, k + d);
  return mix(mix(mix(c(0, 0, 0), c(1, 0, 0), u), mix(c(0, 1, 0), c(1, 1, 0), u), v),
    mix(mix(c(0, 0, 1), c(1, 0, 1), u), mix(c(0, 1, 1), c(1, 1, 1), u), v), w) * 2 - 1;
}

// ---------------------------------------------------------------- source data
const raw = [], groups = {};
let g = '';
for (const l of read('base.obj').split('\n')) {
  if (l.startsWith('v ')) raw.push(l.slice(2).trim().split(/\s+/).map(Number));
  else if (l.startsWith('g ')) { g = l.slice(2).trim(); groups[g] ??= []; }
  else if (l.startsWith('f ')) groups[g].push(l.slice(2).trim().split(/\s+/).map(s => +s.split('/')[0] - 1));
}
const targetCache = {};
const target = n => targetCache[n] ??= read(`t/${n}.target`).split('\n')
  .filter(l => l && l[0] !== '#').map(l => l.trim().split(/\s+/).map(Number));
function morph(mixes) {
  const P = raw.map(p => p.slice());
  for (const [n, k] of Object.entries(mixes)) for (const [i, x, y, z] of target(n)) {
    P[i][0] += x * k; P[i][1] += y * k; P[i][2] += z * k;
  }
  return P;
}
const BUILD = { averagemuscle: 0.42, maxmuscle: 0.34, 'maxmuscle-minweight': 0.24, 'ideal-averagemuscle': 0.35, 'ideal-maxmuscle': 0.3 };
const FACES = [
  { caucasian: 1, 'head-oval': 0.35, 'chin-prominent-incr': 0.3 },
  { african: 1, 'head-oval': 0.5 },
  { caucasian: 0.55, african: 0.45, 'head-square': 0.45, 'chin-width-incr': 0.4 },
  { asian: 1, 'head-round': 0.15, 'chin-bones-incr': 0.3 },
  { caucasian: 0.8, asian: 0.2, 'head-rectangular': 0.6, 'nose-hump-incr': 0.6, 'nose-scale-vert-incr': 0.3 },
  { african: 0.65, caucasian: 0.35, 'head-invertedtriangular': 0.35, 'forehead-nubian-incr': 0.35, 'nose-scale-horiz-decr': 0.4 },
  { african: 0.5, asian: 0.5, 'head-diamond': 0.4, 'mouth-scale-horiz-incr': 0.4, 'chin-prominent-incr': 0.4 },
];
const LEAN = { 'head-fat-decr': 0.35, 'l-cheek-volume-decr': 0.4, 'r-cheek-volume-decr': 0.4 };
const baseMix = { caucasian: 0.4, african: 0.35, asian: 0.25, ...BUILD, ...LEAN };

const nBody = 13380;
let P = morph(baseMix);
let lo = 1e9, hi = -1e9;
for (let i = 0; i < nBody; i++) { lo = Math.min(lo, P[i][1]); hi = Math.max(hi, P[i][1]); }
const SCALE = 1.80 / (hi - lo), SOLE = 0.016;
const toMetres = A => A.map(p => [p[0] * SCALE, (p[1] - lo) * SCALE + SOLE, p[2] * SCALE]);
P = toMetres(P);

const skel = JSON.parse(read('default.mhskel'));
const jointOf = (A, n) => mul(skel.joints[n].map(i => A[i]).reduce(add, [0, 0, 0]), 1 / skel.joints[n].length);
const head = (n, A = P) => jointOf(A, skel.bones[n].head);
const tail = (n, A = P) => jointOf(A, skel.bones[n].tail);

// ---------------------------------------------------------------- 22 bone rig
const S = ['L', 'R'];
const BONES = ['hips', 'spine', 'spine1', 'chest', 'neck', 'head'];
const PARENT = [-1, 0, 1, 2, 3, 4];
for (const s of S) { const b = BONES.length; BONES.push('shoulder' + s, 'upperArm' + s, 'foreArm' + s, 'hand' + s); PARENT.push(3, b, b + 1, b + 2); }
for (const s of S) { const b = BONES.length; BONES.push('upLeg' + s, 'leg' + s, 'foot' + s, 'toe' + s); PARENT.push(0, b, b + 1, b + 2); }
const NB = BONES.length, B = Object.fromEntries(BONES.map((n, i) => [n, i]));
const J = [head('upperleg01.L')[1] + 0.045, 0].slice(0, 0);
J[B.hips] = head('spine05'); J[B.spine] = head('spine04'); J[B.spine1] = head('spine03'); J[B.chest] = head('spine02');
J[B.neck] = head('neck01'); J[B.head] = head('head');
for (const s of S) {
  J[B['shoulder' + s]] = head('clavicle.' + s); J[B['upperArm' + s]] = head('upperarm01.' + s);
  J[B['foreArm' + s]] = head('lowerarm01.' + s); J[B['hand' + s]] = head('wrist.' + s);
  J[B['upLeg' + s]] = head('upperleg01.' + s); J[B['leg' + s]] = head('lowerleg01.' + s);
  J[B['foot' + s]] = head('foot.' + s); J[B['toe' + s]] = head('toe1-1.' + s);
}
const DIRECT = [
  [/^(root|pelvis)/, () => 'hips'], [/^spine0[54]/, () => 'spine'], [/^spine03/, () => 'spine1'],
  [/^(spine0[21]|breast)/, () => 'chest'], [/^neck0[12]/, () => 'neck'], [/^(neck03|head)/, () => 'head'],
  [/^(clavicle|shoulder01)\.(.)/, m => 'shoulder' + m[2]], [/^upperarm.*\.(.)/, m => 'upperArm' + m[1]],
  [/^lowerarm.*\.(.)/, m => 'foreArm' + m[1]], [/^(wrist|metacarpal\d|finger.*)\.(.)/, m => 'hand' + m[2]],
  [/^upperleg.*\.(.)/, m => 'upLeg' + m[1]], [/^lowerleg.*\.(.)/, m => 'leg' + m[1]],
  [/^foot\.(.)/, m => 'foot' + m[1]], [/^toe.*\.(.)/, m => 'toe' + m[1]],
];
function collapse(n) {
  for (const [re, f] of DIRECT) { const m = n.match(re); if (m) return B[f(m)]; }
  return collapse(skel.bones[n].parent);
}
const W = Array.from({ length: nBody }, () => new Float32Array(NB)), fine = {};
for (const [n, list] of Object.entries(JSON.parse(read('default_weights.mhw')).weights)) {
  const b = collapse(n); fine[n] = new Map(list);
  for (const [i, w] of list) if (i < nBody) W[i][b] += w;
}
for (const w of W) { const t = w.reduce((a, b) => a + b, 0); if (t > 0) for (let b = 0; b < NB; b++) w[b] /= t; else w[B.head] = 1; }

// ---------------------------------------------------------------- relax the fingers into a natural curl
for (const s of S) {
  const wrist = head('wrist.' + s), idx = head('finger2-1.' + s), pink = head('finger5-1.' + s);
  let n = norm(cross(sub(idx, wrist), sub(pink, wrist))); if (n[1] > 0) n = mul(n, -1);
  for (let f = 2; f <= 5; f++) {
    const js = [1, 2, 3].map(k => head(`finger${f}-${k}.${s}`)), tip = tail(`finger${f}-3.${s}`);
    const axis = new THREE.Vector3(...norm(cross(norm(sub(tip, js[0])), n)));
    const ang = [0.42, 0.62, 0.38].map(a => a * (0.85 + f * 0.05));
    const M = []; let acc = new THREE.Matrix4();
    js.forEach((j, k) => {
      const m = new THREE.Matrix4().makeTranslation(...j)
        .multiply(new THREE.Matrix4().makeRotationAxis(axis, ang[k])).multiply(new THREE.Matrix4().makeTranslation(...mul(j, -1)));
      acc = acc.clone().multiply(m); M.push(acc);
    });
    const moved = new Map();
    [1, 2, 3].forEach((k, m) => { for (const [i, w] of fine[`finger${f}-${k}.${s}`]) {
      const q = new THREE.Vector3(...P[i]).applyMatrix4(M[m]).toArray(), e = moved.get(i) ?? [0, [0, 0, 0]];
      moved.set(i, [e[0] + w, add(e[1], mul(q, w))]);
    } });
    for (const [i, [w, q]] of moved) P[i] = add(mul(P[i], 1 - Math.min(1, w)), w > 1 ? mul(q, 1 / w) : q);
  }
}

// ---------------------------------------------------------------- mesh toolkit  {V:[{p,w,...}],T:[[a,b,c]]}
const bodyMesh = { V: P.slice(0, nBody).map((p, i) => ({ p: p.slice(), w: W[i], i })), T: [] };
for (const q of groups.body) for (let k = 2; k < q.length; k++) bodyMesh.T.push([q[0], q[k - 1], q[k]]);

{ const N = normals(bodyMesh); bodyMesh.V.forEach((v, i) => v.bn = N[i]); }
const lerpV = (a, b, t) => {
  const w = new Float32Array(NB); for (let i = 0; i < NB; i++) w[i] = mix(a.w[i], b.w[i], t);
  return { p: mix3(a.p, b.p, t), w, bn: a.bn && norm(mix3(a.bn, b.bn, t)), i: t < 0.5 ? a.i : b.i, i2: [a.i, b.i, t], cut: true };
};
/** keep the part of the mesh where f(vertex) > 0, splitting triangles along the zero contour */
function clip(m, f) {
  const val = m.V.map(f), map = new Map(), V = [], T = [], cuts = new Map();
  const keep = i => { if (!map.has(i)) { map.set(i, V.length); V.push({ ...m.V[i], p: m.V[i].p.slice() }); } return map.get(i); };
  const cut = (a, b) => {
    const k = a < b ? a + '_' + b : b + '_' + a;
    if (!cuts.has(k)) { const [i, j] = a < b ? [a, b] : [b, a]; cuts.set(k, V.length); V.push(lerpV(m.V[i], m.V[j], val[i] / (val[i] - val[j]))); }
    return cuts.get(k);
  };
  for (const t of m.T) {
    const poly = [];
    for (let k = 0; k < 3; k++) {
      const a = t[k], b = t[(k + 1) % 3];
      if (val[a] > 0) poly.push(keep(a));
      if ((val[a] > 0) !== (val[b] > 0)) poly.push(cut(a, b));
    }
    for (let k = 2; k < poly.length; k++) if (poly[0] !== poly[k - 1] && poly[k] !== poly[k - 1]) T.push([poly[0], poly[k - 1], poly[k]]);
  }
  return { V, T };
}
function normals(m) {
  const N = m.V.map(() => [0, 0, 0]);
  for (const [a, b, c] of m.T) {
    const n = cross(sub(m.V[b].p, m.V[a].p), sub(m.V[c].p, m.V[a].p));
    for (const i of [a, b, c]) N[i] = add(N[i], n);
  }
  return N.map(norm);
}
function topology(m) {
  const nb = m.V.map(() => new Set()), edges = new Map();
  for (const t of m.T) for (let k = 0; k < 3; k++) {
    const a = t[k], b = t[(k + 1) % 3]; nb[a].add(b); nb[b].add(a);
    if (edges.has(b + '_' + a)) edges.delete(b + '_' + a); else edges.set(a + '_' + b, [a, b]);
  }
  const rim = new Map(); for (const [a, b] of edges.values()) { (rim.get(a) ?? rim.set(a, []).get(a)).push(b); (rim.get(b) ?? rim.set(b, []).get(b)).push(a); }
  return { nb, edges: [...edges.values()], rim };
}
function relax(m, iters, lambda = 0.5, topo = topology(m), weights = false, filter = null) {
  for (let it = 0; it < iters; it++) {
    const next = m.V.map((v, i) => {
      if (filter && !filter(v, i)) return v.p;
      const ns = topo.rim.has(i) ? topo.rim.get(i) : [...topo.nb[i]]; if (!ns.length) return v.p;
      return mix3(v.p, mul(ns.map(n => m.V[n].p).reduce(add, [0, 0, 0]), 1 / ns.length), lambda);
    });
    m.V.forEach((v, i) => v.p = next[i]);
    if (weights) {
      const nw = m.V.map((v, i) => { const ns = [...topo.nb[i]], w = new Float32Array(NB); for (const n of ns) for (let b = 0; b < NB; b++) w[b] += m.V[n].w[b] / ns.length; for (let b = 0; b < NB; b++) w[b] = mix(v.w[b], w[b], 0.5); return w; });
      m.V.forEach((v, i) => v.w = nw[i]);
    }
  }
  return m;
}
const toGeo = m => {
  const G = new THREE.BufferGeometry();
  G.setAttribute('position', new THREE.BufferAttribute(new Float32Array(m.V.flatMap(v => v.p)), 3));
  G.setIndex(new THREE.BufferAttribute(new Uint32Array(m.T.flat()), 1)); return G;
};
const collider = m => { const T = m.T.map(t => t.slice()), geo = toGeo({ V: m.V, T }), bvh = new MeshBVH(geo, { indirect: true }); return { m: { V: m.V.map(v => ({ p: v.p.slice() })), T }, bvh }; };
/** push vertices out so that they sit at least `gap` outside the collider */
function clear(m, col, gap, maxD = 0.05) {
  const q = new THREE.Vector3(), hit = {};
  for (const v of m.V) {
    q.set(...v.p); const r = col.bvh.closestPointToPoint(q, hit, 0, maxD); if (!r) continue;
    const [a, b, c] = col.m.T[r.faceIndex].map(i => col.m.V[i].p), n = norm(cross(sub(b, a), sub(c, a)));
    const d = dot(sub(v.p, r.point.toArray()), n), want = typeof gap === 'function' ? gap(v) : gap;
    if (d < want) v.p = add(v.p, mul(n, want - d));
  }
}
/** give open edges a folded-in hem so cloth reads as thick */
function hem(m, depth = 0.012, inset = 0.004) {
  const N = normals(m), { edges } = topology(m), dup = new Map();
  const inner = i => {
    if (dup.has(i)) return dup.get(i);
    const es = edges.filter(e => e.includes(i)); let dir = [0, 0, 0];
    for (const [a, b] of es) dir = add(dir, cross(N[i], norm(sub(m.V[b].p, m.V[a].p))));
    const v = m.V[i]; dup.set(i, m.V.length);
    m.V.push({ ...v, p: add(add(v.p, mul(norm(dir), depth)), mul(N[i], -inset)), hem: true }); return dup.get(i);
  };
  const lip = new Map(), rimCopy = i => { if (!lip.has(i)) { lip.set(i, m.V.length); m.V.push({ ...m.V[i], hem: true }); } return lip.get(i); }; // own vertices keep the fold's shading off the cloth
  for (const [a, b] of edges) { const c = inner(a), d = inner(b), e = rimCopy(a), f = rimCopy(b); m.T.push([f, e, c], [f, c, d]); }
}
function subdivide(m) {
  const V = m.V.map(v => ({ ...v })), T = [], mid = new Map();
  const md = (a, b) => { const k = a < b ? a + '_' + b : b + '_' + a; if (!mid.has(k)) { mid.set(k, V.length); V.push(lerpV(m.V[a], m.V[b], 0.5)); } return mid.get(k); };
  for (const [a, b, c] of m.T) { const x = md(a, b), y = md(b, c), z = md(c, a); T.push([a, x, z], [x, b, y], [z, y, c], [x, y, z]); }
  return { V, T };
}
const sideOf = p => p[0] >= 0 ? 'L' : 'R';
const armW = v => S.reduce((a, s) => a + v.w[B['upperArm' + s]] + v.w[B['foreArm' + s]] + v.w[B['hand' + s]], 0);
const along = (p, a, b) => { const d = sub(b, a); return dot(sub(p, a), d) / dot(d, d); };
const tArm = p => along(p, J[B['upperArm' + sideOf(p)]], J[B['foreArm' + sideOf(p)]]);
const tThigh = p => along(p, J[B['upLeg' + sideOf(p)]], J[B['leg' + sideOf(p)]]);
const tShin = p => along(p, J[B['leg' + sideOf(p)]], J[B['foot' + sideOf(p)]]);
const headish = v => v.w[B.head] + v.w[B.neck];

function hull2(pts) {
  pts = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]); const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = ps => { const h = []; for (const p of ps) { while (h.length > 1 && cr(h.at(-2), h.at(-1), p) <= 0) h.pop(); h.push(p); } h.pop(); return h; };
  return [...half(pts), ...half(pts.slice().reverse())];
}
const bodyCol = collider(bodyMesh);
const hipY = J[B.upLegL][1];

// neckline plane, tilted forward
let front = -1e9, back = 1e9; const ny = J[B.neck][1];
for (const v of bodyMesh.V) if (Math.abs(v.p[0]) < 0.02 && Math.abs(v.p[1] - ny) < 0.02) { front = Math.max(front, v.p[2]); back = Math.min(back, v.p[2]); }
const nBack = [0, ny + 0.022, back], nFront = [0, ny - 0.030, front];
const neckN = norm(cross(sub(nFront, nBack), [1, 0, 0])); if (neckN[1] < 0) neckN.forEach((_, i) => neckN[i] *= -1);
const aboveNeck = p => dot(sub(p, nBack), neckN);
const isTrunkTop = v => v.p[1] > ny - 0.12 && Math.abs(v.p[0]) < 0.16 && armW(v) < 0.5;

// ---------------------------------------------------------------- shorts
const SHORT_T = 0.80;
let shorts = clip(bodyMesh, v => armW(v) > 0.3 ? -1 : Math.min((hipY + 0.10 - v.p[1]) * 5, SHORT_T - tThigh(v.p)));
{
  const N = normals(shorts);
  shorts.V.forEach((v, i) => {
    const s = sideOf(v.p), t = clamp(tThigh(v.p)), c = add(J[B['upLeg' + s]], mul(sub(J[B['leg' + s]], J[B['upLeg' + s]]), t));
    const r = sub(v.p, c); r[1] = 0; const k = smooth(0.12, 0.8, t);
    const n = norm(add(mul(N[i], 1 - k), mul(norm(r), k)));
    v.p = add(v.p, mul(n, 0.012 + 0.030 * k));
  });
  const topo = topology(shorts); relax(shorts, 14, 0.5, topo, true);
  for (let k = 0; k < 3; k++) { clear(shorts, bodyCol, v => 0.009 + 0.016 * smooth(0.1, 0.8, tThigh(v.p))); relax(shorts, 2, 0.4, topo); }
  clear(shorts, bodyCol, 0.007);
}
const shortsCol = collider(shorts);
hem(shorts, 0.02, 0.003);

// ---------------------------------------------------------------- jersey
const SLEEVE_T = 0.74, HEM_Y = hipY - 0.085;
let shirt = clip(bodyMesh, v => {
  if (armW(v) > 0.5) return SLEEVE_T - tArm(v.p);
  const f = [1, (v.p[1] - HEM_Y) * 6];
  if (isTrunkTop(v) || headish(v) > 0.3) f.push(-aboveNeck(v.p) * 6);
  return Math.min(...f);
});
{
  const N = normals(shirt), topo = topology(shirt);
  shirt.V.forEach((v, i) => {
    const aw = armW(v), low = smooth(ny - 0.18, HEM_Y, v.p[1]);
    const d = mix(0.010 + 0.022 * low, 0.010 + 0.016 * smooth(0.2, SLEEVE_T, tArm(v.p)), smooth(0.3, 0.7, aw));
    v.p = add(v.p, mul(N[i], Math.min(d, 0.006 + 0.2 * Math.max(0, -aboveNeck(v.p)))));
  });
  const free = v => aboveNeck(v.p) < -0.012 || Math.abs(v.p[0]) > 0.14;
  relax(shirt, 22, 0.5, topo, false, free);
  for (let k = 0; k < 6; k++) relax(shirt, 1, 0, topo, true);
  for (let k = 0; k < 4; k++) {
    clear(shirt, bodyCol, v => aboveNeck(v.p) > -0.03 && Math.abs(v.p[0]) < 0.13 ? 0.005 : armW(v) > 0.5 ? 0.011 : 0.009 + 0.010 * smooth(ny - 0.2, HEM_Y, v.p[1]));
    clear(shirt, shortsCol, 0.007, 0.03); relax(shirt, 2, 0.4, topo, false, free);
  }
  const slices = new Map(), trunk = bodyMesh.T.filter(t => t.every(i => armW(bodyMesh.V[i]) < 0.5));
  const reach = (y, dx, dz) => { // distance from the spine axis to the convex outline at height y
    const key = Math.round(y / 0.006); if (!slices.has(key)) { const Y = key * 0.006, pts = []; for (const t of trunk) for (let k = 0; k < 3; k++) { const p = bodyMesh.V[t[k]].p, q = bodyMesh.V[t[(k + 1) % 3]].p; if ((p[1] < Y) !== (q[1] < Y)) { const u = (Y - p[1]) / (q[1] - p[1]); pts.push([mix(p[0], q[0], u), mix(p[2], q[2], u)]); } } slices.set(key, hull2(pts)); }
    const h = slices.get(key); let best = 0; for (let i = 0; i < h.length; i++) { const A = h[i], C = h[(i + 1) % h.length], e = [C[0] - A[0], C[1] - A[1]], o = [A[0], A[1] - AXZ], den = dx * e[1] - dz * e[0]; if (Math.abs(den) < 1e-9) continue; const tt = (o[0] * e[1] - o[1] * e[0]) / den, uu = (o[0] * dz - o[1] * dx) / den; if (uu >= -1e-6 && uu <= 1 + 1e-6 && tt > best) best = tt; } return best;
  }, AXZ = J[B.hips][2] - 0.01;
  for (const v of shirt.V) { if (armW(v) > 0.5) continue; const k = smooth(hipY + 0.26, hipY + 0.05, v.p[1]); if (k <= 0) continue; const x = v.p[0], z = v.p[2] - AXZ, l = Math.hypot(x, z), want = reach(v.p[1], x / l, z / l) + 0.015 + 0.020 * smooth(hipY + 0.2, HEM_Y, v.p[1]), n = Math.max(l, mix(l, want, k)); v.p = [x / l * n, v.p[1], AXZ + z / l * n]; }
  const hemLine = v => HEM_Y + 0.010 * Math.cos(Math.atan2(v.p[0], v.p[2]) * 2);
  shirt.V.forEach((v, i) => { if (v.p[1] < HEM_Y + 0.03 && armW(v) < 0.5) v.p[1] = topo.rim.has(i) ? hemLine(v) : Math.max(v.p[1], hemLine(v) + 0.004); });
  relax(shirt, 3, 0.4, topo, false, v => v.p[1] < hipY + 0.3 && armW(v) < 0.5);
  const skirt = v => armW(v) < 0.5 && v.p[1] < hipY + 0.02; clear(shirt, bodyCol, v => skirt(v) ? -1 : 0.005); clear(shirt, shortsCol, v => skirt(v) ? -1 : 0.006, 0.03);
}
// collar: a ribbed band following the neckline
const collar = { V: [], T: [] };
{
  const N = normals(shirt), { rim } = topology(shirt);
  const start = [...rim.keys()].filter(i => Math.abs(shirt.V[i].p[0]) < 0.12 && shirt.V[i].p[1] > ny - 0.08)[0];
  const loop = [start]; let prev = -1, cur = start;
  for (;;) { const n = rim.get(cur).find(x => x !== prev && (x !== start || loop.length > 2)); if (n === undefined || n === start) break; loop.push(n); prev = cur; cur = n; if (loop.length > 500) break; }
  // resample evenly and smooth
  const M = 48, pts = loop.map(i => shirt.V[i]), acc = [0];
  for (let i = 0; i < pts.length; i++) acc.push(acc[i] + len(sub(pts[(i + 1) % pts.length].p, pts[i].p)));
  let ring = []; for (let k = 0; k < M; k++) { const d = k / M * acc.at(-1); let i = 0; while (acc[i + 1] < d) i++; const v = lerpV(pts[i], pts[(i + 1) % pts.length], (d - acc[i]) / (acc[i + 1] - acc[i])); ring.push(v); }
  for (let it = 0; it < 6; it++) ring = ring.map((v, k) => ({ ...v, p: mix3(v.p, mul(add(ring[(k + 1) % M].p, ring[(k + M - 1) % M].p), 0.5), 0.5) }));
  const c = mul(ring.map(v => v.p).reduce(add), 1 / M);
  const prof = [[0.007, -0.011], [0.0085, -0.004], [0.007, 0.004], [0.002, 0.011], [-0.0025, 0.0115], [-0.005, 0.004], [-0.006, -0.012]];
  prof.forEach(([o, h], r) => ring.forEach((v, k) => {
    let out = sub(v.p, c); out = norm(sub(out, mul(neckN, dot(out, neckN))));
    collar.V.push({ p: add(v.p, add(mul(out, o + (h < 0 ? -h * 0.9 : -h * 0.25)), mul(neckN, h))), w: v.w, u: k / M, r: r / (prof.length - 1) });
  }));
  let flip = null;
  for (let r = 0; r + 1 < prof.length; r++) for (let k = 0; k < M; k++) {
    const a = r * M + k, b = r * M + (k + 1) % M, d = a + M, e = b + M;
    if (flip === null) { const n = cross(sub(collar.V[b].p, collar.V[a].p), sub(collar.V[d].p, collar.V[a].p)); flip = dot(n, sub(collar.V[a].p, c)) < 0; }
    collar.T.push(...(flip ? [[a, d, b], [b, d, e]] : [[a, b, d], [b, e, d]]));
  }
}
hem(shirt, 0.018, 0.003);

// ---------------------------------------------------------------- socks, boots
const COLLAR_Y = 0.088 + SOLE;
let socks = clip(bodyMesh, v => armW(v) > 0.2 ? -1 : Math.min(tShin(v.p) - 0.13, (v.p[1] - COLLAR_Y + 0.045) * 4));
{
  const N = normals(socks), topo = topology(socks);
  socks.V.forEach((v, i) => {
    const t = tShin(v.p), guard = smooth(0.25, 0.38, t) * (1 - smooth(0.68, 0.82, t)) * clamp(N[i][2]) * 0.006;
    v.p = add(v.p, mul(N[i], mix(0.0012, 0.0045, smooth(COLLAR_Y - 0.005, COLLAR_Y + 0.03, v.p[1])) + guard));
  });
  relax(socks, 5, 0.5, topo, true); clear(socks, bodyCol, v => mix(0.0008, 0.0035, smooth(COLLAR_Y - 0.005, COLLAR_Y + 0.03, v.p[1])));
  const N2 = normals(socks); socks.V.forEach((v, i) => { const t = tShin(v.p); v.p = add(v.p, mul(N2[i], 0.0028 * (1 - smooth(0.235, 0.25, t)))); });
}
hem(socks, 0.012, 0.004);

const boots = { V: [], T: [] };
for (const s of S) {
  const foot = B['foot' + s], toe = B['toe' + s], fw = v => v.w[foot] + v.w[toe] + v.w[B['leg' + s]];
  const tris = bodyMesh.T.filter(t => t.every(i => fw(bodyMesh.V[i]) > 0.5 && bodyMesh.V[i].p[1] < 0.2));
  const heel = J[foot], tip = J[toe], ax = norm([tip[0] - heel[0], 0, tip[2] - heel[2]]), sd = [ax[2], 0, -ax[0]];
  const loc = p => { const d = sub(p, heel); return [dot(d, ax), dot(d, sd), p[1]]; };
  let a0 = 1e9, a1 = -1e9; for (const t of tris) for (const i of t) { const p = bodyMesh.V[i].p; if (p[1] < 0.075) { const a = loc(p)[0]; a0 = Math.min(a0, a); a1 = Math.max(a1, a); } }
  const NS = 26, M = 26, rows = [];
  for (let r = 0; r < NS; r++) {
    const s0 = (1 - Math.cos(Math.PI * (r / (NS - 1)))) / 2, x = mix(a0 + 0.006, a1 - 0.006, s0), pts = [];
    for (const t of tris) for (let k = 0; k < 3; k++) {
      const p = loc(bodyMesh.V[t[k]].p), q = loc(bodyMesh.V[t[(k + 1) % 3]].p);
      if ((p[0] < x) !== (q[0] < x)) { const u = (x - p[0]) / (q[0] - p[0]); const y = mix(p[2], q[2], u); if (y < COLLAR_Y + 0.03) pts.push([mix(p[1], q[1], u), Math.min(y, COLLAR_Y)]); }
    }
    const h = hull2(pts), ys = h.map(p => p[1]), xs = h.map(p => p[0]);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = mix(Math.min(...ys), Math.max(...ys), 0.42), row = [];
    for (let k = 0; k < M; k++) {
      const an = k / M * Math.PI * 2, d = [Math.sin(an), Math.cos(an)]; let best = 0; // 0 = top, clockwise
      for (let i = 0; i < h.length; i++) {
        const A = h[i], C = h[(i + 1) % h.length], e = [C[0] - A[0], C[1] - A[1]], den = d[0] * e[1] - d[1] * e[0]; if (Math.abs(den) < 1e-9) continue;
        const o = [A[0] - cx, A[1] - cy], tt = (o[0] * e[1] - o[1] * e[0]) / den, uu = (o[0] * d[1] - o[1] * d[0]) / den;
        if (uu >= -1e-6 && uu <= 1 + 1e-6 && tt > best) best = tt;
      }
      row.push([cx + d[0] * (best + 0.0085), cy + d[1] * (best + 0.0075)]);
    }
    rows.push({ x, cx, cy, row });
  }
  for (let it = 0; it < 3; it++) rows.forEach((R, r) => { if (!r || r === NS - 1) return; R.row = R.row.map((p, k) => [0, 1].map(c => p[c] * 0.5 + (rows[r - 1].row[k][c] + rows[r + 1].row[k][c]) * 0.15 + (R.row[(k + 1) % M][c] + R.row[(k + M - 1) % M][c]) * 0.1)); });
  const base = boots.V.length, solY = SOLE - 0.006, ends = [[-0.0095, 0.45], ...rows.map(() => [0, 1]), [0.0105, 0.42]];
  const all = [{ ...rows[0] }, ...rows, { ...rows.at(-1) }];
  all.forEach((R, r) => R.row.forEach((p, k) => {
    const [dx, sc] = ends[r], x = R.x + dx, q = [R.cx + (p[0] - R.cx) * sc, R.cy + (p[1] - R.cy) * sc];
    if (q[1] < SOLE + 0.004) q[1] = mix(solY, q[1], 0.12);
    const y = Math.max(q[1], solY), w = new Float32Array(NB), tw = smooth(-0.035, 0.015, x - loc(J[toe])[0]); w[toe] = tw; w[foot] = 1 - tw;
    boots.V.push({ p: [heel[0] + ax[0] * x + sd[0] * q[0], y, heel[2] + ax[2] * x + sd[2] * q[0]], w, u: (x - a0) / (a1 - a0), r: k / M, side: s });
  }));
  const R = all.length;
  for (let r = 0; r + 1 < R; r++) for (let k = 0; k < M; k++) { const a = base + r * M + k, b = base + r * M + (k + 1) % M; boots.T.push([a, b, a + M], [b, b + M, a + M]); }
  for (const [r, f] of [[0, 1], [R - 1, 0]]) for (let k = 1; k + 1 < M; k++) { const a = base + r * M, b = a + k, c = a + k + 1; boots.T.push(f ? [a, c, b] : [a, b, c]); }
  // studs
  const L = a1 - a0;
  for (const [u, o] of [[.1, -.021], [.1, .021], [.24, -.022], [.24, .022], [.62, -.034], [.62, .034], [.76, -.032], [.76, .03], [.9, -.012], [.9, .014], [.72, 0]]) {
    const x = a0 + L * u, sy = o * 1, c = [heel[0] + ax[0] * x + sd[0] * sy, 0, heel[2] + ax[2] * x + sd[2] * sy], b0 = boots.V.length, w = new Float32Array(NB), tw = smooth(-0.035, 0.015, x - loc(J[toe])[0]); w[toe] = tw; w[foot] = 1 - tw;
    for (const [yy, rr] of [[solY + 0.002, 0.0062], [0, 0.0042]]) for (let k = 0; k < 6; k++) { const an = k / 6 * Math.PI * 2; boots.V.push({ p: [c[0] + Math.cos(an) * rr, yy, c[2] + Math.sin(an) * rr], w, u: 0.5, r: 0.5, side: s, stud: true }); }
    for (let k = 0; k < 6; k++) { const a = b0 + k, b = b0 + (k + 1) % 6; boots.T.push([a, b, a + 6], [b, b + 6, a + 6]); }
    for (let k = 1; k < 5; k++) boots.T.push([b0 + 6, b0 + 6 + k, b0 + 7 + k]);
  }
}
// orient boots outward
{ let vol = 0; for (const [a, b, c] of boots.T.slice(0, 1400)) vol += dot(boots.V[a].p, cross(sub(boots.V[b].p, [0, 0, 0]), boots.V[c].p)); if (vol < 0) boots.T.forEach(t => t.reverse()); }

// ---------------------------------------------------------------- visible skin
const skin = [
  clip(bodyMesh, v => armW(v) > 0.5 ? Math.min(tArm(v.p) - 0.45, 0.80 - along(v.p, J[B['foreArm' + sideOf(v.p)]], J[B['hand' + sideOf(v.p)]])) : -1),
  clip(bodyMesh, v => armW(v) > 0.2 ? -1 : Math.min(tThigh(v.p) - 0.55, 0.22 - tShin(v.p))),
];
const isHand = v => along(v.p, J[B['foreArm' + sideOf(v.p)]], J[B['hand' + sideOf(v.p)]]);
const hands = clip(bodyMesh, v => armW(v) > 0.5 ? isHand(v) - 0.80 : -1);
let gloves = clip(bodyMesh, v => armW(v) > 0.5 ? isHand(v) - 0.80 : -1);
{ const N = normals(gloves), topo = topology(gloves); gloves.V.forEach((v, i) => v.p = add(v.p, mul(N[i], 0.0085 + 0.004 * smooth(1.15, 1.35, isHand(v))))); relax(gloves, 3, 0.5, topo); clear(gloves, bodyCol, 0.004, 0.02); hem(gloves, 0.015, 0.006); }

// ---------------------------------------------------------------- heads (face variants) and hair
const ears = new Set([...target('l-ear-scale-incr'), ...target('r-ear-scale-incr')].map(t => t[0]));
const HEAD_CUT = -0.055;
const headTopo = clip(bodyMesh, v => headish(v) > 0.02 || isTrunkTop(v) ? Math.min(aboveNeck(v.p) - HEAD_CUT, armW(v) > 0.5 ? -1 : 1) : -1);
const eyeTopo = { V: [], T: [] };
{ const map = new Map(); for (const s of ['l', 'r']) for (const q of groups[`helper-${s}-eye`]) { const t = q.map(i => { if (!map.has(i)) { map.set(i, eyeTopo.V.length); eyeTopo.V.push({ i, eye: s }); } return map.get(i); }); for (let k = 2; k < t.length; k++) eyeTopo.T.push([t[0], t[k - 1], t[k]]); } }

// hairline height (0 = eye level, 1 = crown) against azimuth in degrees from the front
const HAIRLINE = [[0, .60], [18, .615], [34, .655], [46, .56], [58, .40], [68, .26], [75, .02], [82, -.14], [88, -.12], [93, .16], [104, .18], [114, -.02], [126, -.40], [150, -.62], [180, -.68]];
const hairline = az => { az = Math.abs(az) * 180 / Math.PI; let i = 0; while (i < HAIRLINE.length - 2 && HAIRLINE[i + 1][0] < az) i++; const [a, x] = HAIRLINE[i], [b, y] = HAIRLINE[i + 1]; return mix(x, y, smooth(a, b, az)); };

const STYLES = ['none', 'crop', 'quiff', 'curls', 'mohawk', 'topknot', 'swept'];
const variants = FACES.map(face => {
  let A = toMetres(morph({ ...BUILD, ...LEAN, ...face }));
  const d = sub(J[B.head], head('head', A)), eyes0 = [0, 0, 0];
  const pos = i => { const base = i < nBody ? bodyMesh.V[i].p : null, q = add(A[i], d); if (!base) return q; const k = smooth(0.15, 0.85, W[i][B.head]); return mix3(base, q, k); };
  const H = { V: headTopo.V.map(v => ({ ...v, p: v.i2 ? mix3(pos(v.i2[0]), pos(v.i2[1]), v.i2[2]) : pos(v.i) })), T: headTopo.T };
  const wh = new Float32Array(NB); wh[B.head] = 1;
  const E = { V: eyeTopo.V.map(v => ({ ...v, p: pos(v.i), w: wh })), T: eyeTopo.T };
  const eyeL = jointOf(A, 'eye.L____head'), eyeR = jointOf(A, 'eye.R____head');
  const eC = add(mul(add(eyeL, eyeR), 0.5), d);
  const hv = H.V.filter(v => v.w[B.head] > 0.9);
  const top = Math.max(...hv.map(v => v.p[1])), zmin = Math.min(...hv.filter(v => v.p[1] > eC[1]).map(v => v.p[2])), zmax = Math.max(...hv.filter(v => v.p[1] > eC[1] + 0.03).map(v => v.p[2]));
  const cz = (zmin + zmax) / 2;
  const grab = (n) => { try { return add(jointOf(A, n), d); } catch { return null; } };
  const nose = hv.filter(v => Math.abs(v.p[0]) < 0.01 && v.p[1] < eC[1] && v.p[1] > eC[1] - 0.07).sort((a, b) => b.p[2] - a.p[2])[0].p;
  // mouth: the crease where the profile dips between nose and chin
  const prof = hv.filter(v => Math.abs(v.p[0]) < 0.004 && v.p[1] < nose[1] - 0.012 && v.p[1] > nose[1] - 0.075 && v.p[2] > nose[2] - 0.06);
  const M = groups['helper-upper-teeth'].flat().map(i => add(A[i], d)), M2 = groups['helper-lower-teeth'].flat().map(i => add(A[i], d));
  const mouthY = (Math.min(...M.map(p => p[1])) + Math.max(...M2.map(p => p[1]))) / 2;
  const chin = Math.min(...hv.filter(v => v.p[2] > nose[2] - 0.045 && Math.abs(v.p[0]) < 0.02).map(v => v.p[1]));
  const lm = { cz, eyeY: eC[1], eyeX: Math.abs(eyeL[0]), eyeZ: eC[2], top, nose, mouthY, chin, zmin, zmax };
  const az = p => Math.atan2(p[0], p[2] - cz), yn = p => (p[1] - eC[1]) / (top - eC[1]);

  // skull without ears for hair to grow from
  const skull = { V: H.V.map(v => ({ ...v, p: v.p.slice() })), T: H.T };
  relax(skull, 60, 0.6, topology(skull), false, v => ears.has(v.i));
  const Hcol = collider(H);
  const hair = STYLES.map(style => {
    if (style === 'none') return null;
    let m = clip(skull, v => v.w[B.head] < 0.4 ? -1 : (yn(v.p) - hairline(az(v.p))) + (style === 'curls' ? 0.02 : 0));
    m = subdivide(m);
    const topo = topology(m); const N = normals(m);
    const crown = [0, top, cz - 0.03];
    m.V.forEach((v, i) => {
      const p = v.p, h = yn(p), a = Math.abs(az(p)), edge = h - hairline(az(p)), up = smooth(0.35, 0.95, h), f = (p[2] - cz) / (zmax - cz);
      const e = smooth(0, 0.22, edge), sc = (k, s = 0) => noise(p[0] * k + s, p[1] * k, p[2] * k);
      let th, dir = N[i];
      const sa = Math.atan2(p[0], p[2] - crown[2]), sr = len(sub(p, crown)), strand = noise(Math.cos(sa) * 9 + 20, Math.sin(sa) * 9 + 20, sr * 22) * 0.6 + noise(Math.cos(sa) * 22 + 60, Math.sin(sa) * 22 + 60, sr * 30) * 0.4;
      if (style === 'crop') th = 0.003 + e * (0.004 + 0.011 * up) + strand * 0.0022 * e;
      else if (style === 'quiff') {
        const fr = smooth(0.1, 1, f) * up; th = 0.003 + e * (0.004 + 0.020 * up + 0.026 * fr) + strand * 0.005 * up * e;
        dir = norm(add(N[i], [0.15 * up, 0.7 * up, 0.25 * fr]));
      } else if (style === 'curls') {
        const c = Math.abs(sc(95)) * 0.6 + Math.abs(sc(150, 5)) * 0.4; th = 0.004 + smooth(0, 0.35, edge) * (0.018 + 0.026 * up) + (0.012 * (1 - c * 1.7)) * smooth(0, 0.3, edge);
      } else if (style === 'mohawk') {
        const mid = 1 - smooth(0.018, 0.046, Math.abs(p[0])); const crest = mid * smooth(0.3, 0.75, h); th = 0.0025 + 0.002 * e + crest * (0.030 + strand * 0.008); dir = norm(add(N[i], [0, 0.6 * crest, 0]));
      } else if (style === 'topknot') {
        th = 0.0035 + e * (0.005 + 0.004 * up) + strand * 0.0018 * e;
      } else { // swept: longer hair combed back, covering the nape
        const bk = smooth(0.3, -0.8, f); th = 0.003 + e * (0.008 + 0.016 * up + 0.012 * bk) + strand * 0.005 * e; dir = norm(add(N[i], [0, 0.35 * up, -0.35 * up]));
      }
      v.p = add(p, mul(dir, th)); v.crown = crown;
    });
    relax(m, style === 'curls' ? 1 : 2, 0.35, topo);
    clear(m, Hcol, v => ears.has(v.i) ? -1 : 0.0018, 0.02);
    m.V.forEach(v => { const w = new Float32Array(NB); w[B.head] = 1; v.w = w; });
    if (style === 'topknot') {
      const c = [0, top - 0.012, zmin + 0.028], b0 = m.V.length, U = 20, R = 12, rad = 0.034;
      for (let j = 0; j <= R; j++) for (let k = 0; k < U; k++) {
        const th = j / R * Math.PI, ph = k / U * Math.PI * 2, r = rad * (1 + 0.13 * Math.sin(ph * 3 + th * 5) + 0.05 * noise(ph * 3, th * 4, 2));
        const w = new Float32Array(NB); w[B.head] = 1;
        const q = [Math.sin(th) * Math.cos(ph) * r, Math.cos(th) * r * 0.9, Math.sin(th) * Math.sin(ph) * r];
        m.V.push({ p: add(c, [q[0], q[1] * 0.8 + q[2] * -0.45, q[2] * 0.8 - q[1] * 0.45]), w, crown: c, bun: true });
      }
      const s = m.T.length; for (let j = 0; j < R; j++) for (let k = 0; k < U; k++) { const a = b0 + j * U + k, b = b0 + j * U + (k + 1) % U; m.T.push([a, b, a + U], [b, b + U, a + U]); }
      let vol = 0; for (const t of m.T.slice(s)) vol += dot(sub(m.V[t[0]].p, c), cross(sub(m.V[t[1]].p, c), sub(m.V[t[2]].p, c))); if (vol < 0) m.T.slice(s).forEach(t => t.reverse());
    }
    return m;
  });
  return { H, E, hair, lm };
});

// ---------------------------------------------------------------- UV atlas (u right, v down, 0..1)
const ATLAS = {
  shirtF: [0, 0, .36, .5], shirtB: [.36, 0, .36, .5], arms: [.72, 0, .14, .3], legs: [.86, 0, .14, .3], eyes: [.72, .3, .10, .10], gloves: [.72, .4, .10, .10], hair: [.82, .3, .18, .2],
  head: [0, .5, .5, .5], shortsF: [.5, .5, .25, .2], shortsB: [.75, .5, .25, .2], socks: [.5, .7, .25, .15], boots: [.75, .7, .25, .15], collar: [.5, .85, .25, .05],
};
const inR = (r, u, v) => [r[0] + r[2] * (0.01 + 0.98 * clamp(u)), r[1] + r[3] * (0.01 + 0.98 * clamp(v))];
const WRAP = 0.06; // cylindrical charts carry a little wrap-around margin
const BOUNDS = { shirt: null, shorts: null };
function box(m) { const b = [1e9, -1e9, 1e9, -1e9]; for (const v of m.V) { b[0] = Math.min(b[0], v.p[0]); b[1] = Math.max(b[1], v.p[0]); b[2] = Math.min(b[2], v.p[1]); b[3] = Math.max(b[3], v.p[1]); } const x = Math.max(-b[0], b[1]); return [-x, x, b[2], b[3]]; }
/** front/back planar projection; triangles choose a side, vertices on the seam are duplicated */
function planar(m, rf, rb, key) {
  const b = BOUNDS[key] = box(m), V = [], T = [], map = new Map(), N = normals(m);
  for (const t of m.T) {
    const n = add(add(N[t[0]], N[t[1]]), N[t[2]]), f = n[2] >= 0;
    T.push(t.map(i => { const k = i + (f ? 'f' : 'b'); if (!map.has(k)) { const v = m.V[i], u = (v.p[0] - b[0]) / (b[1] - b[0]); map.set(k, V.length); V.push({ ...v, n: N[i], uv: inR(f ? rf : rb, f ? u : 1 - u, 1 - (v.p[1] - b[2]) / (b[3] - b[2])) }); } return map.get(k); }));
  }
  return { V, T };
}
/** cylindrical projection; f(v) -> [u in turns, v]. rect receives [-WRAP, 1+WRAP] */
function cyl(m, rect, f, bodyNormals = false) {
  const N = bodyNormals ? m.V.map(v => v.bn) : normals(m), V = [], T = [], map = new Map(), uv = m.V.map(f);
  for (const t of m.T) {
    const us = t.map(i => uv[i][0]), wrap = Math.max(...us) - Math.min(...us) > 0.5;
    T.push(t.map(i => { const w = wrap && uv[i][0] < 0.5, k = i + (w ? 'w' : ''); if (!map.has(k)) { map.set(k, V.length); V.push({ ...m.V[i], n: N[i], uv: inR(rect, (uv[i][0] + (w ? 1 : 0) + WRAP) / (1 + 2 * WRAP), uv[i][1]) }); } return map.get(k); }));
  }
  return { V, T };
}
const angAbout = (p, a, b) => { const d = norm(sub(b, a)), r = sub(sub(p, a), mul(d, dot(sub(p, a), d))), z = norm(sub([0, 0, 1], mul(d, d[2]))), x = cross(d, z); return Math.atan2(dot(r, x), dot(r, z)) / (2 * Math.PI) + 0.5; };
const armUV = v => { const s = sideOf(v.p), a = J[B['upperArm' + s]], e = J[B['foreArm' + s]], h = J[B['hand' + s]], t = along(v.p, e, h); return [t < 0 ? angAbout(v.p, a, e) : angAbout(v.p, e, h), clamp(0.3 + 0.4 * t, 0, 1)]; };
const legUV = v => { const s = sideOf(v.p), t = tShin(v.p); return [angAbout(v.p, J[B['upLeg' + s]], J[B['foot' + s]]), clamp(0.6 + t * 1.2)]; };
const sockUV = v => [angAbout(v.p, J[B['leg' + sideOf(v.p)]], J[B['foot' + sideOf(v.p)]]), clamp((tShin(v.p) - 0.1) / 1.0)];
const Hlo = J[B.neck][1] - 0.09, Hhi = Math.max(...variants.map(v => v.lm.top)) + 0.004;
const flat = (m, f) => { const N = normals(m); return { V: m.V.map((v, i) => ({ ...v, n: N[i], uv: f(v) })), T: m.T }; };
const bootUV = v => v.stud ? inR(ATLAS.boots, 0.5, 0.965) : inR(ATLAS.boots, v.u, 0.02 + 0.96 * (v.r <= 0.5 ? v.r * 2 : 2 - v.r * 2) * 0.96);

const uvd = {
  arms: cyl(skin[0], ATLAS.arms, armUV, true), hands: cyl(hands, ATLAS.arms, armUV, true), legs: cyl(skin[1], ATLAS.legs, legUV, true),
  shirt: planar(shirt, ATLAS.shirtF, ATLAS.shirtB, 'shirt'), shorts: planar(shorts, ATLAS.shortsF, ATLAS.shortsB, 'shorts'),
  collar: flat(collar, v => inR(ATLAS.collar, v.u < 0.5 ? v.u * 2 : 2 - v.u * 2, v.r)), socks: cyl(socks, ATLAS.socks, sockUV), boots: flat(boots, bootUV),
  gloves: flat(gloves, v => inR(ATLAS.gloves, clamp(0.5 + (v.p[2] - J[B['hand' + sideOf(v.p)]][2]) * 5), clamp((isHand(v) - 0.8) / 0.75))),
};
const headParts = variants.map(({ H, E, hair, lm }) => {
  const h = cyl(H, ATLAS.head, v => [Math.atan2(v.p[0], v.p[2] - lm.cz) / (2 * Math.PI) + 0.5, 1 - (v.p[1] - Hlo) / (Hhi - Hlo)]);
  const cs = {}; for (const s of ['l', 'r']) { const vs = E.V.filter(v => v.eye === s); cs[s] = { c: mul(vs.map(v => v.p).reduce(add), 1 / vs.length), r: Math.max(...vs.map(v => v.p[0])) - Math.min(...vs.map(v => v.p[0])) }; }
  const e = flat(E, v => { const { c, r } = cs[v.eye]; return inR(ATLAS.eyes, 0.5 + (v.p[0] - c[0]) / r * 0.95, 0.5 - (v.p[1] - c[1]) / r * 0.95); });
  const hs = hair.map(m => m && flat(m, v => { const d = sub(v.p, v.crown), a = Math.atan2(d[0], d[2]) / (2 * Math.PI) + 0.5; return inR(ATLAS.hair, Math.abs(((a * 3) % 2) - 1), clamp(len(d) / 0.24)); }));
  lm.eyeR = cs.l.r / 2;
  return { h, e, hs, lm };
});

// ---------------------------------------------------------------- ambient occlusion
// Jobs are independent, so they run on a small worker pool (leaving cores free for the desktop).
const jobs = [];
function bakeAO(parts, occluders, rays = 72, maxD = 0.32) {
  const opos = [], oidx = []; for (const m of occluders) { const o = opos.length / 3; for (const v of m.V) opos.push(...v.p); for (const t of m.T) oidx.push(t[0] + o, t[1] + o, t[2] + o); }
  for (const m of parts) jobs.push({ m, rays, maxD, pos: new Float32Array(m.V.flatMap(v => v.p)), nor: new Float32Array(m.V.flatMap(v => v.n)), opos: new Float32Array(opos), oidx: new Uint32Array(oidx) });
}
const cloth = ['arms', 'hands', 'legs', 'shirt', 'shorts', 'collar', 'socks', 'boots'];
bakeAO([...cloth.map(k => uvd[k]), uvd.gloves], [...cloth.map(k => uvd[k]), headParts[0].h]);
for (const hp of headParts) { bakeAO([hp.h, hp.e], [hp.h, uvd.shirt, uvd.collar], 56, 0.12); for (const h of hp.hs) if (h) bakeAO([h], [h, hp.h], 32, 0.06); }
mark('geometry');
await new Promise((done, fail) => {
  let next = 0, left = jobs.length;
  for (let k = 0; k < Math.min(6, Math.max(1, os.availableParallelism() - 2)); k++) {
    const w = new Worker(new URL('./ao-worker.mjs', import.meta.url));
    const feed = () => { if (next < jobs.length) { const { m, ...j } = jobs[next]; w.postMessage({ id: next++, ...j }); } else w.terminate(); };
    w.on('error', fail); w.on('message', ({ id, ao }) => { jobs[id].m.V.forEach((v, i) => v.ao = ao[i]); feed(); if (!--left) done(); }); feed();
  }
});
mark('occlusion');
for (const hp of headParts) for (const v of hp.e.V) v.ao = mix(1, v.ao, 0.6);

// ---------------------------------------------------------------- export
await MeshoptSimplifier.ready;
const chunks = []; let offset = 0;
const push = arr => { const pad = (4 - offset % 4) % 4; if (pad) { chunks.push(Buffer.alloc(pad)); offset += pad; } const b = Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength), o = offset; chunks.push(b); offset += b.length; return [o, arr.length]; };
const Q = 1 / 15000;
function pack(m, lod = 0.3, full = true) {
  const n = m.V.length, pos = new Int16Array(n * 3), nor = new Int8Array(n * 3), uv = new Uint16Array(n * 2), si = new Uint8Array(n * 4), sw = new Uint8Array(n * 4), ao = new Uint8Array(n);
  m.V.forEach((v, i) => {
    v.p.forEach((x, k) => pos[i * 3 + k] = Math.round(x / Q)); v.n.forEach((x, k) => nor[i * 3 + k] = Math.round(x * 127));
    uv[i * 2] = Math.round(v.uv[0] * 65535); uv[i * 2 + 1] = Math.round(v.uv[1] * 65535); ao[i] = Math.round(clamp(v.ao) * 255);
    const top = [...v.w].map((w, b) => [w, b]).sort((a, b) => b[0] - a[0]).slice(0, 4), t = top.reduce((a, b) => a + b[0], 0); let left = 255;
    top.forEach(([w, b], k) => { si[i * 4 + k] = b; sw[i * 4 + k] = Math.round(w / t * 255); left -= sw[i * 4 + k]; }); sw[i * 4] += left;
  });
  const idx = new Uint32Array(m.T.flat()), fp = new Float32Array(m.V.flatMap(v => v.p)), fa = new Float32Array(m.V.flatMap(v => [...v.n, ...v.uv]));
  const r = { n, pos: push(pos), nor: push(nor), ao: push(ao), uv: push(uv) };
  if (full) {
    const [li] = MeshoptSimplifier.simplifyWithAttributes(idx, fp, 3, fa, 5, [0.3, 0.3, 0.3, 1, 1], null, Math.floor(idx.length * lod / 3) * 3, 0.03);
    Object.assign(r, { idx: push(new Uint16Array(idx)), lod: push(new Uint16Array(li)), si: push(si), sw: push(sw) });
  }
  return r;
}
const meta = {
  source: 'MakeHuman base mesh, targets and rig (CC0 1.0), tailored by tools/build-player.mjs', q: Q, wrap: WRAP,
  bones: BONES, parent: PARENT, joints: J.map(j => j.map(x => +x.toFixed(5))), atlas: ATLAS, bounds: BOUNDS, headY: [Hlo, Hhi], hairline: HAIRLINE, styles: STYLES,
  parts: Object.fromEntries(Object.entries(uvd).map(([k, m]) => [k, pack(m, k === 'hands' || k === 'gloves' ? 0.2 : 0.3)])),
  heads: headParts.map(hp => ({ lm: hp.lm, head: pack(hp.h, 0.2), eyes: pack(hp.e, 0.5), hair: hp.hs.map(h => h && pack(h, 0.25)) })),
};
mark('pack');
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'player.bin'), Buffer.concat(chunks)); fs.writeFileSync(path.join(OUT, 'player.json'), JSON.stringify(meta));
for (const [k, m] of Object.entries(uvd)) console.log(k.padEnd(8), m.V.length, 'verts', m.T.length, 'tris', 'lod', meta.parts[k].lod[1] / 3);
console.log('head', headParts[0].h.V.length, headParts[0].h.T.length, 'lod', meta.heads[0].head.lod[1] / 3, 'hair', headParts[0].hs.map(h => h?.T.length ?? 0).join());
console.log('landmarks', JSON.stringify(headParts[0].lm)); console.log('bin KB', offset >> 10, 'joints', JSON.stringify(Object.fromEntries(BONES.map((b, i) => [b, J[i].map(x => +x.toFixed(3))]))));
