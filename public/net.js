// 連線層：伺服器版走 HTTP，網頁版（build 時加上 <meta name="p2p">）由瀏覽器互連
export const P2P = !!document.querySelector('meta[name=p2p]');
const status = (ok) => document.body.classList.toggle('offline', !ok);
const unwrap = ([code, data]) => { if (code !== 200) throw new Error(data.error); return data; };

function http() {
  const key = new URLSearchParams(location.search).get('key');
  const send = async (path, data) => {
    let r;
    try { r = await fetch('/api/' + path, { method: 'POST', body: JSON.stringify(data) }); } catch { throw new Error('連不上伺服器，請檢查 Wi‑Fi'); }
    return unwrap([r.status, await r.json()]);
  };
  const connect = (url, onData) => {
    let es, seen = performance.now();
    const open = () => {
      es?.close();
      es = new EventSource(url);
      seen = performance.now();
      es.onopen = () => { seen = performance.now(); status(true); };
      es.addEventListener('ping', () => { seen = performance.now(); });
      es.onmessage = (e) => { seen = performance.now(); const d = JSON.parse(e.data); if (d.gone) es.close(); onData(d); };
      es.onerror = () => { status(false); if (es.readyState === 2) setTimeout(open, 2000); };
    };
    open();
    // 手機鎖屏再打開後連線常已失效，回到前景時一律重連
    const again = () => { if (!document.hidden) open(); };
    document.addEventListener('visibilitychange', again);
    // Wi‑Fi 無聲失聯時瀏覽器不會通知；伺服器每 4 秒送心跳，12 秒沒收到就主動重連
    const watch = setInterval(() => { if (!document.hidden && performance.now() - seen > 12000) { status(false); open(); } }, 1000);
    return () => { clearInterval(watch); es.close(); document.removeEventListener('visibilitychange', again); };
  };
  return {
    player: { post: send, connect: (token, onData) => connect('/events?token=' + token, onData) },
    host: async () => ({
      url: (await (await fetch('/api/info')).json()).url,
      cmd: (data) => send('host', { hostKey: key, ...data }),
      connect: (onData) => connect('/events?key=' + key, onData),
    }),
  };
}

export const net = P2P ? await import('./p2p.js').then((m) => m.create({ status, unwrap })) : http();
