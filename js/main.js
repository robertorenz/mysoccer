// Boot, menu, match loop and heads-up display.
import * as THREE from 'three';
import { Match, PITCH } from './sim.js';
import { TEAMS, teamById, squad, pickKits, drawFlag } from './teams.js';
import { loadPlayerAssets, createFootballer, FONT } from './player-model.js';
import { loadAnimations, Animator } from './animator.js';
import { Stadium, createBall } from './stadium.js';
import { MatchView, nextFrame } from './view.js';
import { Input, SCHEMES, touchControls } from './input.js';
import { Sound } from './audio.js';

const $ = id => document.getElementById(id), H = 1 / 60, clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); for (const [k, v] of Object.entries(props)) if (k.includes('-') || k === 'role') e.setAttribute(k, v); e.append(...kids); return e; };
const prefs = { home: 'mex', away: 'bra', level: 'normal', minutes: 2, time: 'day', camera: 'tele', scheme: 'arrows', offside: true, graphics: 'auto', sound: true };
try { Object.assign(prefs, JSON.parse(localStorage.getItem('mysoccer') ?? '{}')); } catch { /* storage unavailable */ }
if (!teamById(prefs.home) || !teamById(prefs.away)) { prefs.home = 'mex'; prefs.away = 'bra'; }
const save = () => { try { localStorage.setItem('mysoccer', JSON.stringify(prefs)); } catch { /* play on without saving */ } };
const coarse = matchMedia('(pointer: coarse)').matches; document.body.classList.toggle('touch', coarse);

// ------------------------------------------------------------------ dialogs
const modal = $('modal'); let onEsc = null;
/** every message and choice in the game goes through this one dialog */
function dialog({ title, body, actions = [], esc = null }) {
  $('mTitle').textContent = title; $('mBody').replaceChildren(...[body].flat().filter(Boolean)); $('mActs').replaceChildren(...actions.map((a, i) => el('button', { type: 'button', className: i ? '' : 'main', textContent: a.label, onclick: () => { sound.click(); if (!a.keep) closeDialog(); a.fn?.(); } }))); onEsc = esc; if (!modal.open) modal.showModal(); $('mActs').firstElementChild?.focus(); modal.scrollTop = 0;
}
const closeDialog = () => { if (modal.open) modal.close(); };
modal.addEventListener('cancel', e => { e.preventDefault(); if (onEsc) { const f = onEsc; onEsc = null; closeDialog(); f(); } });

// ------------------------------------------------------------------ renderer
const QUALITY = { high: { dpr: 2, shadow: 4096, near: 17, atlas: 1024, crowd: 1 }, medium: { dpr: 1.25, shadow: 2048, near: 11, atlas: 1024, crowd: .8 }, low: { dpr: .85, shadow: 1024, near: 6, atlas: 512, crowd: .5 } };
let renderer; const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(30, 1, .25, 900), sound = new Sound(), input = new Input(); let stadium, menu, game = null, quality, dprNow = 1;
function applyQuality() { const name = prefs.graphics === 'auto' ? (coarse ? 'medium' : 'high') : prefs.graphics; quality = { ...QUALITY[name] }; dprNow = Math.min(devicePixelRatio, quality.dpr); renderer.setPixelRatio(dprNow); if (stadium) { const s = stadium.sun.shadow; if (s.mapSize.x !== quality.shadow) { s.mapSize.set(quality.shadow, quality.shadow); s.map?.dispose(); s.map = null; } } resize(); }
function resize() { const w = innerWidth, h = innerHeight; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); menu?.frame(); } addEventListener('resize', () => renderer && resize());
const fps = { t: 0, n: 0, wait: 2 };
/** automatic graphics: step resolution, then shadows, down when frames run long */
function watchFps(dt) { if (prefs.graphics !== 'auto' || document.hidden) return; if ((fps.wait -= dt) > 0) return; fps.t += dt; fps.n++; if (fps.t < 2.5) return; const rate = fps.n / fps.t; fps.t = fps.n = 0; if (rate < 44) { if (dprNow > .8) { dprNow = Math.max(.8, dprNow * .8); renderer.setPixelRatio(dprNow); resize(); } else if (stadium.sun.shadow.mapSize.x > 1024) { const s = stadium.sun.shadow; s.mapSize.set(1024, 1024); s.map?.dispose(); s.map = null; quality.near = 6; } fps.wait = 1.5; } }

// ------------------------------------------------------------------ menu: two captains on the pitch
class Menu {
  constructor() { this.spot = new THREE.Vector3(0, 0, 13); this.men = [null, null]; this.group = new THREE.Group(); scene.add(this.group); this.ball = createBall(PITCH.R); this.ball.position.set(.06, PITCH.R, 13.35); this.ball.rotation.set(.5, .8, .2); this.group.add(this.ball); this.t = 0; this.build(); }
  build() {
    for (const s of [0, 1]) {
      const root = $('side' + s), pick = el('div', { className: 'flags', role: 'radiogroup', 'aria-label': s ? 'Computer team' : 'Your team' }); this['pick' + s] = pick;
      for (const t of TEAMS) { const cv = el('canvas', { width: 96, height: 64 }); drawFlag(cv.getContext('2d'), t.flag, 96, 64); const b = el('button', { type: 'button', role: 'radio', 'aria-label': t.name, title: t.name, onclick: () => { sound.click(); this.choose(s, t.id); } }, cv); b.dataset.id = t.id; pick.append(b); }
      pick.addEventListener('keydown', e => { const d = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 4, ArrowUp: -4 }[e.key]; if (!d) return; e.preventDefault(); const i = TEAMS.findIndex(t => t.id === prefs[s ? 'away' : 'home']), n = (i + d + TEAMS.length) % TEAMS.length; this.choose(s, TEAMS[n].id); pick.children[n].focus(); });
      const rate = el('dl', { className: 'rate' }); this['rate' + s] = ['Attack', 'Midfield', 'Defence', 'Pace'].map(n => { const i = el('i'), d = el('dd'); rate.append(el('dt', { textContent: n }), el('i', {}, i), d); return [i, d]; }); const h = el('h2'); this['name' + s] = h; root.append(el('p', { className: 'who', textContent: s ? 'Computer' : 'You' }), h, pick, rate);
    }
    $('opts').append(segment('Level', 'level', [['easy', 'Easy'], ['normal', 'Normal'], ['hard', 'Hard']]), segment('Half', 'minutes', [[2, '2 min'], [4, '4 min'], [6, '6 min']]), segment('Light', 'time', [['day', 'Day'], ['evening', 'Evening'], ['night', 'Night']], v => stadium.setTime(v))); this.sync();
  }
  sync() { for (const s of [0, 1]) { const t = teamById(prefs[s ? 'away' : 'home']); this['name' + s].textContent = t.name; [...this['pick' + s].children].forEach(b => { const on = b.dataset.id === t.id; b.setAttribute('aria-checked', on); b.tabIndex = on ? 0 : -1; }); this['rate' + s].forEach(([i, d], k) => { i.style.width = (t.rate[k] - 60) / 35 * 100 + '%'; d.textContent = t.rate[k]; }); } }
  choose(s, id) { const k = s ? 'away' : 'home', o = s ? 'home' : 'away'; if (prefs[o] === id) prefs[o] = prefs[k]; prefs[k] = id; save(); this.sync(); this.dress(); }
  /** put the two number tens in the shirts that will actually be worn */
  dress() {
    const T = [teamById(prefs.home), teamById(prefs.away)], kits = pickKits(...T);
    for (const s of [0, 1]) { const key = T[s].id + kits[s].shirt, old = this.men[s]; if (old?.key === key) continue; const who = { ...squad(T[s])[s ? 9 : 7], code: T[s].code, height: 1, build: 1 }, m = createFootballer(who, kits[s], { res: 2048, anisotropy: 16 }); m.root.position.set(s ? .62 : -.62, 0, 13); m.root.rotation.y = s ? -.34 : .34; const an = new Animator(m); an.time = s * 1.3 + this.t; an.setIdle(s ? 'idle' : 'proud'); an.idleMix = 1; an.update(.001, { speed: 0 }); this.group.add(m.root); old?.m.dispose(); this.men[s] = { key, m, an }; }
    stadium.dressCrowd(kits[0].shirt, kits[1].shirt, kits[0].trim, kits[1].trim);
  }
  show(v) { $('menu').hidden = !v; this.group.visible = v; if (v) { this.dress(); if (!this.grass) { stadium.tuft(0, 13.4, 5.2, coarse ? 24000 : 90000); this.grass = true; } stadium.shadowBox(9, 7); this.frame(); } if (stadium.blades) stadium.blades.visible = v; }
  frame() { if (game) return; const wide = innerWidth >= 900 || innerHeight < 500, a = camera.aspect; if (wide) { const free = Math.max(.3, 1 - 700 / innerWidth); camera.fov = clamp(25.5 * Math.max(1, .62 / (a * free)), 22, 40); camera.clearViewOffset(); } else { camera.fov = 26; const h = innerHeight, side = $('side0').getBoundingClientRect().top || h * .45, top = 52, vis = side - top; camera.fov = clamp(24 * h / vis * .9, 24, 74); camera.setViewOffset(innerWidth, h, 0, h / 2 - (top + vis / 2), innerWidth, h); } camera.updateProjectionMatrix(); }
  update(dt) { this.t += dt; const s = Math.sin(this.t * .22) * .5; camera.position.set(s, 1.2, 18.3); camera.lookAt(s * .1, innerWidth >= 900 ? .93 : .93, 13); this.men.forEach((q, i) => q?.an.update(dt, { speed: 0, look: [(i ? .34 : -.34) + s * .1 + Math.sin(this.t * .5 + i * 2) * .22, 0] })); stadium.hypeL = stadium.hypeR = .06; stadium.update(dt, this.spot); }
}
function segment(label, key, items, fn) {
  const seg = el('div', { className: 'seg', role: 'radiogroup', 'aria-label': label }), draw = () => [...seg.children].forEach((b, i) => { const on = items[i][0] === prefs[key]; b.setAttribute('aria-checked', on); b.tabIndex = on ? 0 : -1; }); items.forEach(([v, t]) => seg.append(el('button', { type: 'button', role: 'radio', textContent: t, onclick: () => { sound.click(); prefs[key] = v; save(); draw(); fn?.(v); } }))); seg.addEventListener('keydown', e => { const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]; if (!d) return; e.preventDefault(); const i = ([...seg.children].indexOf(document.activeElement) + d + items.length) % items.length; seg.children[i].click(); seg.children[i].focus(); }); draw(); return el('fieldset', {}, el('legend', { textContent: label }), seg);
}
const howTo = () => { const K = SCHEMES[prefs.scheme].keys, r = (k, t) => [el('dt', {}, el('kbd', { textContent: k })), el('dd', { textContent: t })]; return el('dl', { className: 'keys' }, ...r(K.move, 'Run, and aim passes, shots and set pieces'), ...r(K.pass, 'Pass. Defending: tackle standing up'), ...r(K.shoot, 'Hold to build power, release to shoot. Defending: slide tackle'), ...r(K.through, 'Through ball into space'), ...r(K.lob, 'Lob or cross'), ...r(K.sprint, 'Sprint, while stamina lasts'), ...r(K.switch, 'Switch to the next defender'), ...r('Esc', 'Pause'), ...r('C', 'Change camera')); };
const settingsBody = () => el('div', { className: 'set' }, segment('Controls', 'scheme', Object.entries(SCHEMES).reverse().map(([k, s]) => [k, s.name]), v => { input.scheme = v; hint(); }), segment('Camera', 'camera', [['tele', 'Broadcast'], ['close', 'Close'], ['end', 'Behind']], v => { if (game) game.view.mode = v; }), segment('Offside', 'offside', [[true, 'On'], [false, 'Off']], v => { if (game) game.match.offsideOn = v; }), segment('Graphics', 'graphics', [['auto', 'Auto'], ['high', 'High'], ['medium', 'Medium'], ['low', 'Low']], applyQuality), segment('Sound', 'sound', [[true, 'On'], [false, 'Off']], () => { sound.setOn(prefs.sound); icons(); }));
const showSettings = back => dialog({ title: 'Settings', body: settingsBody(), actions: [{ label: 'Done', fn: back }], esc: back ?? (() => {}) });
const showHow = back => dialog({ title: 'How to play', body: [howTo(), el('p', { className: 'mute', style: 'margin-top:16px', textContent: 'A gamepad works too: A pass, B shoot, X lob, Y through ball, right shoulder sprint.' })], actions: [{ label: 'Got it', fn: back }], esc: back ?? (() => {}) });

// ------------------------------------------------------------------ match
async function startMatch() {
  sound.start(); $('fade').classList.add('on'); await wait(280); menu.show(false); camera.clearViewOffset(); const L = $('load'); L.classList.remove('out'); L.hidden = false; $('loadtext').textContent = 'Teams are in the tunnel'; $('loadbar').style.width = 0; await nextFrame();
  const teams = [teamById(prefs.home), teamById(prefs.away)], kits = pickKits(...teams), match = new Match({ teams, human: demo ? null : 0, level: prefs.level, halfSeconds: prefs.minutes * 60, offside: prefs.offside }), view = new MatchView(scene, camera, stadium, match, quality);
  await view.build(kits, p => $('loadbar').style.width = p * 100 + '%'); view.mode = prefs.camera; if (stadium.timeName !== prefs.time) stadium.setTime(prefs.time); stadium.dressCrowd(kits[0].shirt, kits[1].shirt, kits[0].trim, kits[1].trim); game = { match, view, kits, teams, acc: 0, paused: false, hype: .2, noteT: 0, goalT: 0, intro: true, last: {} };
  $('board').querySelectorAll('canvas').forEach((c, i) => drawFlag(c.getContext('2d'), teams[i].flag, 48, 32)); $('c0').textContent = teams[0].code; $('c1').textContent = teams[1].code; input.scheme = prefs.scheme; input.clear(); input.active = true; hint(); $('hud').hidden = false; view.introShot(); view.before(); view.update(H, 1); view.camera_(H); renderer.compile(scene, camera); L.classList.add('out'); $('fade').classList.remove('on'); setTimeout(() => L.hidden = true, 500); fps.wait = 3; sound.cheer(.5); $('gl').tabIndex = -1; $('gl').focus({ preventScroll: true });
}
const wait = ms => new Promise(r => setTimeout(r, ms));
function quit() { input.active = false; game?.view.dispose(); game = null; $('hud').hidden = true; document.body.classList.remove('replay', 'party'); $('goal').className = ''; $('note').className = ''; stadium.setScreen('', '', 0, 0, ''); menu.show(true); fps.wait = 2; }
async function leave() { $('fade').classList.add('on'); await wait(280); quit(); $('fade').classList.remove('on'); $('btnPlay').focus(); }
async function again() { $('fade').classList.add('on'); await wait(280); quit(); await startMatch(); }
function pause() { if (!game || game.paused || modal.open || game.over) return; game.paused = true; input.clear(); const back = () => { game.paused = false; input.clear(); fps.wait = 1; }, open = () => dialog({ title: 'Paused', body: el('p', { className: 'mute', textContent: `${game.teams[0].name} ${game.match.score[0]}, ${game.teams[1].name} ${game.match.score[1]}` }), actions: [{ label: 'Resume', fn: back }, { label: 'How to play', keep: true, fn: () => showHow(open) }, { label: 'Settings', keep: true, fn: () => showSettings(open) }, { label: 'Restart match', fn: again }, { label: 'Leave match', fn: leave }], esc: back }); open(); }
function report() {
  const { match: m, teams: t } = game, [a, b] = m.stats, P = a.poss + b.poss || 1, pc = s => s.passes ? Math.min(100, Math.round(s.good / Math.max(s.good, s.passes) * 100)) + '%' : '0%', rows = [[Math.round(a.poss / P * 100) + '%', 'Possession', 100 - Math.round(a.poss / P * 100) + '%'], [a.shots, 'Shots', b.shots], [a.onTarget, 'On target', b.onTarget], [a.saves, 'Saves', b.saves], [pc(a), 'Pass accuracy', pc(b)], [a.tackles, 'Tackles won', b.tackles], [a.corners, 'Corners', b.corners], [a.fouls, 'Fouls', b.fouls], [a.offsides, 'Offsides', b.offsides]];
  const list = s => el('div', {}, ...m.scorers.filter(g => g.side === s).map(g => el('p', { textContent: `${g.p?.name ?? ''} ${g.m}'${g.own ? ' (own goal)' : ''}` })), ...m.cards.filter(c => c.card === 'red' && c.p.side === s).map(c => el('p', { textContent: `${c.p.name} ${c.m}' sent off` })));
  return [el('div', { className: 'res' }, el('span', { textContent: t[0].name }), el('b', { textContent: `${m.score[0]} : ${m.score[1]}` }), el('span', { textContent: t[1].name })), el('div', { className: 'goals' }, list(0), list(1)), el('table', { className: 'st' }, el('tbody', {}, ...rows.map(r => el('tr', {}, ...r.map(c => el('td', { textContent: c }))))))];
}
const RESTART = { corner: 'Corner', goalkick: 'Goal kick', free: 'Free kick', penalty: 'Penalty', throw: 'Throw-in' };
function note(t, cls = '', secs = 2.2) { $('note').textContent = t; $('note').className = 'on ' + cls; game.noteT = secs; }
function handle(e) {
  const { match: m, view: v } = game, us = m.human;
  switch (e.type) {
    case 'kick': sound.kick(e.power); break; case 'bounce': sound.bounce(e.v); break; case 'net': stadium.hitNet(e.x, e.y, e.z, e.v); sound.net(); break;
    case 'post': sound.post(); game.hype = .85; sound.groan(); break; case 'tackle': sound.thud(); game.hype = Math.max(game.hype, .35); break; case 'slide': sound.hiss(700, .7, .4, .22, .03); break;
    case 'shot': game.hype = Math.max(game.hype, e.d < 28 ? .8 : .5); break; case 'save': if (!e.easy) { sound.thud(); game.hype = .75; sound.cheer(.4); note(e.hold ? `Saved by ${e.by.name}` : `${e.by.name} pushes it away`); } break; case 'miss': if (e.near) { sound.groan(); game.hype = .6; } break;
    case 'whistle': sound.whistle(e.n); break; case 'offside': note(`Offside, ${e.by.name}`); break;
    case 'foul': note(e.card ? `${e.card === 'red' ? 'Red card' : 'Yellow card'} for ${e.by.name}` : `Foul by ${e.by.name}`, e.card === 'red' ? 'r' : e.card ? 'y' : '', 2.8); game.hype = .6; if (e.pen) setTimeout(() => game && note(`Penalty to ${m.teams[e.on.side].name}`), 1400); if (e.card) v.refCard(e.card, e.by); break;
    case 'dead': if (!e.why && RESTART[e.kind]) note(`${RESTART[e.kind]} to ${m.teams[e.side].name}`); break; case 'fade': $('fade').classList.add('on'); m.sendOff(); break;
    case 'restart': v.cut(); v.ref.p.cardAt = null; $('fade').classList.remove('on'); hint(); if (e.kind !== 'kickoff' && e.side === us) note(e.kind === 'throw' || e.kind === 'goalkick' ? 'Aim, then pass or lob' : e.kind === 'corner' ? 'Lob to cross, pass to play short' : 'Aim, then hold shoot', '', 3.2); break;
    case 'goal': { game.hype = 1; game.goal = e.side; sound.cheer(e.side === us || us === null ? 1.25 : .8); setTimeout(() => { if (!game || m.state !== 'goal') return; const s = m.scorers.at(-1); $('goal').children[0].textContent = 'Goal'; $('goal').children[1].textContent = `${s.p?.name ?? m.teams[e.side].name}${s.own ? ' (own goal)' : ''} ${s.m}'`; $('goal').className = 'on'; document.body.classList.add('party'); stadium.setScreen('', '', 0, 0, '', 'GOAL'); v.celebrationShot(); }, 950); break; }
    case 'replay': replay(true); break;
    case 'halftime': game.over = true; dialog({ title: 'Half-time', body: report(), actions: [{ label: 'Start second half', fn: () => { game.over = false; m.secondHalf(); fps.wait = 1; } }, { label: 'Settings', keep: true, fn: () => showSettings(() => handle({ type: 'halftime' })) }, { label: 'Leave match', fn: leave }] }); input.clear(); break;
    case 'fulltime': { game.over = true; const [a, b] = m.score; sound.cheer(.9); dialog({ title: a === b ? 'Full time: a draw' : `${m.teams[a > b ? 0 : 1].name} win`, body: report(), actions: [{ label: 'Play again', fn: again }, { label: 'Change teams', fn: leave }] }); break; }
  }
}
async function replay(on) {
  const g = game, v = g.view; if (g.swap) return; g.swap = true; $('fade').classList.add('on'); await wait(280); g.swap = false; if (game !== g) return; $('goal').className = ''; document.body.classList.remove('party');
  if (on && v.startReplay()) { document.body.classList.add('replay'); $('skip').hidden = false; note('Replay', '', 99); } else { v.endReplay(); document.body.classList.remove('replay'); $('skip').hidden = true; note('', '', 0); g.match.resumeAfterGoal(); for (const e of g.match.events.splice(0)) handle(e); g.goal = null; g.last = {}; input.clear(); } $('fade').classList.remove('on'); fps.wait = 1;
}
function tick(dt) {
  const g = game, { match: m, view: v } = g; if (g.paused || g.over) { stadium.update(dt, v.focus); sound.update(dt, .08, false); return; } if ((g.noteT -= dt) < 0) $('note').className = '';
  if (g.intro) { v.update(dt, 1); v.camera_(dt); if (v.shot?.done || input.edge.pass || input.edge.shoot) { v.shot = null; v.cut(); g.intro = false; input.clear(); sound.whistle(1); } }
  else if (v.playing) { const e = input.edge; if ((e.pass || e.shoot) && !g.swap) replay(false); input.edge = {}; if (v.replay(dt) && !g.swap) replay(false); v.camera_(dt); }
  else {
    g.acc = Math.min(g.acc + dt, .1); while (g.acc >= H) { g.acc -= H; if (g.swap) continue; v.before(); const st = m.state, inp = input.read(v.setPieceYaw() ?? v.yaw()); m.step(H, inp); for (const e of m.events.splice(0)) handle(e); if (g.over) break; if (st !== m.state) hint(); } v.update(dt, g.acc / H); v.camera_(dt);
  }
  const near = clamp((Math.abs(m.ball.x) - 26) / 26, 0, 1) * (m.state === 'play' ? .34 : .1); g.hype = Math.max(g.hype - dt * (m.state === 'goal' ? .05 : .28), .06 + near); sound.update(dt, g.hype, true); stadium.hypeL = g.goal === 1 ? .02 : g.hype * .95; stadium.hypeR = g.goal === 0 ? .02 : g.hype * .95; stadium.update(dt, v.shot && v.playing ? v.ball.position : v.focus); hud(g, m);
}

// ------------------------------------------------------------------ heads-up display
const rad = $('radar').getContext('2d'); let radT = 0;
function hud(g, m) {
  const L = g.last, set = (k, v, f) => { if (L[k] !== v) { L[k] = v; f(v); } }, q = m.minute(), t = q.extra ? `${q.m}+${q.extra}` : `${q.m}:${String(q.s).padStart(2, '0')}`; set('clock', t, v => $('clock').textContent = v); set('s0', m.score[0], v => $('s0').textContent = v); set('s1', m.score[1], v => $('s1').textContent = v); if (m.state !== 'goal') set('scr', `${m.score}|${q.m}`, () => stadium.setScreen(g.teams[0].code, g.teams[1].code, ...m.score, `${q.m}'`));
  const s = m.sel; $('who').style.display = s ? '' : 'none'; if (s) { set('who', s.id, () => { $('whoNum').textContent = s.number; $('whoName').textContent = s.name; }); set('st', Math.round(s.stamina * 50), v => $('stam').style.width = v * 2 + '%'); set('pow', m.charging ? Math.round(m.charge * 50) : -1, v => { $('powBox').className = 'pow' + (v >= 0 ? ' on' : '') + (v > 43 ? ' over' : ''); $('pow').style.width = Math.max(0, v) * 2 + '%'; }); }
  set('hideR', !!g.view.behind, v => $('radar').style.visibility = v ? 'hidden' : ''); if (++radT % 3) return; const c = rad, W = 420, Hh = 280, X = x => (x / 105 + .5) * (W - 24) + 12, Z = z => (z / 68 + .5) * (Hh - 24) + 12; c.clearRect(0, 0, W, Hh); c.fillStyle = 'rgba(11,51,36,.72)'; c.fillRect(0, 0, W, Hh); c.strokeStyle = 'rgba(245,248,244,.55)'; c.lineWidth = 2; c.strokeRect(12, 12, W - 24, Hh - 24); c.beginPath(); c.moveTo(W / 2, 12); c.lineTo(W / 2, Hh - 12); c.stroke(); c.beginPath(); c.arc(W / 2, Hh / 2, 34, 0, 7); c.stroke(); for (const a of [-1, 1]) c.strokeRect(a < 0 ? 12 : W - 12 - 62, Hh / 2 - 76, 62, 152);
  for (const p of m.players) { if (p.off) continue; const k = p.i ? g.kits[p.side] : g.teams[p.side].gk; c.fillStyle = k.shirt; c.strokeStyle = p === s ? '#ff5a2b' : k.shirt > '#b' ? '#10231b' : '#ffffff'; c.lineWidth = p === s ? 5 : 2; c.beginPath(); c.arc(X(p.x), Z(p.z), p === s ? 10 : 7.5, 0, 7); c.fill(); c.stroke(); } c.fillStyle = '#fff'; c.strokeStyle = '#10231b'; c.lineWidth = 2; c.beginPath(); c.arc(X(m.ball.x), Z(m.ball.z), 5.5, 0, 7); c.fill(); c.stroke();
}
function hint() { if (!game) return; const m = game.match, K = SCHEMES[prefs.scheme].keys, own = m.ball.owner?.side === m.human, r = m.state === 'restart' && m.restart?.side === m.human, items = m.human === null ? [] : r ? [[K.pass, 'Pass'], [K.lob, 'Lob'], ...(m.restart.type === 'throw' || m.restart.type === 'kickoff' ? [] : [[K.shoot, 'Shoot']])] : own ? [[K.pass, 'Pass'], [K.through, 'Through'], [K.lob, 'Lob'], [K.shoot, 'Shoot'], [K.sprint, 'Sprint']] : [[K.pass, 'Tackle'], [K.shoot, 'Slide'], [K.switch, 'Switch'], [K.sprint, 'Sprint']], key = items.flat().join(); if (key === game.hintKey) return; game.hintKey = key; $('hint').replaceChildren(...items.map(([k, t]) => el('span', {}, el('kbd', { textContent: k }), t))); }
setInterval(hint, 250);
const svg = d => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`; // fixed markup, never user text
function icons() { $('btnSound').innerHTML = svg('<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z"/>' + (prefs.sound ? '<path d="M15.5 9a4.5 4.5 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11"/>' : '<path d="M16 9.5l5 5M21 9.5l-5 5"/>')); $('btnSound').setAttribute('aria-label', prefs.sound ? 'Turn sound off' : 'Turn sound on'); $('btnSound').setAttribute('aria-pressed', prefs.sound); $('btnCam').innerHTML = svg('<path d="M3 7h11v10H3zM14 10.5l6-3v9l-6-3"/>'); $('btnPause').innerHTML = svg('<path d="M8 5v14M16 5v14"/>'); }
const nextCam = () => { if (!game) return; const o = ['tele', 'close', 'end']; prefs.camera = o[(o.indexOf(prefs.camera) + 1) % 3]; save(); game.view.mode = prefs.camera; note(`${{ tele: 'Broadcast', close: 'Close', end: 'Behind' }[prefs.camera]} camera`, '', 1.4); };

// ------------------------------------------------------------------ boot
const demo = location.hash === '#demo';
const progress = (p, t) => { $('loadbar').style.width = p * 100 + '%'; if (t) $('loadtext').textContent = t; };
function fatal(title, text) { $('load').hidden = true; dialog({ title, body: el('p', { textContent: text }), actions: [{ label: 'Try again', fn: () => location.reload() }] }); }
async function boot() {
  try { renderer = new THREE.WebGLRenderer({ canvas: $('gl'), antialias: true, powerPreference: 'high-performance' }); } catch { return fatal('3D graphics are off', 'This game needs WebGL. Turn on hardware acceleration in your browser settings, then try again.'); }
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap; renderer.toneMapping = THREE.ACESFilmicToneMapping; applyQuality(); sound.on = prefs.sound; input.scheme = prefs.scheme; icons(); progress(.1);
  await Promise.all([loadPlayerAssets(), ...['A1', 'ćčŠ'].map(t => document.fonts.load(`800 40px ${FONT}`, t).catch(() => {}))]); progress(.45, 'Lacing boots'); await loadAnimations(); progress(.6, 'Opening the gates'); await nextFrame();
  stadium = new Stadium(scene, renderer, { crowd: quality.crowd, time: prefs.time }); stadium.sun.shadow.mapSize.set(quality.shadow, quality.shadow); progress(.85, 'Picking the captains'); await nextFrame(); menu = new Menu(); menu.show(true); menu.update(.016); resize(); renderer.compile(scene, camera); progress(1); $('menu').hidden = false; document.body.classList.remove('loading'); $('load').classList.add('out'); setTimeout(() => $('load').hidden = !game, 550);
  $('btnPlay').onclick = startMatch; $('btnHow').onclick = () => showHow(); $('btnSettings').onclick = () => showSettings(); $('btnPause').onclick = pause; $('btnCam').onclick = nextCam; $('btnSound').onclick = () => { prefs.sound = !prefs.sound; save(); sound.setOn(prefs.sound); icons(); }; $('skip').onclick = () => replay(false); input.onArrows = () => { if (modal.open || !game) return; prefs.scheme = input.scheme = 'arrows'; save(); hint(); note('Arrow keys on: S pass, D shoot, A lob, W through', '', 4); }; input.onPause = () => game && !game.over && pause(); touchControls(input, $('touch'));
  addEventListener('keydown', e => { if (!game || modal.open || e.repeat) return; if (e.code === 'Escape' || e.code === 'KeyP') { e.preventDefault(); pause(); } else if (e.code === 'KeyC') nextCam(); }); addEventListener('pointerdown', () => sound.start(), { once: true }); document.addEventListener('visibilitychange', () => { if (document.hidden && game && !game.intro) pause(); });
  let last = performance.now(); renderer.setAnimationLoop(now => { const dt = clamp((now - last) / 1000, 0, .1); last = now; if (game) tick(dt); else if (!$('menu').hidden) menu.update(dt); renderer.render(scene, camera); watchFps(dt); }); window.mysoccer = { get game() { return game; }, renderer, stadium, input, prefs, startMatch, fps }; if (demo) startMatch();
}
boot().catch(e => { console.error(e); fatal('The match could not start', 'Some game files did not load. Check the connection, then try again.'); });
