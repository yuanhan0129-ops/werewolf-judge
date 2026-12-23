// 模擬玩家：npm run bots -- 7   （加入 7 位會自動操作的玩家，方便試玩）
const base = process.env.URL || 'http://localhost:3000';
const n = Number(process.argv[2]) || 5;
const NAMES = ['阿哲', '小雨', '大熊', '怡君', '志明', '春嬌', '阿凱', '佩佩', '小傑', '雅婷', '阿德', '子晴'];
const post = async (path, data) => {
  const r = await fetch(base + path, { method: 'POST', body: JSON.stringify(data) });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error);
  return j;
};
const any = (l) => l[Math.floor(Math.random() * l.length)];
async function bot(name) {
  const { token } = await post('/api/join', { name });
  const res = await fetch(`${base}/events?token=${token}`);
  let buf = '', timer = null, current = '';
  for await (const chunk of res.body.pipeThrough(new TextDecoderStream())) {
    buf += chunk;
    const parts = buf.split('\n\n');
    buf = parts.pop();
    for (const part of parts) {
      if (!part.startsWith('data: ')) continue;
      const v = JSON.parse(part.slice(6));
      if (v.gone) return console.log(name, '離開');
      const a = v.action;
      const mate = a?.mates?.find((m) => m.ok);
      const key = a ? [v.phase.key, a.type, mate?.target].join() : '';
      if (key === current) continue;
      current = key;
      clearTimeout(timer);
      if (!a || (a.mine?.ok && (!mate || mate.target === a.mine.target))) continue;
      timer = setTimeout(() => {
        let target = null, type = a.type;
        if (a.ui === 'choice') target = any(a.choices)[0];
        if (a.ui === 'pick') {
          if (a.save && Math.random() < 0.5) type = 'save';
          else if (type === 'poison' && Math.random() < 0.6) target = null;
          else target = mate ? mate.target : a.targets.length ? any(a.targets) : null;
        }
        post('/api/act', { token, type, target, phase: v.phase.key }).catch(() => {});
      }, 1500 + Math.random() * 2500);
    }
  }
}
for (let i = 0; i < n; i++) { bot(NAMES[i % 12]).catch((e) => console.log(NAMES[i], e.message)); await new Promise((r) => setTimeout(r, 80)); }
console.log(`已加入 ${n} 位模擬玩家，按 Ctrl+C 結束`);
