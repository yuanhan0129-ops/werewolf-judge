// 網頁版連線：公共螢幕的瀏覽器就是主機，手機透過 WebRTC 直接連過來。
// PeerJS 的公共服務只負責讓雙方找到彼此，遊戲內容不經過它。
const PREFIX = 'langrensha-';
const BEAT = 4000, DEAD = 12000;
const CHARS = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const newRoom = () => [...crypto.getRandomValues(new Uint8Array(6))].map((n) => CHARS[n % CHARS.length]).join('');
export const cleanRoom = (s) => String(s || '').toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 6);

export function create({ status, unwrap }) {
  return { player: createPlayer(status, unwrap), host: () => createHost(status, unwrap) };
}

function createPlayer(status, unwrap) {
  const room = cleanRoom(new URLSearchParams(location.search).get('r'));
  let peer, conn, seen = 0, seq = 0, sub = null, retry, attempt = 0, missing = false;
  const waiting = new Map(), openers = new Set();
  const ready = () => conn?.open;
  function dial() {
    clearTimeout(retry);
    const mine = ++attempt;
    peer?.destroy();
    conn = null;
    seen = performance.now();
    peer = new Peer();
    const again = (ms = 1500) => {
      if (mine !== attempt) return;
      if (sub) status(false);
      clearTimeout(retry);
      retry = setTimeout(dial, ms);
    };
    peer.on('error', (e) => { missing = e.type === 'peer-unavailable'; again(); });
    peer.on('open', () => {
      if (mine !== attempt) return;
      const c = (conn = peer.connect(PREFIX + room, { reliable: true, serialization: 'json' }));
      c.on('open', () => {
        if (mine !== attempt) return;
        missing = false;
        seen = performance.now();
        status(true);
        if (sub) c.send({ t: 'sub', token: sub.token });
        for (const f of openers) f();
        openers.clear();
      });
      c.on('data', (m) => {
        if (mine !== attempt) return;
        seen = performance.now();
        if (m.t === 'res') { waiting.get(m.n)?.(m.out); waiting.delete(m.n); }
        if (m.t === 'view' && sub) sub.onData(m.d);
      });
      c.on('close', () => again(300));
    });
  }
  if (room) {
    dial();
    setInterval(() => {
      if (ready()) conn.send({ t: 'ping' });
      if (!document.hidden && performance.now() - seen > DEAD) { if (sub) status(false); dial(); }
    }, BEAT);
    document.addEventListener('visibilitychange', () => { if (!document.hidden && performance.now() - seen > BEAT + 2000) dial(); });
  }
  const until = (ms) => ready() ? Promise.resolve() : new Promise((ok, no) => {
    openers.add(ok);
    setTimeout(() => { openers.delete(ok); no(new Error(missing ? '找不到這個房間，請確認公共螢幕開著' : '連不上公共螢幕，請檢查網路')); }, ms);
  });
  return {
    room,
    async post(path, data) {
      await until(12000);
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

  let peer;
  function open() {
    peer = new Peer(PREFIX + room);
    peer.on('open', () => status(true));
    peer.on('connection', serve);
    // 與配對服務斷線不影響已連上的手機，只是新的人暫時進不來
    peer.on('disconnected', () => { status(false); setTimeout(() => { if (!peer.destroyed && peer.disconnected) peer.reconnect(); }, 2000); });
    peer.on('error', (e) => {
      if (['unavailable-id', 'server-error', 'socket-error', 'socket-closed', 'network'].includes(e.type)) {
        status(false);
        if (peer.destroyed || !peer.open) { const old = peer; setTimeout(() => { if (peer === old && !peer.open && !hub.phones.size) { peer.destroy(); open(); } }, 3000); }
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
  addEventListener('beforeunload', (e) => { if (hub.game.players.length) e.preventDefault(); });
  return {
    room,
    url: new URL(`./?r=${room}`, location.href).href,
    cmd: async (data) => unwrap(hub.host(data)),
    connect: (onData) => hub.attachHost(onData),
  };
}
