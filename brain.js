// 電腦玩家：只根據自己的 playerView 與公開發言做決定，不會讀取其他人的身分
export const BOT_NAMES = ['阿哲', '小雨', '大熊', '怡君', '志明', '春嬌', '阿凱', '佩佩', '小傑', '雅婷', '阿德', '子晴'];

export class Brain {
  constructor(rng = Math.random) { this.rng = rng; this.key = ''; this.at = 0; this.suspect = null; this.day = 0; }
  any(list) { return list[Math.floor(this.rng() * list.length)] ?? null; }
  chance(p) { return this.rng() < p; }

  // 時間到時回傳要做的事，否則回傳 null。claims 是所有人都聽得到的電腦發言
  step(v, now, claims) {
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
    return this.decide(v, a, claims);
  }

  alive(v) { return v.players.filter((p) => p.alive).map((p) => p.id); }
  known(v) { // 預言家自己的查驗結果
    return v.me.notes.map((n) => n.match(/(\d+)號是(狼人|好人)/)).filter(Boolean)
      .map((m) => ({ id: v.players.find((p) => p.seat === +m[1]).id, bad: m[2] === '狼人' }));
  }
  // 真人狼隊友優先；沒有真人時由座號最小的電腦狼決定，其他人跟隨
  lead(v, a) {
    const mates = a.mates.map((m) => ({ ...m, ...v.players.find((p) => p.id === m.id), picked: m.target }));
    const human = mates.filter((m) => !m.bot);
    if (human.length) return human.find((m) => m.ok)?.picked ?? null;
    const first = mates.filter((m) => m.seat < v.me.seat).sort((x, y) => x.seat - y.seat)[0];
    if (first) return first.ok ? first.picked : null;
    if (this.killKey !== v.phase.key) {
      this.killKey = v.phase.key;
      const prey = a.targets.filter((id) => id !== v.me.id && !v.me.mates.includes(id));
      const seer = prey.filter((id) => this.seers.includes(id));
      this.kill = this.any(seer.length && this.chance(0.6) ? seer : prey);
    }
    return this.kill;
  }
  // 目前最想投的人：查驗到的狼 > 別人報的狼 > 票型可疑的人 > 今天最多人懷疑的人 > 自己的懷疑
  target(v, among, claims) {
    const ok = (id) => among.includes(id) && id !== v.me.id && !v.me.mates.includes(id);
    const checks = this.known(v), wolf = checks.find((c) => c.bad && ok(c.id));
    if (wolf) return wolf.id;
    const clean = new Set(checks.filter((c) => !c.bad).map((c) => c.id));
    const claim = claims.filter((c) => c.bad && ok(c.target) && !clean.has(c.target)).at(-1);
    if (claim) return claim.target;
    const safe = new Set([...clean, ...claims.flatMap((c) => [c.by, ...(c.bad ? [] : [c.target])])]);
    const free = among.filter((id) => ok(id) && !safe.has(id));
    const odd = free.filter((id) => this.talk.odd.has(id));
    const heat = (id) => this.talk.doubts.filter((d) => d.day === v.day && d.target === id).length;
    const pool = odd.length ? odd : free;
    const top = Math.max(0, ...pool.map(heat));
    if (top) return pool.filter((id) => heat(id) === top).sort((x, y) => x.localeCompare(y))[0];
    if (odd.length) return odd.sort((x, y) => x.localeCompare(y))[0];
    if (this.day !== v.day || !ok(this.suspect)) {
      this.day = v.day;
      const all = among.filter(ok), rest = all.filter((id) => !safe.has(id));
      this.suspect = this.any(rest.length ? rest : all);
    }
    return this.suspect;
  }

  decide(v, a, claims) {
    const pick = (target) => ({ type: a.type, target });
    const others = (a.targets || []).filter((id) => id !== v.me.id);
    const accused = claims.filter((c) => c.bad && others.includes(c.target)).at(-1)?.target ?? null;
    switch (a.type) {
      case 'guard': {
        const seer = this.seers.filter((id) => a.targets.includes(id));
        return pick(this.any(seer.length ? seer : a.targets));
      }
      case 'check': {
        const seen = this.known(v).map((c) => c.id), fresh = a.targets.filter((id) => !seen.includes(id));
        return pick(this.any(fresh.length ? fresh : a.targets));
      }
      case 'poison':
        if (a.save && this.chance(0.7)) return { type: 'save' };
        // 沒有人被報狼時，第二夜起才會毒票型可疑的人
        return pick(accused ?? (v.day > 1 ? this.any(others.filter((id) => this.talk.odd.has(id) && !this.seers.includes(id))) : null));
      case 'signup': return pick(this.chance(v.me.role === 'seer' ? 0.8 : 0.25) ? 'yes' : 'no');
      case 'order': return pick(this.any(a.choices)[0]);
      case 'vote': {
        if (v.phase.kind.startsWith('sheriff')) return pick(this.any(others.filter((id) => this.seers.includes(id))) ?? this.any(others));
        return pick(this.target(v, a.targets, claims));
      }
      case 'shoot': return pick(accused);
      case 'badge': return pick(this.any(others.filter((id) => this.seers.includes(id))) ?? this.any(others));
      case 'endSpeech': return this.speak(v, claims);
      default: return { type: a.type };
    }
  }

  speak(v, claims) {
    const tag = (id) => `${v.players.find((p) => p.id === id).seat}號`;
    const last = this.known(v).at(-1);
    if (v.me.role === 'seer' && last) {
      return { say: `我是預言家，我查驗的${tag(last.id)}是${last.bad ? '狼人' : '好人'}。`, claim: { by: v.me.id, target: last.id, bad: last.bad } };
    }
    if (v.phase.name === 'words') return { say: this.any(['我是好人，接下來靠大家了。', '請大家仔細看票型。', '我沒有更多資訊了。']) };
    if (v.phase.kind.startsWith('sheriff')) return { say: this.any(['我想當警長，會好好整理大家的發言。', '請把警徽交給我，我會公平歸票。']) };
    const t = this.target(v, this.alive(v), claims);
    if (!t) return { say: '我先聽大家怎麼說。' };
    const c = claims.filter((x) => x.bad && x.target === t).at(-1);
    if (c && c.by !== v.me.id) return { say: `我相信${tag(c.by)}的查驗，今天想投${tag(t)}。` };
    return { doubt: t, say: this.any([`我比較懷疑${tag(t)}，想聽他多說一點。`, `我覺得${tag(t)}怪怪的。`, `目前沒有確定的資訊，我先懷疑${tag(t)}。`]) };
  }
}
