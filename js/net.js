// Two-player protocol. The host's Match is the only real one: it sends snapshots, and the guest
// sends controls and plays the snapshots back a moment later, smoothly. No browser APIs in here.
// Messages may arrive late or out of order, but none are lost.
import { Match } from './sim.js';
export const PROTOCOL = 1;
const EDGES = ['pass', 'shoot', 'lob', 'through', 'switch'], PF = 9, wrap = a => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; }, mix = (a, b, t) => a + (b - a) * t, r = Math.round, num = v => typeof v === 'number' && Number.isFinite(v), clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const isPlayer = v => v && typeof v === 'object' && Array.isArray(v.anims);
const pack = v => isPlayer(v) ? { $: v.id } : Array.isArray(v) ? v.map(pack) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, q]) => [k, pack(q)])) : typeof v === 'number' ? r(v * 1000) / 1000 : v;
const unpack = (v, P) => v && typeof v === 'object' ? ('$' in v ? P[v.$] ?? P[0] : Array.isArray(v) ? v.map(q => unpack(q, P)) : Object.fromEntries(Object.entries(v).map(([k, q]) => [k, unpack(q, P)]))) : v;

/** guest side: turns local controls into small messages. Button presses are counted, so a late message can't lose one. */
export class InputSender {
  constructor(gid) { this.g = gid; this.n = 0; this.c = [0, 0, 0, 0, 0]; this.last = ''; this.at = -1e9; }
  /** returns a message, or null when nothing changed recently */
  pack(inp, now) { EDGES.forEach((k, i) => { if (inp[k + 'Down']) this.c[i]++; }); const b = (inp.sprint ? 1 : 0) | (inp.shoot ? 2 : 0), m = { k: 'i', g: this.g, x: r(inp.mx * 100), z: r(inp.mz * 100), b, e: this.c.slice() }, key = JSON.stringify(m); if (now - this.at < (key === this.last ? 100 : 15)) return null; this.last = key; this.at = now; m.n = ++this.n; return m; }
}
/** host side: the newest controls from the guest, read once per simulation step */
export class InputReceiver {
  constructor() { this.n = 0; this.x = this.z = this.b = 0; this.c = [0, 0, 0, 0, 0]; this.seen = [0, 0, 0, 0, 0]; }
  push(m) { if (!num(m.n) || m.n <= this.n || !num(m.x) || !num(m.z) || !num(m.b) || !Array.isArray(m.e) || m.e.length !== 5 || !m.e.every(num)) return; this.n = m.n; this.x = clamp(m.x, -100, 100) / 100; this.z = clamp(m.z, -100, 100) / 100; this.b = m.b; this.c = m.e; }
  read() { const l = Math.hypot(this.x, this.z), k = l > 1 ? 1 / l : 1, o = { mx: this.x * k, mz: this.z * k, sprint: !!(this.b & 1), shoot: !!(this.b & 2) }; EDGES.forEach((e, i) => { o[e + 'Down'] = this.c[i] > this.seen[i]; this.seen[i] = this.c[i]; }); return o; }
  /** forget presses made while the match was not running */
  drop() { this.seen = this.c.slice(); }
}

/** host side: watches a Match and produces snapshots */
export class SnapshotSender {
  constructor(match, gid, send) { this.m = match; this.g = gid; this.send = send; this.n = 0; this.T = null; this.sent = -1e9; this.ev = []; this.an = []; }
  /** queue events before the local handlers consume them */
  events(list) { for (const e of list) this.ev.push(pack(e)); }
  /** call once per drawn frame, after stepping and before the view takes the animations */
  frame(dt, now) { this.T = this.T === null || Math.abs(this.T + dt * 1000 - now) > 40 ? Math.max(this.T ?? 0, now) : this.T + dt * 1000; for (const p of this.m.players) for (const [name, o] of p.anims) this.an.push([p.id, name, o ? pack(o) : 0]); if (this.T - this.sent >= 32 || this.ev.length) this.flush(now); }
  /** send now if anything is waiting; used while the match itself is not running */
  idle(now) { if (this.ev.length) { this.T = Math.max(this.T ?? 0, now); this.flush(); } }
  flush() {
    const m = this.m, b = m.ball, R = m.restart, p = [], ctl = m.ctl; for (const q of m.players) p.push(r(q.x * 100), r(q.z * 100), r(q.h * 1000), r(q.vx * 20), r(q.vz * 20), r((q.turn || 0) * 20), r((q.accel || 0) * 20), (q.ready ? 1 : 0) | (q.stun > 0 ? 2 : 0) | (q.act?.type === 'dive' ? 4 : 0) | (q.off ? 8 : 0) | (q.done ? 16 : 0), r(q.stamina * 100));
    const s = { k: 's', g: this.g, n: ++this.n, t: r(this.T), st: m.state, c: r(m.clock * 1000), h: m.half, sc: m.score, b: [b.x * 100, b.y * 100, b.z * 100, b.vx * 20, b.vy * 20, b.vz * 20].map(r), o: b.owner?.id ?? -1, hd: b.held ? 1 : 0, l: ctl.map(c => c?.sel?.id ?? -1), pt: m.passTo?.id ?? -1, cg: ctl.map(c => c?.charging ? r(c.charge * 100) : -1), p };
    if (R && m.state === 'restart') s.r = [R.type, R.side, r(R.x * 100), r(R.z * 100), r((R.aim ?? 0) * 1000), R.taker.id, R.go ? 1 : 0]; if (m.state === 'goal') s.w = [m.goalSide, m.party.who.id, r(m.party.x * 100), r(m.party.z * 100), r(m.goalT * 100)];
    if (this.ev.length) { s.e = this.ev; if (this.ev.some(e => ['goal', 'foul', 'halftime', 'fulltime'].includes(e.type))) s.m = { stats: m.stats, scorers: pack(m.scorers), cards: pack(m.cards) }; } if (this.an.length) s.a = this.an; this.ev = []; this.an = []; this.sent = this.T; this.send(s);
  }
}

/** guest side: looks like a Match to the view and the HUD, but is driven by snapshots */
export class RemoteMatch extends Match {
  constructor(o) { super(o); this.gid = o.gid; this.events.length = 0; this.buf = []; this.head = null; this.done = 0; this.minD = null; this.jit = 0; this.live = false; }
  step() {} sendOff() {} secondHalf() {} resumeAfterGoal() {}
  /** take one snapshot message; malformed ones are ignored */
  push(s, now) {
    if (s.g !== this.gid || !num(s.n) || !num(s.t) || !Array.isArray(s.p) || s.p.length !== 22 * PF || !s.p.every(num) || !Array.isArray(s.b) || s.b.length !== 6 || !s.b.every(num) || !Array.isArray(s.l) || !Array.isArray(s.cg) || !Array.isArray(s.sc)) return false;
    const d = now - s.t; this.minD = this.minD === null ? d : Math.min(this.minD + .02, d); this.jit = Math.max(this.jit * .985, Math.min(400, d - this.minD)); let i = this.buf.length; while (i && this.buf[i - 1].n > s.n) i--; this.buf.splice(i, 0, s); this.live = true; return true;
  }
  get delay() { return clamp(this.jit + 42, 45, 300); }
  /** move the playback point forward and fill in this frame's positions */
  advance(now) {
    const B = this.buf; if (!B.length) return; const want = now - this.minD - this.delay; if (this.head === null || Math.abs(want - this.head) > 600) this.head = want; else { const dt = now - this.now; this.head += dt + clamp(want - this.head - dt, -dt * .12, dt * .12); } this.now = now;
    for (const s of B) if (!s.used && s.t <= this.head) { s.used = true; this.apply(s); } let i = 0; while (i + 1 < B.length && B[i + 1].t <= this.head) i++; if (i > 0) { const late = B.slice(0, i).filter(s => !s.used); B.splice(0, i); for (const s of late) this.apply(s); }
    const A = B[0], C = B[1]; if (A.t > this.head && !A.used) return; const u = C && C.t - A.t < 250 ? clamp((this.head - A.t) / (C.t - A.t || 1), 0, 1) : 0, N = u ? C : A, a = A.p, c = N.p;
    for (let j = 0, k = 0; j < 22; j++, k += PF) { const p = this.players[j], far = Math.hypot(a[k] - c[k], a[k + 1] - c[k + 1]) > 200, f = far ? 0 : u; p.x = mix(a[k], c[k], f) / 100; p.z = mix(a[k + 1], c[k + 1], f) / 100; p.h = a[k + 2] / 1000 + wrap((c[k + 2] - a[k + 2]) / 1000) * f; p.vx = mix(a[k + 3], c[k + 3], f) / 20; p.vz = mix(a[k + 4], c[k + 4], f) / 20; p.turn = mix(a[k + 5], c[k + 5], f) / 20; p.accel = mix(a[k + 6], c[k + 6], f) / 20; p.speed = Math.hypot(p.vx, p.vz); }
    const x = A.b, y = N.b, f = Math.hypot(x[0] - y[0], x[2] - y[2]) > 300 ? 0 : u, b = this.ball; b.x = mix(x[0], y[0], f) / 100; b.y = mix(x[1], y[1], f) / 100; b.z = mix(x[2], y[2], f) / 100; b.vx = mix(x[3], y[3], f) / 20; b.vy = mix(x[4], y[4], f) / 20; b.vz = mix(x[5], y[5], f) / 20;
  }
  apply(s) {
    const P = this.players; for (const q of Array.isArray(s.a) ? s.a : []) if (Array.isArray(q) && P[q[0]] && typeof q[1] === 'string') P[q[0]].anims.push([q[1], q[2] || {}]);
    if (s.n > this.done) { this.done = s.n; this.state = String(s.st); this.clock = s.c / 1000; this.half = s.h === 2 ? 2 : 1; this.dir = this.half === 2 ? [-1, 1] : [1, -1]; this.score = [s.sc[0] | 0, s.sc[1] | 0]; this.ball.owner = P[s.o] ?? null; this.ball.held = !!s.hd && !!this.ball.owner; this.passTo = P[s.pt] ?? null; this.ctl.forEach((c, k) => { c.sel = P[s.l[k]] ?? null; c.charging = s.cg[k] >= 0; c.charge = Math.max(0, s.cg[k]) / 100; });
      this.restart = Array.isArray(s.r) ? { type: String(s.r[0]), side: s.r[1] ? 1 : 0, x: s.r[2] / 100, z: s.r[3] / 100, aim: s.r[4] / 1000, taker: P[s.r[5]] ?? P[0], go: !!s.r[6] } : null; if (Array.isArray(s.w)) { this.goalSide = s.w[0] ? 1 : 0; this.party = { who: P[s.w[1]] ?? P[9], x: s.w[2] / 100, z: s.w[3] / 100 }; this.goalT = s.w[4] / 100; }
      P.forEach((p, j) => { const f = s.p[j * PF + 7]; p.ready = !!(f & 1); p.stun = f & 2 ? 1 : 0; p.act = f & 4 ? { type: 'dive' } : null; p.off = !!(f & 8); p.done = !!(f & 16); p.stamina = s.p[j * PF + 8] / 100; }); if (s.m) { const q = unpack(s.m, P); if (Array.isArray(q.stats) && q.stats.length === 2 && Array.isArray(q.scorers) && Array.isArray(q.cards)) { this.stats = q.stats; this.scorers = q.scorers; this.cards = q.cards; } } }
    for (const e of Array.isArray(s.e) ? s.e : []) if (e && typeof e.type === 'string') this.events.push(unpack(e, P));
  }
}
