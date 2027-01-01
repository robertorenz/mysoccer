// Footballer model: one body in kit, twelve heads and twelve faces that fit any of them.
// The kit is painted per player into the body's texture layout; folds, skin detail and laces come from shared maps.
import * as THREE from 'three';
import { LOOK } from './fx.js';

let META, BIN, TONE, SHADE, KITN; const FACE = [], HAIR = [];
const asset = p => new URL('../assets/' + p, import.meta.url).href;
export const FONT = '"Sofia Sans Extra Condensed", "Arial Narrow", Impact, sans-serif';
export const rig = () => META;

export async function loadPlayerAssets() {
  const L = new THREE.TextureLoader(), tex = (n, srgb) => L.loadAsync(asset('players/' + n)).then(t => { t.flipY = false; t.anisotropy = 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t; });
  const [m, b, f] = await Promise.all([fetch(asset('player.json')).then(r => r.json()), fetch(asset('player.bin')).then(r => r.arrayBuffer()), fetch(asset('players/faces.json')).then(r => r.json())]); META = m; BIN = b; TONE = f.tone;
  await Promise.all([tex('kit-shade.webp').then(t => SHADE = t), tex('kit-normal.webp').then(t => KITN = t), ...m.heads.flatMap((h, i) => [Promise.all([tex(`face-${i}.webp`, true), tex(`face-${i}-n.webp`), tex(`face-${i}-m.webp`)]).then(([map, normal, mask]) => FACE[i] = { map, normal, mask }), h.hair && tex(`hair-${i}.webp`, true).then(t => HAIR[i] = t)])]); return META;
}

// ------------------------------------------------------------------ geometry
const cache = new Map();
function geometry(key, p) {
  if (cache.has(key)) return cache.get(key); const n = p.n, pos = new Float32Array(n * 3), s = new Int16Array(BIN, ...p.pos); for (let i = 0; i < pos.length; i++) pos[i] = s[i] * META.q;
  const A = { position: new THREE.BufferAttribute(pos, 3), normal: new THREE.BufferAttribute(new Int8Array(BIN, ...p.nor), 4, true), uv: new THREE.BufferAttribute(new Uint16Array(BIN, ...p.uv), 2, true), aux: new THREE.BufferAttribute(new Uint8Array(BIN, ...p.col), 4, true), skinIndex: new THREE.BufferAttribute(new Uint8Array(BIN, ...p.si), 4), skinWeight: new THREE.BufferAttribute(new Uint8Array(BIN, ...p.sw), 4, true) };
  const make = r => { const g = new THREE.BufferGeometry(); for (const k in A) g.setAttribute(k, A[k]); g.setIndex(new THREE.BufferAttribute(new Uint16Array(BIN, ...r), 1)); g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1, 0), 1.7); return g; };
  const r = { full: make(p.idx), low: make(p.lod) }; cache.set(key, r); return r;
}

// ------------------------------------------------------------------ materials
// aux: r = ambient occlusion, g = how much of the shared detail shows, b = polished (boots), a = skin
// edge: colour of the rim light in the upgraded look, and w = how far the rim is darkened first (pale kits get a dark edge instead)
const RIM = { value: new THREE.Vector4(.70, .62, .46, .3) };
const patch = (mat, key, uniforms, pars, colour, rough, oneSide, edge = RIM) => {
  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, uniforms, { look: LOOK, edge });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aux; varying vec4 vAux;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvAux = aux;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec4 vAux; uniform float look; uniform vec4 edge;\n' + pars).replace('#include <map_fragment>', '#include <map_fragment>\n' + colour + '\ndiffuseColor.rgb *= mix(.18, 1., pow(vAux.r, 1.25));').replace('#include <roughnessmap_fragment>', 'float roughnessFactor = ' + rough + ';').replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n{ float rim = look * mix(.30, 1., smoothstep(5., 32., length(vViewPosition))) * pow(1. - clamp(dot(normal, normalize(vViewPosition)), 0., 1.), 3.2); diffuseColor.rgb *= 1. - rim * edge.w; totalEmissiveRadiance += edge.rgb * rim; }');
    if (oneSide) sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', 'float faceDirection = 1.; vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;'); // both faces of a hair card catch the same light
  }; mat.customProgramCacheKey = () => key; return mat;
};
const bodyMaterial = (map, edge) => patch(new THREE.MeshStandardMaterial({ map, normalMap: KITN, metalness: 0, envMapIntensity: .9 }), 'body', { shade: { value: SHADE } }, 'uniform sampler2D shade;',
  'vec3 sd = texture2D(shade, vMapUv).rgb * 1.5; diffuseColor.rgb *= mix(vec3(1.), sd * sd, vAux.g); { float kit = look * (1. - vAux.a); diffuseColor.rgb = max(mix(vec3(dot(diffuseColor.rgb, vec3(.2126, .7152, .0722))), diffuseColor.rgb, 1. + .30 * kit), 0.) * (1. + .34 * kit); }', 'mix(mix(.86, .56, vAux.a), .34, vAux.b)', false, edge);
const headMaterial = (f, skin, hair) => patch(new THREE.MeshStandardMaterial({ map: f.map, normalMap: f.normal, metalness: 0, envMapIntensity: .9 }), 'head', { mask: { value: f.mask }, tintS: { value: skin }, tintH: { value: hair } }, 'uniform sampler2D mask; uniform vec3 tintS, tintH;',
  'vec2 mk = texture2D(mask, vMapUv).rg; diffuseColor.rgb *= mix(vec3(1.), tintS, mk.r) * mix(vec3(1.), tintH, mk.g);', 'mix(mix(.14, .54, min(1., mk.r + mk.g)), .74, mk.g)');
const hairMaterial = (map, hair) => patch(new THREE.MeshStandardMaterial({ map, metalness: 0, side: THREE.DoubleSide, alphaTest: .4, envMapIntensity: .6 }), 'hair', { tintH: { value: hair } }, 'uniform vec3 tintH;', 'diffuseColor.rgb *= tintH;', '.8', true, { value: new THREE.Vector4(.16, .13, .09, 0) });

// ------------------------------------------------------------------ kit painting, in the 0..1 layout of the body texture
const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)), gap = (a, b) => { const [x, y] = [hex(a), hex(b)]; return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]); };
const shift = (h, k) => '#' + hex(h).map(c => Math.round(k > 0 ? c + (255 - c) * k : c * (1 + k)).toString(16).padStart(2, '0')).join('');
/** calls draw(side) for the right half, then mirrored for the left half */
const both = (c, draw) => { draw(1); c.save(); c.translate(1, 0); c.scale(-1, 1); draw(-1); c.restore(); };
const CY = .4797; // height of the neck opening in the layout: the front of the shirt hangs below it, the back above

function pattern(c, k) {
  const R = (x, y, w, h) => c.fillRect(x, y, w, h), top = .03, bot = .90, h = bot - top; c.fillStyle = k.second;
  switch (k.pattern) {
    case 'stripes': for (const x of [-3, -1, 1, 3]) R(.5 + x * .0345 - .01725, top, .0345, h); break;
    case 'pin': for (let i = -9; i <= 9; i++) R(.5 + i * .0158 - .0011, top, .0022, h); break;
    case 'hoops': for (let i = 0; i < 5; i++) for (const s of [-1, 1]) R(.33, CY + s * (.115 + i * .062) - .0145, .34, .029); break;
    case 'halves': R(.5, top, .17, h); break;
    case 'band': for (const [d, w, col] of [[.150, .046, k.trim], [.114, .008, k.second], [.186, .008, k.second]]) { c.fillStyle = col; for (const s of [-1, 1]) R(.33, CY + s * d - w / 2, .34, w); } break;
    case 'checks': { const s = .035; for (let i = -5; i < 5; i++) for (let j = -13; j < 13; j++) if ((i + j) & 1) R(.5 + i * s, CY + j * s, s + .0004, s + .0004); break; }
    case 'sash': for (const s of [-1, 1]) { c.save(); c.translate(.5, CY + s * .2); c.rotate(-.62); R(-.4, -.026, .8, .052); c.restore(); } break;
    case 'chevron': for (const s of [-1, 1]) for (let i = 0; i < 9; i++) { const y = CY + s * (.10 + i * .034), d = s * .036; c.beginPath(); c.moveTo(.33, y - d); c.lineTo(.5, y + d); c.lineTo(.67, y - d); c.lineTo(.67, y - d + .012); c.lineTo(.5, y + d + .012); c.lineTo(.33, y - d + .012); c.fill(); } break;
  }
}
function sleeves(c, k) { // u runs from cuff (.264) to shoulder (.395), v around the arm
  both(c, side => {
    c.save(); c.beginPath(); c.rect(.225, .306, .128, .31); c.rect(.352, .326, .0445, .258); c.clip(); c.fillStyle = k.shirt; c.fillRect(.225, .306, .175, .31); c.fillStyle = k.second;
    if (k.pattern === 'stripes') for (let i = 0; i < 5; i++) c.fillRect(.225, .325 + i * .062, .175, .031); else if (k.pattern === 'hoops') for (let i = 0; i < 2; i++) c.fillRect(.296 + i * .05, .306, .025, .31);
    else if (k.pattern === 'pin') for (let i = 0; i < 18; i++) c.fillRect(.225, .312 + i * .0158, .175, .0022); else if (k.pattern === 'halves' && side < 0) c.fillRect(.225, .306, .175, .31);
    else if (k.pattern === 'checks') { const s = .035; for (let i = 0; i < 5; i++) for (let j = 0; j < 9; j++) if ((i + j) & 1) c.fillRect(.225 + i * s, .306 + j * s, s, s); }
    c.fillStyle = k.trim; c.fillRect(.225, .306, .0565, .31); c.fillStyle = k.shirt; c.fillRect(.2745, .306, .0025, .31); c.restore();
    c.fillStyle = shift(k.shirt, -.35); c.fillRect(.318, 0, .034, .304); // lining
  });
}
function text(c, S, t, x, y, size, max, fill, line, weight = 800, turn = false) {
  c.save(); c.translate(x, y); if (turn) c.rotate(Math.PI); c.scale(1 / S, 1 / S); c.font = `${weight} ${size * S}px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'alphabetic'; const m = c.measureText(t), w = m.width / S, q = Math.min(1, max / w); c.scale(q, 1); const dy = (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2;
  if (line) { c.lineJoin = 'round'; c.strokeStyle = line; c.lineWidth = size * S * .11; c.strokeText(t, 0, dy); } c.fillStyle = fill; c.fillText(t, 0, dy); c.restore();
}
function crest(c, S, x, y, q, k, code, on) {
  c.save(); c.translate(x, y); c.beginPath(); c.moveTo(-q, -q); c.quadraticCurveTo(0, -q * 1.28, q, -q); c.lineTo(q, q * .25); c.quadraticCurveTo(q * .85, q * 1.05, 0, q * 1.45); c.quadraticCurveTo(-q * .85, q * 1.05, -q, q * .25); c.closePath(); const f = gap(k.trim, on) > 90 ? k.trim : k.num, e = gap(k.num, f) > 90 ? k.num : on; c.fillStyle = f; c.fill(); c.strokeStyle = e; c.lineWidth = q * .2; c.stroke();
  c.fillStyle = e; c.fillRect(-q * .86, -q * .52, q * 1.72, q * .12); c.fillRect(-q * .8, q * .38, q * 1.6, q * .12); c.restore(); text(c, S, code ?? '', x, y - q * .01, q * .86, q * 1.6, e);
}

/** paint the body texture of one player */
export function paintKit(who, k, skin, res = 1024) {
  const cv = document.createElement('canvas'); cv.width = cv.height = res; const c = cv.getContext('2d'), S = res; c.scale(S, S); const R = (col, x, y, w, h) => { c.fillStyle = col; c.fillRect(x, y, w, h); };
  R(skin, 0, 0, 1, 1); const busy = ['stripes', 'checks', 'hoops'].includes(k.pattern), line = busy ? k.shirt : k.pattern === 'halves' ? null : gap(k.num, k.shirt) < 90 ? k.trim : null;
  // shirt
  R(k.shirt, .325, .015, .35, .93); c.save(); c.beginPath(); c.rect(.325, .015, .35, .93); c.clip(); pattern(c, k); c.restore();
  if (busy && k.pattern !== 'hoops') { const w = k.pattern === 'checks' ? .105 : .08625; R(k.shirt, .5 - w, CY - .28, w * 2, .21); } // plain panel so the back number stays readable
  both(c, () => { R(k.trim, .325, .03, .0415, .278); R(k.trim, .325, .600, .0415, .29); }); // side panels
  R(k.trim, .325, .064, .35, .006); R(k.trim, .325, .852, .35, .006); sleeves(c, k);
  c.fillStyle = k.trim; c.beginPath(); c.ellipse(.5, CY, .0425, .0395, 0, 0, 7); c.fill();
  if (who.name) text(c, S, who.name.toUpperCase(), .5, .395, .034, .135, k.num, line, 700, true); if (who.number) { text(c, S, String(who.number), .5, .288, .185, .15, k.num, line, 800, true); text(c, S, String(who.number), .5, k.pattern === 'band' ? .712 : .660, .074, .07, k.num, line); }
  if (who.code) crest(c, S, .5445, .592, .0135, k, who.code, k.shirt);
  // shorts, with a stripe down the outer seam
  both(c, () => { R(k.shorts, 0, 0, .29, .2055); R(shift(k.shorts, -.35), .290, 0, .028, .304); const t = gap(k.trim, k.shorts) > 60 ? k.trim : k.num; R(t, .128, 0, .026, .2055); R(k.shorts, .1395, 0, .003, .2055); R(t, 0, .1965, .29, .0035); });
  const on = [k.num, k.trim, k.shirt].find(x => gap(x, k.shorts) > 110) ?? '#ffffff'; if (who.number) text(c, S, String(who.number), .198, .160, .040, .05, on, null); if (who.code) crest(c, S, .806, .156, .0105, k, who.code, k.shorts);
  // socks
  both(c, () => { R(k.socks, 0, .309, .2585, .25); R(k.sockTrim, 0, .325, .2585, .026); R(k.socks, 0, .3365, .2585, .0035); R(k.sockTrim, 0, .361, .2585, .005); });
  // boots
  const b = who.boots ?? k.boots, sole = gap(b, '#15181c') < 60 ? '#d9dee0' : '#1c2024', dash = gap(b, '#15181c') < 60 ? '#f2f4f4' : '#15181c';
  both(c, () => { R(b, .2225, .845, .1305, .056); R(b, .2225, .90, .208, .036); R(b, .2105, .935, .22, .065); R(sole, .2485, .712, .0665, .133); R(b, .2235, .851, .042, .034); R(sole, .278, .964, .045, .026); c.fillStyle = dash; for (const s of [-1, 1]) for (const d of [0, .013]) { c.beginPath(); c.moveTo(.3 + s * (.046 + d), .925); c.lineTo(.3 + s * (.052 + d), .925); c.lineTo(.3 + s * (.066 + d), .966); c.lineTo(.3 + s * (.058 + d), .966); c.fill(); } });
  if (who.keeper) { // long sleeves and gloves
    const g = gap(k.trim, '#ffffff') < 90 ? '#eef1f1' : k.trim; both(c, () => { R(k.shirt, 0, .565, .30, .295); R(sole, .2485, .712, .0665, .133); R(b, .2225, .851, .0425, .034); R(b, .2225, .885, .05, .05); R(b, .2105, .935, .06, .065); R('#f3f5f4', 0, .852, .2215, .083); R('#f3f5f4', 0, .934, .2105, .066); R('#1c2024', 0, .846, .2215, .013); R(g, 0, .886, .2215, .010); });
  }
  return cv;
}

// ------------------------------------------------------------------ assembly
const lin = new THREE.Color();
/** build one footballer: who = { shape, face, tone, hair, number, name, code, height, build, keeper, boots } */
export function createFootballer(who, kit, { res = 1024, anisotropy = 8 } = {}) {
  const shape = who.shape ?? 0, face = who.face ?? shape, H = META.heads[shape], f = FACE[face], tone = new THREE.Vector3(...[].concat(who.tone ?? 1, who.tone ?? 1, who.tone ?? 1).slice(0, 3)), hair = new THREE.Vector3(...[].concat(who.hair ?? 1, who.hair ?? 1, who.hair ?? 1).slice(0, 3));
  lin.setRGB(...TONE[face], THREE.SRGBColorSpace); lin.r *= tone.x; lin.g *= tone.y; lin.b *= tone.z; const skin = '#' + lin.getHexString();
  const map = new THREE.CanvasTexture(paintKit(who, kit, skin, res)); map.flipY = false; map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = anisotropy;
  const bones = META.joints.map((j, i) => { const b = new THREE.Bone(), p = META.parent[i], o = p < 0 ? [0, 0, 0] : META.joints[p]; b.position.set(j[0] - o[0], j[1] - o[1], j[2] - o[2]); return b; }), root = new THREE.Group(); bones.forEach((b, i) => { const p = META.parent[i]; (p < 0 ? root : bones[p]).add(b); });
  const skeleton = new THREE.Skeleton(bones, META.joints.map(j => new THREE.Matrix4().makeTranslation(-j[0], -j[1], -j[2]))), one = new THREE.Matrix4(), parts = [];
  const add = (key, p, mat) => { const g = geometry(key, p), m = new THREE.SkinnedMesh(g.full, mat); m.bind(skeleton, one); m.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1, 0), 1.9); m.castShadow = m.receiveShadow = true; root.add(m); parts.push([m, g]); return m; };
  const [r, g, b] = hex(kit.shirt), pale = Math.min(1, Math.max(0, ((r * .3 + g * .59 + b * .11) / 255 - .55) / .2)), edge = { value: new THREE.Vector4(.85, .80, .62, .3).lerp(new THREE.Vector4(.0, .012, .03, .92), pale) };
  const mesh = who.keeper ? add('keeper', META.keeper, bodyMaterial(map, edge)) : add('body', META.body, bodyMaterial(map, edge)); add('h' + shape, H.head, headMaterial(f, tone, hair)); if (H.hair) add('c' + shape, H.hair, hairMaterial(HAIR[shape], hair));
  const hh = who.height ?? 1, bb = who.build ?? 1; root.scale.set(hh * bb, hh, hh * bb); let full = true;
  return { root, mesh, bones, who, setDetail(v) { if (v === full) return; full = v; for (const [m, g] of parts) m.geometry = v ? g.full : g.low; }, repaint(w, k) { map.image = paintKit(w, k, skin, res); map.needsUpdate = true; }, dispose() { map.dispose(); for (const [m] of parts) m.material.dispose(); skeleton.dispose(); root.removeFromParent(); } };
}
