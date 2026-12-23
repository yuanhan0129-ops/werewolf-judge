// 隨機對局檢查：node test/fuzz.js <起始種子> <局數> [bots|mixed]
import { Hub } from '../hub.js';
export const seeded = (s) => () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;

export function play(seed, mode = 'bots', size = 6 + (seed % 7)) {
  const rng = seeded(seed * 7919 + 1), h = new Hub(), g = h.game;
  g.rng = seeded(seed * 104729 + 3);
  const any = (l) => l[Math.floor(rng() * l.length)];
  const bugs = new Set(), bug = (m) => bugs.add(m);
  let host; const offHost = h.attachHost((v) => (host = v));
  const humans = mode === 'mixed' ? 1 + Math.floor(rng() * 4) : 0;
  const tokens = [], views = new Map(), offs = new Map();
  for (let i = 0; i < humans; i++) tokens.push(h.player('join', { name: 'H' + i })[1].token);
  const on = (t) => offs.set(t, h.attachPlayer(t, (v) => views.set(t, v)));
  tokens.forEach(on);
  while (g.players.length < size) h.host({ cmd: 'bot' });
  if (mode === 'mixed') {
    if (rng() < 0.4) h.host({ cmd: 'fourth', role: 'guard' });
    for (const [key, vals] of Object.entries({ win: ['side', 'all'], selfSave: ['never', 'first', 'always'], sheriff: [true, false], reveal: [true, false], guardSaveDies: [true, false] })) h.host({ cmd: 'rule', key, value: any(vals) });
  }
  const [code, out] = h.host({ cmd: 'start' });
  if (code !== 200) return { bugs: ['無法開局 ' + out.error], size };
  const role = Object.fromEntries(g.players.map((p) => [p.id, p.role]));
  const stat = { fake: false, real: false };
  const audit = (v, who) => {
    if (!v || v.gone) return;
    if (/"(token|cause|picks|brains)"/.test(JSON.stringify(v))) bug('畫面含有內部欄位');
    if (v.winner) return;
    for (const p of v.players) if (p.role && !g.p(p.id).revealed) bug('提前公開身分');
    if (who && role[who] !== 'wolf' && v.me.mates.length) bug('非狼人看到同伴');
    if (v.history) bug('提前公開夜間紀錄');
  };
  let now = 0, k = 0;
  while (!g.winner && k++ < 9000) {
    const deadBefore = new Set(g.players.filter((p) => !p.alive).map((p) => p.id));
    try { h.tick((now += 1000)); } catch (e) { bug('執行錯誤 ' + e.message + ' @' + g.phase.name); break; }
    if (g.phase.name === 'vote') for (const id of Object.keys(g.phase.votes)) if (deadBefore.has(id)) bug('死人投票');
    for (const t of tokens) {
      const p = h.find(t);
      if (rng() < 0.004) { offs.get(t)?.(); offs.delete(t); } else if (!offs.has(t) && rng() < 0.1) on(t);
      if (!offs.has(t)) continue;
      const send = (d) => { const [c, o] = h.player('act', { token: t, ...d }); if (c !== 200 && d.legal) bug(`合法操作被拒 ${d.type} ${o.error}`); };
      if (rng() < 0.02) send({ type: any(['wolf', 'vote', 'save', 'check', 'badge', 'state', 'withdraw', 'nope']), target: any(g.players).id, kind: 'bad' });
      if (h.game.playerView(p.id).me.canState && rng() < 0.3) send({ type: 'state', target: any(g.players.filter((x) => x !== p)).id, kind: any(['bad', 'good', 'doubt']), legal: true });
      const a = g.paused ? null : g.actionFor(p);
      if (!a || rng() < 0.6) continue;
      if (a.ui === 'pick') send(a.save && rng() < 0.5 ? { type: 'save', legal: true } : { type: a.type, target: a.targets.length && (!a.skip || rng() < 0.9) ? any(a.targets) : null, legal: !!(a.targets.length || a.skip) });
      else send({ type: a.type, target: a.choices ? any(a.choices)[0] : null, legal: true });
      if (rng() < 0.01) send({ type: 'explode' });
    }
    if (mode === 'mixed') {
      if (rng() < 0.003) h.host({ cmd: 'pause' });
      if (g.paused && rng() < 0.3) h.host({ cmd: 'resume' });
      if (rng() < 0.004) h.host({ cmd: 'next' });
    }
    if (k % 7 === 0) { audit(host); for (const [t, v] of views) audit(v, h.find(t).id); }
    if (g.alive().length + g.players.filter((p) => !p.alive).length !== size) bug('人數錯誤');
  }
  if (!g.winner) bug(`未結束，停在 ${g.phase.name}/${g.phase.role ?? ''}`);
  // 電腦發言的一致性
  const isBot = (id) => g.p(id).bot, fakers = new Set();
  const seen = new Map();
  for (const s of g.statements.filter((x) => isBot(x.by) && x.kind !== 'doubt')) {
    if (role[s.by] === 'seer') { stat.real = true; if ((s.kind === 'bad') !== (role[s.target] === 'wolf')) bug('真預言家報錯查驗'); }
    else if (role[s.by] === 'wolf') { stat.fake = true; fakers.add(s.by); if (s.kind === 'bad' && role[s.target] === 'wolf') bug('假預言家把同伴報成狼'); } else bug('好人冒充預言家');
    const key = s.by + s.target;
    if (seen.has(key) && seen.get(key) !== s.kind) bug('同一人前後查驗矛盾');
    seen.set(key, s.kind);
  }
  if (fakers.size > 1) bug('兩個電腦狼同時假冒');
  for (const s of g.statements) if (s.by === s.target) bug('對自己表態');
  for (const r of g.votes) for (const row of r.rows) for (const by of row.by) {
    if (isBot(by) && role[by] === 'wolf' && role[row.target] === 'wolf') bug('電腦狼投同伴');
    if (isBot(by) && role[by] === 'seer' && g.p(by).notes.some((n) => n.includes(`：${g.p(row.target).seat}號是好人`) && +n.match(/第 (\d+)/)[1] <= r.day)) bug('預言家投自己驗過的好人');
  }
  offHost();
  return { bugs: [...bugs], winner: g.winner, day: g.day, minutes: g.t / 60000, size, ...stat };
}

if (process.argv[1]?.endsWith('fuzz.js')) {
  const [from, count, mode = 'bots'] = process.argv.slice(2), found = {}, by = {};
  let fake = 0; const f = { y: [0, 0], n: [0, 0] };
  for (let s = +from; s < +from + +count; s++) {
    const r = play(s, mode);
    for (const b of r.bugs) (found[b] ??= []).push(s);
    const x = (by[r.size] ??= { n: 0, good: 0, day: 0 }); x.n++; x.good += r.winner === 'good'; x.day += r.day;
    fake += r.fake; const q = f[r.fake ? 'y' : 'n']; q[0]++; q[1] += r.winner === 'good';
  }
  console.log(mode, from, '問題', Object.fromEntries(Object.entries(found).map(([b, l]) => [b, `${l.length} 局，如 ${l.slice(0, 3)}`])));
  console.log(' 好人勝率', Object.entries(by).map(([n, x]) => `${n}人${Math.round((x.good / x.n) * 100)}%`).join(' '), '假冒率', Math.round((fake / count) * 100) + '%', '有假冒時好人勝率', Math.round((f.y[1] / f.y[0]) * 100) + '%', '無', Math.round((f.n[1] / f.n[0]) * 100) + '%');
}
