'use strict';

const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const catalogPath = path.join(root, 'data', 'catalog.json');
const wikiPath = path.join(root, 'data', 'wiki-titles.json');

const CIRCLED = ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨', '⑩', '⑪', '⑫', '⑬', '⑭', '⑮', '⑯', '⑰', '⑱', '⑲', '⑳'];
const toCircled = (n) => (n >= 1 && n <= CIRCLED.length ? CIRCLED[n - 1] : String(n));

const isRawTitle = (title) => {
  const s = String(title || '').trim();
  if (!s) return true;
  if (/^(produce|game_event|special|idol|business|support|mypage)_/i.test(s)) return true;
  if (/_[0-9]{5,}$/.test(s)) return true;
  if (/^\d{6,}$/.test(s)) return true;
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
  let s = String(ep || '').trim();
  if (s === 'W.I.N.GWinFinals') return 'W.I.N.G. 決勝優勝';
  if (s === 'W.I.N.GFailFinals') return 'W.I.N.G. 決勝敗退';
  if (s === '유이카로부터의 선물') return '来自结华的礼物';
  const giftM = s.match(/선물\s*(\d+)/);
  if (giftM) return `礼物${toCircled(Number(giftM[1]))}`;
  // Strip any leftover Hangul-only placeholders if a better fallback exists
  if (/[\uac00-\ud7af]/.test(s)) return '';
  return s;
}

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

function main() {
  const catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
  const wikiEntries = JSON.parse(fs.readFileSync(wikiPath, 'utf8')).entries || {};

  const byKey = new Map(catalog.map((r) => [r.key, r]));

  // Pre-collect per-(idol, dir) sorted keys for promise / result / television / group ordinals
  const promiseByIdol = new Map();
  const promiseResByIdol = new Map();
  const tvByIdol = new Map();
  const byIdolGroup = new Map();

  for (const r of catalog) {
    const [dir] = r.key.split('/');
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
  }
  for (const arr of [...promiseByIdol.values(), ...promiseResByIdol.values(), ...tvByIdol.values(), ...byIdolGroup.values()]) {
    arr.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }

  let fixedWiki = 0;
  let fixedPattern = 0;
  let fixedGroupOrdinal = 0;

  // Pass 1: wiki-titles + deterministic enza patterns
  for (const row of catalog) {
    if (!isRawTitle(row.title)) continue;

    const w = wikiEntries[row.key];
    if (w && Array.isArray(w.episodes)) {
      const usable = w.episodes.filter(isUsableWikiEpisode).map(normalizeWikiEpisode).find(Boolean);
      if (usable) {
        row.title = usable;
        if (!row.originalTitle || isRawTitle(row.originalTitle)) row.originalTitle = usable;
        fixedWiki++;
        continue;
      }
    }

    const [dir, file] = row.key.split('/');
    const id = file.replace(/\.json$/i, '');

    if (dir === 'produce_communications' && /^10\d{2}00100(\d{2})1$/.test(id)) {
      const n = Number(RegExp.$1);
      row.title = `Morning${toCircled(n)}`;
      if (!row.originalTitle || isRawTitle(row.originalTitle)) row.originalTitle = row.title;
      fixedPattern++;
      continue;
    }

    if (dir === 'produce_communication_cheers' && /^4[08]\d{2}001000(\d{2})$/.test(id)) {
      const idx = CHEER_IDX[RegExp.$1];
      if (idx) {
        row.title = `オーディション前${toCircled(idx)}`;
        if (!row.originalTitle || isRawTitle(row.originalTitle)) row.originalTitle = row.title;
        fixedPattern++;
        continue;
      }
    }

    if (dir === 'produce_communication_auditions' && /^50\d{2}001000(\d{2})$/.test(id)) {
      const label = AUDITION_MAP[RegExp.$1];
      if (label) {
        row.title = label;
        if (!row.originalTitle || isRawTitle(row.originalTitle)) row.originalTitle = row.title;
        fixedPattern++;
        continue;
      }
    }

    if (dir === 'produce_events' && /^70\d{2}0010(\d)$/.test(id)) {
      const label = SEASON_MAP[RegExp.$1];
      if (label) {
        row.title = label;
        if (!row.originalTitle || isRawTitle(row.originalTitle)) row.originalTitle = row.title;
        fixedPattern++;
        continue;
      }
    }

    if (dir === 'produce_events' && /^60\d{2}0010(\d)$/.test(id)) {
      const label = FINALS_MAP[RegExp.$1];
      if (label) {
        row.title = label;
        if (!row.originalTitle || isRawTitle(row.originalTitle)) row.originalTitle = row.title;
        fixedPattern++;
        continue;
      }
    }

    if (dir === 'produce_communications_promises') {
      const list = promiseByIdol.get(row.idol) || [];
      const idx = list.indexOf(row.key) + 1;
      row.title = `约定${toCircled(Math.max(1, idx))}`;
      if (!row.originalTitle || isRawTitle(row.originalTitle)) row.originalTitle = row.title;
      fixedPattern++;
      continue;
    }

    if (dir === 'produce_communication_promise_results') {
      const list = promiseResByIdol.get(row.idol) || [];
      const idx = list.indexOf(row.key) + 1;
      row.title = `约定结果${toCircled(Math.max(1, idx))}`;
      if (!row.originalTitle || isRawTitle(row.originalTitle)) row.originalTitle = row.title;
      fixedPattern++;
      continue;
    }

    if (dir === 'produce_communication_televisions') {
      const list = tvByIdol.get(row.idol) || [];
      const idx = list.indexOf(row.key) + 1;
      row.title = `电视出演${toCircled(Math.max(1, idx))}`;
      if (!row.originalTitle || isRawTitle(row.originalTitle)) row.originalTitle = row.title;
      fixedPattern++;
      continue;
    }
  }

  // Pass 2: 10XX00002 tutorial episodes (references 10XX00101 title resolved in Pass 1) + group-ordinal fallback
  for (const row of catalog) {
    if (!isRawTitle(row.title)) continue;
    const [dir, file] = row.key.split('/');
    const id = file.replace(/\.json$/i, '');

    if (dir === 'produce_events' && /^10(\d{2})00002$/.test(id)) {
      const idolCode = RegExp.$1;
      const baseRow = byKey.get(`produce_events/10${idolCode}00101.json`);
      const baseTitle = baseRow && !isRawTitle(baseRow.title) ? baseRow.title : 'W.I.N.G. 导入';
      row.title = `${baseTitle}（新手教程）`;
      if (!row.originalTitle || isRawTitle(row.originalTitle)) row.originalTitle = row.title;
      fixedPattern++;
      continue;
    }

    const gk = `${row.idol}\0${row.group}`;
    const siblings = byIdolGroup.get(gk) || [row.key];
    const idx = siblings.indexOf(row.key) + 1;
    const rawGroup = String(row.group || row.category || '剧情').trim();
    const leafGroup = rawGroup.split('/').map((s) => s.trim()).filter(Boolean).pop() || '剧情';
    const shortGroup = /^(W\.I\.N\.G\.篇|G\.R\.A\.D\.篇|S\.T\.E\.P\.篇|Landing Point篇|粉丝感谢祭篇)$/i.test(leafGroup)
      ? `${leafGroup.replace(/篇$/, '')} 剧情`
      : leafGroup;
    row.title = siblings.length > 1 ? `${shortGroup} · 第${idx}话` : shortGroup;
    if (!row.originalTitle || isRawTitle(row.originalTitle)) row.originalTitle = row.title;
    fixedGroupOrdinal++;
  }

  const remaining = catalog.filter((r) => isRawTitle(r.title));
  fs.writeFileSync(catalogPath, JSON.stringify(catalog, null, 1) + '\n', 'utf8');
  console.log(JSON.stringify({
    total: catalog.length,
    fixedWiki,
    fixedPattern,
    fixedGroupOrdinal,
    remainingRaw: remaining.length
  }, null, 2));
}

main();
