import test from 'node:test';
import assert from 'node:assert/strict';
import { Hub } from '../hub.js';
const seeded = (s) => () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
function run(seed, n, setup = () => {}) {
  const h = new Hub(); h.game.rng = seeded(seed); h.attachHost(() => {});
  for (let i = 0; i < n; i++) h.host({ cmd: 'bot' });
  setup(h);
  const [code, out] = h.host({ cmd: 'start' }); assert.equal(code, 200, out.error);
  return h;
}
test('全電腦對局都能結束，雙方都會贏，且不會空刀', () => {
  const wins = { good: 0, wolf: 0 };
  for (let s = 1; s <= 280; s++) {
    const h = run(s * 7919, 6 + (s % 7), (x) => { if (s % 2) x.host({ cmd: 'fourth', role: 'guard' }); });
    let now = 0, k = 0;
    while (!h.game.winner && k++ < 8000) h.tick((now += 1000));
    assert.ok(h.game.winner, `seed ${s} 停在 ${h.game.phase.name}`);
    assert.ok(h.game.history.every((x) => !x.text.includes('未選擇')));
    wins[h.game.winner]++;
  }
  console.log('勝場', wins);
  assert.ok(wins.good > 56 && wins.wolf > 56, '任一方勝率不應低於兩成');
});
test('電腦狼會等真人狼決定並跟隨，改選也會跟上', () => {
  const h = run(5, 5, (x) => x.player('join', { name: '真人' }));
  const g = h.game, me = g.players[5];
  const w = g.players.find((p) => p.role === 'wolf' && p !== me);
  if (me.role !== 'wolf') { const o = g.players.find((p) => p.role === 'wolf' && p !== w); [me.role, o.role] = [o.role, me.role]; }
  g.startNight(); g.advance(true);
  while (g.phase.role !== 'wolf') g.advance(true);
  let now = 0; const go = (n) => { for (let i = 0; i < n; i++) h.tick((now += 1000)); };
  go(20); assert.equal(g.night.picks[w.id], undefined);
  const prey = g.players.filter((p) => p.role !== 'wolf');
  g.act(me.id, { type: 'wolf', target: prey[0].id }); go(6);
  assert.equal(g.night.picks[w.id].target, prey[0].id);
});
test('補到 6 人、電腦可移除、滿 12 人停止', () => {
  const h = new Hub(); h.player('join', { name: '阿哲' }); h.host({ cmd: 'fill' });
  assert.equal(h.game.players.length, 6); assert.equal(new Set(h.game.players.map((p) => p.name)).size, 6);
  h.host({ cmd: 'kick', id: h.game.players[5].id }); assert.equal(h.game.players.length, 5);
  for (let i = 0; i < 9; i++) h.host({ cmd: 'bot' }); assert.equal(h.game.players.length, 12);
});
test('電腦發言內容多樣，且不會出現壞句', () => {
  let total = 0, repeat = 0;
  for (let s = 1; s <= 40; s++) {
    const h = run(s * 31, 6 + (s % 7)), lines = [];
    const speak = h.game.speakLine.bind(h.game);
    h.game.speakLine = (id, text) => { lines.push(text.replace(/\d+/g, '#')); assert.doesNotMatch(text, /undefined|null|NaN/); assert.ok(text.length <= 50, text); speak(id, text); };
    let now = 0; while (!h.game.winner) h.tick((now += 1000));
    total += lines.length; repeat += lines.length - new Set(lines).size;
  }
  assert.ok(repeat / total < 0.15, `重複 ${repeat}/${total}`);
});
