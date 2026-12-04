/* ═══════════════════════════════════════════════════════════════════════════
   Batch Bilibili Danmaku Sync & Auto-Play Alignment Script
   - Reads data/bili-guide-links.json
   - Expands medialists (ml...) and fetches Bilibili view/XML with local cache
   - Matches unit event & card stories against data/catalog.json
   - Aligns danmaku onto (step, delayMs) via bili-danmaku.cjs
   - Writes data/danmaku/<key>, data/danmaku-index.json, data/danmaku-source-map.json
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const biliDanmaku = require('../bili-danmaku.cjs');

const root = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const unitEventsOnly = args.includes('--unit-events');
const maxVideosArg = args.find(a => a.startsWith('--max-videos='));
const MAX_VIDEOS = maxVideosArg ? Math.max(1, Number(maxVideosArg.split('=')[1])) : 90;

const LINKS_FILE = path.join(root, 'data', 'bili-guide-links.json');
const CATALOG_FILE = path.join(root, 'data', 'catalog.json');
const BILI_CACHE_DIR = path.join(root, 'research', 'bili-cache');
const DANMAKU_DIR = path.join(root, 'data', 'danmaku');
const INDEX_FILE = path.join(root, 'data', 'danmaku-index.json');
const SOURCE_MAP_FILE = path.join(root, 'data', 'danmaku-source-map.json');

const T2S = {'檻':'槛','報':'报','黒':'黑','絆':'绊','環':'环','樣':'样','體':'体','戀':'恋','緣':'缘','個':'个','時':'时','間':'间','達':'达','進':'进','來':'来','會':'会','後':'后','髮':'发','髪':'发','點':'点','線':'线','邊':'边','聲':'声','顔':'颜','顏':'颜','變':'变','樂':'乐','園':'园','區':'区','難':'难','關':'关','係':'系','繰':'缲','歸':'归','處':'处','麼':'么','們':'们','戲':'戏','節':'节','誕':'诞','傷':'伤','夢':'梦','遙':'遥','遠':'远','畫':'画','寫':'写','實':'实','現':'现','場':'场','劇':'剧','讀':'读','書':'书','話':'话','語':'语','說':'说','誰':'谁','錢':'钱','廣':'广','從':'从','對':'对','帶':'带','幾':'几','當':'当','讓':'让','還':'还','這':'这','過':'过','運':'运','靜':'静','響':'响','魚':'鱼','鳥':'鸟','麗':'丽','黃':'黄','賀':'贺','櫻':'樱','樹':'树','葉':'叶','紅':'红','綠':'绿','藍':'蓝','銀':'银','鋼':'钢','鐵':'铁','車':'车','馬':'马','淚':'泪','涙':'泪'};
const toS = s => String(s || '').replace(/[\u4e00-\u9fff]/g, c => T2S[c] || c);
const norm = s => toS(String(s || ''))
  .normalize('NFKC')
  .replace(/[【】「」『』（）()\[\]《》〈〉]/g, '')
  .replace(/[\s\p{P}\p{S}]/gu, '')
  .replace(/編/g, '篇')
  .toLowerCase();

const sleep = ms => new Promise(r => setTimeout(r, ms));

function readCacheJson(name) {
  const fp = path.join(BILI_CACHE_DIR, name);
  if (!fs.existsSync(fp)) return null;
  try { return JSON.parse(fs.readFileSync(fp, 'utf8')); } catch { return null; }
}

function writeCacheJson(name, val) {
  const fp = path.join(BILI_CACHE_DIR, name);
  fs.mkdirSync(path.dirname(fp), { recursive: true });
  fs.writeFileSync(fp, JSON.stringify(val), 'utf8');
}

function readCacheText(name) {
  const fp = path.join(BILI_CACHE_DIR, name);
  if (!fs.existsSync(fp)) return null;
  try { return fs.readFileSync(fp, 'utf8'); } catch { return null; }
}

function writeCacheText(name, txt) {
  const fp = path.join(BILI_CACHE_DIR, name);
  fs.mkdirSync(path.dirname(fp), { recursive: true });
  fs.writeFileSync(fp, txt, 'utf8');
}

async function cachedMedialist(mlId) {
  const key = `ml_${mlId}.json`;
  const hit = readCacheJson(key);
  if (hit) return hit;
  await sleep(650);
  try {
    const list = await biliDanmaku.fetchBiliMedialist(mlId, 30);
    writeCacheJson(key, list);
    return list;
  } catch (e) {
    if (/HTTP (412|429)/.test(e.message)) {
      await sleep(3000);
      const list = await biliDanmaku.fetchBiliMedialist(mlId, 30);
      writeCacheJson(key, list);
      return list;
    }
    throw e;
  }
}

async function cachedView(bvid) {
  const key = `view_${bvid}.json`;
  const hit = readCacheJson(key);
  if (hit) return hit;
  await sleep(650);
  try {
    const view = await biliDanmaku.fetchBiliView(bvid);
    writeCacheJson(key, view);
    return view;
  } catch (e) {
    if (/HTTP (412|429)/.test(e.message)) {
      await sleep(3000);
      const view = await biliDanmaku.fetchBiliView(bvid);
      writeCacheJson(key, view);
      return view;
    }
    throw e;
  }
}

async function cachedXml(cid) {
  const key = `dm_${cid}.xml`;
  const hit = readCacheText(key);
  if (hit !== null) return hit;
  await sleep(250);
  const xml = await biliDanmaku.fetchBiliDanmakuXml(cid);
  writeCacheText(key, xml);
  return xml;
}

function cleanLinkTitle(text) {
  return String(text || '')
    .replace(/\(\d{4}\/\d{2}\/\d{2}\)/g, '')
    .replace(/（\d{4}\/\d{2}\/\d{2}）/g, '')
    .replace(/\d{4}\/\d{2}\/\d{2}/g, '')
    .replace(/【中字】|【熟肉】|【剧情】|（中字）|\(中字\)/g, '')
    .trim();
}

function parseEpisodeOrder(partName, pageIdx, totalGroupLen) {
  const s = String(partName || '');
  if (/序章|序幕|プロローグ|prologue/i.test(s)) return 0;
  if (/终章|終章|尾声|尾聲|エピローグ|epilogue/i.test(s)) return Math.max(0, totalGroupLen - 1);
  const m = s.match(/第?\s*([0-9]+|[一二三四五六七八九十]+)\s*[话話幕章]/);
  if (m) {
    const cn = { '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9, '十': 10 };
    const n = /^\d+$/.test(m[1]) ? Number(m[1]) : (cn[m[1]] || 0);
    if (n >= 1 && n <= totalGroupLen) return n;
  }
  if (pageIdx >= 0 && pageIdx < totalGroupLen) return pageIdx;
  return -1;
}

async function main() {
  if (!fs.existsSync(LINKS_FILE)) {
    console.error('Missing', LINKS_FILE, '— run extract-tencent-doc-links.cjs first.');
    process.exit(1);
  }
  const linksDoc = JSON.parse(fs.readFileSync(LINKS_FILE, 'utf8'));
  const catalog = JSON.parse(fs.readFileSync(CATALOG_FILE, 'utf8'));

  // Build group -> ordered stories index
  const byGroup = new Map();
  const byNormTitle = new Map();
  for (const item of catalog) {
    for (const g of [item.wikiGroup, item.originalGroup, item.group]) {
      const ng = norm(g);
      if (!ng) continue;
      if (!byGroup.has(ng)) byGroup.set(ng, []);
      const arr = byGroup.get(ng);
      if (!arr.some(x => x.key === item.key)) arr.push(item);
    }
    const nt = norm(item.title);
    if (nt && nt.length >= 3) {
      if (!byNormTitle.has(nt)) byNormTitle.set(nt, []);
      byNormTitle.get(nt).push(item);
    }
  }
  for (const arr of byGroup.values()) {
    arr.sort((a, b) => a.key.localeCompare(b.key));
  }

  let linkRows = linksDoc.links || [];
  if (unitEventsOnly) {
    const filtered = linkRows.filter(l => /组合活动|REFRAC7IONS|越境|联动/i.test(l.section || ''));
    if (filtered.length) linkRows = filtered;
  }

  // Expand links into candidate (groupHint, bvid) items
  const videoQueue = [];
  const seenBv = new Set();
  for (const lk of linkRows) {
    if (videoQueue.length >= MAX_VIDEOS) break;
    if (/棱镜之歌|Song for Prism|シャニソン/i.test(lk.section || '')) continue;
    const hint = cleanLinkTitle(lk.text || lk.lineText);
    const ref = biliDanmaku.extractGuideMediaRef(lk.url);
    if (ref.bvid) {
      const bv = ref.bvid;
      if (!seenBv.has(bv)) {
        seenBv.add(bv);
        videoQueue.push({ bvid: bv, hint, section: lk.section || '' });
      }
    } else if (ref.mlId) {
      try {
        const items = await cachedMedialist(ref.mlId);
        for (const it of items) {
          if (videoQueue.length >= MAX_VIDEOS) break;
          if (!it?.bv_id || seenBv.has(it.bv_id)) continue;
          seenBv.add(it.bv_id);
          videoQueue.push({ bvid: it.bv_id, hint: cleanLinkTitle(it.title) || hint, section: lk.section || '' });
        }
      } catch (e) {
        if (/HTTP (412|429|403)/.test(e.message)) {
          console.warn('Rate limited expanding medialist, stopping expansion.');
          break;
        }
      }
    }
  }

  console.log(`Video queue: ${videoQueue.length} BVs (from ${linkRows.length} links)`);

  const sourceMap = biliDanmaku.readSourceMap([SOURCE_MAP_FILE]);
  const indexEntries = fs.existsSync(INDEX_FILE) ? (JSON.parse(fs.readFileSync(INDEX_FILE, 'utf8')).entries || {}) : {};
  const cacheRoots = [path.join(root, 'cache')];

  let matchedStories = 0;
  let alignedStories = 0;
  let totalDanmaku = 0;
  let stoppedEarly = false;

  for (let vi = 0; vi < videoQueue.length; vi++) {
    const vItem = videoQueue[vi];
    let view;
    try {
      view = await cachedView(vItem.bvid);
    } catch (e) {
      if (/HTTP (412|429|403)/.test(e.message)) {
        console.warn(`Rate limited at ${vItem.bvid}, stopping cleanly.`);
        stoppedEarly = true;
        break;
      }
      continue;
    }

    const secIdol = biliDanmaku.detectSectionIdol(norm((vItem.section || '') + ' ' + (view.title || '')));
    const candidates = [vItem.hint, cleanLinkTitle(view.title)].map(norm).filter(Boolean);
    let groupStories = null;
    for (const c of candidates) {
      if (byGroup.has(c)) { groupStories = byGroup.get(c); break; }
      for (const [ng, arr] of byGroup.entries()) {
        if (ng.length >= 4 && (c.includes(ng) || ng.includes(c))) {
          groupStories = arr;
          break;
        }
      }
      if (groupStories) break;
    }
    if (groupStories && secIdol) {
      groupStories = groupStories.filter(s => !biliDanmaku.IDOL_ALIASES[s.idol] || s.idol === secIdol);
    }

    const pages = Array.isArray(view.pages) ? view.pages : [];
    for (let pi = 0; pi < pages.length; pi++) {
      const pg = pages[pi];
      let targetStory = null;

      // 1. Try episode order inside matched event/card group
      if (groupStories && groupStories.length) {
        const epIdx = parseEpisodeOrder(pg.part, pi, groupStories.length);
        if (epIdx >= 0 && epIdx < groupStories.length) {
          targetStory = groupStories[epIdx];
        }
      }
      // 2. Fallback: exact normalized title match on page part
      if (!targetStory && pg.part) {
        const np = norm(pg.part.replace(/^.*[-—–:：]/, '').trim());
        const exacts = byNormTitle.get(np) || byNormTitle.get(norm(pg.part));
        if (exacts && exacts.length === 1) targetStory = exacts[0];
      }
      if (!targetStory) continue;

      const scriptPath = path.join(root, 'cache', 'json', targetStory.key);
      if (!fs.existsSync(scriptPath)) continue;

      matchedStories++;
      // Always record source-map so future auto-updates catch new danmaku even if 0 right now
      const prevArr = sourceMap[targetStory.key] || [];
      const srcDedup = new Map(prevArr.map(s => [`${s.bvid}:${s.cid || s.page || 1}`, s]));
      srcDedup.set(`${vItem.bvid}:${pg.cid}`, {
        bvid: vItem.bvid,
        cid: pg.cid,
        page: pi + 1,
        title: view.title || '',
        part: pg.part || '',
        duration: pg.duration
      });
      sourceMap[targetStory.key] = [...srcDedup.values()];

      let xml = '';
      try {
        xml = await cachedXml(pg.cid);
      } catch (e) {
        if (/HTTP (412|429|403)/.test(e.message)) {
          stoppedEarly = true;
          break;
        }
        continue;
      }

      const script = JSON.parse(fs.readFileSync(scriptPath, 'utf8'));
      const aligned = biliDanmaku.alignDanmakuForStory({
        key: targetStory.key,
        script,
        cacheRoots,
        bvid: vItem.bvid,
        cid: pg.cid,
        page: pi + 1,
        title: view.title || '',
        part: pg.part || '',
        duration: pg.duration,
        xml
      });

      const srcInfo = aligned.sources[0];
      if (!aligned.items.length || srcInfo.confidence === 'low') continue;

      const existing = biliDanmaku.readStoryDanmaku(targetStory.key, [DANMAKU_DIR]);
      const merged = existing ? biliDanmaku.mergeDanmakuPayloads(existing, aligned) : aligned;
      biliDanmaku.writeStoryDanmaku(targetStory.key, DANMAKU_DIR, merged);

      indexEntries[targetStory.key] = {
        count: merged.items.length,
        sources: merged.sources.map(s => `${s.bvid}:P${s.page}`).slice(0, 5)
      };
      alignedStories++;
      totalDanmaku += aligned.items.length;
    }
    if (stoppedEarly) break;
  }

  biliDanmaku.writeSourceMap(SOURCE_MAP_FILE, sourceMap);
  const indexOut = {
    updatedAt: new Date().toISOString(),
    mappedSources: Object.keys(sourceMap).length,
    storiesWithDanmaku: Object.keys(indexEntries).length,
    totalDanmaku: Object.values(indexEntries).reduce((n, x) => n + (x.count || 0), 0),
    entries: indexEntries
  };
  fs.mkdirSync(path.dirname(INDEX_FILE), { recursive: true });
  fs.writeFileSync(INDEX_FILE, JSON.stringify(indexOut, null, 2), 'utf8');
  console.log('Sync complete:', {
    videosProcessed: videoQueue.length,
    matchedStories,
    alignedStoriesThisRun: alignedStories,
    mappedSources: indexOut.mappedSources,
    storiesWithDanmaku: indexOut.storiesWithDanmaku,
    totalDanmaku: indexOut.totalDanmaku
  });
}

main().catch(e => { console.error(e); process.exit(1); });
