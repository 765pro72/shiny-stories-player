/* ═══════════════════════════════════════════════════════════════════════════
   Bilibili Danmaku Alignment & Incremental Auto-Update Engine
   - Parses local .m4a mvhd headers for exact official voice durations
   - Simulates enza Auto-Play timeline to anchor Bilibili danmaku onto (step, delayMs)
   - Supports on-demand BV import & cooldown-gated incremental refresh
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const BILI_HEADERS = {
  'User-Agent': 'Mozilla/5.0'
};

function getM4aDuration(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return 0;
  try {
    const fd = fs.openSync(filePath, 'r');
    const stat = fs.fstatSync(fd);
    const readLen = Math.min(stat.size, 65536);
    const buf = Buffer.allocUnsafe(readLen);
    fs.readSync(fd, buf, 0, readLen, 0);
    fs.closeSync(fd);
    const idx = buf.indexOf(Buffer.from('mvhd'));
    if (idx < 0 || idx + 24 >= buf.length) return 0;
    const version = buf[idx + 4];
    if (version === 0) {
      const timescale = buf.readUInt32BE(idx + 16);
      const duration = buf.readUInt32BE(idx + 20);
      return timescale ? duration / timescale : 0;
    }
    if (idx + 36 <= buf.length) {
      const timescale = buf.readUInt32BE(idx + 24);
      const duration = Number(buf.readBigUInt64BE(idx + 28));
      return timescale ? duration / timescale : 0;
    }
    return 0;
  } catch {
    return 0;
  }
}

function resolveVoiceDuration(voiceKey, cacheRoots) {
  if (!voiceKey) return 0;
  const rels = [
    path.join('sounds', 'voice', 'events', voiceKey + '.m4a'),
    path.join('sounds', 'voice', voiceKey + '.m4a')
  ];
  for (const root of cacheRoots || []) {
    if (!root) continue;
    for (const rel of rels) {
      const fp = path.join(root, rel);
      const dur = getM4aDuration(fp);
      if (dur > 0) return dur;
    }
  }
  return 0;
}

function buildAutoPlayTimeline(script, cacheRoots = []) {
  let t = 3.0;
  const tracks = [];
  if (!Array.isArray(script)) return { totalSec: t, tracks };
  for (let i = 0; i < script.length; i++) {
    const row = script[i];
    if (!row || typeof row !== 'object') continue;
    const start = t;
    let dur = 0;
    if (row.voice) {
      const vDur = resolveVoiceDuration(row.voice, cacheRoots);
      dur = (vDur > 0 ? vDur : 2.5) + 0.85;
    } else if (row.text) {
      const chars = String(row.text).replace(/\\n|\r\n|\r|\s/g, '').length;
      dur = Math.max(1.5, 0.8 + chars * 0.08);
    }
    if (row.waitTime) dur += Number(row.waitTime) / 1000;
    if (dur === 0 && (row.bg || row.bgEffect)) dur += 0.6;
    t += dur;
    if (row.text) {
      tracks.push({ step: i, start, end: t });
    }
  }
  return { totalSec: t, tracks };
}

function parseBvidInput(input) {
  const raw = String(input || '').trim();
  const bvMatch = raw.match(/BV[0-9A-Za-z]{10}/);
  if (!bvMatch) return null;
  let page = 1;
  const pMatch = raw.match(/[?&]p=(\d+)/i);
  if (pMatch) page = Math.max(1, Number(pMatch[1]) || 1);
  return { bvid: bvMatch[0], page };
}

async function fetchJsonWithTimeout(url, ms = 12000) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), ms);
  try {
    const res = await fetch(url, { headers: BILI_HEADERS, signal: ac.signal });
    if (!res.ok) throw Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function fetchBiliView(bvid) {
  const j = await fetchJsonWithTimeout(`https://api.bilibili.com/x/web-interface/view?bvid=${encodeURIComponent(bvid)}`);
  if (j.code !== 0 || !j.data) throw Error(j.message || `B站视频接口异常 (${j.code})`);
  return j.data;
}

async function fetchBiliMedialist(mlId, ps = 20) {
  const clean = String(mlId).replace(/^ml/i, '');
  const j = await fetchJsonWithTimeout(`https://api.bilibili.com/x/v2/medialist/resource/list?type=3&biz_id=${encodeURIComponent(clean)}&ps=${ps}`);
  if (j.code !== 0 || !j.data) throw Error(j.message || `B站播单接口异常 (${j.code})`);
  return j.data.media_list || [];
}

async function fetchBiliDanmakuXml(cid, ms = 12000) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), ms);
  try {
    const res = await fetch(`https://comment.bilibili.com/${encodeURIComponent(cid)}.xml`, {
      headers: { ...BILI_HEADERS, 'Accept-Encoding': 'gzip, deflate, br' },
      signal: ac.signal
    });
    if (!res.ok) throw Error(`HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    const text = buf.toString('utf8');
    if (text.includes('<d p=')) return text;
    try { return zlib.inflateRawSync(buf).toString('utf8'); } catch {}
    try { return zlib.gunzipSync(buf).toString('utf8'); } catch {}
    return text;
  } finally {
    clearTimeout(timer);
  }
}

function unescapeXml(s) {
  return String(s || '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, '&');
}

function parseDanmakuXml(xml) {
  const out = [];
  if (!xml) return out;
  const re = /<d p="([^"]+)">([\s\S]*?)<\/d>/g;
  let m;
  while ((m = re.exec(xml)) !== null) {
    const parts = m[1].split(',');
    const time = Number(parts[0]);
    const mode = Number(parts[1]) || 1;
    const size = Number(parts[2]) || 25;
    const colorInt = Number(parts[3]);
    const ts = Number(parts[4]) || 0;
    const text = unescapeXml(m[2]).replace(/[\r\n\t]+/g, ' ').trim();
    if (!Number.isFinite(time) || time < 0 || !text) continue;
    const color = Number.isFinite(colorInt)
      ? '#' + (colorInt & 0xffffff).toString(16).padStart(6, '0').toUpperCase()
      : '#FFFFFF';
    out.push({ time, mode, size, color, ts, text });
  }
  return out.sort((a, b) => a.time - b.time);
}

function normDanmakuText(s) {
  return String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function dedupeDanmakuItems(items) {
  const sorted = [...(items || [])].sort((a, b) => (a.step - b.step) || (a.delayMs - b.delayMs));
  const lastSeen = new Map();
  const out = [];
  for (const item of sorted) {
    const key = `${item.step}|${normDanmakuText(item.text)}`;
    const prevDelay = lastSeen.get(key);
    if (prevDelay !== undefined && Math.abs(item.delayMs - prevDelay) <= 800) continue;
    lastSeen.set(key, item.delayMs);
    out.push(item);
  }
  return out;
}

function alignDanmakuForStory({ key, script, cacheRoots = [], bvid, cid, page = 1, title = '', part = '', duration = 0, xml = '' }) {
  const { totalSec, tracks } = buildAutoPlayTimeline(script, cacheRoots);
  const videoDur = Number(duration) > 0 ? Number(duration) : totalSec;
  const scale = totalSec > 0 ? (videoDur / totalSec) : 1;
  const ratio = videoDur > 0 ? (totalSec / videoDur) : 1;
  const confidence = (ratio >= 0.85 && ratio <= 1.18) ? 'high' : (ratio >= 0.72 && ratio <= 1.32) ? 'medium' : 'low';
  const rawList = parseDanmakuXml(xml);
  const items = [];

  if (tracks.length) {
    let cursor = 0;
    for (const dm of rawList) {
      while (cursor + 1 < tracks.length && tracks[cursor].end * scale < dm.time) {
        cursor++;
      }
      const tr = tracks[cursor];
      const sStart = tr.start * scale;
      const sEnd = tr.end * scale;
      const capMs = Math.min(6500, Math.max(2500, Math.round((sEnd - sStart) * 1000)));
      const rawDelay = Math.round((dm.time - sStart) * 1000);
      const delayMs = Math.max(0, Math.min(capMs, rawDelay));
      items.push({
        step: tr.step,
        delayMs,
        text: dm.text,
        color: dm.color,
        mode: dm.mode
      });
    }
  }

  const deduped = dedupeDanmakuItems(items);
  return {
    version: 1,
    key,
    updatedAt: new Date().toISOString(),
    sources: [{
      bvid,
      cid,
      page,
      title,
      part,
      duration: Math.round(videoDur),
      simDuration: Number(totalSec.toFixed(1)),
      ratio: Number(ratio.toFixed(3)),
      confidence,
      count: deduped.length,
      fetchedAt: new Date().toISOString()
    }],
    items: deduped
  };
}

function mergeDanmakuPayloads(existing, incoming) {
  if (!existing || !Array.isArray(existing.items)) return incoming;
  if (!incoming || !Array.isArray(incoming.items)) return existing;
  const srcMap = new Map();
  for (const s of [...(existing.sources || []), ...(incoming.sources || [])]) {
    if (!s) continue;
    const k = `${s.bvid || ''}:${s.cid || s.page || ''}`;
    srcMap.set(k, { ...(srcMap.get(k) || {}), ...s });
  }
  const items = dedupeDanmakuItems([...(existing.items || []), ...(incoming.items || [])]);
  return {
    version: 1,
    key: incoming.key || existing.key,
    updatedAt: new Date().toISOString(),
    sources: [...srcMap.values()],
    items
  };
}

function isValidStoryKey(key) {
  return typeof key === 'string' && /^\w+\/[\w-]+\.json$/.test(key) && !key.includes('..');
}

function readStoryDanmaku(key, roots = []) {
  if (!isValidStoryKey(key)) return null;
  let merged = null;
  // Merge from lowest priority (bundled) to highest priority (user overrides)
  const ordered = [...roots].filter(Boolean).reverse();
  for (const dir of ordered) {
    const fp = path.join(dir, key);
    if (!fs.existsSync(fp)) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(fp, 'utf8'));
      merged = merged ? mergeDanmakuPayloads(merged, parsed) : parsed;
    } catch {}
  }
  return merged;
}

function writeStoryDanmaku(key, dir, payload) {
  if (!isValidStoryKey(key) || !dir) return;
  const fp = path.join(dir, key);
  fs.mkdirSync(path.dirname(fp), { recursive: true });
  const tmp = fp + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(payload), 'utf8');
  fs.renameSync(tmp, fp);
}

function readSourceMap(roots = []) {
  const out = {};
  const ordered = [...roots].filter(Boolean).reverse();
  for (const file of ordered) {
    if (!fs.existsSync(file)) continue;
    try {
      const obj = JSON.parse(fs.readFileSync(file, 'utf8'));
      for (const [k, arr] of Object.entries(obj || {})) {
        if (!Array.isArray(arr)) continue;
        const map = new Map();
        for (const s of [...(out[k] || []), ...arr]) {
          if (s && s.bvid) map.set(`${s.bvid}:${s.cid || s.page || 1}`, s);
        }
        out[k] = [...map.values()];
      }
    } catch {}
  }
  return out;
}

function writeSourceMap(file, mapObj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(mapObj, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

function loadLocalScript(key, cacheRoots = []) {
  if (!isValidStoryKey(key)) return null;
  for (const root of cacheRoots) {
    if (!root) continue;
    const fp = path.join(root, 'json', key);
    if (!fs.existsSync(fp)) continue;
    try {
      return JSON.parse(fs.readFileSync(fp, 'utf8'));
    } catch {}
  }
  return null;
}

function readRefreshState(dir) {
  if (!dir) return {};
  const fp = path.join(dir, '.refresh-state.json');
  try {
    return fs.existsSync(fp) ? JSON.parse(fs.readFileSync(fp, 'utf8')) : {};
  } catch {
    return {};
  }
}

function writeRefreshState(dir, state) {
  if (!dir) return;
  try {
    fs.mkdirSync(dir, { recursive: true });
    const fp = path.join(dir, '.refresh-state.json');
    const tmp = fp + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(state), 'utf8');
    fs.renameSync(tmp, fp);
  } catch {}
}

async function refreshStoryDanmaku({
  key,
  cacheRoots = [],
  danmakuRoots = [],
  sourceMapFiles = [],
  userDanmakuDir,
  force = false,
  cooldownMs = 6 * 3600 * 1000,
  fetchScript = null
}) {
  if (!isValidStoryKey(key)) throw Error('剧情编号无效');
  const existing = readStoryDanmaku(key, [userDanmakuDir, ...danmakuRoots]);
  if (process.env.SHINY_OFFLINE === '1') return { updated: false, offline: true, payload: existing };

  const sourceMap = readSourceMap(sourceMapFiles);
  const srcCandidates = new Map();
  for (const s of [...(existing?.sources || []), ...(sourceMap[key] || [])]) {
    if (s && s.bvid) srcCandidates.set(`${s.bvid}:${s.cid || s.page || 1}`, s);
  }
  if (!srcCandidates.size) return { updated: false, noSources: true, payload: existing };

  const state = readRefreshState(userDanmakuDir);
  const lastAt = Number(state[key] || 0);
  if (!force && lastAt && (Date.now() - lastAt) < cooldownMs) {
    return { updated: false, throttled: true, payload: existing };
  }

  let script = loadLocalScript(key, cacheRoots);
  if (!script && typeof fetchScript === 'function') {
    script = await fetchScript(key);
  }
  if (!Array.isArray(script) || !script.length) {
    return { updated: false, missingScript: true, payload: existing };
  }

  const beforeCount = existing?.items?.length || 0;
  let merged = existing;
  for (const src of srcCandidates.values()) {
    let cid = src.cid;
    let duration = src.duration;
    let title = src.title || '';
    let part = src.part || '';
    const pageNum = Math.max(1, Number(src.page) || 1);
    if (!cid || !duration) {
      const view = await fetchBiliView(src.bvid);
      const pg = (view.pages || [])[pageNum - 1] || view.pages?.[0];
      if (!pg) continue;
      cid = pg.cid;
      duration = pg.duration;
      title = view.title || title;
      part = pg.part || part;
    }
    const xml = await fetchBiliDanmakuXml(cid);
    const aligned = alignDanmakuForStory({
      key,
      script,
      cacheRoots,
      bvid: src.bvid,
      cid,
      page: pageNum,
      title,
      part,
      duration,
      xml
    });
    merged = merged ? mergeDanmakuPayloads(merged, aligned) : aligned;
  }

  state[key] = Date.now();
  writeRefreshState(userDanmakuDir, state);

  const afterCount = merged?.items?.length || 0;
  if (merged && userDanmakuDir && (afterCount > beforeCount || !existing)) {
    writeStoryDanmaku(key, userDanmakuDir, merged);
  }
  return {
    updated: true,
    added: Math.max(0, afterCount - beforeCount),
    total: afterCount,
    payload: merged
  };
}

async function refreshBatchDanmaku({
  userDanmakuDir,
  danmakuRoots = [],
  sourceMapFiles = [],
  cacheRoots = [],
  maxChecks = 20,
  cooldownMs = 12 * 3600 * 1000,
  progress = () => {}
}) {
  if (process.env.SHINY_OFFLINE === '1') return { checked: 0, updated: 0, added: 0 };
  const sourceMap = readSourceMap(sourceMapFiles);
  const state = readRefreshState(userDanmakuDir);
  const now = Date.now();
  const candidates = Object.keys(sourceMap)
    .filter(k => isValidStoryKey(k) && Array.isArray(sourceMap[k]) && sourceMap[k].length > 0)
    .map(k => ({ key: k, lastAt: Number(state[k] || 0) }))
    .filter(x => (now - x.lastAt) >= cooldownMs)
    .sort((a, b) => a.lastAt - b.lastAt)
    .slice(0, maxChecks);

  let checked = 0, updated = 0, added = 0;
  for (const item of candidates) {
    try {
      const r = await refreshStoryDanmaku({
        key: item.key,
        cacheRoots,
        danmakuRoots,
        sourceMapFiles,
        userDanmakuDir,
        cooldownMs
      });
      checked++;
      if (r.added > 0) {
        updated++;
        added += r.added;
      }
      progress(`正在检查剧情弹幕更新（${checked}/${candidates.length}）…`);
    } catch (e) {
      if (/HTTP (412|429|403)/.test(e?.message || '')) break;
    }
    await new Promise(r => setTimeout(r, 350));
  }
  return { checked, updated, added };
}

const DM_T2S = {'檻':'槛','報':'报','黒':'黑','絆':'绊','環':'环','樣':'样','體':'体','戀':'恋','緣':'缘','個':'个','時':'时','間':'间','達':'达','進':'进','來':'来','會':'会','後':'后','髮':'发','髪':'发','點':'点','線':'线','邊':'边','聲':'声','顔':'颜','顏':'颜','變':'变','樂':'乐','園':'园','區':'区','難':'难','關':'关','係':'系','繰':'缲','歸':'归','處':'处','麼':'么','們':'们','戲':'戏','節':'节','誕':'诞','傷':'伤','夢':'梦','遙':'遥','遠':'远','畫':'画','寫':'写','實':'实','現':'现','場':'场','劇':'剧','讀':'读','書':'书','話':'话','語':'语','說':'说','誰':'谁','錢':'钱','廣':'广','從':'从','對':'对','帶':'带','幾':'几','當':'当','讓':'让','還':'还','這':'这','過':'过','運':'运','靜':'静','響':'响','魚':'鱼','鳥':'鸟','麗':'丽','黃':'黄','賀':'贺','櫻':'樱','樹':'树','葉':'叶','紅':'红','綠':'绿','藍':'蓝','銀':'银','鋼':'钢','鐵':'铁','車':'车','馬':'马','淚':'泪','涙':'泪'};
function normMatchTitle(s) {
  return String(s || '')
    .replace(/[\u4e00-\u9fff]/g, c => DM_T2S[c] || c)
    .normalize('NFKC')
    .replace(/[【】「」『』（）()\[\]《》〈〉]/g, '')
    .replace(/[\s\p{P}\p{S}]/gu, '')
    .replace(/編/g, '篇')
    .toLowerCase();
}

function parseEpisodeOrder(partName, pageIdx, totalLen) {
  const s = String(partName || '');
  if (/序章|序幕|プロローグ|prologue/i.test(s)) return 0;
  if (/终章|終章|尾声|尾聲|エピローグ|epilogue/i.test(s)) return Math.max(0, totalLen - 1);
  const m = s.match(/第?\s*([0-9]+|[一二三四五六七八九十]+)\s*[话話幕章]/);
  if (m) {
    const cn = { '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9, '十': 10 };
    const n = /^\d+$/.test(m[1]) ? Number(m[1]) : (cn[m[1]] || 0);
    if (n >= 1 && n <= totalLen) return n;
  }
  if (pageIdx >= 0 && pageIdx < totalLen) return pageIdx;
  return -1;
}

function alignConcatenatedDanmaku({ episodes, cacheRoots = [], bvid, cid, page = 1, title = '', part = '', duration = 0, xml = '' }) {
  const SEG_GAP = 4.0;
  let cursorSec = 0;
  const segments = [];
  for (let i = 0; i < (episodes || []).length; i++) {
    const ep = episodes[i];
    const tl = buildAutoPlayTimeline(ep.script, cacheRoots);
    const segStart = cursorSec;
    const segEnd = segStart + tl.totalSec;
    segments.push({ key: ep.key, script: ep.script, tl, segStart, segEnd });
    cursorSec = segEnd + (i + 1 < episodes.length ? SEG_GAP : 0);
  }
  const totalConcatSec = Math.max(1, cursorSec);
  const videoDur = Number(duration) > 0 ? Number(duration) : totalConcatSec;
  const scale = videoDur / totalConcatSec;
  const ratio = totalConcatSec / videoDur;
  const confidence = (ratio >= 0.85 && ratio <= 1.18) ? 'high' : (ratio >= 0.72 && ratio <= 1.32) ? 'medium' : 'low';
  const rawList = parseDanmakuXml(xml);
  const byKey = new Map();

  for (const seg of segments) {
    const winStart = seg.segStart * scale;
    const winEnd = seg.segEnd * scale;
    const tracks = seg.tl.tracks;
    const items = [];
    if (tracks.length) {
      let trIdx = 0;
      for (const dm of rawList) {
        if (dm.time < winStart - 1.5 || dm.time > winEnd + 1.5) continue;
        const localT = Math.max(0, (dm.time - winStart) / Math.max(0.01, scale));
        while (trIdx + 1 < tracks.length && tracks[trIdx].end < localT) {
          trIdx++;
        }
        const tr = tracks[trIdx];
        const sStart = tr.start * scale;
        const sEnd = tr.end * scale;
        const capMs = Math.min(6500, Math.max(2500, Math.round((sEnd - sStart) * 1000)));
        const rawDelay = Math.round((localT - tr.start) * scale * 1000);
        const delayMs = Math.max(0, Math.min(capMs, rawDelay));
        items.push({
          step: tr.step,
          delayMs,
          text: dm.text,
          color: dm.color,
          mode: dm.mode
        });
      }
    }
    const deduped = dedupeDanmakuItems(items);
    byKey.set(seg.key, {
      version: 1,
      key: seg.key,
      updatedAt: new Date().toISOString(),
      sources: [{
        bvid,
        cid,
        page,
        title,
        part,
        duration: Math.round(videoDur),
        simDuration: Number(totalConcatSec.toFixed(1)),
        ratio: Number(ratio.toFixed(3)),
        confidence,
        splitEpisodes: segments.length,
        count: deduped.length,
        fetchedAt: new Date().toISOString()
      }],
      items: deduped
    });
  }
  return { ratio, confidence, totalConcatSec, byKey };
}

async function searchBiliVideoFallback(keyword) {
  const q = String(keyword || '').trim();
  if (!q) return null;
  try {
    const j = await fetchJsonWithTimeout(`https://api.bilibili.com/x/web-interface/search/type?search_type=video&keyword=${encodeURIComponent('闪耀色彩 ' + q)}&page=1`, 8000);
    const list = j?.data?.result || [];
    const nq = normMatchTitle(q);
    for (const item of list.slice(0, 6)) {
      const cleanT = String(item.title || '').replace(/<[^>]+>/g, '');
      const nt = normMatchTitle(cleanT);
      if (item.bvid && nq.length >= 3 && (nt.includes(nq) || nq.includes(nt))) {
        return { bvid: item.bvid, title: cleanT };
      }
    }
  } catch {}
  return null;
}

async function resolveAndAlignStoryDanmaku({
  key,
  catalog = [],
  guideLinks = [],
  cacheRoots = [],
  danmakuRoots = [],
  sourceMapFiles = [],
  userDanmakuDir,
  force = false,
  cooldownMs = 6 * 3600 * 1000,
  fetchScript = null
}) {
  if (!isValidStoryKey(key)) throw Error('剧情编号无效');
  const existing = readStoryDanmaku(key, [userDanmakuDir, ...danmakuRoots]);
  if (process.env.SHINY_OFFLINE === '1') return { resolved: false, offline: true, payload: existing };

  const state = readRefreshState(userDanmakuDir);
  const lastAt = Number(state[key] || 0);
  if (!force && lastAt && (Date.now() - lastAt) < cooldownMs) {
    return { resolved: false, throttled: true, payload: existing };
  }

  const storyMeta = catalog.find(c => c.key === key);
  const groupName = storyMeta?.wikiGroup || storyMeta?.originalGroup || storyMeta?.group || '';
  const searchTargets = [groupName, storyMeta?.title || ''].map(normMatchTitle).filter(s => s.length >= 3);

  const siblings = groupName
    ? catalog.filter(c => (c.wikiGroup || c.originalGroup || c.group || '') === groupName).sort((a, b) => a.key.localeCompare(b.key))
    : (storyMeta ? [storyMeta] : []);
  const myIndex = Math.max(0, siblings.findIndex(s => s.key === key));

  // Find candidate link from Tencent Doc guideLinks
  let matchedLink = null;
  for (const lk of guideLinks || []) {
    const lt = normMatchTitle(lk.text || lk.lineText || '');
    if (!lt) continue;
    if (searchTargets.some(t => lt === t || (t.length >= 4 && (lt.includes(t) || t.includes(lt))))) {
      matchedLink = lk;
      break;
    }
  }

  let candidateBv = null;
  if (matchedLink) {
    const bvM = String(matchedLink.url || '').match(/BV[0-9A-Za-z]{10}/);
    const mlM = String(matchedLink.url || '').match(/medialist\/detail\/ml(\d+)/i);
    if (bvM) {
      candidateBv = bvM[0];
    } else if (mlM) {
      let mlItems = null;
      const mlCache = userDanmakuDir ? path.join(userDanmakuDir, '.ml-cache', `ml_${mlM[1]}.json`) : '';
      try { if (mlCache && fs.existsSync(mlCache)) mlItems = JSON.parse(fs.readFileSync(mlCache, 'utf8')); } catch {}
      if (!mlItems) {
        mlItems = await fetchBiliMedialist(mlM[1], 30);
        if (mlCache) {
          try { fs.mkdirSync(path.dirname(mlCache), { recursive: true }); fs.writeFileSync(mlCache, JSON.stringify(mlItems)); } catch {}
        }
      }
      for (const it of mlItems || []) {
        const nt = normMatchTitle(it.title || '');
        if (searchTargets.some(t => nt.includes(t) || t.includes(nt))) {
          candidateBv = it.bv_id;
          break;
        }
      }
      if (!candidateBv && mlItems?.[0]?.bv_id) candidateBv = mlItems[0].bv_id;
    }
  }

  if (!candidateBv && searchTargets.length) {
    const fb = await searchBiliVideoFallback(groupName || storyMeta?.title);
    if (fb) candidateBv = fb.bvid;
  }

  // Record attempt timestamp to avoid repeated hits on unmatched stories
  state[key] = Date.now();
  writeRefreshState(userDanmakuDir, state);

  if (!candidateBv) {
    return { resolved: false, notFound: true, payload: existing };
  }

  const getScript = async (k) => {
    let sc = loadLocalScript(k, cacheRoots);
    if (!sc && typeof fetchScript === 'function') {
      try { sc = await fetchScript(k); } catch {}
    }
    return sc;
  };

  const view = await fetchBiliView(candidateBv);
  const pages = Array.isArray(view.pages) ? view.pages : [];
  if (!pages.length) return { resolved: false, payload: existing };

  const userMapFile = userDanmakuDir ? path.join(userDanmakuDir, 'source-map.json') : '';
  const curUserMap = userMapFile ? readSourceMap([userMapFile]) : {};
  const recordSource = (k, pg, pageNum) => {
    if (!userMapFile) return;
    const prevArr = curUserMap[k] || [];
    const dedup = new Map(prevArr.map(s => [`${s.bvid}:${s.cid || s.page || 1}`, s]));
    dedup.set(`${candidateBv}:${pg.cid}`, { bvid: candidateBv, cid: pg.cid, page: pageNum, title: view.title || '', part: pg.part || '', duration: pg.duration });
    curUserMap[k] = [...dedup.values()];
  };

  if (pages.length > 1) {
    const ntTitle = normMatchTitle(storyMeta?.title || '');
    let chosenIdx = pages.findIndex(p => ntTitle.length >= 3 && normMatchTitle(p.part || '').includes(ntTitle));
    if (chosenIdx < 0) {
      const epIdx = parseEpisodeOrder(pages[myIndex]?.part, myIndex, siblings.length || pages.length);
      chosenIdx = pages.findIndex((p, idx) => parseEpisodeOrder(p.part, idx, siblings.length || pages.length) === myIndex);
      if (chosenIdx < 0 && epIdx >= 0 && myIndex < pages.length) chosenIdx = myIndex;
    }
    if (chosenIdx < 0 || chosenIdx >= pages.length) chosenIdx = 0;
    const pg = pages[chosenIdx];
    const script = await getScript(key);
    if (!Array.isArray(script) || !script.length) return { resolved: false, missingScript: true, payload: existing };
    const xml = await fetchBiliDanmakuXml(pg.cid);
    const aligned = alignDanmakuForStory({
      key, script, cacheRoots, bvid: candidateBv, cid: pg.cid, page: chosenIdx + 1, title: view.title || '', part: pg.part || '', duration: pg.duration, xml
    });
    const merged = existing ? mergeDanmakuPayloads(existing, aligned) : aligned;
    if (userDanmakuDir) {
      writeStoryDanmaku(key, userDanmakuDir, merged);
      recordSource(key, pg, chosenIdx + 1);
      writeSourceMap(userMapFile, curUserMap);
    }
    return { resolved: true, added: aligned.items.length, total: merged.items.length, payload: merged };
  }

  // Single-P video: check single-episode ratio vs concatenated multi-episode ratio
  const pg = pages[0];
  const script = await getScript(key);
  if (!Array.isArray(script) || !script.length) return { resolved: false, missingScript: true, payload: existing };
  const singleTl = buildAutoPlayTimeline(script, cacheRoots);
  const singleRatio = pg.duration > 0 ? (singleTl.totalSec / pg.duration) : 1;

  if ((singleRatio >= 0.72 && singleRatio <= 1.32) || siblings.length <= 1) {
    const xml = await fetchBiliDanmakuXml(pg.cid);
    const aligned = alignDanmakuForStory({
      key, script, cacheRoots, bvid: candidateBv, cid: pg.cid, page: 1, title: view.title || '', part: pg.part || '', duration: pg.duration, xml
    });
    const merged = existing ? mergeDanmakuPayloads(existing, aligned) : aligned;
    if (userDanmakuDir) {
      writeStoryDanmaku(key, userDanmakuDir, merged);
      recordSource(key, pg, 1);
      writeSourceMap(userMapFile, curUserMap);
    }
    return { resolved: true, added: aligned.items.length, total: merged.items.length, payload: merged };
  }

  // Try loading all sibling episodes for single-P concatenated split
  const episodes = [];
  for (const sib of siblings) {
    const sc = sib.key === key ? script : await getScript(sib.key);
    if (Array.isArray(sc) && sc.length) episodes.push({ key: sib.key, script: sc });
  }
  const xml = await fetchBiliDanmakuXml(pg.cid);
  const concat = alignConcatenatedDanmaku({
    episodes, cacheRoots, bvid: candidateBv, cid: pg.cid, page: 1, title: view.title || '', part: pg.part || '', duration: pg.duration, xml
  });

  if (concat.confidence !== 'low') {
    let myMerged = existing;
    for (const [epKey, payload] of concat.byKey.entries()) {
      const epExisting = epKey === key ? existing : readStoryDanmaku(epKey, [userDanmakuDir, ...danmakuRoots]);
      const epMerged = epExisting ? mergeDanmakuPayloads(epExisting, payload) : payload;
      if (userDanmakuDir) {
        writeStoryDanmaku(epKey, userDanmakuDir, epMerged);
        recordSource(epKey, pg, 1);
      }
      if (epKey === key) myMerged = epMerged;
    }
    if (userMapFile) writeSourceMap(userMapFile, curUserMap);
    return {
      resolved: true,
      splitEpisodes: episodes.length,
      added: concat.byKey.get(key)?.items?.length || 0,
      total: myMerged?.items?.length || 0,
      payload: myMerged
    };
  }

  return { resolved: false, lowConfidence: true, ratio: concat.ratio, payload: existing };
}

module.exports = {
  getM4aDuration,
  resolveVoiceDuration,
  buildAutoPlayTimeline,
  parseBvidInput,
  fetchBiliView,
  fetchBiliMedialist,
  fetchBiliDanmakuXml,
  parseDanmakuXml,
  alignDanmakuForStory,
  alignConcatenatedDanmaku,
  mergeDanmakuPayloads,
  isValidStoryKey,
  readStoryDanmaku,
  writeStoryDanmaku,
  readSourceMap,
  writeSourceMap,
  refreshStoryDanmaku,
  refreshBatchDanmaku,
  resolveAndAlignStoryDanmaku
};
