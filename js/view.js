// Draws a Match: footballers, ball, referee, markers, cameras and the goal replay.
import * as THREE from 'three';
import { PITCH } from './sim.js';
import { createFootballer } from './player-model.js';
import { Animator, clip } from './animator.js';
import { createBall } from './stadium.js';
import { squad } from './teams.js';
import { MatchFx } from './fx.js';

const { HL, HW, R } = PITCH, V3 = THREE.Vector3, mix = (a, b, t) => a + (b - a) * t, clamp = (x, a, b) => Math.min(b, Math.max(a, x)), wrap = a => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
const REF = { number: '', name: '', code: '', shape: 3, face: 5, tone: 1, hair: .8, height: 1, build: 1, boots: '#15181c' }, REFKIT = { shirt: '#ffd23a', second: '#f2c422', pattern: 'plain', trim: '#15181c', num: '#15181c', shorts: '#15181c', socks: '#15181c', sockTrim: '#ffd23a', boots: '#15181c' };
export const nextFrame = () => new Promise(r => { const c = new MessageChannel(); c.port1.onmessage = r; c.port2.postMessage(0); });

export class MatchView {
  constructor(scene, camera, stadium, match, quality) {
    Object.assign(this, { scene, camera, stadium, match, quality }); this.root = new THREE.Group(); scene.add(this.root); this.actors = []; this.mode = 'tele'; this.focus = new V3(); this.camPos = new V3(0, 16, 42); this.camAt = new V3(); this.fov = 30; this.shot = null; this.queue = []; this.names = [];
    this.ball = createBall(R); this.root.add(this.ball); this.spin = new THREE.Quaternion(); this.prev = { x: 0, y: R, z: 0 }; this.tmp = new V3(); this.tmp2 = new V3(); this.markers(); this.snap = null; this.fx = new MatchFx(this, quality.crowd);
  }
  async build(kits, onProgress) {
    const m = this.match, total = 23; let n = 0; this.kits = kits;
    for (let s = 0; s < 2; s++) { const sq = squad(m.teams[s]); this.names.push(sq); for (let i = 0; i < 11; i++) { const p = m.players[s * 11 + i], who = { ...sq[i], code: m.teams[s].code }; p.name = who.name; p.number = who.number; this.actors.push(this.actor(createFootballer(who, i ? kits[s] : m.teams[s].gk, { res: this.quality.atlas }), p)); onProgress?.(++n / total); await nextFrame(); } }
    this.ref = this.actor(createFootballer(REF, REFKIT, { res: 512 }), { x: -6, z: 9, h: 0, vx: 0, vz: 0, speed: 0, turn: 0, accel: 0, anims: [], i: -1, side: -1 }); this.card = new THREE.Mesh(new THREE.BoxGeometry(.075, .105, .004), new THREE.MeshStandardMaterial({ color: '#ffd21f', emissive: '#ffd21f', emissiveIntensity: .25 })); this.card.visible = false; this.ref.model.bones[13].add(this.card); this.card.position.set(-.05, -.09, .09); onProgress?.(1);
    this.stride = 8 + this.actors.length * (4 + 3 + 22 * 4); this.capacity = 440; this.tape = new Float32Array(this.stride * this.capacity); this.head = 0; this.taped = 0; this.tapeT = 0;
  }
  actor(model, p) { this.root.add(model.root); const a = { model, p, anim: new Animator(model), px: p.x, pz: p.z, ph: p.h, wait: [] }; return a; }
  dispose() { for (const a of [...this.actors, this.ref]) a?.model.dispose(); this.root.traverse(o => { if (o.isMesh && !o.isSkinnedMesh) { o.geometry.dispose(); o.material.dispose?.(); } }); this.scene.remove(this.root); }
  markers() {
    const ring = (a, b, col, o) => { const m = new THREE.Mesh(new THREE.RingGeometry(a, b, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: o, depthWrite: false })); m.position.y = .025; m.visible = false; m.renderOrder = 1; this.root.add(m); return m; }; this.ring = ring(.50, .62, '#ffffff', .95); this.ring2 = ring(.46, .54, '#ffffff', .5);
    const s = new THREE.Shape(); s.moveTo(-.17, .2); s.lineTo(.17, .2); s.lineTo(0, 0); this.tip = new THREE.Mesh(new THREE.ShapeGeometry(s), new THREE.MeshBasicMaterial({ color: '#ff5a2b', depthTest: false, transparent: true })); this.tip.renderOrder = 5; this.tip.visible = false; this.root.add(this.tip);
    const a = new THREE.Shape(); a.moveTo(-.12, .9); a.lineTo(-.12, 4.6); a.lineTo(-.42, 4.6); a.lineTo(0, 5.5); a.lineTo(.42, 4.6); a.lineTo(.12, 4.6); a.lineTo(.12, .9); this.aim = new THREE.Mesh(new THREE.ShapeGeometry(a).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: .75, depthWrite: false, side: 2 })); this.aim.position.y = .03; this.aim.visible = false; this.root.add(this.aim);
  }
  /** remember positions before a simulation step so rendering can interpolate */
  before() { for (const a of this.actors) { a.px = a.p.x; a.pz = a.p.z; a.ph = a.p.h; } const b = this.match.ball; Object.assign(this.prev, { x: b.x, y: b.y, z: b.z }); }
  consume(a, dt) {
    for (const [name, o = {}] of a.p.anims.splice(0)) {
      if (name === 'reset') { a.anim.action = null; a.wait.length = 0; a.anim.setIdle('idle'); a.anim.setUpper(null); a.px = a.p.x; a.pz = a.p.z; a.ph = a.p.h; a.cheer = false; } else if (name === 'sad') { a.anim.setIdle('dejected'); } else if (name === 'throwReady') a.anim.play('throwReady', { hold: true, fade: .15 });
      else if (o.delay > 0) a.wait.push([o.delay, name, o]); else a.anim.play(name, o);
    }
    for (const w of a.wait) w[0] -= dt; while (a.wait.length && a.wait[0][0] <= 0) { const [, n, o] = a.wait.shift(); a.anim.play(n, o); }
  }
  update(dt, alpha) {
    const m = this.match, b = m.ball, cam = this.camera.position, zoom = 30 / this.camera.fov, P = this.prev, jump = Math.hypot(b.x - P.x, b.z - P.z) > 3, bx = jump ? b.x : mix(P.x, b.x, alpha), by = jump ? b.y : mix(P.y, b.y, alpha), bz = jump ? b.z : mix(P.z, b.z, alpha);
    this.runRef(dt);
    for (const a of [...this.actors, this.ref]) {
      const p = a.p, r = a.model.root; if (p.off) { r.visible = false; continue; } this.consume(a, dt); const tele = Math.hypot(p.x - a.px, p.z - a.pz) > 2, x = tele ? p.x : mix(a.px, p.x, alpha), z = tele ? p.z : mix(a.pz, p.z, alpha), h = tele ? p.h : a.ph + wrap(p.h - a.ph) * alpha; r.position.set(x, 0, z); r.rotation.y = h;
      const mv = p.speed > .3 ? wrap(Math.atan2(p.vx, p.vz) - h) : 0, lk = wrap(Math.atan2(bx - x, bz - z) - h), dist = Math.hypot(bx - x, bz - z), look = [Math.abs(lk) < 2.1 ? lk : 0, clamp((1.5 - by) / Math.max(1.4, dist) * .7, -.5, .55)];
      if (p.i === 0 && m.state !== 'goal') a.anim.setIdle(p.ready && b.owner !== p ? 'keeper' : 'idle'); const carry = p.i === 0 && b.owner === p && b.held; a.anim.setUpper(carry ? 'hold' : m.state === 'goal' && m.goalSide === p.side && p === m.party?.who && !p.done ? 'armsUp' : null);
      a.anim.update(dt, { speed: p.stun > 0 || p.act?.type === 'dive' ? 0 : p.speed, move: mv, turn: p.turn, accel: p.accel, look });
      const d = Math.hypot(cam.x - x, cam.y - 1, cam.z - z) / zoom; a.model.setDetail(d < this.quality.near); r.visible = true; r.updateMatrixWorld(true);
    }
    // ball: rolls with its own travel, or sits in a pair of hands
    const holder = b.held ? this.actors[b.owner.id] : m.restart?.type === 'throw' && m.state === 'restart' ? this.actors[m.restart.taker.id] : null, t = this.tmp;
    if (holder) { const L = holder.model.bones[9], H = holder.model.bones[13]; t.setFromMatrixPosition(L.matrixWorld).add(this.tmp2.setFromMatrixPosition(H.matrixWorld)).multiplyScalar(.5); const up = m.restart?.type === 'throw' && m.state === 'restart'; t.y += up ? .06 : .05; const h = holder.p.h; t.x += Math.sin(h) * (up ? 0 : .10); t.z += Math.cos(h) * (up ? 0 : .10); this.ball.position.copy(t); }
    else { this.ball.position.set(bx, by, bz); const v = Math.hypot(b.vx, b.vz); if (v > .05) { const ax = this.tmp2.set(b.vz / v, 0, -b.vx / v); this.spin.setFromAxisAngle(ax, v * dt / R * (by > .3 ? .35 : 1)); this.ball.quaternion.premultiply(this.spin); } }
    this.updateMarkers(); this.record(dt); this.fx.update(dt);
  }
  runRef(dt) {
    const p = this.ref.p, m = this.match, b = m.ball; this.ref.px = p.x; this.ref.pz = p.z; this.ref.ph = p.h; if (p.cardT > 0) { p.cardT -= dt; this.card.visible = p.cardT < 1.6 && p.cardT > .3; } let tx = clamp(b.x - Math.sign(b.x || 1) * 9, -HL + 10, HL - 10), tz = clamp(b.z * .7 + 9, -HW + 5, HW - 5); if (Math.hypot(b.x - p.x, b.z - p.z) < 6) { tx = p.x + (p.x - b.x); tz = p.z + (p.z - b.z); } if (p.cardAt) { tx = p.cardAt.x + 1.6; tz = p.cardAt.z + .8; } const dx = tx - p.x, dz = tz - p.z, D = Math.hypot(dx, dz), v = D < .8 ? 0 : Math.min(p.cardAt ? 7 : 5.6, D * .9), k = 1 - Math.exp(-dt * 4); p.vx += ((D ? dx / D : 0) * v - p.vx) * k; p.vz += ((D ? dz / D : 0) * v - p.vz) * k; p.x += p.vx * dt; p.z += p.vz * dt; p.speed = Math.hypot(p.vx, p.vz); const want = p.speed > 1.2 ? Math.atan2(p.vx, p.vz) : Math.atan2(b.x - p.x, b.z - p.z); p.h = wrap(p.h + clamp(wrap(want - p.h), -dt * 7, dt * 7)); }
  refCard(col, at) { const p = this.ref.p; p.cardAt = at; p.x = at.x + 4; p.z = at.z + 3; p.cardT = 2.1; this.card.material.color.set(col === 'red' ? '#e0202a' : '#ffd21f'); this.card.material.emissive.copy(this.card.material.color); p.anims.push(['card', { delay: .35 }]); }
  updateMarkers() {
    const m = this.match, s = m.sel, on = s && !s.off && (m.state === 'play' || m.state === 'restart') && !this.shot, r = this.ring; r.visible = !!on && !this.fx.on; this.tip.visible = !!on; if (on) { const a = this.actors[s.id].model.root.position; r.position.set(a.x, .025, a.z); r.material.color.set(m.ball.owner === s ? '#ff5a2b' : '#ffffff'); this.tip.position.set(a.x, 2.12, a.z); this.tip.quaternion.copy(this.camera.quaternion); const d = this.camera.position.distanceTo(this.tip.position) / 42 * this.camera.fov / 30; this.tip.scale.setScalar(clamp(d, .5, 2) * (this.fx.on ? 1.45 : 1)); }
    const q = m.passTo, two = q && q !== s && q.side === m.human && !this.shot; this.ring2.visible = !!two && !this.fx.on; if (two) this.ring2.position.set(q.x, .024, q.z); const R0 = m.restart, aim = on && m.state === 'restart' && R0?.side === m.human && !R0.go && R0.type !== 'kickoff'; this.aim.visible = !!aim; if (aim) { this.aim.position.set(R0.x, .03, R0.z); this.aim.rotation.y = R0.aim ?? 0; }
  }

  // ------------------------------------------------------------ cameras
  /** yaw that turns stick input into pitch directions */
  yaw() { if (this.mode !== 'end') return 0; return this.match.dir[this.match.human ?? 0] > 0 ? Math.PI / 2 : -Math.PI / 2; }
  cut() { this.hard = true; }
  camera_(dt) {
    const m = this.match, b = this.ball.position, c = this.camera, F = this.focus, want = this.tmp, at = this.tmp2, close = m.state === 'restart' && m.restart; let fov = 30, k = 3.2; const lead = m.state === 'play' ? .55 : 0, fx = clamp(b.x + clamp(m.ball.vx, -14, 14) * lead, -HL + 4, HL - 4), fz = clamp(b.z + clamp(m.ball.vz, -10, 10) * lead * .4, -HW, HW); const s = 1 - Math.exp(-dt * (this.hard ? 1e3 : 4)); F.x += (fx - F.x) * s; F.z += (fz - F.z) * s;
    if (this.shot) { const S = this.shot; S.t += dt; S.fn(S.t, want, at, S); fov = S.fov ?? 30; k = S.k ?? 6; }
    else if (this.mode === 'tele') { want.set(F.x * .86, 15, 40 + F.z * (F.z > 0 ? .45 : .3)); at.set(F.x, .6, F.z > 0 ? F.z - 1 : F.z * .86 - 1); fov = 23.5 - (F.z / HW) * 1.2; k = 4; }
    else if (this.mode === 'close') { want.set(F.x * .97, 8.8, F.z * .8 + 25); at.set(F.x, .8, F.z * .92 - 1); fov = 29; k = 5; }
    else { const d = m.dir[m.human ?? 0]; want.set(F.x - d * 21, 9.2, F.z * .82); at.set(F.x + d * 9, .3, F.z * .9); fov = 40; k = 4; }
    if (!this.shot && close && this.mode === 'tele') { const r = m.restart, H = m.human === r.side, d = m.dir[r.side]; if (r.type === 'penalty' || (r.type === 'free' && H && Math.hypot(d * HL - r.x, r.z) < 34)) { const ux = d * HL - r.x, uz = -r.z, D = Math.hypot(ux, uz), q = r.type === 'penalty' ? 9 : 10.5; want.set(r.x - ux / D * q + uz / D * 1.4, 3.6, r.z - uz / D * q - ux / D * 1.4); at.set(d * HL, 1.3, 0); fov = 34; k = 4; this.behind = true; } else if (r.type === 'corner' && H) { const z = Math.sign(r.z); want.set(r.x + d * 3, 4.7, r.z + z * 9.6); at.set(d * (HL - 8), -1.2, z * 4); fov = 38; this.behind = true; } else if (r.type === 'corner') { want.set(d * 36, 16, 42); at.set(d * (HL - 10), .8, r.z * .42); fov = 36; } } else if (this.behind && m.state === 'play' && Math.abs(m.clock - (this.behindT ??= m.clock)) < 1.1) { return this.finishCam(dt); } else { this.behind = false; this.behindT = undefined; }
    const e = this.hard ? 1 : 1 - Math.exp(-dt * k); if (!this.shot) at.x += this.fx.lead(); this.camPos.lerp(want, e); this.camAt.lerp(at, e); this.fov = mix(this.fov, fov, e); this.hard = false; this.finishCam(dt);
  }
  /** broadcast yaw while the camera sits behind a set piece */
setPieceYaw() { const r = this.match.restart; if (!this.behind || !r || this.mode !== 'tele') return null; return Math.atan2(this.match.dir[r.side] * HL - r.x, r.z); }
  finishCam(dt) { const c = this.camera, a = c.aspect, tight = this.fx.zoom(dt) * this.fov / 30; c.position.copy(this.camPos); c.lookAt(this.camAt); const f = (this.fov - tight) * (a < 1.5 && !this.shot ? Math.min(1.6, 1.5 / a) : 1); if (Math.abs(c.fov - f) > .01) { c.fov = f; c.updateProjectionMatrix(); } this.fx.rattle(c, dt); this.stadium.shadowBox(this.shot || this.mode === 'close' ? 26 : 40, this.shot || this.mode === 'close' ? 22 : 34); }
  /** follow the scorer */
  celebrationShot() { const w = this.match.party.who, a = this.actors[w.id].model.root.position, z = Math.sign(this.match.party.z), x = Math.sign(a.x) || 1; this.shot = { t: 0, k: 3.4, fov: 27, fn: (t, p, at) => { p.set(a.x + x * (4.6 - t * .5), 1.15 + t * .10, a.z + z * 6.2); at.set(a.x, 1.1, a.z); } }; }
  introShot() { this.shot = { t: 0, k: 1e3, fov: 38, fn: (t, p, at, S) => { const u = clamp(t / 5.5, 0, 1), e = u * u * (3 - 2 * u); p.set(mix(-64, -6, e), mix(24, 15, e), mix(54, 42, e)); at.set(mix(6, 0, e), mix(6, .6, e), mix(-14, -1.5, e)); S.fov = mix(46, 23.5, e); S.done = u >= 1; } }; }

  // ------------------------------------------------------------ tape and replay
  record(dt) {
    if (this.playing || this.noTape) return; this.tapeT += dt; if (this.tapeT < 1 / 62) return; const T = this.tape, m = this.match; let o = this.head * this.stride; T[o++] = this.tapeT; this.tapeT = 0; const B = this.ball; T.set([B.position.x, B.position.y, B.position.z, B.quaternion.x, B.quaternion.y, B.quaternion.z, B.quaternion.w], o); o += 7;
    for (const a of this.actors) { const r = a.model.root, h = a.model.bones[0].position; T[o++] = a.p.off ? 0 : 1; T[o++] = r.position.x; T[o++] = r.position.z; T[o++] = r.rotation.y; T[o++] = h.x; T[o++] = h.y; T[o++] = h.z; for (const b of a.model.bones) { const q = b.quaternion; T[o++] = q.x; T[o++] = q.y; T[o++] = q.z; T[o++] = q.w; } } this.head = (this.head + 1) % this.capacity; this.taped = Math.min(this.taped + 1, this.capacity); if (m.state === 'goal' && m.goalT > 1.3) this.noTape = true;
  }
  startReplay() {
    const n = Math.min(this.taped, 330), frames = []; let t = 0; for (let i = n; i > 0; i--) { const f = (this.head - i + this.capacity) % this.capacity, o = f * this.stride; frames.push([t, o]); t += this.tape[o]; } if (frames.length < 60) return false; this.playing = { frames, t: 0, end: t, i: 0, netT: false }; const s = Math.sign(this.match.ball.x) || 1, zz = this.tape[frames[Math.floor(n * .55)][1] + 3] >= 0 ? 1 : -1, side = Math.random() < .5, b = this.ball.position, sm = b.clone(), T = this.tape, first = frames[0][1]; sm.set(T[first + 1], T[first + 2], T[first + 3]);
    this.shot = { t: 0, k: 1e3, fov: 32, fn: (q, p, at, S) => { sm.lerp(b, .12); if (side) { p.set(s * (HL + 6.2), 3.1, -zz * 7.5); at.set(mix(sm.x, s * (HL - 6), .3), .9, sm.z * .8); S.fov = clamp(1500 / Math.max(18, p.distanceTo(sm)) * .55, 20, 48); } else { p.set(clamp(sm.x - s * 7, -HL, HL), 2.7, sm.z + zz * 9.5); at.set(sm.x + s * 4, 1, sm.z * .9); S.fov = 40; } } }; this.hard = true; this.fx.clear(); this.ring.visible = this.ring2.visible = this.tip.visible = false; return true;
  }
  /** returns true when finished */
  replay(dt) {
    const P = this.playing; const left = P.end - P.t, slow = left < 3.2 && left > .9 ? .42 : .85; P.t += dt * slow; while (P.i < P.frames.length - 2 && P.frames[P.i + 1][0] <= P.t) P.i++; const [t0, a] = P.frames[P.i], [t1, b] = P.frames[P.i + 1], u = clamp((P.t - t0) / Math.max(1e-4, t1 - t0), 0, 1), T = this.tape, jumpy = Math.hypot(T[b + 1] - T[a + 1], T[b + 3] - T[a + 3]) > 3, f = jumpy ? 0 : u, L = k => mix(T[a + k], T[b + k], f), q = (o, k) => { let d = 0; for (let j = 0; j < 4; j++) d += T[a + k + j] * T[b + k + j]; const s = d < 0 ? -1 : 1; o.set(mix(T[a + k], T[b + k] * s, f), mix(T[a + k + 1], T[b + k + 1] * s, f), mix(T[a + k + 2], T[b + k + 2] * s, f), mix(T[a + k + 3], T[b + k + 3] * s, f)).normalize(); };
    const bp = this.ball.position, ox = Math.abs(bp.x); bp.set(L(1), L(2), L(3)); q(this.ball.quaternion, 4); if (!P.netT && Math.abs(bp.x) > HL + 1 && ox <= HL + 1) { P.netT = true; this.stadium.hitNet(bp.x, bp.y, bp.z, 14); } let k = 8;
    for (const A of this.actors) { const r = A.model.root; r.visible = T[a + k] > 0; r.position.set(L(k + 1), 0, L(k + 2)); r.rotation.y = T[a + k + 3] + wrap(T[b + k + 3] - T[a + k + 3]) * f; A.model.bones[0].position.set(L(k + 4), L(k + 5), L(k + 6)); k += 7; for (const bo of A.model.bones) { q(bo.quaternion, k); k += 4; } A.model.setDetail(this.camera.position.distanceTo(r.position) * this.camera.fov / 30 < this.quality.near); } this.fx.update(dt * slow); return P.t >= P.end - .03;
  }
  endReplay() { this.playing = null; this.shot = null; this.taped = 0; this.head = 0; this.noTape = false; this.hard = true; this.fx.clear(); }
}
