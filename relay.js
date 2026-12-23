// 備援中繼：手機與公共螢幕無法直接互連時（例如行動網路），改經公共 MQTT 服務轉送。
// 每支手機與主機各自以 ECDH 交換金鑰，內容用 AES-GCM 加密，中繼服務與其他玩家都看不到。
export const BROKERS = ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt'];
const enc = new TextEncoder(), dec = new TextDecoder();
const EC = { name: 'ECDH', namedCurve: 'P-256' };
const b64 = (b) => btoa(Array.from(new Uint8Array(b), (n) => String.fromCharCode(n)).join(''));
const un64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const rand = (n) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (x) => x.toString(16).padStart(2, '0')).join('');

// 最小的 MQTT 3.1.1 客戶端（QoS 0），斷線自動重連
export class Bus {
  constructor(url, topic, onMessage) {
    Object.assign(this, { url, topic, onMessage, ready: false, dead: false });
    this.open();
    this.beat = setInterval(() => { if (this.ready) this.ws.send(new Uint8Array([0xc0, 0])); }, 20000);
  }
  packet(head, ...parts) {
    const len = parts.reduce((n, p) => n + p.length, 0), size = [];
    let n = len;
    do { let b = n % 128; n = Math.floor(n / 128); if (n) b |= 128; size.push(b); } while (n);
    const out = new Uint8Array(1 + size.length + len);
    out.set([head, ...size]);
    let at = 1 + size.length;
    for (const p of parts) { out.set(p, at); at += p.length; }
    this.ws.send(out);
  }
  str(s) { const b = enc.encode(s); return Uint8Array.from([b.length >> 8, b.length & 255, ...b]); }
  open() {
    const ws = (this.ws = new WebSocket(this.url, 'mqtt'));
    let buf = new Uint8Array(0);
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => this.packet(0x10, this.str('MQTT'), [4, 2, 0, 60], this.str('lrs' + rand(8)));
    ws.onclose = () => { this.ready = false; if (!this.dead) this.retry = setTimeout(() => this.open(), 3000); };
    ws.onmessage = (e) => {
      const more = new Uint8Array(e.data), all = new Uint8Array(buf.length + more.length);
      all.set(buf); all.set(more, buf.length); buf = all;
      for (;;) { // 一個封包可能被拆開，也可能多個黏在一起
        let len = 0, at = 1, mul = 1, b;
        do { if (at >= buf.length) return; b = buf[at++]; len += (b & 127) * mul; mul *= 128; } while (b & 128);
        if (buf.length < at + len) return;
        const type = buf[0] >> 4, body = buf.slice(at, at + len);
        buf = buf.slice(at + len);
        if (type === 2) { if (body[1]) return ws.close(); this.packet(0x82, [0, 1], this.str(this.topic), [0]); }
        if (type === 9) { this.ready = true; this.onReady?.(); }
        if (type === 3) { try { this.onMessage(JSON.parse(dec.decode(body.slice(2 + (body[0] << 8) + body[1])))); } catch { /* 忽略看不懂的訊息 */ } }
      }
    };
  }
  pub(topic, data) { if (this.ready && this.ws.readyState === 1) this.packet(0x30, this.str(topic), enc.encode(JSON.stringify(data))); }
  close() { this.dead = true; this.ready = false; clearInterval(this.beat); clearTimeout(this.retry); this.ws.close(); }
}

const base = async (room) => 'langrensha/' + b64(await crypto.subtle.digest('SHA-256', enc.encode('langrensha-' + room))).replace(/[^0-9A-Za-z]/g, '').slice(0, 24);
const pair = async () => { const k = await crypto.subtle.generateKey(EC, false, ['deriveKey']); return { k, pk: b64(await crypto.subtle.exportKey('raw', k.publicKey)) }; };
const agree = async (mine, pk) => crypto.subtle.deriveKey({ name: 'ECDH', public: await crypto.subtle.importKey('raw', un64(pk), EC, false, []) }, mine.k.privateKey, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);

// 與 PeerJS 連線相同的介面：open、send、close、on
class Pipe {
  constructor(put) { this.put = put; this.open = false; this.fns = {}; this.out = this.in = Promise.resolve(); }
  on(name, fn) { (this.fns[name] ??= []).push(fn); }
  emit(name, x) { for (const f of this.fns[name] || []) f(x); }
  start(key) { this.key = key; this.open = true; this.emit('open'); }
  // 加解密是非同步的，排隊以維持順序
  send(m) {
    this.out = this.out.then(async () => {
      if (!this.open) return;
      const iv = crypto.getRandomValues(new Uint8Array(12));
      this.put({ i: b64(iv), d: b64(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, this.key, enc.encode(JSON.stringify(m)))) });
    }).catch(() => {});
  }
  take({ i, d }) {
    this.in = this.in.then(async () => {
      if (this.open) this.emit('data', JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: un64(i) }, this.key, un64(d)))));
    }).catch(() => {});
  }
  close() { if (this.open) { this.open = false; this.emit('close'); } }
}

export async function listen(room, serve, brokers = BROKERS) {
  const root = await base(room), mine = await pair();
  return brokers.map((url) => {
    const pipes = new Map();
    const bus = new Bus(url, root + '/h', async (m) => {
      if (typeof m.c !== 'string' || !/^[0-9a-f]{16}$/.test(m.c)) return;
      const to = `${root}/c/${m.c}`, old = pipes.get(m.c);
      if (m.pk) {
        if (!old) {
          if (pipes.size >= 60) return;
          const p = new Pipe((x) => bus.pub(to, x));
          pipes.set(m.c, p);
          try { const key = await agree(mine, m.pk); serve(p); p.on('close', () => { pipes.delete(m.c); bus.pub(to, { x: 1 }); }); p.start(key); } catch { pipes.delete(m.c); return; }
        }
        bus.pub(to, { pk: mine.pk });
      } else if (!old) bus.pub(to, { x: 1 }); // 主機重新整理過，請手機重新連線
      else if (m.x) old.close();
      else old.take(m);
    });
    return bus;
  });
}

export function dialRelay(room, brokers = BROKERS) {
  let buses = [], timer, won = null, stopped = false;
  const pipe = new Pipe((x) => won.bus.pub(won.to, { c: won.c, ...x }));
  const stop = () => { stopped = true; clearInterval(timer); buses.forEach((b) => b.close()); };
  pipe.on('close', stop);
  pipe.abort = () => { if (won && pipe.open) won.bus.pub(won.to, { c: won.c, x: 1 }); pipe.open = false; stop(); };
  (async () => {
    const root = await base(room), mine = await pair();
    if (stopped) return;
    const lines = brokers.map((url) => {
      const c = rand(8), line = { c, to: root + '/h' };
      line.hello = () => line.bus.pub(line.to, { c, pk: mine.pk });
      line.bus = new Bus(url, `${root}/c/${c}`, async (m) => {
        if (m.pk && !won) {
          won = line;
          clearInterval(timer);
          for (const l of lines) if (l !== line) l.bus.close();
          try { pipe.start(await agree(mine, m.pk)); } catch { stop(); }
        } else if (won === line && m.x) pipe.close();
        else if (won === line && m.d) pipe.take(m);
      });
      line.bus.onReady = () => { if (!won) line.hello(); };
      return line;
    });
    buses = lines.map((l) => l.bus);
    timer = setInterval(() => lines.forEach((l) => l.hello()), 1500);
  })().catch(() => {});
  return pipe;
}
