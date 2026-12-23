// 電腦玩家：只根據自己的 playerView 做決定（含公開發言與票型），不會讀取其他人的身分
export const BOT_NAMES = ['阿哲', '小雨', '大熊', '怡君', '志明', '春嬌', '阿凱', '佩佩', '小傑', '雅婷', '阿德', '子晴'];

export class Brain {
  constructor(rng = Math.random) {
    this.rng = rng;
    this.key = '';
    this.at = 0;
    this.day = 0;
    this.suspect = null;
    this.bias = new Map(); // 對每位自稱預言家者的第一印象
  }
  any(list) { return list[Math.floor(this.rng() * list.length)] ?? null; }
  chance(p) { return this.rng() < p; }

  // 時間到時回傳要做的事，否則回傳 null
  step(v, now) {
    const a = v.action;
    const pick = a?.type === 'wolf' ? this.lead(v, a) : undefined;
    const key = a ? [v.phase.name, v.phase.key, a.type, a.title, pick].join() : '';
    if (key !== this.key) { this.key = key; this.at = now + 1500 + this.rng() * 2500; this.done = false; }
    if (!a || this.done || now < this.at) return null;
    if (a.type === 'wolf') {
      if (pick === null || (a.mine?.ok && a.mine.target === pick)) return null;
      this.done = true;
      return { type: 'wolf', target: pick };
    }
    this.done = true;
    return this.decide(v, a);
  }

  // ---------- 對局勢的理解 ----------
  isWolf(v) { return v.me.role === 'wolf'; }
  friend(v, id) { return id === v.me.id || v.me.mates.includes(id); }
  known(v) { // 預言家自己的查驗結果
    return v.me.notes.map((n) => n.match(/(\d+)號是(狼人|好人)/)).filter(Boolean)
      .map((m) => ({ target: v.players.find((p) => p.seat === +m[1]).id, bad: m[2] === '狼人' }));
  }
  checks(v) { return v.statements.filter((s) => s.kind !== 'doubt'); }
  claimants(v) { return [...new Set(this.checks(v).map((s) => s.by))]; }
  // 這位自稱預言家的人有多可信；-100 表示確定是假的
  trust(v, id) {
    if (id === v.me.id) return 100;
    if (v.me.role === 'seer') return -100;
    const at = (x) => v.players.find((p) => p.id === x), self = at(id);
    if (self.role) return self.role === 'seer' ? 100 : -100;
    if (!this.bias.has(id)) this.bias.set(id, this.rng());
    let score = this.bias.get(id);
    // 狼人通常會殺真預言家：夜裡死亡較可信，報了身分卻一直沒事則越來越可疑
    if (self.diedAt === 'night') score += 1.5;
    else score -= 0.4 * (v.day - this.checks(v).find((c) => c.by === id).day);
    for (const s of this.checks(v).filter((c) => c.by === id)) {
      const bad = s.kind === 'bad', role = at(s.target).role;
      if (role && bad !== (role === 'wolf')) return -100;
      if (role === 'wolf') score += 2;
      if (s.target === v.me.id && !this.isWolf(v)) { if (bad) return -100; score += 0.4; }
    }
    return score;
  }
  read(v) {
    const list = this.claimants(v), wolf = this.isWolf(v);
    const mate = wolf ? list.find((id) => this.friend(v, id)) : null; // 狼人在白天支持自己人
    const rank = list.map((id) => [id, this.trust(v, id)]).filter(([, s]) => s > -50).sort((x, y) => y[1] - x[1]);
    const seer = mate ?? rank[0]?.[0] ?? null;
    const said = this.checks(v).filter((s) => s.by === seer);
    const mine = this.known(v);
    const bad = new Set([...mine.filter((c) => c.bad), ...said.filter((s) => s.kind === 'bad')].map((c) => c.target));
    const clean = new Set([...mine.filter((c) => !c.bad), ...said.filter((s) => s.kind === 'good')].map((c) => c.target));
    if (seer) clean.add(seer);
    const odd = new Set(); // 該投被報的狼卻沒投的人
    for (const r of v.votes) {
      const row = r.rows.find((x) => bad.has(x.target));
      if (row) for (const id of [...r.rows.filter((x) => x !== row).flatMap((x) => x.by), ...r.abstain]) if (!clean.has(id) && !bad.has(id)) odd.add(id);
    }
    return { seer, rivals: list.filter((id) => id !== seer && !mine.some((c) => !c.bad && c.target === id)), bad, clean, odd };
  }
  prey(v) { return this.claimants(v).filter((id) => !this.friend(v, id)); }

  // 真人狼隊友優先；沒有真人時由座號最小的電腦狼決定，其他人跟隨
  lead(v, a) {
    const mates = a.mates.map((m) => ({ ...v.players.find((p) => p.id === m.id), ok: m.ok, picked: m.target }));
    const human = mates.filter((m) => !m.bot);
    if (human.length) return human.find((m) => m.ok)?.picked ?? null;
    const first = mates.filter((m) => m.seat < v.me.seat).sort((x, y) => x.seat - y.seat)[0];
    if (first) return first.ok ? first.picked : null;
    if (this.killKey !== v.phase.key) {
      this.killKey = v.phase.key;
      const good = a.targets.filter((id) => !this.friend(v, id));
      const seer = good.filter((id) => this.prey(v).includes(id));
      this.kill = this.any(seer.length && this.chance(0.35) ? seer : good);
    }
    return this.kill;
  }

  // 目前最想投的人與理由
  target(v, among) {
    const ok = (id) => among.includes(id) && !this.friend(v, id);
    const r = this.read(v);
    const bad = [...r.bad].filter((id) => ok(id) && !this.known(v).some((c) => !c.bad && c.target === id)).at(-1);
    if (bad) return { id: bad, why: 'check', seer: r.seer };
    const rival = r.rivals.find(ok);
    if (rival) return { id: rival, why: 'rival', seer: r.seer };
    const mineClean = this.known(v).filter((c) => !c.bad).map((c) => c.target);
    const free = among.filter((id) => ok(id) && !r.clean.has(id));
    const odd = free.filter((id) => r.odd.has(id));
    const pool = odd.length ? odd : free;
    const heat = (id) => v.statements.filter((s) => s.kind === 'doubt' && s.day === v.day && s.target === id && s.by !== v.me.id).length;
    const top = Math.max(0, ...pool.map(heat));
    const list = top ? pool.filter((id) => heat(id) === top) : odd;
    if (list.length) return { id: list.sort((x, y) => v.players.findIndex((p) => p.id === x) - v.players.findIndex((p) => p.id === y))[0], why: odd.length ? 'odd' : 'doubt' };
    if (this.day !== v.day || !ok(this.suspect)) {
      this.day = v.day;
      this.suspect = this.any(free.length ? free : among.filter((id) => ok(id) && !mineClean.includes(id)));
    }
    return { id: this.suspect, why: 'guess' };
  }

  decide(v, a) {
    const pick = (target) => ({ type: a.type, target });
    const others = (a.targets || []).filter((id) => id !== v.me.id);
    const r = this.read(v), wolf = this.isWolf(v);
    const ally = others.find((id) => id === r.seer) ?? null;
    const sure = [...r.bad, ...r.rivals].filter((id) => others.includes(id) && !this.friend(v, id)).at(-1) ?? null;
    switch (a.type) {
      case 'guard': return pick(a.targets.includes(r.seer) ? r.seer : this.any(a.targets));
      case 'check': {
        const seen = this.known(v).map((c) => c.target), fresh = a.targets.filter((id) => !seen.includes(id) && !r.rivals.includes(id));
        return pick(this.any(fresh.length ? fresh : a.targets));
      }
      case 'poison':
        if (a.save && this.chance(0.7)) return { type: 'save' };
        // 沒有明確目標時，第二夜起才會毒票型可疑的人
        return pick(sure ?? (v.day > 1 ? this.any(others.filter((id) => r.odd.has(id))) : null));
      case 'signup': return pick(this.chance(v.me.role === 'seer' ? 0.8 : wolf ? 0.35 : 0.2) ? 'yes' : 'no');
      case 'order': return pick(this.any(a.choices)[0]);
      case 'vote':
        if (v.phase.kind.startsWith('sheriff')) return pick(ally ?? this.any(others.filter((id) => !r.rivals.includes(id))) ?? this.any(others));
        return pick(this.target(v, a.targets).id);
      case 'shoot': return pick(sure);
      case 'badge': return pick(wolf ? others.find((id) => this.friend(v, id)) ?? this.any(others) : ally ?? this.any(others.filter((id) => !r.rivals.includes(id) && !r.bad.has(id))) ?? this.any(others));
      case 'endSpeech': return this.speak(v);
      default: return { type: a.type };
    }
  }

  // ---------- 發言 ----------
  speak(v) {
    const tag = (id) => `${v.players.find((p) => p.id === id).seat}號`;
    const check = v.me.role === 'seer' ? this.known(v).at(-1) : this.isWolf(v) ? this.fake(v) : null;
    if (check) {
      const rival = this.claimants(v).find((id) => id !== v.me.id);
      return {
        say: `${rival ? `我才是真的預言家，${tag(rival)}是假的。` : '我是預言家，'}我查驗的${tag(check.target)}是${check.bad ? '狼人' : '好人'}。`,
        state: { target: check.target, kind: check.bad ? 'bad' : 'good' },
      };
    }
    if (v.phase.name === 'words') return { say: this.any(['我是好人，接下來靠大家了。', '請大家仔細看票型。', '我沒有更多資訊了。']) };
    if (v.phase.kind.startsWith('sheriff')) return { say: this.any(['我想當警長，會好好整理大家的發言。', '請把警徽交給我，我會公平歸票。']) };
    const t = this.target(v, v.players.filter((p) => p.alive && p.canVote).map((p) => p.id));
    if (!t.id) return { say: '我先聽大家怎麼說。' };
    const state = { target: t.id, kind: 'doubt' };
    if (t.why === 'check' && t.seer) return { say: `我相信${tag(t.seer)}的查驗，今天想投${tag(t.id)}。`, state };
    if (t.why === 'rival') return { say: `我不相信${tag(t.id)}是預言家，今天想投他。`, state };
    if (t.why === 'odd') return { say: `之前的票型裡，${tag(t.id)}很可疑。`, state };
    return { say: this.any([`我比較懷疑${tag(t.id)}，想聽他多說一點。`, `我覺得${tag(t.id)}怪怪的。`, `目前沒有確定的資訊，我先懷疑${tag(t.id)}。`]), state };
  }
  // 狼人假冒預言家：每天最多編一個新查驗，且前後一致
  fake(v) {
    const mine = this.checks(v).filter((s) => s.by === v.me.id);
    const today = mine.find((s) => s.day === v.day);
    if (today) return { target: today.target, bad: today.kind === 'bad' };
    if (!mine.length) {
      const list = this.claimants(v);
      if (list.some((id) => this.friend(v, id))) return null; // 已有同伴假冒
      // 每局只決定一次要不要假冒；人多狼多時每隻的機率較低，整局約四分之一
      if (this.asked) return null;
      this.asked = true;
      if (!this.chance(0.3 / (v.me.mates.length + 1))) return null;
    }
    const used = mine.map((s) => s.target);
    const free = v.players.filter((p) => p.alive && !p.role && p.id !== v.me.id && !used.includes(p.id)).map((p) => p.id);
    const good = free.filter((id) => !this.friend(v, id)), mates = free.filter((id) => this.friend(v, id));
    if (good.length && this.chance(0.55)) {
      const calm = good.filter((id) => !this.claimants(v).includes(id));
      return { target: this.any(calm.length ? calm : good), bad: true };
    }
    const target = this.any(mates.length && this.chance(0.5) ? mates : free);
    return target ? { target, bad: false } : mine.length ? { target: mine.at(-1).target, bad: mine.at(-1).kind === 'bad' } : null;
  }
}
