import test from 'node:test';
import assert from 'node:assert/strict';
import { Hub } from '../hub.js';

test('玩家通道不能執行主持指令，且只收到自己的畫面', () => {
  const h = new Hub(); let host, mine;
  h.attachHost((v) => (host = v));
  const tokens = Array.from({ length: 6 }, (_, i) => h.player('join', { name: 'p' + i })[1].token);
  assert.equal(h.player('host', { cmd: 'start' })[0], 404);
  assert.equal(h.player('act', { token: 'x', type: 'ack' })[0], 401);
  const off = h.attachPlayer(tokens[0], (v) => (mine = v));
  assert.equal(h.host({ cmd: 'start' })[0], 200);
  assert.ok(mine.me.role); assert.ok(mine.players.every((p) => p.role === null));
  assert.ok(!JSON.stringify([host, mine]).includes(tokens[1]));
  assert.equal(host.online[mine.me.id], true); off(); assert.equal(host.online[mine.me.id], false);
});
test('公共螢幕離線會自動暫停；電腦睡眠不會跳過時間', () => {
  const h = new Hub(); const off = h.attachHost(() => {});
  for (let i = 0; i < 6; i++) h.player('join', { name: 'p' + i });
  h.host({ cmd: 'start' }); h.host({ cmd: 'next' }); h.tick(0);
  const t = h.game.t; h.tick(3600000); assert.ok(h.game.t - t <= 2000);
  off(); h.tick(3602000); h.tick(3604000); assert.equal(h.game.paused, true);
});
test('無效 token 收到 gone', () => { let v; new Hub().attachPlayer('x', (d) => (v = d)); assert.deepEqual(v, { gone: true }); });
