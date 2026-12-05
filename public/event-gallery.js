(() => {
  const UNIT_META = [
    { key: 'all', label: '全部活动', color: '#2b6e99' },
    { key: 'illumination STARS', label: 'illumination STARS', color: '#6ba4d0' },
    { key: 'L’Antica', label: 'L’Antica', color: '#8f79b8' },
    { key: '放课后 CLIMAX GIRLS', label: '放课后 CLIMAX GIRLS', color: '#d87a96' },
    { key: 'ALSTROEMERIA', label: 'ALSTROEMERIA', color: '#d486a8' },
    { key: 'Straylight', label: 'Straylight', color: '#e05368' },
    { key: 'noctchill', label: 'noctchill', color: '#3b9ec4' },
    { key: 'SHHis', label: 'SHHis', color: '#2ea07b' },
    { key: 'CoMETIK', label: 'CoMETIK', color: '#5c66d4' },
    { key: '越境 / 283全员', label: '越境 / 283全员', color: '#d4904c' }
  ];

  const UNIT_COLOR_MAP = new Map(UNIT_META.map(u => [u.key, u.color]));
  const COVER_STYLE_KEY = 'shiny.eventCoverStyle';

  const norm = s => String(s || '')
    .normalize('NFKC')
    .replace(/[·・•･]/g, '·')
    .replace(/[―─—–-]/g, '-')
    .replace(/[：:]/g, ':')
    .replace(/[～~]/g, '~')
    .replace(/\s+/g, '')
    .toLowerCase();

  const el = (tag, text, cls) => {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  };

  function getWatchedSet() {
    try {
      const raw = JSON.parse(localStorage.getItem('shiny.watchedStories') || '[]');
      return new Set(Array.isArray(raw) ? raw : []);
    } catch {
      return new Set();
    }
  }

  function episodeRank(row) {
    const t = String(row.title || '');
    const m = t.match(/第\s*(\d+)\s*[话話]/);
    if (/序章|オープニング/.test(t)) return 0;
    if (m) return Number(m[1]);
    if (/终章|終章|エンディング/.test(t)) return 999;
    return 500;
  }

  function sortEpisodes(rows) {
    return [...rows].sort((a, b) =>
      episodeRank(a) - episodeRank(b) ||
      String(a.key || '').localeCompare(String(b.key || ''), undefined, { numeric: true })
    );
  }

  function bannerUrlFor(code) {
    if (code === '00006' || code === '00007') {
      return '/asset-original/images/content/game_event/banner/' + code + '.png';
    }
    return '/asset-original/images/content/produce_marathons/album_banner/' + code + '.png';
  }

  function setGuideView(mode) {
    const isEvents = mode === 'events';
    document.body.classList.toggle('events-view-active', isEvents);
    const showcase = document.getElementById('eventShowcase');
    if (showcase) showcase.hidden = !isEvents;
    document.querySelectorAll('.guide-view-tab[data-guide-view]').forEach(btn => {
      const active = btn.dataset.guideView === (isEvents ? 'events' : 'overview');
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    try {
      const url = new URL(location.href);
      if (isEvents) {
        url.searchParams.set('view', 'events');
        url.hash = '';
      } else {
        url.searchParams.delete('view');
      }
      history.replaceState(null, '', url.pathname + url.search + url.hash);
    } catch {}
  }

  let allEvents = [];
  let state = {
    unit: 'all',
    year: 'all',
    sort: 'newest',
    watched: 'all',
    query: '',
    coverStyle: localStorage.getItem(COVER_STYLE_KEY) === 'banner' ? 'banner' : 'cover'
  };

  function buildCoverImage(ev, isBannerMode) {
    const wrap = el('div', '', 'event-cover-wrap');
    const bg = document.createElement('img');
    bg.className = 'event-bg';
    bg.loading = 'lazy';
    bg.decoding = 'async';
    bg.alt = ev.title;
    if (isBannerMode) {
      bg.src = ev.bannerUrl;
      bg.onerror = () => {
        if (!bg.dataset.fallbackTried) {
          bg.dataset.fallbackTried = '1';
          bg.src = ev.fallbackBannerUrl;
        }
      };
    } else {
      bg.src = ev.bgUrl;
      bg.onerror = () => {
        if (!bg.dataset.fallbackTried) {
          bg.dataset.fallbackTried = '1';
          bg.src = ev.bannerUrl;
        }
      };
    }
    wrap.append(bg, el('div', '', 'event-scrim'));

    if (!isBannerMode) {
      const logo = document.createElement('img');
      logo.className = 'event-logo';
      logo.loading = 'lazy';
      logo.decoding = 'async';
      logo.alt = '';
      logo.src = ev.logoUrl;
      logo.onerror = () => logo.remove();
      wrap.append(logo);
    }
    return wrap;
  }

  function createEventCard(ev, isBannerMode) {
    const card = el('article', '', 'event-card');
    card.style.setProperty('--ev-color', ev.color);
    card.tabIndex = 0;
    card.setAttribute('role', 'button');
    card.setAttribute('aria-label', `${ev.title}（${ev.unit}）`);

    const wrap = buildCoverImage(ev, isBannerMode);

    const badges = el('div', '', 'event-badges');
    badges.append(el('span', '#' + String(ev.num).padStart(3, '0'), 'event-num-badge'));
    const unitBadge = el('span', ev.unit, 'event-unit-badge');
    unitBadge.style.setProperty('--ev-color', ev.color);
    badges.append(unitBadge);

    const watchedSet = getWatchedSet();
    const done = ev.episodes.filter(ep => watchedSet.has(ep.key)).length;
    const topRight = el('div', '', 'event-top-right');
    if (ev.date) topRight.append(el('span', ev.date, 'event-date-badge'));
    if (done > 0) {
      const doneAll = done >= ev.episodes.length;
      const wBadge = el(
        'span',
        doneAll ? '✓ 已看完' : `${done}/${ev.episodes.length}`,
        'event-watched-badge' + (doneAll ? '' : ' is-partial')
      );
      topRight.append(wBadge);
    }

    wrap.append(badges, topRight);

    const body = el('div', '', 'event-card-body');
    body.append(el('h3', ev.title, 'event-card-title'));

    const foot = el('div', '', 'event-card-foot');
    const transText = ev.translatedCount === ev.episodes.length
      ? '全汉化'
      : (ev.translatedCount > 0 ? `已译 ${ev.translatedCount}/${ev.episodes.length}` : '待汉化');
    foot.append(el('span', `${ev.episodes.length} 话 · ${transText}`, 'event-card-meta'));

    const nextEp = ev.episodes.find(ep => !watchedSet.has(ep.key)) || ev.episodes[0];
    const playBtn = el('button', done > 0 && done < ev.episodes.length ? '▶ 继续' : '▶ 播放', 'event-play-btn');
    playBtn.type = 'button';
    playBtn.addEventListener('click', e => {
      e.stopPropagation();
      if (nextEp) window.openStoryByKey?.(nextEp.key);
    });
    foot.append(playBtn);
    body.append(foot);

    card.append(wrap, body);
    const openDetail = () => openEventDetail(ev);
    card.addEventListener('click', openDetail);
    card.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openDetail();
      }
    });
    return card;
  }

  function openEventDetail(ev) {
    const dialog = document.getElementById('eventDetailDialog');
    if (!dialog) return;

    const watchedSet = getWatchedSet();
    const doneCount = ev.episodes.filter(ep => watchedSet.has(ep.key)).length;
    const nextEp = ev.episodes.find(ep => !watchedSet.has(ep.key)) || ev.episodes[0];

    const shell = el('div', '', 'event-detail-shell');
    const hero = el('div', '', 'event-detail-hero');
    const bg = document.createElement('img');
    bg.className = 'event-bg';
    bg.src = ev.bgUrl;
    bg.alt = ev.title;
    const logo = document.createElement('img');
    logo.className = 'event-logo';
    logo.src = ev.logoUrl;
    logo.alt = '';
    logo.onerror = () => logo.remove();
    const closeBtn = el('button', '关闭 ×', 'event-detail-close');
    closeBtn.type = 'button';
    closeBtn.onclick = () => dialog.close();
    hero.append(bg, el('div', '', 'event-scrim'), logo, closeBtn);

    const head = el('div', '', 'event-detail-head');
    const h2 = el('h2', ev.title);
    h2.id = 'eventDetailTitle';
    const sub = el('div', '', 'event-detail-sub');
    const uPill = el('span', ev.unit, 'event-unit-badge');
    uPill.style.setProperty('--ev-color', ev.color);
    sub.append(el('span', `#${String(ev.num).padStart(3, '0')}`), uPill);
    if (ev.date) sub.append(el('span', `实装日期：${ev.date}`));
    sub.append(el('span', `共 ${ev.episodes.length} 话 · 已看 ${doneCount}/${ev.episodes.length}`));

    const actions = el('div', '', 'event-detail-actions');
    const playAllBtn = el('button', doneCount > 0 && doneCount < ev.episodes.length ? `▶ 继续播放（${nextEp?.title || ''}）` : '▶ 从序章开始播放', 'primary');
    playAllBtn.type = 'button';
    playAllBtn.onclick = () => {
      dialog.close();
      if (nextEp) window.openStoryByKey?.(nextEp.key);
    };
    actions.append(playAllBtn);

    if (window.StoryQueue?.add) {
      const queueBtn = el('button', '＋ 全部加入播放队列');
      queueBtn.type = 'button';
      queueBtn.onclick = () => {
        for (const ep of ev.episodes) window.StoryQueue.add(ep);
        queueBtn.textContent = `✓ 已加入 ${ev.episodes.length} 话到队列`;
      };
      actions.append(queueBtn);
    }
    head.append(h2, sub, actions);

    const list = el('div', '', 'event-ep-list');
    ev.episodes.forEach((ep, idx) => {
      const row = el('div', '', 'event-ep-row');
      const mainBtn = el('button', '', 'event-ep-main');
      mainBtn.type = 'button';
      mainBtn.append(
        el('span', String(idx + 1).padStart(2, '0'), 'event-ep-idx'),
        el('span', ep.title, 'event-ep-title')
      );
      mainBtn.onclick = () => {
        dialog.close();
        window.openStoryByKey?.(ep.key);
      };

      const tools = el('div', '', 'event-ep-tools');
      if (watchedSet.has(ep.key)) {
        tools.append(el('span', '已看', 'event-ep-pill is-watched'));
      }
      tools.append(el('span', ep.translated ? '已汉化' : '待汉化', 'event-ep-pill' + (ep.translated ? '' : ' is-untranslated')));
      if (window.storyDownloadButton) tools.append(window.storyDownloadButton(ep.key));
      if (window.StoryQueue?.addButton) tools.append(window.StoryQueue.addButton(ep));

      row.append(mainBtn, tools);
      list.append(row);
    });

    shell.append(hero, head, list);
    dialog.replaceChildren(shell);
    if (!dialog.open) dialog.showModal();
  }

  function renderPreviewStrip() {
    const strip = document.getElementById('eventPreviewStrip');
    if (!strip || !allEvents.length) return;
    const latest = [...allEvents].sort((a, b) => b.num - a.num).slice(0, 4);

    const head = el('div', '', 'event-preview-head');
    const titleBox = el('div');
    titleBox.append(el('small', 'OFFICIAL EVENT ARCHIVE'), el('h2', `活动剧情 · 最新官方封面（共 ${allEvents.length} 期）`));
    const moreBtn = el('button', `查看全部 ${allEvents.length} 期官方活动 →`, 'event-preview-more');
    moreBtn.type = 'button';
    moreBtn.onclick = () => {
      setGuideView('events');
      document.getElementById('eventShowcase')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
    head.append(titleBox, moreBtn);

    const grid = el('div', '', 'event-preview-grid');
    for (const ev of latest) grid.append(createEventCard(ev, false));
    strip.replaceChildren(head, grid);
  }

  function getFilteredEvents() {
    const q = norm(state.query);
    const watchedSet = getWatchedSet();
    const list = allEvents.filter(ev => {
      if (state.unit !== 'all' && ev.unit !== state.unit) return false;
      if (state.year !== 'all' && ev.year !== state.year) return false;
      if (state.watched !== 'all') {
        const done = ev.episodes.filter(ep => watchedSet.has(ep.key)).length;
        if (state.watched === 'watched' && done < ev.episodes.length) return false;
        if (state.watched === 'unwatched' && done >= ev.episodes.length) return false;
      }
      if (q) {
        const hay = norm([ev.title, ev.wikiGroup, ev.originalGroup, ev.unit, ev.date, '#' + ev.num].join(' '));
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    list.sort((a, b) => state.sort === 'oldest' ? a.num - b.num : b.num - a.num);
    return list;
  }

  function renderShowcaseGrid() {
    const grid = document.getElementById('eventGrid');
    const countEl = document.getElementById('eventShowcaseCount');
    if (!grid) return;

    const filtered = getFilteredEvents();
    const isBanner = state.coverStyle === 'banner';
    grid.classList.toggle('is-banner-mode', isBanner);
    if (countEl) countEl.textContent = `显示 ${filtered.length} / ${allEvents.length} 期官方活动`;

    if (!filtered.length) {
      grid.replaceChildren(el('div', '没有匹配到符合条件的活动剧情，请尝试更换关键词或筛选条件。', 'event-empty'));
      return;
    }

    const frag = document.createDocumentFragment();
    for (const ev of filtered) frag.append(createEventCard(ev, isBanner));
    grid.replaceChildren(frag);
  }

  function buildShowcaseUI() {
    const root = document.getElementById('eventShowcase');
    if (!root) return;

    const header = el('div', '', 'event-showcase-header');
    const titleWrap = el('div');
    titleWrap.append(el('p', 'OFFICIAL EVENT STORY GALLERY', 'eyebrow'), el('h2', '活动剧情官方封面墙'));
    const countEl = el('span', '', 'event-showcase-count');
    countEl.id = 'eventShowcaseCount';
    header.append(titleWrap, countEl);

    const toolbar = el('div', '', 'event-toolbar');
    const searchInput = document.createElement('input');
    searchInput.type = 'search';
    searchInput.placeholder = '搜索活动名、组合、年份或编号（如 #099）…';
    searchInput.value = state.query;
    searchInput.addEventListener('input', () => {
      state.query = searchInput.value;
      renderShowcaseGrid();
    });

    const years = [...new Set(allEvents.map(e => e.year).filter(Boolean))].sort((a, b) => b.localeCompare(a));
    const yearSel = document.createElement('select');
    yearSel.setAttribute('aria-label', '按年份筛选');
    yearSel.append(new Option('全部年份', 'all'));
    for (const y of years) yearSel.append(new Option(y + ' 年', y));
    yearSel.value = state.year;
    yearSel.addEventListener('change', () => {
      state.year = yearSel.value;
      renderShowcaseGrid();
    });

    const sortSel = document.createElement('select');
    sortSel.setAttribute('aria-label', '排序方式');
    sortSel.append(new Option('最新实装优先', 'newest'), new Option('最早实装优先', 'oldest'));
    sortSel.value = state.sort;
    sortSel.addEventListener('change', () => {
      state.sort = sortSel.value;
      renderShowcaseGrid();
    });

    const watchedSel = document.createElement('select');
    watchedSel.setAttribute('aria-label', '观看状态筛选');
    watchedSel.append(new Option('全部进度', 'all'), new Option('未看完', 'unwatched'), new Option('已看完', 'watched'));
    watchedSel.value = state.watched;
    watchedSel.addEventListener('change', () => {
      state.watched = watchedSel.value;
      renderShowcaseGrid();
    });

    const styleBtn = el('button', state.coverStyle === 'banner' ? '🖼 切换官方大图封面' : '🏷 切换官方相册横幅', 'event-style-toggle');
    styleBtn.type = 'button';
    styleBtn.addEventListener('click', () => {
      state.coverStyle = state.coverStyle === 'banner' ? 'cover' : 'banner';
      localStorage.setItem(COVER_STYLE_KEY, state.coverStyle);
      styleBtn.textContent = state.coverStyle === 'banner' ? '🖼 切换官方大图封面' : '🏷 切换官方相册横幅';
      renderShowcaseGrid();
    });

    toolbar.append(searchInput, yearSel, sortSel, watchedSel, styleBtn);

    const pills = el('div', '', 'event-unit-pills');
    for (const u of UNIT_META) {
      const count = u.key === 'all' ? allEvents.length : allEvents.filter(e => e.unit === u.key).length;
      if (u.key !== 'all' && count === 0) continue;
      const pill = el('button', `${u.label} (${count})`, 'event-unit-pill' + (state.unit === u.key ? ' active' : ''));
      pill.type = 'button';
      pill.style.setProperty('--pill-color', u.color);
      pill.addEventListener('click', () => {
        state.unit = u.key;
        pills.querySelectorAll('.event-unit-pill').forEach(p => p.classList.remove('active'));
        pill.classList.add('active');
        renderShowcaseGrid();
      });
      pills.append(pill);
    }

    const grid = el('div', '', 'event-grid');
    grid.id = 'eventGrid';

    root.replaceChildren(header, toolbar, pills, grid);
    renderShowcaseGrid();
  }

  async function init() {
    await (window.storyNavigationReady || Promise.resolve());

    const [catalog, ref, order] = await Promise.all([
      window.navigationCatalog ? Promise.resolve(window.navigationCatalog) : fetch('/data/catalog.json').then(r => r.json()),
      fetch('/guide-reference.json').then(r => r.json()).catch(() => ({})),
      fetch('/navigation-order.json').then(r => r.json()).catch(() => ({}))
    ]);

    const groupToUnit = new Map();
    const groupToDate = new Map();
    for (const u of (ref.events || [])) {
      for (const e of (u.entries || [])) {
        for (const g of [e.title, ...(e.groups || [])]) {
          const k = norm(g);
          if (k && !groupToUnit.has(k)) groupToUnit.set(k, u.unit);
          if (k && e.date && !groupToDate.has(k)) groupToDate.set(k, e.date);
        }
      }
    }
    for (const yr of (ref.timeline || [])) {
      for (const e of (yr.entries || [])) {
        for (const g of [e.title, ...(e.groups || [])]) {
          const k = norm(g);
          if (k && e.date && !groupToDate.has(k)) groupToDate.set(k, e.date);
        }
      }
    }

    const evMap = new Map();
    for (const row of (catalog || [])) {
      const m = String(row.key || '').match(/^game_event_communications\/4001(\d{3})/);
      if (!m) continue;
      const num = Number(m[1]);
      if (!evMap.has(num)) {
        evMap.set(num, {
          num,
          code: String(num).padStart(5, '0'),
          title: row.group || `活动 #${num}`,
          wikiGroup: row.wikiGroup || '',
          originalGroup: row.originalGroup || '',
          episodes: []
        });
      }
      evMap.get(num).episodes.push(row);
    }

    allEvents = [...evMap.values()].map(ev => {
      const keys = [ev.title, ev.wikiGroup, ev.originalGroup].filter(Boolean).map(norm);
      const unit = keys.map(k => groupToUnit.get(k)).find(Boolean) || '越境 / 283全员';
      const date = keys.map(k => groupToDate.get(k)).find(Boolean) || order?.dates?.[ev.title] || '';
      const episodes = sortEpisodes(ev.episodes);
      return {
        ...ev,
        unit,
        color: UNIT_COLOR_MAP.get(unit) || '#2b6e99',
        date,
        year: /^\d{4}/.test(date) ? date.slice(0, 4) : '',
        bgUrl: '/asset-original/images/content/produce_marathons/bg/' + ev.code + '.jpg',
        logoUrl: '/asset-original/images/content/produce_marathons/logo/' + ev.code + '.png',
        bannerUrl: bannerUrlFor(ev.code),
        fallbackBannerUrl: '/asset-original/images/content/game_event/banner/' + ev.code + '.png',
        episodes,
        translatedCount: episodes.filter(ep => ep.translated).length
      };
    }).sort((a, b) => b.num - a.num);

    const switcherBtns = document.querySelectorAll('.guide-view-tab[data-guide-view]');
    switcherBtns.forEach(btn => {
      if (btn.dataset.guideView === 'events') {
        btn.textContent = `✦ 活动剧情 · 官方封面 (${allEvents.length})`;
      }
      btn.addEventListener('click', () => setGuideView(btn.dataset.guideView));
    });

    const shortcut = document.getElementById('openEventsShortcut');
    shortcut?.addEventListener('click', e => {
      e.preventDefault();
      setGuideView('events');
      document.getElementById('eventShowcase')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

    const detailDialog = document.getElementById('eventDetailDialog');
    detailDialog?.addEventListener('click', e => {
      if (e.target === detailDialog) detailDialog.close();
    });

    // Refresh watched badges after closing the story viewer
    document.getElementById('viewer')?.addEventListener('close', () => {
      renderPreviewStrip();
      renderShowcaseGrid();
    });

    renderPreviewStrip();
    buildShowcaseUI();

    const params = new URLSearchParams(location.search);
    if (params.get('view') === 'events') {
      setGuideView('events');
    }
  }

  init().catch(err => {
    console.error('[event-gallery] init failed:', err);
  });
})();
