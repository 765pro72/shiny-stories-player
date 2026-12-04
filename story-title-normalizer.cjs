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

const IDOL_CANON_MAP = {
  '真乃': '樱木真乃', '櫻木真乃': '樱木真乃',
  '灯織': '风野灯织', '灯织': '风野灯织', '風野灯織': '风野灯织',
  'めぐる': '八宫巡', '八宮めぐる': '八宫巡', '八宮巡': '八宫巡',
  '恋鐘': '月冈恋钟', '恋钟': '月冈恋钟', '月岡恋鐘': '月冈恋钟',
  '摩美々': '田中摩美美', '摩美美': '田中摩美美',
  '咲耶': '白濑咲耶', '白瀬咲耶': '白濑咲耶',
  '結華': '三峰结华', '结华': '三峰结华', '三峰結華': '三峰结华',
  '霧子': '幽谷雾子', '雾子': '幽谷雾子', '幽谷霧子': '幽谷雾子',
  '果穂': '小宫果穗', '果穗': '小宫果穗', '小宮果穂': '小宫果穗',
  '智代子': '园田智代子', '園田智代子': '园田智代子',
  '樹里': '西城树里', '树里': '西城树里', '西城樹里': '西城树里',
  '凛世': '杜野凛世',
  '夏葉': '有栖川夏叶', '夏叶': '有栖川夏叶', '有栖川夏葉': '有栖川夏叶',
  '甘奈': '大崎甘奈',
  '甜花': '大崎甜花',
  '千雪': '桑山千雪',
  'あさひ': '芹泽朝日', '朝日': '芹泽朝日', '芹沢あさひ': '芹泽朝日', '芹沢朝日': '芹泽朝日',
  '冬優子': '黛冬优子', '冬优子': '黛冬优子', '黛冬優子': '黛冬优子',
  '愛依': '和泉爱依', '爱依': '和泉爱依', '和泉愛依': '和泉爱依',
  '透': '浅仓透', '浅倉透': '浅仓透',
  '円香': '樋口圆香', '圆香': '樋口圆香', '樋口円香': '樋口圆香',
  '小糸': '福丸小糸',
  '雛菜': '市川雏菜', '雏菜': '市川雏菜', '市川雛菜': '市川雏菜',
  'にちか': '七草日花', '日花': '七草日花', '七草にちか': '七草日花',
  '美琴': '绯田美琴', '緋田美琴': '绯田美琴',
  'ルカ': '斑鸠路加', '路加': '斑鸠路加', '斑鳩ルカ': '斑鸠路加',
  '羽那': '铃木羽那', '鈴木羽那': '铃木羽那',
  'はるき': '郁田春希', '春希': '郁田春希', '郁田はるき': '郁田春希',
  'シャニP': '制作人', 'プロデューサー': '制作人'
};

const RAW_FOLDER_GROUP_MAP = {
  '3rd_produce_area': 'G.R.A.D.篇',
  '4th_produce_area': 'Landing Point篇',
  '5th_produce_area': 'S.T.E.P.篇',
  'fan_meeting': '粉丝感谢祭篇',
  'birthday_event': '生日特别剧情',
  'mypage_communications': '主页对话',
  'produce_communication_promise_results': '约定结果',
  'produce_communication_televisions': '电视出演',
  'produce_communications': 'Morning',
  'produce_communication_judges': '评审剧情',
  'produce_communication_cheers': '试镜前',
  'produce_communication_auditions': '试镜后'
};

let _communityOverridesCache = null;
function loadCommunityOverrides() {
  if (_communityOverridesCache) return _communityOverridesCache;
  try {
    const fs = require('fs');
    const path = require('path');
    const p = path.join(__dirname, 'data', 'community-title-overrides.json');
    if (fs.existsSync(p)) {
      const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
      _communityOverridesCache = raw && raw.entries ? raw.entries : {};
      return _communityOverridesCache;
    }
  } catch {}
  _communityOverridesCache = {};
  return _communityOverridesCache;
}

function cleanCatalogMetadata(catalog) {
  if (!Array.isArray(catalog)) return { changed: 0 };
  const overrides = loadCommunityOverrides();
  const normRes = normalizeCatalogTitles(catalog);
  const normGroup = (g) => String(g || '').normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
  const eventGroupMap = new Map();
  for (const s of catalog) {
    if (s && s.category === '活动剧情' && s.group) {
      const ng = normGroup(s.group);
      if (ng && !eventGroupMap.has(ng)) eventGroupMap.set(ng, { group: s.group, idol: s.idol });
    }
  }

  let fixed = normRes.changed || 0;
  for (const s of catalog) {
    if (!s || typeof s !== 'object') continue;
    const ov = overrides[s.key];
    if (ov && (s.group === '社区机翻 · 待核对标题' || /^(剧情|活动剧情|培育剧情|特别剧情)\s+\d+/.test(s.title || '') || s.metadataPending)) {
      if (ov.title) s.title = ov.title;
      if (ov.group) s.group = ov.group;
      if (ov.idol) s.idol = ov.idol;
      if (ov.category) s.category = ov.category;
      if (s.metadataPending) delete s.metadataPending;
      fixed++;
    }
    if (s.idol && IDOL_CANON_MAP[s.idol]) {
      s.idol = IDOL_CANON_MAP[s.idol];
      fixed++;
    }
    if (/[\uac00-\ud7af]/.test(s.group || '')) {
      if (/W\.I\.N\.G/i.test(s.group)) {
        s.category = '偶像剧情';
        s.group = 'W.I.N.G.篇';
      } else if (/감사제/.test(s.group)) {
        s.category = '偶像剧情';
        s.group = '粉丝感谢祭篇';
      } else if (String(s.key || '').startsWith('produce_communication_promise_results/')) {
        s.idol = '和泉爱依';
        s.category = '偶像剧情';
        s.group = '约定剧情';
        s.title = '约定结果 · ' + String(s.key).split('/').pop().replace('.json', '');
      } else {
        s.group = s.category || '其他';
      }
      fixed++;
    }
    if (s.originalGroup && /[\uac00-\ud7af]/.test(s.originalGroup)) {
      s.originalGroup = s.group;
    }
    if (s.originalTitle && /[\uac00-\ud7af]/.test(s.originalTitle)) {
      s.originalTitle = s.title;
    }
    if (s.category === '官方补充剧情' && s.group) {
      const ev = eventGroupMap.get(normGroup(s.group));
      if (ev) {
        s.category = '活动剧情';
        s.idol = ev.idol || '283活动剧情';
        s.group = ev.group;
        fixed++;
      }
    }
    if (/^present_event_/i.test(s.group || '')) {
      s.group = '节日与纪念日剧情';
      if (s.category === '官方补充剧情') s.category = '节日剧情';
      fixed++;
    } else if (/^seasonal_event_/i.test(s.group || '')) {
      s.group = '季节活动剧情';
      if (s.category === '官方补充剧情') s.category = '节日剧情';
      fixed++;
    } else if (/^seasonal_present_event_/i.test(s.group || '')) {
      s.group = '节日礼物剧情';
      if (s.category === '官方补充剧情') s.category = '节日剧情';
      fixed++;
    } else if (/^joke\d{4}$/i.test(s.group || '')) {
      s.group = '愚人节特别剧情';
      s.category = '活动剧情';
      fixed++;
    } else if (s.group === 'business_unit_communication') {
      s.group = '组合营业剧情';
      s.category = '营业剧情';
      fixed++;
    } else if (s.group && RAW_FOLDER_GROUP_MAP[s.group]) {
      s.group = RAW_FOLDER_GROUP_MAP[s.group];
      fixed++;
    }

    const mKey = String(s.key || '').match(/^(\w+)\/(\d+)\.json$/);
    if (mKey && /^标题待核实/.test(s.title || '')) {
      const [, folder, idStr] = mKey;
      const epNum = Number(idStr.slice(-2)) || 0;
      const grpId = idStr.slice(0, -2) || idStr;
      let nextTitle = s.title;
      if (folder === 'game_event_communications') {
        nextTitle = '活动剧情 ' + grpId + (epNum > 0 ? ' · 第' + epNum + '话' : '');
        if (s.group === 'game_event_communications') s.group = '活动补充剧情';
      } else if (folder === 'special_communications') {
        nextTitle = '特别剧情 ' + grpId + (epNum > 0 ? ' · 第' + epNum + '话' : '');
        if (s.group === 'special_communications') s.group = '特别剧情';
      } else if (folder === 'produce_events') {
        const chap = idStr.slice(4, 7);
        if (chap === '002') {
          nextTitle = '粉丝感谢祭' + (epNum > 0 ? ' · 第' + epNum + '话' : '');
          if (s.group === 'produce_events') s.group = '粉丝感谢祭篇';
        } else {
          nextTitle = '培育剧情 ' + grpId + (epNum > 0 ? ' · 第' + epNum + '话' : '');
          if (s.group === 'produce_events') s.group = '培育补充剧情';
        }
      }
      if (nextTitle !== s.title && !isBadStoryTitle(nextTitle)) {
        s.title = nextTitle;
        fixed++;
      }
    }
  }
  return { changed: fixed };
}

module.exports = {
  normalizeCatalogTitles,
  cleanCatalogMetadata,
  isBadStoryTitle
};
