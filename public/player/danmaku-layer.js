/* ═══════════════════════════════════════════════════════════════════════════
   Step-Anchored Bilibili Danmaku Engine for ShinyScenarioViewer
   - Anchors danmaku onto (step, delayMs) so manual clicks never spoil future lines
   - Cancels un-fired timers from prior step on fast click
   - Compact Bilibili-style Top-Layer <dialog> popover (zero backdrop-filter)
   ═══════════════════════════════════════════════════════════════════════════ */
(() => {
  'use strict';

  const PREF_KEY = 'shiny.danmaku.settings';
  const MAX_POOL = 36;
  const SPEED_STEPS = [0.6, 0.8, 1.0, 1.25, 1.55];
  const SPEED_LABELS = ['极慢', '较慢', '适中', '较快', '极快'];
  const AREA_STEPS = [0.25, 0.5, 0.75, 1.0];
  const DEFAULTS = {
    enabled: true,
    opacity: 0.85,
    area: 0.5,
    fontScale: 1,
    speed: 1,
    offsetMs: 0,
    maxOnScreen: 24,
    blockedWords: '',
    blockScroll: false,
    blockTop: false,
    blockBottom: false,
    blockColor: false,
    scaleWithScreen: true,
    protectSubtitle: true,
    antiOverlap: true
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
  let allItems = [];
  let byStep = new Map();
  let sources = [];
  let totalCount = 0;
  let canRefresh = false;
  let isResolving = false;
  let destroyed = false;
  let isPaused = false;
  let lastDialogueStep = -1;
  let lastScheduledStep = -1;
  let stepToDialogueMap = new Map();
  let orderedDialogueSteps = [];
  let stepOffset = 0;
  let stageResizeObserver = null;
  let pendingTimers = [];
  let activeNodes = new Set();
  let laneFreeAt = [];
  let topLaneFreeAt = [];
  let bottomLaneFreeAt = [];
  const pool = [];
  let toolbarGroup = null;
  let toolbarToggleBtn = null;
  let toolbarBtn = null;
  let fsBtn = null;
  let standaloneBtn = null;
  let panelHost = null;
  let activeTab = 'settings'; // 'settings' | 'list' | 'sources'
  let listQuery = '';
  let listLimit = 250;
  let selectedBranchMode = 'auto';
  let statusMsg = '';
  let candidates = [];
  let candLoadedForKey = '';
  let candLoading = false;
  let candQuery = '';
  const expandedPages = new Map();
  const loadingPagesBv = new Set();
  const selectedPageByBv = new Map();

  function getTargetDoc() {
    try {
      if (parent && parent !== window && parent.document?.body) return parent.document;
    } catch {}
    return document;
  }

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
    const rawArea = Number(settings.area) || 0.5;
    const effectiveArea = settings.protectSubtitle ? Math.min(rawArea, 0.72) : rawArea;
    const areaHeight = Math.max(80, Math.round(r.height * effectiveArea));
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
    bottomLaneFreeAt = [];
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
    if (node._cleanTid) {
      clearTimeout(node._cleanTid);
      node._cleanTid = 0;
    }
    activeNodes.delete(node);
    node.className = 'dm-item';
    node.style.top = '';
    node.style.bottom = '';
    node.style.animationDuration = '';
    node.onanimationend = null;
    try { node.remove(); } catch {}
    if (pool.length < MAX_POOL) pool.push(node);
  }

  function getBlockedList() {
    return String(settings.blockedWords || '')
      .split(/[,，\n]+/)
      .map(s => s.trim())
      .filter(Boolean);
  }

  function isBlocked(text) {
    const words = getBlockedList();
    if (!words.length) return false;
    const low = String(text || '').toLowerCase();
    return words.some(w => low.includes(w.toLowerCase()));
  }

  function isTypeBlocked(item) {
    const m = Number(item.mode) || 1;
    if (m === 5 && settings.blockTop) return true;
    if (m === 4 && settings.blockBottom) return true;
    if (m !== 4 && m !== 5 && settings.blockScroll) return true;
    if (settings.blockColor) {
      const c = String(item.color || '#ffffff').trim().toLowerCase();
      if (c && c !== '#fff' && c !== '#ffffff' && c !== 'white') return true;
    }
    return false;
  }

  function pickLane(laneArr, count, now, allowOverlap) {
    for (let i = 0; i < count; i++) {
      if ((laneArr[i] || 0) <= now) return i;
    }
    if (!allowOverlap) return -1;
    let best = 0;
    for (let i = 1; i < count; i++) {
      if ((laneArr[i] || 0) < (laneArr[best] || 0)) best = i;
    }
    return best;
  }

  function spawnDanmaku(item, { forceBurst = false } = {}) {
    if (!settings.enabled || !item || !item.text) return;
    if (isTypeBlocked(item) || isBlocked(item.text)) return;
    const cap = forceBurst ? Math.max(Number(settings.maxOnScreen) || 24, 36) : (Number(settings.maxOnScreen) || 24);
    if (activeNodes.size >= cap) return;
    const stage = ensureStage();
    syncStageBounds();

    const stageW = stage.clientWidth || window.innerWidth;
    const stageH = stage.clientHeight || 200;
    const basePx = settings.scaleWithScreen !== false
      ? Math.max(13, Math.min(24, Math.round(stageW / 46)))
      : 20;
    const fontPx = Math.max(10, Math.round(basePx * (Number(settings.fontScale) || 1)));
    const laneH = Math.round(fontPx * 1.42);
    const laneCount = Math.max(2, Math.floor(stageH / laneH));
    const now = performance.now();
    const allowOverlap = forceBurst || settings.antiOverlap === false;

    const mode = Number(item.mode) || 1;
    let chosenLane = -1;
    if (mode === 5) {
      chosenLane = pickLane(topLaneFreeAt, Math.min(4, laneCount), now, allowOverlap);
    } else if (mode === 4) {
      chosenLane = pickLane(bottomLaneFreeAt, Math.min(4, laneCount), now, allowOverlap);
    } else {
      chosenLane = pickLane(laneFreeAt, laneCount, now, allowOverlap);
    }
    if (chosenLane < 0) return;

    const node = acquireNode();
    if (!node) return;

    node.textContent = item.text;
    node.style.fontSize = `${fontPx}px`;
    node.style.color = item.color || '#FFFFFF';

    stage.appendChild(node);
    activeNodes.add(node);

    let durSec = 4;
    if (mode === 5) {
      topLaneFreeAt[chosenLane] = now + 3800;
      node.style.top = `${chosenLane * laneH + 4}px`;
      node.style.bottom = '';
      node.classList.add('is-static');
      node.style.animationDuration = '4s';
    } else if (mode === 4) {
      bottomLaneFreeAt[chosenLane] = now + 3800;
      node.style.top = '';
      node.style.bottom = `${chosenLane * laneH + 6}px`;
      node.classList.add('is-static');
      node.style.animationDuration = '4s';
    } else {
      const textW = Math.max(40, node.offsetWidth || (item.text.length * fontPx));
      const baseDur = (6.8 / (Number(settings.speed) || 1));
      durSec = Math.max(3.4, Math.min(12.5, baseDur + (textW / Math.max(300, stageW)) * 1.5));
      const enterTimeMs = (textW / (stageW + textW)) * durSec * 1000 + 350;
      laneFreeAt[chosenLane] = now + enterTimeMs;
      node.style.top = `${chosenLane * laneH + 4}px`;
      node.style.bottom = '';
      node.style.setProperty('--dm-start-x', `${stageW + 12}px`);
      node.style.setProperty('--dm-end-x', `${-(textW + 24)}px`);
      node.classList.add('is-scroll');
      node.style.animationDuration = `${durSec.toFixed(2)}s`;
    }

    node.onanimationend = () => releaseNode(node);
    node._cleanTid = setTimeout(() => {
      if (activeNodes.has(node)) releaseNode(node);
    }, Math.round((durSec + 1.5) * 1000));
  }

  function getStepOffsetKey() {
    const k = window.ScenarioBridge?.key || '';
    return k ? `shiny.danmaku.stepOffset.${k}` : '';
  }

  function loadStepOffset() {
    const k = getStepOffsetKey();
    if (!k) return 0;
    try {
      const v = Number(localStorage.getItem(k) || 0);
      return Number.isFinite(v) ? Math.max(-20, Math.min(20, Math.round(v))) : 0;
    } catch {
      return 0;
    }
  }

  function setStepOffset(nextVal) {
    stepOffset = Math.max(-20, Math.min(20, Math.round(Number(nextVal) || 0)));
    const k = getStepOffsetKey();
    if (k) {
      try {
        if (stepOffset === 0) localStorage.removeItem(k);
        else localStorage.setItem(k, String(stepOffset));
      } catch {}
    }
    rebuildByStep();
    const curStep = getCurrentActiveStep();
    if (curStep >= 0) scheduleStep(curStep);
    if (isPanelOpen()) renderPanel();
  }

  function buildStepToDialogueMap() {
    const rawArr = window.ScenarioBridge?.raw;
    const trArr = window.ScenarioBridge?.tracks;
    const arr = (Array.isArray(rawArr) && rawArr.length) ? rawArr : (Array.isArray(trArr) ? trArr : []);
    const map = new Map();
    const ordered = [];
    let dlg = 0;
    for (let i = 0; i < arr.length; i++) {
      if (arr[i] && arr[i].text) {
        dlg++;
        map.set(i, dlg);
        ordered.push(i);
      }
    }
    stepToDialogueMap = map;
    orderedDialogueSteps = ordered;
  }

  function applyStepOffsetToStep(rawStep) {
    const st = Number(rawStep);
    if (!Number.isInteger(st) || !stepOffset || !orderedDialogueSteps.length) return st;
    let pos = orderedDialogueSteps.findIndex(x => x >= st);
    if (pos < 0) pos = orderedDialogueSteps.length - 1;
    const shifted = Math.max(0, Math.min(orderedDialogueSteps.length - 1, pos + stepOffset));
    return orderedDialogueSteps[shifted];
  }

  function rebuildByStep() {
    if (!orderedDialogueSteps.length) buildStepToDialogueMap();
    const map = new Map();
    for (const it of allItems) {
      const rawSt = Number(it.step);
      if (!Number.isInteger(rawSt)) continue;
      const st = applyStepOffsetToStep(rawSt);
      if (!map.has(st)) map.set(st, []);
      map.get(st).push(it);
    }
    byStep = map;
  }

  function getCurrentActiveStep() {
    if (lastDialogueStep >= 0) return lastDialogueStep;
    const cur = window.ScenarioBridge?.player?._trackManager?._current;
    return Number.isInteger(cur) ? cur : -1;
  }

  function scheduleStep(stepIndex) {
    const prevScheduled = lastScheduledStep;
    const isForwardAdvance = prevScheduled >= 0 && stepIndex > prevScheduled && (stepIndex - prevScheduled) <= 8;
    const carryover = [];
    if (isForwardAdvance && settings.enabled && !isPaused) {
      for (const e of pendingTimers) carryover.push(e.item);
      for (let s = prevScheduled + 1; s < stepIndex; s++) {
        if (byStep.has(s)) {
          for (const item of byStep.get(s)) carryover.push(item);
        }
      }
    }
    lastScheduledStep = stepIndex;
    clearTimers();
    if (carryover.length) {
      carryover.forEach((item, idx) => {
        if (idx < 6 || carryover.length <= 6) {
          spawnDanmaku(item, { forceBurst: true });
        } else {
          const jitter = Math.min(180, (idx - 5) * 24);
          const entry = { item, remainingMs: jitter, startedAt: performance.now(), tid: 0 };
          entry.tid = setTimeout(() => {
            pendingTimers = pendingTimers.filter(x => x !== entry);
            spawnDanmaku(entry.item, { forceBurst: true });
          }, jitter);
          pendingTimers.push(entry);
        }
      });
    }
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
    const next = Boolean(paused);
    if (next === isPaused) return;
    isPaused = next;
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

  function toggleEnabled(forceVal) {
    settings.enabled = forceVal !== undefined ? !!forceVal : !settings.enabled;
    saveSettings();
    syncStageBounds();
    if (!settings.enabled) {
      clearTimers();
      clearActiveNodes();
    } else {
      const curStep = getCurrentActiveStep();
      if (curStep >= 0 && byStep.has(curStep)) scheduleStep(curStep);
    }
    updateTriggers();
  }

  function ingestPayload(data) {
    if (!data) return;
    stepOffset = loadStepOffset();
    sources = Array.isArray(data.sources) ? data.sources : [];
    canRefresh = Boolean(data.canRefresh || sources.length);
    isResolving = Boolean(data.resolving);
    const items = Array.isArray(data.items) ? data.items : [];
    allItems = items.slice().sort((a, b) => (Number(a.step) - Number(b.step)) || ((a.delayMs || 0) - (b.delayMs || 0)));
    totalCount = items.length;
    rebuildByStep();
    updateTriggers();
    if (isPanelOpen()) renderPanel();
  }

  function updateTriggers() {
    if (toolbarToggleBtn) {
      toolbarToggleBtn.textContent = settings.enabled ? '弹 开' : '弹 关';
      toolbarToggleBtn.classList.toggle('is-on', !!settings.enabled);
      toolbarToggleBtn.setAttribute('aria-pressed', String(!!settings.enabled));
    }
    const label = totalCount > 0 ? `⚙ 弹幕 ${totalCount}` : (isResolving ? '⚙ 弹幕…' : '⚙ 弹幕');
    if (toolbarBtn) toolbarBtn.textContent = label;
    if (fsBtn) fsBtn.textContent = totalCount > 0 ? `💬 弹幕 ${totalCount}` : (isResolving ? '💬 弹幕…' : '💬 弹幕');
    if (standaloneBtn) standaloneBtn.textContent = totalCount > 0 ? `💬 弹幕 ${totalCount}` : (isResolving ? '💬 弹幕…' : '💬 弹幕');
  }

  function isActivePlayerFrame() {
    try {
      if (window.self === window.top) return true;
      if (!frameElement) return true;
      if (frameElement.hidden) return false;
      if (frameElement.id && frameElement.id !== 'frame') return false;
      return true;
    } catch {
      return true;
    }
  }

  function mountTriggers() {
    if (!isActivePlayerFrame()) return;
    let hostToolbar = null;
    let hostFsControls = null;
    try {
      const hostWin = frameElement?.closest('dialog,section');
      hostToolbar = hostWin?.querySelector('.toolbar') || parent.document.querySelector('#viewer .toolbar,#storyViewer .toolbar');
      hostFsControls = parent.document.querySelector('#fullscreenControls');
    } catch {}

    if (hostToolbar) {
      hostToolbar.querySelector('.dm-toolbar-group')?.remove();
      hostToolbar.querySelector('.dm-toolbar-btn')?.remove();
      const doc = hostToolbar.ownerDocument;
      toolbarGroup = doc.createElement('span');
      toolbarGroup.className = 'dm-toolbar-group';

      toolbarToggleBtn = doc.createElement('button');
      toolbarToggleBtn.type = 'button';
      toolbarToggleBtn.className = 'dm-toolbar-toggle';
      toolbarToggleBtn.title = '一键开启/关闭弹幕';
      toolbarToggleBtn.onclick = () => {
        toggleEnabled();
        if (isPanelOpen()) {
          const master = panelHost?.querySelector('#dmMasterSwitch');
          if (master) master.checked = settings.enabled;
        }
      };

      toolbarBtn = doc.createElement('button');
      toolbarBtn.type = 'button';
      toolbarBtn.className = 'dm-toolbar-btn';
      toolbarBtn.title = '弹幕设置、弹幕列表与 B站换源';
      toolbarBtn.onclick = openPanel;

      toolbarGroup.append(toolbarToggleBtn, toolbarBtn);
      hostToolbar.append(toolbarGroup);
    }

    if (hostFsControls) {
      hostFsControls.querySelector('.dm-fs-btn')?.remove();
      const doc = hostFsControls.ownerDocument;
      fsBtn = doc.createElement('button');
      fsBtn.type = 'button';
      fsBtn.className = 'dm-fs-btn';
      fsBtn.title = '弹幕设置与选源';
      fsBtn.onclick = openPanel;
      hostFsControls.append(fsBtn);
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

  function isPanelOpen() {
    return Boolean(panelHost && panelHost.open);
  }

  function ensurePanelHost() {
    const targetDoc = getTargetDoc();
    if (targetDoc !== document && !targetDoc.querySelector('link[href="/player/danmaku-layer.css"]')) {
      const link = targetDoc.createElement('link');
      link.rel = 'stylesheet';
      link.href = '/player/danmaku-layer.css';
      targetDoc.head.appendChild(link);
    }
    const mountParent = targetDoc.fullscreenElement || targetDoc.body;

    if (!panelHost || panelHost.ownerDocument !== targetDoc) {
      panelHost = targetDoc.createElement('dialog');
      panelHost.className = 'dm-panel-dialog';
      panelHost.setAttribute('aria-label', '弹幕控制台');
      let pointerStartedOnBackdrop = false;
      panelHost.addEventListener('pointerdown', (e) => {
        pointerStartedOnBackdrop = (e.target === panelHost);
      });
      panelHost.addEventListener('click', (e) => {
        if (pointerStartedOnBackdrop && e.target === panelHost) closePanel();
        pointerStartedOnBackdrop = false;
      });
      panelHost.addEventListener('cancel', (e) => {
        e.preventDefault();
        closePanel();
      });
    }
    if (panelHost.parentNode !== mountParent) {
      if (panelHost.open) {
        try { panelHost.close(); } catch {}
      }
      mountParent.appendChild(panelHost);
    }
    return panelHost;
  }

  function openPanel() {
    const host = ensurePanelHost();
    renderPanel();
    if (!host.open) {
      try { host.showModal(); } catch { host.setAttribute('open', ''); }
    }
    const curKey = window.ScenarioBridge?.key || '';
    if (curKey && candLoadedForKey !== curKey && !candLoading) {
      loadCandidates('');
    }
  }

  function closePanel() {
    if (!panelHost) return;
    if (panelHost.open) {
      try { panelHost.close(); } catch { panelHost.removeAttribute('open'); }
    } else {
      panelHost.removeAttribute('open');
    }
  }

  function formatSec(sec) {
    const s = Math.max(0, Math.round(Number(sec) || 0));
    if (!s) return '';
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m}:${String(r).padStart(2, '0')}`;
  }

  async function ensureActivePagesLoaded() {
    const activeBv = sources[0]?.bvid || '';
    if (!activeBv || expandedPages.has(activeBv) || loadingPagesBv.has(activeBv)) return;
    loadingPagesBv.add(activeBv);
    try {
      const r = await fetch('/api/danmaku/view?bvid=' + encodeURIComponent(activeBv), { cache: 'no-store' });
      const j = await r.json();
      if (j.ok && Array.isArray(j.pages)) {
        expandedPages.set(activeBv, j.pages);
        if (isPanelOpen() && activeTab === 'sources') renderPanel();
      }
    } catch {} finally {
      loadingPagesBv.delete(activeBv);
    }
  }

  async function loadCandidates(queryOverride) {
    const curKey = window.ScenarioBridge?.key || '';
    if (!curKey) return;
    candLoading = true;
    if (isPanelOpen() && activeTab === 'sources') renderPanel();
    try {
      const q = queryOverride !== undefined ? String(queryOverride).trim() : '';
      const bvMatch = q.match(/\b(BV[0-9A-Za-z]{10})\b/i);
      if (bvMatch) {
        const bvid = 'BV' + bvMatch[1].slice(2);
        const pMatch = q.match(/[?&]p=(\d+)/i);
        const pNum = pMatch ? Number(pMatch[1]) || 0 : 0;
        const r = await fetch('/api/danmaku/view?bvid=' + encodeURIComponent(bvid), { cache: 'no-store' });
        const j = await r.json();
        if (!j.ok) throw Error(j.error || '未找到该 BV 视频');
        const resolvedBv = j.bvid || bvid;
        const pages = Array.isArray(j.pages) ? j.pages : [];
        const pickedPage = pNum || 1;
        const cand = {
          bvid: resolvedBv,
          title: j.title || resolvedBv,
          author: j.author || '',
          danmaku: 0,
          duration: pages[pickedPage - 1]?.duration || pages[0]?.duration || 0,
          page: pickedPage,
          origin: 'search',
          active: sources.some(s => s.bvid === resolvedBv)
        };
        candidates = [cand, ...candidates.filter(c => c.bvid !== resolvedBv)];
        if (pages.length) expandedPages.set(resolvedBv, pages);
        if (pNum) selectedPageByBv.set(resolvedBv, pNum);
        candQuery = q;
        statusMsg = pages.length > 1
          ? `已找到 ${resolvedBv}（共 ${pages.length} 个分 P），点标题或下方分 P 即可加载弹幕`
          : `已找到 ${resolvedBv}，点标题或「用这个视频」即可加载弹幕`;
        return;
      }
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
      if (isPanelOpen()) renderPanel();
    }
  }

  async function applyVideoSource(bvid, page, mode, concatSegment = 0) {
    const curKey = window.ScenarioBridge?.key || '';
    if (!curKey || !bvid) return;
    statusMsg = concatSegment
      ? `正在按合集第 ${concatSegment} 段重新对齐弹幕…`
      : mode === 'merge'
        ? `正在合并 ${bvid} 弹幕…`
        : `正在切换至 ${bvid}${page ? ` P${page}` : ''} 并对齐时间轴…`;
    renderPanel();
    try {
      const r = await fetch('/api/danmaku/select', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          key: curKey,
          bvid,
          page: Number(page) || 0,
          mode: mode === 'merge' ? 'merge' : 'replace',
          branchMode: Number(concatSegment) > 0 ? 'auto' : selectedBranchMode,
          concatSegment: Number(concatSegment) || 0,
          save: true
        })
      });
      const j = await r.json();
      if (!j.ok) throw Error(j.error || '操作失败');
      ingestPayload({ ...j, canRefresh: true });
      clearTimers();
      clearActiveNodes();
      const curStep = getCurrentActiveStep();
      if (curStep >= 0 && byStep.has(curStep)) scheduleStep(curStep);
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
      if (Array.isArray(j.pages) && j.pages.length > 0) expandedPages.set(j.bvid, j.pages);
      if (j.selectedPage) selectedPageByBv.set(j.bvid, j.selectedPage);
      if (j.bvid && !expandedPages.has(j.bvid)) ensureActivePagesLoaded();
      if (mode === 'merge') {
        statusMsg = `已合并 ${j.bvid} P${j.selectedPage}（+${j.added} 条，共 ${j.total} 条）`;
      } else if (Number(j.splitEpisodes) > 1) {
        statusMsg = `已从合集自动切分 ${j.splitEpisodes} 话（当前第 ${j.splitIndex || 1}/${j.splitEpisodes} 话，共 ${j.total} 条弹幕）`;
      } else {
        statusMsg = `已切换至 ${j.bvid} P${j.selectedPage}（共 ${j.total} 条弹幕）`;
      }
    } catch (e) {
      statusMsg = '切换失败：' + (e.message || e);
    }
    if (isPanelOpen()) renderPanel();
  }

  function esc(s) {
    return String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function closestIdx(arr, val) {
    let best = 0, diff = Infinity;
    for (let i = 0; i < arr.length; i++) {
      const d = Math.abs(arr[i] - val);
      if (d < diff) { diff = d; best = i; }
    }
    return best;
  }

  function getScriptBranchCount() {
    const arr = window.ScenarioBridge?.raw || window.ScenarioBridge?.tracks || [];
    let run = 0, max = 0;
    for (const t of arr) {
      run = t?.select ? run + 1 : 0;
      if (run > max) max = run;
    }
    return max;
  }

  function getBranchOrderPresets(n) {
    if (n === 2) return ['1-2', '2-1'];
    if (n === 3) return ['1-2-3', '2-1-3', '1-3-2', '2-3-1', '3-1-2', '3-2-1'];
    return [];
  }

  async function applyBranchOrder(orderStr) {
    const curKey = window.ScenarioBridge?.key || '';
    if (!curKey || !orderStr) return;
    const curSrc = sources[0] || {};
    const isConcat = Number(curSrc.splitEpisodes) > 1;
    const curPage = isConcat ? 0 : (Number(curSrc.page) || 0);
    const curSeg = isConcat ? (Number(curSrc.splitIndex) || 0) : 0;
    const curBranchMode = (curSrc.branchMode === 'replay') ? 'replay' : 'auto';
    statusMsg = `正在按分支顺序 ${orderStr.replace(/-/g, '→')} 重新对齐弹幕…`;
    if (isPanelOpen()) renderPanel();
    try {
      const r = await fetch('/api/danmaku/select', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: curKey, bvid: curSrc.bvid || '__current__', page: curPage, concatSegment: curSeg, mode: 'replace', branchMode: curBranchMode, branchOrder: orderStr, save: true })
      });
      const j = await r.json();
      if (!j.ok) throw Error(j.error || '重新对齐失败');
      ingestPayload({ ...j, canRefresh: true });
      clearTimers();
      clearActiveNodes();
      const curStep = getCurrentActiveStep();
      if (curStep >= 0 && byStep.has(curStep)) scheduleStep(curStep);
      statusMsg = `已按 ${orderStr.replace(/-/g, '→')} 重新对齐（共 ${j.total} 条弹幕）`;
    } catch (e) {
      statusMsg = '重新对齐失败：' + (e.message || e);
    }
    if (isPanelOpen()) renderPanel();
  }

  function renderSettingsTab() {
    const areaIdx = closestIdx(AREA_STEPS, Number(settings.area) || 0.5);
    const spdIdx = closestIdx(SPEED_STEPS, Number(settings.speed) || 1.0);
    const words = getBlockedList();
    const chipsHtml = words.length
      ? words.map((w, idx) => `<span class="dm-word-chip">${esc(w)}<button type="button" data-dm-delword="${idx}" aria-label="删除屏蔽词 ${esc(w)}">×</button></span>`).join('')
      : '<span class="dm-words-empty">暂无屏蔽词</span>';

    const typeTile = (key, icon, label, isBlockedFlag) => `
      <button type="button" class="dm-type-tile ${isBlockedFlag ? 'is-blocked' : 'is-allowed'}" data-dm-type="${key}" aria-pressed="${!isBlockedFlag}">
        <span class="dm-type-icon">${icon}</span>
        <span class="dm-type-name">${label}</span>
      </button>`;

    return `
      <div class="dm-sec-label">按类型过滤（点击屏蔽/恢复）</div>
      <div class="dm-type-grid">
        ${typeTile('blockScroll', '⇄', '滚动', settings.blockScroll)}
        ${typeTile('blockTop', '⬆', '顶部', settings.blockTop)}
        ${typeTile('blockBottom', '⬇', '底部', settings.blockBottom)}
        ${typeTile('blockColor', '🎨', '彩色', settings.blockColor)}
      </div>

      <div class="dm-checks-row">
        <label class="dm-check-opt"><input type="checkbox" id="dmChkScale" ${settings.scaleWithScreen !== false ? 'checked' : ''}><span>随屏缩放</span></label>
        <label class="dm-check-opt"><input type="checkbox" id="dmChkProtect" ${settings.protectSubtitle !== false ? 'checked' : ''}><span>防挡字幕</span></label>
        <label class="dm-check-opt"><input type="checkbox" id="dmChkOverlap" ${settings.antiOverlap !== false ? 'checked' : ''}><span>防重叠</span></label>
      </div>

      <div class="dm-sliders">
        <div class="dm-slider-row">
          <span class="dm-slider-lbl">显示区域</span>
          <input type="range" id="dmRangeArea" min="0" max="${AREA_STEPS.length - 1}" step="1" value="${areaIdx}">
          <span class="dm-slider-val" id="dmValArea">${Math.round(AREA_STEPS[areaIdx] * 100)}%</span>
        </div>
        <div class="dm-slider-row">
          <span class="dm-slider-lbl">不透明度</span>
          <input type="range" id="dmRangeOpacity" min="10" max="100" step="5" value="${Math.round((Number(settings.opacity) || 0.85) * 100)}">
          <span class="dm-slider-val" id="dmValOpacity">${Math.round((Number(settings.opacity) || 0.85) * 100)}%</span>
        </div>
        <div class="dm-slider-row">
          <span class="dm-slider-lbl">弹幕字号</span>
          <input type="range" id="dmRangeFont" min="50" max="150" step="5" value="${Math.round((Number(settings.fontScale) || 1) * 100)}">
          <span class="dm-slider-val" id="dmValFont">${Math.round((Number(settings.fontScale) || 1) * 100)}%</span>
        </div>
        <div class="dm-slider-row">
          <span class="dm-slider-lbl">弹幕速度</span>
          <input type="range" id="dmRangeSpeed" min="0" max="${SPEED_STEPS.length - 1}" step="1" value="${spdIdx}">
          <span class="dm-slider-val" id="dmValSpeed">${SPEED_LABELS[spdIdx]}</span>
        </div>
        <div class="dm-slider-row">
          <span class="dm-slider-lbl">同屏上限</span>
          <input type="range" id="dmRangeMax" min="8" max="48" step="2" value="${Number(settings.maxOnScreen) || 24}">
          <span class="dm-slider-val" id="dmValMax">${Number(settings.maxOnScreen) || 24}条</span>
        </div>
        <div class="dm-slider-row">
          <span class="dm-slider-lbl">时间微调</span>
          <input type="range" id="dmRangeOffset" min="-5000" max="5000" step="250" value="${Number(settings.offsetMs) || 0}">
          <span class="dm-slider-val" id="dmValOffset">${((Number(settings.offsetMs) || 0) / 1000).toFixed(1)}s</span>
          <button type="button" class="dm-mini-btn" id="dmOffsetZero">归零</button>
        </div>
      </div>

      ${(() => {
        const branchCount = getScriptBranchCount();
        const presets = getBranchOrderPresets(branchCount);
        const activeSrc = sources[0] || {};
        const curOrder = activeSrc.branchOrder || (activeSrc.branchMode && /^branch-\d+$/.test(activeSrc.branchMode) ? '' : (branchCount === 2 ? '1-2' : '1-2-3'));
        const stepBadge = stepOffset === 0 ? '0句' : `${stepOffset > 0 ? '+' : ''}${stepOffset}句`;
        const branchRow = (presets.length && sources.length)
          ? `
            <div class="dm-align-row">
              <span class="dm-align-lbl">选项播放顺序${activeSrc.branchOrderAuto ? '<em class="dm-auto-tag">自动</em>' : ''}</span>
              <div class="dm-pill-group">
                ${presets.map(p => `<button type="button" class="dm-align-pill ${curOrder === p ? 'is-active' : ''}" data-dm-order="${p}">${p.replace(/-/g, '→')}</button>`).join('')}
              </div>
            </div>
            <div class="dm-align-hint">选项后弹幕串台时，按 B 站视频里的选择顺序点一下</div>
          `
          : '';
        return `
          <div class="dm-align-box">
            <div class="dm-align-row">
              <span class="dm-align-lbl">快慢校准</span>
              <div class="dm-pill-group">
                <button type="button" class="dm-align-pill" data-dm-step-shift="-3">-3句</button>
                <button type="button" class="dm-align-pill" data-dm-step-shift="-1">-1句</button>
                <button type="button" class="dm-align-pill ${stepOffset === 0 ? 'is-active' : 'is-changed'}" data-dm-step-reset="1" title="点击归零">${stepBadge}</button>
                <button type="button" class="dm-align-pill" data-dm-step-shift="1">+1句</button>
                <button type="button" class="dm-align-pill" data-dm-step-shift="3">+3句</button>
              </div>
            </div>
            <div class="dm-align-hint">晚了点 -，早了点 +</div>
            ${branchRow}
          </div>
        `;
      })()}

      <div class="dm-words-box">
        <div class="dm-words-head">
          <span>屏蔽词管理</span>
          ${words.length ? '<button type="button" class="dm-link-btn" id="dmClearWords">清空</button>' : ''}
        </div>
        <div class="dm-words-add">
          <input type="text" id="dmWordInput" placeholder="输入屏蔽关键词，回车添加">
          <button type="button" id="dmAddWordBtn">添加</button>
        </div>
        <div class="dm-words-chips">${chipsHtml}</div>
      </div>

      <div class="dm-settings-foot">
        <button type="button" class="dm-reset-btn" id="dmResetDefaults">恢复默认设置</button>
      </div>
    `;
  }

  function renderListTab() {
    const q = listQuery.trim().toLowerCase();
    const matched = q ? allItems.filter(it => String(it.text || '').toLowerCase().includes(q)) : allItems;
    const shown = matched.slice(0, listLimit);
    const srcInfo = sources.length
      ? sources.map(s => `<a href="https://www.bilibili.com/video/${esc(s.bvid)}?p=${Number(s.page) || 1}" target="_blank" rel="noopener">${esc(s.bvid)} P${Number(s.page) || 1}</a>`).join(' / ')
      : '暂无关联视频';

    if (!stepToDialogueMap.size) buildStepToDialogueMap();
    const curActive = getCurrentActiveStep();
    const rowsHtml = shown.length
      ? shown.map(it => {
          const st = applyStepOffsetToStep(Number(it.step));
          const dlgNum = stepToDialogueMap.get(st);
          const stepLabel = dlgNum ? `第${dlgNum}句` : `#${st + 1}`;
          const isCur = st === curActive;
          const delaySec = ((Number(it.delayMs) || 0) / 1000).toFixed(1) + 's';
          return `<div class="dm-list-row${isCur ? ' is-current' : ''}" data-dm-jump="${st}" title="点击跳转到${stepLabel}（脚本行 #${st + 1}）">
            <span class="dm-list-step">${stepLabel}</span>
            <span class="dm-list-text" title="${esc(it.text)}" style="color:${esc(it.color || '#f8fafc')}">${esc(it.text)}</span>
            <span class="dm-list-delay">+${delaySec}</span>
          </div>`;
        }).join('')
      : '<div class="dm-cand-empty">暂无匹配的弹幕内容</div>';

    const moreHtml = matched.length > shown.length
      ? `<button type="button" class="dm-more-btn" id="dmListMore">显示更多（剩余 ${matched.length - shown.length} 条）</button>`
      : '';

    return `
      <div class="dm-list-toolbar">
        <input type="search" id="dmListSearch" value="${esc(listQuery)}" placeholder="搜索弹幕内容…">
        ${canRefresh ? '<button type="button" class="dm-mini-btn is-accent" id="dmRefreshBtn">🔄 刷新</button>' : ''}
      </div>
      <div class="dm-list-src">来源：${srcInfo}（共 ${matched.length} 条）</div>
      <div class="dm-list-header">
        <span>句次</span><span>弹幕内容</span><span>延迟</span>
      </div>
      <div class="dm-list-body">
        ${rowsHtml}
        ${moreHtml}
      </div>
    `;
  }

  function branchModeLabel(bm) {
    if (!bm || bm === 'linear') return '';
    if (bm === 'all') return '三分支合一';
    if (bm === 'replay') return '三遍重播';
    const m = String(bm).match(/^branch-(\d+)$/);
    return m ? `分支${m[1]}` : String(bm);
  }

  function renderSourcesTab() {
    const activeBv = sources[0]?.bvid || '';
    const activePage = Number(sources[0]?.page) || 1;
    const activePages = activeBv ? expandedPages.get(activeBv) : null;
    const activeSplitTotal = Number(sources[0]?.splitEpisodes) || 0;
    const activeSplitIdx = Number(sources[0]?.splitIndex) || 0;
    const srcHtml = sources.length
      ? sources.map(s => {
          const bmTxt = branchModeLabel(s.branchMode);
          const splitTxt = Number(s.splitEpisodes) > 1 ? ` · 合集第 ${s.splitIndex || '?'}/${s.splitEpisodes} 话` : '';
          return `<div>正在使用：<a href="https://www.bilibili.com/video/${esc(s.bvid)}?p=${Number(s.page) || 1}" target="_blank" rel="noopener">${esc(s.bvid)} 第${Number(s.page) || 1}P</a> · ${esc(s.part || s.title || '')}（共 ${s.count || 0} 条弹幕${bmTxt ? ' · ' + esc(bmTxt) : ''}${splitTxt}）</div>`;
        }).join('')
      : '<div>暂无关联视频，在下面搜 B 站视频点一下即可加载弹幕。</div>';

    const activePagesBar = activeBv && Array.isArray(activePages) && activePages.length > 1
      ? `<div class="dm-split-bar">
          <span class="dm-split-lbl">分 P（共 ${activePages.length} P）</span>
          <div class="dm-page-pills">
            ${activePages.map(pg => `<button type="button" class="dm-page-pill ${activePage === pg.page ? 'is-active' : ''}" data-dm-pick-page="${esc(activeBv)}:${pg.page}" title="切换到第 ${pg.page} P：${esc(pg.part || '')}">第${pg.page}P · ${esc(pg.part || '未命名')} (${formatSec(pg.duration)})</button>`).join('')}
          </div>
        </div>`
      : '';

    const splitSegBar = activeSplitTotal > 1
      ? `<div class="dm-split-bar">
          <span class="dm-split-lbl">合集切分（共 ${activeSplitTotal} 话）</span>
          <div class="dm-align-hint">单 P 长视频已按话数切分，对错时点下方对应话数切换</div>
          <div class="dm-pill-group">
            ${Array.from({ length: Math.min(12, activeSplitTotal) }, (_, i) => i + 1).map(n =>
              `<button type="button" class="dm-align-pill ${activeSplitIdx === n ? 'is-active' : ''}" data-dm-concat-seg="${n}">第${n}话</button>`
            ).join('')}
          </div>
        </div>`
      : '';

    const originLabel = { active: '当前使用', guide: '攻略收录', search: 'B站搜索' };
    const candHtml = candLoading
      ? '<div class="dm-cand-empty">正在搜索候选 B站视频…</div>'
      : candidates.length
        ? candidates.map(c => {
            const pagesList = expandedPages.get(c.bvid);
            const curPage = selectedPageByBv.get(c.bvid) || c.page || 0;
            const metaParts = [];
            if (c.author) metaParts.push(esc(c.author));
            if (c.danmaku > 0) metaParts.push(`💬 ${c.danmaku}`);
            const durStr = c.durationText || formatSec(c.duration);
            if (durStr) metaParts.push(`⏱ ${esc(durStr)}`);
            const pageSelectHtml = Array.isArray(pagesList) && pagesList.length > 1
              ? `<div class="dm-page-pills">${pagesList.map(pg => `<button type="button" class="dm-page-pill ${Number(curPage) === pg.page ? 'is-active' : ''}" data-dm-pick-page="${esc(c.bvid)}:${pg.page}" title="抓取第 ${pg.page} P：${esc(pg.part || '')}">第${pg.page}P · ${esc(pg.part || '未命名')} (${formatSec(pg.duration)})</button>`).join('')}</div>`
              : '';
            return `
              <div class="dm-cand-card ${c.active ? 'is-active' : ''}">
                <div class="dm-cand-title-row">
                  <span class="dm-cand-badge is-${esc(c.origin)}">${originLabel[c.origin] || '候选'}</span>
                  <button type="button" class="dm-cand-title-btn" data-dm-use="${esc(c.bvid)}" title="点击直接使用此视频的弹幕">${esc(c.title || c.bvid)}</button>
                  <a class="dm-ext-link" href="https://www.bilibili.com/video/${esc(c.bvid)}" target="_blank" rel="noopener" title="在 B站打开">↗</a>
                </div>
                <div class="dm-cand-meta">${metaParts.join(' · ') || esc(c.bvid)}</div>
                ${pageSelectHtml}
                <div class="dm-cand-actions">
                  <button type="button" class="dm-chip-btn is-primary" data-dm-use="${esc(c.bvid)}">${c.active ? '重新对齐' : '用这个视频'}</button>
                  <button type="button" class="dm-chip-btn" data-dm-merge="${esc(c.bvid)}" title="保留当前弹幕，再把这条视频的弹幕叠加上来">+ 叠加弹幕</button>
                  <button type="button" class="dm-chip-btn" data-dm-pages="${esc(c.bvid)}">${Array.isArray(pagesList) ? '收起分P' : '查看分P'}</button>
                </div>
              </div>
            `;
          }).join('')
        : '<div class="dm-cand-empty">未找到候选视频，可改个关键词搜索或直接粘贴 BV 号。</div>';

    return `
      <div class="dm-sources">
        ${srcHtml}
        ${activePagesBar}
        ${splitSegBar}
        ${canRefresh ? `<div style="margin-top:6px;display:flex;gap:6px;flex-wrap:wrap;"><button type="button" class="dm-chip-btn" id="dmRefreshBtnSrc">检查新弹幕</button></div>` : ''}
      </div>
      <div class="dm-search-row">
        <input type="text" id="dmSearchInput" value="${esc(candQuery)}" placeholder="搜关键词或贴 BV 号">
        <button type="button" id="dmSearchBtn">搜 B站</button>
      </div>
      <details class="dm-adv-fold">
        <summary>多选项对齐方式（高级）</summary>
        <div style="margin-top:6px;">
          <select id="dmBranchMode" class="dm-page-select" aria-label="多选项剧情对齐方式">
            <option value="auto" ${selectedBranchMode === 'auto' ? 'selected' : ''}>自动识别（推荐）</option>
            <option value="all" ${selectedBranchMode === 'all' ? 'selected' : ''}>视频把多个选项剪在了一起</option>
            <option value="replay" ${selectedBranchMode === 'replay' ? 'selected' : ''}>视频把整段完整重播了多遍</option>
            <option value="branch-1" ${selectedBranchMode === 'branch-1' ? 'selected' : ''}>视频只录了第 1 个选项</option>
            <option value="branch-2" ${selectedBranchMode === 'branch-2' ? 'selected' : ''}>视频只录了第 2 个选项</option>
            <option value="branch-3" ${selectedBranchMode === 'branch-3' ? 'selected' : ''}>视频只录了第 3 个选项</option>
          </select>
        </div>
      </details>
      <div class="dm-cand-list">${candHtml}</div>
      <div class="dm-import-box">
        <input type="text" id="dmBvInput" placeholder="贴 BV 号或链接（支持 ?p=2）">
        <button type="button" id="dmImportReplaceBtn">换成这个</button>
        <button type="button" class="is-secondary" id="dmImportMergeBtn" title="保留当前弹幕并叠加">+ 叠加</button>
      </div>
    `;
  }

  async function triggerRefresh() {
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
    if (isPanelOpen()) renderPanel();
  }

  function renderPanel() {
    const host = ensurePanelHost();
    const tabBody = activeTab === 'list'
      ? renderListTab()
      : activeTab === 'sources'
        ? renderSourcesTab()
        : renderSettingsTab();

    host.innerHTML = `
      <div class="dm-panel">
        <div class="dm-panel-head">
          <div class="dm-head-left">
            <span class="dm-head-title">💬 弹幕</span>
            <span class="dm-head-count">${totalCount}</span>
            <label class="dm-switch" title="开启或关闭弹幕">
              <input type="checkbox" id="dmMasterSwitch" ${settings.enabled ? 'checked' : ''}>
              <span class="dm-switch-track"></span>
            </label>
          </div>
          <button type="button" class="dm-close-btn" id="dmCloseBtn" aria-label="关闭弹幕面板">✕</button>
        </div>
        <div class="dm-tabs" role="tablist">
          <button type="button" role="tab" class="dm-tab-btn ${activeTab === 'settings' ? 'is-active' : ''}" data-dm-tab="settings">设置</button>
          <button type="button" role="tab" class="dm-tab-btn ${activeTab === 'list' ? 'is-active' : ''}" data-dm-tab="list">列表 (${totalCount})</button>
          <button type="button" role="tab" class="dm-tab-btn ${activeTab === 'sources' ? 'is-active' : ''}" data-dm-tab="sources">选视频/分P</button>
        </div>
        <div class="dm-panel-body">${tabBody}</div>
        ${statusMsg ? `<div class="dm-status" id="dmStatusMsg">${esc(statusMsg)}</div>` : ''}
      </div>
    `;

    host.querySelector('#dmCloseBtn').onclick = closePanel;
    host.querySelector('#dmMasterSwitch').onchange = (e) => {
      toggleEnabled(e.target.checked);
    };
    host.querySelectorAll('[data-dm-tab]').forEach(btn => {
      btn.onclick = () => {
        activeTab = btn.dataset.dmTab;
        if (activeTab === 'sources') {
          const curKey = window.ScenarioBridge?.key || '';
          if (curKey && candLoadedForKey !== curKey && !candLoading) loadCandidates('');
          ensureActivePagesLoaded();
        }
        renderPanel();
      };
    });

    if (activeTab === 'settings') {
      host.querySelectorAll('[data-dm-type]').forEach(btn => {
        btn.onclick = () => {
          const k = btn.dataset.dmType;
          settings[k] = !settings[k];
          saveSettings();
          renderPanel();
        };
      });
      host.querySelector('#dmChkScale').onchange = (e) => { settings.scaleWithScreen = e.target.checked; saveSettings(); };
      host.querySelector('#dmChkProtect').onchange = (e) => { settings.protectSubtitle = e.target.checked; saveSettings(); syncStageBounds(); };
      host.querySelector('#dmChkOverlap').onchange = (e) => { settings.antiOverlap = e.target.checked; saveSettings(); };

      const areaEl = host.querySelector('#dmRangeArea');
      const areaLbl = host.querySelector('#dmValArea');
      areaEl.oninput = () => {
        const val = AREA_STEPS[Number(areaEl.value)] || 0.5;
        settings.area = val;
        areaLbl.textContent = `${Math.round(val * 100)}%`;
        saveSettings();
        syncStageBounds();
      };

      const opEl = host.querySelector('#dmRangeOpacity');
      const opLbl = host.querySelector('#dmValOpacity');
      opEl.oninput = () => {
        const pct = Number(opEl.value);
        settings.opacity = pct / 100;
        opLbl.textContent = `${pct}%`;
        saveSettings();
        syncStageBounds();
      };

      const fontEl = host.querySelector('#dmRangeFont');
      const fontLbl = host.querySelector('#dmValFont');
      fontEl.oninput = () => {
        const pct = Number(fontEl.value);
        settings.fontScale = pct / 100;
        fontLbl.textContent = `${pct}%`;
        saveSettings();
      };

      const spdEl = host.querySelector('#dmRangeSpeed');
      const spdLbl = host.querySelector('#dmValSpeed');
      spdEl.oninput = () => {
        const idx = Number(spdEl.value);
        settings.speed = SPEED_STEPS[idx] || 1.0;
        spdLbl.textContent = SPEED_LABELS[idx] || '适中';
        saveSettings();
      };

      const maxEl = host.querySelector('#dmRangeMax');
      const maxLbl = host.querySelector('#dmValMax');
      maxEl.oninput = () => {
        const n = Number(maxEl.value);
        settings.maxOnScreen = n;
        maxLbl.textContent = `${n}条`;
        saveSettings();
      };

      const offEl = host.querySelector('#dmRangeOffset');
      const offLbl = host.querySelector('#dmValOffset');
      offEl.oninput = () => {
        const ms = Number(offEl.value);
        settings.offsetMs = ms;
        offLbl.textContent = `${(ms / 1000).toFixed(1)}s`;
        saveSettings();
      };
      host.querySelector('#dmOffsetZero').onclick = () => {
        settings.offsetMs = 0;
        offEl.value = '0';
        offLbl.textContent = '0.0s';
        saveSettings();
      };
      host.querySelectorAll('[data-dm-step-shift]').forEach(btn => {
        btn.onclick = () => setStepOffset(stepOffset + Number(btn.dataset.dmStepShift || 0));
      });
      host.querySelector('[data-dm-step-reset]')?.addEventListener('click', () => setStepOffset(0));
      host.querySelectorAll('[data-dm-order]').forEach(btn => {
        btn.onclick = () => applyBranchOrder(btn.dataset.dmOrder);
      });

      const wordInput = host.querySelector('#dmWordInput');
      const addWord = () => {
        const raw = wordInput.value.trim();
        if (!raw) return;
        const list = getBlockedList();
        if (!list.some(x => x.toLowerCase() === raw.toLowerCase())) list.push(raw);
        settings.blockedWords = list.join(', ');
        saveSettings();
        renderPanel();
      };
      host.querySelector('#dmAddWordBtn').onclick = addWord;
      wordInput.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); addWord(); } };
      host.querySelectorAll('[data-dm-delword]').forEach(b => {
        b.onclick = () => {
          const idx = Number(b.dataset.dmDelword);
          const list = getBlockedList();
          list.splice(idx, 1);
          settings.blockedWords = list.join(', ');
          saveSettings();
          renderPanel();
        };
      });
      host.querySelector('#dmClearWords')?.addEventListener('click', () => {
        settings.blockedWords = '';
        saveSettings();
        renderPanel();
      });
      host.querySelector('#dmResetDefaults').onclick = () => {
        settings = { ...DEFAULTS };
        saveSettings();
        syncStageBounds();
        updateTriggers();
        renderPanel();
      };
    } else if (activeTab === 'list') {
      const lSearch = host.querySelector('#dmListSearch');
      lSearch.oninput = () => {
        listQuery = lSearch.value;
        listLimit = 250;
        const pos = lSearch.selectionStart;
        renderPanel();
        const nextInp = panelHost?.querySelector('#dmListSearch');
        if (nextInp) { nextInp.focus(); try { nextInp.setSelectionRange(pos, pos); } catch {} }
      };
      host.querySelector('#dmRefreshBtn')?.addEventListener('click', triggerRefresh);
      host.querySelector('#dmListMore')?.addEventListener('click', () => { listLimit += 250; renderPanel(); });
      host.querySelectorAll('[data-dm-jump]').forEach(row => {
        row.onclick = () => {
          const stepIdx = Number(row.dataset.dmJump);
          if (Number.isInteger(stepIdx)) {
            const jumped = window.ScenarioBridge?.jumpToTrack?.(stepIdx);
            if (!jumped) scheduleStep(stepIdx);
          }
        };
      });
    } else if (activeTab === 'sources') {
      host.querySelector('#dmRefreshBtnSrc')?.addEventListener('click', triggerRefresh);
      const bmSel = host.querySelector('#dmBranchMode');
      if (bmSel) bmSel.onchange = () => { selectedBranchMode = bmSel.value; };
      const searchInput = host.querySelector('#dmSearchInput');
      host.querySelector('#dmSearchBtn').onclick = () => loadCandidates(searchInput.value);
      searchInput.onkeydown = (e) => { if (e.key === 'Enter') loadCandidates(searchInput.value); };

      host.querySelectorAll('[data-bv-page]').forEach(sel => {
        sel.onchange = () => selectedPageByBv.set(sel.dataset.bvPage, Number(sel.value) || 0);
      });
      host.querySelectorAll('[data-dm-pick-page]').forEach(btn => {
        btn.onclick = () => {
          const [bv, pStr] = String(btn.dataset.dmPickPage || '').split(':');
          const pNum = Number(pStr) || 0;
          if (bv && pNum) {
            selectedPageByBv.set(bv, pNum);
            applyVideoSource(bv, pNum, 'replace');
          }
        };
      });
      host.querySelectorAll('[data-dm-concat-seg]').forEach(btn => {
        btn.onclick = () => {
          const segNum = Number(btn.dataset.dmConcatSeg) || 0;
          if (segNum) applyVideoSource(sources[0]?.bvid || '__current__', 0, 'replace', segNum);
        };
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
  }

  async function initDanmaku() {
    const key = window.ScenarioBridge?.key;
    if (!key) return;
    const isStandby = new URLSearchParams(location.search).has('standby');
    if (isStandby && !isActivePlayerFrame()) {
      await new Promise(resolve => {
        const onAct = (e) => {
          if (e.data?.type === 'activate' || isActivePlayerFrame()) {
            window.removeEventListener('message', onAct);
            window.removeEventListener('scenario-track-play', onTrack);
            resolve();
          }
        };
        const onTrack = () => onAct({ data: { type: 'activate' } });
        window.addEventListener('message', onAct);
        window.addEventListener('scenario-track-play', onTrack, { once: true });
      });
    }
    ensureStage();
    buildStepToDialogueMap();
    if (!stageResizeObserver && typeof ResizeObserver !== 'undefined') {
      stageResizeObserver = new ResizeObserver(() => syncStageBounds());
      stageResizeObserver.observe(document.body);
    }
    mountTriggers();
    try {
      const res = await fetch('/api/danmaku?key=' + encodeURIComponent(key) + '&refresh=1', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        ingestPayload(data);
        const curStep = getCurrentActiveStep();
        if (curStep >= 0 && byStep.has(curStep) && lastScheduledStep !== curStep) {
          scheduleStep(curStep);
        }
        if (data.canRefresh || data.resolving) {
          for (const waitMs of [1500, 2000, 2500, 3000, 4000, 5000]) {
            await new Promise(r => setTimeout(r, waitMs));
            if (destroyed) break;
            try {
              const r2 = await fetch('/api/danmaku?key=' + encodeURIComponent(key), { cache: 'no-store' });
              if (!r2.ok) continue;
              const d2 = await r2.json();
              const gotNew = (d2.items?.length || 0) > totalCount || (d2.sources?.length || 0) > sources.length;
              if (gotNew || Boolean(d2.resolving) !== isResolving) {
                ingestPayload(d2);
                const stepNow = getCurrentActiveStep();
                if (gotNew && stepNow >= 0 && byStep.has(stepNow)) scheduleStep(stepNow);
              }
              if (gotNew || (!d2.resolving && !d2.found)) break;
            } catch {}
          }
          if (isResolving) {
            isResolving = false;
            updateTriggers();
          }
        }
      }
    } catch {}
  }

  window.addEventListener('scenario-tracks-ready', () => {
    buildStepToDialogueMap();
    if (isPanelOpen() && activeTab === 'list') renderPanel();
  });
  window.addEventListener('scenario-track-play', (e) => {
    const idx = e.detail?.index;
    const track = e.detail?.track;
    if (!Number.isInteger(idx)) return;
    const isDialogue = Boolean(track && (track.text || track.select));
    if (isDialogue) lastDialogueStep = idx;
    if (isDialogue || byStep.has(idx)) {
      scheduleStep(idx);
    }
  });
  window.addEventListener('scenario-pause', (e) => setPaused(Boolean(e.detail?.paused)));
  window.addEventListener('scenario-jump', () => { lastScheduledStep = -1; clearTimers(); clearActiveNodes(); });
  window.addEventListener('scenario-end', () => { lastScheduledStep = -1; clearTimers(); });
  window.addEventListener('resize', syncStageBounds);
  window.addEventListener('pagehide', () => {
    destroyed = true;
    clearTimers();
    clearActiveNodes();
    try { stageResizeObserver?.disconnect(); } catch {}
    toolbarGroup?.remove();
    fsBtn?.remove();
    try { closePanel(); } catch {}
    panelHost?.remove();
  }, { once: true });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initDanmaku);
  } else {
    initDanmaku();
  }
})();
