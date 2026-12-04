/* ═══════════════════════════════════════════════════════════════════════════
   Step-Anchored Bilibili Danmaku Engine for ShinyScenarioViewer
   - Anchors danmaku onto (step, delayMs) so manual clicks never spoil future lines
   - Cancels un-fired timers from prior step on fast click
   - Supports silent background refresh + on-demand BV import
   ═══════════════════════════════════════════════════════════════════════════ */
(() => {
  'use strict';

  const PREF_KEY = 'shiny.danmaku.settings';
  const MAX_POOL = 32;
  const DEFAULTS = {
    enabled: true,
    opacity: 0.85,
    area: 0.35,
    fontScale: 1,
    speed: 1,
    offsetMs: 0,
    maxOnScreen: 24,
    blockedWords: ''
  };

  function loadSettings() {
    try {
      return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(PREF_KEY) || '{}') };
    } catch {
      return { ...DEFAULTS };
    }
  }

  let settings = loadSettings();
  function saveSettings() {
    try { localStorage.setItem(PREF_KEY, JSON.stringify(settings)); } catch {}
  }

  let stageEl = null;
  let byStep = new Map();
  let sources = [];
  let totalCount = 0;
  let canRefresh = false;
  let isPaused = false;
  let pendingTimers = [];
  let activeNodes = new Set();
  let laneFreeAt = [];
  let topLaneFreeAt = [];
  const pool = [];
  let toolbarBtn = null;
  let standaloneBtn = null;
  let panelHost = null;
  let statusMsg = '';
  let candidates = [];
  let candLoadedForKey = '';
  let candLoading = false;
  let candQuery = '';
  const expandedPages = new Map();
  const selectedPageByBv = new Map();

  function ensureStage() {
    if (stageEl && stageEl.isConnected) return stageEl;
    stageEl = document.createElement('div');
    stageEl.id = 'danmakuStage';
    document.body.appendChild(stageEl);
    syncStageBounds();
    return stageEl;
  }

  function syncStageBounds() {
    if (!stageEl) return;
    const canvas = document.getElementById('ShinyColors');
    const r = canvas ? canvas.getBoundingClientRect() : { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
    const areaHeight = Math.max(80, Math.round(r.height * (Number(settings.area) || 0.35)));
    stageEl.style.left = `${Math.round(r.left)}px`;
    stageEl.style.top = `${Math.round(r.top)}px`;
    stageEl.style.width = `${Math.round(r.width)}px`;
    stageEl.style.height = `${areaHeight}px`;
    stageEl.style.opacity = String(settings.enabled ? settings.opacity : 0);
    stageEl.hidden = !settings.enabled;
  }

  function clearTimers() {
    for (const t of pendingTimers) clearTimeout(t.tid);
    pendingTimers = [];
  }

  function clearActiveNodes() {
    for (const node of [...activeNodes]) releaseNode(node);
    laneFreeAt = [];
    topLaneFreeAt = [];
  }

  function acquireNode() {
    if (pool.length) return pool.pop();
    if (activeNodes.size >= MAX_POOL) return null;
    const el = document.createElement('span');
    el.className = 'dm-item';
    return el;
  }

  function releaseNode(node) {
    if (!node) return;
    activeNodes.delete(node);
    node.className = 'dm-item';
    node.style.animationDuration = '';
    node.onanimationend = null;
    try { node.remove(); } catch {}
    if (pool.length < MAX_POOL) pool.push(node);
  }

  function getBlockedList() {
    return String(settings.blockedWords || '')
      .split(/[,，\n]+/)
      .map(s => s.trim().toLowerCase())
      .filter(Boolean);
  }

  function isBlocked(text) {
    const words = getBlockedList();
    if (!words.length) return false;
    const low = String(text || '').toLowerCase();
    return words.some(w => low.includes(w));
  }

  function pickLane(laneArr, count, now) {
    for (let i = 0; i < count; i++) {
      if ((laneArr[i] || 0) <= now) return i;
    }
    let best = 0;
    for (let i = 1; i < count; i++) {
      if ((laneArr[i] || 0) < (laneArr[best] || 0)) best = i;
    }
    return best;
  }

  function spawnDanmaku(item) {
    if (!settings.enabled || !item || !item.text) return;
    if (isBlocked(item.text)) return;
    if (activeNodes.size >= (Number(settings.maxOnScreen) || 24)) return;
    const stage = ensureStage();
    syncStageBounds();

    const node = acquireNode();
    if (!node) return;

    const stageW = stage.clientWidth || window.innerWidth;
    const stageH = stage.clientHeight || 200;
    const basePx = Math.max(13, Math.min(24, Math.round(stageW / 46)));
    const fontPx = Math.round(basePx * (Number(settings.fontScale) || 1));
    const laneH = Math.round(fontPx * 1.42);
    const laneCount = Math.max(2, Math.floor(stageH / laneH));
    const now = performance.now();

    node.textContent = item.text;
    node.style.fontSize = `${fontPx}px`;
    node.style.color = item.color || '#FFFFFF';

    const isStatic = item.mode === 4 || item.mode === 5;
    stage.appendChild(node);
    activeNodes.add(node);

    if (isStatic) {
      const lane = pickLane(topLaneFreeAt, Math.min(3, laneCount), now);
      topLaneFreeAt[lane] = now + 3800;
      node.style.top = `${lane * laneH + 4}px`;
      node.classList.add('is-static');
      node.style.animationDuration = '4s';
    } else {
      const textW = Math.max(40, node.offsetWidth || (item.text.length * fontPx));
      const baseDur = (6.8 / (Number(settings.speed) || 1));
      const durSec = Math.max(4.0, Math.min(11.0, baseDur + (textW / Math.max(300, stageW)) * 1.5));
      const lane = pickLane(laneFreeAt, laneCount, now);
      const enterTimeMs = (textW / (stageW + textW)) * durSec * 1000 + 350;
      laneFreeAt[lane] = now + enterTimeMs;
      node.style.top = `${lane * laneH + 4}px`;
      node.style.setProperty('--dm-start-x', `${stageW + 12}px`);
      node.style.setProperty('--dm-end-x', `${-(textW + 24)}px`);
      node.classList.add('is-scroll');
      node.style.animationDuration = `${durSec.toFixed(2)}s`;
    }

    node.onanimationend = () => releaseNode(node);
  }

  function scheduleStep(stepIndex) {
    clearTimers();
    if (!settings.enabled || !byStep.has(stepIndex)) return;
    const list = byStep.get(stepIndex);
    const now = performance.now();
    for (const item of list) {
      const wait = Math.max(0, Math.round((item.delayMs || 0) + (Number(settings.offsetMs) || 0)));
      const entry = {
        item,
        remainingMs: wait,
        startedAt: now,
        tid: 0
      };
      if (!isPaused) {
        entry.tid = setTimeout(() => {
          pendingTimers = pendingTimers.filter(x => x !== entry);
          spawnDanmaku(entry.item);
        }, wait);
      }
      pendingTimers.push(entry);
    }
  }

  function setPaused(paused) {
    isPaused = !!paused;
    ensureStage().classList.toggle('dm-paused', isPaused);
    const now = performance.now();
    if (isPaused) {
      for (const entry of pendingTimers) {
        clearTimeout(entry.tid);
        entry.tid = 0;
        entry.remainingMs = Math.max(0, entry.remainingMs - (now - entry.startedAt));
      }
    } else {
      for (const entry of [...pendingTimers]) {
        entry.startedAt = now;
        entry.tid = setTimeout(() => {
          pendingTimers = pendingTimers.filter(x => x !== entry);
          spawnDanmaku(entry.item);
        }, entry.remainingMs);
      }
    }
  }

  function ingestPayload(data) {
    if (!data) return;
    sources = Array.isArray(data.sources) ? data.sources : [];
    canRefresh = Boolean(data.canRefresh || sources.length);
    const items = Array.isArray(data.items) ? data.items : [];
    totalCount = items.length;
    byStep = new Map();
    for (const it of items) {
      const st = Number(it.step);
      if (!Number.isInteger(st)) continue;
      if (!byStep.has(st)) byStep.set(st, []);
      byStep.get(st).push(it);
    }
    updateTriggers();
    if (panelHost && !panelHost.hidden) renderPanel();
  }

  function updateTriggers() {
    const label = totalCount > 0 ? `💬 弹幕 ${totalCount}` : '💬 弹幕';
    if (toolbarBtn) toolbarBtn.textContent = label;
    if (standaloneBtn) standaloneBtn.textContent = label;
  }

  function mountTriggers() {
    let hostToolbar = null;
    try {
      hostToolbar = frameElement?.closest('dialog,section')?.querySelector('.toolbar')
        || parent.document.querySelector('#viewer .toolbar,#storyViewer .toolbar');
    } catch {}

    if (hostToolbar) {
      hostToolbar.querySelector('.dm-toolbar-btn')?.remove();
      const doc = hostToolbar.ownerDocument;
      toolbarBtn = doc.createElement('button');
      toolbarBtn.type = 'button';
      toolbarBtn.className = 'dm-toolbar-btn';
      toolbarBtn.title = '弹幕设置与 B站切片导入';
      toolbarBtn.onclick = openPanel;
      hostToolbar.append(toolbarBtn);
    }
    if (!standaloneBtn) {
      standaloneBtn = document.createElement('button');
      standaloneBtn.type = 'button';
      standaloneBtn.className = 'dm-standalone-trigger';
      standaloneBtn.onclick = openPanel;
      document.body.appendChild(standaloneBtn);
    }
    updateTriggers();
  }

  function ensurePanelHost() {
    if (panelHost && panelHost.isConnected) return panelHost;
    let targetDoc = document;
    try {
      if (parent && parent !== window && parent.document?.body) targetDoc = parent.document;
    } catch {}
    panelHost = targetDoc.createElement('div');
    panelHost.className = 'dm-panel-backdrop';
    panelHost.hidden = true;
    panelHost.addEventListener('click', (e) => {
      if (e.target === panelHost) closePanel();
    });
    if (targetDoc !== document && !targetDoc.querySelector('link[href="/player/danmaku-layer.css"]')) {
      const link = targetDoc.createElement('link');
      link.rel = 'stylesheet';
      link.href = '/player/danmaku-layer.css';
      targetDoc.head.appendChild(link);
    }
    targetDoc.body.appendChild(panelHost);
    return panelHost;
  }

  function openPanel() {
    const host = ensurePanelHost();
    host.hidden = false;
    renderPanel();
    const curKey = window.ScenarioBridge?.key || '';
    if (curKey && candLoadedForKey !== curKey && !candLoading) {
      loadCandidates('');
    }
  }

  function closePanel() {
    if (panelHost) panelHost.hidden = true;
  }

  function formatSec(sec) {
    const s = Math.max(0, Math.round(Number(sec) || 0));
    if (!s) return '';
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m}:${String(r).padStart(2, '0')}`;
  }

  async function loadCandidates(queryOverride) {
    const curKey = window.ScenarioBridge?.key || '';
    if (!curKey) return;
    candLoading = true;
    renderPanel();
    try {
      const q = queryOverride !== undefined ? String(queryOverride).trim() : '';
      const url = `/api/danmaku/candidates?key=${encodeURIComponent(curKey)}${q ? '&q=' + encodeURIComponent(q) : ''}`;
      const r = await fetch(url, { cache: 'no-store' });
      const j = await r.json();
      if (!j.ok) throw Error(j.error || '加载失败');
      candLoadedForKey = curKey;
      candidates = Array.isArray(j.candidates) ? j.candidates : [];
      if (!q && j.defaultQuery) candQuery = j.defaultQuery;
      else if (q) candQuery = q;
    } catch (e) {
      statusMsg = '搜索候选视频失败：' + (e.message || e);
    } finally {
      candLoading = false;
      if (panelHost && !panelHost.hidden) renderPanel();
    }
  }

  async function applyVideoSource(bvid, page, mode) {
    const curKey = window.ScenarioBridge?.key || '';
    if (!curKey || !bvid) return;
    statusMsg = mode === 'merge' ? `正在合并 ${bvid} 弹幕…` : `正在切换至 ${bvid} 并对齐时间轴…`;
    renderPanel();
    try {
      const r = await fetch('/api/danmaku/select', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: curKey, bvid, page: Number(page) || 0, mode: mode === 'merge' ? 'merge' : 'replace', save: true })
      });
      const j = await r.json();
      if (!j.ok) throw Error(j.error || '操作失败');
      ingestPayload({ ...j, canRefresh: true });
      const curStep = window.ScenarioBridge?.player?._trackManager?._current;
      if (Number.isInteger(curStep) && byStep.has(curStep)) scheduleStep(curStep);
      const activeBvs = new Set((j.sources || []).map(s => s.bvid));
      let matchedInCands = false;
      candidates = candidates.map(c => {
        const isAct = activeBvs.has(c.bvid);
        if (isAct) matchedInCands = true;
        return { ...c, active: isAct, origin: isAct && c.origin === 'search' ? 'active' : c.origin };
      });
      if (!matchedInCands && j.bvid) {
        candidates.unshift({
          bvid: j.bvid,
          title: j.title || j.bvid,
          author: j.author || '',
          danmaku: j.total || j.added || 0,
          duration: j.pages?.[j.selectedPage - 1]?.duration || 0,
          page: j.selectedPage || 1,
          origin: 'active',
          active: true
        });
      }
      if (Array.isArray(j.pages) && j.pages.length > 1) expandedPages.set(j.bvid, j.pages);
      if (j.selectedPage) selectedPageByBv.set(j.bvid, j.selectedPage);
      statusMsg = mode === 'merge'
        ? `已合并 ${j.bvid} P${j.selectedPage}（+${j.added} 条，共 ${j.total} 条）`
        : `已切换至 ${j.bvid} P${j.selectedPage}（共 ${j.total} 条弹幕）`;
    } catch (e) {
      statusMsg = '切换失败：' + (e.message || e);
    }
    if (panelHost && !panelHost.hidden) renderPanel();
  }

  function esc(s) {
    return String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function renderPanel() {
    const host = ensurePanelHost();
    const srcHtml = sources.length
      ? sources.map(s => `<div>来源：<a href="https://www.bilibili.com/video/${esc(s.bvid)}?p=${Number(s.page) || 1}" target="_blank" rel="noopener">${esc(s.bvid)} P${Number(s.page) || 1}</a> · ${esc(s.part || s.title || '')}（${s.count || 0} 条 · 匹配度 ${esc(s.confidence || 'ok')}）</div>`).join('')
      : '<div>暂无已关联弹幕，可在下方选择视频或粘贴 B站 BV 号导入。</div>';

    const originLabel = { active: '当前使用', guide: '攻略收录', search: 'B站搜索' };
    const candHtml = candLoading
      ? '<div class="dm-cand-empty">正在搜索候选 B站视频…</div>'
      : candidates.length
        ? candidates.map(c => {
            const pagesList = expandedPages.get(c.bvid);
            const curPage = selectedPageByBv.get(c.bvid) || c.page || 0;
            const metaParts = [];
            if (c.author) metaParts.push(`UP: ${esc(c.author)}`);
            if (c.danmaku > 0) metaParts.push(`💬 ${c.danmaku} 弹幕`);
            const durStr = c.durationText || formatSec(c.duration);
            if (durStr) metaParts.push(`⏱ ${esc(durStr)}`);
            const pageSelectHtml = Array.isArray(pagesList) && pagesList.length > 1
              ? `<select class="dm-page-select" data-bv-page="${esc(c.bvid)}">${pagesList.map(pg => `<option value="${pg.page}" ${Number(curPage) === pg.page ? 'selected' : ''}>P${pg.page} ${esc(pg.part || '')} (${formatSec(pg.duration)})</option>`).join('')}</select>`
              : '';
            return `
              <div class="dm-cand-card ${c.active ? 'is-active' : ''}">
                <div class="dm-cand-title-row">
                  <span class="dm-cand-badge is-${esc(c.origin)}">${originLabel[c.origin] || '候选'}</span>
                  <a class="dm-cand-title" href="https://www.bilibili.com/video/${esc(c.bvid)}" target="_blank" rel="noopener">${esc(c.title || c.bvid)}</a>
                </div>
                <div class="dm-cand-meta">${metaParts.join(' · ') || esc(c.bvid)}</div>
                ${pageSelectHtml}
                <div class="dm-cand-actions">
                  <button type="button" class="dm-chip-btn is-primary" data-dm-use="${esc(c.bvid)}">${c.active ? '重新对齐' : '使用此视频'}</button>
                  <button type="button" class="dm-chip-btn" data-dm-merge="${esc(c.bvid)}">+ 合并</button>
                  <button type="button" class="dm-chip-btn" data-dm-pages="${esc(c.bvid)}">选分P</button>
                </div>
              </div>
            `;
          }).join('')
        : '<div class="dm-cand-empty">未找到候选视频，可修改上方关键词重新搜索，或直接粘贴 BV 号。</div>';

    host.innerHTML = `
      <div class="dm-panel" role="dialog" aria-label="剧情弹幕设置">
        <div class="dm-panel-head">
          <h3>💬 剧情弹幕（共 ${totalCount} 条）</h3>
          <button type="button" class="dm-close-btn" id="dmCloseBtn">关闭</button>
        </div>
        <div class="dm-row">
          <label>弹幕开关</label>
          <div class="dm-btn-group">
            <button type="button" class="dm-chip-btn ${settings.enabled ? 'is-active' : ''}" data-dm-enable="1">开启</button>
            <button type="button" class="dm-chip-btn ${!settings.enabled ? 'is-active' : ''}" data-dm-enable="0">关闭</button>
          </div>
        </div>
        <div class="dm-row">
          <label>显示区域</label>
          <div class="dm-btn-group">
            <button type="button" class="dm-chip-btn ${settings.area === 0.25 ? 'is-active' : ''}" data-dm-area="0.25">顶部 25%</button>
            <button type="button" class="dm-chip-btn ${settings.area === 0.35 ? 'is-active' : ''}" data-dm-area="0.35">顶部 35%</button>
            <button type="button" class="dm-chip-btn ${settings.area === 0.5 ? 'is-active' : ''}" data-dm-area="0.5">半屏 50%</button>
          </div>
        </div>
        <div class="dm-row">
          <label>字号 / 速度</label>
          <div class="dm-btn-group">
            <button type="button" class="dm-chip-btn ${settings.fontScale === 0.85 ? 'is-active' : ''}" data-dm-font="0.85">小</button>
            <button type="button" class="dm-chip-btn ${settings.fontScale === 1 ? 'is-active' : ''}" data-dm-font="1">标准</button>
            <button type="button" class="dm-chip-btn ${settings.fontScale === 1.2 ? 'is-active' : ''}" data-dm-font="1.2">大</button>
            <button type="button" class="dm-chip-btn ${settings.speed === 0.8 ? 'is-active' : ''}" data-dm-spd="0.8">慢</button>
            <button type="button" class="dm-chip-btn ${settings.speed === 1 ? 'is-active' : ''}" data-dm-spd="1">常速</button>
            <button type="button" class="dm-chip-btn ${settings.speed === 1.3 ? 'is-active' : ''}" data-dm-spd="1.3">快</button>
          </div>
        </div>
        <div class="dm-row">
          <label>透明度 (${Math.round(settings.opacity * 100)}%)</label>
          <input type="range" id="dmOpacityRange" min="0.2" max="1" step="0.05" value="${settings.opacity}">
        </div>
        <div class="dm-row">
          <label>时间微调 (${(settings.offsetMs / 1000).toFixed(1)}s)</label>
          <div class="dm-btn-group">
            <button type="button" class="dm-chip-btn" id="dmOffsetSub">-0.5s</button>
            <button type="button" class="dm-chip-btn" id="dmOffsetZero">归零</button>
            <button type="button" class="dm-chip-btn" id="dmOffsetAdd">+0.5s</button>
          </div>
        </div>
        <div class="dm-row">
          <label>屏蔽词（逗号分隔）</label>
          <input type="text" id="dmBlockInput" value="${esc(settings.blockedWords)}" placeholder="剧透, 刷屏词">
        </div>
        <div class="dm-sources">
          ${srcHtml}
          ${canRefresh ? '<div style="margin-top:6px;"><button type="button" class="dm-chip-btn" id="dmRefreshBtn">🔄 立即检查 B站新弹幕</button></div>' : ''}
        </div>
        <div class="dm-picker">
          <div class="dm-picker-head">🎬 选择视频弹幕来源</div>
          <div class="dm-search-row">
            <input type="text" id="dmSearchInput" value="${esc(candQuery)}" placeholder="搜索 B站剧情视频（如：闪耀色彩 浅仓透 WING）">
            <button type="button" id="dmSearchBtn">搜 B站</button>
          </div>
          <div class="dm-cand-list">${candHtml}</div>
        </div>
        <div class="dm-import-box">
          <input type="text" id="dmBvInput" placeholder="手动粘贴 BV 号或链接（可带 ?p=2）">
          <button type="button" id="dmImportReplaceBtn">替换</button>
          <button type="button" class="is-secondary" id="dmImportMergeBtn">+ 合并</button>
        </div>
        <div class="dm-status" id="dmStatusMsg">${esc(statusMsg)}</div>
      </div>
    `;

    host.querySelector('#dmCloseBtn').onclick = closePanel;
    host.querySelectorAll('[data-dm-enable]').forEach(b => b.onclick = () => {
      settings.enabled = b.dataset.dmEnable === '1';
      saveSettings();
      syncStageBounds();
      if (!settings.enabled) { clearTimers(); clearActiveNodes(); }
      renderPanel();
    });
    host.querySelectorAll('[data-dm-area]').forEach(b => b.onclick = () => {
      settings.area = Number(b.dataset.dmArea);
      saveSettings();
      syncStageBounds();
      renderPanel();
    });
    host.querySelectorAll('[data-dm-font]').forEach(b => b.onclick = () => {
      settings.fontScale = Number(b.dataset.dmFont);
      saveSettings();
      renderPanel();
    });
    host.querySelectorAll('[data-dm-spd]').forEach(b => b.onclick = () => {
      settings.speed = Number(b.dataset.dmSpd);
      saveSettings();
      renderPanel();
    });
    host.querySelector('#dmOpacityRange').oninput = (e) => {
      settings.opacity = Number(e.target.value);
      saveSettings();
      syncStageBounds();
    };
    host.querySelector('#dmOffsetSub').onclick = () => { settings.offsetMs = Math.max(-5000, settings.offsetMs - 500); saveSettings(); renderPanel(); };
    host.querySelector('#dmOffsetZero').onclick = () => { settings.offsetMs = 0; saveSettings(); renderPanel(); };
    host.querySelector('#dmOffsetAdd').onclick = () => { settings.offsetMs = Math.min(5000, settings.offsetMs + 500); saveSettings(); renderPanel(); };
    host.querySelector('#dmBlockInput').onchange = (e) => { settings.blockedWords = e.target.value; saveSettings(); };

    const refBtn = host.querySelector('#dmRefreshBtn');
    if (refBtn) {
      refBtn.onclick = async () => {
        statusMsg = '正在检查 B站最新弹幕…';
        renderPanel();
        try {
          const r = await fetch('/api/danmaku/refresh', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ key: window.ScenarioBridge?.key, force: true })
          });
          const j = await r.json();
          if (!j.ok) throw Error(j.error || '检查失败');
          ingestPayload({ ...j, canRefresh: true });
          statusMsg = j.added > 0 ? `已更新 ${j.added} 条新弹幕（共 ${j.total} 条）` : `已是最新（共 ${j.total} 条弹幕）`;
        } catch (e) {
          statusMsg = '检查失败：' + (e.message || e);
        }
        renderPanel();
      };
    }

    const searchInput = host.querySelector('#dmSearchInput');
    host.querySelector('#dmSearchBtn').onclick = () => loadCandidates(searchInput.value);
    searchInput.onkeydown = (e) => { if (e.key === 'Enter') loadCandidates(searchInput.value); };

    host.querySelectorAll('[data-bv-page]').forEach(sel => {
      sel.onchange = () => selectedPageByBv.set(sel.dataset.bvPage, Number(sel.value) || 0);
    });
    host.querySelectorAll('[data-dm-use]').forEach(b => {
      b.onclick = () => {
        const bv = b.dataset.dmUse;
        applyVideoSource(bv, selectedPageByBv.get(bv) || 0, 'replace');
      };
    });
    host.querySelectorAll('[data-dm-merge]').forEach(b => {
      b.onclick = () => {
        const bv = b.dataset.dmMerge;
        applyVideoSource(bv, selectedPageByBv.get(bv) || 0, 'merge');
      };
    });
    host.querySelectorAll('[data-dm-pages]').forEach(b => {
      b.onclick = async () => {
        const bv = b.dataset.dmPages;
        if (expandedPages.has(bv)) {
          expandedPages.delete(bv);
          renderPanel();
          return;
        }
        statusMsg = `正在读取 ${bv} 分 P 列表…`;
        renderPanel();
        try {
          const r = await fetch('/api/danmaku/view?bvid=' + encodeURIComponent(bv), { cache: 'no-store' });
          const j = await r.json();
          if (!j.ok) throw Error(j.error || '读取失败');
          expandedPages.set(bv, j.pages || []);
          statusMsg = j.pages?.length > 1 ? `${bv} 共有 ${j.pages.length} 个分 P` : `${bv} 为单 P 视频`;
        } catch (e) {
          statusMsg = '读取分 P 失败：' + (e.message || e);
        }
        renderPanel();
      };
    });

    const bvInput = host.querySelector('#dmBvInput');
    host.querySelector('#dmImportReplaceBtn').onclick = () => {
      const val = bvInput.value.trim();
      if (val) applyVideoSource(val, 0, 'replace');
    };
    host.querySelector('#dmImportMergeBtn').onclick = () => {
      const val = bvInput.value.trim();
      if (val) applyVideoSource(val, 0, 'merge');
    };
  }

  async function initDanmaku() {
    const key = window.ScenarioBridge?.key;
    if (!key) return;
    ensureStage();
    mountTriggers();
    try {
      const res = await fetch('/api/danmaku?key=' + encodeURIComponent(key) + '&refresh=1', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        ingestPayload(data);
        if (data.canRefresh || data.resolving) {
          for (const waitMs of [2500, 6000]) {
            setTimeout(async () => {
              try {
                const r2 = await fetch('/api/danmaku?key=' + encodeURIComponent(key), { cache: 'no-store' });
                if (r2.ok) {
                  const d2 = await r2.json();
                  if ((d2.items?.length || 0) > totalCount || (d2.sources?.length || 0) > sources.length) {
                    ingestPayload(d2);
                    const curStep = window.ScenarioBridge?.player?._trackManager?._current;
                    if (Number.isInteger(curStep) && byStep.has(curStep)) scheduleStep(curStep);
                  }
                }
              } catch {}
            }, waitMs);
          }
        }
      }
    } catch {}
  }

  window.addEventListener('scenario-track-play', (e) => {
    const idx = e.detail?.index;
    if (Number.isInteger(idx)) scheduleStep(idx);
  });
  window.addEventListener('scenario-pause', (e) => setPaused(Boolean(e.detail?.paused)));
  window.addEventListener('scenario-jump', () => { clearTimers(); clearActiveNodes(); });
  window.addEventListener('scenario-end', () => { clearTimers(); });
  window.addEventListener('resize', syncStageBounds);
  window.addEventListener('pagehide', () => {
    clearTimers();
    clearActiveNodes();
    toolbarBtn?.remove();
    panelHost?.remove();
  }, { once: true });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initDanmaku);
  } else {
    initDanmaku();
  }
})();
