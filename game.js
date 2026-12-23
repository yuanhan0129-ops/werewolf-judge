// 狼人殺規則引擎：純邏輯，不碰網路。時間由 tick() 傳入，因此可以完整測試。

const randomUUID = () => globalThis.crypto.randomUUID(); // Node 與瀏覽器共用

export const ROLES = {
  wolf: { name: '狼人', camp: 'wolf' },
  seer: { name: '預言家', camp: 'god' },
  witch: { name: '女巫', camp: 'god' },
  hunter: { name: '獵人', camp: 'god' },
  idiot: { name: '白痴', camp: 'god' },
  guard: { name: '守衛', camp: 'god' },
  villager: { name: '平民', camp: 'villager' },
};
const R = (wolf, villager, ...gods) => {
  const c = { wolf, villager, seer: 0, witch: 0, hunter: 0, idiot: 0, guard: 0 };
  gods.forEach((g) => (c[g] = 1));
  return c;
};
export const PRESETS = {
  6: R(2, 2, 'seer', 'witch'),
  7: R(2, 3, 'seer', 'witch'),
  8: R(3, 2, 'seer', 'witch', 'hunter'),
  9: R(3, 3, 'seer', 'witch', 'hunter'),
  10: R(3, 4, 'seer', 'witch', 'hunter'),
  11: R(3, 4, 'seer', 'witch', 'hunter', 'idiot'),
  12: R(4, 4, 'seer', 'witch', 'hunter', 'idiot'),
};
export const MIN = 6;
export const MAX = 12;
const NIGHT_ORDER = ['guard', 'wolf', 'witch', 'seer'];
const OPEN_LINE = {
  guard: '守衛請睜眼。請選擇今晚要守護的對象。',
  wolf: '狼人請睜眼。請確認同伴，並選擇今晚要襲擊的對象。',
  witch: '女巫請睜眼。請查看手機，決定是否使用解藥或毒藥。',
  seer: '預言家請睜眼。請選擇今晚要查驗的對象。',
};
// 氣氛旁白：只用語音念出，畫面仍顯示簡潔文字
const MOOD = {
  night: ['夜幕低垂，烏鴉不再出聲。', '月色染紅了樹林，村莊陷入寂靜。', '燭火一盞一盞熄滅，黑暗中有什麼正在靠近。'],
  dawn: ['晨霧散去，教堂的鐘聲響起。', '第一道微光照進村莊。', '漫長的黑夜終於過去。'],
  death: ['村口傳來一聲驚叫。', '石板路上，留著未乾的血跡。', '有人再也沒有推開家門。'],
  peace: ['村民們清點人數，鬆了一口氣。', '狼嚎停在了村莊之外。'],
};
const speechMs = (text) => 1000 + text.length * 280;

export class Game {
  constructor(rng = Math.random) {
    this.rng = rng;
    this.players = [];
    this.t = 0;
    this.last = null;
    this.rev = 0;
    this.sayId = 0;
    this.customRoles = false;
    this.customRules = new Set(); // 手動改過的規則，不再隨人數變動
    this.fourth = 'idiot';
    this.roles = { ...PRESETS[6] };
    this.settings = {
      win: 'all', selfSave: 'never', guardSaveDies: true,
      sheriff: false, speech: 90, reveal: false,
    };
    this.reset();
  }

  reset() {
    this.phaseId = (this.phaseId || 0) + 1; // 每個階段的編號都不同，用來擋下過期的操作
    this.phase = { name: 'lobby', key: this.phaseId, endsAt: null };
    this.day = 0;
    this.night = {};
    this.potions = { heal: true, poison: true };
    this.lastGuard = null;
    this.pace = {}; // 各角色活著時每晚實際花的時間
    this.sheriff = null;
    this.badgeGone = false;
    this.pendingDeaths = [];
    this.queue = [];
    this.lastVote = null;
    this.winner = null;
    this.paused = false;
    this.say_ = null;
    this.log = [];      // 公開紀錄
    this.statements = []; // 公開表態 { day, by, target, kind: 'good' | 'bad' | 'doubt' }
    this.votes = [];      // 每次放逐投票的公開票型
    this.history = [];  // 結束後才公開的夜間紀錄
    for (const p of this.players) {
      Object.assign(p, { role: null, alive: true, canVote: true, revealed: false, ack: false, notes: [], cause: null, diedAt: null });
    }
    this.rev++;
  }

  // ---------- 小工具 ----------
  p(id) { return this.players.find((x) => x.id === id); }
  tag(id) { return `${this.p(id).seat}號`; }
  tags(ids) { return this.sortSeats(ids).map((i) => this.tag(i)).join('、'); }
  sortSeats(ids) { return [...ids].sort((a, b) => this.p(a).seat - this.p(b).seat); }
  alive() { return this.players.filter((p) => p.alive); }
  holders(role) { return this.players.filter((p) => p.alive && p.role === role); }
  rand(a, b) { return a + this.rng() * (b - a); }
  say(text) { this.say_ = { id: ++this.sayId, text }; this.rev++; return speechMs(text); }
  enter(name, ms, data = {}) {
    this.phase = { name, key: ++this.phaseId, endsAt: ms == null ? null : this.t + ms, ...data };
    this.rev++;
  }
  notice(text, then, extra = {}) {
    this.enter('notice', this.say((extra.lead || '') + text) + (extra.hold || 800), { text, then, votes: extra.votes });
  }
  mood(kind) { return MOOD[kind][Math.floor(this.rng() * MOOD[kind].length)]; }
  note(text) { this.log.push({ day: this.day, text }); }

  // ---------- 等候室 ----------
  join(name, bot = false) {
    if (this.phase.name !== 'lobby') throw new Error('遊戲進行中，請等下一局');
    if (this.players.length >= MAX) throw new Error('人數已滿');
    name = [...String(name || '').trim()].slice(0, 8).join(''); // 以字為單位，不切壞表情符號
    if (!name) throw new Error('請輸入名字');
    if (this.players.some((p) => p.name === name)) throw new Error('這個名字有人用了');
    const p = {
      id: randomUUID().slice(0, 8), token: randomUUID(), name, bot, seat: this.players.length + 1,
      role: null, alive: true, canVote: true, revealed: false, ack: false, notes: [], cause: null,
    };
    this.players.push(p);
    this.autoConfig();
    this.rev++;
    return p;
  }
  leave(id) {
    if (this.phase.name !== 'lobby') throw new Error('遊戲進行中無法移除');
    this.players = this.players.filter((p) => p.id !== id);
    this.players.forEach((p, i) => (p.seat = i + 1));
    this.autoConfig();
    this.rev++;
  }
  swap(id, target) {
    const a = this.p(id), b = this.p(target);
    if (this.phase.name !== 'lobby' || !a || !b) return;
    [a.seat, b.seat] = [b.seat, a.seat];
    this.players.sort((x, y) => x.seat - y.seat);
    this.rev++;
  }
  autoConfig() {
    const n = Math.min(MAX, Math.max(MIN, this.players.length));
    if (!this.customRoles) {
      this.roles = { ...PRESETS[n] };
      if (this.roles.idiot && this.fourth === 'guard') Object.assign(this.roles, { idiot: 0, guard: 1 });
    }
    if (!this.customRules.has('win')) this.settings.win = n >= 9 ? 'side' : 'all';
    if (!this.customRules.has('speech')) this.settings.speech = n >= 9 ? 60 : 90; // 讓一局落在 60 分鐘內
    if (!this.customRules.has('sheriff')) this.settings.sheriff = n >= 9;
  }
  configError() {
    const n = this.players.length, r = this.roles;
    const sum = Object.values(r).reduce((a, b) => a + b, 0);
    if (n < MIN) return `至少需要 ${MIN} 人，目前 ${n} 人`;
    if (sum !== n) return `角色共 ${sum} 張，但有 ${n} 位玩家`;
    if (r.wolf < 1 || r.villager < 1 || sum - r.wolf - r.villager < 1) return '至少要有 1 狼人、1 平民、1 神職';
    if (r.wolf * 2 >= n) return '狼人必須少於半數';
    return null;
  }
  setRole(role, n) {
    if (this.phase.name !== 'lobby' || !Object.hasOwn(ROLES, role) || !Number.isInteger(n)) return;
    const max = role === 'wolf' || role === 'villager' ? MAX : 1;
    this.customRoles = true;
    this.roles[role] = Math.max(0, Math.min(max, n));
    this.rev++;
  }
  setRule(key, value) {
    const ok = {
      win: ['side', 'all'], selfSave: ['never', 'first', 'always'], guardSaveDies: [true, false],
      sheriff: [true, false], reveal: [true, false], speech: [45, 60, 90, 120, 180],
    };
    if (this.phase.name !== 'lobby' || !Object.hasOwn(ok, key) || !ok[key].includes(value)) return;
    this.customRules.add(key);
    this.settings[key] = value;
    this.rev++;
  }
  usePreset() { this.customRoles = false; this.customRules.clear(); this.fourth = 'idiot'; this.autoConfig(); this.rev++; }
  setFourth(role) { // 第四神職：白痴或守衛
    if (this.phase.name !== 'lobby' || !['idiot', 'guard'].includes(role)) return;
    this.fourth = role;
    if (this.customRoles) Object.assign(this.roles, { idiot: 0, guard: 0, [role]: 1 });
    else this.autoConfig();
    this.rev++;
  }

  start() {
    if (this.phase.name !== 'lobby') return;
    const err = this.configError();
    if (err) throw new Error(err);
    this.reset();
    const deck = Object.entries(this.roles).flatMap(([r, n]) => Array(n).fill(r));
    for (let i = deck.length - 1; i > 0; i--) {
      const j = Math.floor(this.rng() * (i + 1));
      [deck[i], deck[j]] = [deck[j], deck[i]];
    }
    this.players.forEach((p, i) => (p.role = deck[i]));
    this.say('身分已發放。請按住手機查看自己的身分，記住後按下確認。');
    this.enter('deal', null);
  }

  // ---------- 時間 ----------
  tick(real) {
    const d = this.last == null ? 0 : real - this.last;
    this.last = real;
    if (this.paused) return;
    this.t += d;
    if (this.phase.endsAt != null && this.t >= this.phase.endsAt) this.advance();
  }
  pause(on) {
    if (['lobby', 'over'].includes(this.phase.name) || this.paused === on) return;
    this.paused = on;
    if (!on && this.say_) {
      const ms = this.say(this.say_.text); // 恢復時重播上一句
      if (this.phase.endsAt != null) this.phase.endsAt += ms;
    }
    this.rev++;
  }
  replay() { if (this.say_) this.say(this.say_.text); }

  // 階段時間到，或主持畫面按「下一步」（forced）
  advance(forced = false) {
    const ph = this.phase;
    switch (ph.name) {
      case 'deal': return this.startNight();
      case 'night': return this.nightNext(forced);
      case 'notice': return ph.then();
      case 'signup': return this.endSignup();
      case 'speech': return this.nextSpeaker();
      case 'order': return this.startDaySpeech('cw');
      case 'vote': return this.endVote();
      case 'skill': return this.nextQueue();
      case 'badge': return this.passBadge(null);
      case 'words': return this.nextQueue();
    }
  }

  // ---------- 夜晚 ----------
  startNight() {
    this.day++;
    this.lastVote = null;
    this.night = { guard: null, picks: {}, kill: null, save: false, poison: null, check: null };
    const steps = NIGHT_ORDER.filter((r) => this.roles[r] > 0);
    this.enter('night', this.say(this.mood('night') + '天黑請閉眼。') + 2500, { sub: 'intro', steps, i: -1 });
  }
  nightNext(forced) {
    const { sub, steps, i } = this.phase;
    // 狼人不能空刀：沒有人選目標就持續等待並催促，只有主持能強制跳過
    if (sub === 'open' && steps[i] === 'wolf' && !forced && !Object.keys(this.night.picks).length) {
      this.phase.endsAt = this.t + this.say('狼人請盡快選擇今晚要襲擊的對象。') + 30000;
      return;
    }
    if (sub === 'open') {
      const role = steps[i];
      if (!this.phase.done && !forced && this.holders(role).length) this.keepPace(); // 逾時
      if (role === 'wolf') this.settleWolves();
      const ms = this.say(`${ROLES[role].name}請閉眼。`) + 1500;
      return this.enter('night', ms, { sub: 'close', steps, i });
    }
    if (i + 1 >= steps.length) return this.dawn();
    const role = steps[i + 1];
    const base = this.say(OPEN_LINE[role]);
    const live = this.holders(role).length > 0;
    // 角色已出局時仍照常叫人，並模仿他活著時的速度，否則聽時間長短就猜得出誰出局
    const wait = base + (live ? this.rand(6000, 10000) : this.fakePace(role));
    const max = live ? base + (role === 'wolf' ? 90000 : 60000) : wait;
    this.enter('night', max, { sub: 'open', steps, i: i + 1, role, minAt: this.t + wait, from: this.t + base, done: false });
  }
  fakePace(role) {
    const past = this.pace[role];
    if (!past) return this.rand(6000, 14000);
    const one = past[Math.floor(this.rng() * past.length)];
    return Math.min(30000, Math.max(6000, one + this.rand(-2000, 2000)));
  }
  keepPace() { (this.pace[this.phase.role] ??= []).push(this.phase.endsAt - this.phase.from); }
  nightDone() {
    this.phase.done = true;
    this.phase.endsAt = Math.max(this.t, this.phase.minAt);
    this.keepPace();
    this.rev++;
  }
  settleWolves() {
    const count = new Map();
    for (const w of this.holders('wolf')) {
      const pick = this.night.picks[w.id];
      if (pick) count.set(pick.target, (count.get(pick.target) || 0) + 1);
    }
    if (!count.size) return;
    const top = Math.max(...count.values());
    const tied = [...count].filter(([, n]) => n === top).map(([k]) => k);
    this.night.kill = tied[Math.floor(this.rng() * tied.length)];
  }
  dawn() {
    const n = this.night, dead = new Map();
    if (n.kill) {
      const guarded = n.guard === n.kill;
      if (guarded && n.save ? this.settings.guardSaveDies : !guarded && !n.save) dead.set(n.kill, 'wolf');
    }
    if (n.poison) dead.set(n.poison, 'poison');
    this.lastGuard = n.guard;
    this.pendingDeaths = [...dead];
    const bits = [];
    if (this.roles.guard) bits.push(`守護 ${n.guard ? this.tag(n.guard) : '無'}`);
    bits.push(`狼刀 ${n.kill ? this.tag(n.kill) : '未選擇'}`);
    if (n.save) bits.push('女巫使用解藥');
    if (n.poison) bits.push(`女巫毒 ${this.tag(n.poison)}`);
    if (n.check) bits.push(`查驗 ${this.tag(n.check)}`);
    this.history.push({ day: this.day, text: bits.join('，') });
    this.notice('天亮了，請大家睜開眼睛。', () => {
      if (this.day === 1 && this.settings.sheriff) this.startSignup();
      else this.announceDeaths();
    }, { hold: 1500, lead: this.mood('dawn') });
  }

  announceDeaths(after = 'speech') {
    const deaths = this.pendingDeaths;
    this.pendingDeaths = [];
    const ids = this.sortSeats(deaths.map(([id]) => id));
    for (const [id, cause] of deaths) this.die(id, cause, 'night');
    this.nightDead = ids;
    const text = ids.length ? `昨天晚上，${this.tags(ids)}玩家死亡。` : '昨天晚上是平安夜，沒有人死亡。';
    this.note(ids.length ? `夜晚死亡：${this.tags(ids)}` : '平安夜');
    this.notice(text, () => {
      if (this.checkWin('wolf')) return;
      this.queue = this.deathQueue(ids, this.day === 1);
      this.after = after;
      this.nextQueue();
    }, { lead: this.mood(ids.length ? 'death' : 'peace') });
  }

  // ---------- 死亡處理 ----------
  die(id, cause, at = 'day') {
    const p = this.p(id);
    p.alive = false;
    p.cause = cause;
    p.diedAt = at;
    if (this.settings.reveal) p.revealed = true;
  }
  deathQueue(ids, words) {
    // 每位死者都要按確認，獵人才不會因為流程不同而曝光
    return [
      ...ids.map((id) => ({ type: 'skill', id })),
      ...ids.map((id) => ({ type: 'badge', id })),
      ...(words ? ids.map((id) => ({ type: 'words', id })) : []),
    ];
  }
  nextQueue() {
    const q = this.queue.shift();
    if (!q) return this.after === 'night' ? this.startNight() : this.startOrder();
    if (q.type === 'badge' && this.sheriff !== q.id) return this.nextQueue();
    if (q.type === 'skill') {
      const base = this.say(`${this.tag(q.id)}玩家，請在手機上確認死亡技能。`);
      this.enter('skill', base + 30000, { id: q.id, minAt: this.t + base + this.rand(4000, 7000) });
    } else if (q.type === 'badge') {
      this.enter('badge', this.say(`警長${this.tag(q.id)}，請移交或撕毀警徽。`) + 30000, { id: q.id });
    } else {
      this.enter('words', this.say(`請${this.tag(q.id)}玩家發表遺言。`) + this.settings.speech * 1000, { id: q.id });
    }
  }
  // 沒開槍或沒技能都等滿一小段時間，避免從按得快慢猜出獵人
  skillDone() {
    this.phase.done = true;
    this.phase.endsAt = Math.max(this.t, this.phase.minAt);
    this.rev++;
  }
  shoot(id, target) {
    const p = this.p(id);
    p.revealed = true;
    this.die(target, 'shot');
    this.note(`${this.tag(id)}獵人開槍帶走 ${this.tag(target)}`);
    this.queue.unshift({ type: 'badge', id: target });
    // 同時死亡的人不會被重複處理，因為開槍對象必須存活
    this.notice(`${this.tag(id)}玩家發動獵人技能，帶走${this.tag(target)}玩家。`, () => {
      if (!this.checkWin('good')) this.nextQueue();
    });
  }
  passBadge(target) {
    const from = this.phase.id;
    this.sheriff = target;
    if (!target) this.badgeGone = true;
    const text = target ? `警徽移交給${this.tag(target)}玩家。` : '警徽被撕毀，本局不再有警長。';
    this.note(`${this.tag(from)}${target ? `將警徽交給 ${this.tag(target)}` : '撕毀警徽'}`);
    this.notice(text, () => this.nextQueue());
  }

  // ---------- 警長競選 ----------
  startSignup() {
    this.signups = [];
    this.withdrawn = [];
    this.enter('signup', this.say('現在開始競選警長，請在手機上選擇是否上警。') + 20000, { answers: {} });
  }
  endSignup() {
    this.signups = this.sortSeats(Object.entries(this.phase.answers).filter(([, v]) => v).map(([k]) => k));
    const n = this.signups.length;
    const none = (t) => this.notice(t, () => this.announceDeaths());
    if (n === 0) return none('沒有人上警，本局沒有警長。');
    if (n === 1) return this.electSheriff(this.signups[0]);
    if (n === this.players.length) return none('所有人都上警，無人可以投票，本局沒有警長。');
    const first = Math.floor(this.rng() * n);
    const order = [...this.signups.slice(first), ...this.signups.slice(0, first)];
    this.notice(`上警的有${this.tags(this.signups)}。`, () => this.startSpeech(order, 'sheriff'));
  }
  electSheriff(id) {
    this.sheriff = id;
    this.note(`${this.tag(id)}當選警長`);
    this.notice(`恭喜${this.tag(id)}玩家當選警長。`, () => this.announceDeaths(), { votes: this.lastVote });
  }

  // ---------- 發言 ----------
  startOrder() {
    if (this.sheriff) {
      return this.enter('order', this.say('請警長選擇發言順序。') + 20000, { id: this.sheriff });
    }
    this.startDaySpeech('cw');
  }
  startDaySpeech(dir) {
    const n = this.players.length;
    let from;
    if (this.sheriff) from = this.p(this.sheriff).seat;
    else if (this.nightDead?.length) from = this.p(this.nightDead[0]).seat;
    else from = Math.floor(this.rng() * n) + 1;
    const order = [];
    for (let k = 1; k <= n; k++) {
      const seat = ((from - 1 + (dir === 'cw' ? k : -k) + n * 2) % n) + 1;
      const p = this.players.find((x) => x.seat === seat);
      if (p.alive) order.push(p.id);
    }
    this.startSpeech(order, 'day'); // 警長自然排在最後
  }
  startSpeech(order, kind) { this.speakAt(order, kind, 0); }
  speakAt(order, kind, i) {
    if (kind === 'sheriff') while (i < order.length && this.withdrawn.includes(order[i])) i++;
    if (i >= order.length) return this.afterSpeech(order, kind);
    const ms = this.say(`請${this.tag(order[i])}玩家發言。`) + this.settings.speech * 1000;
    this.enter('speech', ms, { kind, order, i, id: order[i] });
  }
  // 發言時公開報查驗或懷疑對象；任何身分都能用，不檢查真假
  state(id, target, kind) {
    const ph = this.phase, t = this.p(target);
    if (!['speech', 'words'].includes(ph.name) || ph.id !== id) throw new Error('輪到你發言時才能表態');
    if (!t || t.id === id || !['good', 'bad', 'doubt'].includes(kind)) throw new Error('無效的表態');
    const type = (k) => (k === 'doubt' ? 'doubt' : 'check');
    // 同一天只保留最新的一個查驗與一個懷疑
    this.statements = this.statements.filter((s) => !(s.by === id && s.day === this.day && type(s.kind) === type(kind)));
    this.statements.push({ day: this.day, by: id, target, kind });
    this.rev++;
    return kind === 'doubt' ? `我懷疑${this.tag(target)}。` : `我是預言家，我查驗的${this.tag(target)}是${kind === 'bad' ? '狼人' : '好人'}。`;
  }
  // 電腦玩家的發言：由公共螢幕念出，念完自動結束
  speakLine(id, text) {
    const ph = this.phase;
    if (!['speech', 'words'].includes(ph.name) || ph.id !== id || ph.line) return;
    ph.line = text;
    this.note(`${this.tag(id)}：${text}`);
    ph.endsAt = this.t + this.say(`${this.tag(id)}說，${text}`) + 1200;
  }
  nextSpeaker() {
    const { order, kind, i } = this.phase;
    this.speakAt(order, kind, i + 1);
  }
  afterSpeech(order, kind) {
    if (kind === 'sheriff') {
      const left = this.signups.filter((id) => !this.withdrawn.includes(id));
      if (left.length === 0) return this.notice('所有候選人都退水，本局沒有警長。', () => this.announceDeaths());
      if (left.length === 1) return this.electSheriff(left[0]);
      return this.startVote('sheriff', left);
    }
    if (kind === 'day') {
      const c = this.alive().filter((p) => p.canVote).map((p) => p.id); // 已翻牌的白痴不再列入
      return this.startVote('day', c);
    }
    this.startVote(kind, order);
  }

  // ---------- 投票 ----------
  isSheriffKind(kind) { return kind.startsWith('sheriff'); }
  startVote(kind, candidates) {
    let voters = this.alive().filter((p) => p.canVote).map((p) => p.id);
    if (this.isSheriffKind(kind)) voters = this.players.map((p) => p.id).filter((id) => !this.signups.includes(id));
    if (kind === 'day_pk') voters = voters.filter((id) => !candidates.includes(id));
    if (!voters.length) return this.noResult(kind, '沒有人可以投票');
    const line = this.isSheriffKind(kind) ? '請投票選出警長。' : '請投票選擇要放逐的對象。';
    this.enter('vote', this.say(line) + 30000, { kind, candidates, voters, votes: {} });
  }
  noResult(kind, why, votes) {
    if (this.isSheriffKind(kind)) return this.notice(`${why}，本局沒有警長。`, () => this.announceDeaths(), { votes, hold: 4000 });
    this.note('無人被放逐');
    this.notice(`${why}，今天沒有人被放逐。`, () => this.startNight(), { votes, hold: 4000 });
  }
  endVote() {
    const { kind, candidates, voters, votes } = this.phase;
    const day = !this.isSheriffKind(kind);
    const rows = candidates.map((target) => {
      const by = this.sortSeats(voters.filter((v) => votes[v] === target));
      return { target, by, n: by.reduce((s, v) => s + (day && v === this.sheriff ? 1.5 : 1), 0) };
    }).filter((r) => r.n).sort((a, b) => b.n - a.n);
    const result = { kind, rows, abstain: this.sortSeats(voters.filter((v) => !votes[v])) };
    this.lastVote = result;
    if (day) this.votes.push({ day: this.day, ...result });
    this.note(`${day ? '放逐' : '警長'}投票：${rows.map((r) => `${this.tag(r.target)} ${r.n} 票（${this.tags(r.by)}）`).join('；') || '全員棄票'}`);
    if (!rows.length) return this.noResult(kind, '所有人都棄票', result);
    const top = rows.filter((r) => r.n === rows[0].n).map((r) => r.target);
    if (top.length === 1) return day ? this.exile(top[0], result) : this.electSheriff(top[0]);
    if (kind.endsWith('_pk')) return this.noResult(kind, '再次平票', result);
    const ids = this.sortSeats(top);
    this.notice(`${this.tags(ids)}平票，請平票玩家再次發言。`, () => this.startSpeech(ids, `${kind}_pk`), { votes: result, hold: 4000 });
  }
  exile(id, votes) {
    const p = this.p(id);
    if (p.role === 'idiot' && !p.revealed) {
      p.revealed = true;
      p.canVote = false;
      this.note(`${this.tag(id)}翻牌白痴，免於放逐`);
      return this.notice(`${this.tag(id)}玩家翻牌，身分是白痴，免於放逐，但失去投票權。`, () => {
        this.queue = [{ type: 'badge', id }];
        this.after = 'night';
        this.nextQueue();
      }, { votes, hold: 3000 });
    }
    this.die(id, 'vote');
    this.note(`${this.tag(id)}被放逐`);
    this.notice(`${this.tag(id)}玩家得票最高，被放逐出局。`, () => {
      if (this.checkWin('good')) return;
      this.queue = this.deathQueue([id], true);
      this.after = 'night';
      this.nextQueue();
    }, { votes, hold: 4000 });
  }

  explode(id) {
    const p = this.p(id);
    if (this.phase.name !== 'speech') throw new Error('只有發言階段可以自爆');
    if (p.role !== 'wolf' || !p.alive) throw new Error('只有存活的狼人可以自爆');
    const election = this.isSheriffKind(this.phase.kind);
    // 競選期間自爆：先公布昨夜死訊，再直接進入夜晚，警徽流失
    const pending = this.pendingDeaths.filter(([d]) => d !== id);
    this.die(id, 'explode');
    p.revealed = true;
    this.note(`${this.tag(id)}狼人自爆`);
    this.notice(`${this.tag(id)}玩家狼人自爆，${election ? '本局沒有警長，' : ''}立刻進入黑夜。`, () => {
      // 昨夜死亡發生在自爆之前，先公布死訊再判斷勝負
      if (election) { this.pendingDeaths = pending; return this.announceDeaths('night'); }
      if (this.checkWin('good')) return;
      this.queue = [{ type: 'badge', id }];
      this.after = 'night';
      this.nextQueue();
    });
  }

  // ---------- 勝負 ----------
  checkWin(first) {
    const camp = (c) => this.players.some((p) => p.alive && ROLES[p.role].camp === c);
    const good = !camp('wolf');
    const wolf = this.settings.win === 'side' ? !camp('god') || !camp('villager') : !camp('god') && !camp('villager');
    const w = good && wolf ? first : good ? 'good' : wolf ? 'wolf' : null;
    if (!w) return false;
    this.winner = w;
    this.queue = [];
    this.players.forEach((p) => (p.revealed = true));
    this.say(w === 'good' ? '遊戲結束，好人陣營獲勝。' : '遊戲結束，狼人陣營獲勝。');
    this.enter('over', null);
    return true;
  }

  // ---------- 玩家操作 ----------
  act(id, { type, target = null, phase, kind }) {
    const me = this.p(id);
    if (!me) throw new Error('找不到玩家');
    if (this.paused) throw new Error('遊戲暫停中');
    if (type === 'swap') return this.swap(id, target);
    if (type === 'leave') return this.leave(id);
    if (type === 'explode') return this.explode(id);
    if (type === 'state') {
      const line = this.state(id, target, kind);
      if (line === this.phase.line) return;
      this.phase.line = line;
      this.note(`${this.tag(id)}：${this.phase.line}`);
      return;
    }
    const ph = this.phase;
    if (type === 'withdraw') {
      if (ph.name !== 'speech' || ph.kind !== 'sheriff' || !this.signups.includes(id) || this.withdrawn.includes(id)) throw new Error('現在不能退水');
      this.withdrawn.push(id);
      this.note(`${this.tag(id)}退水`);
      this.rev++;
      if (ph.id === id) this.nextSpeaker();
      return;
    }
    const a = this.actionFor(me);
    // phase 編號可擋下畫面切換瞬間送出的舊操作
    const okType = a && (a.type === type || (type === 'wolfSelect' && a.type === 'wolf') || (type === 'save' && a.save));
    if (!okType || (phase != null && phase !== ph.key)) throw new Error('現在不能進行這個操作');
    if (a.choices && !a.choices.some(([v]) => v === target)) throw new Error('無效的選項');
    if (a.targets && type !== 'save' && !(target === null ? a.skip : a.targets.includes(target))) throw new Error('不能選擇這個對象');
    const n = this.night;
    switch (type) {
      case 'ack':
        me.ack = true;
        this.rev++;
        if (this.players.every((p) => p.ack)) this.startNight();
        return;
      case 'guard': n.guard = target; return this.nightDone();
      case 'wolfSelect': // 只是讓同伴看到，尚未確認
        n.picks[id] = { target, ok: false }; this.rev++; return;
      case 'wolf': {
        n.picks[id] = { target, ok: true };
        const all = this.holders('wolf').map((w) => n.picks[w.id]);
        if (all.every((x) => x?.ok && x.target === target)) this.nightDone();
        this.rev++;
        return;
      }
      case 'save': n.save = true; this.potions.heal = false; me.notes.push(`第 ${this.day} 夜：解藥救 ${this.tag(n.kill)}`); return this.nightDone();
      case 'poison':
        if (target) { n.poison = target; this.potions.poison = false; me.notes.push(`第 ${this.day} 夜：毒藥毒 ${this.tag(target)}`); }
        return this.nightDone();
      case 'check': {
        n.check = target;
        const bad = this.p(target).role === 'wolf';
        me.notes.push(`第 ${this.day} 夜：${this.tag(target)}是${bad ? '狼人' : '好人'}`);
        this.rev++;
        return;
      }
      case 'checked': return this.nightDone();
      case 'signup':
        ph.answers[id] = target === 'yes';
        this.rev++;
        if (Object.keys(ph.answers).length === this.players.length) this.endSignup();
        return;
      case 'endSpeech': return this.advance();
      case 'order': return this.startDaySpeech(target);
      case 'vote':
        ph.votes[id] = target;
        this.rev++;
        if (Object.keys(ph.votes).length === ph.voters.length) this.endVote();
        return;
      case 'shoot': return target ? this.shoot(id, target) : this.skillDone();
      case 'skillAck': return this.skillDone();
      case 'badge': return this.passBadge(target);
    }
  }

  // 目前這位玩家能做什麼；手機只負責把它畫出來
  actionFor(me) {
    const ph = this.phase, n = this.night;
    const living = this.alive().map((p) => p.id);
    const others = living.filter((x) => x !== me.id);
    const pick = (type, title, targets, confirm, skip, extra) => ({ ui: 'pick', type, title, targets, confirm, skip, ...extra });
    if (ph.name === 'deal') return me.ack ? null : { ui: 'button', type: 'ack', title: '確認你的身分', hint: '先按住下方按鈕查看，別讓旁人看到。', confirm: '我記住了' };
    if (ph.name === 'night') {
      if (ph.sub !== 'open' || ph.done || !me.alive || me.role !== ph.role) return null;
      if (ph.role === 'guard') return pick('guard', '今晚要守護誰？', living.filter((x) => x !== this.lastGuard), '守護', '空守', { hint: this.lastGuard ? `不能連續守護 ${this.tag(this.lastGuard)}` : null });
      if (ph.role === 'wolf') return this._wolfAction(me, living, pick);
      if (ph.role === 'witch') {
        const victim = this.potions.heal ? n.kill : null;
        const self = victim === me.id;
        const can = victim && (!self || this.settings.selfSave === 'always' || (this.settings.selfSave === 'first' && this.day === 1));
        const hint = !this.potions.heal ? '解藥已用完，無法得知今晚誰被襲擊。'
          : !victim ? '今晚沒有人被襲擊。' : `今晚被襲擊的是 ${this.tag(victim)}${self ? '（你自己）' : ''}。${self && !can ? '依規則不能自救。' : ''}`;
        const drug = [can && '解藥', this.potions.poison && '毒藥'].filter(Boolean).join('或');
        return pick('poison', drug ? `要使用${drug}嗎？` : '今晚沒有藥可以使用', this.potions.poison ? others : [], '使用毒藥', drug ? `不使用${drug}` : '知道了', { hint, save: can ? `使用解藥救 ${this.tag(victim)}` : null });
      }
      if (n.check) {
        const bad = this.p(n.check).role === 'wolf';
        return { ui: 'button', type: 'checked', title: `${this.tag(n.check)}是${bad ? '狼人' : '好人'}`, tone: bad ? 'bad' : 'good', confirm: '我知道了' };
      }
      return pick('check', '今晚要查驗誰？', others, '查驗', null);
    }
    if (ph.name === 'signup' && !(me.id in ph.answers)) return { ui: 'choice', type: 'signup', title: '要競選警長嗎？', choices: [['yes', '上警'], ['no', '不上警']] };
    if (ph.name === 'vote' && ph.voters.includes(me.id) && !(me.id in ph.votes)) {
      return pick('vote', this.isSheriffKind(ph.kind) ? '投給誰當警長？' : '要放逐誰？', ph.candidates, '投票', '棄票');
    }
    if (ph.id !== me.id) return null;
    if (ph.name === 'speech' || ph.name === 'words') return { ui: 'button', type: 'endSpeech', title: ph.name === 'words' ? '請發表遺言' : '輪到你發言', confirm: '結束發言' };
    if (ph.name === 'order') return { ui: 'choice', type: 'order', title: '從哪一邊開始發言？', hint: '你會最後發言。', choices: [['cw', '座號遞增'], ['ccw', '座號遞減']] };
    if (ph.name === 'badge') return pick('badge', '警徽要交給誰？', living.filter((x) => this.p(x).canVote), '移交警徽', '撕毀警徽');
    if (ph.name === 'skill') {
      if (ph.done) return null;
      if (me.role === 'hunter' && me.cause !== 'poison') return pick('shoot', '要開槍帶走誰？', living, '開槍', '不開槍');
      return { ui: 'button', type: 'skillAck', title: '你已出局', hint: me.role === 'hunter' ? '你被毒死，無法開槍。' : '你沒有死亡技能，請直接繼續。', confirm: '繼續' };
    }
    return null;
  }
  _wolfAction(me, living, pick) {
    const n = this.night;
    const mates = this.holders('wolf').filter((w) => w.id !== me.id).map((w) => ({ id: w.id, target: n.picks[w.id]?.target ?? null, chosen: !!n.picks[w.id], ok: !!n.picks[w.id]?.ok }));
    return pick('wolf', '今晚要襲擊誰？', living, '確認襲擊', null, { hint: mates.length ? '所有狼人確認同一個目標才算數。' : null, mates, mine: n.picks[me.id] || null });
  }

  // ---------- 對外畫面 ----------
  publicView() {
    const ph = this.phase, night = ph.name === 'night';
    const phase = { name: ph.name, key: ph.key };
    // 夜晚不傳剩餘時間，否則能推測該角色是否還活著
    if (!night && ph.name !== 'notice' && ph.endsAt != null) phase.remaining = Math.max(0, ph.endsAt - this.t);
    if (night) { phase.sub = ph.sub; phase.role = ph.role || null; }
    for (const k of ['kind', 'id', 'order', 'i', 'text', 'line', 'candidates', 'voters', 'votes']) if (k in ph && ph.name !== 'vote') phase[k] = ph[k];
    if (ph.name === 'vote') Object.assign(phase, { kind: ph.kind, candidates: ph.candidates, voters: ph.voters, voted: Object.keys(ph.votes) });
    if (ph.name === 'signup') phase.count = Object.keys(ph.answers).length;
    if (ph.name === 'deal') phase.count = this.players.filter((p) => p.ack).length;
    if (ph.name === 'speech' && ph.kind === 'sheriff') phase.withdrawn = this.withdrawn;
    return {
      phase, day: this.day, paused: this.paused, sheriff: this.sheriff, winner: this.winner, log: this.log,
      statements: this.statements, votes: this.votes,
      roles: this.roles, settings: this.settings,
      players: this.players.map((p) => ({
        id: p.id, seat: p.seat, name: p.name, bot: p.bot, alive: p.alive, diedAt: p.diedAt, canVote: p.canVote, role: p.revealed ? p.role : null,
      })),
      history: this.winner ? this.history : null,
    };
  }
  hostView() {
    return { ...this.publicView(), say: this.say_, configError: this.phase.name === 'lobby' ? this.configError() : null, custom: this.customRoles || this.customRules.size > 0 };
  }
  playerView(id) {
    const me = this.p(id);
    if (!me) return null;
    const ph = this.phase;
    return {
      ...this.publicView(),
      me: {
        id, seat: me.seat, role: me.role, alive: me.alive, notes: me.notes,
        mates: me.role === 'wolf' ? this.players.filter((p) => p.role === 'wolf' && p.id !== id).map((p) => p.id) : [],
        canState: !this.paused && ['speech', 'words'].includes(ph.name) && ph.id === id && this.players.some((p) => p.bot && p.alive),
        canWithdraw: ph.name === 'speech' && ph.kind === 'sheriff' && this.signups.includes(id) && !this.withdrawn.includes(id),
      },
      action: this.paused ? null : this.actionFor(me),
    };
  }
}
