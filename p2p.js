// 網頁版連線：公共螢幕的瀏覽器就是主機，手機透過 WebRTC 直接連過來，不必在同一個 Wi‑Fi。
// PeerJS 的公共服務只負責讓雙方找到彼此；直接連線失敗時才經 relay.js 加密轉送。
import { dialRelay, listen } from './relay.js';
const ICE = { iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }] };
const PREFIX = 'langrensha-';
const BEAT = 4000, DEAD = 12000, FIRST = 20000;
const CHARS = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const newRoom = () => [...crypto.getRandomValues(new Uint8Array(6))].map((n) => CHARS[n % CHARS.length]).join('');
export const cleanRoom = (s) => String(s || '').toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 6);

export function create({ status, unwrap }) {
  return { player: createPlayer(status, unwrap), host: () => createHost(status, unwrap) };
}

function createPlayer(status, unwrap) {
  const room = cleanRoom(new URLSearchParams(location.search).get('r'));
  const force = new URLSearchParams(location.search).get('via') === 'relay'; // 測試用：略過直接連線
  let peer, conn, relay, seen = 0, seq = 0, sub = null, retry, wait, attempt = 0, missing = false, relayed = force || sessionStorage.getItem('werewolf-via') === 'relay';
  const waiting = new Map(), openers = new Set();
  const ready = () => conn?.open;
  // 先直接連線，連不上就同時試中繼，先通的那條勝出
  function dial(delay = relayed ? 0 : 5000) {
    clearTimeout(retry);
    clearTimeout(wait);
    const mine = ++attempt;
    peer?.destroy();
    relay?.abort();
    conn = relay = null;
    seen = performance.now();
    const again = (ms) => { if (mine === attempt) { if (sub) status(false); clearTimeout(retry); retry = setTimeout(dial, ms); } };
    const use = (c, via) => {
      c.on('open', () => {
        if (mine !== attempt || conn) return;
        conn = c;
        missing = false;
        relayed = via === 'relay';
        document.body.dataset.via = via;
        sessionStorage.setItem('werewolf-via', via); // 重新整理後不必再等直接連線失敗
        clearTimeout(wait);
        clearTimeout(retry);
        if (via === 'relay') peer?.destroy(); else relay?.abort();
        seen = performance.now();
        status(true);
        if (sub) c.send({ t: 'sub', token: sub.token });
        for (const f of openers) f();
        openers.clear();
      });
      c.on('data', (m) => {
        if (c !== conn) return;
        seen = performance.now();
        if (m.t === 'res') { waiting.get(m.n)?.(m.out); waiting.delete(m.n); }
        if (m.t === 'view' && sub) sub.onData(m.d);
      });
      c.on('close', () => { if (c === conn) again(300); });
    };
    const direct = () => {
      if (mine !== attempt || conn) return;
      peer?.destroy();
      const p = (peer = new Peer({ config: ICE }));
      p.on('error', (e) => {
        if (mine !== attempt || conn || p !== peer) return;
        missing = e.type === 'peer-unavailable';
        startRelay();
        clearTimeout(retry);
        retry = setTimeout(direct, 1500);
      });
      p.on('open', () => { if (mine === attempt && !conn) use(p.connect(PREFIX + room, { reliable: true, serialization: 'json' }), 'direct'); });
    };
    const startRelay = () => {
      if (mine !== attempt || conn || relay) return;
      relay = dialRelay(room);
      use(relay, 'relay');
    };
    if (!force) direct();
    wait = setTimeout(startRelay, delay);
  }
  if (room) {
    dial();
    setInterval(() => {
      if (ready()) conn.send({ t: 'ping' });
      if (!document.hidden && performance.now() - seen > (conn ? DEAD : FIRST)) { if (sub) status(false); dial(); }
    }, BEAT);
    document.addEventListener('visibilitychange', () => { if (!document.hidden && performance.now() - seen > BEAT + 2000) dial(); });
  }
  const until = (ms) => ready() ? Promise.resolve() : new Promise((ok, no) => {
    openers.add(ok);
    const fail = () => { openers.delete(ok); no(new Error(missing ? '找不到這個房間，請確認公共螢幕開著' : '連不上公共螢幕，請檢查網路')); };
    setTimeout(() => { if (missing && !ready()) fail(); }, 8000); // 房號打錯時不必等太久
    setTimeout(fail, ms);
  });
  return {
    room,
    async post(path, data) {
      await until(20000);
      const n = ++seq;
      const out = await new Promise((ok, no) => {
        waiting.set(n, ok);
        conn.send({ t: 'req', n, path, data });
        setTimeout(() => { if (waiting.delete(n)) no(new Error('沒有收到回應，請再試一次')); }, 8000);
      });
      return unwrap(out);
    },
    connect(token, onData) {
      sub = { token, onData };
      if (ready()) conn.send({ t: 'sub', token });
      return () => { if (sub?.token === token) sub = null; };
    },
  };
}

async function createHost(status, unwrap) {
  const { Hub } = await import('./hub.js');
  const hub = new Hub();
  // 重新整理後沿用同一個房號，QR code 不會失效
  const room = sessionStorage.getItem('werewolf-room') || newRoom();
  sessionStorage.setItem('werewolf-room', room);
  setInterval(() => hub.tick(performance.now()), 200);

  let peer, opened;
  function open() {
    opened = false;
    peer = new Peer(PREFIX + room, { config: ICE });
    peer.on('open', () => { opened = true; status(true); });
    peer.on('connection', serve);
    // 與配對服務斷線不影響已連上的手機，只是新的人暫時進不來
    peer.on('disconnected', () => { status(false); setTimeout(() => { if (!peer.destroyed && peer.disconnected) peer.reconnect(); }, 2000); });
    peer.on('error', (e) => {
      if (['unavailable-id', 'server-error', 'socket-error', 'socket-closed', 'network'].includes(e.type)) {
        status(false);
        if (peer.destroyed || !peer.open) { const old = peer; setTimeout(() => { if (peer === old && !peer.open && (peer.destroyed || !opened || !hub.phones.size)) { peer.destroy(); open(); } }, 3000); }
      }
    });
  }
  function serve(c) {
    let detach = () => {}, token = null, seen = performance.now();
    const send = (m) => { if (c.open) c.send(m); };
    const end = () => { clearInterval(watch); detach(); detach = () => {}; };
    const watch = setInterval(() => {
      send({ t: 'ping' });
      if (performance.now() - seen > DEAD) { end(); c.close(); }
    }, BEAT);
    c.on('data', (m) => {
      seen = performance.now();
      if (!m || typeof m !== 'object') return;
      if (m.t === 'req') send({ t: 'res', n: m.n, out: hub.player(m.path, m.data || {}) });
      if (m.t === 'sub' && m.token !== token) {
        detach();
        token = m.token;
        detach = hub.attachPlayer(token, (d) => { send({ t: 'view', d }); if (d.gone) token = null; });
      }
    });
    c.on('close', end);
    c.on('error', end);
  }
  open();
  listen(room, serve).catch(() => {}); // 中繼備援
  addEventListener('beforeunload', (e) => { if (hub.game.players.length) e.preventDefault(); });
  return {
    room,
    url: new URL(`./?r=${room}`, location.href).href,
    cmd: async (data) => unwrap(hub.host(data)),
    connect: (onData) => hub.attachHost(onData),
  };
}
