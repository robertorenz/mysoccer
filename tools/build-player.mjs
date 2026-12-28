// Builds the footballer geometry from the Microsoft Rocketbox avatars (MIT licence).
//
//   node tools/build-player.mjs <dir with one folder per avatar, each holding its .fbx>
//   python tools/build-textures.py <same dir>        (skin, kit and hair maps)
//   node tools/build-anim.mjs <dir with CMU .bvh>    (run again whenever the skeleton changes)
//
// One body in football kit, a goalkeeper version of it, and twelve heads that all end in the same
// neckline. The 81 source bones are folded into the game's 22; the source pose becomes the rest pose.
// Output: assets/player.bin + assets/player.json
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import * as THREE from 'three';
import { MeshoptSimplifier } from 'meshoptimizer';
globalThis.window = globalThis; globalThis.document = { createElementNS: () => ({ addEventListener() {}, removeEventListener() {} }) };
const { FBXLoader } = await import('three/examples/jsm/loaders/FBXLoader.js');

const SRC = process.argv[2]; if (!SRC) throw new Error('usage: node tools/build-player.mjs <avatar dir>');
const OUT = path.resolve(import.meta.dirname, '../assets'), V3 = THREE.Vector3;
export const BODY = 'Sports_Male_03';
export const HEADS = ['Sports_Male_01', 'Sports_Male_02', 'Sports_Male_03', 'Sports_Male_04', 'Male_Adult_04', 'Male_Adult_07', 'Male_Adult_08', 'Male_Adult_10', 'Male_Adult_12', 'Male_Adult_16', 'Business_Male_02', 'Business_Male_05'];
const LIFT = 1.66; // cm from the source ground plane down to the stud tips
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// ---------------------------------------------------------------- 22 bone rig
const BONES = ['hips', 'spine', 'spine1', 'chest', 'neck', 'head'], PARENT = [-1, 0, 1, 2, 3, 4], FROM = ['Pelvis', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head'];
for (const s of 'LR') { const b = BONES.length; BONES.push('shoulder' + s, 'upperArm' + s, 'foreArm' + s, 'hand' + s); PARENT.push(3, b, b + 1, b + 2); FROM.push(`${s}_Clavicle`, `${s}_UpperArm`, `${s}_Forearm`, `${s}_Hand`); }
for (const s of 'LR') { const b = BONES.length; BONES.push('upLeg' + s, 'leg' + s, 'foot' + s, 'toe' + s); PARENT.push(0, b, b + 1, b + 2); FROM.push(`${s}_Thigh`, `${s}_Calf`, `${s}_Foot`, `${s}_Toe0`); }
const NB = BONES.length, B = Object.fromEntries(BONES.map((n, i) => [n, i])), short = n => n.replace(/^Bip01_?/, '');
const target = b => { for (let n = b; n; n = n.parent) { const i = FROM.indexOf(short(n.name)); if (i >= 0) return i; } return 0; };

function load(name) {
  const warn = console.warn; console.warn = () => {}; const f = fs.readFileSync(path.join(SRC, name, name + '.fbx')), root = new FBXLoader().parse(f.buffer.slice(f.byteOffset, f.byteOffset + f.byteLength), ''); console.warn = warn;
  let mesh; root.traverse(o => { if (o.isSkinnedMesh) mesh = o; }); root.updateMatrixWorld(true); return { root, mesh, bone: Object.fromEntries(mesh.skeleton.bones.map(b => [short(b.name), b])) };
}
/** close the hands a little: the source has stiff, flat fingers */
function relaxHands({ root, bone }) {
  for (const s of 'LR') {
    const at = n => bone[n].getWorldPosition(new V3()), wrist = at(`${s}_Hand`), palm = at(`${s}_Finger1`).sub(wrist).cross(at(`${s}_Finger4`).sub(wrist)).normalize(); if (palm.dot(new V3(s === 'L' ? -1 : 1, -.3, 0)) < 0) palm.negate();
    for (let f = 1; f <= 4; f++) [`${s}_Finger${f}`, `${s}_Finger${f}1`, `${s}_Finger${f}2`].forEach((n, k, L) => {
      const b = bone[n], a = at(n), tip = k < 2 ? at(L[k + 1]) : a.clone().add(a.clone().sub(at(L[k - 1]))), axis = tip.sub(a).normalize().cross(palm).normalize(), ang = [.26, .42, .30][k] * (.85 + f * .08);
      const q = b.parent.getWorldQuaternion(new THREE.Quaternion()), local = axis.applyQuaternion(q.invert()); b.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(local, ang)); root.updateMatrixWorld(true);
    });
  }
}
/** triangles of the chosen materials, posed, in metres, y up, facing +z, welded where position, normal and uv agree */
function extract(A, want) {
  const { mesh } = A, g = mesh.geometry, P = g.attributes.position, N = g.attributes.normal, U = g.attributes.uv, SI = g.attributes.skinIndex, SW = g.attributes.skinWeight, bones = mesh.skeleton.bones, inv = mesh.skeleton.boneInverses, to = bones.map(target);
  const M = bones.map((b, i) => new THREE.Matrix4().multiplyMatrices(b.matrixWorld, inv[i])), V = [], T = [], map = new Map(), t = new V3(), p0 = new V3(), n0 = new V3();
  const vert = i => {
    const p = new V3(), n = new V3(), w = new Float32Array(NB); p0.fromBufferAttribute(P, i).applyMatrix4(mesh.bindMatrix); n0.fromBufferAttribute(N, i).transformDirection(mesh.bindMatrix); let sum = 0;
    for (let k = 0; k < 4; k++) { const x = SW.getComponent(i, k), b = SI.getComponent(i, k); if (!x) continue; sum += x; p.addScaledVector(t.copy(p0).applyMatrix4(M[b]), x); n.addScaledVector(t.copy(n0).transformDirection(M[b]), x); w[to[b]] += x; }
    p.divideScalar(sum); n.normalize(); for (let b = 0; b < NB; b++) w[b] /= sum; const q = [p.x / 100, (p.y + LIFT) / 100, p.z / 100], uv = [U.getX(i), 1 - U.getY(i)];
    const key = [...q.map(v => Math.round(v * 2e4)), ...n.toArray().map(v => Math.round(v * 40)), ...uv.map(v => Math.round(v * 8e3))].join(); if (!map.has(key)) { map.set(key, V.length); V.push({ p: q, n: n.toArray(), uv, w }); } return map.get(key);
  };
  for (const gr of g.groups) if (want.test(mesh.material[gr.materialIndex].name)) for (let i = gr.start; i < gr.start + gr.count; i += 3) { const q = [vert(i), vert(i + 1), vert(i + 2)]; if (q[0] !== q[1] && q[1] !== q[2] && q[0] !== q[2]) T.push(q); }
  return { V, T };
}
const pid = v => v.p.map(x => Math.round(x * 1e4)).join();
/** closed boundary loops of a mesh, welded by position, as lists of vertex numbers */
function loops(m) {
  const E = new Map(); for (const t of m.T) for (let k = 0; k < 3; k++) { const a = pid(m.V[t[k]]), b = pid(m.V[t[(k + 1) % 3]]); if (E.has(b + '|' + a)) E.delete(b + '|' + a); else E.set(a + '|' + b, t[k]); }
  const next = new Map([...E].map(([k, i]) => { const [a, b] = k.split('|'); return [a, [b, i]]; })), out = []; while (next.size) { let c = next.keys().next().value; const L = []; while (next.has(c)) { const [b, i] = next.get(c); next.delete(c); L.push(i); c = b; } out.push(L); } return out;
}
/** keep the part where f(vertex) > 0, cutting triangles on the line */
function clip(m, f) {
  const val = m.V.map(f), V = [], T = [], old = new Map(), cuts = new Map(), keep = i => { if (!old.has(i)) { old.set(i, V.length); V.push(m.V[i]); } return old.get(i); };
  const mixV = (a, b, t) => { const L = (x, y) => Array.from(x, (v, i) => v + (y[i] - v) * t); return { p: L(a.p, b.p), n: new V3(...L(a.n, b.n)).normalize().toArray(), uv: L(a.uv, b.uv), w: Float32Array.from(L(a.w, b.w)) }; };
  const cut = (a, b) => { const [i, j] = a < b ? [a, b] : [b, a], k = i + '_' + j; if (!cuts.has(k)) { cuts.set(k, V.length); V.push(mixV(m.V[i], m.V[j], val[i] / (val[i] - val[j]))); } return cuts.get(k); };
  for (const t of m.T) { const poly = []; for (let k = 0; k < 3; k++) { const a = t[k], b = t[(k + 1) % 3]; if (val[a] > 0) poly.push(keep(a)); if ((val[a] > 0) !== (val[b] > 0)) poly.push(cut(a, b)); } for (let k = 2; k < poly.length; k++) T.push([poly[0], poly[k - 1], poly[k]]); } return { V, T };
}

// ---------------------------------------------------------------- body
const base = load(BODY); relaxHands(base); const joints = FROM.map(n => { const p = base.bone[n].getWorldPosition(new V3()); return [p.x / 100, (p.y + LIFT) / 100, p.z / 100]; });
for (const s of 'LR') joints[B['toe' + s]][1] = .045; // the source toe joint lies on the ground; lift it into the ball of the foot
for (let i = 6; i < NB; i++) if (/R$/.test(BONES[i])) { const l = joints[B[BONES[i].slice(0, -1) + 'L']]; joints[i] = [-l[0], l[1], l[2]]; } for (let i = 0; i < 6; i++) joints[i][0] = 0;
const body = extract(base, /body/), refHead = extract(base, /head/), IS = { arm: v => (v.uv[0] < .30 || v.uv[0] > .70) && v.uv[1] > .60 && v.uv[1] < .995 && v.p[1] > .8 };
body.V.forEach(v => { v.detail = 1; v.skin = IS.arm(v) || ((v.uv[0] < .28 || v.uv[0] > .72) && v.uv[1] > .206 && v.uv[1] < .306) ? 1 : 0; v.gloss = v.p[1] < .17 && v.uv[1] > .6 ? 1 : 0; });
// goalkeeper: sleeves down to the wrist and padded gloves, grown from the same arms
const keeper = { V: body.V.map(v => ({ ...v, p: v.p.slice() })), T: body.T };
{ const acc = new Map(); keeper.V.forEach(v => { const k = pid(v), e = acc.get(k) ?? [0, 0, 0]; acc.set(k, e.map((x, i) => x + v.n[i])); });
  keeper.V.forEach(v => { if (!IS.arm(v)) return; const s = v.p[0] > 0 ? 'L' : 'R', a = joints[B['foreArm' + s]], h = joints[B['hand' + s]], d = h.map((x, i) => x - a[i]), l2 = d.reduce((q, x) => q + x * x, 0), t = d.reduce((q, x, i) => q + x * (v.p[i] - a[i]), 0) / l2, n = new V3(...acc.get(pid(body.V[keeper.V.indexOf(v)]))).normalize(); const glove = smooth(.90, .93, t), cuff = Math.exp(-(((t - .96) / .07) ** 2)), g = .0045 + .0035 * glove + .003 * cuff; v.p = v.p.map((x, i) => x + n.getComponent(i) * g); v.detail = .12; v.skin = 0; }); }

// ---------------------------------------------------------------- heads
const rim = loops(refHead).filter(l => l.length > 12).sort((a, b) => Math.min(...a.map(i => refHead.V[i].p[1])) - Math.min(...b.map(i => refHead.V[i].p[1])))[0].map(i => refHead.V[i]);
const C = rim.reduce((s, v) => s.map((x, i) => x + v.p[i] / rim.length), [0, 0, 0]), az = p => Math.atan2(p[0] - C[0], p[2] - C[2]), ring = rim.map(v => [az(v.p), v]).sort((a, b) => a[0] - b[0]);
const onRim = a => { let i = ring.findIndex(r => r[0] > a); const [b0, q] = i <= 0 ? ring[0] : ring[i], [a0, p] = i <= 0 ? ring.at(-1) : ring[i - 1], span = (b0 - a0 + 2 * Math.PI) % (2 * Math.PI) || 1, t = ((a - a0 + 2 * Math.PI) % (2 * Math.PI)) / span; return { p: p.p.map((x, k) => x + (q.p[k] - x) * t), w: p.w.map((x, k) => x + (q.w[k] - x) * t) }; };
const slope = (() => { let a = 0, b = 0; for (const v of rim) { a += (v.p[2] - C[2]) * (v.p[1] - C[1]); b += (v.p[2] - C[2]) ** 2; } return a / b; })(), above = p => p[1] - C[1] - slope * (p[2] - C[2]);
const heads = HEADS.map(name => {
  const A = name === BODY ? base : load(name); let head = name === BODY ? refHead : extract(A, /head/); const hair = extract(A, /opacity/);
  if (name !== BODY) {
    head = clip(head, v => above(v.p) - .004); const L = loops(head).filter(l => l.length > 12).sort((a, b) => Math.min(...a.map(i => head.V[i].p[1])) - Math.min(...b.map(i => head.V[i].p[1])))[0];
    const low = L.map(i => { const v = head.V[i], r = onRim(az(v.p)); const down = Math.hypot(...r.p.map((x, k) => x - v.p[k])); head.V.push({ p: r.p, n: v.n, uv: [v.uv[0], v.uv[1] + down / .65], w: Float32Array.from(r.w) }); return head.V.length - 1; }); L.forEach((a, k) => { const j = (k + 1) % L.length; head.T.push([L[j], a, low[k]], [L[j], low[k], low[j]]); });
  }
  for (const m of [head, hair]) m.V.forEach(v => { v.detail = 1; v.skin = 1; }); hair.V.forEach(v => { v.n = new V3(v.p[0], v.p[1] - 1.70, v.p[2] - .01).normalize().toArray(); }); // light hair cards like the round head they sit on
  const eye = ['LEye', 'REye'].map(n => A.bone[n].getWorldPosition(new V3())), top = Math.max(...head.V.map(v => v.p[1])); console.log(name.padEnd(17), 'head', head.V.length, 'v', head.T.length, 't', hair.T.length ? `hair cards ${hair.T.length} t` : '', 'top', top.toFixed(3)); return { name, head, hair: hair.T.length ? hair : null, eye: [eye[0].x / 100, (eye[0].y + LIFT) / 100, eye[0].z / 100], top };
});

// ---------------------------------------------------------------- ambient occlusion
const pool = Array.from({ length: Math.min(8, os.cpus().length) }, () => new Worker(new URL('./ao-worker.mjs', import.meta.url))), idle = pool.slice(), queue = []; let job = 0;
const run = () => { while (idle.length && queue.length) { const w = idle.pop(), [msg, res] = queue.shift(); w.once('message', m => { idle.push(w); res(m.ao); run(); }); w.postMessage(msg); } };
const bake = (m, occ, rays = 220, maxD = .30) => new Promise(res => { const V = occ.flatMap(o => o.V), idx = []; let o = 0; for (const x of occ) { for (const t of x.T) idx.push(t[0] + o, t[1] + o, t[2] + o); o += x.V.length; } queue.push([{ id: job++, pos: new Float32Array(m.V.flatMap(v => v.p)), nor: new Float32Array(m.V.flatMap(v => v.n)), opos: new Float32Array(V.flatMap(v => v.p)), oidx: new Uint32Array(idx), rays, maxD }, ao => { m.V.forEach((v, i) => v.ao = ao[i]); res(); }]); run(); });
await Promise.all([bake(body, [body, refHead]), bake(keeper, [keeper, refHead]), ...heads.flatMap(h => [bake(h.head, [h.head, body]), h.hair && bake(h.hair, [h.head], 120, .06)])]); pool.forEach(w => w.terminate()); for (const h of heads) h.hair?.V.forEach(v => v.ao = .72 + .28 * v.ao);

// ---------------------------------------------------------------- pack
await MeshoptSimplifier.ready; const chunks = [], Q = 1 / 15000; let off = 0;
const put = a => { const b = Buffer.from(a.buffer, a.byteOffset, a.byteLength), r = [off, a.length]; chunks.push(b); off += b.length; const pad = (4 - off % 4) % 4; if (pad) { chunks.push(Buffer.alloc(pad)); off += pad; } return r; };
function pack(m, share) {
  const n = m.V.length, si = new Uint8Array(n * 4), sw = new Uint8Array(n * 4), idx = new Uint32Array(m.T.flat()), pos = new Float32Array(m.V.flatMap(v => v.p));
  m.V.forEach((v, i) => { const w = [...v.w].map((x, b) => [x, b]).sort((a, b) => b[0] - a[0]).slice(0, 4), s = w.reduce((a, x) => a + x[0], 0); let left = 255; w.forEach(([x, b], k) => { const q = k === 3 ? 0 : Math.round(x / s * 255); si[i * 4 + k] = b; sw[i * 4 + k] = q; left -= q; }); if (left >= 0) sw[i * 4 + 3] = left; else sw[i * 4] += left; });
  const [lod] = MeshoptSimplifier.simplify(idx, pos, 3, Math.floor(idx.length * share / 3) * 3, .02), c = new Uint8Array(n * 4); m.V.forEach((v, i) => c.set([Math.round(v.ao * 255), Math.round(v.detail * 255), (v.gloss ?? 0) * 255, v.skin * 255], i * 4));
  return { n, pos: put(Int16Array.from(pos, v => Math.round(v / Q))), nor: put(Int8Array.from(m.V.flatMap(v => [...v.n, 0]), v => Math.round(v * 127))), uv: put(Uint16Array.from(m.V.flatMap(v => v.uv), v => Math.round(Math.min(1, Math.max(0, v)) * 65535))), col: put(c), si: put(si), sw: put(sw), idx: put(Uint16Array.from(idx)), lod: put(Uint16Array.from(lod)) };
}
const meta = { source: 'Microsoft Rocketbox Avatar Library, MIT licence', q: Q, bones: BONES, parent: PARENT, joints: joints.map(j => j.map(v => +v.toFixed(5))), body: pack(body, .34), keeper: pack(keeper, .34), heads: heads.map(h => ({ name: h.name, eye: h.eye.map(v => +v.toFixed(4)), top: +h.top.toFixed(4), head: pack(h.head, .30), hair: h.hair && pack(h.hair, .6) })) };
fs.writeFileSync(path.join(OUT, 'player.bin'), Buffer.concat(chunks)); fs.writeFileSync(path.join(OUT, 'player.json'), JSON.stringify(meta));
console.log('body', body.V.length, 'v', body.T.length, 't, low', meta.body.lod[1] / 3, '| heads low', meta.heads.map(h => h.head.lod[1] / 3).join(), '|', (off / 1024).toFixed(0), 'KB'); BONES.forEach((b, i) => i < 6 || /L$/.test(b) ? process.stdout.write(`${b} ${joints[i].map(v => (v * 100).toFixed(1))}  `) : 0); console.log();
