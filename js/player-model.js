// Footballer model: loads the tailored mesh, paints a kit atlas per player and builds skinned meshes.
import * as THREE from 'three';

let META, BIN, normalTex, roughTex;
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), mix = (a, b, t) => a + (b - a) * t, smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const asset = p => new URL('../assets/' + p, import.meta.url);

export async function loadPlayerAssets() {
  const [m, b] = await Promise.all([fetch(asset('player.json')).then(r => r.json()), fetch(asset('player.bin')).then(r => r.arrayBuffer())]);
  META = m; BIN = b; buildSharedMaps(); return META;
}
export const rig = () => META;

// ------------------------------------------------------------------ geometry assembly
const geoCache = new Map();
/** merge the body parts a given player needs into one skinned geometry with a full and a reduced index */
function geometryFor(face, style, keeper) {
  const key = `${face}|${style}|${keeper}`; if (geoCache.has(key)) return geoCache.get(key);
  const P = META.parts, H = META.heads[face], parts = [P.arms, P.legs, P.shirt, P.shorts, P.collar, P.socks, P.boots, keeper ? P.gloves : P.hands, H.head, H.eyes]; if (H.hair[style]) parts.push(H.hair[style]);
  const n = parts.reduce((s, p) => s + p.n, 0), pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), uv = new Float32Array(n * 2), col = new Float32Array(n * 3), si = new Uint8Array(n * 4), sw = new Uint8Array(n * 4), idx = [], lod = []; let o = 0;
  for (const p of parts) {
    const a = new Int16Array(BIN, ...p.pos), b = new Int8Array(BIN, ...p.nor), c = new Uint16Array(BIN, ...p.uv), d = new Uint8Array(BIN, ...p.ao);
    for (let i = 0; i < a.length; i++) { pos[o * 3 + i] = a[i] * META.q; nor[o * 3 + i] = b[i] / 127; }
    for (let i = 0; i < c.length; i++) uv[o * 2 + i] = c[i] / 65535;
    for (let i = 0; i < p.n; i++) { const v = .22 + .78 * d[i] / 255; col[(o + i) * 3] = v ** .9; col[(o + i) * 3 + 1] = v; col[(o + i) * 3 + 2] = v; }
    si.set(new Uint8Array(BIN, ...p.si), o * 4); sw.set(new Uint8Array(BIN, ...p.sw), o * 4);
    for (const x of new Uint16Array(BIN, ...p.idx)) idx.push(x + o); for (const x of new Uint16Array(BIN, ...p.lod)) lod.push(x + o); o += p.n;
  }
  const attrs = { position: new THREE.BufferAttribute(pos, 3), normal: new THREE.BufferAttribute(nor, 3), uv: new THREE.BufferAttribute(uv, 2), color: new THREE.BufferAttribute(col, 3), skinIndex: new THREE.BufferAttribute(si, 4), skinWeight: new THREE.BufferAttribute(sw, 4, true) };
  const make = ix => { const g = new THREE.BufferGeometry(); for (const k in attrs) g.setAttribute(k, attrs[k]); g.setIndex(new THREE.BufferAttribute(n > 65535 ? new Uint32Array(ix) : new Uint16Array(ix), 1)); g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1, 0), 1.7); return g; };
  const r = { full: make(idx), low: make(lod) }; geoCache.set(key, r); return r;
}

// ------------------------------------------------------------------ shared surface maps (cloth folds, knit, hair strands)
const rnd = (x, y) => { let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
function noise(x, y) { const i = Math.floor(x), j = Math.floor(y), f = x - i, g = y - j, u = f * f * (3 - 2 * f), v = g * g * (3 - 2 * g); return mix(mix(rnd(i, j), rnd(i + 1, j), u), mix(rnd(i, j + 1), rnd(i + 1, j + 1), u), v); }
function buildSharedMaps() {
  const S = 1024, h = new Float32Array(S * S), A = META.atlas, rough = new Uint8Array(S * S).fill(200);
  const area = (r, f, ro) => { const x0 = Math.floor(r[0] * S), y0 = Math.floor(r[1] * S), w = Math.floor(r[2] * S), hh = Math.floor(r[3] * S); for (let y = 0; y < hh; y++) for (let x = 0; x < w; x++) { const i = (y0 + y) * S + x0 + x; h[i] = f(x / w, y / hh, x, y); rough[i] = typeof ro === 'function' ? ro(x / w, y / hh) : ro; } };
  const ridge = (x, y) => { const n = 1 - Math.abs(noise(x, y) * 2 - 1); return n * n * (3 - 2 * n); };
  const fold = (u, v, s) => { // long soft diagonals pulled from the shoulders, gathering at the waist
    const wx = noise(u * 4 + s, v * 4) * .7, a = ridge(u * 3.2 + v * 3.4 + wx + s, v * 1.4 - u * 2.2 + s), b = ridge(u * 3.4 - v * 3.1 + wx + 9 + s, v * 1.5 + u * 2.1), c = ridge(u * 2.2 + wx + s, v * 9 + wx * 2 + s);
    const side = smooth(.12, .42, Math.abs(u - .5)), low = smooth(.45, .95, v); return (a + b) * (.55 + .5 * side) + c * low * .75;
  };
  const knit = (x, y) => ((x + y) % 2 ? .012 : 0);
  area(A.shirtF, (u, v, x, y) => fold(u, v, 0) * 1.7 + knit(x, y), 205); area(A.shirtB, (u, v, x, y) => fold(u, v, 40) * 1.7 + knit(x, y), 205);
  for (const [r, s] of [[A.shortsF, 80], [A.shortsB, 120]]) area(r, (u, v, x, y) => (ridge(u * 5 + noise(u * 5 + s, v * 3) + s, v * 1.6) * 1.0 + ridge(u * 3 + v * 3 + s, v * 2) * .7) * 1.5 + knit(x, y), 188);
  area(A.socks, (u, v, x, y) => (x % 4 < 2 ? .05 : 0) + ridge(u * 3, v * 16) * smooth(.75, .95, v) * .5, 225); area(A.collar, (u, v, x) => (x % 6 < 3 ? .10 : 0), 215);
  area(A.hair, (u, v) => noise(u * 150, v * 7) * .9 + noise(u * 60, v * 4) * .9, 150);
  area(A.head, (u, v) => noise(u * 300, v * 300) * .035, (u, v) => 150); area(A.arms, () => 0, 158); area(A.legs, () => 0, 158);
  area(A.boots, (u, v) => (v < .3 && u > .34 && u < .66 && (u * 26 % 1) < .5 ? .3 : 0), (u, v) => v > .85 ? 170 : 82); area(A.gloves, (u, v) => ((u * 18 % 1) < .12 ? -.3 : 0), 200); area(A.eyes, () => 0, 22);
  const nd = new Uint8Array(S * S * 4), rd = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = y * S + x, l = h[y * S + Math.max(0, x - 1)], r = h[y * S + Math.min(S - 1, x + 1)], u = h[Math.max(0, y - 1) * S + x], d = h[Math.min(S - 1, y + 1) * S + x], big = Math.abs(l - r) > .8 || Math.abs(u - d) > .8;
    const nx = big ? 0 : (l - r) * 5, ny = big ? 0 : (u - d) * 5, q = 1 / Math.hypot(nx, ny, 1), j = i * 4;
    nd[j] = (nx * q * .5 + .5) * 255; nd[j + 1] = (ny * q * .5 + .5) * 255; nd[j + 2] = (q * .5 + .5) * 255; nd[j + 3] = 255; rd[j] = 255; rd[j + 1] = rough[i]; rd[j + 2] = 0; rd[j + 3] = 255;
  }
  const tex = d => { const t = new THREE.DataTexture(d, S, S); t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true; return t; };
  normalTex = tex(nd); roughTex = tex(rd);
}

// ------------------------------------------------------------------ atlas painting
const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const css = (a, o = 1) => `rgba(${a.map(x => Math.round(clamp(x, 0, 255))).join()},${o})`;
const shade = (h, k) => css(hex(h).map(c => k > 0 ? mix(c, 255, k) : c * (1 + k)));
export const FONT = '"Sofia Sans Extra Condensed", "Arial Narrow", Impact, sans-serif';

function paintShirt(c, r, b, kit, S, back, who) {
  const [x0, y0, w, h] = r.map(v => v * S), X = m => x0 + w * (.01 + .98 * ((back ? -m : m) - b[0]) / (b[1] - b[0])), Y = m => y0 + h * (.01 + .98 * (1 - (m - b[2]) / (b[3] - b[2]))), px = w * .98 / (b[1] - b[0]), py = h * .98 / (b[3] - b[2]); // pixels per metre across and down
  c.save(); c.beginPath(); c.rect(x0, y0, w, h); c.clip(); c.fillStyle = kit.shirt; c.fillRect(x0, y0, w, h);
  const cx = X(0), body = .225; c.fillStyle = kit.second;
  const col = (m, wd) => c.fillRect(X(back ? m + wd : m), y0, wd * px, h), row = (m, hd) => c.fillRect(x0, Y(m), w, hd * py);
  switch (kit.pattern) {
    case 'stripes': for (let k = -4; k <= 4; k++) if (k % 2) col(k * .066 - .033, .066); break;
    case 'pin': for (let m = -.22; m <= .221; m += .0315) col(m, .0032); break;
    case 'hoops': for (let m = b[2] - .02; m < b[3]; m += .1) row(m + .05, .05); break;
    case 'halves': col(0, .4); break;
    case 'band': { c.fillStyle = kit.second; row(1.375, .012); c.fillStyle = kit.trim; row(1.35, .048); c.fillStyle = kit.second; row(1.29, .012); break; }
    case 'sash': c.save(); c.translate(cx, Y(1.22)); c.scale(1, py / px); c.rotate(back ? .8 : -.8); c.fillRect(-w, -.05 * px, 2 * w, .1 * px); c.restore(); break;
    case 'checks': { const s = .078; for (let i = -5; i < 5; i++) for (let j = 0; j < 12; j++) if ((i + j) & 1) c.fillRect(X(back ? i * s + s : i * s), Y(b[3] - j * s), s * px + .6, s * py + .6); break; }
    case 'chevron': for (let k = 0; k < 16; k++) { const y = Y(1.5 - k * .055); c.beginPath(); c.moveTo(X(-.4), y - .13 * py); c.lineTo(cx, y + .05 * py); c.lineTo(X(.4), y - .13 * py); c.lineTo(X(.4), y - .110 * py); c.lineTo(cx, y + .070 * py); c.lineTo(X(-.4), y - .110 * py); c.fill(); } break;
  }
  // side panels and a sleeve trim that follows the arm
  c.fillStyle = kit.trim; for (const s of [-1, 1]) { c.save(); c.translate(X(s * .329), Y(1.320)); c.scale(1, py / px); c.rotate((back ? -s : s) * .86); c.fillRect(-.007 * px, -.115 * px, .014 * px, .23 * px); c.restore(); }
  const outline = colourClash(kit); c.textAlign = 'center'; c.textBaseline = 'middle'; c.lineJoin = 'round';
  const text = (t, x, y, size, maxW, wt = 800) => { c.font = `${wt} ${size}px ${FONT}`; const m = c.measureText(t).width, sq = Math.min(1, maxW / m); c.save(); c.translate(x, y); c.scale(sq, py / px); if (outline) { c.strokeStyle = outline; c.lineWidth = size * .13; c.strokeText(t, 0, 0); } c.fillStyle = kit.num; c.fillText(t, 0, 0); c.restore(); };
  if (back) { text(who.name.toUpperCase(), cx, Y(1.405), .062 * px, .30 * px, 700); text(String(who.number), cx, Y(1.235), .30 * px, .27 * px, 800); }
  else {
    text(String(who.number), cx, Y(1.235), .125 * px, .12 * px, 800);
    c.save(); c.translate(X(.085), Y(1.345)); c.scale(1, py / px); const bx = 0, by = 0, q = .023 * px; c.beginPath(); c.moveTo(bx - q, by - q * 1.1); c.lineTo(bx + q, by - q * 1.1); c.lineTo(bx + q, by + q * .3); c.quadraticCurveTo(bx + q * .8, by + q * 1.1, bx, by + q * 1.5); c.quadraticCurveTo(bx - q * .8, by + q * 1.1, bx - q, by + q * .3); c.closePath();
    c.fillStyle = kit.trim; c.fill(); c.strokeStyle = kit.num === kit.trim ? kit.shirt : kit.num; c.lineWidth = q * .22; c.stroke(); c.fillStyle = c.strokeStyle; c.font = `800 ${q * .95}px ${FONT}`; c.fillText(who.code ?? '', bx, by + q * .02); c.restore();
  }
  // hem stitching
  c.fillStyle = shade(kit.shirt, -.18); c.fillRect(x0, Y(b[2] + .034), w, Math.max(1, .0016 * py)); c.restore();
}
function colourClash(k) { if (['stripes', 'checks', 'halves'].includes(k.pattern)) return k.pattern === 'halves' ? null : k.shirt; const [a, b] = [hex(k.num), hex(k.shirt)]; return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 90 ? k.trim : null; }

function paintHead(c, S, who, lm) {
  const r = META.atlas.head, x0 = r[0] * S, y0 = r[1] * S, w = r[2] * S, h = r[3] * S, W = META.wrap, [lo, hi] = META.headY, skin = hex(who.skin), hair = hex(who.hair), dark = who.skinIdx >= 4;
  const U = az => x0 + w * (.01 + .98 * ((az / (2 * Math.PI) + .5 + W) / (1 + 2 * W))), V = y => y0 + h * (.01 + .98 * (1 - (y - lo) / (hi - lo))), sx = w * .98 / (1 + 2 * W) / (2 * Math.PI), sy = h * .98 / (hi - lo);
  const az = (x, z) => Math.atan2(x, z - lm.cz), R = lm.nose[2] - .012 - lm.cz, mx = sx / R; // pixels per metre across the face
  const iw = Math.ceil(w), ih = Math.ceil(h), img = c.createImageData(iw, ih), D = img.data, HL = META.hairline.map(([a, y]) => [a * Math.PI / 180, y]);
  const line = a => { a = Math.min(Math.PI, Math.abs(a)); let i = 0; while (i < HL.length - 2 && HL[i + 1][0] < a) i++; return mix(HL[i][1], HL[i + 1][1], smooth(HL[i][0], HL[i + 1][0], a)); };
  const lines = new Float32Array(iw), azs = new Float32Array(iw); for (let x = 0; x < iw; x++) { let a = (((x / iw - .01) / .98) * (1 + 2 * W) - W - .5) * 2 * Math.PI; if (a > Math.PI) a -= 2 * Math.PI; if (a < -Math.PI) a += 2 * Math.PI; azs[x] = a; lines[x] = line(a); }
  const lipA = az(.026, lm.nose[2] - .02), cover = who.style ? .93 : who.beard ? .62 : .42, jawY = lm.chin + .012;
  for (let y = 0; y < ih; y++) {
    const yy = lo + (hi - lo) * (1 - (y / ih - .01) / .98), hn = (yy - lm.eyeY) / (lm.top - lm.eyeY);
    for (let x = 0; x < iw; x++) {
      const a = azs[x], aa = Math.abs(a), i = (y * iw + x) * 4, n = rnd(x + 7, y + 3), n2 = noise(x / iw * 40, y / ih * 40);
      let k = .965 + n2 * .06 + (n - .5) * .03, R = skin[0] * k, G = skin[1] * k, Bl = skin[2] * k;
      const flush = Math.exp(-((aa - .62) ** 2) / .05 - ((yy - lm.nose[1] - .004) ** 2) / .0004) * .10 + Math.exp(-(a * a) / .012 - ((yy - lm.nose[1]) ** 2) / .00018) * .09; G *= 1 - flush; Bl *= 1 - flush;
      const lipTop = lm.nose[1] - .013, dip = lm.mouthY - .004, topY = aa < .34 ? lipTop : mix(mix(lipTop, dip, smooth(.34, .52, aa)), lm.eyeY - .012, smooth(.80, 1.36, aa) ** 1.3);
      const mouth = Math.exp(-((aa / .30) ** 4)) * Math.exp(-(((yy - lm.mouthY + .001) / .0085) ** 4)), beard = who.beard * smooth(topY + .006, topY - .009, yy + (n2 - .5) * .006) * smooth(lm.chin - .045, lm.chin - .004, yy) * smooth(1.62, 1.44, aa) * (1 - mouth);
      if (beard > .01) { const q = beard * (.55 + .45 * (n > .45 ? 1 : 0)); R = mix(R, hair[0] * .7, q); G = mix(G, hair[1] * .7, q); Bl = mix(Bl, hair[2] * .7, q); }
      const e = smooth(-.03, .10, hn - lines[x] + (n - .5) * .05) * cover; if (e > 0) { const q = e * (.72 + .28 * n); R = mix(R, hair[0] * .85, q); G = mix(G, hair[1] * .85, q); Bl = mix(Bl, hair[2] * .85, q); }
      D[i] = R; D[i + 1] = G; D[i + 2] = Bl; D[i + 3] = 255;
    }
  }
  c.putImageData(img, Math.floor(x0), Math.floor(y0));
  // eyes: socket shade and lash line, brows drawn hair by hair, lips
  const eyeZ = lm.eyeZ + .008; c.save(); c.lineCap = 'round';
  for (const s of [-1, 1]) {
    const ex = U(az(s * lm.eyeX, eyeZ)), ey = V(lm.eyeY), g = c.createRadialGradient(ex, ey, 0, ex, ey, .024 * mx); g.addColorStop(0, css(skin.map((v, i) => v * [.55, .42, .40][i]), .50)); g.addColorStop(.6, css(skin.map((v, i) => v * [.62, .5, .48][i]), .26)); g.addColorStop(1, css(skin, 0)); c.fillStyle = g; c.fillRect(ex - .03 * mx, ey - .02 * sy, .06 * mx, .04 * sy);
    const bc = who.skinIdx < 2 && who.hair > '#8' ? hair.map(v => v * .62) : hair.map(v => v * .8), N = Math.round(120 * S / 1024);
    for (let k = 0; k < N; k++) {
      const t = rnd(k, 11 + s), v = rnd(k, 23) - .5, bx = s * (.0135 + t * .036), th = .0072 * (1 - t * .5), by = lm.eyeY + .0152 + .0080 * t - Math.max(0, t - .60) * .024 + v * th, bz = lm.eyeZ + .022 - t * t * .016;
      const X = U(az(bx, bz)), Yy = V(by), ln = .0062; c.strokeStyle = css(bc, .62); c.lineWidth = Math.max(.7, .0011 * mx); c.beginPath(); c.moveTo(X, Yy); c.lineTo(X + s * ln * (.35 + t * .75) * mx, Yy - ln * (.55 - t * .85) * sy); c.stroke();
    }
  }
  const lip = css([skin[0] * (dark ? .80 : .86), skin[1] * (dark ? .62 : .60), skin[2] * (dark ? .62 : .62)], .62), lw = .0245, ly = V(lm.mouthY), lx = m => U(az(m, lm.nose[2] - .016 - Math.abs(m) * .35));
  c.fillStyle = lip; c.beginPath(); c.moveTo(lx(-lw), ly); c.bezierCurveTo(lx(-lw * .5), ly - .0055 * sy, lx(-lw * .25), ly - .0082 * sy, lx(0), ly - .0062 * sy); c.bezierCurveTo(lx(lw * .25), ly - .0082 * sy, lx(lw * .5), ly - .0055 * sy, lx(lw), ly); c.bezierCurveTo(lx(lw * .5), ly + .0098 * sy, lx(-lw * .5), ly + .0098 * sy, lx(-lw), ly); c.fill();
  c.strokeStyle = css(skin.map((v, i) => v * [.42, .27, .26][i]), .75); c.lineWidth = Math.max(.8, .0012 * sy); c.beginPath(); c.moveTo(lx(-lw), ly + .0004 * sy); c.quadraticCurveTo(lx(0), ly + .0016 * sy, lx(lw), ly + .0004 * sy); c.stroke(); c.restore();
}

/** paint the 0..1 atlas for one player; res 1024 for the pitch, 2048 for close-ups */
export function paintAtlas(who, kit, res = 1024) {
  const cv = document.createElement('canvas'); cv.width = cv.height = res; const c = cv.getContext('2d', { willReadFrequently: false }), S = res, A = META.atlas, R = r => r.map(v => v * S), lm = META.heads[who.face].lm, skin = hex(who.skin);
  c.fillStyle = who.skin; c.fillRect(0, 0, S, S);
  paintShirt(c, A.shirtF, META.bounds.shirt, kit, S, false, who); paintShirt(c, A.shirtB, META.bounds.shirt, kit, S, true, who);
  // limbs: warm elbows and knees
  for (const [k, v] of [['arms', .32], ['legs', .60]]) { const [x, y, w, h] = R(A[k]); const g = c.createLinearGradient(0, y, 0, y + h); const f = k === 'arms' ? .4 : 1, flush = css([skin[0] * .97, skin[1] * (1 - .15 * f), skin[2] * (1 - .19 * f)]); g.addColorStop(0, who.skin); g.addColorStop(clamp(v - .14), who.skin); g.addColorStop(v, flush); g.addColorStop(v + .14, who.skin); g.addColorStop(1, who.skin); c.fillStyle = g; c.fillRect(x, y, w, h); }
  for (const [r, back] of [[A.shortsF, 0], [A.shortsB, 1]]) {
    const [x, y, w, h] = R(r), b = META.bounds.shorts, X = m => x + w * ((back ? -m : m) - b[0]) / (b[1] - b[0]), px = w / (b[1] - b[0]), py = h / (b[3] - b[2]); c.fillStyle = kit.shorts; c.fillRect(x, y, w, h);
    const trim = kit.trim === kit.shorts ? kit.num : kit.trim; c.fillStyle = trim; c.fillRect(x, y, .034 * px, h); c.fillRect(x + w - .034 * px, y, .034 * px, h); c.fillStyle = shade(kit.shorts, -.16); c.fillRect(x, y + h * .945, w, Math.max(1, h * .006)); c.fillRect(X(0) - .5, y, 1, h * .5);
    if (!back) { c.font = `800 ${.085 * px}px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle'; const [p, q] = [hex(kit.num), hex(kit.shorts)]; c.fillStyle = Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) > 120 ? kit.num : trim; c.save(); c.translate(X(-.135), y + h * .74); c.scale(1, py / px); c.fillText(who.number, 0, 0); c.restore(); }
  }
  { const [x, y, w, h] = R(A.collar); c.fillStyle = kit.trim; c.fillRect(x, y, w, h); }
  { const [x, y, w, h] = R(A.socks); c.fillStyle = kit.socks; c.fillRect(x, y, w, h); c.fillStyle = kit.sockTrim; c.fillRect(x, y, w, h * .075); c.fillRect(x, y + h * .105, w, h * .025); }
  { const [x, y, w, h] = R(A.boots), k = who.boots ?? kit.boots, dk = k > '#8' ? '#1a1d21' : '#f2f4f4'; c.fillStyle = k; c.fillRect(x, y, w, h); c.fillStyle = dk; c.globalAlpha = .9; c.beginPath(); c.moveTo(x + w * .20, y + h * .62); c.quadraticCurveTo(x + w * .52, y + h * .86, x + w * .80, y + h * .40); c.quadraticCurveTo(x + w * .54, y + h * .66, x + w * .20, y + h * .62); c.fill(); c.globalAlpha = 1; c.fillStyle = '#f4f6f6'; for (let i = 0; i < 6; i++) c.fillRect(x + w * (.38 + i * .046), y, w * .018, h * .17); c.fillStyle = shade(k, -.35); c.fillRect(x, y, w * .3, h * .045); c.fillStyle = '#20242a'; c.fillRect(x, y + h * .87, w, h * .13); }
  { const [x, y, w, h] = R(A.gloves), g = kit.trim === kit.shirt ? '#ffffff' : '#f3f5f5'; c.fillStyle = g; c.fillRect(x, y, w, h); c.fillStyle = kit.shirt; c.fillRect(x, y, w, h * .30); c.fillStyle = kit.trim; c.fillRect(x, y + h * .30, w, h * .05); c.fillStyle = '#20242a'; c.fillRect(x, y + h * .10, w, h * .07); }
  { const [x, y, w, h] = R(A.eyes), cx = x + w / 2, cy = y + h / 2, q = w * .5; c.fillStyle = '#ece6de'; c.fillRect(x, y, w, h); const iris = ['#4b2e1a', '#3a2416', '#5b4a2a', '#4a6470', '#2a1a10'][who.skinIdx >= 3 ? 4 : (who.number + who.face) % 4]; c.fillStyle = '#1b120c'; c.beginPath(); c.arc(cx, cy, q * .43, 0, 7); c.fill(); const g = c.createRadialGradient(cx, cy, q * .12, cx, cy, q * .40); g.addColorStop(0, shade(iris, .12)); g.addColorStop(1, shade(iris, -.25)); c.fillStyle = g; c.beginPath(); c.arc(cx, cy, q * .39, 0, 7); c.fill(); c.fillStyle = '#060404'; c.beginPath(); c.arc(cx, cy, q * .18, 0, 7); c.fill(); c.fillStyle = 'rgba(255,255,255,.85)'; c.beginPath(); c.arc(cx + q * .12, cy - q * .14, q * .06, 0, 7); c.fill(); }
  { const [x, y, w, h] = R(A.hair), hc = hex(who.hair); c.fillStyle = who.hair; c.fillRect(x, y, w, h); for (let i = 0; i < w * 1.2; i++) { const k = .62 + rnd(i, 5) * .85; c.fillStyle = css(hc.map(v => v * k + (k > 1.2 ? 10 : 0)), .5); c.fillRect(x + rnd(i, 1) * w, y + rnd(i, 2) * h * .4 - h * .1, .6 + rnd(i, 3) * 1.6, h * (.4 + rnd(i, 4) * .8)); } c.fillStyle = who.hair; }
  paintHead(c, S, who, lm); return cv;
}

/** build one footballer. Returns { root, mesh, bones, setDetail, repaint, dispose } */
export function createFootballer(who, kit, { res = 1024, anisotropy = 8 } = {}) {
  const geo = geometryFor(who.face, who.style, !!who.keeper), map = new THREE.CanvasTexture(paintAtlas(who, kit, res)); map.flipY = false; map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = anisotropy;
  const mat = new THREE.MeshStandardMaterial({ map, normalMap: normalTex, roughnessMap: roughTex, vertexColors: true, roughness: 1, metalness: 0, envMapIntensity: .9 }); mat.normalScale.set(.8, .8);
  const mesh = new THREE.SkinnedMesh(geo.full, mat), bones = META.joints.map((j, i) => { const b = new THREE.Bone(), p = META.parent[i]; b.position.set(j[0] - (p < 0 ? 0 : META.joints[p][0]), j[1] - (p < 0 ? 0 : META.joints[p][1]), j[2] - (p < 0 ? 0 : META.joints[p][2])); return b; });
  bones.forEach((b, i) => { const p = META.parent[i]; (p < 0 ? mesh : bones[p]).add(b); });
  mesh.bind(new THREE.Skeleton(bones, META.joints.map(j => new THREE.Matrix4().makeTranslation(-j[0], -j[1], -j[2]))), new THREE.Matrix4());
  mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1, 0), 1.9); mesh.castShadow = mesh.receiveShadow = true;
  const root = new THREE.Group(); root.add(mesh); const hh = who.height ?? 1, bb = who.build ?? 1; root.scale.set(hh * bb, hh, hh * bb);
  return { root, mesh, bones, who, setDetail(full) { const g = full ? geo.full : geo.low; if (mesh.geometry !== g) mesh.geometry = g; }, repaint(w, k) { map.image = paintAtlas(w, k, res); map.needsUpdate = true; }, dispose() { map.dispose(); mat.dispose(); mesh.skeleton.dispose(); root.removeFromParent(); } };
}
