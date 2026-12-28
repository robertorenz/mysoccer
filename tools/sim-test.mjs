// Headless balance and rules check:  node tools/sim-test.mjs [matches] [level]
import { Match, PITCH } from '../js/sim.js'; import { TEAMS } from '../js/teams.js';
const N = +(process.argv[2] ?? 12), level = process.argv[3] ?? 'normal', T = {}, add = (k, v = 1) => T[k] = (T[k] ?? 0) + v, t0 = performance.now(); let steps = 0, stuck = 0, bad = 0;
for (let g = 0; g < N; g++) {
  const m = new Match({ teams: [TEAMS[g % 12], TEAMS[(g * 5 + 3) % 12]], human: null, level, halfSeconds: 150, seed: 1000 + g }); let guard = 0, lastState = '', st = 0;
  while (guard++ < 60 * 900) { m.step(1 / 60); steps++; if (m.state === lastState) st += 1 / 60; else { st = 0; lastState = m.state; } if (st > 30 && m.state !== 'play') { stuck++; console.log('stuck in', m.state, m.restart?.type); break; }
    if (!Number.isFinite(m.ball.x + m.ball.y + m.ball.z) || m.players.some(p => !Number.isFinite(p.x + p.z + p.h))) { bad++; console.log('NaN', g, m.state); break; }
    for (const e of m.events) add('e:' + e.type + (e.kind ? ':' + e.kind : '') + (e.type === 'foul' && e.card ? ':' + e.card : '')); const over = m.events.some(e => e.type === 'fulltime'), ht = m.events.some(e => e.type === 'halftime'), rp = m.events.some(e => e.type === 'replay'), fd = m.events.some(e => e.type === 'fade'); m.events.length = 0; for (const p of m.players) p.anims.length = 0; if (fd) m.sendOff(); if (rp) m.resumeAfterGoal(); if (ht) m.secondHalf(); if (over) break; }
  add('goals', m.score[0] + m.score[1]); add('nil', +(m.score[0] + m.score[1] === 0)); for (const s of m.stats) for (const k in s) add(k, s[k]); if (g < 6) console.log(m.teams.map(t => t.code).join('-'), m.score.join('-'));
}
const per = k => ((T[k] ?? 0) / N).toFixed(2); console.log(`${N} matches, ${level}: ${((performance.now() - t0) / 1000).toFixed(1)}s, ${(steps / (performance.now() - t0) * 1000 / 60).toFixed(0)}x realtime | stuck ${stuck} NaN ${bad}`);
console.log('per match:', ['goals', 'shots', 'onTarget', 'saves', 'passes', 'good', 'tackles', 'corners', 'fouls', 'offsides'].map(k => `${k} ${per(k)}`).join(', ')); console.log(Object.keys(T).filter(k => k.startsWith('e:')).sort().map(k => `${k.slice(2)} ${per(k)}`).join(', ')); process.exitCode = stuck || bad ? 1 : 0;
