// Fairness check: identical teams must share shots and possession.  node tools/bias-test.mjs [matches] [plain|flip|reverse] [seed]
import { Match } from '../js/sim.js'; import { TEAMS } from '../js/teams.js';
const N = +(process.argv[2] ?? 14), mode = process.argv[3] ?? 'plain', seed = +(process.argv[4] ?? 1), shots = [0, 0], goals = [0, 0], poss = [0, 0], zone = [0, 0]; let own = 0, n = 0;
for (let g = 0; g < N; g++) { const m = new Match({ teams: [TEAMS[4], TEAMS[4]], human: null, seed: seed * 1000 + g * 13, halfSeconds: 100 }); if (mode === 'flip') { m.dir = [-1, 1]; m.placeKickoff(0); } if (mode === 'reverse') m.placeKickoff(1);
  for (;;) { m.step(1 / 60); const o = m.ball.owner; if (m.state === 'play') { n++; if (o) { own++; if (m.ball.x * m.dir[o.side] > 26) zone[o.side]++; } } let f = {}; for (const e of m.events) f[e.type] = 1; m.events.length = 0; for (const p of m.players) p.anims.length = 0; if (f.fade) m.sendOff(); if (f.replay) m.resumeAfterGoal(); if (f.halftime) m.secondHalf(); if (f.fulltime) break; }
  for (const s of [0, 1]) { shots[s] += m.stats[s].shots; goals[s] += m.score[s]; poss[s] += m.stats[s].poss; } }
console.log(mode.padEnd(8), 'shots', shots.join(':'), 'goals', goals.join(':'), 'possession', (poss[0] / (poss[0] + poss[1]) * 100).toFixed(1) + '%', 'final-third time', zone.join(':'), 'owned', (own / n).toFixed(2));
