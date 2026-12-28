// Plays matches through the human control path with a simple scripted player.
//   node tools/human-test.mjs [matches] [level] [seed]
import { Match, PITCH } from '../js/sim.js'; import { TEAMS } from '../js/teams.js';
const [N = 6, level = 'normal', seed = 1] = process.argv.slice(2), dt = 1 / 60; const T = { goals: [0, 0], shots: [0, 0], passes: [0, 0], tackles: [0, 0], restarts: {} }; let bad = 0;
for (let i = 0; i < +N; i++) {
  const m = new Match({ teams: [TEAMS[i % 12], TEAMS[(i + 5) % 12]], human: 0, level, halfSeconds: 120, seed: +seed * 100 + i }); let t = 0, hold = 0, wait = 0, still = 0, lx = 0, lz = 0, done = false; const rnd = (() => { let s = +seed * 977 + i * 31 + 1; return () => (s = s * 16807 % 2147483647) / 2147483647; })();
  while (!done && t < 900) {
    t += dt; wait -= dt; const inp = { mx: 0, mz: 0, sprint: false, pass: false, passDown: false, shoot: false, shootDown: false, lobDown: false, throughDown: false, switchDown: false }, s = m.sel, b = m.ball, gx = m.dir[0] * PITCH.HL;
    if (s) { if (m.state === 'restart' && m.restart?.side === 0) { if (wait < -.8) { inp.passDown = inp.pass = true; wait = .5; } }
      else if (b.owner === s) { const D = Math.hypot(gx - s.x, s.z); inp.mx = (gx - s.x) / D; inp.mz = -s.z / D * .8; inp.sprint = D > 25; if (hold > 0 || D < 21) { if (!hold) inp.shootDown = true; hold += dt; inp.shoot = hold < .33; if (hold > .6) hold = 0; } else if (wait < 0 && rnd() < .035) { inp[['passDown', 'throughDown', 'passDown', 'lobDown'][rnd() * 4 | 0]] = true; wait = .7; } }
      else { hold = 0; const D = Math.hypot(b.x - s.x, b.z - s.z) || 1; inp.mx = (b.x - s.x) / D; inp.mz = (b.z - s.z) / D; inp.sprint = D > 4; if (D < 1.7 && wait < 0) { inp.passDown = true; wait = .6; } else if (D < 3 && wait < 0 && rnd() < .004) { inp.shootDown = true; wait = 1; } else if (D > 16 && wait < 0) { inp.switchDown = true; wait = .5; } } }
    m.step(dt, inp); for (const e of m.events.splice(0)) { if (e.type === 'fade') m.sendOff(); else if (e.type === 'replay') m.resumeAfterGoal(); else if (e.type === 'halftime') m.secondHalf(); else if (e.type === 'fulltime') done = true; else if (e.type === 'restart') T.restarts[e.kind] = (T.restarts[e.kind] ?? 0) + 1; } for (const p of m.players) { p.anims.length = 0; if (!Number.isFinite(p.x + p.z + p.h)) { console.log('NaN', p.name, t); bad++; done = true; break; } }
    still = Math.hypot(b.x - lx, b.z - lz) < .02 ? still + dt : 0; lx = b.x; lz = b.z; if (still > 14) { console.log('stuck', m.state, m.restart?.type, t.toFixed(1)); bad++; break; }
  } if (!done) bad++; for (const k of [0, 1]) { T.goals[k] += m.score[k]; for (const q of ['shots', 'passes', 'tackles']) T[q][k] += m.stats[k][q]; }
} console.log(level, `${N} matches, human:computer`, JSON.stringify(T), bad ? 'PROBLEMS ' + bad : 'no problems'); process.exitCode = bad ? 1 : 0;
