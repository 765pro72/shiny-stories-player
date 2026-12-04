/* ═══════════════════════════════════════════════════════════════════════════
   Extract Bilibili Story Links from Tencent Docs SmartDoc (Read-Only Public View)
   Uses a lightweight preload fetch/XHR hook (no CDP debugger) to capture
   /api/smartdoc/get/pagechunk JSON responses and expand collapsed sections.
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const electron = require('electron');

if (!electron.app) {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const r = spawnSync(electron, [__filename, ...process.argv.slice(2)], { stdio: 'inherit', env });
  process.exit(r.status ?? 1);
}

const { app, BrowserWindow, ipcMain } = electron;
const root = path.resolve(__dirname, '..');
const DOC_URL = 'https://docs.qq.com/aio/DTHRnREJ1TWdHWE9D?u=777ef4a964fe4fd3b581c97544ff5009&nlc=1&p=9S9oZPjo8YBo5YlyCHU8Kw';
const OUT_FILE = path.join(root, 'data', 'bili-guide-links.json');

app.on('window-all-closed', () => {});

function collectStrings(node, outLinks, outPlain) {
  if (typeof node === 'string') {
    if (/^https?:\/\/[^"\\\s]*(?:bilibili\.com|b23\.tv)/i.test(node)) {
      outLinks.push({ url: node.trim(), text: '' });
    } else if (!/^https?:\/\//i.test(node)) {
      outPlain.push(node);
    }
    return;
  }
  if (!Array.isArray(node)) {
    if (node && typeof node === 'object') {
      for (const v of Object.values(node)) collectStrings(v, outLinks, outPlain);
    }
    return;
  }
  if (node[0] === 't' && Array.isArray(node[1]) && node[1].length >= 2 && typeof node[1][0] === 'string' && /^https?:\/\//i.test(node[1][0])) {
    const url = node[1][0].trim();
    const txt = String(node[1][1] || '').trim();
    if (/bilibili\.com|b23\.tv/i.test(url)) outLinks.push({ url, text: txt });
    if (txt) outPlain.push(txt);
    return;
  }
  for (let i = 0; i < node.length; i++) {
    // Skip short 1-2 char SmartDoc op/style tags at index 0
    if (i === 0 && typeof node[0] === 'string' && node[0].length <= 3 && !/[\u4e00-\u9fff\u3040-\u30ff]/.test(node[0])) continue;
    collectStrings(node[i], outLinks, outPlain);
  }
}

function parseBlocksMap(allBlocks) {
  const parentOf = new Map();
  const blockText = new Map();
  const blockLinks = new Map();
  let emptySamples = [];

  for (const [id, val] of allBlocks.entries()) {
    const props = val?.props || val || {};
    const parentId = val?.parent_id || val?.parentId || props?.parent_id;
    if (parentId) parentOf.set(String(id), String(parentId));
    const children = props.children || val?.children || [];
    if (Array.isArray(children)) {
      for (const cid of children) parentOf.set(String(cid), id);
    }
    const links = [];
    const plain = [];
    if (props.title !== undefined) {
      collectStrings(props.title, links, plain);
    } else {
      collectStrings(props, links, plain);
    }
    const rawStr = JSON.stringify(props);
    const urlMatches = rawStr.match(/https?:\/\/[^"\\\s]*(?:bilibili\.com|b23\.tv)[^"\\\s]*/g) || [];
    const knownUrls = new Set(links.map(l => l.url));
    const fullText = plain.join('').replace(/\s+/g, ' ').trim();
    for (const u of urlMatches) {
      if (!knownUrls.has(u)) {
        links.push({ url: u, text: fullText });
        knownUrls.add(u);
      }
    }
    if (links.length && !fullText && emptySamples.length < 3) {
      emptySamples.push({ id, val });
    }
    blockText.set(id, fullText);
    if (links.length) blockLinks.set(id, { fullText, links });
  }
  if (emptySamples.length) {
    console.log('Sample blocks with empty text:', JSON.stringify(emptySamples).slice(0, 600));
  }

  function findSectionPath(id) {
    const ancestors = [];
    let cur = parentOf.get(id);
    const seen = new Set([id]);
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      const t = blockText.get(cur);
      if (t && t.length <= 60) ancestors.unshift(t);
      cur = parentOf.get(cur);
    }
    return ancestors.slice(0, 4).join(' / ');
  }

  const results = [];
  const dedup = new Set();
  for (const [id, info] of blockLinks.entries()) {
    const section = findSectionPath(id);
    for (const lk of info.links) {
      if (!/bilibili\.com|b23\.tv/i.test(lk.url)) continue;
      const text = lk.text || info.fullText || '';
      const dk = `${lk.url}|${text}`;
      if (dedup.has(dk)) continue;
      dedup.add(dk);
      results.push({ section, text, url: lk.url, lineText: info.fullText });
    }
  }
  return results;
}

app.whenReady().then(async () => {
  const timer = setTimeout(() => {
    console.error('Extract timeout');
    app.exit(1);
  }, 150000);

  const allBlocks = new Map();
  let chunkCount = 0;

  ipcMain.on('smartdoc-chunk', (_ev, { url, body }) => {
    try {
      const json = JSON.parse(body);
      const blocks = json?.result?.records?.block || json?.data?.records?.block || {};
      const keys = Object.keys(blocks);
      if (keys.length) {
        chunkCount++;
        for (const k of keys) {
          const val = blocks[k]?.value || blocks[k];
          if (val) allBlocks.set(k, val);
        }
        console.log(`Captured chunk #${chunkCount}: +${keys.length} blocks (total ${allBlocks.size})`);
      }
    } catch {}
  });

  const win = new BrowserWindow({
    show: false,
    width: 1400,
    height: 900,
    webPreferences: {
      preload: path.join(__dirname, 'tencent-doc-preload.cjs'),
      contextIsolation: false,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  });

  console.log('Loading Tencent Doc...');
  win.loadURL(DOC_URL).catch(() => {});
  await new Promise(resolve => {
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    win.webContents.once('did-finish-load', () => setTimeout(finish, 4500));
    setTimeout(finish, 14000);
  });

  const expandScript = `
    (async () => {
      const sleep = ms => new Promise(r => setTimeout(r, ms));
      const clicked = new Set();
      for (let pass = 0; pass < 4; pass++) {
        const toggles = [...document.querySelectorAll('[data-block-id] svg, .toggle-icon, [class*="toggle"], [aria-expanded="false"]')];
        let count = 0;
        for (const el of toggles) {
          const row = el.closest('[data-block-id]') || el.parentElement;
          const txt = (row?.innerText || '').trim();
          const key = (row?.dataset?.blockId || txt.slice(0, 30));
          if (!key || clicked.has(key)) continue;
          if (/illumination|Antica|CLIMAX|ALSTROEMERIA|Straylight|noctchill|SHHis|CoMETIK|组合活动|REFRAC7IONS|283PRODUCTION|越境|联动|时序|培育|P卡|S卡/i.test(txt)) {
            clicked.add(key);
            try { el.click(); count++; } catch {}
            await sleep(60);
          }
        }
        window.scrollBy(0, 700);
        await sleep(700);
        if (count === 0 && pass >= 1) break;
      }
      return { clicked: clicked.size, domLinks: document.querySelectorAll('[data-type="text-link"]').length };
    })();
  `;
  try {
    const info = await win.webContents.executeJavaScript(expandScript);
    console.log('Expanded:', info);
  } catch (e) {
    console.warn('Expand warning:', e.message);
  }
  await new Promise(r => setTimeout(r, 3000));

  const links = parseBlocksMap(allBlocks);
  const bySection = {};
  for (const l of links) {
    const top = l.section.split(' / ')[0] || '未分类';
    bySection[top] = (bySection[top] || 0) + 1;
  }

  const out = {
    extractedAt: new Date().toISOString(),
    docUrl: DOC_URL,
    totalBlocks: allBlocks.size,
    totalLinks: links.length,
    bySection,
    links
  };
  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE, JSON.stringify(out, null, 2), 'utf8');
  console.log('Saved', OUT_FILE, 'totalBlocks:', allBlocks.size, 'totalLinks:', links.length, 'bySection:', bySection);

  clearTimeout(timer);
  win.destroy();
  app.exit(0);
}).catch(e => {
  console.error(e);
  app.exit(1);
});
