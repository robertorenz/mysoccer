// Pose sampling and blending for the 22-bone rig. Works directly on quaternions so 22 players stay cheap.
import { rig } from './player-model.js';

let META, DATA, NB, STRIDE, UPPER, MEAN;
export async function loadAnimations() {
  const u = p => new URL('../assets/' + p, import.meta.url), [m, b] = await Promise.all([fetch(u('anim.json')).then(r => r.json()), fetch(u('anim.bin')).then(r => r.arrayBuffer())]);
  META = m; NB = rig().bones.length; STRIDE = NB * 4 + 3; const raw = new Int16Array(b); DATA = new Float32Array(raw.length);
  for (let i = 0; i < raw.length; i++) DATA[i] = i % STRIDE < 3 ? raw[i] / 10000 : raw[i] / 32767;
  UPPER = rig().bones.map(n => /spine1|chest|neck|head|shoulder|Arm|hand/.test(n) ? 1 : n === 'spine' ? .5 : 0);
  // average pose of the run, used to stretch the stride at sprint speed
  const c = clip('run'); MEAN = new Float32Array(STRIDE); const o = c.off / 2; for (let f = 0; f < c.n; f++) for (let k = 0; k < STRIDE; k++) { let v = DATA[o + f * STRIDE + k]; if (k >= 3) { const q = 3 + ((k - 3) >> 2) * 4; let d = 0; for (let j = 0; j < 4; j++) d += DATA[o + q + j] * DATA[o + f * STRIDE + q + j]; if (d < 0) v = -v; } MEAN[k] += v / c.n; } norm(MEAN);
}
export const clip = n => META.clips[n];
export const clipNames = () => Object.keys(META.clips);
function norm(a) { for (let k = 3; k < STRIDE; k += 4) { const l = 1 / (Math.hypot(a[k], a[k + 1], a[k + 2], a[k + 3]) || 1); a[k] *= l; a[k + 1] *= l; a[k + 2] *= l; a[k + 3] *= l; } }

/** out = lerp(out, clip pose at time t, w) with optional per-bone mask */
function sample(name, t, w, out, mask) {
  const c = META.clips[name], o = c.off / 2; let x = c.loop ? ((t / c.dur) % 1 + 1) % 1 * c.n : Math.min(c.n - 1, Math.max(0, t / c.dur * (c.n - 1)));
  const i = Math.floor(x), j = c.loop ? (i + 1) % c.n : Math.min(c.n - 1, i + 1), f = x - i, a = o + (i % c.n) * STRIDE, b = o + j * STRIDE;
  if (!mask) for (let k = 0; k < 3; k++) out[k] += ((DATA[a + k] + (DATA[b + k] - DATA[a + k]) * f) - out[k]) * w;
  for (let n = 0; n < NB; n++) {
    const m = mask ? mask[n] * w : w; if (m <= 0) continue; const k = 3 + n * 4; let d = 0, e = 0; for (let q = 0; q < 4; q++) d += DATA[a + k + q] * DATA[b + k + q];
    const g = d < 0 ? -f : f, v0 = DATA[a + k] * (1 - f) + DATA[b + k] * g, v1 = DATA[a + k + 1] * (1 - f) + DATA[b + k + 1] * g, v2 = DATA[a + k + 2] * (1 - f) + DATA[b + k + 2] * g, v3 = DATA[a + k + 3] * (1 - f) + DATA[b + k + 3] * g;
    e = out[k] * v0 + out[k + 1] * v1 + out[k + 2] * v2 + out[k + 3] * v3; const s = e < 0 ? -m : m, r = 1 - m;
    out[k] = out[k] * r + v0 * s; out[k + 1] = out[k + 1] * r + v1 * s; out[k + 2] = out[k + 2] * r + v2 * s; out[k + 3] = out[k + 3] * r + v3 * s; const l = 1 / (Math.hypot(out[k], out[k + 1], out[k + 2], out[k + 3]) || 1); out[k] *= l; out[k + 1] *= l; out[k + 2] *= l; out[k + 3] *= l;
  }
}
const ramp = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const ease = (v, to, k) => v + (to - v) * k;

export class Animator {
  constructor(model) {
    this.bones = model.bones; this.hips0 = model.bones[0].position.clone(); this.pose = new Float32Array(STRIDE); for (let k = 6; k < STRIDE; k += 4) this.pose[k] = 1;
    this.phase = Math.random(); this.time = Math.random() * 3; this.base = 'idle'; this.idleW = 0; this.idlePrev = 'idle'; this.idleMix = 1; this.action = null; this.old = null; this.oldW = 0; this.over = null; this.overW = 0; this.overName = null; this.twist = 0; this.lean = 0; this.pitch = 0; this.lookY = 0; this.lookP = 0; this.spd = 0;
  }
  /** play a one-shot. opts: rate, fade, out (fade-out), hold (stay on last frame), start */
  play(name, { rate = 1, fade = .1, out = .22, hold = false, start = 0 } = {}) { this.action = { name, t: start, rate, fade, out, hold, w: 0 }; }
  stop(out = .2) { if (this.action) { this.action.hold = false; this.action.end = true; this.action.out = out; } }
  playing(name) { return this.action && (!name || this.action.name === name); }
  /** standing pose used below walking speed */
  setIdle(name) { if (name !== this.base) { this.idlePrev = this.base; this.base = name; this.idleMix = 0; } }
  setUpper(name) { if (name) this.overName = name; this.over = name; }
  /** s: { speed, move (angle of travel relative to facing), turn, accel, look:[yaw,pitch] } */
  update(dt, s) {
    this.time += dt; const p = this.pose; this.spd = ease(this.spd, s.speed, 1 - Math.exp(-dt * 12)); const v = this.spd; let mv = s.move ?? 0, dir = 1; if (Math.abs(mv) > 1.75) { mv -= Math.sign(mv) * Math.PI; dir = -1; }
    this.twist = ease(this.twist, v > .4 ? Math.max(-1.2, Math.min(1.2, mv)) : 0, 1 - Math.exp(-dt * 9));
    const W = META.clips.walk, J = META.clips.jog, R = META.clips.run, wj = ramp(1.5, 2.9, v), wr = ramp(3.3, 5.2, v), amp = 1 + ramp(4.6, 8.2, v) * .42;
    const stride = (W.speed * W.dur * (1 - wj) + J.speed * J.dur * wj) * (1 - wr) + R.speed * R.dur * wr; this.phase += dir * dt * Math.max(v, .5) / (stride * (amp > 1 ? 1 + (amp - 1) * 1.25 : 1)); this.phase -= Math.floor(this.phase);
    this.idleMix = Math.min(1, this.idleMix + dt * 4); if (this.idleMix < 1) { sample(this.idlePrev, this.time, 1, p); sample(this.base, this.time, this.idleMix, p); } else sample(this.base, this.time, 1, p);
    const go = ramp(.15, 1.0, v);
    if (go > 0) { if (go < 1) sample('walk', this.phase * W.dur, go, p); else sample('walk', this.phase * W.dur, 1, p); if (wj > 0) sample('jog', this.phase * J.dur, wj * go, p); if (wr > 0) sample('run', this.phase * R.dur, wr * go, p); }
    if (amp > 1.01) for (let k = 3; k < STRIDE; k += 4) { const n = (k - 3) >> 2; if (n < 6) continue; let d = 0; for (let q = 0; q < 4; q++) d += p[k + q] * MEAN[k + q]; const sg = d < 0 ? -1 : 1; for (let q = 0; q < 4; q++) p[k + q] = MEAN[k + q] * sg + (p[k + q] - MEAN[k + q] * sg) * amp; const l = 1 / Math.hypot(p[k], p[k + 1], p[k + 2], p[k + 3]); for (let q = 0; q < 4; q++) p[k + q] *= l; }
    this.overW = ease(this.overW, this.over ? 1 : 0, 1 - Math.exp(-dt * 10)); if (this.overW > .01 && this.overName) sample(this.overName, this.time, this.overW, p, UPPER);
    let aw = 0; const a = this.action;
    if (a) { a.t += dt * a.rate; const c = META.clips[a.name], left = (c.dur - a.t) / a.rate; a.w = Math.min(1, a.w + dt / a.fade); if (a.end) { a.k = (a.k ?? 1) - dt / a.out; aw = a.w * Math.max(0, a.k); } else aw = a.hold ? a.w : a.w * Math.min(1, Math.max(0, left / a.out)); if (aw > 0) sample(a.name, a.t, ramp(0, 1, aw), p); if ((!a.hold && left <= 0) || (a.end && a.k <= 0)) this.action = null; }
    // write to bones, then layer procedural twist, lean and head tracking
    const B = this.bones; B[0].position.set(this.hips0.x + p[0], this.hips0.y + p[1], this.hips0.z + p[2]); for (let n = 0; n < NB; n++) { const k = 3 + n * 4; B[n].quaternion.set(p[k], p[k + 1], p[k + 2], p[k + 3]); }
    const free = 1 - aw, k = 1 - Math.exp(-dt * 7); this.lean = ease(this.lean, Math.max(-.32, Math.min(.32, -(s.turn ?? 0) * v * .022)), k); this.pitch = ease(this.pitch, Math.max(-.16, Math.min(.2, (s.accel ?? 0) * .022)) + ramp(5, 8, v) * .10, k);
    const tw = this.twist * free * .85; if (Math.abs(tw) > .01) { premulY(B[0].quaternion, tw); for (let n = 1; n <= 3; n++) premulY(B[n].quaternion, -tw / 3); }
    if (free > .01) premulXZ(B[0].quaternion, this.pitch * free, this.lean * free);
    const L = s.look; this.lookY = ease(this.lookY, L ? Math.max(-1.05, Math.min(1.05, L[0])) : 0, 1 - Math.exp(-dt * 6)); this.lookP = ease(this.lookP, L ? L[1] : 0, 1 - Math.exp(-dt * 6)); const hw = free * .5; if (hw > .01) { premulY(B[4].quaternion, this.lookY * hw); premulY(B[5].quaternion, this.lookY * hw); premulXZ(B[5].quaternion, this.lookP * hw, 0); }
  }
}
function premulY(q, a) { const s = Math.sin(a / 2), c = Math.cos(a / 2), { x, y, z, w } = q; q.set(c * x + s * z, c * y + s * w, c * z - s * x, c * w - s * y); }
function premulXZ(q, ax, az) { let s = Math.sin(ax / 2), c = Math.cos(ax / 2), { x, y, z, w } = q, nx = c * x + s * w, ny = c * y - s * z, nz = c * z + s * y, nw = c * w - s * x; s = Math.sin(az / 2); c = Math.cos(az / 2); q.set(c * nx - s * ny, c * ny + s * nx, c * nz + s * nw, c * nw - s * nz); }
