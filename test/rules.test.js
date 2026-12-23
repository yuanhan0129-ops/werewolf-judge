import test from 'node:test';
import assert from 'node:assert/strict';
import { judge } from './referee.js';
import { Game } from '../game.js';
import { Brain } from '../brain.js';

test('獨立裁判重算 1500 局，規則結果完全一致', () => {
  const seen = new Set();
  for (let s = 1; s <= 1500; s++) { const r = judge(s); assert.deepEqual(r.bugs, [], `seed ${s}`); r.seen.forEach((x) => seen.add(x)); }
  for (const x of ['同守同救', '同刀同毒', '自救', '競選自爆', '再次平票', '白痴翻牌', '獵人開槍', '獵人被毒', '退水', '移交警徽', '撕警徽', '同時滿足勝利條件']) assert.ok(seen.has(x), '沒有測到 ' + x);
});
const make = (roles) => { const g = new Game(() => 0.5); roles.forEach((_, i) => g.join('p' + i)); g.start(); g.players.forEach((p, i) => (p.role = roles[i])); g.day = 1; return g; };
test('競選時自爆：先公布昨夜死訊，再判斷勝負', () => {
  const g = make(['wolf', 'seer', 'villager', 'villager', 'villager', 'villager']); g.settings.win = 'side';
  g.signups = [g.players[0].id]; g.withdrawn = []; g.pendingDeaths = [[g.players[1].id, 'wolf']];
  g.startSpeech(g.signups, 'sheriff'); g.explode(g.players[0].id);
  assert.match(g.phase.text, /本局沒有警長/);
  g.advance(); assert.match(g.phase.text, /2號玩家死亡/); assert.equal(g.winner, null);
  g.advance(); assert.equal(g.winner, 'wolf'); // 狼刀發生在自爆之前
});
test('翻牌的白痴不會說要投票，也不會被電腦懷疑或下毒', () => {
  const g = make(['idiot', 'witch', 'wolf', 'wolf', 'villager', 'seer']), idiot = g.players[0];
  Object.assign(idiot, { revealed: true, canVote: false });
  g.statements = [{ day: 1, by: g.players[2].id, target: idiot.id, kind: 'bad' }];
  for (let i = 0; i < 60; i++) {
    g.startSpeech([idiot.id], 'day');
    assert.doesNotMatch(new Brain().speak(g.playerView(idiot.id)).say, /想投|跟著投|歸票|把票放|我會選/);
    const v = g.playerView(g.players[1].id), ids = g.players.map((p) => p.id);
    assert.notEqual(new Brain().target(v, ids).id, idiot.id);
    assert.notEqual(new Brain().decide(v, { type: 'poison', targets: ids }).target, idiot.id);
  }
});
