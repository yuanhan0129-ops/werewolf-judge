// 遊戲主機：管理一局遊戲與所有連線。伺服器版在 Node 執行，網頁版在公共螢幕的瀏覽器執行。
import { Game } from './game.js';

export class Hub {
  constructor() {
    this.game = new Game();
    this.hosts = new Set();   // send(view)
    this.phones = new Map();  // playerId -> Set<send>
    this.sentRev = -1;
    this.last = null;
    this.clock = 0;
    this.goneFor = 0;
  }
  find(token) { return this.game.players.find((p) => p.token === token); }
  broadcast() {
    const g = this.game;
    this.sentRev = g.rev;
    const online = Object.fromEntries(g.players.map((p) => [p.id, !!this.phones.get(p.id)?.size]));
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
    if (this.game.rev !== this.sentRev) this.broadcast();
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
        case 'start': g.start(); break;
        case 'next': if (!g.paused) g.advance(true); break;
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
