import http from 'node:http';
import os from 'node:os';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Hub } from './hub.js';

const PORT = Number(process.env.PORT) || 3000;
const HOST_KEY = randomUUID().slice(0, 8);
const dir = fileURLToPath(new URL('.', import.meta.url));
const FILES = {
  '/': 'public/index.html', '/index.html': 'public/index.html', '/host': 'public/host.html', '/host.html': 'public/host.html',
  '/style.css': 'public/style.css', '/player.js': 'public/player.js', '/host.js': 'public/host.js',
  '/shared.js': 'public/shared.js', '/net.js': 'public/net.js',
  '/gsap.js': 'node_modules/gsap/dist/gsap.min.js', '/nosleep.js': 'node_modules/nosleep.js/dist/NoSleep.min.js',
  '/qrcode.js': 'node_modules/qrcode-generator/dist/qrcode.js',
};
const MIME = { html: 'text/html', css: 'text/css', js: 'text/javascript' };

function lanIP() {
  const all = Object.entries(os.networkInterfaces()).flatMap(([name, a]) => (a || []).map((x) => ({ name, ...x })))
    .filter((x) => x.family === 'IPv4' && !x.internal && !x.address.startsWith('169.254.'));
  const score = (x) => (/^(en|eth|wlan|wi-?fi)/i.test(x.name) ? 2 : 0) + (/^(192\.168|10|172\.(1[6-9]|2\d|3[01]))\./.test(x.address) ? 1 : 0);
  return all.sort((a, b) => score(b) - score(a))[0]?.address || 'localhost';
}
const joinURL = () => `http://${lanIP()}:${PORT}/`;

const hub = new Hub();
const streams = new Set();
setInterval(() => hub.tick(performance.now()), 200);
setInterval(() => { for (const r of streams) r.write('event: ping\ndata: 1\n\n'); }, 4000);

async function body(req) {
  let s = '';
  for await (const c of req) { s += c; if (s.length > 4096) throw new Error('資料過大'); }
  return JSON.parse(s || '{}');
}
const json = (res, [code, data]) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(data)); };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const path = url.pathname;
  try {
    if (req.method === 'POST') {
      const b = await body(req);
      if (path === '/api/host') return json(res, b.hostKey === HOST_KEY ? hub.host(b) : [403, { error: '沒有主持權限' }]);
      return json(res, hub.player(path.replace('/api/', ''), b));
    }
    if (path === '/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      const send = (data) => res.write(`data: ${JSON.stringify(data)}\n\n`);
      const isHost = url.searchParams.get('key') === HOST_KEY;
      if (!isHost && !hub.find(url.searchParams.get('token'))) { send({ gone: true }); return res.end(); }
      const detach = isHost ? hub.attachHost(send) : hub.attachPlayer(url.searchParams.get('token'), send);
      streams.add(res);
      req.on('close', () => { streams.delete(res); detach(); });
      return;
    }
    if (path === '/api/info') return json(res, [200, { url: joinURL() }]);
    if (FILES[path] === 'public/host.html' && url.searchParams.get('key') !== HOST_KEY) {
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
    if (!res.headersSent) json(res, [400, { error: e.message }]);
  }
});
server.on('error', (e) => { console.error(e.code === 'EADDRINUSE' ? `連接埠 ${PORT} 已被使用，可改用 PORT=3001 npm start` : e); process.exit(1); });
server.listen(PORT, () => {
  console.log(`\n公共螢幕（這台電腦）：http://localhost:${PORT}/host`);
  console.log(`公共螢幕（其他裝置）：${joinURL()}host?key=${HOST_KEY}`);
  console.log(`玩家加入：${joinURL()}\n`);
});
