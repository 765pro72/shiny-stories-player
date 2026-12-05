/* ═══════════════════════════════════════════════════════════════════════════
   Verification Suite for Danmaku Alignment, Weather Forecast & Server Routes
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert');
const biliDanmaku = require('../bili-danmaku.cjs');
const { start } = require('../server.cjs');

const root = path.resolve(__dirname, '..');

async function main() {
  // 1. Verify .m4a duration & Auto-Play alignment on 400100103.json (Light up the illumination Ep.3)
  const key = 'game_event_communications/400100103.json';
  const script = JSON.parse(fs.readFileSync(path.join(root, 'cache', 'json', key), 'utf8'));
  const tl = biliDanmaku.buildAutoPlayTimeline(script, [path.join(root, 'cache')]);
  assert(tl.totalSec > 380 && tl.totalSec < 410, `Unexpected simDuration ${tl.totalSec}`);

  const fakeXml = [
    '<d p="208.0,1,25,16777215,1700000000,0,abc,1">名台词</d>',
    '<d p="226.7,1,25,16777215,1700000001,0,abc,2">咩咕噜打圆场</d>',
    '<d p="247.8,1,25,16777215,1700000002,0,abc,3">灯织压力胖可丁</d>'
  ].join('\n');
  const aligned = biliDanmaku.alignDanmakuForStory({
    key,
    script,
    cacheRoots: [path.join(root, 'cache')],
    bvid: 'BV1Lt4y1C7p2',
    cid: 270828981,
    page: 3,
    title: 'Light up the illumination',
    part: '第3话',
    duration: 391,
    xml: fakeXml
  });
  assert.strictEqual(aligned.sources[0].confidence, 'high');
  assert.strictEqual(aligned.items.length, 3);
  for (const it of aligned.items) {
    assert(Number.isInteger(it.step) && it.step >= 0 && it.step < script.length, `Invalid step ${it.step}`);
    assert(it.delayMs >= 0 && it.delayMs <= 6500, `Invalid delayMs ${it.delayMs}`);
  }
  const hit0 = script[aligned.items[0].step];
  const hit1 = script[aligned.items[1].step];
  assert(String(hit0.text).includes('ひとりで練習したほうがいい'), `Expected Hiori famous line, got: ${hit0.text}`);
  assert(String(hit1.text).includes('真乃だけじゃないよ'), `Expected Meguru line, got: ${hit1.text}`);
  console.log('PASS Auto-Play alignment accuracy on 400100103.json:', aligned.items.map(x => ({ step: x.step, delayMs: x.delayMs, text: x.text })));

  // 1b. Verify single-P multi-episode concatenated splitting
  const epKeys = [
    'game_event_communications/400100101.json',
    'game_event_communications/400100102.json',
    'game_event_communications/400100103.json'
  ];
  const episodes = epKeys.map(k => ({ key: k, script: JSON.parse(fs.readFileSync(path.join(root, 'cache', 'json', k), 'utf8')) }));
  const tl1 = biliDanmaku.buildAutoPlayTimeline(episodes[0].script, [path.join(root, 'cache')]);
  const tl2 = biliDanmaku.buildAutoPlayTimeline(episodes[1].script, [path.join(root, 'cache')]);
  const tl3 = biliDanmaku.buildAutoPlayTimeline(episodes[2].script, [path.join(root, 'cache')]);
  const concatTotal = Math.round(tl1.totalSec + tl2.totalSec + tl3.totalSec + 8);
  const ep3TargetTime = (tl1.totalSec + 4 + tl2.totalSec + 4 + 208).toFixed(1);
  const concatXml = [
    `<d p="20.0,1,25,16777215,1700000000,0,abc,11">第一话开头</d>`,
    `<d p="${(tl1.totalSec + 20).toFixed(1)},1,25,16777215,1700000001,0,abc,12">第二话开头</d>`,
    `<d p="${ep3TargetTime},1,25,16777215,1700000002,0,abc,13">第三话名台词</d>`
  ].join('\n');
  const splitRes = biliDanmaku.alignConcatenatedDanmaku({
    episodes,
    cacheRoots: [path.join(root, 'cache')],
    bvid: 'BV1TESTCONCAT',
    cid: 999999,
    page: 1,
    duration: concatTotal,
    xml: concatXml
  });
  assert.strictEqual(splitRes.confidence, 'high');
  assert.strictEqual(splitRes.byKey.get(epKeys[0]).items.length, 1);
  assert.strictEqual(splitRes.byKey.get(epKeys[1]).items.length, 1);
  assert.strictEqual(splitRes.byKey.get(epKeys[2]).items.length, 1);
  console.log('PASS Single-P multi-episode concatenated split across 3 episodes:', {
    ep1: splitRes.byKey.get(epKeys[0]).items[0].step,
    ep2: splitRes.byKey.get(epKeys[1]).items[0].step,
    ep3: splitRes.byKey.get(epKeys[2]).items[0].step
  });

  // 1c. Verify on-demand guideLinks lookup & auto-resolve (dry check against bili-guide-links.json)
  const catalog = JSON.parse(fs.readFileSync(path.join(root, 'data', 'catalog.json'), 'utf8'));
  const guideLinks = JSON.parse(fs.readFileSync(path.join(root, 'data', 'bili-guide-links.json'), 'utf8')).links || [];
  assert(guideLinks.length >= 1000, 'Expected >=1000 guide links');
  const tmpDmDir = path.join(root, 'tmp-dm-test');
  try {
    const resAuto = await biliDanmaku.resolveAndAlignStoryDanmaku({
      key: 'game_event_communications/400102501.json',
      catalog,
      guideLinks,
      cacheRoots: [path.join(root, 'cache')],
      danmakuRoots: [],
      sourceMapFiles: [],
      userDanmakuDir: tmpDmDir,
      force: true
    });
    console.log('PASS On-demand auto-resolve 400102501.json:', { resolved: resAuto.resolved, total: resAuto.total, bvid: resAuto.payload?.sources?.[0]?.bvid });
  } finally {
    try { fs.rmSync(tmpDmDir, { recursive: true, force: true }); } catch {}
  }

  // 1d. Verify Toru W.I.N.G. Ep.1 matching fix (BV1qc411h713 guide match, no Korean query, high confidence split)
  const toruKey = 'produce_events/102000101.json';
  const tmpToruDir = path.join(root, 'tmp-dm-toru-test');
  try {
    const candRes = await biliDanmaku.listDanmakuCandidates({
      key: toruKey,
      catalog,
      guideLinks,
      danmakuRoots: [],
      sourceMapFiles: [],
      userDanmakuDir: tmpToruDir
    });
    assert(!/[\uac00-\ud7af]/.test(candRes.defaultQuery), `Korean leaked into defaultQuery: ${candRes.defaultQuery}`);
    assert(candRes.candidates.some(c => c.bvid === 'BV1qc411h713' && c.origin === 'guide'), 'Expected BV1qc411h713 as guide candidate for Toru WING Ep1');
    const selRes = await biliDanmaku.selectStoryDanmakuSource({
      key: toruKey,
      bvid: 'BV1qc411h713',
      mode: 'replace',
      save: true,
      catalog,
      cacheRoots: [path.join(root, 'cache')],
      danmakuRoots: [],
      userDanmakuDir: tmpToruDir
    });
    assert.strictEqual(selRes.ok, true);
    assert.strictEqual(selRes.sources[0].confidence, 'high');
    assert(selRes.total > 0, 'Expected aligned danmaku for Toru WING Ep1');
    console.log('PASS Toru W.I.N.G. Ep.1 matching & alignment:', {
      defaultQuery: candRes.defaultQuery,
      total: selRes.total,
      ratio: selRes.sources[0].ratio,
      confidence: selRes.sources[0].confidence
    });
  } finally {
    try { fs.rmSync(tmpToruDir, { recursive: true, force: true }); } catch {}
  }

  // 2. Verify all generated data/danmaku files & permanent title/matching regression guards
  const { isBadStoryTitle } = require('../story-title-normalizer.cjs');
  const KNOWN_28 = new Set(Object.keys(biliDanmaku.IDOL_ALIASES));
  let emptyTitle = 0, badTitle = 0, pendingInIdolDir = 0, pendingInPromises = 0, pendingInEvents = 0;
  for (const r of catalog) {
    const t = String(r.title || '').trim();
    if (!t) emptyTitle++;
    if (isBadStoryTitle(t)) badTitle++;
    if (/^标题待核实/.test(t)) {
      if (KNOWN_28.has(r.idol)) pendingInIdolDir++;
      if (r.key.startsWith('produce_communications_promises/')) pendingInPromises++;
      if (r.category === '活动剧情') pendingInEvents++;
    }
  }
  assert.strictEqual(emptyTitle, 0, 'Empty story titles found');
  assert.strictEqual(badTitle, 0, 'Raw-ID / numeric / Hangul / underscore titles found');
  assert.strictEqual(pendingInIdolDir, 0, 'Pending titles found in 28-idol directory');
  assert.strictEqual(pendingInPromises, 0, 'Pending titles found in promises');
  assert.strictEqual(pendingInEvents, 0, 'Pending titles found in events');

  // Assert W.I.N.G. guide-link matching across all 28 idols (including kana/iteration-mark idols)
  let wingMatchedCount = 0;
  for (const idolName of KNOWN_28) {
    const wingStory = catalog.find(r => r.idol === idolName && r.group === 'W.I.N.G.篇');
    if (!wingStory) continue;
    const hits = biliDanmaku.findMatchingGuideLinks(wingStory, guideLinks);
    if (hits.length > 0) {
      wingMatchedCount++;
      for (const h of hits) {
        const secIdol = biliDanmaku.detectSectionIdol(String(h.section || '').replace(/[\s\p{P}\p{S}]/gu, '').toLowerCase());
        assert(!secIdol || secIdol === idolName, `Cross-idol leak for ${idolName}: got ${secIdol}`);
      }
    }
  }
  assert(wingMatchedCount >= 26, `Expected >=26/27 idols with W.I.N.G. to match in guideLinks, got ${wingMatchedCount}`);
  for (const kanaIdol of ['八宫巡', '田中摩美美', '芹泽朝日', '七草日花', '郁田春希']) {
    const ws = catalog.find(r => r.idol === kanaIdol && r.group === 'W.I.N.G.篇');
    assert(ws && biliDanmaku.findMatchingGuideLinks(ws, guideLinks).length > 0, `Expected W.I.N.G. match for ${kanaIdol}`);
  }

  // Assert zero false-positives for Mano G.R.A.D. and raw supplement folders
  const manoGrad = catalog.find(r => r.idol === '樱木真乃' && r.group === 'G.R.A.D.篇');
  if (manoGrad) {
    const manoHits = biliDanmaku.findMatchingGuideLinks(manoGrad, guideLinks);
    assert(!manoHits.some(h => String(h.url || '').includes('BV1Up4y1r73Y')), 'Mano GRAD leaked Hiori video');
  }
  const suppPromiseRes = catalog.find(r => r.category === '官方补充剧情' && r.group === 'produce_communication_promise_results');
  if (suppPromiseRes) {
    assert.strictEqual(biliDanmaku.findMatchingGuideLinks(suppPromiseRes, guideLinks).length, 0, 'Supplement folder matched guideLinks');
  }

  // Assert zero cross-idol mismatches in bundled data/danmaku-source-map.json
  const bundledSm = JSON.parse(fs.readFileSync(path.join(root, 'data', 'danmaku-source-map.json'), 'utf8'));
  const catByKey = new Map(catalog.map(c => [c.key, c]));
  for (const [k, arr] of Object.entries(bundledSm)) {
    const meta = catByKey.get(k);
    if (!meta || !KNOWN_28.has(meta.idol)) continue;
    for (const s of arr) {
      const tNorm = String((s.title || '') + ' ' + (s.part || '')).replace(/[\s\p{P}\p{S}]/gu, '').toLowerCase();
      const vidIdol = biliDanmaku.detectSectionIdol(tNorm);
      assert(!vidIdol || vidIdol === meta.idol, `Cross-idol mismatch in source-map ${k} (${meta.idol}): ${s.title}`);
    }
  }
  console.log('PASS permanent title & danmaku matching guards:', { totalCatalog: catalog.length, wingMatchedCount, bundledSourceMap: Object.keys(bundledSm).length });

  const dmDir = path.join(root, 'data', 'danmaku');
  let checkedFiles = 0;
  if (fs.existsSync(dmDir)) {
    const walk = (d, rel = '') => {
      for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, ent.name);
        const r = rel ? `${rel}/${ent.name}` : ent.name;
        if (ent.isDirectory()) walk(p, r);
        else if (ent.name.endsWith('.json')) {
          const payload = JSON.parse(fs.readFileSync(p, 'utf8'));
          const sp = path.join(root, 'cache', 'json', r);
          const sc = JSON.parse(fs.readFileSync(sp, 'utf8'));
          for (const it of payload.items || []) {
            assert(it.step >= 0 && it.step < sc.length, `Out-of-bounds step in ${r}: ${it.step}`);
          }
          checkedFiles++;
        }
      }
    };
    walk(dmDir);
  }
  console.log('PASS generated danmaku integrity check:', checkedFiles, 'files');

  // 3. Verify server.cjs routes (/api/danmaku, /api/danmaku/candidates, /api/danmaku/view, /api/danmaku/select, offline guard, /api/weather)
  const tmpSrvRoot = path.join(root, 'tmp-dm-srv-test');
  const tmpSrvCache = path.join(tmpSrvRoot, 'cache');
  fs.mkdirSync(tmpSrvCache, { recursive: true });
  const srv = await start(tmpSrvCache);
  try {
    const rDm = await fetch(srv.url + '/api/danmaku?key=' + encodeURIComponent(key));
    assert.strictEqual(rDm.status, 200);
    const jDm = await rDm.json();
    assert.strictEqual(jDm.ok, true);

    const rCand = await fetch(srv.url + '/api/danmaku/candidates?key=' + encodeURIComponent(key));
    assert.strictEqual(rCand.status, 200);
    const jCand = await rCand.json();
    assert.strictEqual(jCand.ok, true);
    assert(jCand.defaultQuery && jCand.candidates.length > 0, 'Expected candidates from /api/danmaku/candidates');

    const rView = await fetch(srv.url + '/api/danmaku/view?bvid=BV1Lt4y1C7p2');
    assert.strictEqual(rView.status, 200);
    const jView = await rView.json();
    assert.strictEqual(jView.ok, true);
    assert(jView.pages.length >= 3, 'Expected >=3 pages for BV1Lt4y1C7p2');

    const rSel = await fetch(srv.url + '/api/danmaku/select', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key, bvid: 'BV1Lt4y1C7p2', page: 3, mode: 'replace', save: true })
    });
    assert.strictEqual(rSel.status, 200);
    const jSel = await rSel.json();
    assert.strictEqual(jSel.ok, true);
    assert.strictEqual(jSel.selectedPage, 3);
    assert.strictEqual(jSel.sources.length, 1);

    const rMerge = await fetch(srv.url + '/api/danmaku/select', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key, bvid: 'BV1Lt4y1C7p2', page: 2, mode: 'merge', save: true })
    });
    assert.strictEqual(rMerge.status, 200);
    const jMerge = await rMerge.json();
    assert.strictEqual(jMerge.ok, true);
    assert.strictEqual(jMerge.sources.length, 2);

    const prevOff = process.env.SHINY_OFFLINE;
    process.env.SHINY_OFFLINE = '1';
    const rOff = await fetch(srv.url + '/api/danmaku/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key, bvid: 'BV1Lt4y1C7p2' })
    });
    assert.strictEqual(rOff.status, 503);
    const rOffSel = await fetch(srv.url + '/api/danmaku/select', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key, bvid: 'BV1Lt4y1C7p2' })
    });
    assert.strictEqual(rOffSel.status, 503);
    if (prevOff === undefined) delete process.env.SHINY_OFFLINE;
    else process.env.SHINY_OFFLINE = prevOff;

    const rW = await fetch(srv.url + '/api/weather?city=' + encodeURIComponent('上海'));
    assert.strictEqual(rW.status, 200);
    const jW = await rW.json();
    if (jW.ok) {
      assert(Number.isFinite(jW.tempMin) && Number.isFinite(jW.tempMax), 'Missing tempMin/tempMax');
      assert(Array.isArray(jW.forecast) && jW.forecast.length >= 1, 'Missing 3-day forecast');
      console.log('PASS /api/weather forecast:', { city: jW.city, temp: jW.temp, tempMin: jW.tempMin, tempMax: jW.tempMax, days: jW.forecast.length });
    } else {
      console.log('INFO /api/weather offline or unreachable in test env');
    }
    console.log('PASS server.cjs /api/danmaku candidates/view/select & offline guard');
  } finally {
    srv.server.close();
    try { fs.rmSync(tmpSrvRoot, { recursive: true, force: true }); } catch {}
  }

  // 4. Branch-aware alignment & multi-P branch auto-merge on real 3-choice script
  const cacheDir = path.join(root, 'cache');
  const branchScriptPath = path.join(cacheDir, 'json', 'produce_events', '100100102.json');
  const branchScript = JSON.parse(fs.readFileSync(branchScriptPath, 'utf8'));
  const bi = biliDanmaku.parseScriptBranches(branchScript);
  assert.strictEqual(bi.hasBranches, true, '100100102.json should be detected as branching');
  assert.strictEqual(bi.branches.length, 3, 'Expected 3 branches in 100100102.json');
  assert(bi.preIndices.length > 0 && bi.postIndices.length > 0, 'Expected non-empty preIndices and postIndices');

  const bSets = bi.branches.map(b => new Set(b.indices));
  const tls = biliDanmaku.buildBranchTimelines(branchScript, [cacheDir]);
  assert(tls.single.length === 3 && tls.replay && tls.all.totalSec > tls.single[0].totalSec, 'Branch timelines should build all/single/replay');

  // 4a. All-branches single video (pre + b1 + b2 + b3 + post)
  const midOf = (trList, idxSet) => {
    const t = trList.find(x => idxSet.has(x.step));
    return t ? ((t.start + t.end) / 2).toFixed(2) : '5.00';
  };
  const allXml = `<i xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
    <d p="${midOf(tls.all.tracks, bSets[0])},1,25,16777215,1700000000,0,a,1">ALL_B1</d>
    <d p="${midOf(tls.all.tracks, bSets[1])},1,25,16777215,1700000000,0,a,2">ALL_B2</d>
    <d p="${midOf(tls.all.tracks, bSets[2])},1,25,16777215,1700000000,0,a,3">ALL_B3</d>
  </i>`;
  const allRes = biliDanmaku.alignDanmakuForStory({
    key: 'produce_events/100100102.json', script: branchScript, cacheRoots: [cacheDir],
    bvid: 'BV1xx411c7mD', cid: 1, page: 1, duration: Math.round(tls.all.totalSec), xml: allXml
  });
  assert.strictEqual(allRes.sources[0].branchMode, 'all');
  assert(bSets[0].has(allRes.items.find(x => x.text === 'ALL_B1').step));
  assert(bSets[1].has(allRes.items.find(x => x.text === 'ALL_B2').step));
  assert(bSets[2].has(allRes.items.find(x => x.text === 'ALL_B3').step));

  // 4b. Single-branch video (only option 2): ZERO leakage into branch 1 or 3
  const b2Mid = midOf(tls.single[1].tracks, bSets[1]);
  const s2Xml = `<i>
    <d p="3.20,1,25,16777215,1700000000,0,a,1">SINGLE_PRE</d>
    <d p="${b2Mid},1,25,16777215,1700000000,0,a,2">SINGLE_B2</d>
  </i>`;
  const s2Res = biliDanmaku.alignDanmakuForStory({
    key: 'produce_events/100100102.json', script: branchScript, cacheRoots: [cacheDir],
    bvid: 'BV1xx411c7mD', cid: 2, page: 1, part: '选项2', duration: Math.round(tls.single[1].totalSec), xml: s2Xml
  });
  assert.strictEqual(s2Res.sources[0].branchMode, 'branch-2');
  assert(bSets[1].has(s2Res.items.find(x => x.text === 'SINGLE_B2').step), 'Branch 2 danmaku should land on branch 2');
  assert(!s2Res.items.some(x => bSets[0].has(x.step) || bSets[2].has(x.step)), 'Single-branch alignment must never leak into branch 1 or 3');

  // 4c. 3x Full-replay single video: common prefix deduped & all 3 branches populated
  const firstB3Start = tls.replay.tracks.findLast(x => bSets[2].has(x.step));
  const repXml = `<i>
    <d p="3.20,1,25,16777215,1700000000,0,a,1">REPLAY_PRE</d>
    <d p="${((firstB3Start.start + firstB3Start.end) / 2).toFixed(2)},1,25,16777215,1700000000,0,a,2">REPLAY_B3</d>
  </i>`;
  const repRes = biliDanmaku.alignDanmakuForStory({
    key: 'produce_events/100100102.json', script: branchScript, cacheRoots: [cacheDir],
    bvid: 'BV1xx411c7mD', cid: 3, page: 1, duration: Math.round(tls.replay.totalSec), xml: repXml
  });
  assert.strictEqual(repRes.sources[0].branchMode, 'replay');
  assert(bSets[2].has(repRes.items.find(x => x.text === 'REPLAY_B3').step));

  // 4d. Multi-P 3-branch split auto-merge (P1=选项1, P2=选项2, P3=选项3)
  const fakePages = [
    { cid: 101, part: '选项1', duration: Math.round(tls.single[0].totalSec) },
    { cid: 102, part: '选项2', duration: Math.round(tls.single[1].totalSec) },
    { cid: 103, part: '选项3', duration: Math.round(tls.single[2].totalSec) }
  ];
  const mappedPages = biliDanmaku.detectBranchPages(fakePages, branchScript, [cacheDir], 1);
  assert(mappedPages && mappedPages.length === 3, 'Expected detectBranchPages to map 3 branch pages');
  const mpRes = biliDanmaku.alignMultiPageBranches({
    key: 'produce_events/100100102.json',
    script: branchScript,
    cacheRoots: [cacheDir],
    bvid: 'BV1mp411c7mD',
    title: '真乃三分支测试',
    mappedPages,
    xmlByCid: {
      101: `<i><d p="3.20,1,25,16777215,1700000000,0,a,1">COMMON_HI</d><d p="${midOf(tls.single[0].tracks, bSets[0])},1,25,16777215,1700000000,0,a,2">MP_B1</d></i>`,
      102: `<i><d p="3.20,1,25,16777215,1700000000,0,a,3">COMMON_HI</d><d p="${midOf(tls.single[1].tracks, bSets[1])},1,25,16777215,1700000000,0,a,4">MP_B2</d></i>`,
      103: `<i><d p="${midOf(tls.single[2].tracks, bSets[2])},1,25,16777215,1700000000,0,a,5">MP_B3</d></i>`
    }
  });
  assert.strictEqual(mpRes.sources.length, 3, 'Merged multi-P payload should track all 3 branch pages');
  assert.strictEqual(mpRes.items.filter(x => x.text === 'COMMON_HI').length, 1, 'Common prefix danmaku across P1/P2 should deduplicate');
  assert(bSets[0].has(mpRes.items.find(x => x.text === 'MP_B1').step));
  assert(bSets[1].has(mpRes.items.find(x => x.text === 'MP_B2').step));
  assert(bSets[2].has(mpRes.items.find(x => x.text === 'MP_B3').step));
  console.log('PASS branch-aware danmaku alignment & multi-P 3-branch auto-merge:', {
    branches: bi.branches.length,
    allMode: allRes.sources[0].branchMode,
    singleMode: s2Res.sources[0].branchMode,
    replayMode: repRes.sources[0].branchMode,
    multiPageSources: mpRes.sources.length
  });

  // 5. Corrupt unsplit detection & single-P multi-episode refresh guard
  assert.strictEqual(
    biliDanmaku.isCorruptUnsplitPayload({ sources: [{ ratio: 0.2, confidence: 'low' }], items: [] }),
    true,
    'isCorruptUnsplitPayload should flag low-ratio unsplit source'
  );
  assert.strictEqual(
    biliDanmaku.isCorruptUnsplitPayload({ sources: [{ ratio: 0.993, confidence: 'high' }], items: [] }),
    false,
    'isCorruptUnsplitPayload should not flag healthy source'
  );
  const tmpGuardDir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'shiny-dm-guard-'));
  try {
    const guardKey = 'produce_events/202000402.json';
    const healthyItems = [{ step: 5, delayMs: 0, text: 'HEALTHY_2KOME', color: '#FFFFFF', mode: 1 }];
    biliDanmaku.writeStoryDanmaku(guardKey, tmpGuardDir, {
      version: 1,
      key: guardKey,
      updatedAt: new Date().toISOString(),
      sources: [{ bvid: 'BV1Ut4y117XJ', cid: 198479561, page: 1, duration: 1329, splitEpisodes: 5, ratio: 0.99, confidence: 'high', count: 1 }],
      items: healthyItems
    });
    const guardRes = await biliDanmaku.refreshStoryDanmaku({
      key: guardKey,
      catalog: [], // missing catalog -> must NOT fall back to unsplit 1329s alignment
      cacheRoots: [cacheDir],
      danmakuRoots: [],
      sourceMapFiles: [],
      userDanmakuDir: tmpGuardDir,
      force: true
    });
    assert.strictEqual(guardRes.payload.items.length, 1, 'refreshStoryDanmaku without catalog must not corrupt single-P multi-ep story');
    assert.strictEqual(guardRes.payload.items[0].text, 'HEALTHY_2KOME');
    console.log('PASS isCorruptUnsplitPayload & single-P multi-episode refresh guard');
  } finally {
    try { fs.rmSync(tmpGuardDir, { recursive: true, force: true }); } catch {}
  }

  // 6. Auto branch-order detection on BV1Ut4y117XJ (2->1->3) + explicit branchOrder override
  const toruKeys = [
    'produce_events/202000401.json',
    'produce_events/202000402.json',
    'produce_events/202000403.json',
    'produce_events/202000404.json',
    'produce_events/202000411.json'
  ];
  const toruEps = toruKeys.map(k => ({
    key: k,
    script: JSON.parse(fs.readFileSync(path.join(cacheDir, 'json', k), 'utf8'))
  }));
  const bvView = await biliDanmaku.fetchBiliView('BV1Ut4y117XJ');
  const bvXml = await biliDanmaku.fetchBiliDanmakuXml(bvView.pages[0].cid);
  const toruConcat = biliDanmaku.alignConcatenatedDanmaku({
    episodes: toruEps,
    cacheRoots: [cacheDir],
    dataRoots: [path.join(root, 'data')],
    bvid: 'BV1Ut4y117XJ',
    cid: bvView.pages[0].cid,
    page: 1,
    title: bvView.title,
    part: bvView.pages[0].part,
    duration: bvView.pages[0].duration,
    xml: bvXml
  });
  const ep1Payload = toruConcat.byKey.get('produce_events/202000401.json');
  assert.strictEqual(ep1Payload.sources[0].branchOrder, '2-1-3', 'Should auto-detect 2-1-3 branch recording order on BV1Ut4y117XJ');
  assert.strictEqual(ep1Payload.sources[0].branchOrderAuto, true);
  const dmImitate = ep1Payload.items.find(x => x.text.includes('你可以模仿我哦'));
  const dmShare = ep1Payload.items.find(x => x.text.includes('不光是我的这份'));
  assert(dmImitate && dmImitate.step >= 85 && dmImitate.step <= 104, `Expected 你可以模仿我哦 in Branch 2 (85..104), got ${dmImitate?.step}`);
  assert(dmShare && dmShare.step >= 59 && dmShare.step <= 75, `Expected 不光是我的这份 in Branch 1 (59..75), got ${dmShare?.step}`);

  const forced123 = biliDanmaku.alignDanmakuForStory({
    key: 'produce_events/100100102.json',
    script: branchScript,
    cacheRoots: [cacheDir],
    dataRoots: [path.join(root, 'data')],
    bvid: 'BV1xx411c7mD',
    cid: 1,
    page: 1,
    duration: Math.round(tls.all.totalSec),
    xml: allXml,
    branchMode: 'all',
    branchOrder: '2-1-3'
  });
  assert.strictEqual(forced123.sources[0].branchOrder, '2-1-3');
  assert.strictEqual(forced123.sources[0].branchOrderAuto, false);

  // Explicit branchOrder must also work in replay mode and when branchMode='auto' with short duration
  const replay123 = biliDanmaku.alignDanmakuForStory({
    key: 'produce_events/100100102.json',
    script: branchScript,
    cacheRoots: [cacheDir],
    dataRoots: [path.join(root, 'data')],
    bvid: 'BV1xx411c7mD',
    cid: 1,
    page: 1,
    duration: Math.round(tls.replay.totalSec),
    xml: allXml,
    branchMode: 'replay',
    branchOrder: '1-2-3'
  });
  const replay213 = biliDanmaku.alignDanmakuForStory({
    key: 'produce_events/100100102.json',
    script: branchScript,
    cacheRoots: [cacheDir],
    dataRoots: [path.join(root, 'data')],
    bvid: 'BV1xx411c7mD',
    cid: 1,
    page: 1,
    duration: Math.round(tls.replay.totalSec),
    xml: allXml,
    branchMode: 'replay',
    branchOrder: '2-1-3'
  });
  assert.strictEqual(replay213.sources[0].branchMode, 'replay');
  assert.strictEqual(replay213.sources[0].branchOrder, '2-1-3');
  assert.strictEqual(replay213.sources[0].branchOrderAuto, false);
  assert.notStrictEqual(
    JSON.stringify(replay123.items.map(x => x.step)),
    JSON.stringify(replay213.items.map(x => x.step)),
    'Replay mode with 2-1-3 should map danmaku to different steps than 1-2-3'
  );

  const autoShort213 = biliDanmaku.alignDanmakuForStory({
    key: 'produce_events/100100102.json',
    script: branchScript,
    cacheRoots: [cacheDir],
    dataRoots: [path.join(root, 'data')],
    bvid: 'BV1xx411c7mD',
    cid: 1,
    page: 1,
    duration: Math.round(tls.single[0].totalSec),
    xml: allXml,
    branchMode: 'auto',
    branchOrder: '2-1-3'
  });
  assert.strictEqual(autoShort213.sources[0].branchMode, 'all');
  assert.strictEqual(autoShort213.sources[0].branchOrder, '2-1-3');
  assert.strictEqual(autoShort213.sources[0].branchOrderAuto, false);
  console.log('PASS auto branch-order detection (BV1Ut4y117XJ -> 2-1-3) & explicit branchOrder override:', {
    detectedOrder: ep1Payload.sources[0].branchOrder,
    imitateStep: dmImitate.step,
    shareStep: dmShare.step
  });

  // 7. selectStoryDanmakuSource single-P concat split + sibling persistence + concatSegment override
  const tmpSplitDir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'shiny-dm-split-'));
  try {
    const catList = JSON.parse(fs.readFileSync(path.join(root, 'data', 'catalog.json'), 'utf8'));
    const catalogArr = Array.isArray(catList) ? catList : (catList.stories || []);
    const selSplit = await biliDanmaku.selectStoryDanmakuSource({
      key: 'produce_events/202000401.json',
      bvid: 'BV1Ut4y117XJ',
      mode: 'replace',
      branchMode: 'auto',
      save: true,
      catalog: catalogArr,
      cacheRoots: [cacheDir],
      dataRoots: [path.join(root, 'data')],
      danmakuRoots: [],
      userDanmakuDir: tmpSplitDir
    });
    assert.strictEqual(selSplit.splitEpisodes, 5);
    assert.strictEqual(selSplit.splitIndex, 1);
    const sib2 = biliDanmaku.readStoryDanmaku('produce_events/202000402.json', [tmpSplitDir]);
    assert(sib2 && sib2.items.length === 26, `Expected sibling 202000402 to be persisted with 26 items, got ${sib2?.items?.length}`);

    const seg2 = await biliDanmaku.selectStoryDanmakuSource({
      key: 'produce_events/202000401.json',
      bvid: 'BV1Ut4y117XJ',
      mode: 'replace',
      branchMode: 'auto',
      concatSegment: 2,
      save: false,
      catalog: catalogArr,
      cacheRoots: [cacheDir],
      dataRoots: [path.join(root, 'data')],
      danmakuRoots: []
    });
    assert.strictEqual(seg2.splitEpisodes, 5);
    assert.strictEqual(seg2.splitIndex, 2);

    const refreshed = await biliDanmaku.refreshStoryDanmaku({
      key: 'produce_events/202000401.json',
      catalog: catalogArr,
      cacheRoots: [cacheDir],
      dataRoots: [path.join(root, 'data')],
      danmakuRoots: [],
      sourceMapFiles: [path.join(tmpSplitDir, 'source-map.json')],
      userDanmakuDir: tmpSplitDir,
      force: true
    });
    assert.strictEqual(refreshed.payload.sources[0].splitEpisodes, 5);
    assert.strictEqual(refreshed.payload.sources[0].splitIndex, 1);

    const ep4 = await biliDanmaku.selectStoryDanmakuSource({
      key: 'produce_events/202000404.json',
      bvid: 'BV1Ut4y117XJ',
      mode: 'replace',
      branchMode: 'auto',
      save: false,
      catalog: catalogArr,
      cacheRoots: [cacheDir],
      dataRoots: [path.join(root, 'data')],
      danmakuRoots: []
    });
    assert(Number(ep4.sources[0].autoOffsetSec) < 0, `Expected negative autoOffsetSec on 4こめ, got ${ep4.sources[0].autoOffsetSec}`);
    const higuchiDm = ep4.items.find(x => String(x.text || '').includes('樋口好像发了什么过来'));
    assert(higuchiDm && higuchiDm.step >= 11 && higuchiDm.step <= 15, `Expected 樋口弹幕 near step 13, got ${higuchiDm?.step}`);
    console.log('PASS selectStoryDanmakuSource single-P concat split + sibling save + concatSegment override + refreshStoryDanmaku + autoOffsetSec:', {
      autoOffsetSec: ep4.sources[0].autoOffsetSec,
      higuchiStep: higuchiDm.step
    });
  } finally {
    try { fs.rmSync(tmpSplitDir, { recursive: true, force: true }); } catch {}
  }

  // 8. Zero Hangul & zero produce_events_* regression across catalog, guide-reference, navigation-order, material-metadata, card-media
  for (const rel of ['data/guide-reference.json', 'data/navigation-order.json', 'data/story-material-metadata.json']) {
    const rawStr = fs.readFileSync(path.join(root, rel), 'utf8');
    assert(!/[\uac00-\ud7af]/.test(rawStr), `Hangul found in ${rel}`);
  }
  for (const r of catalog) {
    for (const f of ['title', 'group', 'idol', 'originalTitle', 'originalGroup']) {
      assert(!/[\uac00-\ud7af]/.test(String(r[f] || '')), `Hangul found in catalog ${r.key}.${f}: ${r[f]}`);
    }
    assert(!/^produce_events_/i.test(String(r.title || '')), `Raw produce_events_* title in catalog ${r.key}: ${r.title}`);
    assert(!/^[a-z0-9]+_[a-z0-9_]+$/i.test(String(r.group || '')), `Raw underscore folder group in catalog ${r.key}: ${r.group}`);
    assert(String(r.group || '') !== '社区机翻 · 待核对标题', `Pending group left in catalog ${r.key}`);
    assert(!/^(剧情|活动剧情|培育剧情|特别剧情)\s+\d+/.test(String(r.title || '')), `Numeric placeholder title in catalog ${r.key}: ${r.title}`);
  }
  const voicePanelHtml = fs.readFileSync(path.join(root, 'public/story-voice-panel.html'), 'utf8');
  const voiceJs = fs.readFileSync(path.join(root, 'public/story-voice.js'), 'utf8');
  assert(voicePanelHtml.includes('id="ttsDeselectNarrator"'), 'story-voice-panel.html missing #ttsDeselectNarrator');
  assert(voiceJs.includes('#ttsDeselectNarrator'), 'story-voice.js missing #ttsDeselectNarrator handler');
  const dmLayerJs = fs.readFileSync(path.join(root, 'public/player/danmaku-layer.js'), 'utf8');
  assert(dmLayerJs.includes('isForwardAdvance') && dmLayerJs.includes('carryover'), 'danmaku-layer.js missing forward-advance carryover flush');
  const picnicGrps = new Set(catalog.filter(r => /picnic/i.test(r.group || '')).map(r => `${r.category}|${r.group}`));
  assert.strictEqual(picnicGrps.size, 1, `PiCNiC BASKET should be unified into 1 group, got ${[...picnicGrps].join(', ')}`);
  console.log('PASS zero Hangul & zero produce_events_* regression across catalog/guide/navigation/metadata');
}

main().catch(e => { console.error(e); process.exit(1); });
