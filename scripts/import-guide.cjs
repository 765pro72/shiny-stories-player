const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const argVal = (flag, def) => {
  const i = args.indexOf(flag);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};
const dataDir = path.resolve(argVal('--data-dir', 'data'));
const outFile = argVal('--out', 'public/guide-reference.json');
const isCustomOut = args.includes('--out');

const readJson = (p, fb) => {
  try {
    if (fs.existsSync(p)) return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {}
  return fb;
};

const catalog = readJson(path.join(dataDir, 'catalog.json'), readJson('data/catalog.json', []));
const groups = readJson('public/guide-groups.json', []);
const aliases = readJson('data/guide-aliases.json', {});

const T2S = {'檻':'槛','報':'报','黒':'黑','絆':'绊','環':'环','樣':'样','體':'体','戀':'恋','緣':'缘','個':'个','時':'时','間':'间','達':'达','進':'进','來':'来','會':'会','後':'后','髮':'发','髪':'发','點':'点','線':'线','邊':'边','聲':'声','顔':'颜','顏':'颜','變':'变','樂':'乐','園':'园','區':'区','難':'难','關':'关','係':'系','繰':'缲','歸':'归','處':'处','麼':'么','們':'们','戲':'戏','節':'节','誕':'诞','傷':'伤','夢':'梦','遙':'遥','遠':'远','畫':'画','寫':'写','實':'实','現':'现','場':'场','劇':'剧','讀':'读','書':'书','話':'话','語':'语','說':'说','誰':'谁','錢':'钱','廣':'广','從':'从','對':'对','帶':'带','幾':'几','當':'当','讓':'让','還':'还','這':'这','過':'过','運':'运','靜':'静','響':'响','魚':'鱼','鳥':'鸟','麗':'丽','黃':'黄','賀':'贺','櫻':'樱','樹':'树','葉':'叶','紅':'红','綠':'绿','藍':'蓝','銀':'银','鋼':'钢','鐵':'铁','車':'车','馬':'马','麻':'麻','波':'波','淚':'泪','涙':'泪'};
const toS = s => String(s).replace(/[\u4e00-\u9fff]/g, c => T2S[c] || c);
const norm = s => toS(String(s)).normalize('NFKC').replace(/[\s\p{P}\p{S}]/gu, '').replace(/編/g, '篇').toLowerCase();
const KN = ['一', '二', '三', '四', '五', '六', '七', '八', '九'];
const normK = s => norm(String(s).replace(/(\d{1,2})/g, (m) => {
  const n = +m;
  if (n < 1 || n > 99) return m;
  if (n < 10) return KN[n - 1];
  const a = Math.floor(n / 10), b = n % 10;
  return (a === 1 ? '' : KN[a - 1]) + '十' + (b ? KN[b - 1] : '');
}));

const wikiData = readJson(path.join(dataDir, 'wiki-titles.json'), readJson('data/wiki-titles.json', {}));
const wikiRaw = wikiData.entries || {};
const catalogKeys = new Set(catalog.map(c => String(c.key)));
const wikiActivities = new Map();
for (const [key, meta] of Object.entries(wikiRaw)) {
  if (!catalogKeys.has(key)) continue;
  const act = String(meta && meta.activity || '').trim();
  if (!act) continue;
  if (!wikiActivities.has(act)) wikiActivities.set(act, new Set());
  wikiActivities.get(act).add(key);
}
const wikiNames = [...wikiActivities.keys()];

const cardMediaRaw = readJson(path.join(dataDir, 'card-media.json'), readJson('data/card-media.json', []));
const cardList = Array.isArray(cardMediaRaw) ? cardMediaRaw : (cardMediaRaw.cards || []);
const keyToGroup = new Map(catalog.map(c => [String(c.key), String(c.wikiGroup || c.originalGroup || c.group || '')]));
const cardGroups = cardList
  .filter(c => c && c.name)
  .map(c => ({ n: norm(c.name), groups: [...new Set((c.stories || []).map(s => keyToGroup.get(String(s.key || s))).filter(Boolean))] }))
  .filter(c => c.groups.length);

const titleIndex = catalog
  .filter(c => String(c.title || '').length >= 4)
  .map(c => ({ n: norm(String(c.title || '')), g: String(c.wikiGroup || c.originalGroup || c.group || '') }))
  .filter(x => x.g);

const groupNames = [...new Set(catalog.flatMap(c => [String(c.originalGroup || c.group || ''), String(c.wikiGroup || '')]))].filter(Boolean);

function namesOf(g) {
  const bracket = String(g).match(/【([^】]+)】/);
  const inner = bracket ? bracket[1] : String(g);
  const bare = String(g).replace(/^【[^】]*】/, '').trim();
  return [inner, bare].filter(Boolean);
}

function resolve(title) {
  if (aliases[title]) return { groups: [aliases[title]], near: [] };
  const variants = [norm(title), normK(title)].filter((v, i, a) => a.indexOf(v) === i);
  const exact = new Set(), prefixed = new Set(), near = [];
  for (const act of wikiNames) {
    const ms = [norm(act), normK(act)];
    if (ms.some(m => m && variants.includes(m))) exact.add(act);
  }
  for (const g of groupNames) {
    for (const name of namesOf(g)) {
      const ms = [norm(name), normK(name)].filter((v, i, a) => a.indexOf(v) === i);
      let got = 0;
      for (const m of ms) {
        for (const n of variants) {
          if (!m) continue;
          if (m === n) { exact.add(g); got = 1; break; }
          const short = m.length < n.length ? m : n;
          const long = m.length < n.length ? n : m;
          if (short.length >= 6 && long.startsWith(short)) { prefixed.add(g); got = 1; break; }
        }
      }
      // 提高近似提示门槛：至少 5 个标准化字符连续重叠才提示疑似，避免仅凭前 3 个假名（如 ふたり）误猜
      if (!got && !near.includes(g) && ms[0] && ms[0].length >= 5 && variants[0] && variants[0].length >= 5) {
        const head = ms[0].slice(0, 5);
        if (variants[0].includes(head)) near.push(g);
      }
    }
  }
  if (!exact.size) {
    const tv = variants.filter(v => v && v.length >= 4);
    const th = titleIndex.filter(x => tv.some(v => x.n.includes(v)));
    const tg = [...new Set(th.map(x => x.g))];
    if (tg.length === 1) return { groups: tg, near: [] };
  }
  if (!exact.size) {
    const cv = variants.filter(Boolean);
    const cardHits = cardGroups.filter(c => cv.some(v => c.n === v || (v.length >= 4 && c.n.includes(v))));
    if (cardHits.length) {
      const gs = [...new Set(cardHits.flatMap(c => c.groups))];
      if (gs.length === 1) return { groups: gs, near: [] };
      if (gs.length) return { groups: gs.slice(0, 3), near: [] };
    }
  }
  const picked = exact.size ? [...exact] : (prefixed.size === 1 ? [...prefixed] : []);
  return { groups: picked, near: near.slice(0, 2) };
}

function parse(text) {
  return String(text || '').split('\n').map(x => x.trim()).filter(x => /^20\d\d\/\d\d\/\d\d /.test(x)).map(x => {
    const row = { date: x.slice(0, 10), title: x.slice(11), groups: [] };
    const r = resolve(x.slice(11));
    row.groups = r.groups;
    if (!row.groups.length && r.near && r.near.length) row.near = r.near;
    return row;
  });
}

const rawEvents = readJson('research/guide-events.json', []);
const rawTimeline = readJson('research/guide-timeline.json', []);
const events = rawEvents.map((x, i) => ({ unit: groups[i]?.[1] || '', entries: parse(x.text) }));
const timeline = rawTimeline.map(x => ({ year: x.year, entries: parse(x.text) }));

fs.mkdirSync(path.dirname(path.resolve(outFile)), { recursive: true });
fs.writeFileSync(outFile, JSON.stringify({ source: 'https://docs.qq.com/aio/DTHRnREJ1TWdHWE9D', readAt: new Date().toISOString(), events, timeline }));
console.log({ outFile, events: events.reduce((n, x) => n + x.entries.length, 0), eventMatches: events.flatMap(x => x.entries).filter(x => x.groups.length).length, timeline: timeline.reduce((n, x) => n + x.entries.length, 0) });

if (!isCustomOut && fs.existsSync('public/guide.html')) {
  let html = fs.readFileSync('public/guide.html', 'utf8');
  if (!html.includes('id="timeline"')) html = html.replace('<section class="note">', '<section id="timeline" class="note"></section><section class="note">');
  html = html.replace('当前保存页面未包含这些折叠条目的详细列表，尚未建立完整映射。', '已在线核对八个组合的活动目录及2018—2026年时序。能按原名明确匹配的条目可进入本地目录，其他条目标记为待匹配。')
    .replace('现有活动可从上方入口搜索；这里的篇章排列仅用于分类，不代表跨组合的剧情发生顺序。', '日期和顺序沿用参考指引的条目，不等同于剧情世界内的时间；同名篇章需进一步选择偶像。')
    .replace('保存页。剧情条目以本地数据为准。', '在线文档与保存页。剧情条目以本地数据为准。');
  fs.writeFileSync('public/guide.html', html);
}
