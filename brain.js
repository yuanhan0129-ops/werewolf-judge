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
    const pick = a?.type === 'wolf' ? this.lead(v, a, now) : undefined;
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
  // 身分已公開的好人（例如翻牌的白痴），不必再懷疑、查驗或下毒
  proven(v, id) { const role = v.players.find((p) => p.id === id).role; return !!role && role !== 'wolf'; }
  prey(v) { return this.claimants(v).filter((id) => !this.friend(v, id)); }

  // 真人狼隊友優先；沒有真人時由座號最小的電腦狼決定，其他人跟隨
  lead(v, a, now) {
    const mates = a.mates.map((m) => ({ ...v.players.find((p) => p.id === m.id), ok: m.ok, picked: m.target }));
    const human = mates.filter((m) => !m.bot);
    if (this.huntKey !== v.phase.key) { this.huntKey = v.phase.key; this.huntAt = now; }
    if (human.length) {
      const chosen = human.find((m) => m.ok)?.picked;
      if (chosen) return chosen;
      // 真人同伴被催促後仍完全沒動作（可能已離線），才由電腦代為決定，避免卡在夜晚
      if (human.some((m) => m.picked) || now - this.huntAt < 110000) return null;
    }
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
    const ok = (id) => among.includes(id) && !this.friend(v, id) && !this.proven(v, id);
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
    const others = (a.targets || []).filter((id) => id !== v.me.id && (a.type === 'badge' || !this.proven(v, id)));
    const r = this.read(v), wolf = this.isWolf(v);
    const ally = others.find((id) => id === r.seer) ?? null;
    const sure = [...r.bad, ...r.rivals].filter((id) => others.includes(id) && !this.friend(v, id)).at(-1) ?? null;
    switch (a.type) {
      case 'guard': return pick(a.targets.includes(r.seer) ? r.seer : this.any(a.targets));
      case 'check': {
        const seen = this.known(v).map((c) => c.target), fresh = a.targets.filter((id) => !seen.includes(id) && !r.rivals.includes(id) && !this.proven(v, id));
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
  // 挑一句這局還沒人說過的（只看公開紀錄，忽略號碼差異）
  line(v, list) {
    const plain = (t) => t.replace(/\d+/g, '#');
    const said = plain(v.log.map((l) => l.text).join('\n'));
    const fresh = list.filter((t) => !said.includes(plain(t).replace(/。$/, '')));
    return this.any(fresh.length ? fresh : list);
  }
  speak(v) {
    const tag = (id) => `${v.players.find((p) => p.id === id).seat}號`;
    const say = (...list) => this.line(v, list);
    const words = v.phase.name === 'words';
    const check = v.me.role === 'seer' ? this.known(v).at(-1) : this.isWolf(v) ? this.fake(v) : null;
    if (check) {
      const rival = this.claimants(v).find((id) => id !== v.me.id);
      const again = this.checks(v).some((s) => s.by === v.me.id);
      const open = rival ? say(`我才是真的預言家，${tag(rival)}是假的。`, `${tag(rival)}在說謊，真正的預言家是我。`, `預言家只有一位，就是我，不是${tag(rival)}。`)
        : again ? say('我的身分沒有變，我是預言家。', '預言家繼續報查驗。', '我還是那句話，我是預言家。')
          : say('我是預言家。', '我直接報身分，我是預言家。', '大家聽好，我是預言家。');
      const end = words ? say('我走了以後，請記住這個結果。', '接下來就靠大家了。', '請相信我最後說的話。')
        : check.bad ? say(`今天請投${tag(check.target)}。`, `請大家跟我投${tag(check.target)}。`, `先處理${tag(check.target)}，其他人晚點再看。`)
          : say(`${tag(check.target)}可以先放心。`, `今天請不要投${tag(check.target)}。`, '其他人我會繼續查。');
      return {
        say: `${open}我查驗的${tag(check.target)}是${check.bad ? '狼人' : '好人'}。${end}`,
        state: { target: check.target, kind: check.bad ? 'bad' : 'good' },
      };
    }
    if (words) {
      return { say: say('我是好人，接下來靠大家了。', '請大家仔細看票型。', '我沒有更多資訊了。', '可惜不能陪大家走到最後。', '請把今天每個人說的話記下來。', '別急著下結論，多聽幾個人說。', '我走了，請好人團結一點。', '狼人一定還在偷笑，別放過他們。') };
    }
    if (v.phase.kind.startsWith('sheriff')) {
      return { say: say('我想當警長，會好好整理大家的發言。', '請把警徽交給我，我會公平歸票。', '我願意當警長，帶大家一起找狼。', '警徽給我，我會讓每個人都把話說清楚。', '我上警是想多給一點資訊，請大家支持。', '如果我當警長，會先聽完所有人再決定。', '我不怕被查驗，請放心把票投給我。') };
    }
    const t = this.target(v, v.players.filter((p) => p.alive && p.canVote).map((p) => p.id));
    const react = this.chance(0.75) ? this.react(v, tag, say) : '';
    if (!t.id) return { say: react + say('我先聽大家怎麼說。', '我還沒有想法，先過。') };
    const x = tag(t.id), state = { target: t.id, kind: 'doubt' };
    let main;
    const canVote = v.players.find((p) => p.id === v.me.id).canVote;
    if (!canVote) main = say(`我是翻牌的白痴，不能投票，但我懷疑${x}。`, `我的身分大家都知道了，請多注意${x}。`, `我沒有票了，拜託大家看緊${x}。`, `我投不了票，只能提醒大家小心${x}。`);
    else if (v.me.id === v.sheriff && !v.phase.kind.endsWith('_pk')) main = say(`我是警長，今天歸票${x}。`, `警長的意見是，今天投${x}。`, `聽完大家的發言，我決定歸票${x}。`);
    else if (t.why === 'check' && t.seer && t.seer !== v.me.id) main = say(`我相信${tag(t.seer)}的查驗，今天想投${x}。`, `${tag(t.seer)}說得很清楚，我跟著投${x}。`, `既然${x}被查出是狼人，今天就先投他。`, `我站在${tag(t.seer)}這邊，${x}請解釋一下。`);
    else if (t.why === 'rival') main = say(`我不相信${x}是預言家，今天想投他。`, `${x}報的查驗對不起來，我覺得是假的。`, `兩個預言家裡，我認為${x}是狼人假冒的。`, `${x}自稱預言家，但我不買單。`);
    else if (t.why === 'odd') main = say(`之前的票型裡，${x}很可疑。`, `大家回頭看票型，${x}沒有跟著投狼人。`, `${x}之前那一票，我一直覺得不對勁。`);
    else if (t.why === 'doubt') main = say(`前面有人提到${x}，我也有同感。`, `我同意，${x}的嫌疑比較大。`, `${x}被點名了，我想聽他怎麼解釋。`, `我也想把票放在${x}身上。`, `目前聽下來，${x}最需要說清楚。`);
    else main = say(`我比較懷疑${x}，想聽他多說一點。`, `我覺得${x}怪怪的。`, `目前沒有確定的資訊，我先懷疑${x}。`, `憑直覺，我會先注意${x}。`, `${x}給我的感覺不太對。`, `如果現在就要投票，我會選${x}。`, `我想先請${x}表態。`);
    const close = !react && this.chance(0.4) ? say('以上是我的看法。', '有不同意見可以說服我。', '我說完了，換下一位。', '請大家不要亂投。', '投票前我還可以再想想。') : '';
    return { say: react + main + close, state };
  }
  // 對公開發生過的事做出反應；沒有可說的就回傳空字串
  react(v, tag, say) {
    const alive = (id) => v.players.find((p) => p.id === id).alive;
    const foe = (id) => id !== v.me.id && !this.friend(v, id);
    const accuse = v.statements.filter((s) => s.target === v.me.id && s.kind === 'bad' && foe(s.by)).at(-1);
    if (accuse) return say(`${tag(accuse.by)}說我是狼人，這不是真的。`, `我是好人，${tag(accuse.by)}的查驗是假的。`, `${tag(accuse.by)}冤枉我了，請大家想清楚。`);
    if (v.phase.kind.endsWith('_pk')) return say('我是好人，把我投出去只會讓狼人開心。', '請再給我一次機會，我真的是好人。', '平票的時候更要冷靜，我不是狼人。');
    const doubt = v.statements.filter((s) => s.target === v.me.id && s.kind === 'doubt' && s.day === v.day && foe(s.by)).at(-1);
    if (doubt) return say(`${tag(doubt.by)}懷疑我，但我是好人。`, `${tag(doubt.by)}，你為什麼懷疑我？`, `被${tag(doubt.by)}點名有點冤，我不是狼人。`, `我知道${tag(doubt.by)}不放心我，可以看我怎麼投票。`);
    const vouch = v.statements.filter((s) => s.target === v.me.id && s.kind === 'good' && s.day === v.day && s.by !== v.me.id).at(-1);
    if (vouch) return say(`謝謝${tag(vouch.by)}，我確實是好人。`, `${tag(vouch.by)}驗過我了，大家可以放心。`);
    const last = v.votes.filter((r) => r.day === v.day - 1).at(-1);
    const voter = last?.rows.find((r) => r.target === v.me.id)?.by.find((id) => foe(id) && alive(id));
    if (voter) return say(`昨天${tag(voter)}投了我，我想知道理由。`, `${tag(voter)}昨天把票投給我，我有記住。`);
    if (v.day === 1 && v.phase.i === 0) return say('我第一個發言，資訊還很少。', '由我開始，我先拋磚引玉。');
    if (v.log.some((l) => l.day === v.day && l.text.includes('平安夜')) && this.chance(0.4)) return say('昨晚是平安夜，好人多了一點時間。', '昨晚沒有人死亡，這是好消息。');
    if (last?.abstain.length > 1 && this.chance(0.5)) return say('昨天棄票的人太多了，今天請大家表態。');
    if (v.players.filter((p) => p.alive).length <= 5 && this.chance(0.5)) return say('剩下的人不多了，這一票很關鍵。', '現在投錯就很危險了。');
    return '';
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
