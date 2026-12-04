'use strict';

const CIRCLED = ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨', '⑩', '⑪', '⑫', '⑬', '⑭', '⑮', '⑯', '⑰', '⑱', '⑲', '⑳'];
const toCircled = (n) => (n >= 1 && n <= CIRCLED.length ? CIRCLED[n - 1] : ` · 第${n}话`);

const SEASON_MAP = {
  '1': 'シーズン1（クリア）',
  '2': 'シーズン1（失敗）',
  '3': 'シーズン2（クリア）',
  '4': 'シーズン2（失敗）',
  '5': 'シーズン3（クリア）',
  '6': 'シーズン3（失敗）',
  '7': 'シーズン4（クリア）',
  '8': 'シーズン4（失敗）'
};

const FINALS_MAP = {
  '1': '準決勝前コミュ',
  '2': '敗退コミュ',
  '3': '準決勝後コミュ',
  '4': '決勝前コミュ',
  '6': '決勝後コミュ',
  '7': 'W.I.N.G. 決勝敗退',
  '9': 'W.I.N.G. 決勝優勝'
};

const CHEER_IDX = { '11': 1, '12': 2, '13': 3, '21': 4, '22': 5, '23': 6 };
const AUDITION_MAP = {
  '11': 'オーディション後 勝利①',
  '12': 'オーディション後 敗北①',
  '21': 'オーディション後 勝利②',
  '22': 'オーディション後 敗北②'
};

const SUPPLEMENT_FOLDER_LABELS = {
  produce_communication_promise_results: '约定结果',
  produce_communication_televisions: '电视出演',
  produce_communications: 'Morning',
  produce_communication_judges: '评审剧情',
  produce_communication_cheers: '试镜前',
  produce_communication_auditions: '试镜后',
  business_unit_communication: '组合营业',
  mypage_communications: '主页对话',
  produce_communications_promises: '约定'
};

const HANGUL_TITLE_MAP = {
  '오프닝': '序章',
  '제 2화': '第2话',
  '오프닝 여름의 의뢰는 급작스럽게': '序章 夏天的委托突如其来'
};

const isRawIdOrNum = (title) => {
  const s = String(title || '').trim();
  if (!s) return true;
  if (/^(produce|game_event|special|idol|business|support|mypage)_/i.test(s)) return true;
  if (/_[0-9]{5,}$/.test(s)) return true;
  if (/^\d{6,}$/.test(s)) return true;
  return false;
};

const isBadStoryTitle = (title) => {
  const s = String(title || '').trim();
  if (!s) return true;
  if (isRawIdOrNum(s)) return true;
  if (/[\uac00-\ud7af]/.test(s)) return true;
  if (/^_/.test(s)) return true;
  return false;
};

const isUsableWikiEpisode = (ep) => {
  const s = String(ep || '').trim();
  if (!s) return false;
  if (/^(produce|game_event|special|idol|business|support|mypage)[ _]/i.test(s)) return false;
  if (/^\d{6,}$/.test(s)) return false;
  return true;
};

function normalizeWikiEpisode(ep) {
  const s = String(ep || '').trim();
  if (s === 'W.I.N.GWinFinals') return 'W.I.N.G. 決勝優勝';
  if (s === 'W.I.N.GFailFinals') return 'W.I.N.G. 決勝敗退';
  if (s === '유이카로부터의 선물') return '来自结华的礼物';
  const giftM = s.match(/선물\s*(\d+)/);
  if (giftM) return `礼物${toCircled(Number(giftM[1]))}`;
  if (/[\uac00-\ud7af]/.test(s)) return '';
  return s;
}

function normalizeCatalogTitles(catalog, wikiEntries = {}) {
  if (!Array.isArray(catalog)) return { changed: 0 };
  const byKey = new Map(catalog.map((r) => [r.key, r]));

  const promiseByIdol = new Map();
  const promiseResByIdol = new Map();
  const tvByIdol = new Map();
  const byIdolGroup = new Map();
  const byFolder = new Map();

  for (const r of catalog) {
    const [dir] = String(r.key || '').split('/');
    if (dir === 'produce_communications_promises') {
      if (!promiseByIdol.has(r.idol)) promiseByIdol.set(r.idol, []);
      promiseByIdol.get(r.idol).push(r.key);
    } else if (dir === 'produce_communication_promise_results') {
      if (!promiseResByIdol.has(r.idol)) promiseResByIdol.set(r.idol, []);
      promiseResByIdol.get(r.idol).push(r.key);
    } else if (dir === 'produce_communication_televisions') {
      if (!tvByIdol.has(r.idol)) tvByIdol.set(r.idol, []);
      tvByIdol.get(r.idol).push(r.key);
    }
    const gk = `${r.idol}\0${r.group}`;
    if (!byIdolGroup.has(gk)) byIdolGroup.set(gk, []);
    byIdolGroup.get(gk).push(r.key);

    if (!byFolder.has(dir)) byFolder.set(dir, []);
    byFolder.get(dir).push(r.key);
  }
  for (const arr of [
    ...promiseByIdol.values(),
    ...promiseResByIdol.values(),
    ...tvByIdol.values(),
    ...byIdolGroup.values(),
    ...byFolder.values()
  ]) {
    arr.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }

  let changed = 0;

  // Pass 0: fix Korean group/idol metadata & leading underscores
  for (const row of catalog) {
    if (row.key === 'produce_events/100700211.json' || /미츠미네 유이카/.test(String(row.group || ''))) {
      if (row.idol === '制作人') row.idol = '三峰结华';
      if (/감사제/.test(String(row.group || ''))) row.group = '粉丝感谢祭篇';
      row.title = '粉丝感谢祭 · 第1话';
      row.originalTitle = row.title;
      changed++;
      continue;
    }
    const curTitle = String(row.title || '').trim();
    if (/^_/.test(curTitle)) {
      row.title = curTitle.replace(/^_+/, '').trim();
      changed++;
    }
    if (HANGUL_TITLE_MAP[curTitle]) {
      row.title = HANGUL_TITLE_MAP[curTitle];
      changed++;
    }
  }

  // Pass 1: wiki-titles + deterministic enza ID patterns (also fixes Hangul & pending promises/named events)
  for (const row of catalog) {
    const curTitle = String(row.title || '').trim();
    const isPending = /^标题待核实/.test(curTitle);
    const needsFix = isBadStoryTitle(curTitle) || (isPending && (
      row.category !== '官方补充剧情'
      || Boolean(SUPPLEMENT_FOLDER_LABELS[String(row.key || '').split('/')[0]])
    ));
    if (!needsFix) continue;

    const w = wikiEntries[row.key];
    if (w && Array.isArray(w.episodes)) {
      const usable = w.episodes.filter(isUsableWikiEpisode).map(normalizeWikiEpisode).find(Boolean);
      if (usable) {
        row.title = usable;
        if (!row.originalTitle || isBadStoryTitle(row.originalTitle)) row.originalTitle = usable;
        changed++;
        continue;
      }
    }

    const [dir, file = ''] = String(row.key || '').split('/');
    const id = file.replace(/\.json$/i, '');

    if (dir === 'produce_communications' && /^10\d{2}00100(\d{2})1$/.test(id)) {
      row.title = `Morning${toCircled(Number(RegExp.$1))}`;
      if (!row.originalTitle || isBadStoryTitle(row.originalTitle)) row.originalTitle = row.title;
      changed++;
      continue;
    }

    if (dir === 'produce_communication_cheers' && /^4[08]\d{2}001000(\d{2})$/.test(id)) {
      const idx = CHEER_IDX[RegExp.$1];
      if (idx) {
        row.title = `オーディション前${toCircled(idx)}`;
        if (!row.originalTitle || isBadStoryTitle(row.originalTitle)) row.originalTitle = row.title;
        changed++;
        continue;
      }
    }

    if (dir === 'produce_communication_auditions' && /^50\d{2}001000(\d{2})$/.test(id)) {
      const label = AUDITION_MAP[RegExp.$1];
      if (label) {
        row.title = label;
        if (!row.originalTitle || isBadStoryTitle(row.originalTitle)) row.originalTitle = row.title;
        changed++;
        continue;
      }
    }

    if (dir === 'produce_events' && /^70\d{2}0010(\d)$/.test(id)) {
      const label = SEASON_MAP[RegExp.$1];
      if (label) {
        row.title = label;
        if (!row.originalTitle || isBadStoryTitle(row.originalTitle)) row.originalTitle = row.title;
        changed++;
        continue;
      }
    }

    if (dir === 'produce_events' && /^60\d{2}0010(\d)$/.test(id)) {
      const label = FINALS_MAP[RegExp.$1];
      if (label) {
        row.title = label;
        if (!row.originalTitle || isBadStoryTitle(row.originalTitle)) row.originalTitle = row.title;
        changed++;
        continue;
      }
    }

    if (dir === 'produce_communications_promises') {
      const list = promiseByIdol.get(row.idol) || [];
      const idx = Math.max(1, list.indexOf(row.key) + 1);
      row.title = list.length <= 20 ? `约定${toCircled(idx)}` : `约定 · 第${idx}话`;
      if (!row.originalTitle || isBadStoryTitle(row.originalTitle)) row.originalTitle = row.title;
      changed++;
      continue;
    }

    if (dir === 'produce_communication_promise_results') {
      const list = row.category === '官方补充剧情' ? (byFolder.get(dir) || []) : (promiseResByIdol.get(row.idol) || []);
      const idx = Math.max(1, list.indexOf(row.key) + 1);
      row.title = `约定结果 · 第${idx}话`;
      if (!row.originalTitle || isBadStoryTitle(row.originalTitle)) row.originalTitle = row.title;
      changed++;
      continue;
    }

    if (dir === 'produce_communication_televisions') {
      const list = row.category === '官方补充剧情' ? (byFolder.get(dir) || []) : (tvByIdol.get(row.idol) || []);
      const idx = Math.max(1, list.indexOf(row.key) + 1);
      row.title = `电视出演 · 第${idx}话`;
      if (!row.originalTitle || isBadStoryTitle(row.originalTitle)) row.originalTitle = row.title;
      changed++;
      continue;
    }

    if (row.category === '官方补充剧情' && SUPPLEMENT_FOLDER_LABELS[dir]) {
      const list = byFolder.get(dir) || [];
      const idx = Math.max(1, list.indexOf(row.key) + 1);
      row.title = `${SUPPLEMENT_FOLDER_LABELS[dir]} · 第${idx}话`;
      if (!row.originalTitle || isBadStoryTitle(row.originalTitle)) row.originalTitle = row.title;
      changed++;
    }
  }

  // Pass 2: 10XX00002 tutorial episodes & remaining named-group ordinals
  for (const row of catalog) {
    const curTitle = String(row.title || '').trim();
    const isPending = /^标题待核实/.test(curTitle);
    const needsFix = isBadStoryTitle(curTitle) || (isPending && row.category !== '官方补充剧情');
    if (!needsFix) continue;

    const [dir, file = ''] = String(row.key || '').split('/');
    const id = file.replace(/\.json$/i, '');

    if (dir === 'produce_events' && /^10(\d{2})00002$/.test(id)) {
      const idolCode = RegExp.$1;
      const baseRow = byKey.get(`produce_events/10${idolCode}00101.json`);
      const baseTitle = baseRow && !isBadStoryTitle(baseRow.title) ? baseRow.title : 'W.I.N.G. 导入';
      row.title = `${baseTitle}（新手教程）`;
      if (!row.originalTitle || isBadStoryTitle(row.originalTitle)) row.originalTitle = row.title;
      changed++;
      continue;
    }

    const gk = `${row.idol}\0${row.group}`;
    const siblings = byIdolGroup.get(gk) || [row.key];
    const idx = Math.max(1, siblings.indexOf(row.key) + 1);
    const rawGroup = String(row.group || row.category || '剧情').trim();
    const leafGroup = rawGroup.split('/').map((s) => s.trim()).filter(Boolean).pop() || '剧情';
    const shortGroup = /^(W\.I\.N\.G\.篇|G\.R\.A\.D\.篇|S\.T\.E\.P\.篇|Landing Point篇|粉丝感谢祭篇)$/i.test(leafGroup)
      ? `${leafGroup.replace(/篇$/, '')} 剧情`
      : leafGroup;
    row.title = siblings.length > 1 ? `${shortGroup} · 第${idx}话` : shortGroup;
    if (!row.originalTitle || isBadStoryTitle(row.originalTitle)) row.originalTitle = row.title;
    changed++;
  }

  return { changed };
}

module.exports = {
  normalizeCatalogTitles,
  isBadStoryTitle
};
