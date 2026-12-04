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

  // 2. Verify all generated data/danmaku files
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
}

main().catch(e => { console.error(e); process.exit(1); });
