// Local game server:  node tools/serve.mjs [port] [--open] [--lan]
// --lan also lets other computers on your network open the game and play a two-player match through it.
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import crypto from 'node:crypto';
const ROOT = path.resolve(import.meta.dirname, '..'), PORT = +(process.argv.slice(2).find(a => /^\d+$/.test(a)) ?? 8123), OPEN = process.argv.includes('--open'), LAN = process.argv.includes('--lan');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.bin': 'application/octet-stream', '.woff2': 'font/woff2' };
const GAME = /^\/(index\.html)?$|^\/(css|js|assets|vendor)\/[\w./-]+$/; // all that other computers may read
const local = s => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(s.remoteAddress);
/** this computer's network addresses, real adapters before virtual ones */
const urls = () => Object.entries(os.networkInterfaces()).flatMap(([n, l]) => l.filter(a => a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')).map(a => [/virtual|vethernet|wsl|docker|vmware|vbox|tailscale|vpn/i.test(n) ? 1 : 0, `http://${a.address}:${PORT}/`])).sort((a, b) => a[0] - b[0]).map(a => a[1]);
const server = http.createServer((q, r) => {
  let p; try { p = decodeURIComponent(new URL(q.url, 'http://x').pathname); } catch { return r.writeHead(400).end(); }
  if (/(^|\/)\.|[\\\0:]/.test(p)) return r.writeHead(403).end('Not available'); // no dot-files, no climbing out with .. in any encoding
  if (p === '/lan.json') return r.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify({ lan: LAN, urls: LAN ? urls() : [] }));
  if (!local(q.socket) && !GAME.test(p)) return r.writeHead(403).end('Not available');
  let f = path.normalize(path.join(ROOT, p)); if (f !== ROOT && !f.startsWith(ROOT + path.sep)) return r.writeHead(403).end();
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  fs.readFile(f, (e, d) => e ? r.writeHead(404).end('Not found') : r.writeHead(200, { 'content-type': MIME[path.extname(f)] ?? 'application/octet-stream', 'cache-control': 'no-cache' }).end(d));
});

// ---- two-player relay: a very small WebSocket server that passes messages between the two players in a room
const rooms = new Map(), MAX = 65536;
const frame = (d, op = 1) => { const b = Buffer.from(d), n = b.length, h = n < 126 ? Buffer.from([128 | op, n]) : n < 65536 ? Buffer.from([128 | op, 126, n >> 8, n & 255]) : null; return Buffer.concat([h, b]); };
server.on('upgrade', (q, s) => {
  const key = q.headers['sec-websocket-key'], from = (() => { try { return new URL(q.headers.origin).host; } catch { return null; } })(); // only pages served from here may connect
  if (q.url !== '/lan' || !key || from !== q.headers.host || rooms.size > 40) return s.end('HTTP/1.1 403 Forbidden\r\n\r\n');
  s.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')}\r\n\r\n`); s.setNoDelay(true); s.setTimeout(0);
  let buf = Buffer.alloc(0), code = null, peer = null, open = true, parts = []; const me = { say: o => open && s.write(frame(JSON.stringify(o))), pass: t => open && s.write(frame(t)), pair: p => { peer = p; me.say({ k: 'peer' }); }, end: () => { if (open) { open = false; s.end(frame('', 8)); } } };
  const bye = () => { open = false; if (code && rooms.get(code) === me) rooms.delete(code); peer?.end(); peer = null; };
  const text = t => {
    if (peer) return peer.pass(t); let m; try { m = JSON.parse(t); } catch { return me.end(); } const c = typeof m.code === 'string' && /^[A-Z0-9]{6}$/.test(m.code) ? m.code : null; if (code || !c) return;
    if (m.k === 'create') { if (rooms.has(c)) return me.say({ k: 'err', why: 'taken' }); code = c; rooms.set(c, me); me.say({ k: 'room', urls: urls() }); }
    else if (m.k === 'join') { const h = rooms.get(c); if (!h) return me.say({ k: 'err', why: 'none' }); rooms.delete(c); code = c; h.pair(me); me.pair(h); }
  };
  s.on('data', d => {
    buf = Buffer.concat([buf, d]); while (buf.length >= 2) { const op = buf[0] & 15, fin = buf[0] & 128, masked = buf[1] & 128; let n = buf[1] & 127, o = 2; if (n === 126) { if (buf.length < 4) return; n = buf.readUInt16BE(2); o = 4; } else if (n === 127) return s.destroy(); if (!masked) return s.destroy(); if (buf.length < o + 4 + n) return;
      const k = buf.subarray(o, o + 4), body = Buffer.from(buf.subarray(o + 4, o + 4 + n)); for (let i = 0; i < n; i++) body[i] ^= k[i & 3]; buf = buf.subarray(o + 4 + n); if (op === 8) { me.end(); return bye(); } if (op === 9) { s.write(frame(body, 10)); continue; } if (op > 2) continue; parts.push(body); if (parts.reduce((a, b) => a + b.length, 0) > MAX) return s.destroy(); if (fin) { const t = Buffer.concat(parts).toString('utf8'); parts = []; text(t); } }
  }); s.on('close', bye); s.on('error', bye);
});
server.on('error', e => { console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is already in use. Close the other game window, or give another port number.` : e.message); process.exit(1); });
server.listen(PORT, LAN ? '0.0.0.0' : '127.0.0.1', async () => { const url = `http://localhost:${PORT}/`; console.log('Playing at ' + url + '  (Ctrl+C to stop)'); if (LAN) console.log('Other computers on your network can open:\n  ' + (urls().join('\n  ') || 'no network found')); if (OPEN) (await import('node:child_process')).exec(process.platform === 'win32' ? `start "" "${url}"` : process.platform === 'darwin' ? `open ${url}` : `xdg-open ${url}`); });
