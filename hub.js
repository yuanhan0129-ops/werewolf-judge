// 遊戲主機：管理一局遊戲與所有連線。伺服器版在 Node 執行，網頁版在公共螢幕的瀏覽器執行。
import { Game, MIN } from './game.js';
import { Brain, BOT_NAMES } from './brain.js';

export class Hub {
  constructor() {
    this.game = new Game();
    this.hosts = new Set();   // send(view)
    this.phones = new Map();  // playerId -> Set<send>
    this.brains = new Map(); // 電腦玩家 id -> Brain
    this.sentRev = -1;
    this.last = null;
    this.clock = 0;
    this.goneFor = 0;
  }
  find(token) { return this.game.players.find((p) => p.token === token); }
  broadcast() {
    const g = this.game;
    this.sentRev = g.rev;
    const online = Object.fromEntries(g.players.map((p) => [p.id, p.bot || !!this.phones.get(p.id)?.size]));
    for (const send of this.hosts) send({ ...g.hostView(), online });
    for (const [id, set] of this.phones) {
      const v = g.playerView(id);
      for (const send of set) send(v ? { ...v, online } : { gone: true });
    }
  }
  tick(now) {
    // 電腦睡眠後醒來時，不把整段睡眠時間算進遊戲
    const d = this.last == null ? 0 : Math.min(now - this.last, 2000);
    this.last = now;
    this.goneFor = this.hosts.size ? 0 : this.goneFor + d;
    if (this.goneFor >= 3000) this.game.pause(true); // 沒有公共螢幕就沒有語音，自動暫停
    this.game.tick((this.clock += d));
    this.think();
    if (this.game.rev !== this.sentRev) this.broadcast();
  }
  think() {
    const g = this.game;
    if (g.paused || ['lobby', 'over'].includes(g.phase.name)) return;
    for (const p of g.players) {
      if (!p.bot) continue;
      if (!this.brains.has(p.id)) this.brains.set(p.id, new Brain(g.rng));
      const brain = this.brains.get(p.id), v = g.playerView(p.id);
      const out = brain.step(v, this.clock);
      if (!out) continue;
      if (out.state) g.state(p.id, out.state.target, out.state.kind);
      if (out.say) g.speakLine(p.id, out.say);
      else g.act(p.id, { ...out, phase: v.phase.key });
    }
  }
  addBot() {
    const used = this.game.players.map((p) => p.name);
    this.game.join(BOT_NAMES.find((n) => !used.includes(n)) ?? `電腦${used.length + 1}`, true);
  }
  attachHost(send) {
    this.hosts.add(send);
    this.broadcast();
    return () => this.hosts.delete(send);
  }
  attachPlayer(token, send) {
    const p = this.find(token);
    if (!p) { send({ gone: true }); return () => {}; }
    if (!this.phones.has(p.id)) this.phones.set(p.id, new Set());
    const set = this.phones.get(p.id);
    set.add(send);
    this.broadcast();
    return () => {
      if (!set.delete(send)) return;
      if (!set.size && this.phones.get(p.id) === set) this.phones.delete(p.id);
      this.broadcast();
    };
  }
  // 玩家可用的操作；回傳 [狀態碼, 內容]
  player(path, b) {
    try {
      let out = {};
      if (path === 'join') out = { token: this.game.join(b.name).token };
      else if (path === 'act') {
        const p = this.find(b.token);
        if (!p) return [401, { error: '你不在這局遊戲中' }];
        this.game.act(p.id, b);
      } else return [404, { error: '找不到' }];
      this.broadcast();
      return [200, out];
    } catch (e) { return [400, { error: e.message }]; }
  }
  host(b) {
    const g = this.game;
    try {
      switch (b.cmd) {
        case 'start': g.start(); this.brains.clear(); break;
        case 'bot': this.addBot(); break;
        case 'fill': while (g.players.length < MIN) this.addBot(); break;
        case 'next': if (!g.paused && (b.phase == null || b.phase === g.phase.key)) g.advance(true); break; // 連按兩下只算一次
        case 'pause': g.pause(true); break;
        case 'resume': g.pause(false); break;
        case 'replay': g.replay(); break;
        case 'reset': g.reset(); g.autoConfig(); break;
        case 'kick': g.leave(b.id); break;
        case 'role': g.setRole(b.role, b.n); break;
        case 'rule': g.setRule(b.key, b.value); break;
        case 'fourth': g.setFourth(b.role); break;
        case 'preset': g.usePreset(); break;
      }
      this.broadcast();
      return [200, {}];
    } catch (e) { return [400, { error: e.message }]; }
  }
}
