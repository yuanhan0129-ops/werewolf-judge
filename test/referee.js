// 獨立裁判：不看引擎的計算過程，只依玩家做過的操作重算規則結果並對照
// 用法：node test/referee.js <起始種子> <局數>
import { Game, PRESETS } from '../game.js';
import { seeded } from './fuzz.js';

const GOD = ['seer', 'witch', 'hunter', 'idiot', 'guard'];
export function judge(seed) {
  const r = seeded(seed * 6151 + 7), any = (l) => l[Math.floor(r() * l.length)], g = new Game(seeded(seed * 911 + 5));
  const n = 6 + Math.floor(r() * 7), bugs = new Set(), bug = (m) => bugs.add(m), seen = new Set();
  for (let i = 0; i < n; i++) g.join('p' + i);
  if (r() < 0.6) { // 自訂配置
    const gods = GOD.map((x) => [x, r() < 0.65 ? 1 : 0]), w = 1 + Math.floor(r() * (Math.ceil(n / 2) - 1));
    const cfg = Object.fromEntries([...gods, ['wolf', w], ['villager', n - w - gods.reduce((a, x) => a + x[1], 0)]]);
    if (cfg.villager > 0) for (const k in cfg) g.setRole(k, cfg[k]);
  } else if (r() < 0.5) g.setFourth('guard');
  for (const [k, v] of Object.entries({ win: ['side', 'all'], selfSave: ['never', 'first', 'always'], guardSaveDies: [true, false], sheriff: [true, false], reveal: [true, false] })) if (r() < 0.6) g.setRule(k, any(v));
  try { g.start(); } catch { return { bugs: [], seen, skipped: true }; }
  const S = g.settings, role = Object.fromEntries(g.players.map((p) => [p.id, p.role])), seat = Object.fromEntries(g.players.map((p) => [p.id, p.seat]));
  const ids = g.players.map((p) => p.id), wolves = ids.filter((x) => role[x] === 'wolf'), lazy = r() * 0.3, boom = r() < 0.5;
  // 裁判自己的紀錄
  const m = { alive: new Set(ids), noVote: new Set(), sheriff: null, saves: 0, poisons: 0, lastGuard: null, words: {}, due: {}, dead1: null, cause: {}, night: null, expectDead: null, prevDay: 0 };
  const over = () => {
    const c = (f) => [...m.alive].some((x) => f(role[x]));
    const wolf = c((x) => x === 'wolf'), god = c((x) => GOD.includes(x)), man = c((x) => x === 'villager');
    return { good: !wolf, wolf: S.win === 'side' ? !god || !man : !god && !man };
  };
  const kill = (id, why) => { if (!m.alive.delete(id)) bug('同一人死兩次'); m.cause[id] = why; };
  const same = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());

  const orig = {};
  const wrap = (name, before, after) => { orig[name] = g[name].bind(g); g[name] = (...a) => { const x = before?.(...a); const out = orig[name](...a); after?.(x, ...a); return out; }; };
  wrap('startNight', () => { m.night = { picks: {}, guard: null, save: false, poison: null }; });
  wrap('settleWolves', () => {
    const c = {}; for (const w of wolves) if (m.alive.has(w) && m.night.picks[w]) c[m.night.picks[w]] = (c[m.night.picks[w]] || 0) + 1;
    const top = Math.max(0, ...Object.values(c)); m.night.can = Object.keys(c).filter((k) => c[k] === top);
  }, () => { m.night.kill = g.night.kill; if (g.night.kill ? !m.night.can.includes(g.night.kill) : m.night.can.length) bug('狼刀目標不是最多人選的'); });
  wrap('dawn', () => {
    const N = m.night, dead = {};
    if (N.kill) { const both = N.guard === N.kill && N.save, one = N.guard === N.kill || N.save; if (both ? S.guardSaveDies : !one) dead[N.kill] = 'wolf'; if (both) seen.add('同守同救'); }
    if (N.poison) { if (dead[N.poison]) seen.add('同刀同毒'); dead[N.poison] = 'poison'; }
    m.expectDead = dead; m.lastGuard = N.guard;
  });
  wrap('announceDeaths', () => new Set(g.players.filter((p) => p.alive).map((p) => p.id)), (was) => {
    const got = [...was].filter((x) => !g.p(x).alive), want = Object.keys(m.expectDead).filter((x) => m.alive.has(x));
    if (!same(got, want)) bug(`夜晚死亡不符 want ${want.map((x) => seat[x])} got ${got.map((x) => seat[x])}`);
    for (const x of want) { kill(x, m.expectDead[x]); if (g.day === 1) m.due[x] = 1; }
    m.nightDead = want.sort((a, b) => seat[a] - seat[b]); m.night2 = true;
  });
  wrap('startSpeech', (order, kind) => {
    if (kind !== 'day') return;
    const from = m.sheriff ? seat[m.sheriff] : m.nightDead.length ? seat[m.nightDead[0]] : null;
    const ring = (start, step) => Array.from({ length: n }, (_, k) => ((start - 1 + step * (k + 1)) % n + n) % n + 1).map((s) => ids.find((x) => seat[x] === s)).filter((x) => m.alive.has(x));
    const ok = from == null ? ids.some((x) => ring(seat[x], 1).join() === order.join()) : [ring(from, 1), ...(m.sheriff ? [ring(from, -1)] : [])].some((x) => x.join() === order.join());
    if (!ok) bug('發言順序錯誤');
    if (m.sheriff && order.at(-1) !== m.sheriff) bug('警長沒有最後發言');
  });
  wrap('endVote', () => {
    const { kind, candidates, votes, voters } = g.phase, day = kind.startsWith('day');
    let may = ids.filter((x) => (day ? m.alive.has(x) && !m.noVote.has(x) : !g.signups.includes(x)));
    if (kind === 'day_pk') may = may.filter((x) => !candidates.includes(x));
    if (!same(may, voters)) bug('可投票的人不對 ' + kind);
    const c = {}; for (const x of may) if (votes[x]) c[votes[x]] = (c[votes[x]] || 0) + (day && x === m.sheriff ? 1.5 : 1);
    const top = Math.max(0, ...Object.values(c)), best = Object.keys(c).filter((k) => c[k] === top);
    return { kind, day, best, before: g.sheriff };
  }, ({ kind, day, best, before }) => {
    const text = g.phase.text || '';
    if (best.length === 1 && day) {
      const x = best[0];
      if (role[x] === 'idiot' && !m.noVote.has(x)) { seen.add('白痴翻牌'); m.noVote.add(x); if (!g.p(x).alive || g.p(x).canVote) bug('白痴翻牌結果錯誤'); }
      else { kill(x, 'vote'); m.due[x] = 1; if (g.p(x).alive) bug('最高票沒有出局'); }
    } else if (best.length === 1) { m.sheriff = best[0]; if (g.sheriff !== best[0]) bug('警長當選人錯誤'); }
    else if (best.length > 1 && !kind.endsWith('_pk')) { seen.add('平票'); if (!text.includes('再次發言')) bug('平票沒有進入 PK'); }
    else { seen.add(best.length ? '再次平票' : '全員棄票'); if (!/沒有人被放逐|沒有警長/.test(text)) bug('應無人出局'); if (g.sheriff !== before) bug('不該產生警長'); }
  });
  wrap('electSheriff', null, (_, id) => { m.sheriff = id; });
  wrap('passBadge', (t) => { if (t && (!m.alive.has(t) || m.noVote.has(t))) bug('警徽交給不合資格的人'); m.sheriff = t; seen.add(t ? '移交警徽' : '撕警徽'); });
  wrap('shoot', (id, t) => { if (!['wolf', 'vote'].includes(m.cause[id]) || role[id] !== 'hunter') bug('不該能開槍'); if (!m.alive.has(t)) bug('開槍打到死人'); kill(t, 'shot'); seen.add('獵人開槍'); });
  wrap('explode', (id) => { const p = g.phase; if (p.name === 'speech' && m.alive.has(id) && role[id] === 'wolf') { m.boom = { election: p.kind.startsWith('sheriff'), had: m.expectDead?.[id] }; if (m.boom.election) { seen.add('競選自爆'); if (m.boom.had) delete m.expectDead[id]; } else seen.add('自爆'); kill(id, 'explode'); } });
  wrap('checkWin', () => { m.checked = over(); }, (_, first) => { const o = m.checked; const want = o.good && o.wolf ? first : o.good ? 'good' : o.wolf ? 'wolf' : null; if (g.winner !== want) bug(`勝負不符 want ${want} got ${g.winner}`); if (o.good && o.wolf) seen.add('同時滿足勝利條件'); });

  let last = 0;
  const enter = () => {
    const p = g.phase; if (p.key === last) return; last = p.key;
    if (['speech', 'vote', 'order', 'skill', 'badge', 'words', 'signup'].includes(p.name) || (p.name === 'night' && p.sub === 'intro')) {
      const o = over(); if ((o.good || o.wolf) && !g.winner && !(g.pendingDeaths.length)) bug(`已分出勝負卻繼續到 ${p.name}`);
      if (!same(m.alive, g.alive().map((x) => x.id))) bug('存活名單不符 ' + p.name);
      if (g.sheriff !== m.sheriff) bug('警長不符');
    }
    if (['order', 'vote'].includes(p.name) || (p.name === 'speech' && p.kind.startsWith('day')) || (p.name === 'night' && p.sub === 'intro')) if (m.sheriff && !m.alive.has(m.sheriff)) bug('警長已出局但警徽未處理 ' + p.name);
    if (p.name === 'words') { if (!m.due[p.id]) bug('不該有遺言'); m.words[p.id] = (m.words[p.id] || 0) + 1; if (m.words[p.id] > 1) bug('遺言重複'); }
    if (p.name === 'speech' && p.kind.startsWith('day') && !m.alive.has(p.id)) bug('死人發言');
    if (p.name === 'night' && p.sub === 'intro') for (const x in m.due) if (!m.words[x]) bug('少了遺言');
    if (p.name === 'skill') { const a = g.actionFor(g.p(p.id)), can = role[p.id] === 'hunter' && ['wolf', 'vote'].includes(m.cause[p.id]); if ((a.type === 'shoot') !== can) bug('死亡技能權限錯誤'); if (role[p.id] === 'hunter' && !can) seen.add('獵人被毒'); }
    if (g.players.some((x) => x.revealed && x.alive && role[x.id] !== 'idiot') && !g.winner) bug('活人身分被公開');
  };
  for (let k = 0; k < 20000 && !g.winner; k++) {
    enter();
    const acts = g.players.map((p) => [p, g.actionFor(p)]).filter(([, a]) => a && !(a.type === 'wolf' && a.mine?.ok && r() < 0.8));
    if (boom && g.phase.name === 'speech' && r() < 0.03) { const w = wolves.filter((x) => m.alive.has(x)); if (w.length) { g.act(any(w), { type: 'explode' }); continue; } }
    if (g.phase.name === 'speech' && g.phase.kind === 'sheriff' && r() < 0.05) { const c = g.signups.filter((x) => !g.withdrawn.includes(x)); if (c.length) { g.act(any(c), { type: 'withdraw' }); seen.add('退水'); continue; } }
    if (!acts.length || r() < lazy) { const wolfOpen = g.phase.name === 'night' && g.phase.sub === 'open' && g.phase.role === 'wolf'; g.advance(!wolfOpen || r() < 0.05); continue; }
    const [p, a] = any(acts), N = m.night;
    if (a.type === 'poison') { // 女巫只在解藥還在時知道誰被刀
      const told = /被襲擊的是 (\d+)號/.exec(a.hint)?.[1];
      if (m.saves ? told || a.save : String(N.kill ? seat[N.kill] : '') !== (told ?? '')) bug('女巫得到的資訊錯誤');
      if (m.saves) seen.add('解藥用完後不知刀口');
      if (m.poisons && a.targets.length) bug('毒藥用完仍可下毒');
    }
    if (!m.alive.has(p.id) && !['skill', 'badge', 'words'].includes(g.phase.name) && !(a.type === 'signup')) bug('死人可以操作 ' + a.type);
    if (a.save && r() < 0.5) {
      const self = N.kill === p.id; if (self && !(S.selfSave === 'always' || (S.selfSave === 'first' && g.day === 1))) bug('不該能自救');
      if (++m.saves > 1) bug('解藥用了兩次'); N.save = true; seen.add(self ? '自救' : '解藥'); g.act(p.id, { type: 'save' }); if (g.actionFor(p)?.type === 'poison') bug('同晚可再下毒'); continue;
    }
    const target = a.ui === 'choice' ? any(a.choices)[0] : a.ui === 'pick' ? (a.targets.length && !(a.skip && r() < 0.25) ? any(a.targets) : a.skip ? null : undefined) : null;
    if (target === undefined) { g.advance(true); continue; }
    if (a.targets?.some((x) => !m.alive.has(x) && !g.pendingDeaths.length && g.phase.name !== 'vote')) bug('可選到死人 ' + a.type);
    if (a.type === 'wolf') N.picks[p.id] = target;
    if (a.type === 'guard') { if (target && target === m.lastGuard) bug('連守同一人'); N.guard = target; }
    if (a.type === 'poison' && target) { if (++m.poisons > 1) bug('毒藥用了兩次'); N.poison = target; }
    const chk = a.type === 'check' && target;
    g.act(p.id, { type: a.type, target });
    if (chk && g.actionFor(p)?.tone !== (role[target] === 'wolf' ? 'bad' : 'good')) bug('查驗結果錯誤');
  }
  if (!g.winner) bug('沒有結束 ' + g.phase.name);
  return { bugs: [...bugs], seen };
}
if (process.argv[1]?.endsWith('referee.js')) {
  const [from = 1, count = 0] = process.argv.slice(2).map(Number), found = {}, seen = {}; let ran = 0;
  for (let s = from; s < from + count; s++) { let o; try { o = judge(s); } catch (e) { o = { bugs: ['例外 ' + e.stack.split('\n').slice(0, 3).join(' ')], seen: [] }; } if (!o.skipped) ran++; for (const b of o.bugs) (found[b] ??= []).push(s); for (const x of o.seen) seen[x] = (seen[x] || 0) + 1; }
  if (count) console.log('局數', ran, '\n問題', Object.fromEntries(Object.entries(found).map(([b, l]) => [b, `${l.length} 局，如 ${l.slice(0, 3)}`])), '\n涵蓋', JSON.stringify(seen));
}
