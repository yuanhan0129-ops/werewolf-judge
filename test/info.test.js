import test from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../game.js';
import { Hub } from '../hub.js';
import { seeded } from './fuzz.js';

const make = (roles, seed = 7) => { const g = new Game(seeded(seed)); roles.forEach((_, i) => g.join('p' + i)); g.start(); g.players.forEach((p, i) => (p.role = roles[i])); g.roles = { ...g.roles, ...Object.fromEntries(['wolf', 'seer', 'witch', 'hunter', 'idiot', 'guard', 'villager'].map((r) => [r, roles.filter((x) => x === r).length])) }; return g; };
const nine = ['wolf', 'wolf', 'wolf', 'seer', 'witch', 'hunter', 'villager', 'villager', 'villager'];

test('聽夜晚的時間長短，猜不出角色是否出局（電腦與動作慢的真人都一樣）', () => {
  for (const slow of [0, 18000]) {
    const live = [], dead = [];
    for (let s = 1; s <= 250; s++) {
      const g = make(nine, s * 97), r = seeded(s * 13), witch = g.players[4];
      for (let night = 0; night < 5; night++) {
        g.enter('night', 0, { sub: 'close', steps: ['witch'], i: -1 }); g.nightNext(false);
        const from = g.phase.from, at = from + slow + r() * 6000;
        if (witch.alive) { g.t = at; g.nightDone(); live.push(g.phase.endsAt - from); } else dead.push(g.phase.endsAt - from);
        g.t = g.phase.endsAt; if (night === 2) witch.alive = false;
      }
    }
    let best = 0;
    for (let t = 5000; t < 32000; t += 200) { const x = (live.filter((v) => v < t).length / live.length + dead.filter((v) => v >= t).length / dead.length) / 2; best = Math.max(best, x, 1 - x); }
    assert.ok(best < 0.65, `準確率 ${best}`);
  }
});
test('死亡技能：不開槍與沒技能都要等滿最短時間，畫面相同', () => {
  for (const [seat, type] of [[5, 'shoot'], [6, 'skillAck']]) {
    const g = make(nine), p = g.players[seat]; g.day = 2; g.pendingDeaths = [[p.id, 'wolf']]; g.after = 'speech';
    g.announceDeaths(); g.advance(); assert.equal(g.phase.name, 'skill');
    const start = g.t; g.act(p.id, { type, target: null });
    assert.equal(g.phase.name, 'skill'); assert.equal(g.actionFor(p), null); assert.ok(g.phase.endsAt - start > 4000);
    assert.doesNotMatch(JSON.stringify(g.publicView().players), /hunter/);
    g.advance(); assert.notEqual(g.phase.name, 'skill');
  }
});
test('整局對調看不到的身分，任何人的畫面都不變', () => {
  for (let s = 1; s <= 14; s++) {
    const h = new Hub(), g = h.game; g.rng = seeded(s * 31); h.attachHost(() => {});
    for (let i = 0; i < 6 + (s % 7); i++) h.host({ cmd: 'bot' }); h.host({ cmd: 'start' });
    for (let now = 0; !g.winner; h.tick((now += 1000))) if (now % 3000 === 0) for (const v of [null, ...g.players.filter((p) => p.role !== 'wolf')]) {
      if (v?.role === 'seer' && g.phase.role === 'seer') continue; // 查驗結果本來就會不同
      const hid = g.players.filter((p) => p !== v && !p.revealed), roles = hid.map((p) => p.role), view = () => JSON.stringify(v ? g.playerView(v.id) : g.hostView());
      const a = view(); hid.forEach((p, i) => (p.role = roles[(i + 1) % roles.length])); const b = view(); hid.forEach((p, i) => (p.role = roles[i]));
      assert.equal(b, a);
    }
  }
});
test('警長競選的各種結果', () => {
  const run = (up, { quit = [], votes = {}, pk = {} } = {}) => {
    const g = make(nine); g.settings.sheriff = true; g.day = 1; g.startSignup(); const id = (n) => g.players[n - 1].id;
    g.players.forEach((p) => g.act(p.id, { type: 'signup', target: up.includes(p.seat) ? 'yes' : 'no' }));
    for (let k = 0; k < 60 && !g.sheriff && !/沒有警長/.test(g.phase.text || ''); k++) {
      if (g.phase.name === 'speech' && g.phase.kind === 'sheriff' && quit.length) { g.act(id(quit.shift()), { type: 'withdraw' }); continue; }
      if (g.phase.name === 'vote') { const m = g.phase.kind === 'sheriff' ? votes : pk; assert.ok(!g.phase.voters.some((v) => up.includes(g.p(v).seat))); for (const v of [...g.phase.voters]) g.act(v, { type: 'vote', target: m[g.p(v).seat] ? id(m[g.p(v).seat]) : null }); continue; }
      g.advance();
    }
    return g.sheriff ? g.p(g.sheriff).seat : null;
  };
  assert.equal(run([]), null);
  assert.equal(run([4]), 4);
  assert.equal(run([1, 2, 3, 4, 5, 6, 7, 8, 9]), null);
  assert.equal(run([1, 2], { quit: [1] }), 2);
  assert.equal(run([1, 2], { quit: [1, 2] }), null);
  assert.equal(run([1, 2]), null); // 全員棄票
  assert.equal(run([1, 2], { votes: { 3: 1, 4: 2 }, pk: { 5: 2 } }), 2);
  assert.equal(run([1, 2], { votes: { 3: 1, 4: 2 }, pk: { 3: 1, 4: 2 } }), null);
  assert.equal(run([1, 2, 3], { quit: [1], votes: { 4: 2, 5: 3, 6: 3 } }), 3); // 退水者也不能投票
});
