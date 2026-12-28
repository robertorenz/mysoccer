// Twelve national sides. Players are invented; kits are plain interpretations of each country's colours.
// pattern: plain | stripes | hoops | sash | checks | band | halves | pin | chevron
const T = (id, name, code, flag, home, away, gk, rate, form, names) => ({ id, name, code, flag, home, away, gk, rate, form, names: names.split(' ') });
const kit = (shirt, second, pattern, trim, num, shorts, socks, sockTrim = trim, boots = '#e9eef0') => ({ shirt, second, pattern, trim, num, shorts, socks, sockTrim, boots });

export const TEAMS = [
  T('mex', 'Mexico', 'MEX', { v: ['#006847', '#ffffff', '#ce1126'], dot: '#8a6a3b' },
    kit('#0b6b4a', '#0a5a3f', 'chevron', '#c8202f', '#ffffff', '#f4f6f5', '#c8202f', '#ffffff'), kit('#f2efe6', '#e2ddd0', 'chevron', '#0b6b4a', '#7a1f2b', '#7a1f2b', '#f2efe6', '#7a1f2b'), kit('#1d1f24', '#2a2d34', 'plain', '#e6b422', '#e6b422', '#1d1f24', '#1d1f24', '#e6b422'),
    [79, 80, 78, 80], '4-3-3', 'Aguirre Beltrán Cárdenas Duarte Escalante Fuentes Galindo Herrera Ibarra Jurado Lozada'),
  T('arg', 'Argentina', 'ARG', { h: ['#75aadb', '#ffffff', '#75aadb'], dot: '#e8a92c' },
    kit('#ffffff', '#7ab6e3', 'stripes', '#1c1f26', '#1c1f26', '#1c1f26', '#ffffff', '#7ab6e3'), kit('#1f3f77', '#18335f', 'plain', '#7ab6e3', '#ffffff', '#1f3f77', '#1f3f77', '#7ab6e3'), kit('#2f9e5b', '#278a4e', 'plain', '#ffffff', '#ffffff', '#2f9e5b', '#2f9e5b'),
    [89, 87, 84, 84], '4-3-3', 'Acosta Benítez Cabrera Domínguez Echeverría Ferreyra Godoy Heredia Insúa Juárez Ledesma'),
  T('bra', 'Brazil', 'BRA', { bra: 1 },
    kit('#f7d417', '#efc90a', 'plain', '#0f8a4b', '#0f7a43', '#1f55a5', '#ffffff', '#0f8a4b'), kit('#1c4fa1', '#17438a', 'plain', '#f7d417', '#ffffff', '#ffffff', '#1c4fa1', '#f7d417'), kit('#5c6670', '#4e5760', 'plain', '#f7d417', '#ffffff', '#5c6670', '#5c6670'),
    [90, 85, 84, 89], '4-3-3', 'Almeida Barreto Cardoso Duarte Esteves Furtado Guedes Henrique Ivo Jardim Lacerda'),
  T('esp', 'Spain', 'ESP', { h: ['#aa151b', '#f1bf00', '#aa151b'], hw: [1, 2, 1] },
    kit('#c3141e', '#ad0f18', 'pin', '#f3c21a', '#f3c21a', '#1b2a4a', '#c3141e', '#f3c21a'), kit('#f3f0e1', '#e9e3c8', 'plain', '#c3141e', '#c3141e', '#f3f0e1', '#f3f0e1', '#c3141e'), kit('#3aa56b', '#30925d', 'plain', '#101418', '#101418', '#3aa56b', '#3aa56b'),
    [86, 90, 85, 83], '4-3-3', 'Abascal Bermejo Carrasco Delgado Espinosa Figueroa Gallardo Hidalgo Iglesias Junquera Lafuente'),
  T('fra', 'France', 'FRA', { v: ['#0055a4', '#ffffff', '#ef4135'] },
    kit('#1d3a78', '#172f63', 'band', '#e33b3b', '#ffffff', '#ffffff', '#c8202f', '#ffffff'), kit('#f7f8f9', '#e7ebef', 'pin', '#1d3a78', '#1d3a78', '#f7f8f9', '#f7f8f9', '#1d3a78'), kit('#e6c229', '#d5b11c', 'plain', '#1d2733', '#1d2733', '#e6c229', '#e6c229'),
    [90, 85, 87, 90], '4-2-3-1', 'Aubert Bonnet Chevalier Delorme Etienne Fontaine Garnier Humbert Imbert Jacquet Lemaire'),
  T('ger', 'Germany', 'GER', { h: ['#17181a', '#dd0000', '#ffce00'] },
    kit('#f8f9f9', '#1b1c1f', 'band', '#1b1c1f', '#1b1c1f', '#1b1c1f', '#f8f9f9', '#1b1c1f'), kit('#23493c', '#1c3c31', 'hoops', '#d9e3dc', '#ffffff', '#23493c', '#23493c', '#d9e3dc'), kit('#d8622a', '#c25420', 'plain', '#1b1c1f', '#ffffff', '#d8622a', '#d8622a'),
    [85, 87, 84, 82], '4-2-3-1', 'Albrecht Brandt Clausen Dietrich Eberhardt Falk Gerlach Hartwig Imhof Jansen Lindner'),
  T('eng', 'England', 'ENG', { cross: ['#ffffff', '#ce1124'] },
    kit('#fafbfb', '#eceff1', 'plain', '#1a2c55', '#1a2c55', '#1a2c55', '#fafbfb', '#c8202f'), kit('#b81d2b', '#a01624', 'plain', '#ffffff', '#ffffff', '#ffffff', '#b81d2b', '#ffffff'), kit('#4ec3c9', '#3fb0b6', 'plain', '#1a2c55', '#1a2c55', '#4ec3c9', '#4ec3c9'),
    [88, 86, 85, 85], '4-2-3-1', 'Ashworth Barlow Cartwright Dawes Ellison Fairley Granger Holloway Ingham Jessop Langford'),
  T('ita', 'Italy', 'ITA', { v: ['#009246', '#ffffff', '#ce2b37'] },
    kit('#1e62b8', '#1a57a5', 'pin', '#ffffff', '#ffffff', '#ffffff', '#1e62b8', '#ffffff'), kit('#f8f9fa', '#e6eaee', 'plain', '#1e62b8', '#1e62b8', '#1e62b8', '#f8f9fa', '#1e62b8'), kit('#8c9399', '#7c8389', 'plain', '#101418', '#101418', '#8c9399', '#8c9399'),
    [82, 84, 87, 81], '4-4-2', 'Amoroso Bellini Colombo Donati Esposito Ferrante Grassi Iacono Lombardi Marchetti Neri'),
  T('ned', 'Netherlands', 'NED', { h: ['#ae1c28', '#ffffff', '#21468b'] },
    kit('#f26a1b', '#e35c0e', 'pin', '#15181c', '#ffffff', '#ffffff', '#f26a1b', '#15181c'), kit('#1f3c78', '#2b57a6', 'halves', '#f26a1b', '#ffffff', '#1f3c78', '#1f3c78', '#f26a1b'), kit('#bfd22b', '#aec01f', 'plain', '#15181c', '#15181c', '#bfd22b', '#bfd22b'),
    [84, 85, 86, 84], '4-3-3', 'Aalders Bakker Coenen Dekker Evers Franken Groot Hendriks Jonker Kuipers Lammers'),
  T('cro', 'Croatia', 'CRO', { h: ['#e0202a', '#ffffff', '#1f3f8f'], dot: '#e0202a' },
    kit('#ffffff', '#d81e2c', 'checks', '#1f3f8f', '#1f3f8f', '#ffffff', '#1f3f8f', '#ffffff'), kit('#17233f', '#223358', 'checks', '#d81e2c', '#ffffff', '#17233f', '#17233f', '#d81e2c'), kit('#f0c531', '#e0b420', 'plain', '#17233f', '#17233f', '#f0c531', '#f0c531'),
    [81, 87, 82, 78], '4-3-3', 'Antić Babić Cvitan Delić Erceg Filipović Grgić Horvat Ivković Jurić Kolar'),
  T('jpn', 'Japan', 'JPN', { disc: ['#ffffff', '#bc002d'] },
    kit('#22398c', '#2d4aa8', 'hoops', '#ffffff', '#ffffff', '#22398c', '#22398c', '#ffffff'), kit('#f7f8f8', '#e3e7ea', 'pin', '#c8202f', '#22398c', '#f7f8f8', '#f7f8f8', '#c8202f'), kit('#e0762f', '#cf6722', 'plain', '#ffffff', '#ffffff', '#e0762f', '#e0762f'),
    [80, 82, 79, 87], '4-2-3-1', 'Aoki Baba Chiba Doi Endo Fujita Goto Hayashi Imai Kimura Matsui'),
  T('nga', 'Nigeria', 'NGA', { v: ['#008751', '#ffffff', '#008751'] },
    kit('#1d9a5b', '#0f7a45', 'chevron', '#ffffff', '#ffffff', '#1d9a5b', '#1d9a5b', '#ffffff'), kit('#f6f8f7', '#dfe8e3', 'chevron', '#1d9a5b', '#0f7a45', '#f6f8f7', '#f6f8f7', '#1d9a5b'), kit('#e5b32a', '#d5a31c', 'plain', '#14251c', '#14251c', '#e5b32a', '#e5b32a'),
    [83, 78, 77, 90], '4-4-2', 'Abiodun Balogun Chukwu Danjuma Ekwueme Folarin Ganiyu Hassan Igwe Jideofor Lawal'),
];
export const teamById = id => TEAMS.find(t => t.id === id);

const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
export const colourGap = (a, b) => { const [x, y] = [rgb(a), rgb(b)]; return Math.hypot((x[0] - y[0]) * .55, (x[1] - y[1]) * .8, (x[2] - y[2]) * .45); };
const mixHex = k => { const s = rgb(k.shirt), t = rgb(k.second), w = { stripes: .5, checks: .5, halves: .5, hoops: .4 }[k.pattern] ?? .1; return '#' + s.map((c, i) => Math.round(c + (t[i] - c) * w).toString(16).padStart(2, '0')).join(''); };
/** the away side changes strip only when the two shirts would be hard to tell apart */
export function pickKits(home, away) { const h = home.home; return [h, colourGap(mixHex(h), mixHex(away.home)) < 78 ? away.away : away.home]; }

/** draw a flag into a 2D context */
export function drawFlag(c, f, w, h) {
  const R = (x, y, a, b, col) => { c.fillStyle = col; c.fillRect(x, y, a, b); }, disc = (x, y, r, col) => { c.fillStyle = col; c.beginPath(); c.arc(x, y, r, 0, 7); c.fill(); };
  if (f.v) f.v.forEach((k, i) => R(Math.round(i * w / 3), 0, Math.ceil(w / 3), h, k));
  if (f.h) { const hw = f.hw ?? [1, 1, 1], s = hw.reduce((a, b) => a + b); let y = 0; f.h.forEach((k, i) => { R(0, y, w, h * hw[i] / s + 1, k); y += h * hw[i] / s; }); }
  if (f.dot) disc(w / 2, h / 2, h * .13, f.dot);
  if (f.cross) { R(0, 0, w, h, f.cross[0]); R(w * .5 - h * .1, 0, h * .2, h, f.cross[1]); R(0, h * .4, w, h * .2, f.cross[1]); }
  if (f.disc) { R(0, 0, w, h, f.disc[0]); disc(w / 2, h / 2, h * .3, f.disc[1]); }
  if (f.bra) { R(0, 0, w, h, '#009b3a'); c.fillStyle = '#fedf00'; c.beginPath(); c.moveTo(w * .08, h / 2); c.lineTo(w / 2, h * .1); c.lineTo(w * .92, h / 2); c.lineTo(w / 2, h * .9); c.fill(); disc(w / 2, h / 2, h * .24, '#002776'); c.strokeStyle = '#fff'; c.lineWidth = h * .045; c.beginPath(); c.arc(w * .42, h * .86, h * .42, -2.05, -.95); c.stroke(); }
}

const SKIN = ['#e3b08c', '#d39c74', '#bb8159', '#99633f', '#70452c', '#4d2f1c'];
const HAIR = ['#17120f', '#241812', '#3a2618', '#5a3a20', '#8a6234', '#b98d4e', '#3b3b3d', '#8b3f1f'];
// [face variant, skin, style, hair colour] pools so every side has a varied squad
const LOOKS = {
  latin: [[0, 1, 2, 1], [4, 2, 1, 0], [2, 3, 3, 0], [5, 4, 1, 0], [0, 2, 6, 1], [2, 2, 2, 0], [4, 1, 5, 2], [6, 3, 4, 0], [0, 1, 1, 2], [2, 3, 1, 0], [4, 2, 6, 0]],
  euro: [[0, 0, 2, 3], [4, 0, 1, 4], [1, 5, 1, 0], [2, 2, 3, 1], [0, 0, 6, 5], [5, 4, 4, 0], [4, 1, 2, 2], [0, 0, 1, 7], [6, 3, 1, 0], [4, 0, 5, 4], [2, 1, 2, 1]],
  africa: [[1, 5, 1, 0], [5, 5, 3, 0], [6, 4, 0, 0], [1, 4, 4, 0], [2, 4, 1, 0], [5, 5, 0, 0], [1, 5, 3, 0], [6, 5, 1, 0], [5, 4, 5, 0], [1, 5, 1, 0], [2, 4, 3, 0]],
  asia: [[3, 1, 2, 0], [3, 0, 1, 0], [3, 2, 6, 1], [6, 2, 1, 0], [3, 1, 6, 0], [3, 1, 2, 3], [3, 0, 5, 0], [4, 1, 1, 1], [3, 2, 1, 0], [3, 1, 2, 0], [3, 0, 6, 2]],
};
const REGION = { mex: 'latin', arg: 'latin', bra: 'latin', nga: 'africa', jpn: 'asia' };
const NUM = [1, 2, 4, 5, 3, 6, 8, 10, 7, 9, 11];
export function squad(team) {
  const pool = LOOKS[REGION[team.id] ?? 'euro'], seed = TEAMS.indexOf(team);
  return NUM.map((number, i) => {
    const [face, skin, style, hair] = pool[(i * 3 + seed * 2) % pool.length], r = n => { const s = Math.sin((seed * 31 + i * 17 + n) * 91.7) * 9999; return s - Math.floor(s); };
    return { number, name: team.names[i], face, skin: SKIN[skin], skinIdx: skin, style, hair: HAIR[hair], beard: r(1) < .35 ? .35 + r(2) * .6 : r(1) < .7 ? .18 : 0, height: .965 + r(3) * .075, build: .97 + r(4) * .07, keeper: i === 0, boots: ['#f4f6f6', '#ff5a36', '#15181c', '#d7f23c', '#37b6e6'][Math.floor(r(5) * 5)] };
  });
}
