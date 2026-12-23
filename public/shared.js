export const ROLE = {
  wolf: ['狼人', '每晚與同伴共同襲擊一人。'],
  seer: ['預言家', '每晚查驗一人是好人還是狼人。'],
  witch: ['女巫', '解藥、毒藥各一瓶，同一晚只能用一瓶。'],
  hunter: ['獵人', '出局時可開槍帶走一人，被毒死除外。'],
  idiot: ['白痴', '被投票放逐時翻牌免死，但失去投票權。'],
  guard: ['守衛', '每晚守護一人，不能連續守護同一人。'],
  villager: ['平民', '沒有技能，靠發言與投票找出狼人。'],
};
// 版畫風格角色圖：背景刻線 + 剪影
const ART = {
  wolf: '<path d="M22 34 34 48 50 42 66 48 78 34 80 66 68 84 58 100 50 106 42 100 32 84 20 66Z"/><path class="cut" d="M32 64 44 70 34 72ZM68 64 56 70 66 72ZM45 90h10l-5 6ZM50 48v26M42 52l3 14M58 52l-3 14M26 52l4 8M74 52l-4 8"/>',
  seer: '<path d="M10 70Q50 32 90 70 50 108 10 70Z"/><circle class="cut" cx="50" cy="70" r="17"/><circle cx="50" cy="70" r="9"/><path d="M48 40 50 18 52 40ZM28 46 18 28 32 43ZM72 46 82 28 68 43Z"/>',
  witch: '<path d="M42 26h16v6h-3v18l19 40q5 14-9 16H35q-14-2-9-16l19-40V32h-3Z"/><path class="cut" d="M35 80h30l5 12q2 8-6 8H36q-8 0-6-8Z"/><circle cx="44" cy="90" r="3"/><circle cx="56" cy="86" r="2"/><circle cx="53" cy="94" r="2.5"/>',
  hunter: '<path d="M48 22h4v84h-4ZM50 14 58 30H42Z"/><path d="M14 58Q50 14 86 58L80 58Q50 28 20 58Z"/><path d="M16 56 50 82 84 56 84 59 50 87 16 59ZM42 96l16 12v6L42 102ZM42 88l16 12v5L42 94Z"/>',
  idiot: '<path d="M26 66Q14 34 6 58 18 20 50 48 82 20 94 58 86 34 74 66L72 92Q50 116 28 92Z"/><circle cx="7" cy="63" r="5"/><circle cx="93" cy="63" r="5"/><path class="cut" d="M34 72q6-7 12 0-6 4-12 0ZM54 72q6-7 12 0-6 4-12 0ZM34 86q16 16 32 0-16 8-32 0Z"/>',
  guard: '<path d="M50 24 82 34V66Q80 94 50 110 20 94 18 66V34Z"/><path class="cut" d="M47 38h6v20h16v6H53v34h-6V64H31v-6h16Z"/>',
  villager: '<path d="M44 20q6-8 12 0v8h-3v-6q-3-3-6 0v6h-3ZM34 30h32l6 12H28ZM30 46h40v48H30ZM26 98h48v8H26Z"/><path class="cut" d="M36 50h28v40H36Z"/><path d="M50 54q14 18 5 32H45q-9-10 5-32Z"/>',
};
const hatch = Array.from({ length: 30 }, (_, i) => `M${i % 2 ? 2 : 7} ${4 + i * 4}H${i % 3 ? 98 : 93}`).join('');
export const art = (role) => `<svg class="art" viewBox="0 0 100 124" aria-hidden="true"><path class="hatch" d="${hatch}"/><g>${ART[role]}</g></svg>`;

export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const $ = (s, el = document) => el.querySelector(s);
export const seatOf = (v, id) => v.players.find((p) => p.id === id)?.seat;
export const tag = (v, id) => `${seatOf(v, id)}號`;
export const nameTag = (v, id) => `${tag(v, id)} ${esc(v.players.find((p) => p.id === id)?.name ?? '')}`;

export async function post(path, data) {
  let r;
  try { r = await fetch(path, { method: 'POST', body: JSON.stringify(data) }); } catch { throw new Error('連不上伺服器，請檢查 Wi‑Fi'); }
  const j = await r.json();
  if (!r.ok) throw new Error(j.error);
  return j;
}
let toastTimer;
export function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('on'), 2600);
}
// 手機鎖屏再打開後連線常已失效，回到前景時一律重連
export function connect(url, onData) {
  let es, seen = performance.now();
  const status = (ok) => document.body.classList.toggle('offline', !ok);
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
  const again = () => { if (!document.hidden) open(); };
  document.addEventListener('visibilitychange', again);
  // Wi‑Fi 無聲失聯時瀏覽器不會通知；伺服器每 4 秒送心跳，12 秒沒收到就主動重連
  const watch = setInterval(() => { if (!document.hidden && performance.now() - seen > 12000) { status(false); open(); } }, 1000);
  return () => { clearInterval(watch); es.close(); document.removeEventListener('visibilitychange', again); };
}
// 防休眠：鎖屏或切換 App 後會失效，所以回到前景時重新啟動；若被瀏覽器擋下，下次點擊再試
export function keepAwake() {
  if (!window.NoSleep) return;
  const ns = new NoSleep();
  let on = false;
  const go = async () => { if (on) return; on = true; try { await ns.enable(); } catch { on = false; } };
  document.addEventListener('click', go);
  document.addEventListener('visibilitychange', () => { on = false; if (!document.hidden) go(); });
}
const calm = matchMedia('(prefers-reduced-motion: reduce)');
export function reveal(root) {
  const els = root.querySelectorAll('[data-in]');
  if (!els.length || !window.gsap || document.hidden) return;
  gsap.from(els, calm.matches ? { opacity: 0, duration: 0.2, clearProps: 'all' }
    : { opacity: 0, y: 18, duration: 0.55, stagger: 0.05, ease: 'power3.out', clearProps: 'all' });
}
let endAt = null;
export function setTimer(v) { endAt = v.phase.remaining == null ? null : performance.now() + v.phase.remaining; paintTimer(v.paused); }
let frozen = false;
function paintTimer(p = frozen) {
  frozen = p;
  if (p && endAt != null) return document.querySelectorAll('.timer').forEach((el) => (el.textContent ||= ''));
  const s = endAt == null ? null : Math.max(0, Math.ceil((endAt - performance.now()) / 1000));
  document.querySelectorAll('.timer').forEach((el) => {
    el.textContent = s == null ? '' : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    el.classList.toggle('low', s != null && s <= 10);
  });
}
setInterval(() => paintTimer(), 250);

export function voteTable(v, r) {
  if (!r) return '';
  const day = !r.kind.startsWith('sheriff');
  return `<table class="votes"><caption>${day ? '放逐投票' : '警長投票'}</caption>${r.rows.map((x) => `<tr><th>${tag(v, x.target)}</th><td>${x.by.map((b) => tag(v, b)).join('、')}</td><td class="num">${x.n} 票</td></tr>`).join('')}${r.abstain.length ? `<tr class="dim"><th>棄票</th><td colspan="2">${r.abstain.map((b) => tag(v, b)).join('、')}</td></tr>` : ''}</table>`;
}
export function overPanel(v) {
  return `<div class="over"><h1 data-in>${v.winner === 'good' ? '好人陣營獲勝' : '狼人陣營獲勝'}</h1>
  <ul class="cards">${v.players.map((p) => `<li data-in class="${p.alive ? '' : 'dead'} ${p.role === 'wolf' ? 'evil' : ''}">${art(p.role)}<b>${p.seat}號 ${esc(p.name)}</b><span>${ROLE[p.role][0]}</span></li>`).join('')}</ul>
  <details data-in><summary>本局紀錄</summary><ol>${Array.from({ length: v.day }, (_, i) => i + 1).map((d) => `<li><b>第 ${d} 天</b>${[...v.history, ...v.log].filter((x) => x.day === d).map((x) => `<p>${x.text}</p>`).join('')}</li>`).join('')}</ol></details></div>`;
}
