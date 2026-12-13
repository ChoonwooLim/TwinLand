/* ==========================================================================
   Hanam Deokpung Oncheon 2 — Collapsible Parcel Panel
   Vanilla JS · Zero dependencies · Safe DOM (no raw innerHTML)
   Public API: window.HanamLotPanel = { mount(options), update(state), close() }
   ========================================================================== */
(function (global) {
  'use strict';

  var SVG_NS = 'http://www.w3.org/2000/svg';
  var VALID_MODES = { union: true, lots: true, plan: true };

  var I18N = {
    ko: {
      panelRegion: '지번 목록 패널',
      eyebrow: '하남 덕풍동 · 온천2지구',
      title: '지번 목록',
      closeLabel: '지번 목록 닫기',
      modeGroup: '표시 모드 선택',
      modeUnion: '통합 영역',
      modeLots: '지번별',
      modePlan: '설계안',
      summaryRegion: '선택 지번 요약',
      metricArea: '선택 면적',
      metricSelected: '선택 / 전체',
      metricParts: '영역 수',
      mappedCount: function (mapped, total) {
        return '경계 확인 ' + mapped + '필지';
      },
      unresolvedCount: function (count) {
        return '미매핑 ' + count;
      },
      searchLabel: '지번 검색',
      searchPlaceholder: '지번 검색 (예: 301-49)',
      searchClear: '검색어 지우기',
      listTotal: function (total) {
        return '전체 ' + total + '필지';
      },
      listFiltered: function (shown, total) {
        return '검색 ' + shown + ' / ' + total;
      },
      selectAll: '전체 선택',
      clearAll: '선택 해제',
      addToggle: '지번 일괄 입력',
      addHint: '쉼표나 줄바꿈으로 구분하세요. 입력한 필지만 선택합니다.',
      addPlaceholder: '예: 301-48, 301-49\n302-1',
      addInputLabel: '추가할 지번 목록',
      addSubmit: '입력 지번 선택',
      addSubmitting: '추가 중…',
      addClear: '지우기',
      addEmptyWarn: '추가할 지번을 입력하세요.',
      addDoneFallback: '지번 입력이 처리되었습니다.',
      addErrorFallback: '지번 추가 중 오류가 발생했습니다.',
      focusLot: function (label) {
        return label + ' 위치로 이동';
      },
      lotAreaApproxTitle: '도형 근사 면적',
      unresolvedTitle: '경계 미연동 지번',
      emptyNoLots: '표시할 지번이 없습니다.',
      emptyNoMatch: '검색어와 일치하는 지번이 없습니다.',
      resetBtn: '기본값 복원',
      exportBtn: 'GeoJSON 내보내기',
      exportDisabledTitle: '내보낼 매핑 지번을 1개 이상 선택하세요.'
    },
    en: {
      panelRegion: 'Parcel list panel',
      eyebrow: 'Hanam Deokpung Oncheon 2',
      title: 'Parcel List',
      closeLabel: 'Close parcel list',
      modeGroup: 'Display mode',
      modeUnion: 'Union',
      modeLots: 'By Parcel',
      modePlan: 'Plan Line',
      summaryRegion: 'Selected parcel summary',
      metricArea: 'Selected Area',
      metricSelected: 'Selected / Mapped',
      metricParts: 'Parts',
      mappedCount: function (mapped, total) {
        return 'Mapped ' + mapped + ' / ' + total;
      },
      unresolvedCount: function (count) {
        return 'Unresolved ' + count;
      },
      searchLabel: 'Search parcels',
      searchPlaceholder: 'Search parcel (e.g. 301-49)',
      searchClear: 'Clear search',
      listTotal: function (total) {
        return total + (total === 1 ? ' parcel' : ' parcels');
      },
      listFiltered: function (shown, total) {
        return shown + ' of ' + total + ' shown';
      },
      selectAll: 'Select all',
      clearAll: 'Clear',
      addToggle: 'Add multiple parcels',
      addHint: 'Paste parcel numbers separated by commas or new lines.',
      addPlaceholder: 'e.g. 301-48, 301-49\n302-1',
      addInputLabel: 'Parcel numbers to add',
      addSubmit: 'Select entered lots',
      addSubmitting: 'Adding…',
      addClear: 'Clear',
      addEmptyWarn: 'Enter one or more parcel numbers.',
      addDoneFallback: 'Parcel input processed.',
      addErrorFallback: 'Unable to process parcel input.',
      focusLot: function (label) {
        return 'Focus parcel ' + label;
      },
      lotAreaApproxTitle: 'Approximate geometry area',
      unresolvedTitle: 'Unresolved parcel boundary',
      emptyNoLots: 'No parcels available.',
      emptyNoMatch: 'No parcels match your search.',
      resetBtn: 'Reset defaults',
      exportBtn: 'Export GeoJSON',
      exportDisabledTitle: 'Select at least one mapped parcel to export.'
    }
  };

  /* -------------------- Module State -------------------- */
  var mounted = false;
  var isOpen = false;
  var isAddOpen = false;
  var isSubmittingAdd = false;
  var addRequestSeq = 0;
  var updateSeq = 0;
  var searchQuery = '';
  var addFeedbackText = '';
  var addFeedbackWarn = false;

  var callbacks = {
    onChange: null,
    onFocus: null,
    onAdd: null,
    onReset: null,
    onExport: null
  };

  var state = normalizeState(null);

  var refs = {
    panel: null,
    toggle: null,
    shell: null,
    eyebrow: null,
    title: null,
    closeBtn: null,
    modeBar: null,
    modeButtons: {},
    summary: null,
    areaLabel: null,
    areaValue: null,
    selectedLabel: null,
    selectedValue: null,
    partsLabel: null,
    partsValue: null,
    mappedBadge: null,
    unresolvedBadge: null,
    note: null,
    searchInput: null,
    searchClear: null,
    listMeta: null,
    selectAllBtn: null,
    clearAllBtn: null,
    addToggle: null,
    addToggleText: null,
    addDrawer: null,
    addHint: null,
    addTextarea: null,
    addSubmitBtn: null,
    addClearBtn: null,
    addFeedback: null,
    list: null,
    resetBtn: null,
    resetText: null,
    exportBtn: null,
    exportText: null
  };

  var boundHandlers = {
    toggleClick: null,
    docKeydown: null,
    langObserver: null
  };

  /* -------------------- Helpers -------------------- */
  function getLang() {
    var docEl = document.documentElement;
    var raw = docEl && docEl.lang ? String(docEl.lang).trim().toLowerCase() : 'ko';
    return raw.indexOf('en') === 0 ? 'en' : 'ko';
  }

  function dict() {
    return I18N[getLang()] || I18N.ko;
  }

  function isFiniteNum(v) {
    return typeof v === 'number' && Number.isFinite(v);
  }

  function formatArea(value, lang) {
    if (!isFiniteNum(value)) return '—';
    try {
      var nf = new Intl.NumberFormat(lang === 'en' ? 'en-US' : 'ko-KR', {
        maximumFractionDigits: 1
      });
      return nf.format(value) + ' m²';
    } catch (_err) {
      return String(Math.round(value * 10) / 10) + ' m²';
    }
  }

  function formatParts(value) {
    if (!isFiniteNum(value)) return '—';
    return String(Math.round(value));
  }

  function normalizeState(raw) {
    var src = raw && typeof raw === 'object' ? raw : {};
    var rawLots = Array.isArray(src.lots) ? src.lots : [];
    var lots = [];
    var mappedIdSet = Object.create(null);

    for (var i = 0; i < rawLots.length; i++) {
      var item = rawLots[i];
      if (!item || typeof item !== 'object') continue;
      var id = item.id != null ? String(item.id) : '';
      if (!id) continue;
      var mapped = Boolean(item.mapped);
      if (mapped) mappedIdSet[id] = true;
      lots.push({
        id: id,
        label: item.label != null && String(item.label) !== '' ? String(item.label) : id,
        category: item.category != null ? String(item.category).trim() : '',
        area: isFiniteNum(item.area) ? item.area : null,
        status: item.status != null ? String(item.status).trim() : '',
        mapped: mapped,
        source: item.source != null ? String(item.source).trim() : ''
      });
    }

    var rawSelected = Array.isArray(src.selected) ? src.selected : [];
    var selectedMap = Object.create(null);
    for (var j = 0; j < rawSelected.length; j++) {
      var sid = rawSelected[j] != null ? String(rawSelected[j]) : '';
      if (sid && mappedIdSet[sid]) {
        selectedMap[sid] = true;
      }
    }

    var selected = [];
    for (var k = 0; k < lots.length; k++) {
      if (lots[k].mapped && selectedMap[lots[k].id]) {
        selected.push(lots[k].id);
      }
    }

    var mode = VALID_MODES[src.mode] ? src.mode : 'union';

    return {
      lots: lots,
      selected: selected,
      mode: mode,
      area: isFiniteNum(src.area) ? src.area : null,
      parts: isFiniteNum(src.parts) ? src.parts : null,
      note: src.note != null ? String(src.note).trim() : ''
    };
  }

  function createEl(tag, className, text) {
    var el = document.createElement(tag);
    if (className) el.className = className;
    if (text != null) el.textContent = text;
    return el;
  }

  function createSvg(className, viewBox, paths) {
    var svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', viewBox);
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.8');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    if (className) svg.setAttribute('class', className);

    for (var i = 0; i < paths.length; i++) {
      var spec = paths[i];
      var node = document.createElementNS(SVG_NS, spec.tag);
      var attrs = spec.attrs;
      for (var key in attrs) {
        if (Object.prototype.hasOwnProperty.call(attrs, key)) {
          node.setAttribute(key, attrs[key]);
        }
      }
      svg.appendChild(node);
    }
    return svg;
  }

  function safeFocus(el) {
    if (!el || typeof el.focus !== 'function') return;
    try {
      el.focus({ preventScroll: true });
    } catch (_err) {
      el.focus();
    }
  }

  function getMappedIds() {
    var ids = [];
    for (var i = 0; i < state.lots.length; i++) {
      if (state.lots[i].mapped) ids.push(state.lots[i].id);
    }
    return ids;
  }

  function getSelectedSet() {
    var map = Object.create(null);
    for (var i = 0; i < state.selected.length; i++) {
      map[state.selected[i]] = true;
    }
    return map;
  }

  function emitChange(nextSelectedIds, nextMode) {
    var safeMode = VALID_MODES[nextMode] ? nextMode : 'union';
    var nextCopy = nextSelectedIds.slice();

    state.selected = nextCopy;
    state.mode = safeMode;

    var seqBefore = updateSeq;
    if (typeof callbacks.onChange === 'function') {
      callbacks.onChange(nextCopy.slice(), safeMode);
    }
    if (updateSeq === seqBefore) {
      renderState();
    }
  }

  /* -------------------- Open / Close -------------------- */
  function syncToggleState() {
    if (!refs.toggle) return;
    refs.toggle.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    refs.toggle.setAttribute('aria-controls', 'lot-panel');
  }

  function setPanelOpen(open, opts) {
    if (!mounted || !refs.panel) return;
    var options = opts || {};
    var nextOpen = Boolean(open);
    if (isOpen === nextOpen && !options.force) return;

    isOpen = nextOpen;

    if (isOpen) {
      refs.panel.hidden = false;
      refs.panel.classList.remove('hidden');
      refs.panel.setAttribute('aria-hidden', 'false');
      applyLocalization();
      renderState();
      syncToggleState();
      if (options.moveFocus !== false) {
        safeFocus(refs.shell);
      }
    } else {
      var hadFocusInside = Boolean(
        document.activeElement && refs.panel.contains(document.activeElement)
      );
      if (hadFocusInside && !options.restoreFocus && typeof document.activeElement.blur === 'function') {
        document.activeElement.blur();
      }
      refs.panel.hidden = true;
      refs.panel.classList.add('hidden');
      refs.panel.setAttribute('aria-hidden', 'true');
      syncToggleState();
      if (options.restoreFocus && refs.toggle) {
        safeFocus(refs.toggle);
      }
    }
  }

  function setAddDrawerOpen(open) {
    isAddOpen = Boolean(open);
    if (!refs.addToggle || !refs.addDrawer) return;
    refs.addToggle.setAttribute('aria-expanded', isAddOpen ? 'true' : 'false');
    refs.addDrawer.hidden = !isAddOpen;
    if (isAddOpen) {
      safeFocus(refs.addTextarea);
    }
  }

  function renderAddFeedback() {
    if (!refs.addFeedback) return;
    if (!addFeedbackText) {
      refs.addFeedback.textContent = '';
      refs.addFeedback.hidden = true;
      refs.addFeedback.classList.remove('hlp-add-feedback--warn');
      return;
    }
    refs.addFeedback.textContent = addFeedbackText;
    refs.addFeedback.hidden = false;
    refs.addFeedback.classList.toggle('hlp-add-feedback--warn', Boolean(addFeedbackWarn));
  }

  /* -------------------- Handlers -------------------- */
  function handleModeClick(nextMode) {
    if (!VALID_MODES[nextMode]) return;
    emitChange(state.selected, nextMode);
  }

  function handleToggleLot(lotId, checked) {
    var selectedMap = getSelectedSet();
    if (checked) {
      selectedMap[lotId] = true;
    } else {
      delete selectedMap[lotId];
    }

    var nextIds = [];
    for (var i = 0; i < state.lots.length; i++) {
      var lot = state.lots[i];
      if (lot.mapped && selectedMap[lot.id]) {
        nextIds.push(lot.id);
      }
    }

    var nextMode = state.mode === 'plan' ? 'union' : state.mode;
    emitChange(nextIds, nextMode);
  }

  function handleSelectAll() {
    var allMapped = getMappedIds();
    if (allMapped.length === 0) return;
    var nextMode = state.mode === 'plan' ? 'union' : state.mode;
    emitChange(allMapped, nextMode);
  }

  function handleClearAll() {
    if (state.selected.length === 0 && state.mode !== 'plan') return;
    var nextMode = state.mode === 'plan' ? 'union' : state.mode;
    emitChange([], nextMode);
  }

  function handleAddSubmit() {
    if (isSubmittingAdd || !refs.addTextarea) return;
    var t = dict();
    var rawText = refs.addTextarea.value;
    if (!rawText || !rawText.trim()) {
      addFeedbackText = t.addEmptyWarn;
      addFeedbackWarn = true;
      renderAddFeedback();
      safeFocus(refs.addTextarea);
      return;
    }

    if (typeof callbacks.onAdd !== 'function') {
      addFeedbackText = t.addDoneFallback;
      addFeedbackWarn = false;
      renderAddFeedback();
      return;
    }

    isSubmittingAdd = true;
    var seq = ++addRequestSeq;
    syncAddSubmitButton();

    var promise;
    try {
      promise = Promise.resolve(callbacks.onAdd(rawText));
    } catch (syncErr) {
      promise = Promise.reject(syncErr);
    }

    promise.then(
      function (feedback) {
        if (!mounted || seq !== addRequestSeq) return;
        isSubmittingAdd = false;
        syncAddSubmitButton();
        var msg = typeof feedback === 'string' && feedback.trim() ? feedback.trim() : dict().addDoneFallback;
        addFeedbackText = msg;
        addFeedbackWarn = false;
        renderAddFeedback();
      },
      function (err) {
        if (!mounted || seq !== addRequestSeq) return;
        isSubmittingAdd = false;
        syncAddSubmitButton();
        var msg = err && typeof err.message === 'string' && err.message.trim()
          ? err.message.trim()
          : dict().addErrorFallback;
        addFeedbackText = msg;
        addFeedbackWarn = true;
        renderAddFeedback();
      }
    );
  }

  function handleAddClear() {
    if (refs.addTextarea) {
      refs.addTextarea.value = '';
    }
    addFeedbackText = '';
    addFeedbackWarn = false;
    renderAddFeedback();
    safeFocus(refs.addTextarea);
  }

  function syncAddSubmitButton() {
    if (!refs.addSubmitBtn) return;
    var t = dict();
    refs.addSubmitBtn.disabled = isSubmittingAdd;
    refs.addSubmitBtn.textContent = isSubmittingAdd ? t.addSubmitting : t.addSubmit;
  }

  /* -------------------- DOM Construction (Safe, Zero innerHTML) -------------------- */
  function buildDom(panelEl) {
    while (panelEl.firstChild) {
      panelEl.removeChild(panelEl.firstChild);
    }

    panelEl.setAttribute('role', 'region');

    var shell = createEl('div', 'hlp-shell');
    shell.setAttribute('tabindex', '-1');

    var handle = createEl('div', 'hlp-sheet-handle');
    handle.setAttribute('aria-hidden', 'true');
    shell.appendChild(handle);

    /* 1. Header */
    var header = createEl('header', 'hlp-header');
    var titleGroup = createEl('div', 'hlp-title-group');
    var eyebrow = createEl('span', 'hlp-eyebrow');
    var title = createEl('h2', 'hlp-title');
    title.id = 'hlp-panel-title';
    titleGroup.appendChild(eyebrow);
    titleGroup.appendChild(title);

    var closeBtn = createEl('button', 'hlp-close-btn');
    closeBtn.type = 'button';
    closeBtn.appendChild(
      createSvg('hlp-close-icon', '0 0 16 16', [
        { tag: 'line', attrs: { x1: '4', y1: '4', x2: '12', y2: '12' } },
        { tag: 'line', attrs: { x1: '12', y1: '4', x2: '4', y2: '12' } }
      ])
    );
    closeBtn.addEventListener('click', function () {
      setPanelOpen(false, { restoreFocus: true });
    });

    header.appendChild(titleGroup);
    header.appendChild(closeBtn);
    shell.appendChild(header);

    /* 2. Body */
    var body = createEl('div', 'hlp-body');

    /* 2a. Mode segmented control */
    var modeBar = createEl('div', 'hlp-mode-bar');
    modeBar.setAttribute('role', 'group');

    var modes = ['union', 'lots', 'plan'];
    var modeButtons = {};
    for (var m = 0; m < modes.length; m++) {
      (function (modeKey) {
        var btn = createEl('button', 'hlp-mode-btn');
        btn.type = 'button';
        btn.setAttribute('data-mode', modeKey);
        btn.setAttribute('aria-pressed', 'false');
        btn.addEventListener('click', function () {
          handleModeClick(modeKey);
        });
        modeButtons[modeKey] = btn;
        modeBar.appendChild(btn);
      })(modes[m]);
    }
    body.appendChild(modeBar);

    /* 2b. Summary strip */
    var summary = createEl('section', 'hlp-summary');
    var metrics = createEl('div', 'hlp-metrics');

    var mArea = createEl('div', 'hlp-metric hlp-metric--primary');
    var areaLabel = createEl('span', 'hlp-metric-label');
    var areaValue = createEl('strong', 'hlp-metric-value', '—');
    mArea.appendChild(areaLabel);
    mArea.appendChild(areaValue);

    var mSel = createEl('div', 'hlp-metric');
    var selectedLabel = createEl('span', 'hlp-metric-label');
    var selectedValue = createEl('strong', 'hlp-metric-value', '0 / 0');
    mSel.appendChild(selectedLabel);
    mSel.appendChild(selectedValue);

    var mParts = createEl('div', 'hlp-metric');
    var partsLabel = createEl('span', 'hlp-metric-label');
    var partsValue = createEl('strong', 'hlp-metric-value', '—');
    mParts.appendChild(partsLabel);
    mParts.appendChild(partsValue);

    metrics.appendChild(mArea);
    metrics.appendChild(mSel);
    metrics.appendChild(mParts);
    summary.appendChild(metrics);

    var coverage = createEl('div', 'hlp-coverage');
    var mappedBadge = createEl('span', 'hlp-coverage-pill hlp-coverage-pill--mapped');
    var unresolvedBadge = createEl('span', 'hlp-coverage-pill hlp-coverage-pill--unresolved');
    unresolvedBadge.hidden = true;
    coverage.appendChild(mappedBadge);
    coverage.appendChild(unresolvedBadge);
    summary.appendChild(coverage);

    var note = createEl('p', 'hlp-note');
    note.hidden = true;
    summary.appendChild(note);
    body.appendChild(summary);

    /* 2c. Toolbar: search + bulk actions */
    var toolbar = createEl('div', 'hlp-toolbar');
    var searchWrap = createEl('div', 'hlp-search-wrap');
    searchWrap.appendChild(
      createSvg('hlp-search-icon', '0 0 16 16', [
        { tag: 'circle', attrs: { cx: '7', cy: '7', r: '4.8' } },
        { tag: 'line', attrs: { x1: '10.6', y1: '10.6', x2: '14', y2: '14' } }
      ])
    );

    var searchInput = createEl('input', 'hlp-search-input');
    searchInput.type = 'search';
    searchInput.id = 'hlp-search-input';
    searchInput.autocomplete = 'off';
    searchInput.spellcheck = false;
    searchInput.value = searchQuery;

    var searchClear = createEl('button', 'hlp-search-clear', '×');
    searchClear.type = 'button';
    searchClear.hidden = !searchQuery;

    searchInput.addEventListener('input', function () {
      searchQuery = searchInput.value;
      searchClear.hidden = !searchQuery;
      renderList();
    });

    searchClear.addEventListener('click', function () {
      searchQuery = '';
      searchInput.value = '';
      searchClear.hidden = true;
      renderList();
      safeFocus(searchInput);
    });

    searchWrap.appendChild(searchInput);
    searchWrap.appendChild(searchClear);
    toolbar.appendChild(searchWrap);

    var bulkRow = createEl('div', 'hlp-bulk-row');
    var listMeta = createEl('span', 'hlp-list-meta');
    var bulkActions = createEl('div', 'hlp-bulk-actions');

    var selectAllBtn = createEl('button', 'hlp-text-btn');
    selectAllBtn.type = 'button';
    selectAllBtn.addEventListener('click', handleSelectAll);

    var sep = createEl('span', 'hlp-sep', '·');
    sep.setAttribute('aria-hidden', 'true');

    var clearAllBtn = createEl('button', 'hlp-text-btn');
    clearAllBtn.type = 'button';
    clearAllBtn.addEventListener('click', handleClearAll);

    bulkActions.appendChild(selectAllBtn);
    bulkActions.appendChild(sep);
    bulkActions.appendChild(clearAllBtn);
    bulkRow.appendChild(listMeta);
    bulkRow.appendChild(bulkActions);
    toolbar.appendChild(bulkRow);
    body.appendChild(toolbar);

    /* 2d. Collapsible multi-lot input section */
    var addSection = createEl('section', 'hlp-add-section');
    var addToggle = createEl('button', 'hlp-add-toggle');
    addToggle.type = 'button';
    addToggle.setAttribute('aria-expanded', 'false');
    addToggle.setAttribute('aria-controls', 'hlp-add-drawer');

    var addToggleLead = createEl('span', 'hlp-add-toggle-lead');
    addToggleLead.appendChild(
      createSvg('hlp-add-plus', '0 0 16 16', [
        { tag: 'line', attrs: { x1: '8', y1: '3', x2: '8', y2: '13' } },
        { tag: 'line', attrs: { x1: '3', y1: '8', x2: '13', y2: '8' } }
      ])
    );
    var addToggleText = createEl('span', 'hlp-add-toggle-label');
    addToggleLead.appendChild(addToggleText);

    addToggle.appendChild(addToggleLead);
    addToggle.appendChild(
      createSvg('hlp-add-caret', '0 0 16 16', [
        { tag: 'polyline', attrs: { points: '4 6 8 10 12 6' } }
      ])
    );
    addToggle.addEventListener('click', function () {
      setAddDrawerOpen(!isAddOpen);
    });

    var addDrawer = createEl('div', 'hlp-add-drawer');
    addDrawer.id = 'hlp-add-drawer';
    addDrawer.hidden = !isAddOpen;

    var addHint = createEl('p', 'hlp-add-hint');
    var addTextarea = createEl('textarea', 'hlp-add-textarea');
    addTextarea.id = 'hlp-add-input';
    addTextarea.rows = 3;
    addTextarea.spellcheck = false;
    addTextarea.addEventListener('keydown', function (ev) {
      if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') {
        ev.preventDefault();
        handleAddSubmit();
      }
    });

    var addActions = createEl('div', 'hlp-add-actions');
    var addSubmitBtn = createEl('button', 'hlp-btn hlp-btn--walnut');
    addSubmitBtn.type = 'button';
    addSubmitBtn.addEventListener('click', handleAddSubmit);

    var addClearBtn = createEl('button', 'hlp-btn hlp-btn--ghost');
    addClearBtn.type = 'button';
    addClearBtn.addEventListener('click', handleAddClear);

    addActions.appendChild(addSubmitBtn);
    addActions.appendChild(addClearBtn);

    var addFeedback = createEl('div', 'hlp-add-feedback');
    addFeedback.setAttribute('role', 'status');
    addFeedback.setAttribute('aria-live', 'polite');
    addFeedback.hidden = true;

    addDrawer.appendChild(addHint);
    addDrawer.appendChild(addTextarea);
    addDrawer.appendChild(addActions);
    addDrawer.appendChild(addFeedback);

    addSection.appendChild(addToggle);
    addSection.appendChild(addDrawer);
    body.appendChild(addSection);

    /* 2e. Scrollable parcel list */
    var list = createEl('ul', 'hlp-list');
    list.setAttribute('role', 'list');
    body.appendChild(list);

    shell.appendChild(body);

    /* 3. Footer */
    var footer = createEl('footer', 'hlp-footer');

    var resetBtn = createEl('button', 'hlp-btn hlp-btn--secondary');
    resetBtn.type = 'button';
    resetBtn.appendChild(
      createSvg('hlp-btn-icon', '0 0 16 16', [
        { tag: 'path', attrs: { d: 'M3.2 7.2A5 5 0 1 1 4.5 11.4' } },
        { tag: 'polyline', attrs: { points: '2.5 4.2 3.1 7.4 6.3 6.8' } }
      ])
    );
    var resetText = createEl('span');
    resetBtn.appendChild(resetText);
    resetBtn.addEventListener('click', function () {
      if (typeof callbacks.onReset === 'function') {
        callbacks.onReset();
      }
    });

    var exportBtn = createEl('button', 'hlp-btn hlp-btn--gold');
    exportBtn.type = 'button';
    exportBtn.appendChild(
      createSvg('hlp-btn-icon', '0 0 16 16', [
        { tag: 'path', attrs: { d: 'M8 2.5v7.5' } },
        { tag: 'polyline', attrs: { points: '5 7.2 8 10.2 11 7.2' } },
        { tag: 'path', attrs: { d: 'M3 12.2v1.3h10v-1.3' } }
      ])
    );
    var exportText = createEl('span');
    exportBtn.appendChild(exportText);
    exportBtn.addEventListener('click', function () {
      if (exportBtn.disabled) return;
      if (typeof callbacks.onExport === 'function') {
        callbacks.onExport();
      }
    });

    footer.appendChild(resetBtn);
    footer.appendChild(exportBtn);
    shell.appendChild(footer);

    panelEl.appendChild(shell);

    /* Save DOM refs */
    refs.panel = panelEl;
    refs.shell = shell;
    refs.eyebrow = eyebrow;
    refs.title = title;
    refs.closeBtn = closeBtn;
    refs.modeBar = modeBar;
    refs.modeButtons = modeButtons;
    refs.summary = summary;
    refs.areaLabel = areaLabel;
    refs.areaValue = areaValue;
    refs.selectedLabel = selectedLabel;
    refs.selectedValue = selectedValue;
    refs.partsLabel = partsLabel;
    refs.partsValue = partsValue;
    refs.mappedBadge = mappedBadge;
    refs.unresolvedBadge = unresolvedBadge;
    refs.note = note;
    refs.searchInput = searchInput;
    refs.searchClear = searchClear;
    refs.listMeta = listMeta;
    refs.selectAllBtn = selectAllBtn;
    refs.clearAllBtn = clearAllBtn;
    refs.addToggle = addToggle;
    refs.addToggleText = addToggleText;
    refs.addDrawer = addDrawer;
    refs.addHint = addHint;
    refs.addTextarea = addTextarea;
    refs.addSubmitBtn = addSubmitBtn;
    refs.addClearBtn = addClearBtn;
    refs.addFeedback = addFeedback;
    refs.list = list;
    refs.resetBtn = resetBtn;
    refs.resetText = resetText;
    refs.exportBtn = exportBtn;
    refs.exportText = exportText;
  }

  /* -------------------- Localization & Rendering -------------------- */
  function applyLocalization() {
    if (!mounted) return;
    var t = dict();

    refs.panel.setAttribute('aria-label', t.panelRegion);
    refs.eyebrow.textContent = t.eyebrow;
    refs.title.textContent = t.title;
    refs.closeBtn.setAttribute('aria-label', t.closeLabel);
    refs.closeBtn.title = t.closeLabel;

    refs.modeBar.setAttribute('aria-label', t.modeGroup);
    refs.modeButtons.union.textContent = t.modeUnion;
    refs.modeButtons.lots.textContent = t.modeLots;
    refs.modeButtons.plan.textContent = t.modePlan;

    refs.summary.setAttribute('aria-label', t.summaryRegion);
    refs.areaLabel.textContent = t.metricArea;
    refs.selectedLabel.textContent = t.metricSelected;
    refs.partsLabel.textContent = t.metricParts;

    refs.searchInput.setAttribute('aria-label', t.searchLabel);
    refs.searchInput.placeholder = t.searchPlaceholder;
    refs.searchClear.setAttribute('aria-label', t.searchClear);
    refs.searchClear.title = t.searchClear;

    refs.selectAllBtn.textContent = t.selectAll;
    refs.clearAllBtn.textContent = t.clearAll;

    refs.addToggleText.textContent = t.addToggle;
    refs.addHint.textContent = t.addHint;
    refs.addTextarea.setAttribute('aria-label', t.addInputLabel);
    refs.addTextarea.placeholder = t.addPlaceholder;
    syncAddSubmitButton();
    refs.addClearBtn.textContent = t.addClear;

    refs.resetText.textContent = t.resetBtn;
    refs.exportText.textContent = t.exportBtn;
  }

  function renderState() {
    if (!mounted) return;
    var lang = getLang();
    var t = dict();

    /* Mode buttons */
    var modes = ['union', 'lots', 'plan'];
    for (var m = 0; m < modes.length; m++) {
      var mk = modes[m];
      refs.modeButtons[mk].setAttribute('aria-pressed', state.mode === mk ? 'true' : 'false');
    }

    /* Counts */
    var totalCount = state.lots.length;
    var mappedCount = 0;
    for (var i = 0; i < totalCount; i++) {
      if (state.lots[i].mapped) mappedCount++;
    }
    var unresolvedCount = totalCount - mappedCount;
    var selectedCount = state.selected.length;

    /* Summary metrics */
    refs.areaValue.textContent = formatArea(state.area, lang);
    refs.selectedValue.textContent = selectedCount + ' / ' + mappedCount;
    refs.partsValue.textContent = formatParts(state.parts);

    refs.mappedBadge.textContent = t.mappedCount(mappedCount, totalCount);
    if (unresolvedCount > 0) {
      refs.unresolvedBadge.textContent = t.unresolvedCount(unresolvedCount);
      refs.unresolvedBadge.hidden = false;
    } else {
      refs.unresolvedBadge.textContent = '';
      refs.unresolvedBadge.hidden = true;
    }

    if (state.note) {
      refs.note.textContent = state.note;
      refs.note.hidden = false;
    } else {
      refs.note.textContent = '';
      refs.note.hidden = true;
    }

    /* Bulk buttons */
    refs.selectAllBtn.disabled = mappedCount === 0;
    refs.clearAllBtn.disabled = selectedCount === 0;

    /* Export button */
    var exportDisabled = selectedCount === 0;
    refs.exportBtn.disabled = exportDisabled;
    if (exportDisabled) {
      refs.exportBtn.setAttribute('aria-disabled', 'true');
      refs.exportBtn.title = t.exportDisabledTitle;
    } else {
      refs.exportBtn.removeAttribute('aria-disabled');
      refs.exportBtn.removeAttribute('title');
    }

    renderList();
  }

  function renderList() {
    if (!mounted || !refs.list) return;
    var lang = getLang();
    var t = dict();

    /* Capture scroll & focus inside list so keyboard users keep position */
    var prevScrollTop = refs.list.scrollTop;
    var active = document.activeElement;
    var focusRestore = null;
    if (active && refs.list.contains(active)) {
      if (active.hasAttribute('data-lot-check')) {
        focusRestore = { type: 'check', id: active.getAttribute('data-lot-check') };
      } else if (active.hasAttribute('data-lot-focus')) {
        focusRestore = { type: 'focus', id: active.getAttribute('data-lot-focus') };
      }
    }

    var query = searchQuery.trim().toLowerCase();
    var filtered = [];
    for (var i = 0; i < state.lots.length; i++) {
      var lot = state.lots[i];
      if (!query || lot.label.toLowerCase().indexOf(query) !== -1) {
        filtered.push(lot);
      }
    }

    refs.listMeta.textContent = query
      ? t.listFiltered(filtered.length, state.lots.length)
      : t.listTotal(state.lots.length);

    var selectedMap = getSelectedSet();
    var frag = document.createDocumentFragment();
    var focusTargetEl = null;

    if (filtered.length === 0) {
      var emptyItem = createEl(
        'li',
        'hlp-empty',
        state.lots.length === 0 ? t.emptyNoLots : t.emptyNoMatch
      );
      frag.appendChild(emptyItem);
    } else {
      for (var j = 0; j < filtered.length; j++) {
        var item = filtered[j];
        var isSelected = item.mapped && Boolean(selectedMap[item.id]);

        var rowClass = 'hlp-row ' + (item.mapped ? 'hlp-row--mapped' : 'hlp-row--unresolved');
        if (isSelected) rowClass += ' hlp-row--selected';

        var li = createEl('li', rowClass);

        var rowLabel = createEl('label', 'hlp-row-label');

        var checkbox = createEl('input', 'hlp-checkbox');
        checkbox.type = 'checkbox';
        checkbox.checked = isSelected;
        checkbox.disabled = !item.mapped;
        checkbox.setAttribute('data-lot-check', item.id);
        if (!item.mapped) {
          checkbox.setAttribute('aria-disabled', 'true');
          checkbox.title = t.unresolvedTitle;
        } else {
          (function (lotId, cbEl) {
            cbEl.addEventListener('change', function () {
              handleToggleLot(lotId, cbEl.checked);
            });
          })(item.id, checkbox);
        }

        if (focusRestore && focusRestore.type === 'check' && focusRestore.id === item.id) {
          focusTargetEl = checkbox;
        }

        var content = createEl('span', 'hlp-row-content');

        /* Top line: label + category + area */
        var topLine = createEl('span', 'hlp-row-top');
        var head = createEl('span', 'hlp-lot-head');
        var nameEl = createEl('span', 'hlp-lot-name', item.label);
        nameEl.title = item.label;
        head.appendChild(nameEl);

        if (item.category) {
          var catEl = createEl('span', 'hlp-lot-cat', item.category);
          head.appendChild(catEl);
        }

        var areaEl = createEl('span', 'hlp-lot-area', formatArea(item.area, lang));
        if (isFiniteNum(item.area)) {
          areaEl.title = t.lotAreaApproxTitle;
        }

        topLine.appendChild(head);
        topLine.appendChild(areaEl);
        content.appendChild(topLine);

        /* Bottom line: localized status + optional source */
        if (item.status || item.source) {
          var bottomLine = createEl('span', 'hlp-row-bottom');
          if (item.status) {
            var statusTag = createEl(
              'span',
              'hlp-status-tag ' + (item.mapped ? 'hlp-status-tag--mapped' : 'hlp-status-tag--unresolved'),
              item.status
            );
            bottomLine.appendChild(statusTag);
          }
          if (item.source) {
            var sourceEl = createEl('span', 'hlp-lot-source', item.source);
            sourceEl.title = item.source;
            bottomLine.appendChild(sourceEl);
          }
          content.appendChild(bottomLine);
        }

        rowLabel.appendChild(checkbox);
        rowLabel.appendChild(content);
        li.appendChild(rowLabel);

        /* Focus button next to mapped rows only */
        if (item.mapped) {
          var focusBtn = createEl('button', 'hlp-focus-btn');
          focusBtn.type = 'button';
          focusBtn.setAttribute('data-lot-focus', item.id);
          var focusText = t.focusLot(item.label);
          focusBtn.setAttribute('aria-label', focusText);
          focusBtn.title = focusText;
          focusBtn.appendChild(
            createSvg('hlp-focus-icon', '0 0 16 16', [
              { tag: 'circle', attrs: { cx: '8', cy: '8', r: '3.5' } },
              { tag: 'line', attrs: { x1: '8', y1: '1.8', x2: '8', y2: '4.2' } },
              { tag: 'line', attrs: { x1: '8', y1: '11.8', x2: '8', y2: '14.2' } },
              { tag: 'line', attrs: { x1: '1.8', y1: '8', x2: '4.2', y2: '8' } },
              { tag: 'line', attrs: { x1: '11.8', y1: '8', x2: '14.2', y2: '8' } }
            ])
          );
          (function (lotId) {
            focusBtn.addEventListener('click', function () {
              if (typeof callbacks.onFocus === 'function') {
                callbacks.onFocus(lotId);
              }
            });
          })(item.id);

          if (focusRestore && focusRestore.type === 'focus' && focusRestore.id === item.id) {
            focusTargetEl = focusBtn;
          }

          li.appendChild(focusBtn);
        }

        frag.appendChild(li);
      }
    }

    while (refs.list.firstChild) {
      refs.list.removeChild(refs.list.firstChild);
    }
    refs.list.appendChild(frag);
    refs.list.scrollTop = prevScrollTop;

    if (focusTargetEl && !focusTargetEl.disabled) {
      safeFocus(focusTargetEl);
    }
  }

  /* -------------------- Cleanup for Safe Re-mount -------------------- */
  function detachGlobalListeners() {
    if (refs.toggle && boundHandlers.toggleClick) {
      refs.toggle.removeEventListener('click', boundHandlers.toggleClick);
    }
    if (boundHandlers.docKeydown) {
      document.removeEventListener('keydown', boundHandlers.docKeydown);
    }
    if (boundHandlers.langObserver) {
      boundHandlers.langObserver.disconnect();
    }
    boundHandlers.toggleClick = null;
    boundHandlers.docKeydown = null;
    boundHandlers.langObserver = null;
  }

  /* -------------------- Public API -------------------- */
  function mount(options) {
    detachGlobalListeners();

    var opts = options && typeof options === 'object' ? options : {};
    callbacks.onChange = typeof opts.onChange === 'function' ? opts.onChange : null;
    callbacks.onFocus = typeof opts.onFocus === 'function' ? opts.onFocus : null;
    callbacks.onAdd = typeof opts.onAdd === 'function' ? opts.onAdd : null;
    callbacks.onReset = typeof opts.onReset === 'function' ? opts.onReset : null;
    callbacks.onExport = typeof opts.onExport === 'function' ? opts.onExport : null;

    var panelEl = document.getElementById('lot-panel');
    if (!panelEl) {
      if (global.console && typeof global.console.warn === 'function') {
        global.console.warn('[HanamLotPanel] #lot-panel element not found.');
      }
      mounted = false;
      return;
    }

    refs.toggle = document.getElementById('lot-toggle');
    buildDom(panelEl);
    mounted = true;

    /* Wire external #lot-toggle */
    if (refs.toggle) {
      boundHandlers.toggleClick = function () {
        setPanelOpen(!isOpen, { restoreFocus: false, moveFocus: true });
      };
      refs.toggle.addEventListener('click', boundHandlers.toggleClick);
    }

    /* Escape closes open panel */
    boundHandlers.docKeydown = function (ev) {
      if (!isOpen) return;
      if (ev.key === 'Escape' || ev.key === 'Esc') {
        ev.preventDefault();
        setPanelOpen(false, { restoreFocus: true });
      }
    };
    document.addEventListener('keydown', boundHandlers.docKeydown);

    /* Live KO/EN updates if document.documentElement.lang changes */
    if (typeof global.MutationObserver === 'function' && document.documentElement) {
      boundHandlers.langObserver = new global.MutationObserver(function () {
        if (!mounted) return;
        applyLocalization();
        renderState();
      });
      boundHandlers.langObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['lang']
      });
    }

    /* Initial state: collapsed */
    applyLocalization();
    renderState();
    renderAddFeedback();
    setPanelOpen(false, { force: true, restoreFocus: false });
  }

  function update(nextState) {
    updateSeq++;
    state = normalizeState(nextState);
    if (!mounted) return;
    applyLocalization();
    renderState();
  }

  function close() {
    if (!mounted) return;
    setPanelOpen(false, { restoreFocus: false });
  }

  global.HanamLotPanel = {
    mount: mount,
    update: update,
    close: close
  };
})(window);
