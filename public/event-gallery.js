(() => {
  const UNIT_META = [
    { key: 'all', label: '全部活动', color: '#2b6e99', glow: '#38bdf8', shadow: 'rgba(56,189,248,0.4)' },
    { key: 'illumination STARS', label: 'illumination STARS', color: '#f5b800', glow: '#fde047', shadow: 'rgba(245,184,0,0.42)' },
    { key: 'L’Antica', label: 'L’Antica', color: '#8b5cf6', glow: '#c4b5fd', shadow: 'rgba(139,92,246,0.42)' },
    { key: '放课后 CLIMAX GIRLS', label: '放课后 CLIMAX GIRLS', color: '#f97316', glow: '#fdba74', shadow: 'rgba(249,115,22,0.42)' },
    { key: 'ALSTROEMERIA', label: 'ALSTROEMERIA', color: '#ec4899', glow: '#f9a8d4', shadow: 'rgba(236,72,153,0.42)' },
    { key: 'Straylight', label: 'Straylight', color: '#ef4444', glow: '#fca5a5', shadow: 'rgba(239,68,68,0.42)' },
    { key: 'noctchill', label: 'noctchill', color: '#06b6d4', glow: '#67e8f9', shadow: 'rgba(6,182,212,0.42)' },
    { key: 'SHHis', label: 'SHHis', color: '#10b981', glow: '#6ee7b7', shadow: 'rgba(16,185,129,0.42)' },
    { key: 'CoMETIK', label: 'CoMETIK', color: '#475569', glow: '#94a3b8', shadow: 'rgba(71,85,105,0.42)' },
    { key: '越境 / 283全员', label: '越境 / 283全员', color: '#6366f1', glow: '#a5b4fc', shadow: 'rgba(99,102,241,0.42)' }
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
    const viewMode = mode === 'events' ? 'events' : (mode === 'special' ? 'special' : 'overview');
    document.body.classList.toggle('events-view-active', viewMode === 'events');
    document.body.classList.toggle('special-view-active', viewMode === 'special');
    const showcase = document.getElementById('eventShowcase');
    const specialShowcase = document.getElementById('specialShowcase');
    if (showcase) showcase.hidden = viewMode !== 'events';
    if (specialShowcase) specialShowcase.hidden = viewMode !== 'special';
    if (viewMode === 'events') {
      requestAnimationFrame(() => document.querySelector('#eventShowcase .event-unit-pills')?._marqueeCtrl?.measure());
    } else if (viewMode === 'special') {
      requestAnimationFrame(() => document.querySelector('#specialShowcase .event-unit-pills')?._marqueeCtrl?.measure());
    }
    document.querySelectorAll('.guide-view-tab[data-guide-view]').forEach(btn => {
      const active = btn.dataset.guideView === viewMode;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    try {
      const url = new URL(location.href);
      if (viewMode === 'overview') {
        url.searchParams.delete('view');
      } else {
        url.searchParams.set('view', viewMode);
        url.hash = '';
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
    hero.style.setProperty('--ev-color', ev.color || '#2b6e99');
    const mountTypoHero = () => {
      const typo = el('div', '', 'special-typographic-cover');
      typo.dataset.code = ev.code || '';
      typo.append(el('span', ev.unit || '特殊剧情', 'special-typo-cat'), el('span', ev.title, 'special-typo-title'));
      hero.prepend(typo);
    };
    if (ev.bgUrl) {
      const bg = document.createElement('img');
      bg.className = 'event-bg';
      bg.src = ev.bgUrl;
      bg.alt = ev.title;
      bg.onerror = () => { bg.remove(); mountTypoHero(); };
      hero.append(bg, el('div', '', 'event-scrim'));
      if (ev.logoUrl) {
        const logo = document.createElement('img');
        logo.className = 'event-logo';
        logo.src = ev.logoUrl;
        logo.alt = '';
        logo.onerror = () => logo.remove();
        hero.append(logo);
      }
    } else {
      mountTypoHero();
    }
    const closeBtn = el('button', '关闭 ×', 'event-detail-close');
    closeBtn.type = 'button';
    closeBtn.onclick = () => dialog.close();
    hero.append(closeBtn);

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

    const pills = el('div', '', 'event-unit-pills is-marquee');
    const buildGroup = (isClone) => {
      const grp = el('div', '', 'event-marquee-group');
      if (isClone) grp.setAttribute('aria-hidden', 'true');
      for (const u of UNIT_META) {
        const count = u.key === 'all' ? allEvents.length : allEvents.filter(e => e.unit === u.key).length;
        if (u.key !== 'all' && count === 0) continue;
        const pill = el('button', '', 'event-unit-pill' + (state.unit === u.key ? ' active' : ''));
        pill.type = 'button';
        pill.dataset.unit = u.key;
        if (isClone) pill.tabIndex = -1;
        pill.style.setProperty('--pill-color', u.color);
        pill.style.setProperty('--pill-glow', u.glow || u.color);
        pill.style.setProperty('--pill-shadow', u.shadow || 'rgba(43,110,153,0.38)');
        pill.append(el('span', '', 'event-unit-dot'), el('span', `${u.label} (${count})`));
        grp.append(pill);
      }
      return grp;
    };
    const belt = el('div', '', 'event-marquee-belt');
    belt.append(buildGroup(false), buildGroup(true));
    pills.append(belt);

    setupUnitMarquee(pills, root);

    pills.querySelectorAll('.event-unit-pill').forEach(pill => {
      pill.addEventListener('click', e => {
        if (e.detail > 0 && pills.classList.contains('is-marquee') && pills._marqueeCtrl?.dragMoved) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        state.unit = pill.dataset.unit;
        pills.querySelectorAll('.event-unit-pill').forEach(p => {
          p.classList.toggle('active', p.dataset.unit === state.unit);
        });
        renderShowcaseGrid();
      });
    });

    const grid = el('div', '', 'event-grid');
    grid.id = 'eventGrid';

    root.replaceChildren(header, toolbar, pills, grid);
    renderShowcaseGrid();
    requestAnimationFrame(() => pills._marqueeCtrl?.measure());
  }

  function setupUnitMarquee(track, showcaseRoot) {
    if (!track || track._marqueeCtrl) return;
    const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const ctrl = {
      offset: 0,
      halfW: 0,
      speedPxPerSec: 38,
      hovering: false,
      dragging: false,
      dragMoved: false,
      pointerId: null,
      startX: 0,
      lastX: 0,
      velocity: 0,
      lastTs: 0,
      raf: 0,
      resumeTimer: 0
    };

    const wrapOffset = () => {
      if (ctrl.halfW <= 0) return;
      ctrl.offset = ((ctrl.offset % ctrl.halfW) + ctrl.halfW) % ctrl.halfW;
    };

    const measure = () => {
      const belt = track.querySelector('.event-marquee-belt');
      const grp = belt?.querySelector('.event-marquee-group');
      const cloneGrp = belt?.querySelectorAll('.event-marquee-group')?.[1];
      const naturalW = grp ? grp.scrollWidth : 0;
      const availW = track.clientWidth || 0;
      const shouldMarquee = naturalW > 0 && availW > 0 && naturalW > availW + 8;
      track.classList.toggle('is-marquee', shouldMarquee);
      if (cloneGrp) cloneGrp.hidden = !shouldMarquee;
      if (!shouldMarquee) {
        ctrl.halfW = 0;
        ctrl.offset = 0;
        ctrl.velocity = 0;
        if (belt) belt.style.transform = '';
        return;
      }
      ctrl.halfW = grp ? grp.offsetWidth : 0;
      wrapOffset();
    };

    const applyTransform = () => {
      const belt = track.querySelector('.event-marquee-belt');
      if (belt) belt.style.transform = `translate3d(${(-ctrl.offset).toFixed(2)}px, 0, 0)`;
    };

    const tick = (now) => {
      ctrl.raf = requestAnimationFrame(tick);
      if (document.hidden || showcaseRoot?.hidden || !track.classList.contains('is-marquee')) {
        ctrl.lastTs = now;
        return;
      }
      if (ctrl.halfW <= 0) measure();
      if (ctrl.halfW <= 0) return;

      const dt = ctrl.lastTs ? Math.min(0.05, (now - ctrl.lastTs) / 1000) : 0.016;
      ctrl.lastTs = now;

      if (ctrl.pointerId !== null) {
        applyTransform();
        return;
      }

      if (Math.abs(ctrl.velocity) > 0.35) {
        ctrl.offset -= ctrl.velocity * dt;
        ctrl.velocity *= Math.pow(0.06, dt);
        wrapOffset();
        applyTransform();
        return;
      } else {
        ctrl.velocity = 0;
      }

      if (!ctrl.hovering && !reducedMotion) {
        ctrl.offset += ctrl.speedPxPerSec * dt;
        wrapOffset();
        applyTransform();
      }
    };

    track.addEventListener('pointerenter', (e) => {
      if (e.pointerType === 'mouse') ctrl.hovering = true;
    });
    track.addEventListener('pointerleave', (e) => {
      if (e.pointerType === 'mouse') ctrl.hovering = false;
    });

    track.addEventListener('pointerdown', (e) => {
      if (!track.classList.contains('is-marquee')) return;
      if (!e.isPrimary || e.button !== 0 || ctrl.pointerId !== null) return;
      clearTimeout(ctrl.resumeTimer);
      ctrl.pointerId = e.pointerId;
      ctrl.dragMoved = false;
      ctrl.startX = e.clientX;
      ctrl.lastX = e.clientX;
      ctrl.velocity = 0;
      if (ctrl.halfW <= 0) measure();
    });

    track.addEventListener('pointermove', (e) => {
      if (e.pointerId !== ctrl.pointerId) return;
      if (!ctrl.dragging) {
        if (Math.abs(e.clientX - ctrl.startX) <= 5) return;
        ctrl.dragging = true;
        ctrl.dragMoved = true;
        track.classList.add('is-dragging');
        try { track.setPointerCapture(e.pointerId); } catch {}
      }
      const dx = e.clientX - ctrl.lastX;
      ctrl.lastX = e.clientX;
      ctrl.offset -= dx;
      ctrl.velocity = dx * 28;
      wrapOffset();
      applyTransform();
    });

    const endDrag = (e) => {
      if (e.pointerId !== ctrl.pointerId) return;
      const wasDragging = ctrl.dragging;
      ctrl.pointerId = null;
      ctrl.dragging = false;
      track.classList.remove('is-dragging');
      if (wasDragging && track.hasPointerCapture(e.pointerId)) {
        track.releasePointerCapture(e.pointerId);
      }
      if (e.type === 'pointercancel') ctrl.velocity = 0;
      if (e.pointerType !== 'mouse') {
        ctrl.hovering = true;
        clearTimeout(ctrl.resumeTimer);
        ctrl.resumeTimer = setTimeout(() => { ctrl.hovering = false; }, 1200);
      }
    };
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', endDrag);

    track.addEventListener('wheel', (e) => {
      if (!track.classList.contains('is-marquee')) return;
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (!delta) return;
      e.preventDefault();
      if (ctrl.halfW <= 0) measure();
      ctrl.offset += delta * 0.7;
      wrapOffset();
      applyTransform();
    }, { passive: false });

    window.addEventListener('resize', measure, { passive: true });
    ctrl.measure = measure;
    track._marqueeCtrl = ctrl;
    ctrl.raf = requestAnimationFrame(tick);
  }

  async function init() {
    await (window.storyNavigationReady || Promise.resolve());

    const [catalog, ref, order, coverMap] = await Promise.all([
      window.navigationCatalog ? Promise.resolve(window.navigationCatalog) : fetch('/data/catalog.json').then(r => r.json()),
      fetch('/guide-reference.json').then(r => r.json()).catch(() => ({})),
      fetch('/navigation-order.json').then(r => r.json()).catch(() => ({})),
      fetch('/data/event-cover-map.json').then(r => r.json()).catch(() => ({}))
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

    const gameEventIds = coverMap?.gameEventIds || {};
    const rewardCardArt = coverMap?.rewardCardArt || {};
    const specialListIds = coverMap?.specialListIds || {};
    const embeddedMeta = coverMap?.eventMeta || {};

    allEvents = [...evMap.values()].map(ev => {
      const keys = [ev.title, ev.wikiGroup, ev.originalGroup].filter(Boolean).map(norm);
      const fallbackMeta = embeddedMeta[String(ev.num)] || {};
      const unit = keys.map(k => groupToUnit.get(k)).find(Boolean) || fallbackMeta.unit || '越境 / 283全员';
      const date = keys.map(k => groupToDate.get(k)).find(Boolean) || order?.dates?.[ev.title] || fallbackMeta.date || '';
      const episodes = sortEpisodes(ev.episodes);
      const marathonId = gameEventIds[String(ev.num)];
      const reward = rewardCardArt[String(ev.num)];
      let bgUrl = '', logoUrl = '', bUrl = '', fbUrl = '';
      if (marathonId) {
        const mCode = String(marathonId).padStart(5, '0');
        bgUrl = '/asset-original/images/content/produce_marathons/bg/' + mCode + '.jpg';
        logoUrl = '/asset-original/images/content/produce_marathons/logo/' + mCode + '.png';
        bUrl = bannerUrlFor(mCode);
        fbUrl = '/asset-original/images/content/game_event/banner/' + mCode + '.png';
      } else if (reward?.imagePath) {
        bgUrl = '/asset-original/' + reward.imagePath;
        logoUrl = '';
        bUrl = bgUrl;
        fbUrl = bgUrl;
      } else {
        bgUrl = '/asset-original/images/content/produce_marathons/bg/' + ev.code + '.jpg';
        logoUrl = '/asset-original/images/content/produce_marathons/logo/' + ev.code + '.png';
        bUrl = bannerUrlFor(ev.code);
        fbUrl = '/asset-original/images/content/game_event/banner/' + ev.code + '.png';
      }
      return {
        ...ev,
        unit,
        color: UNIT_COLOR_MAP.get(unit) || '#2b6e99',
        date,
        year: /^\d{4}/.test(date) ? date.slice(0, 4) : '',
        bgUrl,
        logoUrl,
        bannerUrl: bUrl,
        fallbackBannerUrl: fbUrl,
        episodes,
        translatedCount: episodes.filter(ep => ep.translated).length
      };
    }).sort((a, b) => b.num - a.num);

    const SPECIAL_CATS = [
      { key: 'all', label: '全部特殊剧情', color: '#2b6e99', glow: '#38bdf8', shadow: 'rgba(56,189,248,0.4)' },
      { key: '生日特别剧情', label: '生日特别剧情', color: '#ec4899', glow: '#f9a8d4', shadow: 'rgba(236,72,153,0.4)' },
      { key: '周年与纪念日', label: '周年与纪念日', color: '#8b5cf6', glow: '#c4b5fd', shadow: 'rgba(139,92,246,0.4)' },
      { key: '愚人节与特别企划', label: '愚人节与特别企划', color: '#0ea5e9', glow: '#7dd3fc', shadow: 'rgba(14,165,233,0.4)' },
      { key: '情人节 / 白情', label: '情人节 / 白情', color: '#f43f5e', glow: '#fda4af', shadow: 'rgba(244,63,94,0.4)' },
      { key: '圣诞 / 七夕 / 万圣', label: '圣诞 / 七夕 / 万圣', color: '#f59e0b', glow: '#fcd34d', shadow: 'rgba(245,158,11,0.4)' },
      { key: '特别短剧', label: '特别短剧', color: '#10b981', glow: '#6ee7b7', shadow: 'rgba(16,185,129,0.4)' }
    ];
    const SPECIAL_COLOR_MAP = new Map(SPECIAL_CATS.map(c => [c.key, c.color]));
    const SPECIAL_BG_POOL = ['5000101','5000102','5000103','5000104','5000201','5000401','5000601','5001201','5001601','5002201','5002401','5002601','5003201','5003701'];

    const classifySpecial = (code, title) => {
      if (/^490200[1-8]$|^4902101$/.test(code) || /生日/.test(title)) return '生日特别剧情';
      if (/Anniversary|シャイニーの日|1stLIVE|15周年|PARTY|周年/i.test(title)) return '周年与纪念日';
      if (/Endless×Loop|Secret×Rose|World×Code|Detective×Murder|ジ・エピソード|面談|愚人节/i.test(title)) return '愚人节与特别企划';
      if (/情人节|ホワイトデー|白色情人节|季节活动|节日礼物/.test(title)) return '情人节 / 白情';
      if (/圣诞|七夕|万圣|节日与纪念日/.test(title)) return '圣诞 / 七夕 / 万圣';
      return '特别短剧';
    };

    const specialCoverFor = (code, albumGroups) => {
      const agList = [...albumGroups];
      const pres = agList.map(g => g.match(/^present_event_(\d+)$/)?.[1]).find(Boolean);
      if (pres) {
        return {
          cardUrl: '/asset-original/images/content/present_events/album_banner/' + pres + '.png',
          heroUrl: '/asset-original/images/content/present_events/bg/' + pres + '.jpg',
          isBanner: true
        };
      }
      const me1 = agList.map(g => g.match(/^(?:seasonal_event_|seasonal_present_event_)(1000[12])$/)?.[1]).find(Boolean);
      if (me1) {
        const u = '/asset-original/images/content/mission_events/album_banner/' + me1 + '.png';
        return { cardUrl: u, heroUrl: u, isBanner: true };
      }
      const me2p = agList.map(g => g.match(/^seasonal_present_event_(1000\d)$/)?.[1]).find(Boolean);
      if (me2p) {
        const u = '/asset-original/images/content/mission_events_2/album_banner/' + me2p + '.png';
        return { cardUrl: u, heroUrl: u, isBanner: true };
      }
      const me2s = agList.map(g => g.match(/^seasonal_event_(14|19|24|29)$/)?.[1]).find(Boolean);
      if (me2s) {
        const u = '/asset-original/images/content/mission_events_2/album_banner/1000' + me2s + '.png';
        return { cardUrl: u, heroUrl: u, isBanner: true };
      }
      const listId = specialListIds[code];
      if (listId) {
        const u = '/asset-original/images/content/special_communication_lists/album_banner/' + String(listId).padStart(5, '0') + '.png';
        return { cardUrl: u, heroUrl: u, isBanner: true };
      }
      if (albumGroups.has('birthday_event') || /^490200[1-8]$|^4902101$/.test(code)) {
        const idx = ((Number(code) % 28) + 1);
        const u = '/asset-original/images/content/characters/birthday_banner/' + String(idx).padStart(3, '0') + '.png';
        return { cardUrl: u, heroUrl: u, isBanner: true };
      }
      const bgId = SPECIAL_BG_POOL[Number(code) % SPECIAL_BG_POOL.length];
      const u = '/asset-original/images/content/special_communications/bg/' + bgId + '.jpg';
      return { cardUrl: u, heroUrl: u, isBanner: false };
    };

    const spMap = new Map();
    for (const row of (catalog || [])) {
      const m = String(row.key || '').match(/^special_communications\/(\d{7})/);
      if (!m) continue;
      const code = m[1];
      if (!spMap.has(code)) {
        spMap.set(code, { code, groupCounts: new Map(), albumGroups: new Set(), episodes: [] });
      }
      const entry = spMap.get(code);
      entry.episodes.push(row);
      if (row.albumGroup) entry.albumGroups.add(row.albumGroup);
      const g = row.group || '特别短剧';
      entry.groupCounts.set(g, (entry.groupCounts.get(g) || 0) + 1);
    }

    const allSpecials = [...spMap.values()].map(sp => {
      const bestGroup = [...sp.groupCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || sp.code;
      const unit = classifySpecial(sp.code, bestGroup);
      const episodes = sortEpisodes(sp.episodes);
      const cov = specialCoverFor(sp.code, sp.albumGroups);
      return {
        num: Number(sp.code),
        code: sp.code,
        title: bestGroup,
        unit,
        color: SPECIAL_COLOR_MAP.get(unit) || '#2b6e99',
        date: '',
        bgUrl: cov.heroUrl,
        cardUrl: cov.cardUrl,
        isBanner: cov.isBanner,
        logoUrl: '',
        isSpecial: true,
        episodes,
        translatedCount: episodes.filter(ep => ep.translated).length
      };
    }).sort((a, b) => b.num - a.num);

    const spState = { cat: 'all', sort: 'newest', watched: 'all', query: '' };

    const createSpecialCard = (sp) => {
      const card = el('article', '', 'event-card');
      card.style.setProperty('--ev-color', sp.color);
      card.tabIndex = 0;
      card.setAttribute('role', 'button');
      card.setAttribute('aria-label', `${sp.title}（${sp.unit}）`);

      const wrap = el('div', '', 'event-cover-wrap ' + (sp.isBanner ? 'is-special-banner' : 'is-special-bg'));
      const mountTypo = () => {
        const typo = el('div', '', 'special-typographic-cover');
        typo.dataset.code = sp.code.slice(-3);
        typo.append(el('span', sp.unit, 'special-typo-cat'), el('span', sp.title, 'special-typo-title'));
        wrap.prepend(typo);
      };
      if (sp.cardUrl) {
        const bg = document.createElement('img');
        bg.className = 'event-bg';
        bg.loading = 'lazy';
        bg.decoding = 'async';
        bg.alt = sp.title;
        bg.src = sp.cardUrl;
        bg.onerror = () => { bg.remove(); mountTypo(); };
        wrap.append(bg, el('div', '', 'event-scrim'));
      } else {
        mountTypo();
      }

      const badges = el('div', '', 'event-badges');
      badges.append(el('span', '#' + sp.code, 'event-num-badge'));
      const unitBadge = el('span', sp.unit, 'event-unit-badge');
      unitBadge.style.setProperty('--ev-color', sp.color);
      badges.append(unitBadge);

      const watchedSet = getWatchedSet();
      const done = sp.episodes.filter(ep => watchedSet.has(ep.key)).length;
      const topRight = el('div', '', 'event-top-right');
      if (done > 0) {
        const doneAll = done >= sp.episodes.length;
        topRight.append(el('span', doneAll ? '✓ 已看完' : `${done}/${sp.episodes.length}`, 'event-watched-badge' + (doneAll ? '' : ' is-partial')));
      }
      wrap.append(badges, topRight);

      const body = el('div', '', 'event-card-body');
      body.append(el('h3', sp.title, 'event-card-title'));
      const foot = el('div', '', 'event-card-foot');
      const transText = sp.translatedCount === sp.episodes.length ? '全汉化' : (sp.translatedCount > 0 ? `已译 ${sp.translatedCount}/${sp.episodes.length}` : '待汉化');
      foot.append(el('span', `${sp.episodes.length} 话 · ${transText}`, 'event-card-meta'));

      const nextEp = sp.episodes.find(ep => !watchedSet.has(ep.key)) || sp.episodes[0];
      const playBtn = el('button', done > 0 && done < sp.episodes.length ? '▶ 继续' : '▶ 播放', 'event-play-btn');
      playBtn.type = 'button';
      playBtn.addEventListener('click', e => {
        e.stopPropagation();
        if (nextEp) window.openStoryByKey?.(nextEp.key);
      });
      foot.append(playBtn);
      body.append(foot);

      card.append(wrap, body);
      const openDetail = () => openEventDetail(sp);
      card.addEventListener('click', openDetail);
      card.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(); }
      });
      return card;
    };

    const renderSpecialGrid = () => {
      const grid = document.getElementById('specialGrid');
      const countEl = document.getElementById('specialShowcaseCount');
      if (!grid) return;
      const q = norm(spState.query);
      const watchedSet = getWatchedSet();
      const filtered = allSpecials.filter(sp => {
        if (spState.cat !== 'all' && sp.unit !== spState.cat) return false;
        if (spState.watched !== 'all') {
          const done = sp.episodes.filter(ep => watchedSet.has(ep.key)).length;
          if (spState.watched === 'watched' && done < sp.episodes.length) return false;
          if (spState.watched === 'unwatched' && done >= sp.episodes.length) return false;
        }
        if (q) {
          const hay = norm([sp.title, sp.unit, sp.code].join(' '));
          if (!hay.includes(q)) return false;
        }
        return true;
      }).sort((a, b) => spState.sort === 'oldest' ? a.num - b.num : b.num - a.num);

      if (countEl) countEl.textContent = `显示 ${filtered.length} / ${allSpecials.length} 期特殊剧情`;
      if (!filtered.length) {
        grid.replaceChildren(el('div', '没有匹配到符合条件的特殊剧情，请尝试更换关键词或筛选条件。', 'event-empty'));
        return;
      }
      const frag = document.createDocumentFragment();
      for (const sp of filtered) frag.append(createSpecialCard(sp));
      grid.replaceChildren(frag);
    };

    const buildSpecialShowcaseUI = () => {
      const root = document.getElementById('specialShowcase');
      if (!root) return;
      const header = el('div', '', 'event-showcase-header');
      const titleWrap = el('div');
      titleWrap.append(el('p', 'SPECIAL COMMUNICATION ARCHIVE', 'eyebrow'), el('h2', '特殊剧情封面墙'));
      const countEl = el('span', '', 'event-showcase-count');
      countEl.id = 'specialShowcaseCount';
      header.append(titleWrap, countEl);

      const toolbar = el('div', '', 'event-toolbar');
      const searchInput = document.createElement('input');
      searchInput.type = 'search';
      searchInput.placeholder = '搜索生日、周年、愚人节、节日剧情或编号…';
      searchInput.value = spState.query;
      searchInput.addEventListener('input', () => { spState.query = searchInput.value; renderSpecialGrid(); });

      const sortSel = document.createElement('select');
      sortSel.setAttribute('aria-label', '排序方式');
      sortSel.append(new Option('最新编号优先', 'newest'), new Option('最早编号优先', 'oldest'));
      sortSel.value = spState.sort;
      sortSel.addEventListener('change', () => { spState.sort = sortSel.value; renderSpecialGrid(); });

      const watchedSel = document.createElement('select');
      watchedSel.setAttribute('aria-label', '观看状态筛选');
      watchedSel.append(new Option('全部进度', 'all'), new Option('未看完', 'unwatched'), new Option('已看完', 'watched'));
      watchedSel.value = spState.watched;
      watchedSel.addEventListener('change', () => { spState.watched = watchedSel.value; renderSpecialGrid(); });

      toolbar.append(searchInput, sortSel, watchedSel);

      const pills = el('div', '', 'event-unit-pills is-marquee');
      const buildGroup = (isClone) => {
        const grp = el('div', '', 'event-marquee-group');
        if (isClone) grp.setAttribute('aria-hidden', 'true');
        for (const c of SPECIAL_CATS) {
          const count = c.key === 'all' ? allSpecials.length : allSpecials.filter(s => s.unit === c.key).length;
          if (c.key !== 'all' && count === 0) continue;
          const pill = el('button', '', 'event-unit-pill' + (spState.cat === c.key ? ' active' : ''));
          pill.type = 'button';
          pill.dataset.unit = c.key;
          if (isClone) pill.tabIndex = -1;
          pill.style.setProperty('--pill-color', c.color);
          pill.style.setProperty('--pill-glow', c.glow || c.color);
          pill.style.setProperty('--pill-shadow', c.shadow || 'rgba(43,110,153,0.38)');
          pill.append(el('span', '', 'event-unit-dot'), el('span', `${c.label} (${count})`));
          grp.append(pill);
        }
        return grp;
      };
      const belt = el('div', '', 'event-marquee-belt');
      belt.append(buildGroup(false), buildGroup(true));
      pills.append(belt);
      setupUnitMarquee(pills, root);

      pills.querySelectorAll('.event-unit-pill').forEach(pill => {
        pill.addEventListener('click', e => {
          if (e.detail > 0 && pills.classList.contains('is-marquee') && pills._marqueeCtrl?.dragMoved) {
            e.preventDefault();
            e.stopPropagation();
            return;
          }
          spState.cat = pill.dataset.unit;
          pills.querySelectorAll('.event-unit-pill').forEach(p => p.classList.toggle('active', p.dataset.unit === spState.cat));
          renderSpecialGrid();
        });
      });

      const grid = el('div', '', 'event-grid is-banner-mode');
      grid.id = 'specialGrid';
      root.replaceChildren(header, toolbar, pills, grid);
      renderSpecialGrid();
      requestAnimationFrame(() => pills._marqueeCtrl?.measure());
    };

    const switcherBtns = document.querySelectorAll('.guide-view-tab[data-guide-view]');
    switcherBtns.forEach(btn => {
      if (btn.dataset.guideView === 'events') {
        btn.textContent = `✦ 游戏活动 (${allEvents.length})`;
      } else if (btn.dataset.guideView === 'special') {
        btn.textContent = `✦ 特殊剧情 (${allSpecials.length})`;
      }
      btn.addEventListener('click', () => setGuideView(btn.dataset.guideView));
    });

    const shortcut = document.getElementById('openEventsShortcut');
    shortcut?.addEventListener('click', e => {
      e.preventDefault();
      setGuideView('events');
      document.getElementById('eventShowcase')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

    const specialShortcut = document.getElementById('openSpecialShortcut');
    specialShortcut?.addEventListener('click', e => {
      e.preventDefault();
      setGuideView('special');
      document.getElementById('specialShowcase')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

    const detailDialog = document.getElementById('eventDetailDialog');
    detailDialog?.addEventListener('click', e => {
      if (e.target === detailDialog) detailDialog.close();
    });

    // Refresh watched badges after closing the story viewer
    document.getElementById('viewer')?.addEventListener('close', () => {
      renderPreviewStrip();
      renderShowcaseGrid();
      renderSpecialGrid();
    });

    renderPreviewStrip();
    buildShowcaseUI();
    buildSpecialShowcaseUI();

    const params = new URLSearchParams(location.search);
    if (params.get('view') === 'events') {
      setGuideView('events');
    } else if (params.get('view') === 'special') {
      setGuideView('special');
    }
  }

  init().catch(err => {
    console.error('[event-gallery] init failed:', err);
  });
})();
