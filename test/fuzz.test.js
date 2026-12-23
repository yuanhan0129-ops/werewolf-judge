import test from 'node:test';
import assert from 'node:assert/strict';
import { play } from './fuzz.js';
import { Hub } from '../hub.js';
import { Brain } from '../brain.js';

for (const mode of ['bots', 'mixed']) test(`隨機對局無異常：${mode}`, () => {
  for (let s = 1; s <= 120; s++) { const r = play(s, mode); assert.deepEqual(r.bugs, [], `seed ${s}`); }
});
test('假冒預言家的比例適中', () => {
  let fake = 0; for (let s = 1; s <= 200; s++) fake += play(s).fake;
  assert.ok(fake > 25 && fake < 90, `${fake}/200`);
});
function game() {
  const h = new Hub(), g = h.game; h.attachHost(() => {});
  const token = h.player('join', { name: '真人' })[1].token; h.host({ cmd: 'fill' }); h.host({ cmd: 'start' });
  ['seer', 'wolf', 'wolf', 'witch', 'villager', 'villager'].forEach((r, i) => (g.players[i].role = r));
  g.day = 1; return { h, g, token, id: (n) => g.players[n - 1].id };
}
test('真人可報查驗，電腦會跟著投；非自己發言時不能表態', () => {
  const { h, g, token, id } = game();
  g.startSpeech([id(2), id(1)], 'day');
  assert.equal(h.player('act', { token, type: 'state', target: id(3), kind: 'bad' })[0], 400);
  g.nextSpeaker();
  assert.equal(h.player('act', { token, type: 'state', target: id(3), kind: 'bad' })[0], 200);
  assert.equal(g.phase.name, 'speech'); assert.match(g.phase.line, /3號是狼人/);
  for (const [t, k] of [[id(1), 'bad'], [id(4), 'x'], ['no', 'bad']]) assert.equal(h.player('act', { token, type: 'state', target: t, kind: k })[0], 400);
  g.pause(true); assert.equal(g.playerView(id(1)).me.canState, false); g.pause(false);
  const b = new Brain(); assert.equal(b.target(g.playerView(id(5)), g.players.map((p) => p.id)).id, id(3));
});
test('被誣指為狼的好人不相信對方，並改投他', () => {
  const { g, id } = game(); g.startSpeech([id(2)], 'day'); g.state(id(2), id(5), 'bad');
  const b = new Brain(), v = g.playerView(id(5));
  assert.equal(b.trust(v, id(2)), -100); assert.equal(b.target(v, g.players.map((p) => p.id)).id, id(2));
});
test('狼人可以連續兩晚選同一人', () => {
  const { g, id } = game(); g.startNight();
  for (let night = 1; night <= 2; night++) {
    while (g.phase.role !== 'wolf' || g.phase.sub !== 'open') g.advance(true);
    for (const w of [2, 3]) g.act(id(w), { type: 'wolf', target: id(5) });
    if (night === 1) { while (g.phase.role !== 'witch') g.advance(true); g.act(id(4), { type: 'save' }); g.startNight(); }
  }
  assert.equal(g.night.picks[id(2)].target, id(5));
});
