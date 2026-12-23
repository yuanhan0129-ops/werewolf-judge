import test from 'node:test';
import assert from 'node:assert/strict';
import { listen, dialRelay } from '../public/relay.js';

// 假的 MQTT 服務：記錄經過的內容，並把封包拆開傳送
const wire = [], subs = [];
class FakeWS {
  constructor() { this.readyState = 0; setTimeout(() => { this.readyState = 1; this.onopen(); }, 1); }
  reply(bytes) { const u = Uint8Array.from(bytes), k = Math.min(3, u.length); for (const part of [u.slice(0, k), u.slice(k)]) if (part.length) setTimeout(() => this.onmessage?.({ data: part.buffer }), 1); }
  send(u) {
    const type = u[0] >> 4; let at = 1; while (u[at++] & 128);
    const body = u.slice(at), text = (o) => new TextDecoder().decode(body.slice(o + 2, o + 2 + (body[o] << 8) + body[o + 1]));
    if (type === 1) this.reply([0x20, 2, 0, 0]);
    if (type === 8) { subs.push([text(2), this]); this.reply([0x90, 3, 0, 1, 0]); }
    if (type === 3) { const topic = text(0); wire.push(new TextDecoder().decode(body)); for (const [t, ws] of subs) if (t === topic && ws.readyState === 1) ws.reply(u); }
  }
  close() { if (this.readyState !== 3) { this.readyState = 3; this.onclose?.(); } }
}
const until = async (f) => { for (let i = 0; i < 300 && !f(); i++) await new Promise((r) => setTimeout(r, 10)); assert.ok(f()); };

test('中繼：可雙向傳送、維持順序、內容加密、房號不同連不到', async () => {
  globalThis.WebSocket = FakeWS;
  const got = [], back = []; let server;
  const hosts = await listen('ABC234', (c) => { server = c; c.on('data', (m) => { got.push(m.n); c.send({ n: m.n, role: '預言家' + '長'.repeat(200) }); }); }, ['a']);
  const c = dialRelay('ABC234', ['a']), stranger = dialRelay('ZZZ999', ['a']);
  c.on('data', (m) => back.push(m.n));
  await until(() => c.open);
  for (let n = 0; n < 30; n++) c.send({ n, secret: 'token-123' });
  await until(() => back.length === 30);
  assert.deepEqual(got, [...Array(30).keys()]); assert.deepEqual(back, got);
  assert.ok(!wire.some((w) => /預言家|secret|token-123|ABC234/.test(w)));
  assert.equal(stranger.open, false);
  let closed = false; c.on('close', () => (closed = true));
  server.close(); await until(() => closed);
  stranger.abort(); hosts.forEach((h) => h.close());
});
