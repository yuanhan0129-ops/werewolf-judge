import test from 'node:test';
import assert from 'node:assert/strict';
import { Game, PRESETS } from '../game.js';

const seeded = (s) => () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
function setup(roles, settings = {}) {
  const g = new Game(seeded(7));
  roles.forEach((_, i) => g.join('p' + (i + 1)));
  g.customRoles = true;
  g.roles = Object.fromEntries(Object.keys(PRESETS[6]).map((r) => [r, roles.filter((x) => x === r).length]));
  Object.assign(g.settings, { sheriff: false, win: 'side' }, settings);
  g.start();
  g.players.forEach((p, i) => (p.role = roles[i]));
  g.players.forEach((p) => g.act(p.id, { type: 'ack' }));
  return g;
}
const id = (g, seat) => (seat ? g.players[seat - 1].id : null);
const by = (g, role) => g.players.filter((p) => p.role === role && p.alive);
const until = (g, f) => { for (let i = 0; i < 200 && !f(g.phase); i++) g.advance(true); assert.ok(f(g.phase), 'phase 未到達，停在 ' + g.phase.name); };
const open = (g, role) => until(g, (p) => p.name === 'night' && p.sub === 'open' && p.role === role);
function night(g, { guard, kill, save, poison, check } = {}) {
  if (g.roles.guard) { open(g, 'guard'); for (const p of by(g, 'guard')) g.act(p.id, { type: 'guard', target: id(g, guard) }); }
  open(g, 'wolf'); if (kill) for (const p of by(g, 'wolf')) g.act(p.id, { type: 'wolf', target: id(g, kill) });
  open(g, 'witch');
  const w = by(g, 'witch')[0];
  if (w) g.act(w.id, save ? { type: 'save' } : { type: 'poison', target: id(g, poison) });
  open(g, 'seer');
  const s = by(g, 'seer')[0];
  if (s && check) { g.act(s.id, { type: 'check', target: id(g, check) }); g.act(s.id, { type: 'checked' }); }
  until(g, (p) => p.name === 'notice');
}
const vote = (g, map) => { until(g, (p) => p.name === 'vote'); const v = [...g.phase.voters]; for (const x of v) g.act(x, { type: 'vote', target: id(g, map[g.p(x).seat]) }); };
const nine = ['wolf', 'wolf', 'wolf', 'villager', 'villager', 'villager', 'seer', 'witch', 'hunter'];

test('狼刀致死、解藥救人', () => {
  let g = setup(nine); night(g, { kill: 4 }); g.advance(); assert.equal(g.p(id(g, 4)).alive, false);
  g = setup(nine); night(g, { kill: 4, save: true }); g.advance(); assert.equal(g.alive().length, 9); assert.equal(g.potions.heal, false);
});
test('同守同救依規則死亡或存活', () => {
  const r = [...nine.slice(0, 8), 'guard'];
  for (const [rule, alive] of [[true, false], [false, true]]) {
    const g = setup(r, { guardSaveDies: rule }); night(g, { guard: 4, kill: 4, save: true }); g.advance();
    assert.equal(g.p(id(g, 4)).alive, alive);
  }
});
test('守衛不能連守', () => {
  const g = setup([...nine.slice(0, 8), 'guard']); night(g, { guard: 4, kill: 4 }); open(g, 'guard');
  assert.throws(() => g.act(id(g, 9), { type: 'guard', target: id(g, 4) }));
});
test('女巫自救規則', () => {
  for (const [rule, ok] of [['never', false], ['first', true]]) {
    const g = setup(nine, { selfSave: rule }); open(g, 'wolf');
    for (const p of by(g, 'wolf')) g.act(p.id, { type: 'wolf', target: id(g, 8) });
    open(g, 'witch'); assert.equal(!!g.actionFor(g.p(id(g, 8))).save, ok);
    if (!ok) assert.throws(() => g.act(id(g, 8), { type: 'save' }));
  }
});
test('獵人被刀可開槍，被毒不行', () => {
  let g = setup(nine); night(g, { kill: 9 }); until(g, (p) => p.name === 'skill');
  g.act(id(g, 9), { type: 'shoot', target: id(g, 1) }); assert.equal(g.p(id(g, 1)).alive, false);
  g = setup(nine); night(g, { kill: 4, poison: 9 }); until(g, (p) => p.name === 'skill' && p.id === id(g, 9));
  assert.equal(g.actionFor(g.p(id(g, 9))).type, 'skillAck');
});
test('白痴翻牌免死並失去投票權', () => {
  const g = setup([...nine.slice(0, 8), 'idiot']); night(g);
  vote(g, Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8, 9].map((s) => [s, 9])));
  const p = g.p(id(g, 9)); assert.ok(p.alive && !p.canVote && p.revealed);
});
test('平票 PK，再平則無人出局', () => {
  const g = setup(nine); night(g);
  vote(g, { 1: 4, 2: 4, 3: 5, 4: 5 }); until(g, (p) => p.name === 'speech'); assert.equal(g.phase.kind, 'day_pk');
  vote(g, { 1: 4, 2: 5 }); assert.equal(g.alive().length, 9); until(g, (p) => p.name === 'night'); assert.equal(g.day, 2);
});
test('警長 1.5 票、上警者不能投警長票', () => {
  const g = setup(nine, { sheriff: true }); night(g); until(g, (p) => p.name === 'signup');
  g.players.forEach((p) => g.act(p.id, { type: 'signup', target: p.seat <= 2 ? 'yes' : 'no' }));
  until(g, (p) => p.name === 'vote'); assert.equal(g.phase.voters.length, 7);
  vote(g, Object.fromEntries([3, 4, 5, 6, 7, 8, 9].map((s) => [s, 1]))); assert.equal(g.sheriff, id(g, 1));
  g.advance(); until(g, (p) => p.name === 'speech'); assert.equal(g.phase.order.at(-1), id(g, 1));
  vote(g, { 1: 5, 2: 6 }); assert.equal(g.lastVote.rows[0].n, 1.5); assert.equal(g.p(id(g, 5)).alive, false);
});
test('自爆直接入夜；競選中自爆仍會公布死訊', () => {
  let g = setup(nine); night(g); until(g, (p) => p.name === 'speech');
  assert.throws(() => g.act(id(g, 4), { type: 'explode' }));
  g.act(id(g, 1), { type: 'explode' }); until(g, (p) => p.name === 'night'); assert.equal(g.day, 2);
  g = setup(nine, { sheriff: true }); night(g, { kill: 4 }); until(g, (p) => p.name === 'signup');
  g.players.forEach((p) => g.act(p.id, { type: 'signup', target: p.seat <= 2 ? 'yes' : 'no' }));
  until(g, (p) => p.name === 'speech'); g.act(id(g, 1), { type: 'explode' });
  until(g, (p) => p.name === 'night'); assert.equal(g.p(id(g, 4)).alive, false); assert.equal(g.sheriff, null);
});
test('屠邊與屠城', () => {
  const r = ['wolf', 'wolf', 'villager', 'seer', 'witch', 'hunter'];
  let g = setup(r, { win: 'side' }); night(g, { kill: 3 }); g.advance(); g.advance(); assert.equal(g.winner, 'wolf');
  g = setup(r, { win: 'all' }); night(g, { kill: 3 }); g.advance(); g.advance(); assert.equal(g.winner, null);
});
test('公開畫面與他人畫面不洩漏身分', () => {
  const g = setup(nine); open(g, 'wolf');
  g.act(id(g, 1), { type: 'wolf', target: id(g, 4) });
  assert.ok(g.hostView().players.every((p) => p.role === null));
  assert.equal(g.hostView().phase.remaining, undefined);
  const v = g.playerView(id(g, 5)); assert.equal(v.action, null); assert.deepEqual(v.me.mates, []);
  assert.ok(!JSON.stringify(v).includes('picks')); assert.ok(!JSON.stringify(g.hostView()).includes('token'));
});
test('暫停會凍結時間', () => {
  const g = setup(nine); g.tick(0); g.pause(true); const ph = g.phase; g.tick(1e7); assert.equal(g.phase, ph);
});
test('隨機玩 1500 局都能正常結束', () => {
  for (let s = 1; s <= 1500; s++) {
    const rng = seeded(s * 7919), g = new Game(rng), n = 6 + (s % 7);
    for (let i = 0; i < n; i++) g.join('p' + i);
    if (s % 3 === 0) { g.setRole('guard', 1); g.setRole('villager', g.roles.villager - 1); }
    g.setRule('sheriff', s % 2 === 0); g.start();
    let real = 0, k = 0;
    while (!g.winner && k++ < 6000) {
      for (const p of g.players) {
        if (rng() < 0.01 && g.phase.name === 'speech' && p.alive && p.role === 'wolf') g.act(p.id, { type: 'explode' });
        const a = g.actionFor(p); if (!a || rng() < 0.1) continue;
        const any = (l) => l[Math.floor(rng() * l.length)];
        if (a.ui === 'pick') { if (a.save && rng() < 0.5) g.act(p.id, { type: 'save' }); else g.act(p.id, { type: a.type, target: a.targets.length && (!a.skip || rng() < 0.9) ? any(a.targets) : null }); }
        else g.act(p.id, { type: a.type, target: a.choices ? any(a.choices)[0] : null });
        g.players.forEach((x) => g.playerView(x.id));
      }
      g.tick((real += 5000));
    }
    assert.ok(g.winner, `seed ${s} 未結束，停在 ${g.phase.name}`);
  }
});

test('預設值：女巫不可自救、8 人 3 狼 3 神 2 民', () => {
  const g = new Game(); for (let i = 0; i < 8; i++) g.join('p' + i);
  assert.equal(g.settings.selfSave, 'never'); assert.equal(g.configError(), null);
  assert.deepEqual([g.roles.wolf, g.roles.villager, g.settings.win, g.settings.sheriff], [3, 2, 'all', false]);
});
test('先改其他規則，勝利條件與警長仍依人數切換；手動改過的不變', () => {
  const g = new Game(); g.setRule('speech', 120);
  for (let i = 0; i < 9; i++) g.join('p' + i);
  assert.equal(g.settings.win, 'side'); assert.equal(g.settings.sheriff, true); assert.equal(g.settings.speech, 120);
  g.setRule('sheriff', false); g.join('x'); assert.equal(g.settings.sheriff, false);
});
test('第四神職可換守衛且隨人數保留', () => {
  const g = new Game(); for (let i = 0; i < 11; i++) g.join('p' + i);
  g.setFourth('guard'); g.join('x'); assert.equal(g.roles.guard, 1); assert.equal(g.roles.idiot, 0); assert.equal(g.settings.speech, 60); assert.equal(g.configError(), null);
});

test('狼人不能空刀，沒選會持續等待；可以自刀；主持可強制跳過', () => {
  const g = setup(nine); open(g, 'wolf');
  for (const type of ['wolf', 'wolfSelect']) assert.throws(() => g.act(id(g, 1), { type, target: null }));
  let real = 0; g.tick(0);
  for (let i = 0; i < 100; i++) g.tick((real += 10000));
  assert.equal(g.phase.role, 'wolf'); assert.equal(g.phase.sub, 'open'); assert.match(g.say_.text, /盡快/);
  for (const p of by(g, 'wolf')) g.act(p.id, { type: 'wolf', target: id(g, 2) });
  assert.equal(g.night.picks[id(g, 1)].target, id(g, 2)); open(g, 'witch'); assert.equal(g.night.kill, id(g, 2));
  const h = setup(nine); open(h, 'wolf'); h.advance(true); assert.equal(h.phase.sub, 'close'); assert.equal(h.night.kill, null);
});
test('旁白只在語音出現，畫面維持簡潔', () => {
  const g = setup(nine); assert.match(g.say_.text, /天黑請閉眼。$/); assert.ok(g.say_.text.length > 6);
  night(g, { kill: 4 }); assert.equal(g.phase.text, '天亮了，請大家睜開眼睛。'); assert.ok(g.say_.text.length > g.phase.text.length);
});
