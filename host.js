import { ROLE, art, esc, $, tag, toast, reveal, keepAwake, setTimer, voteTable, overPanel } from './shared.js';
import { net, P2P } from './net.js';

const stage = $('#stage');
let view = null, sceneKey = '', drawn = '', link = null, qr = '', unlocked = false, spoken = null;
const cmd = async (c, data = {}) => { try { await link.cmd({ cmd: c, ...data }); } catch (e) { toast(e.message); } };

// ---------- 語音與環境音 ----------
const synth = window.speechSynthesis;
let voice = null;
const findVoice = () => {
  const vs = synth?.getVoices() || [];
  voice = vs.find((x) => /zh[-_]TW/i.test(x.lang)) || vs.find((x) => /^zh/i.test(x.lang)) || null;
};
findVoice();
synth?.addEventListener?.('voiceschanged', findVoice);
function speak(text) {
  if (!synth) return;
  const u = new SpeechSynthesisUtterance(text.replace(/(\d+)號/g, '$1 號'));
  u.lang = 'zh-TW';
  if (voice) u.voice = voice;
  u.rate = 0.95;
  synth.speak(u);
}
let ctx, gain;
keepAwake();
function unlock() {
  if (unlocked) return;
  unlocked = true;
  ctx = new AudioContext();
  const buf = ctx.createBuffer(1, ctx.sampleRate * 8, ctx.sampleRate), d = buf.getChannelData(0);
  let x = 0;
  for (let i = 0; i < d.length; i++) { x = (x + 0.02 * (Math.random() * 2 - 1)) / 1.02; d[i] = x * 3; }
  for (let i = 0; i < 4000; i++) { const k = i / 4000; d[i] = d[i] * k + d[d.length - 4000 + i] * (1 - k); }
  const src = ctx.createBufferSource(), lp = ctx.createBiquadFilter(), lfo = ctx.createOscillator(), depth = ctx.createGain();
  src.buffer = buf; src.loop = true; src.loopEnd = (d.length - 4000) / ctx.sampleRate;
  lp.type = 'lowpass'; lp.frequency.value = 600;
  lfo.frequency.value = 0.12; depth.gain.value = 250; lfo.connect(depth).connect(lp.frequency); lfo.start();
  gain = ctx.createGain(); gain.gain.value = 0;
  src.connect(lp).connect(gain).connect(ctx.destination); src.start();
  wind();
}
function wind() {
  if (!gain) return;
  const on = $('#wind').checked && view?.phase.name === 'night' && !view.paused;
  gain.gain.setTargetAtTime(on ? 0.35 : 0, ctx.currentTime, 0.8);
}
$('#wind').onchange = wind;

// ---------- 等候室 ----------
const seg = (key, label, opts, cur) => `<div class="rule"><span>${label}</span><div class="seg">${opts.map(([v, t]) => `<button data-rule="${key}" data-value='${JSON.stringify(v)}' aria-pressed="${v === cur}">${t}</button>`).join('')}</div></div>`;
function lobby(v) {
  const s = v.settings, yes = [[true, '是'], [false, '否']];
  return `<div class="lobby"><section class="invite"><h1 data-in>狼人殺</h1>
    <div data-in class="qr" role="img" aria-label="加入遊戲的 QR code">${qr}</div><p data-in>${P2P ? '掃描加入，用行動網路也可以' : '連上同一個 Wi‑Fi，掃描加入'}</p><p data-in class="url">${link.room ? `房號 ${link.room}` : link.url}</p>${P2P ? '<p class="hint">這個分頁就是主機，遊戲中請不要關閉或重新整理。</p>' : ''}</section>
  <section class="setup"><h2>玩家 ${v.players.length} / 12</h2>
    <ul class="people">${v.players.map((p) => `<li class="${v.online[p.id] ? '' : 'off'}"><b>${p.seat}</b> ${esc(p.name)}${p.bot ? '<small>電腦</small>' : ''}<button data-kick="${p.id}" aria-label="移除 ${esc(p.name)}">移除</button></li>`).join('') || '<li class="empty">還沒有人加入</li>'}</ul>
    <div class="addbot"><button data-bot="bot" ${v.players.length >= 12 ? 'disabled' : ''}>加入一位電腦玩家</button>${v.players.length < 6 ? '<button class="quiet" data-bot="fill">用電腦補到 6 人</button>' : ''}</div>
    <h2>角色</h2><div class="roles">${Object.entries(v.roles).map(([r, n]) => `<div class="${n ? '' : 'none'}">${art(r)}<span>${ROLE[r][0]}</span><div class="step"><button data-role="${r}" data-n="${n - 1}" ${n ? '' : 'disabled'} aria-label="減少${ROLE[r][0]}">−</button><b>${n}</b><button data-role="${r}" data-n="${n + 1}" ${n >= (['wolf', 'villager'].includes(r) ? 12 : 1) ? 'disabled' : ''} aria-label="增加${ROLE[r][0]}">＋</button></div></div>`).join('')}</div>
    ${v.roles.idiot + v.roles.guard === 1 ? `<div class="rule"><span>第四神職</span><div class="seg">${[['idiot', '白痴（最常見）'], ['guard', '守衛']].map(([r, t]) => `<button data-fourth="${r}" aria-pressed="${!!v.roles[r]}">${t}</button>`).join('')}</div></div>` : ''}
    <h2>規則</h2>
    ${seg('win', '狼人勝利條件', [['side', '屠邊'], ['all', '屠城']], s.win)}
    ${seg('sheriff', '警長競選', yes, s.sheriff)}
    ${seg('selfSave', '女巫自救', [['never', '不行'], ['first', '僅首夜'], ['always', '可以']], s.selfSave)}
    ${v.roles.guard ? seg('guardSaveDies', '同守同救會死亡', yes, s.guardSaveDies) : ''}
    ${seg('reveal', '出局時公開身分', yes, s.reveal)}
    ${seg('speech', '每人發言秒數', [45, 60, 90, 120, 180].map((n) => [n, n]), s.speech)}
    <div class="go"><button class="main" id="start" ${v.configError ? 'disabled' : ''}>開始遊戲</button>
    <button class="quiet" id="testVoice">試聽語音</button>${v.custom ? '<button class="quiet" id="preset">套用建議配置</button>' : ''}
    <p class="hint">${v.configError || '都準備好了。開始前請先試聽語音，確認音量。'}</p></div></section></div>`;
}

// ---------- 遊戲畫面 ----------
function center(v) {
  const ph = v.phase, h = (t, sub = '') => `<h1 data-in>${t}</h1>${sub ? `<p data-in>${sub}</p>` : ''}<span class="timer"></span>`;
  if (v.paused) return h('暫停中', '按「繼續」後會重播上一句語音');
  switch (ph.name) {
    case 'deal': return h('查看身分', `${ph.count} / ${v.players.length} 人已確認`);
    case 'night': return h(ph.sub === 'open' ? `${ROLE[ph.role][0]}請睜眼` : '天黑請閉眼', `第 ${v.day} 夜`);
    case 'notice': return `<h1 class="long" data-in>${ph.text}</h1>${voteTable(v, ph.votes)}`;
    case 'signup': return h('競選警長', `${ph.count} / ${v.players.length} 人已選擇`);
    case 'vote': return h(ph.kind.startsWith('sheriff') ? '選出警長' : '放逐投票', `${ph.voted.length} / ${ph.voters.length} 人已投票`);
    case 'speech': return h(`${tag(v, ph.id)}發言`, ph.line ? ph.line : ph.order[ph.i + 1] ? `下一位 ${tag(v, ph.order[ph.i + 1])}` : '最後一位');
    case 'words': return h(`${tag(v, ph.id)}遺言`, ph.line);
    case 'skill': return h(`${tag(v, ph.id)}確認技能`);
    case 'badge': return h(`${tag(v, ph.id)}處理警徽`);
    case 'order': return h('警長選擇發言順序');
  }
  return '';
}
function table(v) {
  const n = v.players.length, ph = v.phase;
  return `<div class="table" style="--n:${n}"><div class="center">${center(v)}</div>${v.players.map((p, i) => {
    const a = (i / n) * 2 * Math.PI - Math.PI / 2;
    const cls = [!p.alive && 'dead', ph.id === p.id && 'now', !v.online[p.id] && 'off', ph.voted?.includes(p.id) && 'done'].filter(Boolean).join(' ');
    const t = [p.bot && '電腦', v.sheriff === p.id && '警長', p.role && ROLE[p.role][0], !p.alive && '出局', !v.online[p.id] && '離線'].filter(Boolean).join('・');
    return `<div class="chair ${cls}" style="left:${50 + 43 * Math.cos(a)}%;top:${50 + 43 * Math.sin(a)}%"><b>${p.seat}</b><span>${esc(p.name)}</span><small>${t}</small></div>`;
  }).join('')}</div>`;
}

function render(v) {
  const first = !view;
  view = v;
  const ph = v.phase, isLobby = ph.name === 'lobby', over = ph.name === 'over';
  if (isLobby) $('#unlock').hidden = true;
  else if (!unlocked && !over) $('#unlock').hidden = false;
  document.body.classList.toggle('dark', ph.name === 'night');
  $('#controls').hidden = isLobby;
  $('#pauseBtn').textContent = v.paused ? '繼續' : '暫停';
  $('#pauseBtn').dataset.cmd = v.paused ? 'resume' : 'pause';
  for (const b of document.querySelectorAll('[data-cmd=next],[data-cmd=replay],#pauseBtn')) b.hidden = over;
  $('#endBtn').textContent = over ? '再來一局' : '結束本局';
  const key = [ph.name, ph.key, ph.sub, v.paused].join();
  const y = stage.scrollTop;
  // 內容沒變就不重畫，避免正在按的按鈕失效、展開的紀錄收合
  const html = isLobby ? lobby(v) : over ? overPanel(v) : table(v);
  if (key !== sceneKey || html !== drawn) stage.innerHTML = drawn = html;
  if (key !== sceneKey) { sceneKey = key; stage.scrollTop = 0; reveal(stage); } else stage.scrollTop = y;
  setTimer(v);
  if (v.paused) synth?.cancel();
  if (v.say && v.say.id !== spoken) {
    // 剛載入頁面時不補播，等按下啟用語音後由伺服器重播
    if (unlocked && !v.paused && !first) speak(v.say.text);
    spoken = v.say.id;
  }
  wind();
}

stage.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const d = b.dataset;
  if (b.id === 'start') { unlock(); return cmd('start'); }
  if (b.id === 'testVoice') { unlock(); findVoice(); if (!voice) toast('找不到中文語音，請在系統設定安裝'); return speak('天黑請閉眼。狼人請睜眼。'); }
  if (b.id === 'preset') return cmd('preset');
  if (d.kick) return cmd('kick', { id: d.kick });
  if (d.role) return cmd('role', { role: d.role, n: Number(d.n) });
  if (d.bot) return cmd(d.bot);
  if (d.fourth) return cmd('fourth', { role: d.fourth });
  if (d.rule) return cmd('rule', { key: d.rule, value: JSON.parse(d.value) });
});
let lastNext = -1e9;
$('#controls').addEventListener('click', (e) => {
  const c = e.target.closest('button')?.dataset.cmd;
  if (!c) return;
  if (c === 'next') { // 連按兩下只算一次，避免跳過兩個步驟
    if (performance.now() - lastNext < 700) return;
    lastNext = performance.now();
  }
  if (c === 'reset' && view.phase.name !== 'over' && !confirm('要結束本局並回到等候室嗎？')) return;
  unlock();
  if (c === 'next' || c === 'reset') synth?.cancel(); // 不再念完已跳過的內容
  cmd(c, { phase: view.phase.key });
});
$('#unlock').addEventListener('click', async () => { unlock(); $('#unlock').hidden = true; await cmd(view.paused ? 'resume' : 'replay'); });

// ---------- 背景：月亮刻線、樹林與輕微視差 ----------
const forest = (base, h, step, seed) => {
  let r = seed, s = `M-60 960V${base}`;
  const rnd = () => (r = (r * 16807) % 2147483647) / 2147483647;
  for (let x = -60; x < 1660; x += step) {
    const t = h * (0.5 + rnd() * 0.5), w = step;
    s += `L${x} ${base}L${x + w * 0.28} ${base - t * 0.35}L${x + w * 0.2} ${base - t * 0.35}L${x + w * 0.4} ${base - t * 0.7}L${x + w * 0.34} ${base - t * 0.7}L${x + w * 0.5} ${base - t}L${x + w * 0.66} ${base - t * 0.7}L${x + w * 0.6} ${base - t * 0.7}L${x + w * 0.8} ${base - t * 0.35}L${x + w * 0.72} ${base - t * 0.35}L${x + w} ${base}`;
  }
  return s + 'V960Z';
};
$('#far').setAttribute('d', forest(800, 260, 62, 11));
$('#near').setAttribute('d', forest(880, 230, 96, 29));
$('#moonCut').setAttribute('d', Array.from({ length: 22 }, (_, i) => { const y = 125 + i * 10, w = Math.sqrt(Math.max(0, 14400 - (y - 230) ** 2)); return `M${1370 - w} ${y}H${1370 - w + w * (0.5 + 0.35 * Math.sin(i * 1.7))}`; }).join(''));
gsap.matchMedia().add('(prefers-reduced-motion: no-preference) and (pointer: fine)', () => {
  const layers = [...document.querySelectorAll('[data-depth]')].map((el) => [gsap.quickTo(el, 'x', { duration: 1.2, ease: 'power2' }), +el.dataset.depth]);
  const move = (e) => layers.forEach(([to, d]) => to((0.5 - e.clientX / innerWidth) * d));
  addEventListener('pointermove', move);
  return () => removeEventListener('pointermove', move);
});

link = await net.host();
const code = qrcode(0, 'M');
code.addData(link.url);
code.make();
qr = code.createSvgTag({ cellSize: 8, margin: 16, scalable: true });
link.connect((d) => (d.gone ? (stage.textContent = '主持連結已失效，請重新開啟公共螢幕。') : render(d)));
