import { ROLE, art, esc, $, tag, nameTag, toast, reveal, keepAwake, setTimer, voteTable, overPanel } from './shared.js';
import { net, P2P } from './net.js';

// ?p=2 可在同一個瀏覽器用多個分頁扮演不同玩家
const { post, connect, room } = net.player;
const KEY = 'werewolf-token' + (room || '') + (new URLSearchParams(location.search).get('p') || '');
let token = localStorage.getItem(KEY), view = null, picked, sceneKey = '', drawn = '', stop;
const scene = $('#scene');
keepAwake();

const act = async (type, target = null, kind) => {
  try { await post('act', { token, type, target, kind, phase: view.phase.key }); } catch (e) { toast(e.message); }
};

// 網頁版首頁：沒有房號時，選擇開局或輸入房號
function showHome() {
  scene.innerHTML = `<form class="join">${art('wolf')}<h1 data-in>狼人殺</h1>
    <a data-in class="button main" href="host.html">開新遊戲</a>
    <p data-in class="hint">用電腦或平板開新遊戲，當作公共螢幕。</p>
    <label data-in>已經有房號<input name="room" maxlength="6" required autocomplete="off" autocapitalize="characters" enterkeyhint="go"></label>
    <button data-in>加入房間</button></form>`;
  reveal(scene);
  $('form').onsubmit = (e) => { e.preventDefault(); location.search = '?r=' + encodeURIComponent(e.target.room.value.trim()); };
}
function showJoin() {
  view = null; sceneKey = 'join';
  $('#top').hidden = $('#peekBtn').hidden = true;
  document.body.classList.remove('night', 'offline');
  scene.innerHTML = `<form class="join">${art('wolf')}<h1 data-in>狼人殺</h1>
    <label data-in>你的名字<input name="name" maxlength="8" required autocomplete="off" enterkeyhint="go"></label>
    <button data-in class="main">加入遊戲</button></form>`;
  reveal(scene);
  $('form').onsubmit = async (e) => {
    e.preventDefault();
    const b = $('form .main');
    b.disabled = true;
    b.textContent = '連線中';
    try {
      ({ token } = await post('join', { name: e.target.name.value }));
      localStorage.setItem(KEY, token);
      start();
    } catch (err) { toast(err.message); b.disabled = false; b.textContent = '加入遊戲'; }
  };
}
function start() {
  stop?.();
  stop = connect(token, (d) => {
    if (d.gone) { stop?.(); localStorage.removeItem(KEY); token = null; return showJoin(); }
    render(d);
  });
}

// 階段提示：所有人都顯示，讓新手知道現在該做什麼
const TIP = {
  ack: '記住角色與技能。之後隨時可以按住下方按鈕再看一次。',
  guard: '被守護的人今晚不會被狼人殺死，但擋不住毒藥。可以守自己。',
  wolf: '用手勢和同伴溝通，不要出聲。每晚一定要選一個目標，也可以選自己人。時間到時意見不同，以最多人選的為準，票數相同則隨機。',
  poison: '整局只有一瓶解藥和一瓶毒藥，一晚最多用一瓶。不確定時可以先留著。',
  check: '結果只有你看得到，之後可以在身分卡上重看。白天要不要說出來由你決定。',
  checked: '記住結果，按下按鈕後閉眼。',
  signup: '警長的票算 1.5 票，並決定發言順序。上警就要參加競選發言，也不能投警長票。',
  vote: '選一個人後按投票，送出後不能更改。結果會公開誰投給誰。',
  endSpeech: '說說你懷疑誰、相信誰，以及理由。說完就按結束發言。',
  order: '選擇從你的哪一側開始輪流發言。',
  shoot: '選一個人陪你出局，也可以不開槍。開槍會公開你的獵人身分。',
  skillAck: '出局後請不要透露身分或提示別人。',
  badge: '拿到警徽的人成為新警長。撕毀後，本局不再有警長。',
};
const WAIT_TIP = {
  deal: '等大家都看完身分，就會進入第一個夜晚。',
  signup: '全部選完後，會一起公布誰上警。',
  vote: '全部投完後，會一起公布結果。',
  speech: '注意聽發言有沒有矛盾，輪到你之前請不要插話。',
  words: '出局的人最後一次發言，其他人請安靜聽。',
  skill: '每位出局者都要確認，不代表他有技能。',
  badge: '等待警長決定把警徽交給誰。',
  order: '等待警長選擇發言順序。',
};
const tip = (t) => (t ? `<p class="tip">${t}</p>` : '');
const head = (t, hint) => `<h1 data-in>${t}</h1>${hint ? `<p data-in class="hint">${hint}</p>` : ''}`;
const seatBtn = (v, id, extra = '', cls = '') => {
  const p = v.players.find((x) => x.id === id);
  return `<button data-in class="seat ${cls}" data-id="${id}" aria-pressed="${picked === id}"><b>${p.seat}</b><span>${esc(p.name)}${id === v.me.id ? '（你）' : ''}</span>${extra}</button>`;
};

function actionHTML(v, a) {
  if (a.ui === 'button') return `<div class="stack ${a.tone || ''}">${head(a.title, a.hint)}<button data-in class="main" data-do="${a.type}">${a.confirm}</button></div>`;
  if (a.ui === 'choice') return `<div class="stack">${head(a.title, a.hint)}<div data-in class="two">${a.choices.map(([k, l]) => `<button class="main" data-do="${a.type}" data-target="${k}">${l}</button>`).join('')}</div></div>`;
  const mateInfo = (id) => (a.mates || []).filter((m) => m.chosen && m.target === id).map((m) => `<i>${tag(v, m.id)}${m.ok ? '已確認' : '想選'}</i>`).join('');
  const ok = a.mine?.ok;
  return `<div class="stack">${head(a.title, a.hint)}
    ${a.mates?.length ? `<p class="hint">同伴：${a.mates.map((m) => nameTag(v, m.id)).join('、')}</p>` : ''}
    ${a.save ? `<button data-in class="main save" data-do="save">${a.save}</button>` : ''}
    <div class="grid">${a.targets.map((id) => seatBtn(v, id, mateInfo(id))).join('')}</div>
    ${ok ? `<p class="hint">你已確認${tag(v, a.mine.target)}，等待同伴。仍可改選。</p>` : ''}
    <div class="bar">${a.skip ? `<button class="quiet" data-do="${a.type}">${a.skip}</button>` : ''}
    ${a.targets.length ? `<button class="main" id="confirm" ${picked ? '' : 'disabled'}>${picked ? `${a.confirm} ${tag(v, picked)}` : '請先選擇'}</button>` : ''}</div></div>`;
}

// 真人發言時告訴電腦玩家重點；內容會公開，也可以說謊
let told = null;
function stateHTML(v) {
  if (!v.me.canState) return '';
  const list = v.players.filter((p) => p.id !== v.me.id);
  return `<section class="state"><h2>讓電腦玩家聽懂你</h2><p class="hint">電腦聽不到你說的話。選一個人再按下方按鈕，內容會公開給所有人。</p>
    <div class="chips">${list.map((p) => `<button data-told="${p.id}" aria-pressed="${told === p.id}">${p.seat}</button>`).join('')}</div>
    <div class="three">${[['bad', '查驗是狼人'], ['good', '查驗是好人'], ['doubt', '我懷疑他']].map(([k, t]) => `<button data-state="${k}" ${told ? '' : 'disabled'}>${t}</button>`).join('')}</div>
    ${v.phase.line ? `<p>已公開：${v.phase.line}</p>` : ''}</section>`;
}
function roster(v) {
  return `<ul class="roster">${v.players.map((p) => `<li class="${p.alive ? '' : 'dead'} ${v.phase.id === p.id ? 'now' : ''}"><b>${p.seat}</b> ${esc(p.name)}<small>${[p.bot && '電腦', v.sheriff === p.id && '警長', !p.alive && '出局', p.role && ROLE[p.role][0]].filter(Boolean).join('・')}</small></li>`).join('')}</ul>`;
}

function passiveHTML(v) {
  const ph = v.phase, me = v.me;
  switch (ph.name) {
    case 'lobby': return `<div class="stack">${head('等待開始', '請依實際座位排好座號。點選其他人即可互換座號。')}
      <div class="grid">${v.players.map((p) => seatBtn(v, p.id, '', p.id === me.id ? 'mine' : '')).join('')}</div>
      <p class="hint">建議先把手機的自動鎖定時間調長，並切成靜音。</p>
      <button class="quiet" data-do="leave">離開</button></div>`;
    case 'deal': return `<div class="stack">${head('等待其他玩家', `${ph.count} / ${v.players.length} 人已確認`)}</div>`;
    case 'over': return overPanel(v);
    case 'signup': return `<div class="stack">${head('競選警長', `${ph.count} / ${v.players.length} 人已選擇`)}</div>`;
    case 'vote': return `<div class="stack">${head(ph.voters.includes(me.id) ? '已投票' : '你不參與這次投票', `${ph.voted.length} / ${ph.voters.length} 人已投票`)}${roster(v)}</div>`;
    case 'notice': return `<div class="stack">${head(ph.text)}${voteTable(v, ph.votes)}${roster(v)}</div>`;
  }
  const t = { speech: '發言中', words: '發表遺言', skill: '確認死亡技能', badge: '處理警徽', order: '選擇發言順序' }[ph.name];
  return `<div class="stack">${head(`${tag(v, ph.id)}${t}`, ph.line)}${roster(v)}</div>`;
}

function render(v) {
  const a = v.action, ph = v.phase, first = !view;
  view = v;
  const key = [ph.name, ph.key, a?.type, a?.title, v.paused].join();
  const fresh = key !== sceneKey;
  if (fresh) { told = null; picked = a?.mine?.target || null; sceneKey = key; }
  const asleep = ph.name === 'night' && !a && !v.paused;
  document.body.classList.toggle('night', asleep);
  $('#top').hidden = asleep;
  $('#who').textContent = `${v.me.seat}號 ${v.players.find((p) => p.id === v.me.id).name}${v.me.alive ? '' : '（出局）'}`;
  $('#menuBtn').hidden = ['lobby', 'over'].includes(ph.name);
  $('#peekBtn').hidden = !v.me.role || asleep || ph.name === 'over';
  const y = scene.scrollTop;
  let html;
  if (v.paused) html = `<div class="stack">${head('遊戲暫停中', '請等待公共螢幕繼續。')}</div>`;
  else if (asleep) html = `<div class="sleep"><p>請閉眼</p></div>`;
  else html = tip(!v.me.alive && !a && ph.name !== 'over' ? '你已出局，請不要發言、暗示，或透露身分。' : a ? TIP[a.type] : WAIT_TIP[ph.name]) + (a ? actionHTML(v, a) : passiveHTML(v)) + stateHTML(v) + (v.me.canWithdraw && !v.paused ? '<button class="quiet wide" data-do="withdraw">退水（放棄競選）</button>' : '');
  // 內容沒變就不重畫，避免正在按的按鈕失效
  if (fresh || first || html !== drawn) scene.innerHTML = drawn = html;
  if (fresh || first) { scene.scrollTop = 0; reveal(scene); } else scene.scrollTop = y;
  setTimer(v);
}

scene.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b || !view) return;
  if (b.dataset.told) { told = b.dataset.told; return render(view); }
  if (b.dataset.state) return act('state', told, b.dataset.state);
  if (b.id === 'confirm') return act(view.action.type, picked);
  if (b.dataset.do) {
    if (b.dataset.do === 'leave' && !confirm('要離開這局嗎？')) return;
    if (b.dataset.do === 'withdraw' && !confirm('退水後不能再競選，也不能投警長票。確定嗎？')) return;
    return act(b.dataset.do, b.dataset.target ?? null);
  }
  if (!b.dataset.id) return;
  if (view.phase.name === 'lobby') { if (b.dataset.id !== view.me.id) act('swap', b.dataset.id); return; }
  picked = b.dataset.id;
  if (view.action?.type === 'wolf') act('wolfSelect', picked);
  render(view);
});

// 按住才顯示身分，放開立即隱藏
const peekBtn = $('#peekBtn'), peek = $('#peek');
const showPeek = () => {
  const m = view.me, [name, desc] = ROLE[m.role];
  peek.innerHTML = `<div class="card ${m.role === 'wolf' ? 'evil' : ''}">${art(m.role)}<h2>${name}</h2><p>${desc}</p>
    ${m.mates.length ? `<p>同伴：${m.mates.map((id) => nameTag(view, id)).join('、')}</p>` : ''}
    ${m.notes.length ? `<ul>${m.notes.map((n) => `<li>${n}</li>`).join('')}</ul>` : ''}</div>`;
  peek.hidden = false;
};
const hidePeek = () => { peek.hidden = true; peek.innerHTML = ''; };
peekBtn.addEventListener('pointerdown', (e) => { e.preventDefault(); peekBtn.setPointerCapture(e.pointerId); showPeek(); });
for (const t of ['pointerup', 'pointercancel', 'lostpointercapture', 'blur']) peekBtn.addEventListener(t, hidePeek);
peekBtn.addEventListener('keydown', (e) => { if ([' ', 'Enter'].includes(e.key) && !e.repeat) { e.preventDefault(); showPeek(); } });
peekBtn.addEventListener('keyup', hidePeek);
window.addEventListener('blur', hidePeek);
document.addEventListener('contextmenu', (e) => { if (e.target.closest('#peekBtn')) e.preventDefault(); });

const menu = $('#menu');
$('#menuBtn').onclick = () => { $('#logBox').innerHTML = ''; menu.showModal(); };
$('#closeMenu').onclick = () => menu.close();
$('#explode').onclick = () => { if (confirm('狼人自爆會讓你立刻出局並進入黑夜。確定嗎？')) { menu.close(); act('explode'); } };
$('#showLog').onclick = () => { $('#logBox').innerHTML = view.log.map((l) => `<p>第 ${l.day} 天　${l.text}</p>`).join('') || '<p>目前沒有紀錄。</p>'; };

if (P2P && !room) showHome();
else if (token) {
  scene.innerHTML = '<div class="stack"><h1>連線中</h1><p class="hint">正在回到遊戲。</p></div>';
  start();
} else showJoin();
