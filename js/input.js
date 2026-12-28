// Keyboard, gamepad and touch, merged into one state the match engine reads.
export const SCHEMES = {
  wasd: { name: 'WASD + J K L I', move: ['KeyW', 'KeyS', 'KeyA', 'KeyD'], pass: ['KeyJ', 'Space'], shoot: ['KeyK'], lob: ['KeyL'], through: ['KeyI'], switch: ['KeyQ', 'KeyU'], sprint: ['ShiftLeft', 'ShiftRight'], keys: { move: 'W A S D', pass: 'J', shoot: 'K', lob: 'L', through: 'I', switch: 'Q', sprint: 'Shift' } },
  arrows: { name: 'Arrows + A S D W', move: ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'], pass: ['KeyS'], shoot: ['KeyD'], lob: ['KeyA'], through: ['KeyW'], switch: ['KeyQ', 'KeyE'], sprint: ['ShiftLeft', 'ShiftRight', 'Space'], keys: { move: 'Arrow keys', pass: 'S', shoot: 'D', lob: 'A', through: 'W', switch: 'Q', sprint: 'Shift' } },
};
const ACT = ['pass', 'shoot', 'lob', 'through', 'switch'];
export class Input {
  constructor() {
    this.down = new Set(); this.edge = {}; this.touch = { x: 0, y: 0, held: {} }; this.scheme = 'arrows'; this.pad = {}; this.active = false;
    addEventListener('keydown', e => { if (!this.active || e.ctrlKey || e.metaKey || e.altKey) return; if (this.scheme === 'wasd' && /^Arrow/.test(e.code)) this.onArrows?.(); const S = SCHEMES[this.scheme]; if (/^(Arrow|Space)/.test(e.code)) e.preventDefault(); if (e.repeat) return; this.down.add(e.code); for (const a of ACT) if (S[a].includes(e.code)) this.edge[a] = true; });
    addEventListener('keyup', e => this.down.delete(e.code)); addEventListener('blur', () => this.clear());
  }
  clear() { this.down.clear(); this.edge = {}; this.touch.x = this.touch.y = 0; this.touch.held = {}; }
  /** yaw rotates the stick into pitch space; edges are consumed by the first step that reads them */
  read(yaw) {
    const S = SCHEMES[this.scheme], D = c => this.down.has(c), h = this.touch.held; let x = (D(S.move[3]) ? 1 : 0) - (D(S.move[2]) ? 1 : 0) + this.touch.x, y = (D(S.move[1]) ? 1 : 0) - (D(S.move[0]) ? 1 : 0) + this.touch.y; const o = {}; for (const a of ACT) o[a] = S[a].some(D) || !!h[a]; o.sprint = S.sprint.some(D) || !!h.sprint;
    const g = [...(navigator.getGamepads?.() ?? [])].find(p => p?.connected); if (g) { const [ax, ay] = g.axes; if (Math.hypot(ax, ay) > .22) { x += ax; y += ay; } if (g.buttons[12]?.pressed) y -= 1; if (g.buttons[13]?.pressed) y += 1; if (g.buttons[14]?.pressed) x -= 1; if (g.buttons[15]?.pressed) x += 1; const map = { pass: 0, shoot: 1, lob: 2, through: 3, switch: 4 }; for (const a in map) { const p = g.buttons[map[a]]?.pressed; if (p && !this.pad[a]) this.edge[a] = true; this.pad[a] = p; o[a] ||= p; } o.sprint ||= g.buttons[5]?.pressed || g.buttons[7]?.value > .3; if (g.buttons[9]?.pressed && !this.pad.start) this.onPause?.(); this.pad.start = g.buttons[9]?.pressed; }
    const m = Math.hypot(x, y); if (m > 1) { x /= m; y /= m; } const c = Math.cos(yaw), s = Math.sin(yaw); o.mx = x * c - y * s; o.mz = x * s + y * c; for (const a of ACT) o[a + 'Down'] = !!this.edge[a]; this.edge = {}; return o;
  }
}
/** on-screen stick and buttons for touch devices */
export function touchControls(input, el) {
  const stick = el.querySelector('.stick'), nub = stick.firstElementChild; let id = null; const set = e => { const r = stick.getBoundingClientRect(), k = r.width / 2; let x = (e.clientX - r.left - k) / (k * .8), y = (e.clientY - r.top - k) / (k * .8); const m = Math.hypot(x, y); if (m > 1) { x /= m; y /= m; } input.touch.x = x; input.touch.y = y; nub.style.transform = `translate(${x * k * .6}px,${y * k * .6}px)`; }, end = e => { if (e.pointerId !== id) return; id = null; input.touch.x = input.touch.y = 0; nub.style.transform = ''; };
  stick.addEventListener('pointerdown', e => { id = e.pointerId; stick.setPointerCapture(id); set(e); }); stick.addEventListener('pointermove', e => e.pointerId === id && set(e)); stick.addEventListener('pointerup', end); stick.addEventListener('pointercancel', end);
  for (const b of el.querySelectorAll('[data-act]')) { const a = b.dataset.act, off = () => { input.touch.held[a] = false; b.classList.remove('on'); }; b.addEventListener('pointerdown', e => { e.preventDefault(); b.setPointerCapture(e.pointerId); input.touch.held[a] = true; if (a !== 'sprint') input.edge[a] = true; b.classList.add('on'); }); b.addEventListener('pointerup', off); b.addEventListener('pointercancel', off); }
}
