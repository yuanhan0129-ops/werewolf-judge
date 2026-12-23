import test from 'node:test';
import assert from 'node:assert/strict';
import { Hub } from '../hub.js';
import { Game } from '../game.js';
import { Brain } from '../brain.js';
import { seeded } from './fuzz.js';

const bots = (n, seed = 1, setup) => { const h = new Hub(); h.game.rng = seeded(seed * 7919); h.attachHost(() => {}); while (h.game.players.length < n) h.host({ cmd: 'bot' }); setup?.(h); return h; };
const finish = (h, t = { now: 0 }) => { let k = 0; while (!h.game.winner && k++ < 9000) h.tick((t.now += 1000)); assert.ok(h.game.winner, `停在 ${h.game.phase.name}`); return t; };

test('同一房間連玩多局，前一局的內容不會殘留', () => {
  for (let s = 1; s <= 15; s++) {
    const h = bots(6 + (s % 7), s), t = { now: 0 };
    for (let r = 0; r < 4; r++) {
      assert.equal(h.host({ cmd: 'start' })[0], 200);
      const g = h.game;
      assert.deepEqual([g.day, g.log.length, g.statements.length, g.votes.length, g.history.length, g.winner, g.sheriff], [0, 0, 0, 0, 0, null, null]);
      assert.ok(g.players.every((p) => p.alive && !p.revealed && !p.notes.length && p.canVote));
      if (r === 2) { for (let i = 0; i < 90; i++) h.tick((t.now += 1000)); } else finish(h, t); // 第三局中途結束
      h.host({ cmd: 'reset' });
    }
  }
});

test('各種自訂角色配置都能玩到結束', () => {
  let ran = 0;
  for (let s = 1; s <= 260; s++) {
    const r = seeded(s * 31), n = 6 + Math.floor(r() * 7);
    const h = bots(n, s, (x) => {
      const gods = ['seer', 'witch', 'hunter', 'idiot', 'guard'].map((g) => [g, r() < 0.5 ? 1 : 0]);
      const wolf = 1 + Math.floor(r() * Math.ceil(n / 2 - 1)), god = gods.reduce((a, [, k]) => a + k, 0);
      for (const [g, k] of [...gods, ['wolf', wolf], ['villager', n - wolf - god]]) x.host({ cmd: 'role', role: g, n: k });
      for (const [key, vals] of Object.entries({ win: ['side', 'all'], sheriff: [true, false], reveal: [true, false], selfSave: ['never', 'first', 'always'] })) x.host({ cmd: 'rule', key, value: vals[Math.floor(r() * vals.length)] });
    });
    if (h.host({ cmd: 'start' })[0] !== 200) continue;
    ran++; finish(h);
  }
  assert.ok(ran > 120, `只跑了 ${ran} 局`);
});

test('對調看不到的身分，電腦的決定完全不變', () => {
  let checked = 0;
  for (let s = 1; s <= 120; s++) {
    const h = bots(9, s); h.host({ cmd: 'start' });
    const g = h.game; let now = 0;
    for (let k = 0; k < 400 && !g.winner; k++) {
      h.tick((now += 1000));
      if (g.phase.name !== 'speech' && g.phase.name !== 'vote') continue;
      const me = g.alive().find((p) => p.role === 'villager'); if (!me || !g.actionFor(me)) continue;
      const hidden = g.players.filter((p) => p !== me && !p.revealed);
      const run = () => { const b = new Brain(seeded(s + 5)); b.step(g.playerView(me.id), 0); return JSON.stringify([g.playerView(me.id), b.step(g.playerView(me.id), 1e6)]); };
      const before = run(), roles = hidden.map((p) => p.role);
      hidden.forEach((p, i) => (p.role = roles[(i + 1) % roles.length]));
      const after = run(); hidden.forEach((p, i) => (p.role = roles[i]));
      assert.equal(after, before); checked++;
    }
  }
  assert.ok(checked > 300, `只檢查 ${checked} 次`);
});

test('亂七八糟的輸入不會讓主機壞掉或改變別人的狀態', () => {
  const junk = [undefined, null, 0, -1, NaN, 1e9, '', '__proto__', 'constructor', {}, [], [1], true, '😀'.repeat(50), '<img src=x onerror=alert(1)>', { toString: null }];
  const types = ['ack', 'guard', 'wolf', 'wolfSelect', 'save', 'poison', 'check', 'checked', 'signup', 'endSpeech', 'order', 'vote', 'shoot', 'skillAck', 'badge', 'explode', 'state', 'withdraw', 'swap', 'leave', ...junk];
  const cmds = ['next', 'pause', 'resume', 'replay', 'role', 'rule', 'fourth', 'kick', 'bot', 'fill', ...junk];
  for (let s = 1; s <= 25; s++) {
    const r = seeded(s * 77), any = (l) => l[Math.floor(r() * l.length)], h = bots(6, s);
    const token = h.player('join', { name: '真人' })[1].token; h.attachPlayer(token, () => {});
    h.host({ cmd: 'start' }); let now = 0;
    for (let k = 0; k < 1500 && !h.game.winner; k++) {
      h.player(any(['act', 'act', 'act', 'join', ...junk]), r() < 0.05 ? any(junk) : { token: r() < 0.9 ? token : any(junk), type: any(types), target: any(junk), kind: any(junk), name: any(junk), phase: any([undefined, h.game.phase.key, ...junk]) });
      if (r() < 0.05) h.host({ cmd: any(cmds), role: any(junk), n: any(junk), key: any(junk), value: any(junk), id: any(junk), phase: any(junk) });
      h.tick((now += 1000));
      assert.equal(h.game.players.length, 7); assert.equal(Object.prototype.polluted, undefined);
    }
  }
});

test('連送兩次同一階段的「下一步」只前進一步；每個階段編號不同', () => {
  const h = bots(6); h.host({ cmd: 'start' }); const g = h.game, seen = new Set();
  for (let i = 0; i < 200 && !g.winner; i++) {
    const phase = g.phase.key; assert.ok(!seen.has(phase)); seen.add(phase);
    h.host({ cmd: 'next', phase }); const after = g.phase.key; h.host({ cmd: 'next', phase }); assert.equal(g.phase.key, after);
  }
});

test('真人狼離線時，電腦狼會等催促後才代為決定', () => {
  const h = bots(5); h.player('join', { name: '真人' }); const g = h.game; h.host({ cmd: 'start' });
  ['wolf', 'seer', 'witch', 'villager', 'villager', 'wolf'].forEach((r, i) => (g.players[i].role = r));
  g.startNight(); let now = 0;
  while (g.phase.role !== 'wolf') h.tick((now += 1000));
  const from = now; while (g.phase.role === 'wolf' && now - from < 400000) h.tick((now += 1000));
  assert.ok(g.night.kill); assert.ok(now - from > 100000 && now - from < 200000, `${now - from}`);
});

test('名字不會切壞表情符號；重複表態不洗版', () => {
  const g = new Game(); assert.equal(g.join('一二三四五六七😀九').name, '一二三四五六七😀');
  for (let i = 0; i < 5; i++) g.join('p' + i);
  g.start(); g.day = 1; const [a, b] = g.players; g.startSpeech([a.id], 'day');
  for (let i = 0; i < 9; i++) g.act(a.id, { type: 'state', target: b.id, kind: 'doubt' });
  assert.equal(g.log.length, 1);
});
