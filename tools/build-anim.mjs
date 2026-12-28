// Builds assets/anim.bin + anim.json for the 22-bone footballer rig.
//
//   node tools/build-anim.mjs <dir with CMU .bvh files>
//
// Locomotion and kicks are retargeted from the CMU motion capture database (free to use);
// slides, dives, throw-ins, headers and celebrations are keyed below by limb direction.
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';

const SRC = process.argv[2], OUT = path.resolve(import.meta.dirname, '../assets');
const M = JSON.parse(fs.readFileSync(path.join(OUT, 'player.json'), 'utf8'));
const { bones: BONES, parent: PARENT } = M, NB = BONES.length, B = Object.fromEntries(BONES.map((n, i) => [n, i]));
const V3 = THREE.Vector3, Q4 = THREE.Quaternion, J = M.joints.map(j => new V3(...j)), D2R = Math.PI / 180;
const CHILD = { shoulder: 'upperArm', upperArm: 'foreArm', foreArm: 'hand', upLeg: 'leg', leg: 'foot' };
const restDir = b => { const m = BONES[b].match(/^(.*)([LR])$/); return m && CHILD[m[1]] ? J[B[CHILD[m[1]] + m[2]]].clone().sub(J[b]).normalize() : null; };
const legLen = J[B.upLegL].distanceTo(J[B.legL]) + J[B.legL].distanceTo(J[B.footL]);
const FPS = 30;

/** forward kinematics: world rotation/position for a frame {q:[local quats], p: hips offset} */
function fk(f) {
  const R = [], X = [];
  for (let b = 0; b < NB; b++) {
    if (b === 0) { R[0] = f.q[0].clone(); X[0] = J[0].clone().add(f.p); continue; }
    const a = PARENT[b]; R[b] = R[a].clone().multiply(f.q[b]); X[b] = J[b].clone().sub(J[a]).applyQuaternion(R[a]).add(X[a]);
  }
  return { R, X };
}
const SOLE = { foot: [-.05, .05].map(z => [0, -J[B.footL].y, z]), toe: [0, .05].map(z => [0, -J[B.toeL].y, z]) }; // stud tips below the ankle and the ball of the foot
const SOFT = [['hips', .10], ['chest', .10], ['head', .08], ...[...'LR'].flatMap(s => [['leg' + s, .062], ['foreArm' + s, .04], ['hand' + s, .035]])].map(([n, r]) => [B[n], r]); // flesh around joints that can touch the ground
function lowest(f) {
  const { R, X } = fk(f); let y = 1e9;
  for (const s of 'LR') for (const k of ['foot', 'toe']) for (const o of SOLE[k]) y = Math.min(y, new V3(...o).applyQuaternion(R[B[k + s]]).add(X[B[k + s]]).y);
  return y;
}
const swap = i => { const n = BONES[i], m = n.match(/^(.*)([LR])$/); return m ? B[m[1] + (m[2] === 'L' ? 'R' : 'L')] : i; };
const mirror = fr => fr.map(f => ({ p: new V3(-f.p.x, f.p.y, f.p.z), q: f.q.map((_, i) => { const q = f.q[swap(i)]; return new Q4(q.x, -q.y, -q.z, q.w); }) }));
const blend = (a, b, t) => ({ p: a.p.clone().lerp(b.p, t), q: a.q.map((q, i) => q.clone().slerp(b.q[i], t)) });
const at = (fr, x) => { const i = Math.min(fr.length - 1, Math.max(0, Math.floor(x))), j = Math.min(fr.length - 1, i + 1); return blend(fr[i], fr[j], Math.min(1, Math.max(0, x - i))); };

// ------------------------------------------------------------------ BVH retargeting
const MAP = { hips: 'Hips', spine: 'LowerBack', spine1: 'Spine', chest: 'Spine1', neck: 'Neck1', head: 'Head' };
for (const [s, L] of [['L', 'Left'], ['R', 'Right']]) Object.assign(MAP, { ['shoulder' + s]: L + 'Shoulder', ['upperArm' + s]: L + 'Arm', ['foreArm' + s]: L + 'ForeArm', ['hand' + s]: L + 'Hand', ['upLeg' + s]: L + 'UpLeg', ['leg' + s]: L + 'Leg', ['foot' + s]: L + 'Foot', ['toe' + s]: L + 'ToeBase' });
function loadBVH(name) {
  const L = fs.readFileSync(path.join(SRC, name + '.bvh'), 'utf8').split('\n').map(s => s.trim()), nodes = [], stack = []; let i = 0, end = false;
  for (; L[i] !== 'MOTION'; i++) {
    const t = L[i].split(/\s+/);
    if (t[0] === 'ROOT' || t[0] === 'JOINT') { nodes.push({ name: t[1], parent: stack.at(-1) ?? -1 }); stack.push(nodes.length - 1); }
    else if (t[0] === 'End') { end = true; } else if (t[0] === '}') { if (end) end = false; else stack.pop(); }
    else if (t[0] === 'OFFSET' && !end) nodes.at(-1).off = new V3(+t[1], +t[2], +t[3]);
    else if (t[0] === 'CHANNELS') nodes.at(-1).ch = t.slice(2);
  }
  const rows = L.slice(i + 3).filter(Boolean).map(r => r.split(/\s+/).map(Number)), id = Object.fromEntries(nodes.map((n, k) => [n.name, k]));
  const AX = { X: new V3(1, 0, 0), Y: new V3(0, 1, 0), Z: new V3(0, 0, 1) };
  const pose = row => {
    let c = 0; const R = [], X = [];
    nodes.forEach((n, k) => {
      const q = new Q4(), p = n.off.clone();
      for (const ch of n.ch) { const v = row[c++]; if (ch.endsWith('position')) p[ch[0].toLowerCase()] += v; else q.multiply(new Q4().setFromAxisAngle(AX[ch[0]], v * D2R)); }
      if (n.parent < 0) { R[k] = q; X[k] = p; } else { R[k] = R[n.parent].clone().multiply(q); X[k] = p.applyQuaternion(R[n.parent]).add(X[n.parent]); }
    }); return { R, X };
  };
  const t0 = pose(rows[0]), sId = BONES.map(b => id[MAP[b]]), scale = legLen / (t0.X[id.LeftUpLeg].distanceTo(t0.X[id.LeftLeg]) + t0.X[id.LeftLeg].distanceTo(t0.X[id.LeftFoot]));
  const align = BONES.map((n, b) => { const m = n.match(/^(upperArm|foreArm|upLeg|leg)([LR])$/); if (!m) return new Q4(); const c = B[CHILD[m[1]] + m[2]]; return new Q4().setFromUnitVectors(restDir(b), t0.X[sId[c]].clone().sub(t0.X[sId[b]]).normalize()); });
  for (const s of 'LR') align[B['hand' + s]] = align[B['foreArm' + s]].clone();
  const inv0 = sId.map(k => t0.R[k].clone().invert()), hip0 = J[0].y;
  return rows.slice(1).map(row => {
    const { R, X } = pose(row), W = BONES.map((_, b) => R[sId[b]].clone().multiply(inv0[b]).multiply(align[b]));
    const root = X[0].multiplyScalar(scale);
    return { root, q: W.map((w, b) => b ? W[PARENT[b]].clone().invert().multiply(w) : w.clone()), p: new V3(root.x, root.y - hip0, root.z) };
  });
}
function face(fr, i, j) { // rotate the take so travel between frames i and j points down +z
  const d = fr[j].root.clone().sub(fr[i].root), r = new Q4().setFromAxisAngle(new V3(0, 1, 0), -Math.atan2(d.x, d.z));
  return fr.map(f => ({ p: f.p.clone().applyQuaternion(r), q: f.q.map((q, b) => b ? q : r.clone().multiply(q)) }));
}
const ground = fr => { const ys = fr.map(lowest).sort((a, b) => a - b), k = ys[Math.floor(ys.length * 0.12)]; fr.forEach(f => f.p.y -= k); return fr; };
const poseDist = (a, b) => a.q.reduce((s, q, i) => s + (BONES[i].startsWith('hand') ? 0 : 1 - Math.abs(q.dot(b.q[i]))), 0);
const clips = {};
function loop(name, file, tmin, tmax, { from = 0.12, to = 0.9, frames = 32 } = {}) {
  let fr = loadBVH(file); const n = fr.length, a = Math.floor(n * from), z = Math.floor(n * to); fr = Object.assign(face(fr, a, z));
  let best = [1e9]; const lo = Math.round(tmin * 120), hi = Math.round(tmax * 120);
  for (let i = a; i < z - lo; i += 2) for (let d = lo; d <= hi && i + d + 8 < n; d++) { const s = poseDist(fr[i], fr[i + d]) + poseDist(fr[i + 8], fr[i + d + 8]) + poseDist(fr[Math.max(0, i - 8)], fr[i + d - 8]); if (s < best[0]) best = [s, i, d]; }
  if (best[1] === undefined) throw new Error('no loop in ' + file);
  const [score, i0, d] = best, dist = fr[i0 + d].p.clone().sub(fr[i0].p), speed = Math.hypot(dist.x, dist.z) / (d / 120), out = [];
  const take = x => { const f = at(fr, x), u = (x - i0) / d; f.p.x -= fr[i0].p.x + dist.x * u; f.p.z -= fr[i0].p.z + dist.z * u; return f; };
  const X = Math.min(16, i0);
  for (let k = 0; k < frames; k++) { const x = i0 + k / frames * d, left = i0 + d - x; let f = take(x); if (left < X) { const g = at(fr, x - d), u = (x - i0) / d - 1; g.p.x -= fr[i0].p.x + dist.x * u; g.p.z -= fr[i0].p.z + dist.z * u; f = blend(f, g, (1 - left / X)); } out.push(f); }
  const mx = out.reduce((s, f) => s + f.p.x, 0) / frames, mz = out.reduce((s, f) => s + f.p.z, 0) / frames; out.forEach(f => { f.p.x -= mx; f.p.z -= mz; });
  // phase 0 = left foot furthest forward
  let bi = 0, bz = -1e9; out.forEach((f, k) => { const { X } = fk(f), v = X[B.footL].z - X[B.footR].z; if (v > bz) { bz = v; bi = k; } });
  clips[name] = { fr: ground([...out.slice(bi), ...out.slice(0, bi)]), loop: true, dur: d / 120, speed };
  console.log(name.padEnd(10), file, `period ${(d / 120).toFixed(2)}s speed ${speed.toFixed(2)} m/s score ${score.toFixed(3)}`);
}
function kick(name, file, before, after, pick = 0) {
  let fr = loadBVH(file); const n = fr.length, sp = s => fr.map((f, i) => { if (i < 4 || i > n - 5) return 0; const g = k => { const o = fk(fr[k]).X[B['foot' + s]]; return o; }; return g(i + 3).distanceTo(g(i - 3)) / (6 / 120); });
  const R = sp('R'), L = sp('L'), pk = a => a.reduce((m, v, i) => v > a[m] ? i : m, 0), r = pk(R), l = pk(L), left = L[l] > R[r]; let c = left ? l : r;
  const a = Math.max(0, c - Math.round(before * 120)), z = Math.min(n - 1, c + Math.round(after * 120));
  const hips = i => fr[i].q[0], fwd = new V3(0, 0, 1).applyQuaternion(hips(c)), rt = new Q4().setFromAxisAngle(new V3(0, 1, 0), -Math.atan2(fwd.x, fwd.z));
  let t = fr.slice(a, z + 1).map(f => ({ p: f.p.clone().applyQuaternion(rt), q: f.q.map((q, b) => b ? q : rt.clone().multiply(q)) }));
  const S = 30, sm = t.map((_, i) => { let x = 0, zz = 0, w = 0; for (let k = -S; k <= S; k++) { const g = Math.exp(-k * k / (S * S / 4)), f = t[Math.min(t.length - 1, Math.max(0, i + k))]; x += f.p.x * g; zz += f.p.z * g; w += g; } return [x / w, zz / w]; });
  t.forEach((f, i) => { f.p.x -= sm[i][0]; f.p.z -= sm[i][1]; });
  let out = []; for (let x = 0; x < t.length; x += 120 / FPS) out.push(at(t, x)); if (left) out = mirror(out);
  clips[name] = { fr: ground(out), loop: false, dur: (out.length - 1) / FPS, hit: (c - a) / 120 };
  console.log(name.padEnd(10), file, (left ? 'left→mirrored' : 'right'), `foot ${(left ? L[l] : R[r]).toFixed(1)} m/s hit ${((c - a) / 120).toFixed(2)} of ${((out.length - 1) / FPS).toFixed(2)}`);
}
loop('walk', '35_01', 0.8, 1.35); loop('jog', '35_17', 0.55, 0.9, { from: 0.05, to: 0.98 }); loop('run', '143_01', 0.45, 0.72, { from: 0.02, to: 0.99 });
kick('shoot', '10_02', 0.42, 0.62); kick('pass', '10_05', 0.26, 0.42); kick('volley', '11_01', 0.4, 0.6);

// ------------------------------------------------------------------ keyed poses
// arms/legs: [upper direction, lower direction] in torso / pelvis space. x = character's left, y up, z forward.
const eul = (x, y, z) => new Q4().setFromEuler(new THREE.Euler(x * D2R, y * D2R, z * D2R, 'YXZ'));
const v = a => new V3(...a).normalize(), flip = a => [-a[0], a[1], a[2]];
const NEUTRAL = { hips: [0, 0, 0], rot: [0, 0, 0], spine: [0, 0, 0], neck: [0, 0, 0], armL: [[.22, -1, -.02], [.1, -1, .28]], armR: [[-.22, -1, -.02], [-.1, -1, .28]], legL: [[.08, -1, .06], [.03, -1, -.06]], legR: [[-.08, -1, .06], [-.03, -1, -.06]], footL: 0, footR: 0, feet: 'flat' };
function pose(spec) {
  const s = { ...NEUTRAL, ...spec }, q = BONES.map(() => new Q4()); q[0] = eul(...s.rot);
  const third = s.spine.map(x => x / 3); for (const b of ['spine', 'spine1', 'chest']) q[B[b]] = eul(...third);
  q[B.neck] = eul(...s.neck.map(x => x * 0.45)); q[B.head] = eul(...s.neck.map(x => x * 0.55));
  for (const k of 'LR') {
    const limb = (names, dirs) => {
      const [a, b] = names.map(n => B[n + k]), qa = new Q4().setFromUnitVectors(restDir(a), v(dirs[0]));
      const cur = restDir(b).applyQuaternion(qa), qb = new Q4().setFromUnitVectors(cur, v(dirs[1])).multiply(qa); q[a] = qa; q[b] = qa.clone().invert().multiply(qb); return qb;
    };
    limb(['upperArm', 'foreArm'], s['arm' + k]); if (s['hand' + k]) q[B['hand' + k]] = eul(...s['hand' + k]);
    const shin = limb(['upLeg', 'leg'], s['leg' + k]), world = q[0].clone().multiply(shin);
    const yaw = new Q4().setFromEuler(new THREE.Euler(0, new THREE.Euler().setFromQuaternion(q[0], 'YXZ').y + (k === 'L' ? .12 : -.12), 0));
    if (s.feet === 'flat') q[B['foot' + k]] = world.invert().multiply(yaw).multiply(eul(s['foot' + k], 0, 0)); else q[B['foot' + k]] = eul(s['foot' + k], 0, 0);
    if (s.feet === 'flat' && s['foot' + k] > 0) q[B['toe' + k]] = eul(-s['foot' + k] * 0.9, 0, 0);
  }
  return { p: new V3(...s.hips), q, y: s.y };
}
function keyed(name, keys, opt = {}) {
  const K = keys.map(([t, s]) => { const f = pose(s); if (s.y === undefined) f.p.y += -lowest(f) + (s.lift ?? 0); else f.p.y = s.y - J[0].y; return [t, f]; }), dur = K.at(-1)[0], n = Math.round(dur * FPS), out = [];
  for (let i = 0; i <= n; i++) {
    const t = Math.min(dur, i / FPS); let k = 0; while (k < K.length - 2 && K[k + 1][0] <= t) k++;
    const u = (t - K[k][0]) / (K[k + 1][0] - K[k][0]), e = opt.linear ? u : u * u * (3 - 2 * u) * 0.75 + u * 0.25; out.push(blend(K[k][1], K[k + 1][1], e));
  }
  if (opt.loop) out.pop();
  // soften joints between keys
  if (opt.soft !== 0) { const src = out.slice(), m = src.length; for (let i = 0; i < m; i++) { if (!opt.loop && (i === 0 || i === m - 1)) continue; const a = src[(i + m - 1) % m], b = src[(i + 1) % m]; out[i] = blend(src[i], blend(a, b, 0.5), 0.4); } }
  // nothing may sink into the grass while getting up: lift the frame by the deepest body part
  for (const f of out) { const { X } = fk(f); let y = lowest(f); for (const [b, r] of SOFT) y = Math.min(y, X[b].y - r); if (y < 0) f.p.y -= y; }
  clips[name] = { fr: out, loop: !!opt.loop, dur, hit: opt.hit, hold: opt.hold };
}
const L = (o, d = 1) => o; // readability only
const stand = { legL: [[.13, -1, .10], [.05, -1, -.10]], legR: [[-.13, -1, .04], [-.05, -1, -.08]], armL: [[.30, -1, .0], [.10, -1, .42]], armR: [[-.30, -1, .0], [-.10, -1, .42]] };
keyed('idle', [[0, { ...stand, spine: [3, 0, 0], neck: [-1, 3, 0] }], [1.1, { ...stand, hips: [.012, 0, 0], rot: [0, 2, 1], spine: [5, -2, -1], neck: [-3, -4, 0], armL: [[.33, -1, .02], [.12, -1, .46]] }], [2.2, { ...stand, hips: [-.008, 0, 0], rot: [0, -1, -.6], spine: [3.5, 2, .5], neck: [-1, 6, 0], armR: [[-.33, -1, .02], [-.12, -1, .46]] }], [3.2, { ...stand, spine: [3, 0, 0], neck: [-1, 3, 0] }]], { loop: true });
const hipsHands = { legL: [[.19, -1, .05], [.12, -1, -.06]], legR: [[-.15, -1, .02], [-.09, -1, -.05]], armL: [[.75, -.85, -.32], [-.72, -.55, .50]], armR: [[-.75, -.85, -.32], [.72, -.55, .50]], handL: [0, 0, -25], handR: [0, 0, 25] };
keyed('proud', [[0, { ...hipsHands, spine: [-3, 0, 0], neck: [-2, 0, 0] }], [1.6, { ...hipsHands, hips: [.01, 0, 0], rot: [0, 1, .8], spine: [-1, -1, -.8], neck: [-3, 5, 0] }], [3.2, { ...hipsHands, spine: [-3, 0, 0], neck: [-2, 0, 0] }]], { loop: true });
const guard = { legL: [[.36, -1, .42], [.10, -1, -.42]], legR: [[-.36, -1, .42], [-.10, -1, -.42]], armL: [[.62, -.80, .28], [.36, -.15, .92]], armR: [[-.62, -.80, .28], [-.36, -.15, .92]], spine: [22, 0, 0], neck: [-18, 0, 0] };
keyed('keeper', [[0, guard], [.35, { ...guard, hips: [.02, 0, 0], legL: [[.36, -1, .50], [.10, -1, -.50]] }], [.7, guard], [1.05, { ...guard, hips: [-.02, 0, 0], legR: [[-.36, -1, .50], [-.10, -1, -.50]] }], [1.4, guard]], { loop: true });
// slide tackle: right leg leads, weight on the left hip and hand
const slideLow = { y: .235, rot: [-38, 0, 14], spine: [22, 0, -8], neck: [22, 0, 0], legR: [[-.10, -.52, 1], [-.02, -.55, 1]], legL: [[.42, -.35, .85], [-.55, -.62, -.40]], armL: [[.62, -.75, -.55], [.35, -1, -.30]], armR: [[-.95, .10, .15], [-.60, .35, .60]], feet: 'free', footR: -12, footL: 25 };
keyed('slide', [[0, { rot: [8, 0, 0], legR: [[-.1, -.8, .7], [-.05, -1, -.5]], legL: [[.1, -1, -.2], [.1, -.8, -.7]], armL: [[.4, -.8, .5], [.2, -.3, 1]], armR: [[-.4, -.8, -.6], [-.2, -.9, .2]] }], [.20, { ...slideLow, y: .46, rot: [-20, 0, 8] }], [.34, slideLow], [.85, { ...slideLow, rot: [-34, 0, 12] }], [1.10, { y: .42, rot: [18, 0, 4], spine: [18, 0, 0], legR: [[-.15, -.3, 1], [-.05, -1, -.1]], legL: [[.15, -1, .25], [.05, -.35, -1]], feet: 'free', footL: 40, footR: 0, armL: [[.5, -1, .3], [.2, -1, .3]], armR: [[-.5, -1, .3], [-.2, -1, .4]] }], [1.38, stand]], { hit: .3 });
// keeper dives to his left (+x)
const diveKeys = (hi) => {
  const reach = hi ? [[.55, .95, .12], [.35, 1, .22]] : [[.75, .60, .30], [.55, .75, .45]], reachR = hi ? [[.10, 1, .30], [.25, 1, .28]] : [[.15, .85, .55], [.30, .85, .50]];
  const fly = { y: hi ? 1.18 : .62, rot: [4, 0, hi ? -68 : -76], spine: [-4, 0, -8], neck: [0, 0, -8], armL: reach, armR: reachR, legL: [[.05, -1, .12], [.02, -1, -.25]], legR: [[-.28, -1, .30], [-.10, -1, -.45]], feet: 'free', footL: 35, footR: 35 };
  const land = { ...fly, y: .24, rot: [6, 0, -86], legL: [[.0, -1, .35], [.0, -1, -.35]], legR: [[-.15, -1, .55], [-.05, -1, -.35]] };
  return [[0, guard], [.13, { ...guard, hips: [.10, 0, 0], rot: [6, 0, -20], legL: [[.40, -1, .62], [.25, -1, -.55]], legR: [[-.55, -1, .15], [-.45, -1, -.15]], armL: [[.95, -.1, .3], [.9, .35, .4]], armR: [[-.3, -.6, .7], [.1, .2, 1]] }], [.36, fly], [hi ? .72 : .55, land], [1.15, { ...land, rot: [10, 0, -84], armL: [[.8, .35, .6], [-.1, .4, 1]], armR: [[-.1, .1, 1], [.4, .3, .8]] }], [1.55, { y: .45, rot: [35, 0, -20], spine: [15, 0, 0], legL: [[.2, -.4, 1], [.1, -1, -.2]], legR: [[-.2, -1, .1], [-.1, -.3, -1]], feet: 'free', footL: 0, footR: 40, armL: [[.4, -1, .3], [.2, -.9, .5]], armR: [[-.4, -1, .3], [-.2, -.9, .5]] }], [1.95, guard]];
};
keyed('diveHigh', diveKeys(true), { hit: .36 }); keyed('diveLow', diveKeys(false), { hit: .32 });
clips.diveHighR = { ...clips.diveHigh, fr: mirror(clips.diveHigh.fr) }; clips.diveLowR = { ...clips.diveLow, fr: mirror(clips.diveLow.fr) };
keyed('catch', [[0, guard], [.16, { ...guard, spine: [8, 0, 0], neck: [-8, 0, 0], armL: [[.25, -.2, 1], [-.12, .35, 1]], armR: [[-.25, -.2, 1], [.12, .35, 1]] }], [.42, { ...stand, spine: [14, 0, 0], neck: [6, 0, 0], armL: [[.35, -.9, .45], [-.62, .12, .75]], armR: [[-.35, -.9, .45], [.62, .02, .75]] }], [.7, { ...stand, spine: [10, 0, 0], armL: [[.35, -.95, .32], [-.66, .02, .70]], armR: [[-.35, -.95, .32], [.66, -.06, .70]] }]], { hit: .16 });
keyed('jumpCatch', [[0, guard], [.14, { ...guard, legL: [[.25, -1, .75], [.08, -1, -.75]], legR: [[-.25, -1, .75], [-.08, -1, -.75]] }], [.36, { lift: .42, spine: [-4, 0, 0], neck: [-20, 0, 0], armL: [[.20, 1, .28], [-.10, 1, .22]], armR: [[-.20, 1, .28], [.10, 1, .22]], legL: [[.05, -.75, .65], [.03, -1, -.5]], legR: [[-.05, -1, -.05], [-.03, -1, -.3]], feet: 'free', footL: 30, footR: 35 }], [.62, { ...guard, armL: [[.35, -.4, .8], [-.4, .5, .7]], armR: [[-.35, -.4, .8], [.4, .5, .7]] }], [.95, { ...stand, spine: [10, 0, 0], armL: [[.35, -.95, .32], [-.66, .02, .70]], armR: [[-.35, -.95, .32], [.66, -.06, .70]] }]], { hit: .36 });
keyed('hold', [[0, { ...stand, spine: [6, 0, 0], armL: [[.35, -.95, .32], [-.66, .02, .70]], armR: [[-.35, -.95, .32], [.66, -.06, .70]] }], [1, { ...stand, spine: [8, 3, 0], armL: [[.35, -.95, .34], [-.66, .04, .70]], armR: [[-.35, -.95, .34], [.66, -.04, .70]] }], [2, { ...stand, spine: [6, 0, 0], armL: [[.35, -.95, .32], [-.66, .02, .70]], armR: [[-.35, -.95, .32], [.66, -.06, .70]] }]], { loop: true });
const over = { legL: [[.10, -1, .22], [.05, -1, -.18]], legR: [[-.10, -1, -.18], [-.05, -1, -.30]], footR: 22 };
keyed('throwReady', [[0, { ...over, spine: [-8, 0, 0], neck: [-6, 0, 0], armL: [[.28, .95, -.05], [-.22, .50, -.85]], armR: [[-.28, .95, -.05], [.22, .50, -.85]] }], [1, { ...over, spine: [-10, 0, 0], neck: [-6, 8, 0], armL: [[.28, .95, -.08], [-.22, .48, -.85]], armR: [[-.28, .95, -.08], [.22, .48, -.85]] }], [2, { ...over, spine: [-8, 0, 0], neck: [-6, 0, 0], armL: [[.28, .95, -.05], [-.22, .50, -.85]], armR: [[-.28, .95, -.05], [.22, .50, -.85]] }]], { loop: true });
keyed('throwIn', [[0, { ...over, spine: [-8, 0, 0], armL: [[.28, .95, -.05], [-.22, .50, -.85]], armR: [[-.28, .95, -.05], [.22, .50, -.85]] }], [.18, { ...over, rot: [-6, 0, 0], spine: [-24, 0, 0], armL: [[.28, .95, -.25], [-.22, .25, -1]], armR: [[-.28, .95, -.25], [.22, .25, -1]] }], [.36, { ...over, rot: [8, 0, 0], spine: [14, 0, 0], armL: [[.22, .75, .65], [-.05, .55, .85]], armR: [[-.22, .75, .65], [.05, .55, .85]] }], [.55, { ...over, rot: [12, 0, 0], spine: [30, 0, 0], neck: [-14, 0, 0], armL: [[.22, .05, 1], [.02, -.35, 1]], armR: [[-.22, .05, 1], [-.02, -.35, 1]] }], [.9, stand]], { hit: .34 });
keyed('header', [[0, { ...stand, rot: [10, 0, 0] }], [.13, { rot: [16, 0, 0], legL: [[.12, -1, .75], [.05, -1, -.70]], legR: [[-.12, -1, .65], [-.05, -1, -.70]], armL: [[.4, -.8, -.6], [.2, -.8, -.2]], armR: [[-.4, -.8, -.6], [-.2, -.8, -.2]] }], [.32, { lift: .40, rot: [-8, 0, 0], spine: [-22, 0, 0], neck: [-14, 0, 0], legL: [[.10, -1, -.15], [.05, -.75, -.75]], legR: [[-.10, -1, -.1], [-.05, -.8, -.65]], armL: [[.75, .05, .45], [.35, .35, .85]], armR: [[-.75, .05, .45], [-.35, .35, .85]], feet: 'free', footL: 30, footR: 30 }], [.44, { lift: .43, rot: [6, 0, 0], spine: [24, 0, 0], neck: [20, 0, 0], legL: [[.10, -1, .35], [.05, -1, -.25]], legR: [[-.10, -1, .3], [-.05, -1, -.25]], armL: [[.75, -.45, -.25], [.45, -.2, .6]], armR: [[-.75, -.45, -.25], [-.45, -.2, .6]], feet: 'free', footL: 30, footR: 30 }], [.68, { rot: [8, 0, 0], spine: [12, 0, 0], legL: [[.14, -1, .55], [.05, -1, -.55]], legR: [[-.14, -1, .5], [-.05, -1, -.55]] }], [.95, stand]], { hit: .42 });
const prone = { y: .17, rot: [84, 0, 6], spine: [-10, 0, 0], neck: [-22, 25, 0], armL: [[.75, .55, .25], [-.2, .9, .35]], armR: [[-.75, .45, .25], [.15, .9, .4]], legL: [[.18, -1, .06], [.06, -1, -.05]], legR: [[-.22, -1, .18], [-.1, -.9, -.42]], feet: 'free', footL: 50, footR: 45 };
keyed('fall', [[0, { rot: [14, 0, 0], legL: [[.1, -.9, .6], [.05, -1, -.5]], legR: [[-.1, -1, -.3], [-.05, -.7, -.8]], armL: [[.6, -.5, .6], [.3, .1, 1]], armR: [[-.6, -.5, .6], [-.3, .1, 1]] }], [.22, { y: .62, rot: [48, 0, 5], spine: [4, 0, 0], neck: [-25, 0, 0], legL: [[.12, -1, -.1], [.05, -.7, -.8]], legR: [[-.14, -1, .15], [-.05, -.6, -.9]], armL: [[.4, -.1, 1], [.15, .2, 1]], armR: [[-.4, -.1, 1], [-.15, .2, 1]], feet: 'free', footL: 45, footR: 45 }], [.42, prone], [1.15, { ...prone, neck: [-14, 10, 0] }], [1.55, { y: .44, rot: [48, 0, 0], spine: [18, 0, 0], neck: [-20, 0, 0], legL: [[.15, .1, 1], [.06, -1, -.2]], legR: [[-.12, -.75, .5], [-.05, -.3, -1]], armL: [[.3, -.6, .8], [.15, -1, .4]], armR: [[-.3, -.6, .8], [-.15, -1, .4]], feet: 'free', footL: -10, footR: 40 }], [1.95, stand]]);
keyed('kneeSlide', [[0, { rot: [6, 0, 0], legL: [[.12, -1, .5], [.05, -1, -.6]], legR: [[-.12, -1, .2], [-.05, -.8, -.7]], armL: [[.8, -.3, .1], [.8, .2, .3]], armR: [[-.8, -.3, .1], [-.8, .2, .3]] }], [.30, { y: .50, rot: [-14, 0, 0], spine: [-10, 0, 0], neck: [-12, 0, 0], legL: [[.22, -1, .35], [.05, -.10, -1]], legR: [[-.22, -1, .35], [-.05, -.10, -1]], armL: [[.95, .25, -.15], [.8, .55, .1]], armR: [[-.95, .25, -.15], [-.8, .55, .1]], feet: 'free', footL: 60, footR: 60 }], [1.5, { y: .50, rot: [-20, 0, 0], spine: [-16, 0, 0], neck: [-14, 0, 0], legL: [[.22, -1, .42], [.05, -.10, -1]], legR: [[-.22, -1, .42], [-.05, -.10, -1]], armL: [[.85, .6, -.15], [.7, .8, .0]], armR: [[-.85, .6, -.15], [-.7, .8, .0]], feet: 'free', footL: 60, footR: 60 }], [2.4, { y: .50, rot: [-8, 0, 0], spine: [4, 0, 0], legL: [[.22, -1, .3], [.05, -.10, -1]], legR: [[-.22, -1, .3], [-.05, -.10, -1]], armL: [[.6, .7, .3], [-.1, 1, .2]], armR: [[-.6, .7, .3], [.1, 1, .2]], feet: 'free', footL: 60, footR: 60 }], [3, stand]]);
const up = { armL: [[.48, 1, .05], [.25, 1, .1]], armR: [[-.48, 1, .05], [-.25, 1, .1]], neck: [-14, 0, 0], spine: [-6, 0, 0] }, crouch = { legL: [[.14, -1, .6], [.05, -1, -.6]], legR: [[-.14, -1, .6], [-.05, -1, -.6]], armL: [[.4, -.9, -.4], [.3, -.6, .5]], armR: [[-.4, -.9, -.4], [-.3, -.6, .5]], spine: [14, 0, 0] };
keyed('jumpJoy', [[0, stand], [.16, crouch], [.40, { ...up, lift: .38, legL: [[.12, -.9, .4], [.05, -.8, -.7]], legR: [[-.12, -1, -.1], [-.05, -.75, -.7]], feet: 'free', footL: 30, footR: 30 }], [.66, { ...crouch, ...up, spine: [8, 0, 0] }], [.92, { ...up, lift: .34, legL: [[.12, -1, -.1], [.05, -.75, -.7]], legR: [[-.12, -.9, .4], [-.05, -.8, -.7]], feet: 'free', footL: 30, footR: 30 }], [1.18, { ...crouch, ...up, spine: [8, 0, 0] }], [1.6, { ...stand, ...up }]]);
keyed('armsUp', [[0, { ...stand, ...up }], [.4, { ...stand, ...up, armL: [[.62, .9, .1], [.45, 1, .15]], armR: [[-.62, .9, .1], [-.45, 1, .15]] }], [.8, { ...stand, ...up }]], { loop: true });
keyed('dejected', [[0, { ...stand, spine: [16, 0, 0], neck: [24, 0, 0], armL: [[.75, .30, .45], [-.85, .75, -.15]], armR: [[-.75, .30, .45], [.85, .75, -.15]] }], [1.6, { ...stand, spine: [20, 2, 0], neck: [28, 3, 0], armL: [[.75, .26, .48], [-.85, .75, -.12]], armR: [[-.75, .26, .48], [.85, .75, -.12]] }], [3.2, { ...stand, spine: [16, 0, 0], neck: [24, 0, 0], armL: [[.75, .30, .45], [-.85, .75, -.15]], armR: [[-.75, .30, .45], [.85, .75, -.15]] }]], { loop: true });
keyed('tackle', [[0, { rot: [8, 0, 0], ...stand }], [.14, { rot: [2, 12, 0], spine: [12, -10, 0], legR: [[-.10, -.85, .75], [-.02, -1, .30]], legL: [[.14, -1, .28], [.06, -1, -.5]], armL: [[.6, -.6, .4], [.4, -.1, .8]], armR: [[-.7, -.6, -.4], [-.6, -.4, .3]], footR: -18, footL: 8 }], [.30, { rot: [6, 6, 0], spine: [12, -4, 0], legR: [[-.10, -1, .45], [-.02, -1, -.1]], legL: [[.12, -1, .05], [.05, -1, -.4]], footL: 12 }], [.46, stand]], { hit: .14 });
keyed('whistle', [[0, { ...stand, armR: [[-.65, -.35, .65], [.62, .60, .35]] }], [.7, { ...stand, armR: [[-.65, -.35, .65], [.62, .60, .35]] }]]);
keyed('card', [[0, stand], [.35, { ...stand, spine: [-3, 0, 0], armR: [[-.35, 1, .25], [-.10, 1, .12]] }], [1.5, { ...stand, spine: [-3, 0, 0], armR: [[-.35, 1, .25], [-.10, 1, .12]] }], [1.9, stand]]);

// ------------------------------------------------------------------ export: int16 quats + float hips offset
const chunks = [], meta = { source: 'CMU Graphics Lab Motion Capture Database (walk, jog, run, kicks) and keyed clips', fps: FPS, clips: {} }; let off = 0;
for (const [n, c] of Object.entries(clips)) {
  const a = new Int16Array(c.fr.length * (NB * 4 + 3)); let k = 0;
  for (const f of c.fr) { for (const x of [f.p.x, f.p.y, f.p.z]) a[k++] = Math.round(x * 10000); for (const q of f.q) { q.normalize(); for (const x of [q.x, q.y, q.z, q.w]) a[k++] = Math.round(x * 32767); } }
  meta.clips[n] = { off, n: c.fr.length, dur: +c.dur.toFixed(4), loop: c.loop, hit: c.hit && +c.hit.toFixed(3), speed: c.speed && +c.speed.toFixed(3) }; chunks.push(Buffer.from(a.buffer)); off += a.byteLength;
}
fs.writeFileSync(path.join(OUT, 'anim.bin'), Buffer.concat(chunks)); fs.writeFileSync(path.join(OUT, 'anim.json'), JSON.stringify(meta));
console.log(Object.keys(clips).length, 'clips', off >> 10, 'KB');
