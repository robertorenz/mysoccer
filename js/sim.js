// Match engine: ball physics, rules, team AI, goalkeepers and human control. No rendering in here,
// so whole matches can be simulated from the command line (tools/sim-test.mjs).
//
// Pitch: x runs goal to goal (±52.5), z across (±34), y up. A heading h faces (sin h, cos h) in (x, z).
export const PITCH = { L: 105, W: 68, HL: 52.5, HW: 34, GOAL: 3.66, BAR: 2.44, DEPTH: 2.1, BOX: 16.5, BOXW: 20.16, SIX: 5.5, SIXW: 9.16, SPOT: 11, R: 0.115 };
const { HL, HW, GOAL, BAR, DEPTH, BOX, BOXW, R } = PITCH, G = 9.81, ROLL = 3.1;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x)), mix = (a, b, t) => a + (b - a) * t, hyp = Math.hypot, wrap = a => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };

const FORMS = {
  '4-3-3': [[.03, 0], [.24, .72], [.18, .25], [.18, -.25], [.24, -.72], [.34, 0], [.46, .38], [.48, -.38], [.68, .74], [.74, 0], [.68, -.74]],
  '4-2-3-1': [[.03, 0], [.24, .72], [.18, .25], [.18, -.25], [.24, -.72], [.36, -.24], [.37, .26], [.57, 0], [.61, .72], [.76, 0], [.61, -.72]],
  '4-4-2': [[.03, 0], [.24, .72], [.18, .25], [.18, -.25], [.24, -.72], [.42, .20], [.43, -.22], [.71, -.20], [.51, .76], [.75, .18], [.51, -.76]],
};
const ROLE = ['GK', 'DF', 'DF', 'DF', 'DF', 'MF', 'MF', 'MF', 'FW', 'FW', 'FW'];
export const LEVELS = {
  easy: { speed: .84, think: .62, tackle: .38, error: 2.0, keeper: .66, press: .5 },
  normal: { speed: .95, think: .30, tackle: .74, error: 1.2, keeper: .88, press: .95 },
  hard: { speed: 1.03, think: .16, tackle: 1.08, error: .82, keeper: 1.03, press: 1.15 },
};

export class Match {
  /** opts: { teams:[A,B], human:0|1|null (side at this screen), humans:[bool,bool] (two people), level, halfSeconds, offside, seed } */
  constructor(o) {
    this.teams = o.teams; this.ctl = (o.humans ?? [o.human === 0, o.human === 1]).map(h => h ? { sel: null, charge: 0, charging: false, own: undefined } : null); this.local = o.human ?? null; this.level = LEVELS[o.level ?? 'normal']; this.halfSeconds = o.halfSeconds ?? 120; this.offsideOn = o.offside ?? true; this.seed = o.seed ?? (Math.random() * 1e9 | 0);
    this.score = [0, 0]; this.half = 1; this.clock = 0; this.dir = [1, -1]; this.events = []; this.t = 0; this.state = 'kickoff'; this.scorers = []; this.cards = [];
    const st = () => ({ shots: 0, onTarget: 0, passes: 0, good: 0, corners: 0, fouls: 0, offsides: 0, saves: 0, tackles: 0, poss: 0 }); this.stats = [st(), st()];
    this.ball = { x: 0, y: R, z: 0, vx: 0, vy: 0, vz: 0, curve: 0, owner: null, last: null, lastSide: 0 }; this.players = [];
    for (let s = 0; s < 2; s++) {
      const [att, mid, def, pace] = this.teams[s].rate, F = FORMS[this.teams[s].form], cpu = !this.ctl[s], L = this.level;
      for (let i = 0; i < 11; i++) {
        const role = ROLE[i], v = () => (this.rnd() - .5) * 8, main = role === 'FW' ? att : role === 'MF' ? mid : def, k = cpu ? L.speed : 1;
        this.players.push({ id: s * 11 + i, side: s, i, role, base: F[i], x: 0, z: 0, vx: 0, vz: 0, h: 0, tx: 0, tz: 0, want: 0, face: null, stamina: 1, top: (7.0 + (pace + v() - 75) * .055 + (role === 'FW' ? .35 : 0)) * k, jog: 5.3 * k, shoot: (role === 'FW' ? att : role === 'MF' ? (att + mid) / 2 - 4 : att - 14) + v(), pass: (role === 'MF' ? mid + 3 : (mid + main) / 2) + v(), tackle: (role === 'DF' ? def + 2 : role === 'MF' ? (def + mid) / 2 - 3 : def - 16) + v(), drib: (role === 'FW' ? att + 1 : role === 'MF' ? mid : def - 9) + v(), keep: def + v() * .5, cool: 0, stun: 0, act: null, think: this.rnd() * .3, run: 0, yellow: 0, off: false, anims: [], speed: 0, accel: 0, turn: 0 });
      }
    }
    this.ctl.forEach((c, k) => { if (c) c.sel = this.team(k)[9]; }); this.poss = 0; this.passTo = null; this.pred = []; this.restart = null; this.firstKick = 0; this.placeKickoff(0);
  }
  rnd() { this.seed = (this.seed + 0x6D2B79F5) | 0; let t = Math.imul(this.seed ^ (this.seed >>> 15), 1 | this.seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
  gauss() { return (this.rnd() + this.rnd() + this.rnd() - 1.5) * 1.15; }
  team(s) { return this.players.slice(s * 11, s * 11 + 11); }
  /** players still on the pitch; cached, so callers that sort must copy */
  on(s) { return (this.onCache ??= [0, 1].map(k => this.team(k).filter(p => !p.off)))[s]; }
  emit(type, d = {}) { this.events.push({ type, ...d }); }
  minute() { const m = (this.half - 1) * 45 + this.clock / this.halfSeconds * 45, cap = this.half * 45; return { m: Math.min(cap, Math.floor(m) + (this.state === 'play' || m > 0 ? 0 : 0)), extra: m > cap ? Math.ceil(m - cap) : 0, s: Math.floor((m % 1) * 60) }; }
  goalX(side) { return this.dir[side] * HL; } // goal that `side` attacks
  dist(p, x, z) { return hyp(p.x - x, p.z - z); }
  /** the side played at this screen; setting it hands every other side to the computer */
  get human() { return this.local; }
  set human(v) { this.local = v; this.ctl = this.ctl.map((c, s) => s === v ? c ?? { sel: this.nearest(s, this.ball.x, this.ball.z, p => p.i > 0), charge: 0, charging: false } : null); }
  get sel() { return this.ctl[this.local]?.sel ?? null; }
  get charge() { return this.ctl[this.local]?.charge ?? 0; }
  get charging() { return this.ctl[this.local]?.charging ?? false; }
  uncharge() { for (const c of this.ctl) if (c) c.charging = false; }
  isHuman(p) { return this.ctl[p.side]?.sel === p; }
  lvl(p) { return this.ctl[p.side] ? null : this.level; }

  // ------------------------------------------------------------ set-up and restarts
  put(p, x, z, h) { p.x = x; p.z = z; p.vx = p.vz = 0; p.h = h; p.act = null; p.stun = 0; p.cool = 0; p.speed = 0; p.anims.push(['reset']); }
  placeKickoff(side) {
    this.state = 'restart'; const b = this.ball; Object.assign(b, { x: 0, y: R, z: 0, vx: 0, vy: 0, vz: 0, curve: 0, owner: null, last: null }); let taker;
    for (const p of this.players) { if (p.off) continue; const d = this.dir[p.side]; let x = (p.base[0] * .92 - .5) * HL * 2 * .52 - 25.5 * .5, z = p.base[1] * 30; x = Math.min(-1.5 - (p.role === 'FW' ? 0 : 6), -HL + p.base[0] * HL * .98); if (p.i === 0) x = -HL + 3; if (p.role === 'FW' && p.side !== side) x = Math.min(x, -9.6); this.put(p, x * d, z * d, Math.atan2(d, 0)); }
    taker = this.on(side).find(p => p.i === 9) ?? this.on(side).at(-1); const mate = this.on(side).find(p => p.i === 7) ?? this.on(side)[5]; this.put(taker, -.55 * this.dir[side], 0, Math.atan2(this.dir[side], 0)); this.put(mate, -5 * this.dir[side], 3.5, Math.atan2(this.dir[side], -.4));
    this.restart = { type: 'kickoff', side, x: 0, z: 0, taker, t: 0 }; this.b0 = null; this.afterRestart(side);
  }
  afterRestart(side) { this.ctl.forEach((c, k) => { if (c) { c.sel = side === k ? this.restart.taker : this.nearest(k, this.ball.x, this.ball.z, p => p.i > 0); c.charging = false; c.charge = 0; } }); this.passTo = null; this.offs = null; this.poss = side ? -.6 : .6; this.emit('restart', { kind: this.restart.type, side, taker: this.restart.taker }); }
  /** stop play and set up a dead ball after a short pause */
  dead(type, side, x, z, delay = 1.25, extra = {}) { if (this.state !== 'play') return; this.state = 'dead'; this.next = { type, side, x, z, t: delay, faded: false, ...extra }; this.uncharge(); if (type !== 'throw' || extra.why) this.emit('whistle', { n: 1 }); this.emit('dead', { kind: type, side, ...extra }); }
  setRestart({ type, side, x, z }) {
    const b = this.ball, d = this.dir[side], gx = d * HL; Object.assign(b, { x, y: R, z, vx: 0, vy: 0, vz: 0, curve: 0, owner: null, last: null, spin: 0 }); this.state = 'restart'; for (const p of this.players) p.anims.push(['reset']);
    const own = this.on(side), opp = this.on(1 - side), gap = type === 'throw' ? 3 : 9.4; this.poss = side ? -1 : 1; let taker;
    for (const p of this.players) if (!p.off) { this.shape(p); this.put(p, p.tx, p.tz, Math.atan2(x - p.tx, z - p.tz)); }
    if (type === 'goalkick') taker = own.find(p => p.i === 0);
    else if (type === 'penalty') taker = own.slice().sort((a, c) => c.shoot - a.shoot)[0];
    else if (type === 'corner') taker = own.find(p => p.i === (z * d > 0 ? 8 : 10)) ?? own.at(-1);
    else if (type === 'free') taker = Math.abs(gx - x) < 30 ? own.slice(1).sort((a, c) => c.shoot + c.pass - a.shoot - a.pass)[0] : own.slice(1).sort((a, c) => this.dist(a, x, z) - this.dist(c, x, z))[0];
    else taker = own.slice(1).sort((a, c) => this.dist(a, x, z) - this.dist(c, x, z))[0];
    let aim = Math.atan2(d * 10, -z * .6 / 3);
    if (type === 'corner') {
      const spots = [[6, 1.5], [7.5, -3.5], [9.5, 4], [11, -1], [5, -5], [17, 7], [19, -6]], A = own.filter(p => p !== taker && p.i > 0).sort((a, c) => c.base[0] - a.base[0]), D = opp.filter(p => p.i > 0).sort((a, c) => a.base[0] - c.base[0]);
      A.slice(0, 7).forEach((p, k) => this.put(p, gx - d * (spots[k][0] + this.rnd()), spots[k][1] + this.rnd(), 0)); D.slice(0, 7).forEach((p, k) => this.put(p, gx - d * (spots[k][0] - 1.1), spots[k][1] + (this.rnd() - .5), 0)); aim = Math.atan2(-d * .16, -Math.sign(z)); for (const p of [...A, ...D]) p.h = Math.atan2(x - p.x, z - p.z);
    }
    if (type === 'penalty') {
      const out = this.players.filter(p => !p.off && p !== taker && !(p.side !== side && p.i === 0)); out.forEach((p, k) => { const a = (k / (out.length - 1) - .5) * 34; this.put(p, gx - d * (BOX + 1.5 + (k % 3) * 1.6), a, 0); p.h = Math.atan2(gx - p.x, -p.z); });
      const gk = opp.find(p => p.i === 0); this.put(gk, gx - d * .25, 0, Math.atan2(-d, 0)); aim = Math.atan2(d, 0);
    }
    if (type === 'free') {
      aim = Math.atan2(gx - x, -z); const D = hyp(gx - x, z);
      if (D < 32) { const n = D < 24 ? 4 : 3, ux = (gx - x) / D, uz = -z / D, W = opp.filter(p => p.i > 0).sort((a, c) => this.dist(a, x, z) - this.dist(c, x, z)).slice(0, n); W.forEach((p, k) => { const o = (k - (n - 1) / 2) * .72 + .5 * Math.sign(z || 1); this.put(p, x + ux * 9.4 - uz * o, z + uz * 9.4 + ux * o, Math.atan2(-ux, -uz)); p.wall = true; }); }
    }
    if (type === 'throw') { aim = Math.atan2(d * .5, -Math.sign(z)); own.filter(p => p !== taker && p.i > 0).sort((a, c) => this.dist(a, x, z) - this.dist(c, x, z)).slice(0, 3).forEach((p, k) => { const a = [[6, 5], [-5, 8], [1, 12]][k]; this.put(p, clamp(x + d * a[0], -HL + 1, HL - 1), z - Math.sign(z) * a[1], 0); p.h = Math.atan2(x - p.x, z - p.z); }); }
    if (type === 'goalkick') aim = Math.atan2(d, 0);
    const back = type === 'throw' ? .25 : type === 'penalty' ? 2.6 : type === 'free' || type === 'corner' ? 1.9 : 1.6; this.put(taker, x - Math.sin(aim) * back, z - Math.cos(aim) * back + (type === 'penalty' ? .5 : 0), aim); taker.wall = false;
    for (const p of opp) { if (p.wall || (type === 'penalty' && p.i === 0)) continue; const q = this.dist(p, x, z); if (q < gap) { const k = gap / Math.max(q, .3); p.x = x + (p.x - x) * k; p.z = clamp(z + (p.z - z) * k, -HW, HW); } }
    this.restart = { type, side, x, z, taker, t: 0, aim }; if (type === 'throw') { taker.anims.push(['throwReady']); b.y = 2.05; } this.afterRestart(side);
  }

  // ------------------------------------------------------------ main step
  /** inp: this screen's controls, or [side 0, side 1] when two people play */
  step(dt, inp = null) {
    this.t += dt; const b = this.ball, inps = Array.isArray(inp) ? inp : [this.local === 0 ? inp : null, this.local === 1 ? inp : null];
    if (this.state === 'dead') { const n = this.next; n.t -= dt; if (!n.faded && n.t < .32) { n.faded = true; this.emit('fade'); } if (n.t <= 0) { this.next = null; if (n.type === 'kickoff') { this.placeKickoff(n.side); } else if (n.type === 'half' || n.type === 'full') this.finishHalf(n.type); else this.setRestart(n); return; } }
    if (this.state === 'break') return;
    if (this.state === 'restart') this.stepRestart(dt, inps[this.restart.side]);
    if (this.state === 'play') { this.clock += dt; this.stats[b.lastSide].poss += dt; this.checkTime(); for (const k of this.even ? [0, 1] : [1, 0]) this.control(dt, inps[k], k); }
    if (this.state === 'goal') this.stepGoal(dt);
    this.predict(); this.poss = mix(this.poss, (b.owner ? b.owner.side : b.lastSide) ? -1 : 1, 1 - Math.exp(-dt * 1.6)); this.roles();
    this.even = !this.even; const seq = this.even ? this.players : (this.reversed ??= this.players.slice().reverse()); this.seq = seq; // alternate who moves first, so neither side gets fresher information
    for (const p of seq) if (!p.off) this.stepPlayer(p, dt, inps[p.side]); this.separate(); this.stepBall(dt);
    if (this.state === 'play') { this.contact(dt); this.rules(); }
  }
  checkTime() { const over = this.clock - this.halfSeconds; if (over < 0) return; const b = this.ball, hot = Math.abs(b.x) > HL - 26; if ((!hot && over > .5) || over > 7) { const t = this.half === 1 ? 'half' : 'full'; this.state = 'dead'; this.next = { type: t, t: 1.9 }; this.emit('whistle', { n: this.half === 1 ? 2 : 3 }); this.emit('dead', { kind: t }); } }
  finishHalf(t) { this.state = 'break'; this.emit(t === 'half' ? 'halftime' : 'fulltime'); }
  secondHalf() { this.half = 2; this.clock = 0; this.dir = [-1, 1]; for (const p of this.players) p.stamina = Math.min(1, p.stamina + .35); this.placeKickoff(1); }

  stepRestart(dt, inp) {
    const r = this.restart, b = this.ball, p = r.taker; r.t += dt; const c = this.ctl[r.side], hum = !!c;
    if (r.go) return; // the taker is already in his run-up
    if (hum && inp) {
      if (inp.mx || inp.mz) { const want = Math.atan2(inp.mx, inp.mz); r.aim = r.aim === undefined ? want : r.aim + clamp(wrap(want - r.aim), -dt * 3.2, dt * 3.2); r.aimed = true; if (r.type !== 'kickoff') { const back = hyp(p.x - r.x, p.z - r.z), a = r.type === 'penalty' ? Math.atan2(this.dir[r.side], 0) : r.aim; if (r.type !== 'penalty') { p.x = r.x - Math.sin(a) * back; p.z = r.z - Math.cos(a) * back; p.h = a; } } }
      if (inp.shootDown && r.type !== 'throw' && r.type !== 'kickoff') { c.charging = true; c.charge = 0; }
      if (c.charging) { c.charge = Math.min(1, c.charge + dt / .85); if (!inp.shoot || c.charge >= 1) { this.take(r, 'shoot', c.charge, inp); c.charging = false; return; } }
      else if (inp.passDown) return this.take(r, 'pass', 0, inp); else if (inp.lobDown) return this.take(r, 'lob', 0, inp); else if (inp.throughDown) return this.take(r, 'pass', 0, inp);
      if (r.t > 12) this.take(r, r.type === 'penalty' ? 'shoot' : r.type === 'corner' ? 'lob' : 'pass', .6, null);
    } else if (r.t > (r.type === 'kickoff' ? 1.1 : r.type === 'penalty' ? 2.0 : 1.35)) {
      const D = hyp(this.goalX(r.side) - r.x, r.z); this.take(r, r.type === 'penalty' || (r.type === 'free' && D < 28) ? 'shoot' : r.type === 'corner' || (r.type === 'goalkick' && this.rnd() < .5) || (r.type === 'free' && D < 48 && this.rnd() < .6) ? 'lob' : 'pass', .62 + this.rnd() * .2, null);
    }
  }
  take(r, kind, power, inp) {
    const p = r.taker, wait = r.type === 'throw' ? .34 : r.type === 'kickoff' ? .16 : r.type === 'penalty' ? .62 : .5; r.go = true; p.act = { type: 'setpiece', t: wait, total: wait, kind, power, r, sx: p.x, sz: p.z, stick: inp && (inp.mx || inp.mz) ? [inp.mx, inp.mz] : null };
    if (r.type === 'throw') p.anims.push(['throwIn', { rate: 1 }]); else if (r.type === 'kickoff') p.anims.push(['pass', { start: .1 }]); else p.anims.push(['shoot', { start: Math.max(0, .42 - wait), delay: Math.max(0, wait - .42) }]);
    if (r.type === 'penalty') this.penaltyGuess = { z: null, t: wait - .02 };
  }

  // ------------------------------------------------------------ team shape
  /** where a player should be for the current ball position and phase of play */
  shape(p) {
    const d = this.dir[p.side], b = this.ball, bx = clamp((b.x * d + HL) / (2 * HL), 0, 1), bz = b.z / HW * d, ph = p.side ? -this.poss : this.poss, [fx, fz] = p.base; if (p.i === 0) return this.keeperSpot(p);
    let x = .5 + (fx - .46) * (ph > 0 ? 1.0 : .82) + (bx - .5) * .62 + ph * .055, z = fz * (ph > 0 ? 1 : .72) + bz * (ph > 0 ? .20 : .34);
    if (p.role === 'DF') x = clamp(x, .07, ph > 0 ? .56 : .46); else if (p.role === 'MF') x = clamp(x, .15, .80); else x = clamp(x, ph > 0 ? .36 : .30, .93);
    if (p.role === 'FW' && ph > .2) { p.run -= .016; if (p.run < -2.2 && this.rnd() < .02) p.run = 1.3 + this.rnd(); if (p.run > 0) x += .13; if (bx > .72 && p.i !== 9) z *= Math.sign(b.z * d) === Math.sign(fz) ? 1 : .42; if (bx > .66) x = Math.max(x, .87 + (p.i === 9 ? .04 : 0)); }
    if (p.role === 'MF' && ph > .3 && bx > .66 && p.i !== 5) x = Math.max(x, .74 + (p.i === 7 ? .08 : 0));
    if ((p.i === 1 || p.i === 4) && ph > .4 && bx > .45 && Math.sign(bz) === Math.sign(fz)) x += .10;
    let X = (x * 2 - 1) * HL * d; const Z = clamp(z, -.94, .94) * HW * d;
    if (ph > 0 && this.offsideOn && p.role !== 'DF') { const line = this.offLine(p.side) - .7; if (X * d > line && this.passTo !== p) X = line * d; }
    p.tx = X; p.tz = Z;
  }
  offLine(side) { const d = this.dir[side], xs = this.on(1 - side).map(p => p.x * d).sort((a, b) => b - a); return Math.max(0, xs[1] ?? HL, this.ball.x * d); }
  nearest(side, x, z, ok = () => true) { let m = null, bd = 1e9; for (const p of this.on(side)) { if (!ok(p)) continue; const q = this.dist(p, x, z) + (p.stun > 0 ? 6 : 0); if (q < bd) { bd = q; m = p; } } return m; }
  /** sample the free ball's path so players can meet it */
  predict() {
    const b = this.ball, P = this.pred; P.length = 0; if (b.owner) return; let { x, y, z, vx, vy, vz } = b, c = b.curve; const h = .1;
    for (let i = 0; i < 36; i++) { P.push(x, y, z); const s = hyp(vx, vz); if (y > R + .02 || vy > .5) { vy -= G * h; const k = 1 - .0105 * hyp(s, vy) * h; vx *= k; vz *= k; vx += -vz * c * h; vz += vx * c * h; y += vy * h; if (y < R) { y = R; vy = Math.abs(vy) * .56; if (vy < 1) vy = 0; vx *= .8; vz *= .8; } } else { const n = Math.max(0, s - ROLL * h), k = s > 0 ? n / s : 0; vx *= k; vz *= k; } x += vx * h; z += vz * h; }
  }
  meet(p, reach = 1.5) { if (!this.pred.length) this.predict(); if (!this.pred.length) return { t: this.dist(p, this.ball.x, this.ball.z) / p.top, x: this.ball.x, z: this.ball.z, y: this.ball.y }; const P = this.pred, s = p.top * .93; for (let i = 0; i < P.length; i += 3) { if (P[i + 1] > reach) continue; const t = i / 30, q = hyp(P[i] - p.x, P[i + 2] - p.z); if (q <= s * Math.max(0, t - .12) + .55) return { t, x: P[i], z: P[i + 2], y: P[i + 1] }; } const n = P.length - 3; return { t: 3.6 + hyp(P[n] - p.x, P[n + 2] - p.z) / s, x: P[n], z: P[n + 2], y: P[n + 1] }; }
  /** choose who chases, who covers, once per step */
  roles() {
    const b = this.ball; this.chase = [null, null]; this.cover = [null, null]; if (this.state !== 'play') return;
    for (let s = 0; s < 2; s++) {
      const ps = this.on(s).filter(p => p.stun <= 0 && p.i > 0); if (!ps.length) continue;
      if (b.owner) { if (b.owner.side === s) continue; const gx = -this.dir[s] * HL, o = b.owner, val = p => this.dist(p, b.x + (gx - b.x) * .04, b.z) + (Math.abs(p.x - gx) > Math.abs(o.x - gx) ? 2.5 : 0) + (p === this.chaser?.[s] ? -1.2 : 0); ps.sort((a, c) => val(a) - val(c)); this.chase[s] = ps[0]; this.cover[s] = ps[1]; }
      else { const m = ps.map(p => [p, this.meet(p, 2.2).t - (p === this.passTo ? .5 : 0) - (p === this.chaser?.[s] ? .12 : 0)]).sort((a, c) => a[1] - c[1]); this.chase[s] = m[0][0]; this.cover[s] = m[1]?.[0]; }
    }
    this.chaser = this.chase.slice();
  }

  // ------------------------------------------------------------ per-player update
  stepPlayer(p, dt, inp) {
    p.cool = Math.max(0, p.cool - dt); const b = this.ball, hum = this.isHuman(p); p.sprint = false; p.face = null;
    if (p.stun > 0) { p.stun -= dt; const k = Math.exp(-dt * (p.slideV ? 1.9 : 4)); p.vx *= k; p.vz *= k; if (p.stun <= 0) p.slideV = 0; return this.move(p, dt, p.vx, p.vz, true); }
    if (p.act) { this.stepAct(p, dt); if (p.stun > 0) return; if (p.act?.type === 'dive') return; if (p.act?.type === 'setpiece') return; }
    let wx = 0, wz = 0;
    if (this.state === 'goal') { [wx, wz] = this.celebrate(p); return this.move(p, dt, wx, wz); }
    if (this.state !== 'play') { if (this.state === 'dead') { const k = .3; return this.move(p, dt, p.vx * k, p.vz * k); } if (p.i === 0 && this.restart?.type === 'penalty') return this.penaltyKeeper(p, dt); p.face = Math.atan2(b.x - p.x, b.z - p.z); return this.move(p, dt, 0, 0); }
    if (p.i === 0 && !(b.owner === p && hum)) return this.keeper(p, dt);
    if (hum && inp) {
      const m = hyp(inp.mx, inp.mz); let ux = m > .15 ? inp.mx / Math.max(1, m) : 0, uz = m > .15 ? inp.mz / Math.max(1, m) : 0, sp = inp.sprint && p.stamina > .06; const assist = !b.owner && (this.passTo === p || m <= .15) && this.chase[p.side] === p;
      if (assist) { const q = this.meet(p, 1.3), dx = q.x - p.x, dz = q.z - p.z, D = hyp(dx, dz), a = m > .15 ? .72 : 1; if (D > .25) { ux = ux * (1 - a) + dx / D * a; uz = uz * (1 - a) + dz / D * a; const need = D / Math.max(.15, q.t); if (need > p.jog) sp = true; const n = hyp(ux, uz) || 1, sc = clamp(need / p.jog * 1.1, .45, 1); ux = ux / n * sc; uz = uz / n * sc; } else p.face = Math.atan2(b.x - p.x, b.z - p.z); }
      const v = (sp ? this.topSpeed(p) : p.jog) * (b.owner === p ? .92 : 1); p.sprint = sp && hyp(ux, uz) > .1; if (b.owner && b.owner.side !== p.side && !sp && this.dist(p, b.x, b.z) < 9) p.face = Math.atan2(b.x - p.x, b.z - p.z);
      if (p.act?.type === 'kick') { ux *= .55; uz *= .55; } return this.move(p, dt, ux * v, uz * v);
    }
    if (b.owner === p) return this.carrier(p, dt);
    this.shape(p); let sp = p.jog * .8; const mine = b.owner ? b.owner.side === p.side : null;
    if (this.chase[p.side] === p && mine !== true) {
      if (b.owner) { // press: stay goal side, close down, then bite
        const o = b.owner, gx = -this.dir[p.side] * HL, D = hyp(gx - b.x, b.z) || 1, q = this.dist(p, b.x, b.z), off = q > 3 ? 1.3 : .35, L = this.lvl(p); p.tx = b.x + o.vx * .22 + (gx - b.x) / D * off; p.tz = b.z + o.vz * .22 + (-b.z) / D * off; sp = q > 2.2 ? this.topSpeed(p) : p.jog; p.sprint = q > 5; const own = (b.x * this.dir[p.side]) < 8; if (!own && q > 6) sp = p.jog * (.78 + .16 * (L?.press ?? 1)); if (q < 4) p.face = Math.atan2(b.x - p.x, b.z - p.z);
        if (q < 1.25 && p.cool <= 0 && !this.ctl[p.side]) this.standTackle(p); else if (q < 1.15 && p.cool <= 0 && this.rnd() < dt * .7) this.standTackle(p);
        else if (!this.ctl[p.side] && q > 1.3 && q < 2.3 && p.cool <= 0 && hyp(o.vx, o.vz) > 5.5 && this.rnd() < dt * .32 * (L?.tackle ?? 1) && !this.inBox(b.x, b.z, 1 - p.side)) this.slide(p, Math.atan2(b.x + o.vx * .25 - p.x, b.z + o.vz * .25 - p.z));
      } else { const m = this.meet(p, 2.3); p.tx = m.x; p.tz = m.z; const D = this.dist(p, m.x, m.z); sp = Math.max(p.jog * .7, Math.min(this.topSpeed(p), D / Math.max(.12, m.t) * 1.15)); p.sprint = sp > p.jog * 1.1; }
    } else if (this.cover[p.side] === p && mine === false) { const gx = -this.dir[p.side] * HL, D = hyp(gx - b.x, b.z) || 1; p.tx = b.x + (gx - b.x) / D * 6.5; p.tz = b.z - b.z / D * 6.5; sp = p.jog; }
    else if (mine === false || (mine === null && b.lastSide !== p.side)) { // mark goal side of the nearest threat
      let m = null, bd = p.role === 'DF' ? 9 : 6; for (const o of this.on(1 - p.side)) { if (o === b.owner || o.i === 0) continue; const q = hyp(o.x - p.tx, o.z - p.tz); if (q < bd) { bd = q; m = o; } } if (m) { const gx = -this.dir[p.side] * HL, D = hyp(gx - m.x, m.z) || 1, k = p.role === 'DF' ? .55 : .35; p.tx = mix(p.tx, m.x + (gx - m.x) / D * 1.8, k); p.tz = mix(p.tz, m.z - m.z / D * 1.8, k); } sp = p.jog;
    } else if (mine && b.owner) { // offer an angle
      const o = b.owner, q = this.dist(p, o.x, o.z); if (q < 6 && p.role !== 'DF') { p.tx += (p.x - o.x) / q * 5; p.tz += (p.z - o.z) / q * 5; } let n = null, nd = 3.6; for (const e of this.on(1 - p.side)) { const w = hyp(e.x - p.x, e.z - p.z); if (w < nd) { nd = w; n = e; } } if (n) { p.tx += (p.x - n.x) * .9; p.tz += (p.z - n.z) * .9; } sp = p.run > 0 ? this.topSpeed(p) : p.jog;
    }
    const dx = p.tx - p.x, dz = p.tz - p.z, D = hyp(dx, dz); if (D > 14) sp = Math.max(sp, p.jog); if (D > 24 && p.stamina > .4) sp = this.topSpeed(p) * .92;
    if (D < .5) { p.face ??= Math.atan2(b.x - p.x, b.z - p.z); return this.move(p, dt, 0, 0); } const v = Math.min(sp, D * 2.2); if (v < 2.6) p.face ??= Math.atan2(b.x - p.x, b.z - p.z); this.move(p, dt, dx / D * v, dz / D * v);
  }
  topSpeed(p) { return p.top * (.82 + .18 * Math.min(1, p.stamina * 1.8)) * (this.ball.owner === p ? .965 : 1); }
  move(p, dt, wx, wz, free = false) {
    const ax = wx - p.vx, az = wz - p.vz, a = hyp(ax, az), v0 = hyp(p.vx, p.vz), lim = (v0 < 3 ? 17 : 12.5) * dt; if (!free) { const k = a > lim ? lim / a : 1; p.vx += ax * k; p.vz += az * k; }
    p.x = clamp(p.x + p.vx * dt, -HL - 4, HL + 4); p.z = clamp(p.z + p.vz * dt, -HW - 4, HW + 4); const v = hyp(p.vx, p.vz); p.accel = mix(p.accel, (v - v0) / dt, .12); p.speed = v;
    if (!free) { const want = p.face ?? (v > .35 ? Math.atan2(p.vx, p.vz) : p.h), d = wrap(want - p.h), r = (v > 6 ? 7.5 : 10.5) * dt, s = clamp(d, -r, r); p.h = wrap(p.h + s); p.turn = mix(p.turn, s / dt, .15); }
    p.stamina = clamp(p.stamina + (v > p.jog * 1.12 ? -.021 : v < 3 ? .016 : .005) * dt * 120 / Math.max(60, this.halfSeconds) * 1.6, 0, 1);
  }
  separate() { const P = this.players; for (let i = 0; i < P.length; i++) for (let j = i + 1; j < P.length; j++) { const a = P[i], b = P[j]; if (a.off || b.off) continue; const dx = b.x - a.x, dz = b.z - a.z, q = dx * dx + dz * dz; if (q < .55 && q > 1e-6) { if (a.act?.type === 'dive' || b.act?.type === 'dive' || a.slideV || b.slideV) continue; const d = Math.sqrt(q), k = (.742 - d) / d * .5; a.x -= dx * k; a.z -= dz * k; b.x += dx * k; b.z += dz * k; } } }
  inBox(x, z, side) { return Math.abs(z) < BOXW && x * this.dir[side] > HL - BOX && x * this.dir[side] < HL + .5; } // box attacked by `side`

  // ------------------------------------------------------------ kicking
  kick(p, kind, o = {}) { if (p.act) return; const w = kind === 'shoot' ? .17 : kind === 'lob' ? .16 : .10; p.act = { type: 'kick', t: w, kind, ...o }; if (kind === 'shoot' || kind === 'lob') p.anims.push(['shoot', { start: .42 - w, rate: 1.05 }]); else p.anims.push(['pass', { start: .26 - w, rate: 1.1 }]); if (kind === 'shoot') p.face = Math.atan2(this.goalX(p.side) - p.x, -p.z); }
  stepAct(p, dt) {
    const a = p.act, b = this.ball; a.t -= dt;
    if (a.type === 'dive') { const f = Math.exp(-dt * (a.t < a.air ? 5 : .4)); p.x += p.vx * dt; p.z += p.vz * dt; p.vx *= f; p.vz *= f; p.speed = 0; if (a.t <= 0) p.act = null; return; }
    if (a.type === 'setpiece') {
      const r = a.r, k = 1 - Math.max(0, a.t) / a.total; if (r.type !== 'throw' && r.type !== 'kickoff') { const e = .45; p.x = mix(a.sx, r.x - Math.sin(p.h) * e, k * k); p.z = mix(a.sz, r.z - Math.cos(p.h) * e, k * k); p.speed = r.type === 'penalty' ? 3.5 : 3; }
      if (a.t > 0) return; p.act = null; this.state = 'play'; this.restart = null; b.owner = null; b.last = p; b.lastSide = p.side; const ang = r.aim ?? p.h;
      if (r.type === 'throw') { const t = this.pickPass(p, ang, 'throw', a.stick || r.aimed ? 1.6 : .3); this.lob(p, t.x, t.z, clamp(this.dist(p, t.x, t.z) / 13, .55, 1.35), 2.05, t.p); this.noOff = true; }
      else if (a.kind === 'shoot') { this.shot(p, a.power, r.type === 'penalty' ? (a.stick ? a.stick[1] : this.ctl[p.side] ? 0 : null) : a.stick && this.ctl[p.side] ? a.stick[1] : null, r.type); }
      else if (r.type === 'corner' || a.kind === 'lob') { let t; if (r.type === 'corner') { const g = this.goalX(p.side), d = this.dir[p.side], A = this.on(p.side).filter(q => q !== p && q.i > 0 && this.inBox(q.x, q.z, p.side)), q = A[Math.floor(this.rnd() * A.length)]; t = q ? { x: q.x + this.gauss() * 1.1, z: q.z + this.gauss() * 1.1, p: q } : { x: g - d * 8, z: 0 }; } else t = this.pickPass(p, ang, 'lob', r.aimed ? 1.6 : .5); this.lob(p, t.x, t.z, null, R, t.p); this.noOff = r.type !== 'free'; }
      else { const t = this.pickPass(p, ang, 'pass', r.aimed ? 1.6 : .35); this.groundPass(p, t); this.noOff = r.type === 'goalkick' || r.type === 'corner'; }
      p.cool = .55; this.emit('kick', { power: a.kind === 'shoot' ? 1 : .55, x: b.x, z: b.z }); return;
    }
    if (a.type === 'kick' && a.t <= 0) {
      p.act = null; if (b.owner !== p) return; b.owner = null; b.last = p; b.lastSide = p.side; p.cool = .38; this.noOff = false;
      if (a.kind === 'shoot') this.shot(p, a.power, a.aim); else if (a.kind === 'lob') { const t = a.target ?? this.pickPass(p, a.ang ?? p.h, 'lob', 1.4); this.lob(p, t.x, t.z, null, b.y, t.p); this.stats[p.side].passes++; } else { const t = a.target ?? this.pickPass(p, a.ang ?? p.h, a.kind, 1.5); this.groundPass(p, t, a.kind === 'through'); this.stats[p.side].passes++; }
      this.emit('kick', { power: a.kind === 'shoot' ? .7 + .3 * a.power : a.kind === 'lob' ? .6 : .35, x: b.x, z: b.z });
    }
  }
  err(p, skill) { return this.gauss() * (1.35 - skill / 100) * (this.lvl(p)?.error ?? .85); }
  groundPass(p, t, through) {
    const b = this.ball, e = this.err(p, p.pass) * .115, dx = t.x - b.x, dz = t.z - b.z, D = hyp(dx, dz), a = Math.atan2(dx, dz) + e, v = clamp(Math.sqrt((through ? 20 : 75) + 2 * ROLL * D) * (1 + this.gauss() * .03), 7, 24); b.vx = Math.sin(a) * v; b.vz = Math.cos(a) * v; b.vy = D > 26 ? 1.2 : 0; b.curve = 0; this.markPass(p, t.p);
  }
  lob(p, x, z, T, y0 = R, to = null) { const b = this.ball, sk = this.err(p, p.pass); x += sk * 2.2; z += this.err(p, p.pass) * 2.2; const dx = x - b.x, dz = z - b.z, D = hyp(dx, dz) || 1; T ??= clamp(.62 + D / 27, .8, 2.15); b.y = Math.max(y0, R); const drag = 1 + .0052 * D; b.vx = dx / T * drag; b.vz = dz / T * drag; b.vy = (1.1 - b.y) / T + .5 * G * T * 1.03; b.curve = 0; this.markPass(p, to); }
  markPass(p, to) { this.passTo = to ?? null; this.passT = 0; if (this.ctl[p.side] && to) this.ctl[p.side].sel = to; const d = this.dir[p.side]; this.offs = this.offsideOn && !this.noOff ? { side: p.side, by: p, set: new Set(this.on(p.side).filter(q => q !== p && q.x * d > 0 && q.x * d > this.offLine(p.side) + .35)) } : null; }
  /** pick a receiver around a direction. bias 0..2 = how strictly the direction is followed */
  pickPass(p, ang, kind, bias = 1.4) {
    const b = this.ball, d = this.dir[p.side]; let best = null, bs = -1e9;
    for (const q of this.on(p.side)) {
      if (q === p || (q.i === 0 && kind !== 'pass')) continue; const spd = kind === 'lob' ? 15 : 13; let D = this.dist(q, b.x, b.z); if (D < 2.5 || D > (kind === 'throw' ? 22 : kind === 'lob' ? 55 : 42)) continue; const t = D / spd; let x = q.x + q.vx * t * .85, z = q.z + q.vz * t * .85;
      if (kind === 'through') { const l = clamp(D * .28, 4, 9); x = q.x + q.vx * t * .7 + d * l; z = q.z + q.vz * t * .7 - Math.sign(q.z) * (Math.abs(q.z) > 12 ? 1.2 : 0); } x = clamp(x, -HL + 1.2, HL - 1.2); z = clamp(z, -HW + 1, HW - 1); const da = Math.abs(wrap(Math.atan2(x - b.x, z - b.z) - ang)), open = Math.min(5, this.space(q)), lane = kind === 'pass' || kind === 'through' ? this.lane(b.x, b.z, x, z, 1 - p.side) : 3;
      const ideal = kind === 'lob' ? 28 : 14, s = -da * 4.6 * bias - Math.abs(D - ideal) * .055 + open * .28 + Math.min(3, lane) * .75 + (kind === 'through' ? (q.x * d - b.x * d) * .06 : 0); if (s > bs) { bs = s; best = { p: q, x, z, da, D }; }
    }
    if (!best || (bias > 1 && best.da > 1.15)) { const D = kind === 'lob' ? 26 : 14; return { p: null, x: clamp(b.x + Math.sin(ang) * D, -HL, HL), z: clamp(b.z + Math.cos(ang) * D, -HW, HW), da: 0, D }; } return best;
  }
  space(q) { let m = 1e4; for (const e of this.on(1 - q.side)) { const x = e.x - q.x, z = e.z - q.z, d = x * x + z * z; if (d < m) m = d; } return Math.sqrt(m); }
  lane(x0, z0, x1, z1, foe) { const dx = x1 - x0, dz = z1 - z0, L = hyp(dx, dz) || 1; let m = 9; for (const e of this.on(foe)) { const t = ((e.x - x0) * dx + (e.z - z0) * dz) / (L * L); if (t < .03 || t > 1.02) continue; const q = hyp(x0 + dx * t - e.x, z0 + dz * t - e.z) - t * L * .055; m = Math.min(m, q); } return m; }
  /** aim: null = pick a corner, otherwise -1..1 across the goal (+z) */
  shot(p, power, aim = null, set = null) {
    const b = this.ball, gx = this.goalX(p.side), D = hyp(gx - b.x, b.z), near = this.space(p), sk = p.shoot; this.stats[p.side].shots++; const gk = this.team(1 - p.side)[0];
    let tz = aim === null || Math.abs(aim) < .25 ? (aim === null ? (gk.z > 0 ? -1 : 1) * (this.rnd() < .8 ? 1 : -1) * (2.1 + this.rnd() * 1.15) : (this.rnd() - .5) * 2.4 - gk.z * .4) : clamp(aim * 3.6, -3.2, 3.2);
    const v = 16.5 + power * 14.5 + (sk - 80) * .08; let ty = .25 + this.rnd() * .5 + power ** 2.4 * 1.55 + (set === 'free' ? .55 : 0); if (set === 'penalty') ty = .3 + power * 1.45; if (aim === null) ty = .25 + this.rnd() * 1.75;
    const wild = this.err(p, sk), wildY = this.err(p, sk), pr = near < 1.6 ? 1.5 : near < 3 ? 1.15 : 1, far = 1 + Math.max(0, D - 14) * .028, over = power > .86 ? 1 + (power - .86) * 7 : 1, mis = 1 + Math.abs(wrap(Math.atan2(gx - p.x, -p.z) - p.h)) * .35, se = set === 'penalty' ? .55 : 1; tz += wild * D * .235 * pr * mis * se; ty = Math.max(.12, ty + wildY * D * .078 * pr * over * se + (over > 1 ? (over - 1) * .55 * this.rnd() : 0));
    let vv = v; const wall = set === 'free'; if (wall) { vv = Math.min(v, 24.5); ty = Math.min(ty, 2.6); } const dx = gx - b.x, dz = tz - b.z, H = hyp(dx, dz), t = H / vv * (1 + .0052 * H), curve = wall ? -Math.sign(b.z || 1) * Math.sign(dx) * .10 : wild * .05; const lift = wall ? 1.2 : 0; b.vx = dx / H * vv; b.vz = dz / H * vv; b.vy = (ty - b.y) / t + .5 * G * t + lift * .35; b.curve = curve;
    if (curve) { const s = -curve * t * .5; const vx = b.vx, vz = b.vz; b.vx = vx - vz * s; b.vz = vz + vx * s; } this.passTo = null; this.offs = null; this.shotInfo = { by: p, side: p.side, t: 0, react: null, on: false, power, set }; this.emit('shot', { by: p, d: D });
  }

  // ------------------------------------------------------------ human buttons
  control(dt, inp, s) {
    const c = this.ctl[s]; if (!c || !inp) return; const b = this.ball; if (!c.sel || c.sel.off) c.sel = this.nearest(s, b.x, b.z, p => p.i > 0);
    if (b.owner && b.owner.side === s && c.sel !== b.owner) c.sel = b.owner;
    if (b.owner && b.owner.side !== s && c.own !== b.owner.side) { c.sel = this.bestDefender(s); } c.own = b.owner?.side ?? c.own;
    if (inp.switchDown && b.owner?.side !== s) c.sel = this.bestDefender(s, c.sel);
    if (!b.owner && b.lastSide !== s && !(inp.mx || inp.mz)) { const q = this.chase?.[s]; if (q) c.sel = q; }
    const p = c.sel, ang = inp.mx || inp.mz ? Math.atan2(inp.mx, inp.mz) : p.h, mine = b.owner === p;
    if (mine && !p.act) {
      if (inp.shootDown) { c.charging = true; c.charge = 0; } if (c.charging) { c.charge = Math.min(1, c.charge + dt / .8); if (!inp.shoot || c.charge >= 1) { c.charging = false; if (p.i === 0) this.kick(p, 'lob', { ang }); else { const gx = this.goalX(s), D = Math.abs(gx - p.x); if (D < 48) this.kick(p, 'shoot', { power: c.charge, aim: Math.abs(inp.mz) > .25 ? inp.mz : 0 }); else this.kick(p, 'lob', { ang }); } } return; }
      if (inp.passDown) this.kick(p, 'pass', { ang }); else if (inp.throughDown) this.kick(p, 'through', { ang }); else if (inp.lobDown) this.kick(p, 'lob', { ang });
    } else { c.charging = false; if (p.act || p.stun > 0) return; const air = !b.owner && b.y > 1.15 && b.y < 3 && this.dist(p, b.x, b.z) < 3; if (air && (inp.shootDown || inp.passDown || inp.lobDown)) { p.wantHead = { t: .7, kind: inp.shootDown ? 'shoot' : 'pass', ang }; return; } if (b.owner?.side === s) return; if (inp.passDown && p.cool <= 0) this.standTackle(p, true); else if (inp.shootDown && p.cool <= 0 && p.i > 0) this.slide(p, inp.mx || inp.mz ? ang : Math.atan2(b.x - p.x, b.z - p.z)); }
  }
  bestDefender(s, not = null) { const b = this.ball, gx = -this.dir[s] * HL; return this.nearest(s, b.x + (gx - b.x) * .07 + b.vx * .25, b.z * .96 + b.vz * .25, p => p.i > 0 && p !== not && p.stun <= 0) ?? this.ctl[s]?.sel; }

  // ------------------------------------------------------------ challenges
  standTackle(p, human = false) {
    const b = this.ball, o = b.owner, q = this.dist(p, b.x, b.z); p.anims.push(['tackle', { rate: 1.15 }]); p.cool = human ? .62 : 1.0 + this.rnd() * .7; if (!o || o.side === p.side || q > 1.75) return; const L = this.lvl(p), behind = Math.cos(wrap(Math.atan2(p.x - o.x, p.z - o.z) - o.h)) < -.35; let c = .30 + (p.tackle - o.drib) * .011 + (1.2 - q) * .22 - (behind ? .20 : 0); c *= L ? L.tackle : 1.12; if (o.i === 0) return;
    if (this.rnd() < c) { this.stats[p.side].tackles++; this.lose(o, .25); const a = Math.atan2(p.x - b.x, p.z - b.z) + this.gauss() * .7; if (this.rnd() < .62) { this.gain(p); } else { b.owner = null; b.vx = Math.sin(a) * 5; b.vz = Math.cos(a) * 5; b.vy = .8; b.last = p; b.lastSide = p.side; o.cool = .5; } this.emit('tackle', { x: b.x, z: b.z }); }
    else if (behind && this.rnd() < .16) this.foul(p, o, false); else p.stunSoft = .3;
  }
  slide(p, ang) { const v = Math.max(6.2, Math.min(8.6, p.speed + 1.6)); p.h = ang; p.vx = Math.sin(ang) * v; p.vz = Math.cos(ang) * v; p.stun = 1.32; p.slideV = v; p.slideT = 0; p.slideHit = p.slideBall = false; p.cool = 1.6; p.anims.push(['slide', { rate: 1.04 }]); this.emit('slide', { x: p.x, z: p.z }); }
  slides(dt) {
    const b = this.ball; for (const p of this.players) {
      if (!p.slideV || p.off) continue; p.slideT += dt; if (p.slideT > .72) continue; const fx = p.x + Math.sin(p.h) * .75, fz = p.z + Math.cos(p.h) * .75;
      if (!p.slideBall && b.y < .7 && hyp(b.x - fx, b.z - fz) < .82 && b.owner?.side !== p.side) { p.slideBall = true; const o = b.owner; if (o) { this.lose(o, .35); this.stats[p.side].tackles++; } b.owner = null; const a = p.h + this.gauss() * .5; b.vx = Math.sin(a) * 9; b.vz = Math.cos(a) * 9; b.vy = 1.4; b.last = p; b.lastSide = p.side; this.passTo = null; this.emit('tackle', { x: b.x, z: b.z }); }
      if (!p.slideHit) for (const o of this.on(1 - p.side)) { if (o.stun > 0 || hyp(o.x - fx, o.z - fz) > .62) continue; p.slideHit = true; const behind = Math.cos(wrap(Math.atan2(p.x - o.x, p.z - o.z) - o.h)) < -.2; this.fall(o, p.h); if (!p.slideBall || (behind && this.rnd() < .45)) this.foul(p, o, behind || !p.slideBall); break; }
    }
  }
  fall(o, h) { o.stun = 1.9; o.slideV = 0; o.vx = Math.sin(h) * 3 + o.vx * .5; o.vz = Math.cos(h) * 3 + o.vz * .5; if (this.ball.owner === o) { const b = this.ball; b.owner = null; b.vx = o.vx; b.vz = o.vz; } o.anims.push(['fall', {}]); }
  foul(p, o, hard) {
    if (this.state !== 'play') return; this.stats[p.side].fouls++; const b = this.ball, side = o.side; let card = null; if (hard && this.rnd() < .42) { card = 'yellow'; if (this.rnd() < .06) card = 'red'; } if (card === 'yellow' && ++p.yellow > 1) card = 'red'; if (card) this.cards.push({ p, card, m: this.minute().m });
    if (o.stun <= 0) this.fall(o, p.h); const pen = this.inBox(o.x, o.z, side), x = clamp(o.x, -HL + .5, HL - .5), z = clamp(o.z, -HW + .5, HW - .5), d = this.dir[side]; this.emit('foul', { by: p, on: o, card, pen }); this.dead(pen ? 'penalty' : 'free', side, pen ? d * (HL - PITCH.SPOT) : x, pen ? 0 : z, card ? 2.6 : 1.7, { why: 'foul' }); if (card === 'red') p.leaving = true;
  }
  sendOff() { for (const p of this.players) if (p.leaving) { p.leaving = false; p.off = true; this.onCache = null; p.x = 999; for (const c of this.ctl) if (c?.sel === p) c.sel = null; } }
  lose(o, t) { if (o.act?.type === 'kick') o.act = null; o.cool = Math.max(o.cool, t); }

  // ------------------------------------------------------------ carrying the ball (CPU decisions)
  carrier(p, dt) {
    const b = this.ball, d = this.dir[p.side], L = this.lvl(p) ?? this.level, gx = this.goalX(p.side), D = hyp(gx - p.x, p.z), near = this.space(p); p.think -= dt; if (p.act?.type === 'kick') return this.move(p, dt, p.vx * .8, p.vz * .8);
    if (p.think <= 0) {
      p.think = L.think * (.75 + this.rnd() * .6); const ang = Math.atan2(GOAL * 2 * Math.abs(gx - p.x), D * D), xg = ang * (D < 11 ? 1.5 : D < 18 ? 1.05 : .55) * (near < 1.3 ? .7 : 1), facing = Math.cos(wrap(Math.atan2(gx - p.x, -p.z) - p.h)), blocked = this.lane(p.x, p.z, gx, 0, 1 - p.side) < .5;
      if (D < 32 && facing > .1 && this.rnd() < xg * (blocked ? 1.2 : 2.3) * (D < 9 ? 3 : 1)) return this.kick(p, 'shoot', { power: clamp(.32 + D * .016 + this.rnd() * .22, .3, .9), aim: null });
      let best = null, bs = -1e9; p.held = (p.held ?? 0) + 1; const hold = Math.min(near, 5) * .62 + (D < 30 ? .9 : .4) - (p.role === 'DF' ? .5 : 0) - Math.max(0, p.held - 6) * .25;
      for (const q of this.on(p.side)) {
        if (q === p) continue; const R0 = this.dist(q, p.x, p.z); if (R0 < 4 || R0 > 36) continue; const t = R0 / 13, x = clamp(q.x + q.vx * t * .8, -HL + 1, HL - 1), z = clamp(q.z + q.vz * t * .8, -HW + 1, HW - 1), ln = this.lane(b.x, b.z, x, z, 1 - p.side), op = Math.min(6, this.space(q)), fw = (x - p.x) * d, turn = Math.abs(wrap(Math.atan2(x - p.x, z - p.z) - p.h)); if (this.offsideOn && q.x * d > 0 && q.x * d > this.offLine(p.side) + .1) continue; const danger = Math.max(0, 1 - hyp(gx - x, z) / 45) * 3.2;
        const s = Math.min(3, ln) * 1.25 + op * .34 + clamp(fw, -14, 20) * .13 + danger - turn * .35 - Math.abs(R0 - 15) * .03 - (q.i === 0 ? 2.2 : 0) + this.rnd() * .9 - (ln < 1 ? 4 : 0); if (s > bs) { bs = s; best = { p: q, x, z }; }
      }
      const wide = Math.abs(p.z) > 14 && p.x * d > HL - 24; if (wide && this.rnd() < .42) { const A = this.on(p.side).filter(q => q !== p && q.x * d > HL - 19 && Math.abs(q.z) < 14); if (A.length) { const q = A[Math.floor(this.rnd() * A.length)]; return this.kick(p, 'lob', { target: { p: q, x: q.x + q.vx * .7, z: q.z + q.vz * .7 } }); } }
      if (best && bs > 5.4 + hold - (near < 1.8 ? 2.6 : 0)) return this.kick(p, 'pass', { target: best });
      if (this.rnd() < .22 && (p.role !== 'DF' || this.rnd() < .3)) { const t = this.pickPass(p, Math.atan2(d, 0), 'through', .5); if (t.p && t.p.role === 'FW' && !(this.offsideOn && t.p.x * d > this.offLine(p.side)) && this.lane(b.x, b.z, t.x, t.z, 1 - p.side) > .6) return this.kick(p, 'through', { target: t }); }
      if (this.rnd() < .05 && p.x * d < 18) { const F = this.on(p.side).filter(q => q.role === 'FW' && q !== p && this.space(q) > 3 && !(q.x * d > this.offLine(p.side)) && this.dist(q, p.x, p.z) > 22); if (F.length) { const q = F[Math.floor(this.rnd() * F.length)]; return this.kick(p, 'lob', { target: { p: q, x: clamp(q.x + d * 7 + q.vx, -HL + 6, HL - 6), z: clamp(q.z + q.vz, -HW + 2, HW - 2) } }); } }
      if (p.x * d < -HL + 26 && near < 2.4 && this.rnd() < .5) return this.kick(p, 'lob', { ang: Math.atan2(d, this.gauss() * .8) });
      // dribble heading: towards goal, bending away from traffic
      let bx = 0, bz = 0, bv = -1e9; for (let k = -4; k <= 4; k++) { const a = Math.atan2(gx - p.x, -p.z * .8 + (Math.abs(p.z) > 20 && D > 25 ? p.z * .7 : 0)) + k * .36, x = p.x + Math.sin(a) * 5, z = p.z + Math.cos(a) * 5; let c = 9; for (const e of this.on(1 - p.side)) { const u = clamp(((e.x - p.x) * Math.sin(a) + (e.z - p.z) * Math.cos(a)) / 7, 0, 1) * 7; c = Math.min(c, hyp(p.x + Math.sin(a) * u - e.x, p.z + Math.cos(a) * u - e.z)); } const s = Math.min(4, c) * .9 - Math.abs(k) * .34 - (Math.abs(z) > HW - 1.5 || Math.abs(x) > HL - 1 ? 6 : 0); if (s > bv) { bv = s; bx = Math.sin(a); bz = Math.cos(a); } } p.dx = bx; p.dz = bz; p.burst = near > 3.2 || this.rnd() < .3;
    }
    const v = p.burst && p.stamina > .2 ? this.topSpeed(p) : p.jog; this.move(p, dt, (p.dx ?? d) * v, (p.dz ?? 0) * v);
  }

  // ------------------------------------------------------------ goalkeeper
  keeperSpot(p) { const d = this.dir[p.side], gx = -d * HL, b = this.ball, D = hyp(b.x - gx, b.z) || 1, out = clamp(D * .11, .9, D > 45 ? 11 : 4.6); p.tx = gx + (b.x - gx) / D * out; p.tz = clamp(b.z / D * out, -3.1, 3.1); }
  keeper(p, dt) {
    const b = this.ball, d = this.dir[p.side], gx = -d * HL, L = this.lvl(p), S = this.shotInfo, sk = (.70 + (p.keep - 80) * .008) * (L?.keeper ?? .97);
    if (b.owner === p) { p.hold = (p.hold ?? 0) + dt; p.face = Math.atan2(d, 0); if (!this.isHuman(p) || p.hold > 5) { if (p.hold > 1.5) { const t = this.pickPass(p, Math.atan2(d, 0), 'pass', .15); if (t.p && this.space(t.p) > 6 && this.lane(b.x, b.z, t.x, t.z, 1 - p.side) > 2 && this.rnd() < .7) this.kick(p, 'pass', { target: t }); else this.kick(p, 'lob', { ang: Math.atan2(d, this.gauss() * .7) }); p.hold = 0; } } const k = Math.max(0, 9 - Math.abs(p.x - gx)); return this.move(p, dt, p.hold < 1.1 ? d * Math.min(2.4, k) : 0, 0); } p.hold = 0;
    if (S && S.side !== p.side && !b.owner) {
      S.t += dt; const vx = b.vx; if (vx * d < -4) {
        const px = p.x + d * .25, t = (px - b.x) / vx; if (t > 0 && t < 1.6) {
          const kk = 1 - .0045 * hyp(b.vx, b.vz) * t, z = b.z + b.vz * t * kk + vx * b.curve * t * t * .5, y = b.y + b.vy * t - .5 * G * t * t, yy = y < R ? R + .1 : y, tg = (gx - b.x) / vx, zg = b.z + b.vz * tg, yg = b.y + b.vy * tg - .5 * G * tg * tg; S.react ??= (.15 + this.rnd() * .13) / sk * .8 + (S.set === 'penalty' ? .05 : 0);
          if (Math.abs(zg) < GOAL + .5 && yg < BAR + .35) {
            if (S.t < S.react) return this.move(p, dt, 0, 0); const dz = z - p.z, ad = Math.abs(dz), time = Math.max(.02, t);
            if (!S.on) { S.on = true; if (Math.abs(zg) < GOAL && yg < BAR) this.stats[S.side].onTarget++; }
            const need = .52 + (yy > 1.9 ? .1 : 0); if (time < .50 || ad / time > 3.6) {
              if (ad < .75) { if (time < .3) { p.act = { type: 'dive', t: .75, air: .5, save: this.saveChance(p, ad, time, yy, sk) }; p.anims.push([yy > 1.75 ? 'jumpCatch' : 'catch', { start: yy > 1.75 ? Math.max(0, .36 - time) : Math.max(0, .16 - time) }]); p.vx = 0; p.vz = dz / time * .8; return; } }
              else { const sgn = Math.sign(dz), left = sgn * d > 0 ? false : true, high = yy > 1.05, hit = high ? .36 : .32, rate = clamp(hit / time, .85, 1.7), reach = Math.min(ad, 2.95), body = Math.max(0, reach - (high ? 1.35 : 1.45)); p.act = { type: 'dive', t: 1.85 / rate, air: 1.85 / rate - Math.max(time, .3), save: this.saveChance(p, ad, time, yy, sk) }; p.vx = 0; p.vz = sgn * Math.min(6.4, body / Math.max(.2, time)); p.h = Math.atan2(d, 0); p.anims.push([(high ? 'diveHigh' : 'diveLow') + (left ? '' : 'R'), { rate, fade: .06 }]); this.emit('dive', {}); return; }
            } p.face = Math.atan2(b.x - p.x, b.z - p.z); return this.move(p, dt, 0, clamp(dz * 5, -4.2, 4.2));
          }
        }
      }
    }
    // come for loose balls and one-on-ones
    this.keeperSpot(p); let sp = 4.2; const q = this.dist(p, b.x, b.z), inB = this.inBox(b.x, b.z, 1 - p.side);
    if (!b.owner && inB && !(S && S.t < .5)) { const m = this.meet(p, 2.7), foe = Math.min(...this.on(1 - p.side).map(o => this.meet(o, 1.6).t)); if (m.t < foe - .05 && this.inBox(m.x, m.z, 1 - p.side)) { p.tx = m.x; p.tz = m.z; sp = p.top * .95; } }
    else if (b.owner && b.owner.side !== p.side && inB) { const free = Math.min(...this.on(p.side).filter(o => o.i > 0).map(o => this.dist(o, b.x, b.z))); if (free > 2.2 || q < 4) { const D = hyp(b.x - gx, b.z) || 1, r = clamp(D - 2.2, .8, 8); p.tx = gx + (b.x - gx) / D * r; p.tz = b.z / D * r; sp = 6; if (q < 1.35 && p.cool <= 0) { p.cool = .9; if (this.rnd() < .52 * sk + .1) { const o = b.owner; this.lose(o, .6); this.gain(p); p.anims.push(['catch', {}]); this.emit('save', { by: p, hold: true }); } } } }
    const dx = p.tx - p.x, dz = p.tz - p.z, D = hyp(dx, dz); p.face = Math.atan2(b.x - p.x, b.z - p.z); p.ready = hyp(b.x - gx, b.z) < 34; const v = Math.min(sp, D * 3.5); this.move(p, dt, D > .08 ? dx / D * v : 0, D > .08 ? dz / D * v : 0);
  }
  saveChance(p, ad, time, y, sk) { const v = hyp(this.ball.vx, this.ball.vz), reach = 1.05 + Math.min(1.95, Math.max(0, time) * 5.6), m = reach - ad; if (m < -.25) return 0; let c = .70 + m * .30 - Math.max(0, v - 18) * .022 - (y > 1.9 ? .10 : 0) - (y < .4 && ad > 1.2 ? .06 : 0); return clamp(c * (.42 + sk * .72), .02, .96); }
  penaltyKeeper(p, dt) { const r = this.restart, a = r.taker.act; p.face = Math.atan2(r.x - p.x, r.z - p.z); p.ready = true; if (a && a.t < .10 && !this.penGone) { this.penGone = true; const z = this.rnd(); this.penDir = z < .42 ? -1 : z < .84 ? 1 : 0; } if (!a) this.penGone = false; this.move(p, dt, 0, Math.sin(this.t * 3) * .5); }
  gain(p) { const b = this.ball; b.owner = p; const pr = b.last; if (pr && pr !== p && pr.side === p.side && this.passTo !== undefined) this.stats[p.side].good++; b.last = p; b.lastSide = p.side; b.curve = 0; this.passTo = null; this.offs = null; this.shotInfo = null; p.think = (this.lvl(p)?.think ?? .2) * .7 + (this.space(p) > 2.4 ? .35 + this.rnd() * .7 : this.rnd() * .15); p.wantHead = null; p.held = 0; if (p.i === 0) p.hold = 0; if (this.ctl[p.side]) this.ctl[p.side].sel = p; }

  // ------------------------------------------------------------ ball
  stepBall(dt) {
    const b = this.ball, o = b.owner;
    if (this.state === 'restart') { if (this.restart?.type === 'throw') { const p = this.restart.taker; b.x = p.x + Math.sin(p.h) * .1; b.z = p.z + Math.cos(p.h) * .1; b.y = 2.12; } return; }
    if (o) {
      if (o.i === 0 && (o.act?.kind !== 'pass')) { const f = .34; b.x = o.x + Math.sin(o.h) * f; b.z = o.z + Math.cos(o.h) * f; b.y = mix(b.y, 1.12, 1 - Math.exp(-dt * 14)); b.vx = o.vx; b.vz = o.vz; b.vy = 0; b.held = true; return; } b.held = false;
      const v = o.speed, k = .5 + .5 * Math.sin(this.t * (6 + v)), r = .46 + v * .045 + k * v * .042, kick = o.act?.type === 'kick' ? .55 : r, tx = o.x + Math.sin(o.h) * kick + o.vx * .03, tz = o.z + Math.cos(o.h) * kick + o.vz * .03, e = 1 - Math.exp(-dt * 13), nx = b.x + (tx - b.x) * e, nz = b.z + (tz - b.z) * e; b.vx = (nx - b.x) / dt; b.vz = (nz - b.z) / dt; b.x = nx; b.z = nz; b.vy -= G * dt; b.y = Math.max(R, b.y + b.vy * dt); if (b.y <= R) b.vy = 0; return;
    }
    b.held = false; const n = Math.max(1, Math.ceil(hyp(b.vx, b.vy, b.vz) * dt / .09)), h = dt / n; for (let i = 0; i < n; i++) this.ballSub(h);
  }
  ballSub(h) {
    const b = this.ball, px = b.x; const s = hyp(b.vx, b.vz); if (b.y > R + .015 || b.vy > .4) { b.vy -= G * h; const k = 1 - .0105 * hyp(s, b.vy) * h; b.vx *= k; b.vz *= k; const vx = b.vx; b.vx -= b.vz * b.curve * h; b.vz += vx * b.curve * h; } else { b.y = R; b.vy = 0; const k = s > 0 ? Math.max(0, s - ROLL * h) / s : 0; b.vx *= k; b.vz *= k; b.curve *= 1 - h; }
    b.x += b.vx * h; b.y += b.vy * h; b.z += b.vz * h; if (b.y < R) { b.y = R; if (b.vy < -1.1) { this.emit('bounce', { v: -b.vy }); b.vy *= -.56; b.vx *= .82; b.vz *= .82; b.curve *= .4; } else b.vy = 0; }
    const ax = Math.abs(b.x), sx = Math.sign(b.x), pr = .06 + R; // woodwork
    if (Math.abs(ax - HL) < .5 && b.y < BAR + .3 && Math.abs(b.z) < GOAL + .4) {
      for (const pz of [-GOAL - .06, GOAL + .06]) { const dx = b.x - sx * HL, dz = b.z - pz, q = hyp(dx, dz); if (q < pr && b.y < BAR + .1) this.bounceOff(dx / q, 0, dz / q, pr - q); } const dx = b.x - sx * HL, dy = b.y - (BAR + .06), q = hyp(dx, dy); if (q < pr && Math.abs(b.z) < GOAL + .1) this.bounceOff(dx / q, dy / q, 0, pr - q);
    }
    if (ax > HL && ax < HL + DEPTH + .3 && Math.abs(b.z) < GOAL + .3 && b.y < BAR + .2) { // netting: strings catch the ball from either side
      const inside = b.inNet || (Math.abs(px) <= HL + .02 && Math.abs(b.z) < GOAL && b.y < BAR); if (inside) { b.inNet = true; let hit = 0; const back = HL + mix(DEPTH, .9, clamp(b.y / BAR, 0, 1)) - R; if (ax > back) { b.x = sx * back; hit = Math.abs(b.vx); b.vx *= -.12; b.vz *= .5; } if (Math.abs(b.z) > GOAL - R) { b.z = Math.sign(b.z) * (GOAL - R); hit = Math.max(hit, Math.abs(b.vz)); b.vz *= -.15; b.vx *= .6; } if (b.y > BAR - R) { b.y = BAR - R; b.vy *= -.2; } if (hit > 2) this.emit('net', { x: b.x, y: b.y, z: b.z, v: hit }); } else { if (Math.abs(px) <= HL) return; if (Math.abs(b.z) > GOAL) { b.z = Math.sign(b.z) * (GOAL + .3); b.vz *= -.2; } else if (b.y > BAR) { b.vx *= .9; } else { b.x = sx * (HL + DEPTH + .3); b.vx *= -.2; } }
    } else b.inNet = false;
    if (ax > HL + 6.5) { b.x = sx * (HL + 6.5); b.vx *= -.3; } if (Math.abs(b.z) > HW + 5.5) { b.z = Math.sign(b.z) * (HW + 5.5); b.vz *= -.3; }
  }
  bounceOff(nx, ny, nz, pen) { const b = this.ball, v = b.vx * nx + b.vy * ny + b.vz * nz; b.x += nx * pen; b.y += ny * pen; b.z += nz * pen; if (v < 0) { b.vx -= 1.62 * v * nx; b.vy -= 1.62 * v * ny; b.vz -= 1.62 * v * nz; if (v < -3) { this.emit('post', { v: -v }); if (this.shotInfo) this.shotInfo.post = true; } } }

  /** who touches the free ball this step */
  contact(dt) {
    this.slides(dt); const b = this.ball; if (this.passTo) { this.passT += dt; if (this.passT > 4) this.passTo = null; } if (this.state !== 'play') return; if (b.owner) { if (b.owner.stun > 0) b.owner = null; return; } const v = hyp(b.vx, b.vz), S = this.shotInfo; if (S && S.t > 2.2) this.shotInfo = null; let best = null, bd = 1e9;
    for (const p of this.seq) {
      if (p.off || p.cool > 0 || (p.stun > 0)) continue; if (p.wantHead) { p.wantHead.t -= dt; if (p.wantHead.t < 0) p.wantHead = null; }
      if (p.i === 0 && this.inBox(b.x, b.z, 1 - p.side)) {
        const dx = Math.abs(b.x - p.x), dz = Math.abs(b.z - p.z);
        if (p.act?.type === 'dive') { if (dx < .75 && dz < 3.2 && !p.act.done && b.vx * this.dir[p.side] < 0) { p.act.done = true; if (this.rnd() < p.act.save) return this.save(p, v); } continue; }
        if (S && S.side !== p.side && v > 13) { if (dx < .5 && dz < .7 && b.y < 2.2) return this.save(p, v); continue; } if (hyp(dx, dz) < 1.05 && b.y < 2.55) { this.emit('save', { by: p, hold: true, easy: true }); p.anims.push([b.y > 1.7 ? 'jumpCatch' : 'catch', { start: .1 }]); return this.gain(p); } continue;
      }
      const q = this.dist(p, b.x, b.z); if (b.y > 1.35 && b.y < 2.75 && q < 1.0) { if (this.head(p, v)) return; continue; } if (b.y > 1.35) continue; const r = p === this.passTo || this.isHuman(p) ? 1.05 : v > 9 && p.side !== b.lastSide ? .56 : .8; if (q < r && q < bd) { bd = q; best = p; }
    }
    if (!best) return; const p = best, rel = hyp(b.vx - p.vx, b.vz - p.vz); if (this.isOffside(p)) return;
    const cap = 15 + (p.drib - 75) * .16 + (p === this.passTo ? 7 : 0); if (rel > cap && this.rnd() < (rel - cap) * .06 + .25) { const n = Math.atan2(b.x - p.x, b.z - p.z) + this.gauss() * .6, k = v * (.22 + this.rnd() * .25); b.vx = Math.sin(n) * k; b.vz = Math.cos(n) * k; b.vy = 1 + this.rnd() * 3; b.last = p; b.lastSide = p.side; p.cool = .22; this.shotInfo = null; this.emit('kick', { power: .3, x: b.x, z: b.z }); return; }
    if (rel > 7) this.emit('kick', { power: .18, x: b.x, z: b.z }); this.gain(p);
  }
  isOffside(p) { const o = this.offs; if (!o) return false; if (p.side !== o.side) { this.offs = null; return false; } if (!o.set.has(p)) return false; this.stats[p.side].offsides++; this.offs = null; this.emit('offside', { by: p }); this.dead('free', 1 - p.side, clamp(p.x, -HL + 1, HL - 1), clamp(p.z, -HW + 1, HW - 1), 1.6, { why: 'offside' }); return true; }
  save(p, v) {
    const b = this.ball, d = this.dir[p.side]; this.stats[p.side].saves++; const S = this.shotInfo, quick = v > 21 || Math.abs(b.z - p.z) > 1.7; this.shotInfo = null;
    if (!quick || this.rnd() < .22) { this.emit('save', { by: p, hold: true }); if (p.act) { p.act.t = Math.min(p.act.t, p.act.t); p.holding = true; } this.gain(p); return; }
    const out = Math.sign(b.z - p.z || 1), wide = Math.abs(b.z) > 1.7; b.last = p; b.lastSide = p.side; if (b.y > 1.7 && this.rnd() < .7) { b.vx = -d * v * .3; b.vz = b.vz * .3 + out; b.vy = 6.5; p.cool = .5; this.emit('save', { by: p, hold: false, by2: S?.by }); return; } if (wide && this.rnd() < .78) { b.vx = -d * v * .22; b.vz = out * v * (.35 + this.rnd() * .2); } else { b.vx = d * v * (.2 + this.rnd() * .2); b.vz = out * v * (.18 + this.rnd() * .3); } b.vy = 1.5 + this.rnd() * 3.2; p.cool = .5; this.emit('save', { by: p, hold: false, by2: S?.by });
  }
  head(p, v) {
    const b = this.ball, d = this.dir[p.side], gx = this.goalX(p.side), hum = this.isHuman(p); if (hum && !p.wantHead && this.passTo !== p) return false; if (this.isOffside(p)) return true; const D = hyp(gx - p.x, p.z); if (!p.wantHead && !hum && b.vy > 0 && b.y < 1.9 && v < 9) return false; if (this.rnd() > .72) { p.cool = .35; p.anims.push(['header', { start: .12 }]); return false; }
    p.anims.push(['header', { start: .22 }]); b.last = p; b.lastSide = p.side; p.cool = .6; b.curve = 0; this.offs = null; const w = p.wantHead; p.wantHead = null;
    if ((w?.kind === 'shoot' || (!w && D < 13)) && D < 20) { this.stats[p.side].shots++; const tz = (this.rnd() < .5 ? -1 : 1) * (1 + this.rnd() * 2) + this.err(p, p.shoot) * D * .19, ty = .5 + this.rnd() * 1.6 + this.err(p, p.shoot) * D * .05, dx = gx - b.x, dz = tz - b.z, H = hyp(dx, dz), sp = 12 + this.rnd() * 4, t = H / sp; b.vx = dx / H * sp; b.vz = dz / H * sp; b.vy = (ty - b.y) / t + .5 * G * t; this.shotInfo = { by: p, side: p.side, t: .05, react: null, on: false, head: true }; this.passTo = null; this.emit('shot', { by: p, d: D, head: true }); }
    else { const def = p.x * d < -HL + 24, t = this.pickPass(p, w ? w.ang : Math.atan2(d, this.gauss()), 'throw', w ? 1.4 : .3), a = Math.atan2(t.x - b.x, t.z - b.z), s = def ? 13 : clamp(t.D * .85, 6, 12); b.vx = Math.sin(def ? Math.atan2(d, Math.sign(b.z || 1) * .8) : a) * s; b.vz = Math.cos(def ? Math.atan2(d, Math.sign(b.z || 1) * .8) : a) * s; b.vy = def ? 5 : 2; this.passTo = def ? null : t.p; this.passT = 0; if (hum && t.p) this.ctl[p.side].sel = t.p; }
    this.emit('kick', { power: .4, x: b.x, z: b.z }); return true;
  }
  rules() {
    const b = this.ball, ax = Math.abs(b.x), sx = Math.sign(b.x); if (this.state !== 'play') return;
    if (ax > HL + R) {
      const atk = this.dir[0] === sx ? 0 : 1; b.owner = null;
      if (Math.abs(b.z) < GOAL && b.y < BAR && (b.inNet || ax < HL + .6)) return this.goal(atk);
      if (b.lastSide === atk) { const S = this.shotInfo; if (S || (this.lastShotT && this.t - this.lastShotT < 2)) this.emit('miss', { near: Math.abs(b.z) < 6 && b.y < 4.5 }); this.dead('goalkick', 1 - atk, sx * (HL - 5.5), Math.sign(b.z) * 5.5); } else { this.stats[atk].corners++; this.dead('corner', atk, sx * (HL - .35), Math.sign(b.z) * (HW - .35), 1.5); } this.shotInfo = null; return;
    }
    if (Math.abs(b.z) > HW + R) { b.owner = null; this.dead('throw', 1 - b.lastSide, clamp(b.x, -HL + 1, HL - 1), Math.sign(b.z) * (HW + .1), .95); }
  }
  goal(s) {
    const b = this.ball, S = this.shotInfo; let by = b.last, own = false; if (!by || by.side !== s) { if (S && S.side === s) by = S.by; else own = true; } if (S && !S.on) this.stats[s].onTarget++; this.score[s]++; this.scorers.push({ side: s, p: by, own, m: Math.max(1, this.minute().m) }); this.state = 'goal'; this.goalT = 0; this.goalBy = own ? null : by; this.goalSide = s; this.shotInfo = null; this.passTo = null; this.uncharge(); this.emit('goal', { side: s, by, own }); this.emit('whistle', { n: 1 });
    const c = this.goalBy ?? this.team(s)[9]; this.party = { x: clamp(c.x, -HL + 5, HL - 5) * .97, z: (c.z >= 0 ? 1 : -1) * (HW - 7), who: c, style: this.rnd() < .5 ? 'kneeSlide' : 'jumpJoy' }; for (const p of this.players) { p.stun = Math.min(p.stun, .3); if (p.act?.type !== 'dive') p.act = null; p.done = false; if (p.side !== s) p.anims.push(['sad']); }
  }
  celebrate(p) { const c = this.party, w = c.who; if (p.side !== this.goalSide) { const k = this.goalT < 1.2 ? .4 : 1.1; return [Math.sign(this.dir[p.side]) * -k, 0]; } if (p.i === 0) return [0, 0]; if (p === w) { if (p.done) return [0, 0]; const dx = c.x - p.x, dz = c.z - p.z, D = hyp(dx, dz); if (D < 1.5 || this.goalT > 3.1) { p.done = true; p.anims.push([c.style, {}]); if (c.style === 'kneeSlide') { p.stun = 1.3; p.slideV = 6; } return [dx, dz]; } return [dx / D * 7, dz / D * 7]; } const a = p.i * 1.9, tx = w.x + Math.sin(a) * 1.9, tz = w.z + Math.cos(a) * 1.7, dx = tx - p.x, dz = tz - p.z, D = hyp(dx, dz); if (D < .5 || (p.role === 'DF' && this.goalT < .8)) { p.face = Math.atan2(w.x - p.x, w.z - p.z); if (!p.done && w.done) { p.done = true; p.anims.push(['jumpJoy', { rate: .95 + this.rnd() * .2 }]); } return [0, 0]; } const v = Math.min(6.4, D * 2.5); return [dx / D * v, dz / D * v]; }
  stepGoal(dt) { this.goalT += dt; if (this.goalT > 5.6 && !this.goalFade) { this.goalFade = true; this.emit('replay'); } }
  /** called by the view once the celebration/replay is over */
  resumeAfterGoal() { this.goalFade = false; for (const p of this.players) p.anims.push(['reset']); this.placeKickoff(1 - this.goalSide); }
}
