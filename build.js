// 產生 GitHub Pages 用的靜態網站到 dist/
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
const out = new URL('./dist/', import.meta.url), src = (p) => new URL('./' + p, import.meta.url);
await rm(out, { recursive: true, force: true });
await mkdir(out);
for (const f of ['style.css', 'player.js', 'host.js', 'shared.js', 'net.js', 'p2p.js', 'relay.js']) await cp(src('public/' + f), new URL(f, out));
for (const f of ['hub.js', 'game.js', 'brain.js']) await cp(src(f), new URL(f, out));
for (const [a, b] of [['gsap/dist/gsap.min.js', 'gsap.js'], ['nosleep.js/dist/NoSleep.min.js', 'nosleep.js'], ['qrcode-generator/dist/qrcode.js', 'qrcode.js'], ['peerjs/dist/peerjs.min.js', 'peerjs.js']]) await cp(src('node_modules/' + a), new URL(b, out));
for (const f of ['index.html', 'host.html']) {
  const html = await readFile(src('public/' + f), 'utf8');
  await writeFile(new URL(f, out), html.replace('<meta charset="utf-8">', '<meta charset="utf-8"><meta name="p2p" content="1">').replace('<script src="gsap.js">', '<script src="peerjs.js"></script><script src="gsap.js">'));
}
await writeFile(new URL('.nojekyll', out), '');
console.log('已產生 dist/');
