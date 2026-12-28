// Finding and connecting the other player: same-network relay or internet room codes, plus the lobby dialogs.
import { PROTOCOL } from './net.js';
import { TEAMS, teamById, drawFlag } from './teams.js';

const ABC = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789', PREFIX = 'mysoccer-v1-';
const newCode = () => [...crypto.getRandomValues(new Uint32Array(6))].map(v => ABC[v % ABC.length]).join('');
const parse = t => { try { const m = JSON.parse(t); return m && typeof m === 'object' && typeof m.k === 'string' ? m : null; } catch { return null; } };
const WHY = { none: 'No match is waiting under that code. Check the code, and that the other player still has their invite open.', taken: 'That code is in use. Try again to get a new one.', full: 'That match already has two players.', net: 'The connection service can\'t be reached. Check your internet connection. Some office networks and hosted previews block it.', lan: 'The other computer can\'t be reached. Check that both are on the same network and the game is still running there.', slow: 'The two computers couldn\'t connect. A strict firewall on either side is the usual cause. Playing on the same network avoids it.' };

/** one connection to the other player: send(message), close(), and the onmessage / onclose hooks */
class Link {
  constructor() { this.open = false; this.dead = false; this.heard = performance.now(); this.timer = setInterval(() => { if (!this.open) return; this.send({ k: 'ping' }); if (performance.now() - this.heard > (this.patient ? 90000 : 10000)) this.end('lost'); }, 1000); }
  ready() { this.open = true; this.heard = performance.now(); this.onopen?.(); }
  got(t) { if (this.dead || typeof t !== 'string' || t.length > 65536) return; const m = parse(t); if (!m) return; this.heard = performance.now(); if (m.k !== 'ping') this.onmessage?.(m); }
  send(m) { if (this.open && !this.dead) try { this.raw(JSON.stringify(m)); } catch { this.end('lost'); } }
  end(why) { if (this.dead) return; const was = this.open; this.dead = true; this.open = false; clearInterval(this.timer); try { this.stop?.(); } catch { /* already closed */ } if (why) was ? this.onclose?.(why) : this.onfail?.(why); }
  /** say goodbye, then close */
  leave() { this.send({ k: 'bye' }); setTimeout(() => this.end(), 150); this.onclose = null; }
}
function lanLink(role, code) {
  const l = new Link(), ws = new WebSocket(`ws://${location.host}/lan`); l.raw = t => ws.send(t); l.stop = () => ws.close(); ws.onopen = () => ws.send(JSON.stringify({ k: role === 'host' ? 'create' : 'join', code }));
  ws.onmessage = e => { if (l.open) return l.got(e.data); const m = parse(e.data); if (m?.k === 'room') l.onroom?.(m.urls); else if (m?.k === 'peer') l.ready(); else if (m?.k === 'err') l.end(m.why); }; ws.onclose = ws.onerror = () => l.end(l.open ? 'lost' : 'lan'); return l;
}
let lib = null; const loadPeer = () => lib ??= new Promise((ok, no) => { const s = document.createElement('script'); s.src = 'vendor/peerjs.min.js'; s.onload = () => window.Peer ? ok(window.Peer) : no(); s.onerror = () => { lib = null; no(); }; document.head.append(s); });
function netLink(role, code) {
  const l = new Link(); let peer = null, conn = null, giveUp; l.raw = t => conn.send(t); l.stop = () => { clearTimeout(giveUp); peer?.destroy(); };
  const use = c => { conn = c; c.on('open', () => { clearTimeout(giveUp); l.ready(); }); c.on('data', t => l.got(t)); c.on('close', () => l.end('lost')); c.on('error', () => l.end('slow')); };
  loadPeer().then(Peer => { if (l.dead) return; peer = role === 'host' ? new Peer(PREFIX + code, { debug: 0 }) : new Peer({ debug: 0 });
    peer.on('open', () => { if (role === 'host') l.onroom?.([]); else { use(peer.connect(PREFIX + code, { reliable: false, serialization: 'raw' })); giveUp = setTimeout(() => l.end('slow'), 20000); } });
    peer.on('connection', c => { if (role === 'host' && !conn) return use(c); c.on('open', () => { c.send(JSON.stringify({ k: 'full' })); setTimeout(() => c.close(), 400); }); });
    peer.on('error', e => { if (!l.open) l.end({ 'peer-unavailable': 'none', 'unavailable-id': 'taken' }[e.type] ?? 'net'); }); giveUp = setTimeout(() => { if (!peer.open) l.end('net'); }, 15000);
  }).catch(() => l.end('net')); return l;
}

/** ui: { dialog, closeDialog, el, segment, prefs, save }; start(config) begins the match on this side */
export class Online {
  constructor(ui, start, message, lost) { Object.assign(this, { ui, start, message, lost }); this.link = null; this.role = null; this.gid = 0; }
  get active() { return !!this.link?.open; }
  send(m) { this.link?.send(m); }
  close() { this.link?.leave(); this.link = null; this.role = null; }
  text(t, cls = '') { return this.ui.el('p', { textContent: t, className: cls }); }
  fail(why) { this.link = null; this.ui.dialog({ title: 'Not connected', body: this.text(WHY[why] ?? WHY.slow), actions: [{ label: 'Back', fn: () => this.open() }, { label: 'Close' }], esc: () => {} }); }

  /** first dialog: how to connect, then create or join */
  async open() {
    const { dialog, el, segment, prefs } = this.ui; this.lan = { lan: false, urls: [] }; if (location.protocol === 'http:') try { this.lan = await (await fetch('lan.json')).json(); } catch { /* a plain web host */ } if (prefs.net !== 'lan' && prefs.net !== 'net') prefs.net = this.lan.lan ? 'lan' : 'net';
    const note = el('p', { className: 'mute' }), draw = () => { const off = prefs.net === 'lan' && !this.lan.lan; note.textContent = prefs.net === 'net' ? 'Play anyone, anywhere, with a short code. The PeerJS service introduces the two computers, and you and the other player can see each other\'s internet address.' : off ? 'To play on your own network, close the game and start it with play-lan.bat on one computer. It shows the address the other computer should open.' : 'Both computers must be on the same Wi-Fi or office network. Nothing leaves it.'; for (const b of [...document.querySelectorAll('#mActs button')].slice(0, 2)) b.disabled = off; };
    dialog({ title: 'Two players', body: el('div', { className: 'set' }, segment('Connect over', 'net', [['lan', 'Same network'], ['net', 'Internet']], draw), note), actions: [{ label: 'Create a match', keep: true, fn: () => this.host() }, { label: 'Join a match', keep: true, fn: () => this.ask() }, { label: 'Cancel' }], esc: () => {} }); draw();
  }
  host() {
    const { dialog, el, prefs } = this.ui, code = newCode(), l = this.connect('host', code), stop = () => { l.onfail = null; l.end(); this.link = null; }; dialog({ title: 'Setting up', body: this.text('One moment.'), actions: [{ label: 'Cancel', fn: stop }], esc: stop });
    l.onroom = urls => {
      const lan = prefs.net === 'lan', list = Array.isArray(urls) ? urls.filter(u => /^http:\/\/[\d.]+:\d+\/$/.test(u)) : [], site = /^(localhost|127\.|\[)/.test(location.hostname) || !/^https?:$/.test(location.protocol) || self !== top ? '' : location.origin + location.pathname, invite = lan ? (list[0] ? `${list[0]}#join=lan-${code}` : '') : site ? `${site}#join=net-${code}` : '';
      const copy = (t, label) => navigator.clipboard ? { label, keep: true, fn: () => navigator.clipboard.writeText(t).then(() => said.textContent = 'Copied. Send it to the other player.', () => said.textContent = 'Copying was blocked. Read the code out instead.') } : null, said = el('p', { className: 'mute', role: 'status', textContent: 'Waiting for the other player.' });
      dialog({ title: 'Invite the other player', body: [this.text(lan ? (list[0] ? `On the other computer, open ${list[0]} and join with this code.` : 'No network was found on this computer. Connect to one, then try again.') : 'They choose Two players, Internet, Join a match, and enter this code.'), el('p', { className: 'code', textContent: code }), lan && list.length > 1 ? this.text(`If that address doesn't open, try ${list.slice(1).join(' or ')}`, 'mute') : null, said], actions: [invite ? copy(invite, 'Copy invite link') : copy(code, 'Copy code'), { label: 'Cancel', fn: stop }].filter(Boolean), esc: stop });
    };
  }
  /** join dialog; how and code are filled in when an invite link was opened */
  ask(code = '', how = null) {
    const { dialog, el, prefs } = this.ui; if (how) prefs.net = how; const box = el('input', { type: 'text', maxLength: 6, value: code, autocomplete: 'off', spellcheck: false, className: 'code', 'aria-label': 'Match code' }), err = el('p', { className: 'mute', role: 'status', textContent: 'Enter the 6-character code from the other player.' }), go = () => { const c = box.value.trim().toUpperCase(); if (!/^[A-Z0-9]{6}$/.test(c)) { err.textContent = 'The code has 6 letters and numbers.'; box.focus(); return; } this.join(c); };
    box.addEventListener('input', () => box.value = box.value.toUpperCase().replace(/[^A-Z0-9]/g, '')); box.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); go(); } }); dialog({ title: 'Join a match', body: [err, box], actions: [{ label: 'Join', keep: true, fn: go }, { label: 'Cancel' }], esc: () => {} }); if (!code) box.focus();
  }
  join(code) { const l = this.connect('guest', code), stop = () => { l.onfail = null; l.end(); this.link = null; }; this.ui.dialog({ title: 'Joining', body: this.text('Connecting to the other player.'), actions: [{ label: 'Cancel', fn: stop }], esc: stop }); }
  connect(role, code) {
    const l = this.link = (this.ui.prefs.net === 'lan' ? lanLink : netLink)(role, code); this.role = role; this.readyFor = null; this.ui.save(); l.onfail = why => { if (this.link === l) this.fail(why); }; l.onopen = () => { this.other = null; l.send({ k: 'hello', v: PROTOCOL, team: this.ui.prefs.home }); this.lobby(); };
    l.onmessage = m => { if (this.link === l) this.route(m); }; l.onclose = why => { if (this.link !== l) return; this.link = null; this.role = null; this.lost(why); }; return l;
  }
  /** both connected: each picks a team, the host starts */
  lobby() {
    const { dialog, el, prefs } = this.ui, host = this.role === 'host', flag = id => { const c = el('canvas', { width: 96, height: 64 }), t = teamById(id); if (t) drawFlag(c.getContext('2d'), t.flag, 96, 64); return c; }, pick = el('select', { 'aria-label': 'Your team' }, ...TEAMS.map(t => el('option', { value: t.id, textContent: t.name }))); pick.value = prefs.home;
    const mine = el('div', {}, flag(prefs.home), el('span', { textContent: 'You' }), pick), theirs = el('div', {}), said = el('p', { className: 'mute', role: 'status' }), draw = () => { mine.firstChild.replaceWith(flag(prefs.home)); const t = this.other && teamById(this.other); theirs.replaceChildren(flag(this.other), el('span', { textContent: 'Other player' }), el('b', { textContent: t?.name ?? 'Connecting' })); said.textContent = host ? `You set the match: ${prefs.minutes} minute halves, ${prefs.time} light. Change these on the menu before you create a match.` : 'The other player starts the match when you are both ready.'; };
    this.draw = draw; pick.addEventListener('change', () => { prefs.home = pick.value; this.ui.save(); this.ui.picked(); this.send({ k: 'team', team: pick.value }); draw(); }); const leave = () => this.close();
    dialog({ title: 'You\'re connected', body: [el('div', { className: 'duo' }, mine, theirs), said], actions: [host ? { label: 'Start match', keep: true, fn: () => this.kickOff() } : null, { label: 'Leave', fn: leave }].filter(Boolean), esc: leave }); this.inLobby = true; draw();
  }
  kickOff() { const { prefs } = this.ui; if (!this.other || this.role !== 'host') return; const c = { gid: ++this.gid, teams: [prefs.home, this.other], minutes: prefs.minutes, time: prefs.time, offside: prefs.offside }; this.send({ k: 'start', c }); this.begin(c); }
  begin(c) { this.inLobby = false; this.ui.closeDialog(); this.start({ ...c, role: this.role, side: this.role === 'host' ? 0 : 1 }); }
  route(m) {
    if (m.k === 'full') { this.link.onclose = null; this.link.end(); return this.fail('full'); } if (m.k === 'bye') { this.link.onclose = null; this.link.end(); this.link = null; this.role = null; return this.lost('left'); }
    if (m.k === 'hello') { if (m.v !== PROTOCOL) { this.close(); return this.ui.dialog({ title: 'Different versions', body: this.text('The two computers have different versions of the game. Update both, or have both open the same address.'), actions: [{ label: 'Close' }], esc: () => {} }); } }
    if ((m.k === 'hello' || m.k === 'team') && teamById(m.team)) { this.other = m.team; if (this.inLobby) this.draw(); return; }
    if (m.k === 'start' && this.role === 'guest') { const c = m.c; if (c && Array.isArray(c.teams) && c.teams.length === 2 && c.teams.every(teamById) && [2, 4, 6].includes(c.minutes) && ['day', 'evening', 'night'].includes(c.time) && Number.isInteger(c.gid)) this.begin({ gid: c.gid, teams: c.teams, minutes: c.minutes, time: c.time, offside: !!c.offside }); return; }
    this.message(m);
  }
}
