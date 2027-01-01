// The upgraded look: colour grade, ground shadows, player markers, ball trail, particles and camera feel.
// Everything here only reads the match. Nothing writes to it, so play is the same with the look on or off.
import * as THREE from 'three';
import { PITCH } from './sim.js';

const { HL, HW, R } = PITCH, V3 = THREE.Vector3, clamp = (x, a, b) => Math.min(b, Math.max(a, x)), mix = (a, b, t) => a + (b - a) * t, step = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }, rnd = (a = 1, b) => b === undefined ? Math.random() * a : a + Math.random() * (b - a);
const wrap = a => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };

/** 1 = upgraded look, 0 = original. Shared by every material that has both, so switching needs no recompile. */
export const LOOK = { value: 0 };
export const calm = matchMedia('(prefers-reduced-motion: reduce)');

// ------------------------------------------------------------------ colour grade, inside tone mapping so it costs no extra pass
/** Call before anything is compiled. A negative exposure means the original ACES picture; a positive one adds the grade. */
export function installGrade(renderer) {
  THREE.ShaderChunk.tonemapping_pars_fragment = THREE.ShaderChunk.tonemapping_pars_fragment.replace('vec3 CustomToneMapping( vec3 color ) { return color; }', `vec3 CustomToneMapping( vec3 color ) {
    if ( toneMappingExposure < 0. ) return ACESFilmicToneMapping( - color );
    vec3 c = ACESFilmicToneMapping( color ); float l = dot( c, vec3( .2126, .7152, .0722 ) );
    c = max( mix( vec3( l ), c, 1.20 ), 0. ); vec3 p = sqrt( c ); p = mix( p, p * p * ( 3. - 2. * p ), .30 ); // more colour, then contrast
    float k = smoothstep( .10, .80, sqrt( l ) ); p += mix( vec3( -.006, .004, .030 ), vec3( .022, .006, -.022 ), k ) * smoothstep( 0., .12, l ); // cool shadows, warm highlights
    return saturate( p * p );
  }`); renderer.toneMapping = THREE.CustomToneMapping;
}

// ------------------------------------------------------------------ shaders
const OUT = 'gl_FragColor=vec4(c,1.);\n#include <colorspace_fragment>\n'; // colours here are exact screen colours: no light, no tone mapping
const flat = (uniforms, vertexShader, fragmentShader, o = {}) => new THREE.ShaderMaterial({ uniforms, vertexShader, fragmentShader, transparent: true, depthWrite: false, premultipliedAlpha: true, ...o });

// soft contact shadows; the ball's also carries a ring that closes as it comes down
const shadowMat = () => flat({}, 'attribute vec4 aS; attribute float aB; varying vec2 q; varying float a,b; void main(){ q=position.xz*2.; a=aS.w; b=aB; gl_Position=projectionMatrix*modelViewMatrix*vec4(aS.x+position.x*aS.z,.018,aS.y+position.z*aS.z,1.); }',
  'varying vec2 q; varying float a,b; void main(){ float d=length(q), s=exp(-d*d*(b>0.?9.:4.2))*smoothstep(1.,.7,d)*a, w=fwidth(d)*1.2+.02, r=b*smoothstep(w,0.,abs(d-.86)-.02)*.85; vec3 c=mix(vec3(.004,.028,.030),vec3(1.),r); float o=max(s,r); ' + OUT + ' gl_FragColor=vec4(gl_FragColor.rgb*o,o); }');

// ring and chevron under the chosen player (kind 0), turning dashes under the best pass target (kind 1)
const markMat = kind => flat({ col: { value: new THREE.Color('#ffd23a') }, t: { value: 0 }, face: { value: 0 }, fade: { value: 1 } }, 'varying vec2 q; void main(){ q=position.xz; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
  `varying vec2 q; uniform vec3 col; uniform float t,face,fade; float band(float d,float w,float e){ return smoothstep(w+e,w-e,abs(d)); }
  void main(){ float d=length(q),e=max(fwidth(d)*.9,.006),line=0.,edge=0.,soft=0.; ${kind ? `float a=atan(q.y,q.x)+t*1.6,g=smoothstep(.10,.22,abs(fract(a*.9549297)-.5)); line=band(d-.66,.045,e)*g; edge=band(d-.66,.085,e*1.5)*g*.55; soft=exp(-d*d*6.)*.10;` : `line=band(d-.64,.060,e); edge=band(d-.64,.115,e*1.5)*.7; float u=fract(t*.95); soft=band(d-mix(.66,1.18,u),.035*(1.-u)+.012,e*1.5)*(1.-u)*.75+exp(-pow(d-.64,2.)*26.)*.20;
    float cs=cos(face),sn=sin(face); vec2 p=vec2(q.x*cs-q.y*sn,q.x*sn+q.y*cs); p.y-=1.02+.05*sin(t*6.); float v=abs(p.x)*.85+p.y,in1=step(abs(p.x),.27); line=max(line,band(v-.10,.075,e)*in1); edge=max(edge,band(v-.10,.13,e*1.5)*step(abs(p.x),.32)*.7);`}
    float o=max(max(line,edge),soft)*fade; vec3 c=mix(vec3(.01,.05,.035),col,clamp(max(line,soft*(1.-edge))/max(max(line,edge),.001),0.,1.)); ${OUT} gl_FragColor=vec4(gl_FragColor.rgb*o,o); }`);

// ribbon behind the ball; u runs 1 at the ball to 0 at the tail
const trailMat = () => flat({ heat: { value: 0 } }, 'attribute vec3 aT; varying vec3 v; void main(){ v=aT; gl_Position=projectionMatrix*viewMatrix*vec4(position,1.); }',
  'varying vec3 v; uniform float heat; void main(){ float x=abs(v.y),core=smoothstep(.55,.05,x),o=min(1.,(1.-x*x)*1.35)*pow(v.x,1.35)*v.z; vec3 hot=mix(vec3(1.,.55,.06),vec3(1.,.16,.02),1.-v.x),c=mix(mix(vec3(.80,.94,1.),vec3(1.),core),mix(hot,vec3(1.,.93,.62),core*v.x),heat); ' + OUT + ' gl_FragColor=vec4(gl_FragColor.rgb*o,o*mix(.92,.55,heat)); }', { side: 2 });

// two cards on the ball: a dark edge that keeps it clear of lines and white shirts (near 0), and the glow while a shot is
// charged (near 1: drawn a little closer to the camera, so the grass does not cut it off)
const glowMat = near => flat({ near: { value: near }, size: { value: .6 }, glow: { value: 0 }, hot: { value: 0 } }, 'uniform float size,near; varying vec2 q; varying float k; void main(){ q=position.xy*2.; vec4 p=modelViewMatrix*vec4(0.,0.,0.,1.); k=size; p.xy+=position.xy*size; gl_Position=projectionMatrix*p; vec4 n=projectionMatrix*vec4(p.xy,p.z+near*min(2.2,-p.z*.3),1.); gl_Position.z=n.z/n.w*gl_Position.w; }',
  `varying vec2 q; varying float k; uniform float glow,hot,near; void main(){ float d=length(q)*k*.5/${R.toFixed(4)},e=fwidth(d),rim=smoothstep(1.34+e,1.10,d)*.62*(1.-near),g=(exp(-max(d-.9,0.)*.75)+exp(-max(d-.9,0.)*.28)*.55)*pow(max(1.-length(q),0.),.8)*glow*1.25*smoothstep(.90,1.04,d); vec3 c=mix(vec3(1.,.80,.22),vec3(1.,.30,.05),hot); ${OUT} gl_FragColor=vec4(gl_FragColor.rgb*g,max(rim*(1.-min(g,1.)),min(g,1.)*.45)); }`);

// every particle follows one drag equation, worked out on the graphics card: the processor only writes new ones
const KIND = { tuft: 0, dust: 1, paper: 2, spark: 3 };
const partMat = () => flat({ now: { value: 0 } }, `attribute vec4 aP,aV,aC; attribute vec3 aK; uniform float now; varying vec2 q; varying vec4 c0; varying float kind,sh;
  mat3 turn(vec3 a,float r){ float c=cos(r),s=sin(r),d=1.-c; return mat3(d*a.x*a.x+c,d*a.x*a.y+s*a.z,d*a.x*a.z-s*a.y,d*a.x*a.y-s*a.z,d*a.y*a.y+c,d*a.y*a.z+s*a.x,d*a.x*a.z+s*a.y,d*a.y*a.z-s*a.x,d*a.z*a.z+c); }
  void main(){ float t=now-aP.w,u=t/aV.w; q=position.xy*2.; kind=aK.y; c0=aC; sh=1.; if(t<0.||u>=1.){ gl_Position=vec4(2.,2.,2.,1.); return; }
    float k=kind<.5?.9:kind<1.5?3.6:kind<2.5?2.1:1.7; vec3 vt=vec3(0.,kind<.5?-10.5:kind<1.5?.22:kind<2.5?-1.35:-4.6,0.),w=aP.xyz+vt*t+(aV.xyz-vt)*(1.-exp(-k*t))/k; float rest=step(w.y,.03); w.y=max(w.y,.03);
    float fade=kind<1.5&&kind>.5?(1.-u)*(1.-u)*min(1.,t*18.):smoothstep(1.,.78,u); c0.a*=fade; vec3 right=vec3(viewMatrix[0][0],viewMatrix[1][0],viewMatrix[2][0]),up=vec3(viewMatrix[0][1],viewMatrix[1][1],viewMatrix[2][1]);
    if(kind>.5&&kind<1.5){ float s=aK.x*(1.+2.4*sqrt(u)); w+=(right*position.x+up*position.y)*s; w.y=max(w.y,.02); }
    else if(kind>2.5){ vec3 v=vt+(aV.xyz-vt)*exp(-k*t); vec3 d=normalize(v+1e-4),eye=normalize(cameraPosition-w),sd=normalize(cross(d,eye)+1e-4); w+=sd*position.x*aK.x+d*position.y*aK.x*(1.5+length(v)*.35); }
    else { if(kind>1.5) w.xz+=vec2(sin(t*3.1+aK.z*40.),cos(t*2.7+aK.z*70.))*.16*min(t,1.)*(1.-rest); vec3 a=normalize(vec3(sin(aK.z*91.),.35,cos(aK.z*57.))); float r=(t*(7.+aK.z*9.))*(1.-rest)+aK.z*6.; vec3 o=vec3(position.x*(kind<.5?.34:.62),position.y,0.)*aK.x; o=rest>.5?vec3(o.x,0.,o.y):turn(a,r)*o; sh=rest>.5?.85:.70+.45*abs((turn(a,r)*vec3(0.,0.,1.)).y); w+=o; }
    gl_Position=projectionMatrix*viewMatrix*vec4(w,1.); }`,
  'varying vec2 q; varying vec4 c0; varying float kind,sh; void main(){ float o=c0.a,add=0.; if(kind>.5&&kind<1.5) o*=exp(-dot(q,q)*2.6)*smoothstep(1.,.6,length(q)); else if(kind>2.5){ o*=smoothstep(1.,0.,abs(q.x))*smoothstep(1.,.2,abs(q.y)); add=.75; } else if(kind<.5) o*=step(abs(q.x),1.-max(q.y,0.)*.8); if(o<.004) discard; vec3 c=c0.rgb*sh; ' + OUT + ' gl_FragColor=vec4(gl_FragColor.rgb*o,o*(1.-add)); }', { side: 2 });

const quadXZ = s => new THREE.PlaneGeometry(s, s).rotateX(-Math.PI / 2), instanced = (base, n, attrs) => { const g = new THREE.InstancedBufferGeometry(); g.index = base.index; g.attributes.position = base.attributes.position; g.instanceCount = n; for (const [k, size] of Object.entries(attrs)) g.setAttribute(k, new THREE.InstancedBufferAttribute(new Float32Array(n * size), size).setUsage(THREE.DynamicDrawUsage)); return g; };
const TRAIL = 30, GRASS = ['#2f8f2b', '#56b335', '#1f6f2a', '#7fce45'].map(c => new THREE.Color(c)), DUST = ['#cdbb86', '#b9a873', '#dfd3a8'].map(c => new THREE.Color(c)), WHITE = new THREE.Color('#ffffff'), GOLD = new THREE.Color('#ffd23a');

/** the livelier of a kit's colours, for badges and banners */
export function accent(k) { const v = h => { const c = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)), hi = Math.max(...c), lo = Math.min(...c); return (hi - lo) * (.6 + hi / 640); }; return v(k.shirt) > 70 ? k.shirt : [k.second, k.trim, k.shorts, k.shirt].reduce((a, b) => v(b) > v(a) + 12 ? b : a, k.shirt); }

// ------------------------------------------------------------------ match effects
export class MatchFx {
  constructor(view, density = 1) {
    this.v = view; this.density = density; this.time = 0; this.root = new THREE.Group(); view.root.add(this.root); this.p = new V3(); this.shake = 0; this.punch = 0; this.near = 0; this.charge = 0; this.stick = null; this.slowT = null; this.state = new Map();
    const add = (g, m, order) => { const o = new THREE.Mesh(g, m); o.frustumCulled = false; o.renderOrder = order; this.root.add(o); return o; };
    this.shadows = add(instanced(quadXZ(1), 24, { aS: 4, aB: 1 }), shadowMat(), 1); this.pick = add(quadXZ(3), markMat(0), 2); this.target = add(quadXZ(2), markMat(1), 2); this.target.position.y = .024; this.pick.position.y = .027;
    const tg = new THREE.BufferGeometry(), idx = []; for (let i = 0; i < TRAIL - 1; i++) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2); tg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(TRAIL * 6), 3).setUsage(THREE.DynamicDrawUsage)); tg.setAttribute('aT', new THREE.BufferAttribute(new Float32Array(TRAIL * 6), 3).setUsage(THREE.DynamicDrawUsage)); tg.setIndex(idx); this.trail = add(tg, trailMat(), 4); this.path = []; this.heat = 0;
    this.rim = add(new THREE.PlaneGeometry(1, 1), glowMat(0), 3); this.glow = add(new THREE.PlaneGeometry(1, 1), glowMat(1), 3);
    this.max = Math.round(1100 * clamp(density, .4, 1)); this.parts = add(instanced(new THREE.PlaneGeometry(1, 1), this.max, { aP: 4, aV: 4, aC: 4, aK: 3 }), partMat(), 5); this.next = 0; this.from = this.to = 0; this.clear(); this.show(!!LOOK.value);
  }
  show(on) { this.on = on; this.root.visible = on; if (!on) { this.clear(); this.shake = this.punch = 0; this.slowT = null; } }
  clear() { const a = this.parts.geometry.attributes; for (let i = 0; i < this.max; i++) a.aP.array[i * 4 + 3] = -1e6; a.aP.needsUpdate = true; this.path.length = 0; this.rain = null; }

  // -------------------------------------------------- particles
  spawn(kind, x, y, z, vx, vy, vz, life, size, col, alpha = 1) {
    const i = this.next, a = this.parts.geometry.attributes; this.next = (i + 1) % this.max; a.aP.array.set([x, y, z, this.time], i * 4); a.aV.array.set([vx, vy, vz, life], i * 4); a.aC.array.set([col.r, col.g, col.b, alpha], i * 4); a.aK.array.set([size, KIND[kind], Math.random()], i * 3); this.dirty = true;
  }
  /** turf kicked up at a spot: n blades and a little dust, thrown roughly towards (dx, dz) */
  turf(x, z, n, force = 1, dx = 0, dz = 0) {
    n = Math.round(n * mix(.5, 1, this.density)); for (let i = 0; i < n; i++) { const a = rnd(6.283), s = rnd(.4, 1.9) * force; this.spawn('tuft', x + Math.cos(a) * .12, .04, z + Math.sin(a) * .12, Math.cos(a) * s + dx * rnd(.3, 1), rnd(1.6, 4.2) * Math.sqrt(force), Math.sin(a) * s + dz * rnd(.3, 1), rnd(.7, 1.25), rnd(.07, .15), GRASS[i % 4]); }
    for (let i = 0; i < n * .4; i++) { const a = rnd(6.283), s = rnd(.2, 1.3) * force; this.spawn('dust', x, .08, z, Math.cos(a) * s + dx * .5, rnd(.2, .9), Math.sin(a) * s + dz * .5, rnd(.45, .95), rnd(.30, .55) * Math.sqrt(force), DUST[i % 3], .42); }
  }
  confetti(x, y, z, n, cols, spread = 1, up = 7, dx = 0, dz = 0) { n = Math.round(n * mix(.5, 1, this.density)); for (let i = 0; i < n; i++) { const a = rnd(6.283), s = Math.sqrt(rnd()) * 5 * spread; this.spawn('paper', x + rnd(-.3, .3), y, z + rnd(-.3, .3), Math.cos(a) * s + dx * rnd(.5, 1.2), rnd(.45, 1.15) * up, Math.sin(a) * s + dz * rnd(.5, 1.2), rnd(2.6, 4.6), rnd(.13, .24), cols[i % cols.length]); } }
  sparks(x, y, z, n, col, v = 9) { n = Math.round(n * mix(.5, 1, this.density)); for (let i = 0; i < n; i++) { const a = rnd(6.283), e = rnd(-.1, 1.2), s = rnd(.35, 1) * v; this.spawn('spark', x, y, z, Math.cos(a) * Math.cos(e) * s, Math.sin(e) * s, Math.sin(a) * Math.cos(e) * s, rnd(.4, .95), rnd(.05, .09), i % 3 ? col : WHITE); } }

  // -------------------------------------------------- reactions to match events
  bump(t) { if (!calm.matches) this.shake = Math.min(1, Math.max(this.shake, t)); }
  event(e) {
    if (!this.on) return; const b = this.v.match.ball, v = Math.hypot(b.vx, b.vz) || 1;
    switch (e.type) {
      case 'kick': { const k = step(.5, 1, e.power); if (k > 0) this.turf(e.x, e.z, 5 + 15 * k, .7 + .6 * k, b.vx / v * 2.2, b.vz / v * 2.2); else if (e.power > .3) this.turf(e.x, e.z, 2, .5); if (e.power > .78) { this.bump(.24 + (e.power - .78) * .9); this.punch = 1; } break; }
      case 'tackle': this.turf(e.x, e.z, 16, 1.05); this.bump(.16); break;
      case 'slide': this.turf(e.x, e.z, 12, 1); break;
      case 'bounce': if (e.v > 3.5) this.turf(b.x, b.z, Math.min(7, e.v * .8), .55); break;
      case 'post': this.bump(.52); this.sparks(b.x, b.y, b.z, 26, GOLD, 8); break;
      case 'goal': this.goal(e); break;
      case 'restart': this.path.length = 0; this.rain = null; this.slowT = null; break;
    }
  }
  /** confetti in the scoring side's colours, and the start of the slow beat */
  goal(e) {
    const b = this.v.match.ball, s = Math.sign(b.x) || 1, k = this.v.kits?.[e.side]; this.cols = [k?.shirt, k?.second, k?.trim, k && accent(k), '#ffffff', '#ffd23a'].filter(Boolean).map(c => new THREE.Color(c)); const main = new THREE.Color(k ? accent(k) : '#ffd23a');
    this.bump(.72); this.punch = 1.3; this.slowT = 0; this.sparks(b.x, Math.max(.4, b.y), b.z, 46, main, 12); for (const z of [-1, 1]) { this.confetti(s * (HL + .6), .3, z * 5, 130, this.cols, .75, 15, -s * 3.5, -z * 1.5); this.sparks(s * (HL + .6), .5, z * 5, 22, GOLD, 13); }
  }
  /** the second burst, around the scorer */
  party(who) { if (this.on) this.rain = { who, t: 0, n: 0 }; }
  /** how fast match time should run right now: a freeze, then slow motion, then back to 1. Only ever used once the ball is in. */
  slow(dt) { if (this.slowT === null || !this.on || calm.matches) return 1; const t = this.slowT += dt; if (t > 1.15) { this.slowT = null; return 1; } return t < .09 ? 0 : mix(.26, 1, step(.80, 1.15, t)); }

  // -------------------------------------------------- per frame
  /** dt: match time passed; the camera has its own clock */
  update(dt) {
    if (!this.on) return; const { v } = this, m = v.match, t = this.time += dt, ball = v.ball.position, replay = !!v.playing; this.parts.material.uniforms.now.value = t;
    const S = this.shadows.geometry.attributes, list = [...v.actors, v.ref].filter(Boolean); S.aS.array.fill(0); list.forEach((a, i) => { if (!a.model.root.visible || (replay && a === v.ref)) return; if (replay) a.model.root.updateMatrixWorld(); const q = this.p.copy(a.model.bones[0].position).applyMatrix4(a.model.root.matrixWorld), h = clamp(q.y, .2, 1.6), low = step(.8, .3, h); S.aS.array.set([q.x, q.z, mix(1.55, 2.3, low), mix(.92, .66, low)], i * 4); if (!replay) this.feet(a, dt); });
    const up = Math.max(0, ball.y - R), hi = step(.5, 1.6, up); S.aS.array.set([ball.x, ball.z, .62 + clamp(up, 0, 9) * .17, mix(.9, .5, step(0, 7, up))], 23 * 4); S.aB.array[23] = Math.max(.0001, hi * (v.match.ball.held ? 0 : 1)); S.aS.needsUpdate = S.aB.needsUpdate = true;
    this.ribbon(dt, ball); this.marks(dt, m, replay); const u = this.glow.material.uniforms, ch = m.charging && !replay ? .35 + .65 * m.charge : 0; this.charge += (ch - this.charge) * (1 - Math.exp(-dt * 16)); this.glow.position.copy(ball); this.rim.position.copy(ball); u.glow.value = Math.max(this.charge * (.88 + .12 * Math.sin(t * 26)), this.heat * .7); u.hot.value = Math.max(step(.55, .95, this.charge), this.heat * .8); u.size.value = .5 + 2.1 * u.glow.value; this.glow.visible = u.glow.value > .01;
    if (this.rain && !replay) { const r = this.rain, a = v.actors[r.who.id].model.root.position; r.t += dt; while (r.n < 2 && r.t > r.n * .35) { const s = r.n++ ? 1 : -1; this.confetti(a.x + s * 2.6, .2, a.z + .4, 110, this.cols, .55, 10, -s * 1.5, 0); this.sparks(a.x + s * 2.6, .4, a.z + .4, 16, GOLD, 9); } if (r.t < 3.4) { r.d = (r.d ?? 0) + dt * 110 * this.density; while (r.d > 1) { r.d--; this.spawn('paper', a.x + rnd(-3.6, 3.6), rnd(2.6, 4.6), a.z + rnd(-3.5, 3.5), rnd(-.5, .5), rnd(-.5, .5), rnd(-.5, .5), rnd(2.6, 4), rnd(.12, .2), this.cols[Math.floor(rnd(this.cols.length))]); } } }
    if (this.dirty) { this.dirty = false; for (const k of ['aP', 'aV', 'aC', 'aK']) this.parts.geometry.attributes[k].needsUpdate = true; }
  }
  /** turf from sharp turns, hard stops, slides and falls, read from how each player is moving */
  feet(a, dt) {
    const p = a.p, o = this.state.get(a) ?? this.state.set(a, { x: 0, z: 0, wait: 0, act: null }).get(a), act = a.anim.action?.name; o.wait -= dt; if (p.i < 0 || dt <= 0) return;
    if (act === 'slide' && p.speed > 2.2 && o.wait <= 0) { o.wait = .045; this.turf(p.x + Math.sin(p.h) * .5, p.z + Math.cos(p.h) * .5, 3, .8, p.vx * .25, p.vz * .25); } if (act === 'fall' && o.act !== 'fall') this.turf(p.x, p.z, 12, .9); o.act = act;
    const k = 1 - Math.exp(-dt * 7), vx = p.vx, vz = p.vz, s = Math.hypot(o.x, o.z); if (act !== 'slide' && s > 4.4 && o.wait <= 0) { const cut = Math.hypot(vx - o.x, vz - o.z), bend = Math.abs(wrap(Math.atan2(vx, vz) - Math.atan2(o.x, o.z))); if (cut > 3.1 && (bend > .55 || p.speed < s * .45)) { o.wait = .5; this.turf(p.x, p.z, 7, .8, o.x * .22, o.z * .22); } } o.x += (vx - o.x) * k; o.z += (vz - o.z) * k;
  }
  ribbon(dt, b) {
    const P = this.path, last = P[0]; if (last && Math.hypot(b.x - last.x, b.z - last.z) > 3.5) { P.length = 0; this.heat = 0; } const m = this.v.match.ball, held = !this.v.playing && (m.held || m.owner); if (dt > 0) { const d = P.length ? Math.hypot(b.x - P[0].x, b.y - P[0].y, b.z - P[0].z) : 0, v = d / dt; this.vel = mix(this.vel ?? 0, v, 1 - Math.exp(-dt * 22)); P.unshift({ x: b.x, y: b.y, z: b.z, t: this.time, k: held ? 0 : step(7.5, 16, this.vel) }); while (P.length > TRAIL || (P.length && this.time - P.at(-1).t > .34)) P.pop(); const hot = held ? 0 : step(18, 27, this.vel); this.heat += (hot - this.heat) * (1 - Math.exp(-dt * (hot > this.heat ? 18 : 5))); }
    const g = this.trail.geometry, pos = g.attributes.position.array, at = g.attributes.aT.array, cam = this.v.camera.position, n = P.length; this.trail.visible = n > 2 && P.some(p => p.k > .02); this.trail.material.uniforms.heat.value = this.heat; if (!this.trail.visible) return;
    const wide = .5 * clamp(Math.hypot(cam.x - b.x, cam.y - b.y, cam.z - b.z) * this.v.camera.fov / 1250, .55, 1.35); for (let i = 0; i < TRAIL; i++) { const p = P[Math.min(i, n - 1)], q = P[Math.min(i + 1, n - 1)], o = P[Math.max(0, Math.min(i, n - 1) - 1)], dx = o.x - q.x, dy = o.y - q.y, dz = o.z - q.z, ex = cam.x - p.x, ey = cam.y - p.y, ez = cam.z - p.z; let sx = dy * ez - dz * ey, sy = dz * ex - dx * ez, sz = dx * ey - dy * ex; const l = Math.hypot(sx, sy, sz) || 1, u = i >= n ? 0 : 1 - i / (n - 1), w = (R * 1.25 + .10 * this.heat) * mix(.2, 1, u) / l * Math.max(1, wide * 2); sx *= w; sy *= w; sz *= w; pos.set([p.x + sx, p.y + sy, p.z + sz, p.x - sx, p.y - sy, p.z - sz], i * 6); const a = p.k * mix(.62, 1, this.heat); at.set([u, 1, a, u, -1, a], i * 6); } g.attributes.position.needsUpdate = g.attributes.aT.needsUpdate = true;
  }
  marks(dt, m, replay) {
    const v = this.v, s = m.sel, on = !!s && !s.off && !v.shot && !replay && (m.state === 'play' || m.state === 'restart'); this.pick.visible = on; if (on) { const a = v.actors[s.id].model.root, u = this.pick.material.uniforms; this.pick.position.set(a.position.x, .027, a.position.z); u.t.value = this.time; u.face.value = a.rotation.y; u.col.value.set(m.ball.owner === s ? '#ff7a1f' : '#ffe14a'); }
    // who would get a plain pass now. pickPass only looks; it changes nothing in the match
    if ((this.askT = (this.askT ?? 0) - dt) <= 0) { this.askT = .1; this.to = null; if (on) { const r = m.restart, i = this.stick, aim = i && (i.mx || i.mz) ? Math.atan2(i.mx, i.mz) : s.h; if (m.state === 'restart') { if (r?.side === m.human && !r.go) this.to = m.pickPass(r.taker, r.aim ?? r.taker.h, r.type === 'throw' ? 'throw' : 'pass', r.aimed ? 1.6 : .35).p; } else if (m.ball.owner === s) this.to = m.pickPass(s, aim, 'pass', 1.5).p; else if (m.passTo && m.passTo !== s && m.passTo.side === m.human) this.to = m.passTo; } }
    const q = on && this.to && !this.to.off && this.to !== s ? this.to : null, u = this.target.material.uniforms; this.target.visible = !!q; if (q) { const a = v.actors[q.id].model.root.position; this.target.position.set(a.x, .024, a.z); u.t.value = this.time; u.col.value.set('#ffffff'); u.fade.value = .9; }
  }

  // -------------------------------------------------- camera feel, added after the camera has been placed so it never feeds back
  /** extra metres the camera looks ahead of the ball in open play */
  lead() { if (!this.on || this.v.match.state !== 'play') return 0; return clamp(this.v.match.ball.vx, -16, 16) * .16; }
  /** degrees to take off the field of view near goal, while charging and on a hard hit */
  zoom(dt) { if (!this.on) return 0; const m = this.v.match, play = m.state === 'play' && !this.v.shot, near = play ? step(22, 46, Math.abs(this.v.focus.x)) + (m.charging ? m.charge * .7 : 0) : 0; this.near += (near - this.near) * (1 - Math.exp(-dt * 2.4)); this.punch *= Math.exp(-dt * 6.5); return this.near * 1.7 + (calm.matches ? 0 : this.punch * .55); }
  rattle(cam, dt) { if (!this.on || this.shake < .004) return; this.shake = Math.max(0, this.shake - dt * (1.1 + this.shake * 1.3)); const t = this.wob = (this.wob ?? 0) + dt, a = this.shake ** 2 * .020 * cam.fov / 30, n = (f, o) => Math.sin(t * f + o) * .6 + Math.sin(t * f * 1.73 + o * 2.1) * .4; cam.rotateX(n(61, 0) * a); cam.rotateY(n(53, 2) * a); cam.rotateZ(n(47, 4) * a * .7); }
}
