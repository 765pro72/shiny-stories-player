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

function computeRowDuration(row, cacheRoots = []) {
  if (!row || typeof row !== 'object') return 0;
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
  return dur;
}

function buildTimelineForIndices(script, indices, cacheRoots = [], gapSec = 3.0) {
  let t = 3.0;
  const tracks = [];
  if (!Array.isArray(script) || !Array.isArray(indices)) return { totalSec: t, tracks };
  for (const idx of indices) {
    if (idx === null) {
      t += gapSec;
      continue;
    }
    const row = script[idx];
    if (!row || typeof row !== 'object') continue;
    const start = t;
    const dur = computeRowDuration(row, cacheRoots);
    t += dur;
    if (row.text) {
      tracks.push({ step: idx, start, end: t });
    }
  }
  return { totalSec: t, tracks };
}

function buildAutoPlayTimeline(script, cacheRoots = []) {
  if (!Array.isArray(script)) return { totalSec: 3.0, tracks: [] };
  const indices = [];
  for (let i = 0; i < script.length; i++) indices.push(i);
  return buildTimelineForIndices(script, indices, cacheRoots);
}

function parseScriptBranches(script) {
  if (!Array.isArray(script) || !script.length) {
    return { hasBranches: false, preIndices: [], branches: [], postIndices: [] };
  }
  const labelToIdx = new Map();
  for (let i = 0; i < script.length; i++) {
    const lb = script[i]?.label;
    if (lb !== undefined && lb !== null && lb !== '') {
      const k = String(lb);
      if (!labelToIdx.has(k)) labelToIdx.set(k, i);
    }
  }

  let selectStart = -1;
  const opts = [];
  for (let i = 0; i < script.length; i++) {
    if (script[i]?.select) {
      if (selectStart < 0) selectStart = i;
      opts.push({ index: i, text: String(script[i].select || ''), nextLabel: script[i].nextLabel != null ? String(script[i].nextLabel) : '' });
    } else if (selectStart >= 0) {
      break;
    }
  }
  if (opts.length < 2) {
    return {
      hasBranches: false,
      preIndices: script.map((_, idx) => idx),
      branches: [],
      postIndices: []
    };
  }

  const preIndices = [];
  for (let i = 0; i < selectStart; i++) preIndices.push(i);

  const siblingLabels = new Set(opts.map(o => o.nextLabel).filter(Boolean));
  let mergeLabel = '';
  const used = new Set(preIndices);
  for (const o of opts) used.add(o.index);

  const branches = opts.map((opt, optIdx) => {
    const indices = [];
    const destIdx = opt.nextLabel ? labelToIdx.get(opt.nextLabel) : undefined;
    if (Number.isInteger(destIdx)) {
      for (let k = destIdx; k < script.length; k++) {
        const node = script[k];
        if (!node) continue;
        const lb = node.label != null ? String(node.label) : '';
        if (k > destIdx && lb && siblingLabels.has(lb)) break;
        if (mergeLabel && lb === mergeLabel) break;
        if (node.nextLabel != null && String(node.nextLabel) !== '' && !siblingLabels.has(String(node.nextLabel))) {
          mergeLabel = String(node.nextLabel);
          if (node.text || node.voice) {
            indices.push(k);
            used.add(k);
          }
          break;
        }
        indices.push(k);
        used.add(k);
      }
    }
    return { branchIndex: optIdx, text: opt.text, label: opt.nextLabel, indices };
  });

  const postIndices = [];
  if (mergeLabel && labelToIdx.has(mergeLabel)) {
    const mergeIdx = labelToIdx.get(mergeLabel);
    for (let k = mergeIdx; k < script.length; k++) {
      if (!used.has(k)) postIndices.push(k);
    }
  }

  return {
    hasBranches: branches.filter(b => b.indices.length > 0).length >= 2,
    preIndices,
    branches,
    postIndices
  };
}

function detectBranchHintFromPart(partName, branches = []) {
  const s = String(partName || '').trim();
  if (!s) return -1;
  const cnMap = { '一': 1, '二': 2, '三': 3, '四': 4, '五': 5 };
  const mNum = s.match(/(?:选项|選項|分支|路线|路線|选择|選擇|分支选项)\s*([1-9一二三四五])/i);
  if (mNum) {
    const n = /^\d+$/.test(mNum[1]) ? Number(mNum[1]) : (cnMap[mNum[1]] || 0);
    if (n >= 1 && (!branches.length || n <= branches.length)) return n - 1;
  }
  const mPos = s.match(/(?:^|[\s\-_·：:P\d])([上中下])(?=$|[\s\-_·：:选项選項分支])/);
  if (mPos && (!branches.length || branches.length === 3)) {
    return mPos[1] === '上' ? 0 : mPos[1] === '中' ? 1 : 2;
  }
  if (/\bperfect\b|完美/i.test(s)) return 0;
  if (/\bgood\b|良好/i.test(s) && (!branches.length || branches.length >= 2)) return 1;
  if (/\bnormal\b|普通/i.test(s) && (!branches.length || branches.length >= 3)) return 2;

  const ns = normMatchTitle(s);
  if (ns.length >= 4 && Array.isArray(branches)) {
    for (let i = 0; i < branches.length; i++) {
      const bt = normMatchTitle(branches[i]?.text || '');
      if (bt.length >= 4 && ns.includes(bt)) return i;
    }
  }
  return -1;
}

function buildBranchTimelines(script, cacheRoots = []) {
  const branchInfo = parseScriptBranches(script);
  if (!branchInfo.hasBranches) {
    return {
      branchInfo,
      all: buildAutoPlayTimeline(script, cacheRoots),
      single: [],
      replay: null
    };
  }
  const { preIndices, branches, postIndices } = branchInfo;
  const all = buildOrderedAllTimeline(script, branchInfo, Array.from({ length: branches.length }, (_, i) => i), cacheRoots);
  const single = branches.map(b => buildTimelineForIndices(script, [...preIndices, ...b.indices, ...postIndices], cacheRoots));
  const replayIndices = [];
  for (let i = 0; i < branches.length; i++) {
    if (i > 0) replayIndices.push(null);
    replayIndices.push(...preIndices, ...branches[i].indices, ...postIndices);
  }
  const replay = buildTimelineForIndices(script, replayIndices, cacheRoots);
  return { branchInfo, all, single, replay };
}

function loadLocalTranslationMap(key, dataRoots = []) {
  if (!key || !/^\w+\/[\w-]+\.json$/.test(key) || key.includes('..')) return null;
  const roots = [...new Set([...(dataRoots || []).filter(Boolean), path.join(__dirname, 'data')])];
  for (const root of roots) {
    const fp = path.join(root, 'translations', key);
    if (!fs.existsSync(fp)) continue;
    try {
      const tr = JSON.parse(fs.readFileSync(fp, 'utf8'));
      const byId = new Map();
      const byText = new Map();
      for (const r of tr.rows || []) {
        if (r.id && r.id !== '0000000000000' && r.trans) byId.set(String(r.id), r.trans);
        if (r.text && r.trans) byText.set(String(r.text).replace(/\r\n/g, '\n').trim(), r.trans);
      }
      return { byId, byText };
    } catch {}
  }
  return null;
}

function extractBigrams(str) {
  const clean = String(str || '').replace(/[\s\p{P}\p{S}]/gu, '').toLowerCase();
  const s = new Set();
  for (let i = 0; i < clean.length - 1; i++) s.add(clean.slice(i, i + 2));
  return s;
}

function parseBranchOrder(input, branchCount) {
  const n = Number(branchCount) || 0;
  if (n < 2 || !input) return null;
  let arr = null;
  if (Array.isArray(input)) {
    arr = input.map(Number);
    if (arr.length === n && arr.every(x => Number.isInteger(x) && x >= 1 && x <= n) && !arr.includes(0)) {
      arr = arr.map(x => x - 1);
    }
  } else {
    const parts = String(input).trim().split(/[^0-9]+/).filter(Boolean).map(Number);
    if (parts.length === n && parts.every(x => Number.isInteger(x) && x >= 1 && x <= n)) {
      arr = parts.map(x => x - 1);
    }
  }
  if (!arr || arr.length !== n) return null;
  const uniq = new Set(arr);
  if (uniq.size !== n || arr.some(x => !Number.isInteger(x) || x < 0 || x >= n)) return null;
  return arr;
}

function getPermutations(n) {
  const res = [];
  const arr = Array.from({ length: n }, (_, i) => i);
  const permute = (k) => {
    if (k === n) { res.push(arr.slice()); return; }
    for (let i = k; i < n; i++) {
      [arr[k], arr[i]] = [arr[i], arr[k]];
      permute(k + 1);
      [arr[k], arr[i]] = [arr[i], arr[k]];
    }
  };
  permute(0);
  return res;
}

function buildOrderedAllTimeline(script, branchInfo, order, cacheRoots = []) {
  const { preIndices, branches, postIndices } = branchInfo;
  const n = branches.length;
  const validOrder = parseBranchOrder(order, n) || Array.from({ length: n }, (_, i) => i);
  const orderedIndices = [...preIndices];
  for (let pos = 0; pos < validOrder.length; pos++) {
    if (pos > 0) orderedIndices.push(null);
    orderedIndices.push(...branches[validOrder[pos]].indices);
  }
  orderedIndices.push(...postIndices);
  return buildTimelineForIndices(script, orderedIndices, cacheRoots, 2.0);
}

function buildOrderedReplayTimeline(script, branchInfo, order, cacheRoots = []) {
  const { preIndices, branches, postIndices } = branchInfo;
  const n = branches.length;
  const validOrder = parseBranchOrder(order, n) || Array.from({ length: n }, (_, i) => i);
  const replayIndices = [];
  for (let pos = 0; pos < validOrder.length; pos++) {
    if (pos > 0) replayIndices.push(null);
    replayIndices.push(...preIndices, ...branches[validOrder[pos]].indices, ...postIndices);
  }
  return buildTimelineForIndices(script, replayIndices, cacheRoots);
}

function detectBestBranchOrder({ script, branchInfo, rawDanmaku = [], winStart = 0, scale = 1, cacheRoots = [], transMap = null }) {
  const n = branchInfo?.branches?.length || 0;
  const defaultOrder = Array.from({ length: n }, (_, i) => i);
  if (!branchInfo?.hasBranches || n < 2 || n > 4 || !rawDanmaku.length) {
    return { order: defaultOrder, autoDetected: false, score: 0, defaultScore: 0 };
  }

  const getTrans = (row) => {
    if (!transMap || !row) return '';
    return (row.id && transMap.byId.get(String(row.id)))
      || (row.text && transMap.byText.get(String(row.text).replace(/\r\n/g, '\n').trim()))
      || '';
  };

  const branchBigrams = branchInfo.branches.map(b => {
    const s = new Set();
    for (const idx of b.indices) {
      for (const bg of extractBigrams(script[idx]?.text)) s.add(bg);
      for (const bg of extractBigrams(getTrans(script[idx]))) s.add(bg);
    }
    return s;
  });
  const bgFreq = new Map();
  for (const s of branchBigrams) {
    for (const bg of s) bgFreq.set(bg, (bgFreq.get(bg) || 0) + 1);
  }

  const preDur = buildTimelineForIndices(script, branchInfo.preIndices, cacheRoots).totalSec;
  const branchDurs = branchInfo.branches.map(b =>
    Math.max(0, buildTimelineForIndices(script, b.indices, cacheRoots).totalSec - 3.0)
  );
  const BRANCH_GAP = 2.0;

  let bestOrder = defaultOrder;
  let bestScore = -1;
  let defaultScore = 0;

  for (const perm of getPermutations(n)) {
    let cur = preDur;
    const windows = perm.map((bIdx, pos) => {
      if (pos > 0) cur += BRANCH_GAP;
      const start = winStart + cur * scale;
      const dur = branchDurs[bIdx];
      cur += dur;
      return { bIdx, start, end: start + dur * scale };
    });

    let score = 0;
    for (const dm of rawDanmaku) {
      if (dm.time < windows[0].start - 1 || dm.time > windows[windows.length - 1].end + 3) continue;
      const w = windows.find(x => dm.time >= x.start && dm.time <= x.end + 3);
      if (!w) continue;
      const dBgs = extractBigrams(dm.text);
      for (const bg of dBgs) {
        if (branchBigrams[w.bIdx].has(bg)) {
          score += (bgFreq.get(bg) === 1 ? 2 : 0.5);
        }
      }
    }

    const isDefault = perm.every((v, idx) => v === idx);
    if (isDefault) defaultScore = score;
    if (score > bestScore) {
      bestScore = score;
      bestOrder = perm;
    }
  }

  const autoDetected = bestScore >= 2.0 && bestScore >= defaultScore + 2.0 && !bestOrder.every((v, i) => v === i);
  return {
    order: autoDetected ? bestOrder : defaultOrder,
    autoDetected,
    score: autoDetected ? bestScore : defaultScore,
    defaultScore
  };
}

function detectBestTimeOffset({ script, tracks = [], totalSec = 0, rawDanmaku = [], winStart = 0, scale = 1, transMap = null, maxShiftSec = 20 }) {
  if (!Array.isArray(script) || !Array.isArray(tracks) || tracks.length < 4 || !Array.isArray(rawDanmaku) || rawDanmaku.length < 3) {
    return { offsetSec: 0, autoCalibrated: false, score: 0, zeroScore: 0 };
  }
  const getTrans = (row) => {
    if (!transMap || !row) return '';
    return (row.id && transMap.byId.get(String(row.id)))
      || (row.text && transMap.byText.get(String(row.text).replace(/\r\n/g, '\n').trim()))
      || '';
  };
  const trackBgs = tracks.map(tr => {
    const row = script[tr.step];
    if (!row) return new Set();
    return new Set([...extractBigrams(row.text), ...extractBigrams(getTrans(row))]);
  });
  const df = new Map();
  for (const s of trackBgs) {
    for (const bg of s) df.set(bg, (df.get(bg) || 0) + 1);
  }
  const effScale = Math.max(0.01, Number(scale) || 1);
  const winEnd = winStart + Math.max(1, Number(totalSec) || 0) * effScale;
  const winDms = [];
  for (const dm of rawDanmaku) {
    if (dm.time >= winStart - maxShiftSec - 4 && dm.time <= winEnd + maxShiftSec + 4) {
      const bgs = extractBigrams(dm.text);
      if (bgs.size > 0) winDms.push({ time: dm.time, bgs });
    }
  }
  if (winDms.length < 3) {
    return { offsetSec: 0, autoCalibrated: false, score: 0, zeroScore: 0 };
  }

  let bestD = 0;
  let bestScore = -Infinity;
  let bestHits = 0;
  let zeroScore = 0;
  for (let d = -maxShiftSec; d <= maxShiftSec; d += 1) {
    let score = 0;
    let hits = 0;
    let trIdx = 0;
    for (const dm of winDms) {
      const localT = (dm.time - (winStart + d)) / effScale;
      if (localT < 0 || localT > totalSec + 3.0) continue;
      while (trIdx + 1 < tracks.length && tracks[trIdx].end + 2.5 < localT) {
        trIdx++;
      }
      const tr = tracks[trIdx];
      if (!tr || localT < tr.start || localT > tr.end + 2.5) continue;
      const tb = trackBgs[trIdx];
      if (!tb.size) continue;
      let dmHit = 0;
      for (const bg of dm.bgs) {
        if (tb.has(bg)) dmHit += 1 / (df.get(bg) || 1);
      }
      if (dmHit > 0) {
        score += Math.min(2.0, dmHit);
        hits++;
      }
    }
    const adj = score - Math.abs(d) * 0.02;
    if (d === 0) zeroScore = adj;
    if (adj > bestScore) {
      bestScore = adj;
      bestD = d;
      bestHits = hits;
    }
  }

  const autoCalibrated = bestD !== 0 && bestHits >= 2 && bestScore >= 3.0 && bestScore >= zeroScore + 1.8;
  return {
    offsetSec: autoCalibrated ? bestD : 0,
    autoCalibrated,
    score: autoCalibrated ? bestScore : zeroScore,
    zeroScore
  };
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

async function fetchJsonWithTimeout(url, ms = 12000, extraHeaders = {}) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), ms);
  try {
    const res = await fetch(url, { headers: { ...BILI_HEADERS, ...extraHeaders }, signal: ac.signal });
    if (!res.ok) throw Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

let cachedBuvid = { cookie: '', at: 0 };
async function getPublicBuvidCookie() {
  if (cachedBuvid.cookie && (Date.now() - cachedBuvid.at) < 6 * 3600 * 1000) {
    return cachedBuvid.cookie;
  }
  try {
    const j = await fetchJsonWithTimeout('https://api.bilibili.com/x/frontend/finger/spi', 6000);
    const b3 = j?.data?.b_3;
    const b4 = j?.data?.b_4;
    if (b3) {
      const cookie = b4 ? `buvid3=${b3}; buvid4=${b4}` : `buvid3=${b3}`;
      cachedBuvid = { cookie, at: Date.now() };
      return cookie;
    }
  } catch {}
  return cachedBuvid.cookie || '';
}

function decodeHtmlEntities(s) {
  return String(s || '')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

function parseBiliDurationText(dur) {
  if (typeof dur === 'number' && Number.isFinite(dur)) return Math.max(0, Math.round(dur));
  const parts = String(dur || '').trim().split(':').map(Number);
  if (parts.length === 2 && parts.every(Number.isFinite)) return parts[0] * 60 + parts[1];
  if (parts.length === 3 && parts.every(Number.isFinite)) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 0;
}

async function searchBiliVideos(keyword, limit = 8) {
  const q = String(keyword || '').trim();
  if (!q) return [];
  const cookie = await getPublicBuvidCookie();
  const url = `https://api.bilibili.com/x/web-interface/search/type?search_type=video&keyword=${encodeURIComponent(q)}&page=1`;
  const j = await fetchJsonWithTimeout(url, 9000, cookie ? { Cookie: cookie } : {});
  if (j?.code !== 0) return [];
  const list = Array.isArray(j?.data?.result) ? j.data.result : [];
  return list
    .filter(item => item && item.bvid)
    .slice(0, limit)
    .map(item => ({
      bvid: item.bvid,
      title: decodeHtmlEntities(item.title),
      author: String(item.author || '').trim(),
      play: Number(item.play) || 0,
      danmaku: Number(item.danmaku ?? item.video_review) || 0,
      duration: parseBiliDurationText(item.duration),
      durationText: typeof item.duration === 'string' ? item.duration : '',
      pubdate: Number(item.pubdate) || 0
    }));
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

function alignDanmakuForStory({ key, script, cacheRoots = [], dataRoots = [], bvid, cid, page = 1, title = '', part = '', duration = 0, xml = '', branchMode = 'auto', branchOrder = null }) {
  const { branchInfo, all, single, replay } = buildBranchTimelines(script, cacheRoots);
  const hintName = part || title;
  const rawDur = Number(duration) > 0 ? Number(duration) : all.totalSec;
  let chosenTl = all;
  let resolvedMode = branchInfo.hasBranches ? 'all' : 'linear';
  let resolvedOrderStr = '';
  let resolvedOrderAuto = false;

  if (branchInfo.hasBranches) {
    const req = String(branchMode || 'auto').toLowerCase();
    const bm = req.match(/^branch-(\d+)$/);
    if (bm) {
      const idx = Math.max(0, Math.min(single.length - 1, Number(bm[1]) - 1));
      if (single[idx]) {
        chosenTl = single[idx];
        resolvedMode = `branch-${idx + 1}`;
      }
    } else if (req === 'replay' && replay) {
      chosenTl = replay;
      resolvedMode = 'replay';
    } else if (req === 'all') {
      chosenTl = all;
      resolvedMode = 'all';
    } else {
      const hintIdx = detectBranchHintFromPart(hintName, branchInfo.branches);
      if (hintIdx >= 0 && single[hintIdx]) {
        const hintRatio = single[hintIdx].totalSec / Math.max(1, rawDur);
        if (hintRatio >= 0.62 && hintRatio <= 1.48) {
          chosenTl = single[hintIdx];
          resolvedMode = `branch-${hintIdx + 1}`;
        }
      }
      if (resolvedMode === 'all' && Number(duration) > 0) {
        const distAll = Math.abs(all.totalSec / rawDur - 1);
        const distReplay = replay ? Math.abs(replay.totalSec / rawDur - 1) : Infinity;
        let bestSingleIdx = -1;
        let bestSingleDist = Infinity;
        for (let i = 0; i < single.length; i++) {
          const d = Math.abs(single[i].totalSec / rawDur - 1);
          if (d < bestSingleDist) {
            bestSingleDist = d;
            bestSingleIdx = i;
          }
        }
        if (distReplay < distAll - 0.12 && distReplay <= 0.28 && distReplay <= bestSingleDist) {
          chosenTl = replay;
          resolvedMode = 'replay';
        } else if (bestSingleIdx >= 0 && bestSingleDist < distAll - 0.10 && bestSingleDist <= 0.30) {
          chosenTl = single[bestSingleIdx];
          resolvedMode = `branch-${bestSingleIdx + 1}`;
        }
      }
    }
  }

  const rawList = parseDanmakuXml(xml);
  const transMap = loadLocalTranslationMap(key, dataRoots);
  const explicitOrder = branchInfo.hasBranches ? parseBranchOrder(branchOrder, branchInfo.branches.length) : null;
  if (branchInfo.hasBranches && explicitOrder) {
    if (resolvedMode === 'replay') {
      chosenTl = buildOrderedReplayTimeline(script, branchInfo, explicitOrder, cacheRoots);
    } else if (resolvedMode === 'all' || String(branchMode || 'auto').toLowerCase() === 'auto') {
      resolvedMode = 'all';
      chosenTl = buildOrderedAllTimeline(script, branchInfo, explicitOrder, cacheRoots);
    }
    if (resolvedMode === 'replay' || resolvedMode === 'all') {
      resolvedOrderStr = explicitOrder.map(i => i + 1).join('-');
      resolvedOrderAuto = false;
    }
  } else if (branchInfo.hasBranches && resolvedMode === 'all') {
    const preScale = all.totalSec > 0 ? (rawDur / all.totalSec) : 1;
    const det = detectBestBranchOrder({
      script,
      branchInfo,
      rawDanmaku: rawList,
      winStart: 0,
      scale: preScale,
      cacheRoots,
      transMap
    });
    const chosenOrder = det.order;
    resolvedOrderAuto = det.autoDetected;
    chosenTl = buildOrderedAllTimeline(script, branchInfo, chosenOrder, cacheRoots);
    resolvedOrderStr = chosenOrder.map(i => i + 1).join('-');
  }

  const { totalSec, tracks } = chosenTl;
  const videoDur = Number(duration) > 0 ? Number(duration) : totalSec;
  const scale = totalSec > 0 ? (videoDur / totalSec) : 1;
  const ratio = videoDur > 0 ? (totalSec / videoDur) : 1;
  const confidence = (ratio >= 0.85 && ratio <= 1.18) ? 'high' : (ratio >= 0.72 && ratio <= 1.32) ? 'medium' : 'low';
  const offsetRes = detectBestTimeOffset({ script, tracks, totalSec, rawDanmaku: rawList, winStart: 0, scale, transMap });
  const effShiftSec = offsetRes.offsetSec || 0;
  const items = [];

  if (tracks.length) {
    let cursor = 0;
    for (const dm of rawList) {
      const adjTime = dm.time - effShiftSec;
      while (cursor + 1 < tracks.length && tracks[cursor].end * scale < adjTime) {
        cursor++;
      }
      const tr = tracks[cursor];
      const sStart = tr.start * scale;
      const sEnd = tr.end * scale;
      const capMs = Math.min(6500, Math.max(2500, Math.round((sEnd - sStart) * 1000)));
      const rawDelay = Math.round((adjTime - sStart) * 1000);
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
      branchMode: resolvedMode,
      ...(resolvedOrderStr ? { branchOrder: resolvedOrderStr, branchOrderAuto: resolvedOrderAuto } : {}),
      ...(effShiftSec ? { autoOffsetSec: effShiftSec } : {}),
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

function detectBranchPages(pages, script, cacheRoots = [], siblingsCount = 1) {
  if (!Array.isArray(pages) || pages.length < 2) return null;
  const { branchInfo, all, single } = buildBranchTimelines(script, cacheRoots);
  if (!branchInfo.hasBranches || single.length < 2) return null;

  const hinted = pages.map((pg, idx) => ({
    pageIndex: idx,
    pageNum: idx + 1,
    pg,
    branchIndex: detectBranchHintFromPart(pg.part || '', branchInfo.branches)
  })).filter(x => x.branchIndex >= 0);

  const distinctBranches = new Set(hinted.map(x => x.branchIndex));
  if (distinctBranches.size >= 2) {
    return hinted.map(x => ({ ...x, branchMode: `branch-${x.branchIndex + 1}` }));
  }

  const hasEpMarkers = pages.some(p => /序章|终章|終章|第\s*\d+\s*[话話]/i.test(p.part || ''));
  if (!hasEpMarkers && pages.length === single.length && siblingsCount <= 1) {
    const allFitSingle = pages.every((pg, idx) => {
      const dur = Number(pg.duration) || 0;
      if (dur <= 0) return false;
      const distSingle = Math.abs(single[idx].totalSec / dur - 1);
      const distAll = Math.abs(all.totalSec / dur - 1);
      return distSingle <= 0.35 && distSingle < distAll;
    });
    if (allFitSingle) {
      return pages.map((pg, idx) => ({
        pageIndex: idx,
        pageNum: idx + 1,
        pg,
        branchIndex: idx,
        branchMode: `branch-${idx + 1}`
      }));
    }
  }
  return null;
}

function alignMultiPageBranches({ key, script, cacheRoots = [], bvid, title = '', mappedPages = [], xmlByCid = {} }) {
  let merged = null;
  for (const mp of mappedPages) {
    const pg = mp.pg;
    const xml = xmlByCid[pg.cid] ?? xmlByCid[String(pg.cid)] ?? '';
    const aligned = alignDanmakuForStory({
      key,
      script,
      cacheRoots,
      bvid,
      cid: pg.cid,
      page: mp.pageNum,
      title,
      part: pg.part || '',
      duration: pg.duration,
      xml,
      branchMode: mp.branchMode
    });
    merged = merged ? mergeDanmakuPayloads(merged, aligned) : aligned;
  }
  return merged;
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

function isCorruptUnsplitPayload(payload) {
  return Boolean(
    payload?.sources?.some(
      s => Number(s.ratio) > 0 && Number(s.ratio) < 0.65 && s.confidence === 'low'
    )
  );
}

async function refreshStoryDanmaku({
  key,
  catalog = [],
  cacheRoots = [],
  dataRoots = [],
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

  const wasCorrupt = isCorruptUnsplitPayload(existing);
  const effectiveForce = force || wasCorrupt;

  const state = readRefreshState(userDanmakuDir);
  const lastAt = Number(state[key] || 0);
  if (!effectiveForce && lastAt && (Date.now() - lastAt) < cooldownMs) {
    return { updated: false, throttled: true, payload: existing };
  }

  const getScript = async (k) => {
    let sc = loadLocalScript(k, cacheRoots);
    if (!sc && typeof fetchScript === 'function') {
      try { sc = await fetchScript(k); } catch {}
    }
    return sc;
  };

  const script = await getScript(key);
  if (!Array.isArray(script) || !script.length) {
    return { updated: false, missingScript: true, payload: existing };
  }

  const singleTl = buildAutoPlayTimeline(script, cacheRoots);
  const beforeCount = existing?.items?.length || 0;
  let merged = (wasCorrupt || (effectiveForce && srcCandidates.size === 1)) ? null : existing;
  const userMapFile = userDanmakuDir ? path.join(userDanmakuDir, 'source-map.json') : '';
  let curUserMap = null;
  const ensureUserMap = () => {
    if (!curUserMap && userMapFile) curUserMap = readSourceMap([userMapFile]);
    return curUserMap;
  };
  let userMapDirty = false;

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
    const singleRatio = duration > 0 ? (singleTl.totalSec / duration) : 1;
    const isMultiEpSingleP = (pageNum === 1) && (Number(src.splitEpisodes) > 1 || singleRatio < 0.72);

    let aligned = null;
    if (isMultiEpSingleP) {
      const storyMeta = (catalog || []).find(c => c.key === key) || null;
      const savedSegIdx = Number(src.splitIndex) || 0;
      if (storyMeta) {
        const concat = await selectBestSinglePConcat({
          key, storyMeta, catalog, script, getScript, cacheRoots, dataRoots, bvid: src.bvid, cid, page: 1, title, part, duration, xml, concatSegment: savedSegIdx, branchOrderByKey: src.branchOrder ? { [key]: src.branchOrder } : {}
        });
        if (concat && concat.confidence !== 'low' && concat.byKey.has(key)) {
          aligned = concat.byKey.get(key);
          if (!savedSegIdx) {
            for (const [epKey, epPayload] of concat.byKey.entries()) {
              state[epKey] = Date.now();
              if (epKey === key) continue;
              const epExisting = readStoryDanmaku(epKey, [userDanmakuDir, ...danmakuRoots]);
              const epCorrupt = isCorruptUnsplitPayload(epExisting);
              const epMerged = (epExisting && !epCorrupt) ? mergeDanmakuPayloads(epExisting, epPayload) : epPayload;
              if (userDanmakuDir && (epCorrupt || !epExisting || (epMerged?.items?.length || 0) > (epExisting?.items?.length || 0))) {
                writeStoryDanmaku(epKey, userDanmakuDir, epMerged);
              }
              if (userMapFile) {
                const mapObj = ensureUserMap();
                const prevArr = mapObj[epKey] || [];
                const dedup = new Map(prevArr.map(s => [`${s.bvid}:${s.cid || s.page || 1}`, s]));
                dedup.set(`${src.bvid}:${cid}`, { bvid: src.bvid, cid, page: 1, title, part, duration, splitEpisodes: concat.byKey.size, ...(Number(epPayload?.sources?.[0]?.splitIndex) > 0 ? { splitIndex: Number(epPayload.sources[0].splitIndex) } : {}), ...(epPayload?.sources?.[0]?.branchOrder ? { branchOrder: epPayload.sources[0].branchOrder } : {}) });
                mapObj[epKey] = [...dedup.values()];
                userMapDirty = true;
              }
            }
          }
        }
      }
      if (!aligned) continue;
    } else {
      aligned = alignDanmakuForStory({
        key,
        script,
        cacheRoots,
        dataRoots,
        bvid: src.bvid,
        cid,
        page: pageNum,
        title,
        part,
        duration,
        xml,
        branchMode: src.branchMode || 'auto',
        branchOrder: src.branchOrder || null
      });
    }
    merged = merged ? mergeDanmakuPayloads(merged, aligned) : aligned;
  }

  state[key] = Date.now();
  writeRefreshState(userDanmakuDir, state);
  if (userMapDirty && userMapFile && curUserMap) {
    writeSourceMap(userMapFile, curUserMap);
  }

  const afterCount = merged?.items?.length || 0;
  if (merged && userDanmakuDir && (wasCorrupt || force || afterCount > beforeCount || !existing)) {
    writeStoryDanmaku(key, userDanmakuDir, merged);
  }
  return {
    updated: Boolean(merged),
    healed: wasCorrupt && Boolean(merged),
    added: Math.max(0, afterCount - beforeCount),
    total: afterCount,
    payload: merged || existing
  };
}

async function refreshBatchDanmaku({
  userDanmakuDir,
  catalog = [],
  danmakuRoots = [],
  sourceMapFiles = [],
  cacheRoots = [],
  dataRoots = [],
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
        catalog,
        cacheRoots,
        dataRoots,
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

const DM_T2S = {'檻':'槛','報':'报','黒':'黑','絆':'绊','環':'环','樣':'样','體':'体','戀':'恋','緣':'缘','個':'个','時':'时','間':'间','達':'达','進':'进','來':'来','會':'会','後':'后','髮':'发','髪':'发','點':'点','線':'线','邊':'边','聲':'声','顔':'颜','顏':'颜','變':'变','樂':'乐','園':'园','區':'区','難':'难','關':'关','係':'系','繰':'缲','歸':'归','處':'处','麼':'么','們':'们','戲':'戏','節':'节','誕':'诞','傷':'伤','夢':'梦','遙':'遥','遠':'远','畫':'画','寫':'写','實':'实','現':'现','場':'场','劇':'剧','讀':'读','書':'书','話':'话','語':'语','說':'说','誰':'谁','錢':'钱','廣':'广','從':'从','對':'对','帶':'带','幾':'几','當':'当','讓':'让','還':'还','這':'这','過':'过','運':'运','靜':'静','響':'响','魚':'鱼','鳥':'鸟','麗':'丽','黃':'黄','賀':'贺','櫻':'樱','樹':'树','葉':'叶','紅':'红','綠':'绿','藍':'蓝','銀':'银','鋼':'钢','鐵':'铁','車':'车','馬':'马','淚':'泪','涙':'泪','風':'风','織':'织','宮':'宫','岡':'冈','鐘':'钟','瀬':'濑','穂':'穗','結':'结','華':'华','霧':'雾','沢':'泽','優':'优','愛':'爱','倉':'仓','鳩':'鸠','雛':'雏','緋':'绯','円':'圆','鈴':'铃','聖':'圣'};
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

function alignConcatenatedDanmaku({ episodes, cacheRoots = [], dataRoots = [], branchOrderByKey = {}, bvid, cid, page = 1, title = '', part = '', duration = 0, xml = '' }) {
  const SEG_GAP = 4.0;
  let cursorSec = 0;
  const segments = [];
  for (let i = 0; i < (episodes || []).length; i++) {
    const ep = episodes[i];
    const branchInfo = parseScriptBranches(ep.script);
    const tl = branchInfo.hasBranches
      ? buildOrderedAllTimeline(ep.script, branchInfo, Array.from({ length: branchInfo.branches.length }, (_, k) => k), cacheRoots)
      : buildAutoPlayTimeline(ep.script, cacheRoots);
    const segStart = cursorSec;
    const segEnd = segStart + tl.totalSec;
    segments.push({ key: ep.key, script: ep.script, branchInfo, tl, segStart, segEnd });
    cursorSec = segEnd + (i + 1 < episodes.length ? SEG_GAP : 0);
  }
  const totalConcatSec = Math.max(1, cursorSec);
  const videoDur = Number(duration) > 0 ? Number(duration) : totalConcatSec;
  const scale = videoDur / totalConcatSec;
  const ratio = totalConcatSec / videoDur;
  const confidence = (ratio >= 0.85 && ratio <= 1.18) ? 'high' : (ratio >= 0.72 && ratio <= 1.32) ? 'medium' : 'low';
  const rawList = parseDanmakuXml(xml);
  const byKey = new Map();

  for (let segIdx = 0; segIdx < segments.length; segIdx++) {
    const seg = segments[segIdx];
    const winStart = seg.segStart * scale;
    const winEnd = seg.segEnd * scale;
    let resolvedOrderStr = '';
    let resolvedOrderAuto = false;
    const transMap = loadLocalTranslationMap(seg.key, dataRoots);
    if (seg.branchInfo?.hasBranches) {
      const explicitOrder = parseBranchOrder(branchOrderByKey?.[seg.key], seg.branchInfo.branches.length);
      let chosenOrder = explicitOrder;
      if (!chosenOrder) {
        const det = detectBestBranchOrder({
          script: seg.script,
          branchInfo: seg.branchInfo,
          rawDanmaku: rawList,
          winStart,
          scale,
          cacheRoots,
          transMap
        });
        chosenOrder = det.order;
        resolvedOrderAuto = det.autoDetected;
      }
      seg.tl = buildOrderedAllTimeline(seg.script, seg.branchInfo, chosenOrder, cacheRoots);
      resolvedOrderStr = chosenOrder.map(i => i + 1).join('-');
    }
    const tracks = seg.tl.tracks;
    const offsetRes = detectBestTimeOffset({ script: seg.script, tracks, totalSec: seg.tl.totalSec, rawDanmaku: rawList, winStart, scale, transMap });
    const effShiftSec = offsetRes.offsetSec || 0;
    const effWinStart = winStart + effShiftSec;
    const effWinEnd = winEnd + effShiftSec;
    const items = [];
    if (tracks.length) {
      let trIdx = 0;
      for (const dm of rawList) {
        if (dm.time < effWinStart - 1.5 || dm.time > effWinEnd + 1.5) continue;
        const localT = Math.max(0, (dm.time - effWinStart) / Math.max(0.01, scale));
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
        ...(resolvedOrderStr ? { branchMode: 'all', branchOrder: resolvedOrderStr, branchOrderAuto: resolvedOrderAuto } : {}),
        ...(effShiftSec ? { autoOffsetSec: effShiftSec } : {}),
        duration: Math.round(videoDur),
        simDuration: Number(totalConcatSec.toFixed(1)),
        ratio: Number(ratio.toFixed(3)),
        confidence,
        splitEpisodes: segments.length,
        splitIndex: segIdx + 1,
        count: deduped.length,
        fetchedAt: new Date().toISOString()
      }],
      items: deduped
    });
  }
  return { ratio, confidence, totalConcatSec, byKey };
}

const IDOL_ALIASES = {
  '樱木真乃': ['樱木真乃', '櫻木真乃'],
  '风野灯织': ['风野灯织', '風野灯織'],
  '八宫巡': ['八宫巡', '八宮めぐる', '八宮巡'],
  '月冈恋钟': ['月冈恋钟', '月岡恋鐘'],
  '田中摩美美': ['田中摩美美', '田中摩美々'],
  '白濑咲耶': ['白濑咲耶', '白瀬咲耶'],
  '三峰结华': ['三峰结华', '三峰結華'],
  '幽谷雾子': ['幽谷雾子', '幽谷霧子'],
  '小宫果穗': ['小宫果穗', '小宮果穂'],
  '园田智代子': ['园田智代子', '園田智代子'],
  '西城树里': ['西城树里', '西城樹里'],
  '杜野凛世': ['杜野凛世'],
  '有栖川夏叶': ['有栖川夏叶', '有栖川夏葉'],
  '大崎甘奈': ['大崎甘奈'],
  '大崎甜花': ['大崎甜花'],
  '桑山千雪': ['桑山千雪'],
  '芹泽朝日': ['芹泽朝日', '芹沢あさひ', '芹沢朝日'],
  '黛冬优子': ['黛冬优子', '黛冬優子'],
  '和泉爱依': ['和泉爱依', '和泉愛依'],
  '浅仓透': ['浅仓透', '浅倉透'],
  '樋口圆香': ['樋口圆香', '樋口円香'],
  '福丸小糸': ['福丸小糸'],
  '市川雏菜': ['市川雏菜', '市川雛菜'],
  '七草日花': ['七草日花', '七草にちか'],
  '绯田美琴': ['绯田美琴', '緋田美琴'],
  '斑鸠路加': ['斑鸠路加', '斑鳩ルカ'],
  '铃木羽那': ['铃木羽那', '鈴木羽那'],
  '郁田春希': ['郁田春希', '郁田はるき']
};

const IDOL_NORM_LIST = Object.entries(IDOL_ALIASES).map(([canon, arr]) => ({
  canon,
  norms: arr.map(normMatchTitle)
}));

function detectSectionIdol(secNorm) {
  if (!secNorm) return '';
  for (const item of IDOL_NORM_LIST) {
    if (item.norms.some(n => secNorm.includes(n))) return item.canon;
  }
  return '';
}

function stripCardBracket(g) {
  const m = String(g || '').match(/^【([^】]+)】/);
  return m ? m[1] : String(g || '');
}

function extractGuideMediaRef(rawUrl) {
  let u = String(rawUrl || '').trim();
  const sinaM = u.match(/weibo\.cn\/sinaurl\?[^#]*[?&]u=([^&]+)/i);
  if (sinaM) {
    try { u = decodeURIComponent(sinaM[1]); } catch {}
  }
  const bvM = u.match(/BV[0-9A-Za-z]{10}/);
  const mlM = u.match(/(?:medialist\/detail|list)\/ml(\d+)/i);
  return {
    bvid: bvM ? bvM[0] : '',
    mlId: mlM ? mlM[1] : '',
    url: u
  };
}

function getCanonicalGroupName(storyMeta) {
  return String(storyMeta?.group || storyMeta?.originalGroup || '').trim();
}

function isGenericChapterGroup(groupName) {
  return /^(W\.I\.N\.G|G\.R\.A\.D|S\.T\.E\.P|Landing Point|粉丝感谢祭|ファン感謝祭|Morning|约定|节日剧情)/i.test(String(groupName || '').trim());
}

function hasSpecificIdol(storyMeta) {
  const idol = String(storyMeta?.idol || '').trim();
  return idol.length >= 2 && !/283活动剧情|全员|活动剧情|off|众人|待归类|制作人|主页剧情|营业剧情/.test(idol);
}

const RAW_FOLDER_GROUP_RE = /^(produce|game_event|special|mypage|business_unit)_/i;

function findMatchingGuideLinks(storyMeta, guideLinks) {
  if (!storyMeta) return [];
  const groupName = getCanonicalGroupName(storyMeta);
  const origGroup = String(storyMeta?.originalGroup || '').trim();
  const titleName = String(storyMeta?.title || '').trim();
  const idolName = String(storyMeta?.idol || '').trim();
  if (!groupName || RAW_FOLDER_GROUP_RE.test(groupName) || /^标题待核实/.test(titleName) && RAW_FOLDER_GROUP_RE.test(groupName)) {
    return [];
  }

  const cardShort = stripCardBracket(groupName);
  const origCardShort = stripCardBracket(origGroup);
  const genericGroup = isGenericChapterGroup(groupName);
  const isKnownIdol = Boolean(IDOL_ALIASES[idolName]);

  const groupTargets = [...new Set([groupName, origGroup].map(normMatchTitle).filter(s => s.length >= 3))];
  const rawTargetList = [groupName, origGroup, cardShort, origCardShort];
  if (!genericGroup && titleName && !/^标题待核实|^第\s*\d+\s*[话話]$|^序章$|^终章$/.test(titleName)) {
    rawTargetList.push(titleName);
  }
  const targets = [...new Set(rawTargetList.map(normMatchTitle).filter(Boolean))];
  const matches = [];

  for (const lk of guideLinks || []) {
    const secRaw = String(lk.section || '');
    if (/棱镜之歌|Song for Prism|シャニソン/i.test(secRaw)) continue;
    const lt = normMatchTitle(lk.text || lk.lineText || '');
    if (!lt) continue;
    const secNorm = normMatchTitle(secRaw);
    const secIdol = detectSectionIdol(secNorm);

    if (isKnownIdol && secIdol && secIdol !== idolName) continue;
    const secMatchesIdol = isKnownIdol && secIdol === idolName;

    if (genericGroup) {
      if (!secMatchesIdol) continue;
      const ok = groupTargets.some(t => lt === t || (lt.length >= 4 && t.length >= 4 && (lt.includes(t) || t.includes(lt))));
      if (!ok) continue;
      matches.push({ lk, score: 100 });
    } else {
      const exact = targets.some(t => lt === t && (t.length >= 2 || secMatchesIdol));
      const partial = !exact && targets.some(t => {
        if (t.length < 4 || lt.length < 4) return false;
        const shorter = Math.min(t.length, lt.length);
        const longer = Math.max(t.length, lt.length);
        return (shorter / longer >= 0.5) && (lt.includes(t) || t.includes(lt));
      });
      if (!exact && !partial) continue;
      const score = (secMatchesIdol ? 50 : 0) + (exact ? 20 : 10);
      matches.push({ lk, score });
    }
  }

  matches.sort((a, b) => b.score - a.score);
  return matches.map(m => m.lk);
}

function storySortRank(row) {
  const t = String(row?.title || '');
  if (/序章|オープニング|prologue/i.test(t)) return 0;
  const m = t.match(/第?\s*(\d+)\s*[话話]/);
  if (m) return Number(m[1]);
  if (/终章|終章|エンディング|epilogue/i.test(t)) return 999;
  return 500;
}

function getOrderedSiblings(storyMeta, catalog) {
  if (!storyMeta) return [];
  const groupName = getCanonicalGroupName(storyMeta);
  const specificIdol = hasSpecificIdol(storyMeta);
  const list = (catalog || []).filter(c => {
    if (getCanonicalGroupName(c) !== groupName) return false;
    if (specificIdol && c.idol !== storyMeta.idol) return false;
    return true;
  });
  return list.sort((a, b) => storySortRank(a) - storySortRank(b) || a.key.localeCompare(b.key, undefined, { numeric: true }));
}

function getCandidateConcatSequences(storyMeta, catalog) {
  const ordered = getOrderedSiblings(storyMeta, catalog);
  const seqs = [];
  if (ordered.length > 1) seqs.push(ordered);

  const groupName = getCanonicalGroupName(storyMeta);
  if (/^W\.I\.N\.G/i.test(groupName)) {
    const byId = new Map();
    for (const c of ordered) {
      const m = c.key.match(/^produce_events\/(\d+)\.json$/);
      if (m) byId.set(m[1], c);
    }
    const idM = storyMeta.key.match(/^produce_events\/(?:10|60|70)(\d{2})/);
    if (idM) {
      const xx = idM[1];
      const pick = (ids) => ids.map(id => byId.get(id)).filter(Boolean);
      const clearNoEp5 = pick([
        `10${xx}00101`, `70${xx}00101`, `10${xx}00102`, `70${xx}00103`,
        `10${xx}00103`, `70${xx}00105`, `10${xx}00104`, `70${xx}00107`,
        `60${xx}00101`, `60${xx}00103`, `60${xx}00104`, `60${xx}00106`, `60${xx}00109`
      ]);
      const clearWithEp5 = [...clearNoEp5, ...pick([`10${xx}00105`])];
      const mainTalkOnly = pick([`10${xx}00101`, `10${xx}00102`, `10${xx}00103`, `10${xx}00104`, `10${xx}00105`]);
      const eventsOnly = ordered.filter(c => c.key.startsWith('produce_events/'));
      for (const s of [clearNoEp5, clearWithEp5, mainTalkOnly, eventsOnly]) {
        if (s.length > 1 && s.some(x => x.key === storyMeta.key)) seqs.push(s);
      }
    }
  }
  return seqs;
}

async function selectBestSinglePConcat({ key, storyMeta, catalog, script, getScript, cacheRoots, dataRoots = [], branchOrderByKey = {}, concatSegment = 0, bvid, cid, page, title, part, duration, xml }) {
  const seqs = getCandidateConcatSequences(storyMeta, catalog);
  const scriptCache = new Map([[key, script]]);
  let best = null;
  let bestDist = Infinity;
  const segOverride = Math.max(0, Math.round(Number(concatSegment) || 0));

  for (const seq of seqs) {
    const episodes = [];
    for (const sib of seq) {
      let sc = scriptCache.get(sib.key);
      if (sc === undefined) {
        sc = await getScript(sib.key);
        scriptCache.set(sib.key, sc || null);
      }
      if (Array.isArray(sc) && sc.length) episodes.push({ key: sib.key, script: sc });
    }
    if (episodes.length <= 1 || !episodes.some(e => e.key === key)) continue;
    if (segOverride >= 1 && segOverride <= episodes.length) {
      const curPos = episodes.findIndex(e => e.key === key);
      if (curPos >= 0 && curPos !== segOverride - 1) {
        const [item] = episodes.splice(curPos, 1);
        episodes.splice(segOverride - 1, 0, item);
      }
    }
    const concat = alignConcatenatedDanmaku({
      episodes, cacheRoots, dataRoots, branchOrderByKey, bvid, cid, page, title, part, duration, xml
    });
    const dist = Math.abs((concat.totalConcatSec / Math.max(1, duration)) - 1);
    if (concat.confidence !== 'low' && dist < bestDist) {
      best = concat;
      bestDist = dist;
    }
  }
  return best;
}

async function searchBiliVideoFallback(storyMetaOrKeyword) {
  const storyMeta = typeof storyMetaOrKeyword === 'object' && storyMetaOrKeyword ? storyMetaOrKeyword : null;
  const q = storyMeta ? buildDefaultSearchQuery(storyMeta) : ('闪耀色彩 ' + String(storyMetaOrKeyword || '').trim());
  if (!q || q === '闪耀色彩') return null;
  const groupName = storyMeta ? getCanonicalGroupName(storyMeta) : '';
  const idolNorm = storyMeta && hasSpecificIdol(storyMeta) ? normMatchTitle(storyMeta.idol) : '';
  const genericGroup = storyMeta ? isGenericChapterGroup(groupName) : false;
  const nq = normMatchTitle(groupName || storyMeta?.title || q);
  try {
    const list = await searchBiliVideos(q, 8);
    for (const item of list) {
      if (!item.bvid) continue;
      if (/Song for Prism|シャニソン|棱镜之歌|手办|实物|教学|教程|开箱|抽卡|MV|直拍|攻略/i.test(item.title)) continue;
      const nt = normMatchTitle(item.title);
      if (genericGroup && idolNorm) {
        const chapKw = /wing/i.test(groupName) ? 'wing' : /grad/i.test(groupName) ? 'grad' : /step/i.test(groupName) ? 'step' : /landing/i.test(groupName) ? 'landing' : /感谢祭|感謝祭/.test(groupName) ? '感谢祭' : nq;
        if (nt.includes(idolNorm) && nt.includes(chapKw)) return { bvid: item.bvid, title: item.title };
      } else if (nq.length >= 3 && (nt.includes(nq) || nq.includes(nt))) {
        return { bvid: item.bvid, title: item.title };
      }
    }
    const rawTokens = `${groupName} ${storyMeta?.title || ''}`
      .replace(/[【】「」『』（）()\[\]、，。·・:：!！?？\s]+/g, ' ')
      .trim()
      .split(/\s+/)
      .map(t => normMatchTitle(t))
      .filter(t => t.length >= 2 && !/^(闪耀色彩|偶像大师|第?\d+话|第?\d+集|篇|剧情|活动)$/.test(t));
    if (rawTokens.length) {
      let bestItem = null;
      let bestScore = 0;
      for (const item of list) {
        if (!item.bvid) continue;
        if (/Song for Prism|シャニソン|棱镜之歌|手办|实物|教学|教程|开箱|抽卡|MV|直拍|攻略/i.test(item.title)) continue;
        const nt = normMatchTitle(item.title);
        const hasIdol = idolNorm ? nt.includes(idolNorm) : false;
        if (idolNorm && !hasIdol) continue;
        let hits = 0;
        for (const tk of rawTokens) {
          if (nt.includes(tk)) hits++;
        }
        const score = (hasIdol ? 2 : 0) + hits;
        if ((idolNorm ? hits >= 1 : hits >= 2) && score > bestScore) {
          bestScore = score;
          bestItem = item;
        }
      }
      if (bestItem) return { bvid: bestItem.bvid, title: bestItem.title };
    }
  } catch {}
  return null;
}

function buildDefaultSearchQuery(storyMeta) {
  if (!storyMeta) return '闪耀色彩';
  const groupName = getCanonicalGroupName(storyMeta);
  const idolName = String(storyMeta.idol || '').trim();
  const titleName = String(storyMeta.title || '').trim();
  const clean = (s) => String(s || '').replace(/[【】「」『』（）()\[\]]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!groupName || isGenericChapterGroup(groupName)) {
    return clean(`闪耀色彩 ${hasSpecificIdol(storyMeta) ? idolName : ''} ${groupName || titleName}`);
  }
  return clean(`闪耀色彩 ${groupName}`);
}

async function listDanmakuCandidates({
  key,
  query = '',
  catalog = [],
  guideLinks = [],
  danmakuRoots = [],
  sourceMapFiles = [],
  userDanmakuDir
}) {
  if (!isValidStoryKey(key)) throw Error('剧情编号无效');
  const existing = readStoryDanmaku(key, [userDanmakuDir, ...danmakuRoots]);
  const srcMap = readSourceMap(sourceMapFiles);
  const storyMeta = (catalog || []).find(c => c.key === key) || null;
  const groupName = getCanonicalGroupName(storyMeta);
  const defaultQuery = buildDefaultSearchQuery(storyMeta);
  const searchQuery = String(query || '').trim() || defaultQuery;
  const searchTargets = [groupName, storyMeta?.originalGroup || '', storyMeta?.title || ''].map(normMatchTitle).filter(s => s.length >= 3);
  const offline = process.env.SHINY_OFFLINE === '1';

  const byBv = new Map();
  const upsertCand = (bvid, patch) => {
    if (!bvid) return;
    const prev = byBv.get(bvid) || {
      bvid,
      title: '',
      author: '',
      play: 0,
      danmaku: 0,
      duration: 0,
      page: 0,
      part: '',
      origin: 'search',
      active: false
    };
    const next = { ...prev };
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined || v === null || v === '') continue;
      if (k === 'active') next.active = Boolean(prev.active || v);
      else if (k === 'origin') {
        const rank = { active: 3, guide: 2, search: 1 };
        if ((rank[v] || 0) >= (rank[prev.origin] || 0)) next.origin = v;
      } else if (typeof v === 'number' && v === 0 && prev[k] > 0) {
        continue;
      } else if (!next[k] || k === 'danmaku' || k === 'play' || k === 'author' || k === 'duration' || k === 'title') {
        next[k] = v;
      }
    }
    byBv.set(bvid, next);
  };

  const activeSources = existing?.sources || srcMap[key] || [];
  for (const s of activeSources) {
    if (!s?.bvid) continue;
    upsertCand(s.bvid, {
      title: s.title || s.part || s.bvid,
      part: s.part || '',
      page: Number(s.page) || 1,
      duration: Number(s.duration) || 0,
      danmaku: Number(s.count) || 0,
      origin: 'active',
      active: true
    });
  }

  const matchedLinks = findMatchingGuideLinks(storyMeta, guideLinks);
  for (const lk of matchedLinks) {
    const ref = extractGuideMediaRef(lk.url);
    if (ref.bvid) {
      upsertCand(ref.bvid, { title: lk.text || lk.lineText || ref.bvid, origin: 'guide' });
    } else if (ref.mlId) {
      let mlItems = null;
      const mlCache = userDanmakuDir ? path.join(userDanmakuDir, '.ml-cache', `ml_${ref.mlId}.json`) : '';
      try { if (mlCache && fs.existsSync(mlCache)) mlItems = JSON.parse(fs.readFileSync(mlCache, 'utf8')); } catch {}
      if (!mlItems && !offline) {
        try {
          mlItems = await fetchBiliMedialist(ref.mlId, 30);
          if (mlCache) {
            fs.mkdirSync(path.dirname(mlCache), { recursive: true });
            fs.writeFileSync(mlCache, JSON.stringify(mlItems));
          }
        } catch {}
      }
      for (const it of mlItems || []) {
        const nt = normMatchTitle(it.title || '');
        if (searchTargets.some(t => nt.includes(t) || t.includes(nt))) {
          upsertCand(it.bv_id, { title: it.title || it.bv_id, origin: 'guide', duration: Number(it.duration) || 0 });
        }
      }
    }
  }

  if (!offline && searchQuery) {
    try {
      const searchHits = await searchBiliVideos(searchQuery, 10);
      for (const hit of searchHits) {
        upsertCand(hit.bvid, { ...hit, origin: 'search' });
      }
    } catch {}
  }

  const originWeight = { active: 3, guide: 2, search: 1 };
  const candidates = [...byBv.values()].sort((a, b) => {
    if (a.active !== b.active) return a.active ? -1 : 1;
    const ow = (originWeight[b.origin] || 0) - (originWeight[a.origin] || 0);
    if (ow !== 0) return ow;
    return (b.danmaku || 0) - (a.danmaku || 0);
  });

  return {
    key,
    storyTitle: storyMeta?.title || '',
    storyGroup: groupName,
    defaultQuery,
    searchQuery,
    offline,
    activeSources,
    candidates
  };
}

async function selectStoryDanmakuSource({
  key,
  bvid,
  page = 0,
  mode = 'replace',
  branchMode = 'auto',
  branchOrder = null,
  concatSegment = 0,
  save = true,
  catalog = [],
  cacheRoots = [],
  dataRoots = [],
  danmakuRoots = [],
  userDanmakuDir,
  fetchScript = null
}) {
  if (!isValidStoryKey(key)) throw Error('剧情编号无效');
  if (process.env.SHINY_OFFLINE === '1') throw Error('当前处于离线模式，无法在线抓取 B 站弹幕');

  const rawInput = String(bvid || '').trim();
  const parsed = parseBvidInput(rawInput);
  if (!parsed) throw Error('请输入有效的 B 站 BV 号或视频链接');

  const getScript = async (k) => {
    let sc = loadLocalScript(k, cacheRoots);
    if (!sc && typeof fetchScript === 'function') {
      try { sc = await fetchScript(k); } catch {}
    }
    return sc;
  };

  const script = await getScript(key);
  if (!Array.isArray(script) || !script.length) throw Error('未找到该剧情的脚本文件');

  const view = await fetchBiliView(parsed.bvid);
  const pages = Array.isArray(view.pages) ? view.pages : [];
  if (!pages.length) throw Error('未找到对应的视频分 P');

  const storyMeta = (catalog || []).find(c => c.key === key) || null;
  const siblings = getOrderedSiblings(storyMeta, catalog);
  const myIndex = Math.max(0, siblings.findIndex(s => s.key === key));

  const explicitPage = Number(page) > 0
    ? Number(page)
    : (/[?&]p=(\d+)/i.test(rawInput) ? parsed.page : 0);

  let chosenIdx = 0;
  let aligned = null;
  let recordedSources = null;
  const branchPages = (pages.length > 1 && explicitPage === 0 && branchMode === 'auto')
    ? detectBranchPages(pages, script, cacheRoots, siblings.length)
    : null;

  if (branchPages && branchPages.length >= 2) {
    const xmlByCid = {};
    for (const mp of branchPages) {
      xmlByCid[mp.pg.cid] = await fetchBiliDanmakuXml(mp.pg.cid);
    }
    aligned = alignMultiPageBranches({
      key,
      script,
      cacheRoots,
      bvid: parsed.bvid,
      title: view.title || '',
      mappedPages: branchPages,
      xmlByCid
    });
    chosenIdx = branchPages[0].pageIndex;
    recordedSources = branchPages.map(mp => ({
      bvid: parsed.bvid,
      cid: mp.pg.cid,
      page: mp.pageNum,
      title: view.title || '',
      part: mp.pg.part || '',
      duration: mp.pg.duration,
      branchMode: mp.branchMode
    }));
  } else {
    if (explicitPage > 0) {
      chosenIdx = Math.min(pages.length - 1, Math.max(0, explicitPage - 1));
    } else if (pages.length > 1) {
      const ntTitle = normMatchTitle(storyMeta?.title || '');
      chosenIdx = pages.findIndex(p => ntTitle.length >= 3 && normMatchTitle(p.part || '').includes(ntTitle));
      if (chosenIdx < 0) {
        chosenIdx = pages.findIndex((p, idx) => parseEpisodeOrder(p.part, idx, siblings.length || pages.length) === myIndex);
        if (chosenIdx < 0 && myIndex < pages.length) chosenIdx = myIndex;
      }
      if (chosenIdx < 0 || chosenIdx >= pages.length) chosenIdx = 0;
    }

    const pg = pages[chosenIdx];
    const xml = await fetchBiliDanmakuXml(pg.cid);
    let bestConcat = null;
    const segOverride = Math.max(0, Math.round(Number(concatSegment) || 0));

    // For single-P multi-episode full videos when user didn't force a page (or picked a concat segment), check best concatenated split
    if (pages.length === 1 && (explicitPage === 0 || segOverride > 0) && siblings.length > 1 && branchMode === 'auto') {
      const singleTl = buildAutoPlayTimeline(script, cacheRoots);
      const singleRatio = pg.duration > 0 ? (singleTl.totalSec / pg.duration) : 1;
      if (segOverride > 0 || singleRatio < 0.72) {
        bestConcat = await selectBestSinglePConcat({
          key, storyMeta, catalog, script, getScript, cacheRoots, dataRoots, branchOrderByKey: branchOrder ? { [key]: branchOrder } : {}, concatSegment: segOverride, bvid: parsed.bvid, cid: pg.cid, page: 1, title: view.title || '', part: pg.part || '', duration: pg.duration, xml
        });
        if (bestConcat && bestConcat.byKey.has(key)) {
          aligned = bestConcat.byKey.get(key);
        }
      }
    }

    if (!aligned) {
      aligned = alignDanmakuForStory({
        key,
        script,
        cacheRoots,
        dataRoots,
        bvid: parsed.bvid,
        cid: pg.cid,
        page: chosenIdx + 1,
        title: view.title || '',
        part: pg.part || '',
        duration: pg.duration,
        xml,
        branchMode,
        branchOrder
      });
    }
    recordedSources = [{
      bvid: parsed.bvid,
      cid: pg.cid,
      page: chosenIdx + 1,
      title: view.title || '',
      part: pg.part || '',
      duration: pg.duration,
      branchMode: aligned?.sources?.[0]?.branchMode || branchMode,
      ...(branchOrder && aligned?.sources?.[0]?.branchOrder ? { branchOrder: aligned.sources[0].branchOrder } : {}),
      ...(Number(aligned?.sources?.[0]?.splitEpisodes) > 1 ? { splitEpisodes: Number(aligned.sources[0].splitEpisodes) } : {}),
      ...(Number(aligned?.sources?.[0]?.splitIndex) > 0 ? { splitIndex: Number(aligned.sources[0].splitIndex) } : {})
    }];
    if (bestConcat && bestConcat.byKey.size > 1 && save !== false && userDanmakuDir && mode !== 'merge' && !segOverride) {
      const state = readRefreshState(userDanmakuDir);
      const userMapFile = path.join(userDanmakuDir, 'source-map.json');
      const curMap = readSourceMap([userMapFile]);
      const nowTs = Date.now();
      for (const [epKey, epPayload] of bestConcat.byKey.entries()) {
        state[epKey] = nowTs;
        if (epKey === key) continue;
        writeStoryDanmaku(epKey, userDanmakuDir, epPayload);
        curMap[epKey] = [{
          bvid: parsed.bvid,
          cid: pg.cid,
          page: 1,
          title: view.title || '',
          part: pg.part || '',
          duration: pg.duration,
          splitEpisodes: bestConcat.byKey.size,
          splitIndex: Number(epPayload?.sources?.[0]?.splitIndex) || 0
        }];
      }
      writeRefreshState(userDanmakuDir, state);
      writeSourceMap(userMapFile, curMap);
    }
  }

  const cleanMode = mode === 'merge' ? 'merge' : 'replace';
  const existing = cleanMode === 'merge' ? readStoryDanmaku(key, [userDanmakuDir, ...danmakuRoots]) : null;
  const finalPayload = existing ? mergeDanmakuPayloads(existing, aligned) : aligned;

  if (save !== false && userDanmakuDir) {
    writeStoryDanmaku(key, userDanmakuDir, finalPayload);
    const userMapFile = path.join(userDanmakuDir, 'source-map.json');
    const curMap = readSourceMap([userMapFile]);
    if (cleanMode === 'replace') {
      curMap[key] = recordedSources;
    } else {
      const prevArr = curMap[key] || [];
      const dedup = new Map(prevArr.map(s => [`${s.bvid}:${s.cid || s.page || 1}`, s]));
      for (const ns of recordedSources) {
        dedup.set(`${ns.bvid}:${ns.cid}`, ns);
      }
      curMap[key] = [...dedup.values()];
    }
    writeSourceMap(userMapFile, curMap);
  }

  return {
    ok: true,
    key,
    mode: cleanMode,
    bvid: parsed.bvid,
    title: view.title || '',
    author: view.owner?.name || '',
    selectedPage: chosenIdx + 1,
    splitEpisodes: Number(aligned?.sources?.[0]?.splitEpisodes) || 0,
    splitIndex: Number(aligned?.sources?.[0]?.splitIndex) || 0,
    pages: pages.map((p, idx) => ({ page: idx + 1, cid: p.cid, part: p.part || '', duration: p.duration || 0 })),
    added: aligned.items.length,
    total: finalPayload.items.length,
    sources: finalPayload.sources,
    items: finalPayload.items,
    updatedAt: finalPayload.updatedAt
  };
}

async function resolveAndAlignStoryDanmaku({
  key,
  catalog = [],
  guideLinks = [],
  cacheRoots = [],
  dataRoots = [],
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
  const groupName = getCanonicalGroupName(storyMeta);
  const searchTargets = [groupName, storyMeta?.originalGroup || '', storyMeta?.title || ''].map(normMatchTitle).filter(s => s.length >= 3);

  const siblings = getOrderedSiblings(storyMeta, catalog);
  const myIndex = Math.max(0, siblings.findIndex(s => s.key === key));

  // Find candidate link from Tencent Doc guideLinks
  const matchedLinks = findMatchingGuideLinks(storyMeta, guideLinks);
  const matchedLink = matchedLinks[0] || null;

  let candidateBv = null;
  if (matchedLink) {
    const ref = extractGuideMediaRef(matchedLink.url);
    if (ref.bvid) {
      candidateBv = ref.bvid;
    } else if (ref.mlId) {
      let mlItems = null;
      const mlCache = userDanmakuDir ? path.join(userDanmakuDir, '.ml-cache', `ml_${ref.mlId}.json`) : '';
      try { if (mlCache && fs.existsSync(mlCache)) mlItems = JSON.parse(fs.readFileSync(mlCache, 'utf8')); } catch {}
      if (!mlItems) {
        mlItems = await fetchBiliMedialist(ref.mlId, 30);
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

  if (!candidateBv && storyMeta) {
    const fb = await searchBiliVideoFallback(storyMeta);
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
  const recordSource = (k, pg, pageNum, extra = {}) => {
    if (!userMapFile) return;
    const prevArr = curUserMap[k] || [];
    const dedup = new Map(prevArr.map(s => [`${s.bvid}:${s.cid || s.page || 1}`, s]));
    const rec = {
      bvid: candidateBv,
      cid: pg.cid,
      page: pageNum,
      title: view.title || '',
      part: pg.part || '',
      duration: pg.duration
    };
    if (Number(extra.splitEpisodes) > 1) rec.splitEpisodes = Number(extra.splitEpisodes);
    if (Number(extra.splitIndex) > 0) rec.splitIndex = Number(extra.splitIndex);
    if (extra.branchMode || pg.branchMode) rec.branchMode = extra.branchMode || pg.branchMode;
    dedup.set(`${candidateBv}:${pg.cid}`, rec);
    curUserMap[k] = [...dedup.values()];
  };

  if (pages.length > 1) {
    const script = await getScript(key);
    if (!Array.isArray(script) || !script.length) return { resolved: false, missingScript: true, payload: existing };
    const branchPages = detectBranchPages(pages, script, cacheRoots, siblings.length);
    if (branchPages && branchPages.length >= 2) {
      const xmlByCid = {};
      for (const mp of branchPages) {
        xmlByCid[mp.pg.cid] = await fetchBiliDanmakuXml(mp.pg.cid);
      }
      const aligned = alignMultiPageBranches({
        key,
        script,
        cacheRoots,
        bvid: candidateBv,
        title: view.title || '',
        mappedPages: branchPages,
        xmlByCid
      });
      const merged = existing ? mergeDanmakuPayloads(existing, aligned) : aligned;
      if (userDanmakuDir) {
        writeStoryDanmaku(key, userDanmakuDir, merged);
        for (const mp of branchPages) {
          recordSource(key, { ...mp.pg, branchMode: mp.branchMode }, mp.pageNum);
        }
        writeSourceMap(userMapFile, curUserMap);
      }
      return { resolved: true, added: aligned.items.length, total: merged.items.length, payload: merged };
    }

    const ntTitle = normMatchTitle(storyMeta?.title || '');
    let chosenIdx = pages.findIndex(p => ntTitle.length >= 3 && normMatchTitle(p.part || '').includes(ntTitle));
    if (chosenIdx < 0) {
      const epIdx = parseEpisodeOrder(pages[myIndex]?.part, myIndex, siblings.length || pages.length);
      chosenIdx = pages.findIndex((p, idx) => parseEpisodeOrder(p.part, idx, siblings.length || pages.length) === myIndex);
      if (chosenIdx < 0 && epIdx >= 0 && myIndex < pages.length) chosenIdx = myIndex;
    }
    if (chosenIdx < 0 || chosenIdx >= pages.length) chosenIdx = 0;
    const pg = pages[chosenIdx];
    const xml = await fetchBiliDanmakuXml(pg.cid);
    const aligned = alignDanmakuForStory({
      key, script, cacheRoots, dataRoots, bvid: candidateBv, cid: pg.cid, page: chosenIdx + 1, title: view.title || '', part: pg.part || '', duration: pg.duration, xml, branchMode: 'auto'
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
      key, script, cacheRoots, dataRoots, bvid: candidateBv, cid: pg.cid, page: 1, title: view.title || '', part: pg.part || '', duration: pg.duration, xml
    });
    const merged = existing ? mergeDanmakuPayloads(existing, aligned) : aligned;
    if (userDanmakuDir) {
      writeStoryDanmaku(key, userDanmakuDir, merged);
      recordSource(key, pg, 1);
      writeSourceMap(userMapFile, curUserMap);
    }
    return { resolved: true, added: aligned.items.length, total: merged.items.length, payload: merged };
  }

  // Try loading best-ratio sibling episode sequence for single-P concatenated split
  const xml = await fetchBiliDanmakuXml(pg.cid);
  const concat = await selectBestSinglePConcat({
    key, storyMeta, catalog, script, getScript, cacheRoots, dataRoots, bvid: candidateBv, cid: pg.cid, page: 1, title: view.title || '', part: pg.part || '', duration: pg.duration, xml
  });

  if (concat && concat.confidence !== 'low') {
    let myMerged = existing;
    const nowTs = Date.now();
    for (const [epKey, payload] of concat.byKey.entries()) {
      const epExisting = epKey === key ? existing : readStoryDanmaku(epKey, [userDanmakuDir, ...danmakuRoots]);
      const epCorrupt = isCorruptUnsplitPayload(epExisting);
      const epMerged = (epExisting && !epCorrupt) ? mergeDanmakuPayloads(epExisting, payload) : payload;
      state[epKey] = nowTs;
      if (userDanmakuDir) {
        writeStoryDanmaku(epKey, userDanmakuDir, epMerged);
        recordSource(epKey, pg, 1, { splitEpisodes: concat.byKey.size, splitIndex: Number(payload?.sources?.[0]?.splitIndex) || 0 });
      }
      if (epKey === key) myMerged = epMerged;
    }
    writeRefreshState(userDanmakuDir, state);
    if (userMapFile) writeSourceMap(userMapFile, curUserMap);
    return {
      resolved: true,
      splitEpisodes: concat.byKey.size,
      added: concat.byKey.get(key)?.items?.length || 0,
      total: myMerged?.items?.length || 0,
      payload: myMerged
    };
  }

  return { resolved: false, lowConfidence: true, payload: existing };
}

module.exports = {
  getM4aDuration,
  resolveVoiceDuration,
  buildAutoPlayTimeline,
  parseScriptBranches,
  detectBranchHintFromPart,
  buildBranchTimelines,
  detectBranchPages,
  alignMultiPageBranches,
  parseBvidInput,
  fetchBiliView,
  fetchBiliMedialist,
  fetchBiliDanmakuXml,
  getPublicBuvidCookie,
  searchBiliVideos,
  listDanmakuCandidates,
  selectStoryDanmakuSource,
  findMatchingGuideLinks,
  detectSectionIdol,
  IDOL_ALIASES,
  extractGuideMediaRef,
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
  resolveAndAlignStoryDanmaku,
  isCorruptUnsplitPayload,
  detectBestBranchOrder,
  detectBestTimeOffset,
  parseBranchOrder,
  loadLocalTranslationMap
};
