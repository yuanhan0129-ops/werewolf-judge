import http from 'node:http';
import os from 'node:os';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import { Game } from './game.js';

const PORT = Number(process.env.PORT) || 3000;
const HOST_KEY = randomUUID().slice(0, 8);
const dir = fileURLToPath(new URL('.', import.meta.url));
const FILES = {
  '/': 'public/index.html', '/host': 'public/host.html', '/style.css': 'public/style.css',
  '/player.js': 'public/player.js', '/host.js': 'public/host.js', '/shared.js': 'public/shared.js',
  '/gsap.js': 'node_modules/gsap/dist/gsap.min.js', '/nosleep.js': 'node_modules/nosleep.js/dist/NoSleep.min.js',
};
const MIME = { html: 'text/html', css: 'text/css', js: 'text/javascript' };

function lanIP() {
  const all = Object.entries(os.networkInterfaces()).flatMap(([name, a]) => (a || []).map((x) => ({ name, ...x })))
    .filter((x) => x.family === 'IPv4' && !x.internal && !x.address.startsWith('169.254.'));
  const score = (x) => (/^(en|eth|wlan|wi-?fi)/i.test(x.name) ? 2 : 0) + (/^(192\.168|10|172\.(1[6-9]|2\d|3[01]))\./.test(x.address) ? 1 : 0);
  return all.sort((a, b) => score(b) - score(a))[0]?.address || 'localhost';
}
const joinURL = () => `http://${lanIP()}:${PORT}/`;

const game = new Game();
const hosts = new Set();
const phones = new Map(); // playerId -> Set<res>
let hostGone = 0, sentRev = -1;

const online = () => Object.fromEntries(game.players.map((p) => [p.id, !!phones.get(p.id)?.size]));
const send = (res, data) => res.write(`data: ${JSON.stringify(data)}\n\n`);
function broadcast() {
  sentRev = game.rev;
  const on = online();
  for (const r of hosts) send(r, { ...game.hostView(), online: on });
  for (const [id, set] of phones) {
    const v = game.playerView(id);
    for (const r of set) send(r, v ? { ...v, online: on } : { gone: true });
  }
}
setInterval(() => {
  // 公共螢幕斷線就沒有語音，自動暫停
  if (hosts.size) hostGone = 0;
  else if (++hostGone === 15) game.pause(true);
  game.tick(performance.now());
  if (game.rev !== sentRev) broadcast();
}, 200);
setInterval(() => { for (const r of [...hosts, ...[...phones.values()].flatMap((s) => [...s])]) r.write('event: ping\ndata: 1\n\n'); }, 4000);

async function body(req) {
  let s = '';
  for await (const c of req) { s += c; if (s.length > 4096) throw new Error('資料過大'); }
  return JSON.parse(s || '{}');
}
const json = (res, code, data) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(data)); };

function hostCommand({ cmd, id, role, n, key, value }) {
  switch (cmd) {
    case 'start': return game.start();
    case 'next': if (!game.paused) game.advance(true); return;
    case 'pause': return game.pause(true);
    case 'resume': return game.pause(false);
    case 'replay': return game.replay();
    case 'reset': game.reset(); game.autoConfig(); return;
    case 'kick': return game.leave(id);
    case 'role': return game.setRole(role, n);
    case 'rule': return game.setRule(key, value);
    case 'fourth': return game.setFourth(role);
    case 'preset': return game.usePreset();
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const path = url.pathname;
  try {
    if (req.method === 'POST') {
      const b = await body(req);
      if (path === '/api/join') { const p = game.join(b.name); json(res, 200, { token: p.token }); }
      else if (path === '/api/act') {
        const p = game.players.find((x) => x.token === b.token);
        if (!p) return json(res, 401, { error: '你不在這局遊戲中' });
        game.act(p.id, b); json(res, 200, {});
      } else if (path === '/api/host') {
        if (b.hostKey !== HOST_KEY) return json(res, 403, { error: '沒有主持權限' });
        hostCommand(b); json(res, 200, {});
      } else return json(res, 404, { error: '找不到' });
      return broadcast();
    }
    if (path === '/events') {
      const isHost = url.searchParams.get('key') === HOST_KEY;
      const p = !isHost && game.players.find((x) => x.token === url.searchParams.get('token'));
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      if (!isHost && !p) { send(res, { gone: true }); return res.end(); }
      const set = isHost ? hosts : phones.get(p.id) || phones.set(p.id, new Set()).get(p.id);
      set.add(res);
      req.on('close', () => { set.delete(res); if (!isHost && !set.size) phones.delete(p.id); broadcast(); });
      return broadcast();
    }
    if (path === '/qr.svg') {
      res.writeHead(200, { 'content-type': 'image/svg+xml', 'cache-control': 'no-store' });
      return res.end(await QRCode.toString(joinURL(), { type: 'svg', margin: 2, color: { dark: '#0b0a0c', light: '#d9d6cf' } }));
    }
    if (path === '/api/info') return json(res, 200, { url: joinURL() });
    if (path === '/host' && url.searchParams.get('key') !== HOST_KEY) {
      // 只有執行伺服器的這台電腦可以自動取得主持權限
      const ip = req.socket.remoteAddress || '';
      if (/^(::1|127\.|::ffff:127\.)/.test(ip)) { res.writeHead(302, { location: `/host?key=${HOST_KEY}` }); return res.end(); }
      res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
      return res.end('請使用終端機顯示的完整主持網址。');
    }
    const f = FILES[path];
    if (!f) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': `${MIME[f.split('.').pop()]}; charset=utf-8`, 'cache-control': 'no-cache' });
    res.end(await readFile(dir + f));
  } catch (e) {
    if (!res.headersSent) json(res, 400, { error: e.message });
  }
});
server.on('error', (e) => { console.error(e.code === 'EADDRINUSE' ? `連接埠 ${PORT} 已被使用，可改用 PORT=3001 npm start` : e); process.exit(1); });
server.listen(PORT, () => {
  console.log(`\n公共螢幕（這台電腦）：http://localhost:${PORT}/host`);
  console.log(`公共螢幕（其他裝置）：${joinURL()}host?key=${HOST_KEY}`);
  console.log(`玩家加入：${joinURL()}\n`);
});
