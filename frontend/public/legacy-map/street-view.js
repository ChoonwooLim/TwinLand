/* ==========================================================================
   TwinLand Street View — 2D (Leaflet) & 3D (Cesium) Point Picker & Viewer
   - Inserts compact #street-toggle inside .view-toggle next to #mode-3d.
   - Korean default, English automatically synced via document.documentElement.lang.
   - Zero third-party requests until deliberate user action (map click,
     verified nearby roadway preset, Pick Center, or explicit Kakao tab).
   - Runtime key loading: awaits window.loadTwinlandStreetKey() on first
     user-selected point before getStreetKey(), with full async race guards.
   - Inline Google StreetViewPanorama: prefers nearest within 350m, falls back
     to 650m, displays real panorama name & distance from picked point,
     preserves attributions, resizes cleanly, and prevents grey error boxes.
   - Interactive Kakao Roadview tab: embeds official public roadview URL
     (https://map.kakao.com/link/roadview/LAT,LNG) ONLY when explicitly
     selected, with zero overlays and strict iframe release on close/repick.
   - Responsive size controls (compact / large / full expand & exit) on both
     desktop and mobile, preserving map visibility when not expanded.
   ========================================================================== */

(function () {
  'use strict';

  var SVG_NS = 'http://www.w3.org/2000/svg';
  var DRAG_THRESHOLD_PX = 6;
  var GESTURE_COOLDOWN_MS = 140;
  var GMAPS_LOAD_TIMEOUT_MS = 10000;
  var PANO_RADIUS_PRIMARY_M = 350;
  var PANO_RADIUS_FALLBACK_M = 650;

  var NEARBY_ROADS = {
    hanam: {
      site: 'hanam',
      lat: 37.5480334,
      lng: 127.198464,
      roadKo: '덕풍북로',
      roadEn: 'Deokpungbuk-ro',
    },
    yeoju: {
      site: 'yeoju',
      lat: 37.402032,
      lng: 127.65558,
      roadKo: '상교3길',
      roadEn: 'Sanggyo 3-gil',
    },
  };

  var STRINGS = {
    ko: {
      toggleLabel: '거리뷰',
      toggleTitle: '거리뷰 위치 선택',
      chipPrompt: '지도에서 위치를 클릭하세요',
      chipPicked: '다른 위치를 클릭해 변경하세요',
      pickRoad: '인근 도로 보기',
      pickRoadTitle: function (road) { return '인근 도로(' + road + ') 거리뷰 보기'; },
      pickRoadAction: function (road) { return '진입로 보기 (' + road + ')'; },
      pickCenter: '중심 선택',
      pickCenterTitle: '현재 지도 중심 좌표로 거리뷰 선택',
      exitLabel: '거리뷰 종료',
      panelTitle: '거리뷰',
      coordsLabel: '좌표',
      copy: '복사',
      copied: '복사됨',
      tabListLabel: '거리뷰 제공사 선택',
      tabGoogle: 'Google 거리뷰',
      tabKakao: '카카오 로드뷰',
      googleLink: 'Google 지도',
      googleLinkTitle: '새 창에서 Google 거리뷰 열기',
      kakaoLink: '카카오 로드뷰',
      kakaoLinkTitle: '새 창에서 카카오 로드뷰 열기',
      disclaimer: '임야·사유지·미개설 도로는 거리뷰가 제한될 수 있습니다.',
      repick: '다른 지점',
      repickTitle: '지도에서 다른 위치를 클릭하거나 진입로·중심 선택을 누르세요',
      panoLoading: '가장 가까운 거리뷰를 찾는 중...',
      panoNoKey: '인라인 Google 거리뷰가 설정되지 않았습니다. 상단 "카카오 로드뷰" 탭이나 아래 외부 링크를 이용해 보세요.',
      panoUnavailable: '반경 650m 내에 Google 거리뷰가 없습니다. 카카오 로드뷰 탭이나 외부 링크를 확인해 보세요.',
      panoError: '인라인 Google 거리뷰를 불러오지 못했습니다. 카카오 로드뷰 탭이나 아래 외부 링크를 이용해 보세요.',
      panoFallbackName: '인근 도로 파노라마',
      panoNearPick: function (m) { return '선택 지점 인근 (약 ' + m + 'm)'; },
      panoOffsetMeters: function (m) { return '선택 지점에서 약 ' + m + 'm'; },
      kakaoIframeTitle: '카카오 로드뷰 인터랙티브 뷰어',
      kakaoMetaNote: '카카오맵 공식 로드뷰 · 화면에 로드뷰가 보이지 않으면 인근 도로를 선택하거나 새 창에서 열어 보세요.',
      sizeEnlarge: '패널 크게 보기',
      sizeCompact: '패널 기본 크기로',
      expandLabel: '전체 확대',
      restoreLabel: '축소',
      restoreTitle: '지도와 함께 보기 (전체 확대 해제)',
      closePanel: '거리뷰 닫기',
    },
    en: {
      toggleLabel: 'Street',
      toggleTitle: 'Pick a point for Street View',
      chipPrompt: 'Click any point on the map',
      chipPicked: 'Click the map to pick another point',
      pickRoad: 'Nearby road',
      pickRoadTitle: function (road) { return 'View verified nearby public road (' + road + ')'; },
      pickRoadAction: function (road) { return 'View Access Road (' + road + ')'; },
      pickCenter: 'Pick Center',
      pickCenterTitle: 'Select current map center for Street View',
      exitLabel: 'Exit Street View',
      panelTitle: 'Street View',
      coordsLabel: 'Coords',
      copy: 'Copy',
      copied: 'Copied',
      tabListLabel: 'Choose street imagery provider',
      tabGoogle: 'Google Street View',
      tabKakao: 'Kakao Roadview',
      googleLink: 'Open Google',
      googleLinkTitle: 'Open Google Street View in a new tab',
      kakaoLink: 'Open Kakao',
      kakaoLinkTitle: 'Open Kakao Roadview in a new tab',
      disclaimer: 'Street-level imagery may be unavailable in forest, rural, or private areas.',
      repick: 'Pick another',
      repickTitle: 'Click another point on the map or choose Access Road / Pick Center',
      panoLoading: 'Finding nearest Street View panorama...',
      panoNoKey: 'Embedded Google Street View is unavailable. Use the "Kakao Roadview" tab or external links below.',
      panoUnavailable: 'No Google Street View coverage within 650m. Try the Kakao Roadview tab or external links.',
      panoError: 'Unable to load embedded Google Street View. Try the Kakao Roadview tab or external links below.',
      panoFallbackName: 'Nearby road panorama',
      panoNearPick: function (m) { return 'At picked point (~' + m + 'm)'; },
      panoOffsetMeters: function (m) { return '~' + m + 'm from picked point'; },
      kakaoIframeTitle: 'Kakao Roadview interactive viewer',
      kakaoMetaNote: 'Official Kakao Map Roadview · Pick a nearby road or open in a new tab if coverage is unavailable.',
      sizeEnlarge: 'Larger preview panel',
      sizeCompact: 'Compact preview panel',
      expandLabel: 'Expand full view',
      restoreLabel: 'Restore',
      restoreTitle: 'Exit full view and show map',
      closePanel: 'Close Street View',
    },
  };

  var state = {
    initialized: false,
    active: false,
    panelOpen: false,
    panelSize: 'compact',       // 'compact' | 'large' | 'expanded'
    prevNonExpandedSize: 'compact',
    activeProvider: 'google',   // 'google' | 'kakao'
    point: null,                // { lat: number, lng: number }
    links: null,                // { google: string, kakao: string }
    panoStatus: 'idle',         // 'idle' | 'loading' | 'ok' | 'unavailable' | 'error'
    panoId: '',
    panoMetaText: '',
    panoDistanceM: null,
    panoDate: '',
    panoDesc: '',
    panoSearchRadiusM: null,
    kakaoLoadedForSeq: 0,
  };

  var requestSeq = 0;
  var dom = {};
  var leafletMarker = null;
  var cesiumMarker = null;
  var cesiumSyncTimer = null;
  var copyResetTimer = null;
  var gmapResizeTimer = null;
  var gmapResizeRaf = null;
  var resizeObserver = null;
  var panoCanvasObserver = null;
  var gmapErrorObserver = null;
  var htmlObserver = null;
  var bodyObserver = null;

  // Map interaction tracking (attached only while active)
  var mapListenersAttached = false;
  var leafletBoundMap = null;
  var activePointers = new Map();
  var pointerTrack = null;
  var lastMapGestureAt = 0;
  var lastTouchPickAt = 0;
  var touchFallbackTimer = null;

  // Reversible MapPopup guard for 3D VworldBuildings async popup suppression
  var origMapPopupShow = null;
  var mapPopupGuarded = false;

  // Runtime street key loader state (closure-private, never logged or leaked)
  var cachedRuntimeKey = '';
  var runtimeKeyLoaded = false;
  var runtimeKeyPromise = null;
  var runtimeKeyLoaderRef = null;

  // Google Maps JS API lazy loader state (never expose or log keys)
  var gmapsLoadPromise = null;
  var gmapsAuthFailed = false;
  var gmapsAuthHooked = false;
  var svClasses = null;
  var svService = null;
  var svPanorama = null;
  var svPanoramaListenersAttached = false;

  /* ==================== Language, Site & Helpers ==================== */
  function getLang() {
    var raw = String((document.documentElement && document.documentElement.lang) || 'ko').trim().toLowerCase();
    return (raw === 'en' || raw.indexOf('en-') === 0) ? 'en' : 'ko';
  }

  function t(key) {
    var dict = STRINGS[getLang()] || STRINGS.ko;
    return dict[key] !== undefined ? dict[key] : STRINGS.ko[key];
  }

  function is3DMode() {
    if (document.body && document.body.classList.contains('mode-3d')) return true;
    var cesiumEl = document.getElementById('cesium-container');
    return Boolean(cesiumEl && cesiumEl.classList.contains('active'));
  }

  function getCurrentSiteId() {
    if (window.TwinlandMapShell && typeof window.TwinlandMapShell.getSite === 'function') {
      try {
        var shellSite = String(window.TwinlandMapShell.getSite() || '').trim().toLowerCase();
        if (shellSite === 'hanam' || shellSite === 'yeoju') return shellSite;
      } catch (_) {}
    }
    var attr = (document.documentElement && document.documentElement.getAttribute('data-site')) || '';
    var norm = String(attr).trim().toLowerCase();
    return (norm === 'hanam' || norm === 'yeoju') ? norm : '';
  }

  function isActualYeojuProject() {
    // Verify we are in the actual Yeoju Sanggyo-ri project, not a custom/blank user project
    if (Array.isArray(window.PARCELS)) {
      if (window.PARCELS.length === 0) return false;
      var prefix = String(window.ADDRESS_PREFIX || '').trim();
      if (prefix && prefix.indexOf('여주') === -1) return false;
      var hasSanggyo = false;
      for (var i = 0; i < window.PARCELS.length; i++) {
        var loc = String((window.PARCELS[i] && window.PARCELS[i].location) || '').trim();
        if (loc.indexOf('상교') !== -1) {
          hasSanggyo = true;
          break;
        }
      }
      if (!hasSanggyo) return false;
      return true;
    }
    if (typeof window.ADDRESS_PREFIX === 'string' && window.ADDRESS_PREFIX.trim()) {
      return window.ADDRESS_PREFIX.indexOf('여주') !== -1;
    }
    return true;
  }

  function getCurrentSiteRoadPreset() {
    var site = getCurrentSiteId();
    if (site === 'hanam') {
      return NEARBY_ROADS.hanam;
    }
    if (site === 'yeoju' && isActualYeojuProject()) {
      return NEARBY_ROADS.yeoju;
    }
    return null;
  }

  function getRoadDisplayName(preset) {
    if (!preset) return '';
    return getLang() === 'en' ? preset.roadEn : preset.roadKo;
  }

  function normalizeCoords(lat, lng) {
    var la = Number(lat);
    var ln = Number(lng);
    if (!Number.isFinite(la) || !Number.isFinite(ln)) return null;
    if (la < -90) la = -90;
    if (la > 90) la = 90;
    ln = ((((ln + 180) % 360) + 360) % 360) - 180;
    return {
      lat: Math.round(la * 1e6) / 1e6,
      lng: Math.round(ln * 1e6) / 1e6,
    };
  }

  function formatCoord(n) {
    return Number(n).toFixed(6);
  }

  function buildLinks(lat, lng) {
    var norm = normalizeCoords(lat, lng);
    if (!norm) return null;
    var latStr = formatCoord(norm.lat);
    var lngStr = formatCoord(norm.lng);
    return {
      google: 'https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=' + encodeURIComponent(latStr + ',' + lngStr),
      kakao: 'https://map.kakao.com/link/roadview/' + latStr + ',' + lngStr,
    };
  }

  function sanitizeStreetKey(raw) {
    var s = typeof raw === 'string' ? raw.trim() : '';
    if (!s || s === 'PASTE_YOUR_KEY_HERE' || s === 'YOUR_GOOGLE_MAPS_KEY') return '';
    return s;
  }

  function getStreetKey() {
    var runtime = sanitizeStreetKey(cachedRuntimeKey);
    if (runtime) return runtime;
    return sanitizeStreetKey(window.TWINLAND_STREET_KEY);
  }

  function ensureStreetKeyLoaded() {
    var loader = window.loadTwinlandStreetKey;
    if (typeof loader !== 'function') {
      return Promise.resolve(getStreetKey());
    }
    if (loader !== runtimeKeyLoaderRef) {
      runtimeKeyLoaderRef = loader;
      runtimeKeyLoaded = false;
      runtimeKeyPromise = null;
      cachedRuntimeKey = '';
    }
    if (runtimeKeyLoaded) {
      return Promise.resolve(getStreetKey());
    }
    if (!runtimeKeyPromise) {
      runtimeKeyPromise = Promise.resolve()
        .then(function () {
          return loader();
        })
        .then(function (val) {
          cachedRuntimeKey = sanitizeStreetKey(val);
          runtimeKeyLoaded = true;
          return getStreetKey();
        })
        .catch(function () {
          runtimeKeyPromise = null;
          return getStreetKey();
        });
    }
    return runtimeKeyPromise;
  }

  function haversineMeters(lat1, lng1, lat2, lng2) {
    var R = 6371000;
    var toRad = Math.PI / 180;
    var dLat = (lat2 - lat1) * toRad;
    var dLng = (lng2 - lng1) * toRad;
    var a = Math.sin(dLat / 2) * Math.sin(dLat / 2)
      + Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad)
      * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return Math.round(2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
  }

  /* ==================== Crisp Inline SVG Icons ==================== */
  function createSvg(className, size, shapes) {
    var svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', className);
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.5');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    for (var i = 0; i < shapes.length; i++) {
      var el = document.createElementNS(SVG_NS, shapes[i][0]);
      var attrs = shapes[i][1];
      for (var k in attrs) {
        if (Object.prototype.hasOwnProperty.call(attrs, k)) {
          el.setAttribute(k, attrs[k]);
        }
      }
      svg.appendChild(el);
    }
    return svg;
  }

  function createStreetIcon(className, size) {
    return createSvg(className, size || 14, [
      ['circle', { cx: '8', cy: '4.2', r: '1.8' }],
      ['path', { d: 'M5.2 10.6c.3-2 1.4-3.1 2.8-3.1s2.5 1.1 2.8 3.1' }],
      ['path', { d: 'M2.6 12.2c1.5 1.1 3.4 1.6 5.4 1.6s3.9-.5 5.4-1.6' }],
    ]);
  }

  function createRoadIcon(size) {
    return createSvg('sv-road-icon', size || 12, [
      ['path', { d: 'M5.5 2.5L3 13.5' }],
      ['path', { d: 'M10.5 2.5L13 13.5' }],
      ['line', { x1: '8', y1: '3.2', x2: '8', y2: '5.4' }],
      ['line', { x1: '8', y1: '7.4', x2: '8', y2: '9.6' }],
      ['line', { x1: '8', y1: '11.4', x2: '8', y2: '13.2' }],
    ]);
  }

  function createSizeIcon(isLarge) {
    if (isLarge) {
      return createSvg('sv-ctrl-icon', 12, [
        ['rect', { x: '2.5', y: '3.5', width: '11', height: '9', rx: '1.3' }],
        ['polyline', { points: '7.5,8.5 5.2,10.8' }],
        ['polyline', { points: '5.2,8.8 5.2,10.8 7.2,10.8' }],
      ]);
    }
    return createSvg('sv-ctrl-icon', 12, [
      ['rect', { x: '2.5', y: '3.5', width: '11', height: '9', rx: '1.3' }],
      ['polyline', { points: '8.2,7.8 10.8,5.2' }],
      ['polyline', { points: '8.8,5.2 10.8,5.2 10.8,7.2' }],
    ]);
  }

  function createExpandIcon(isExpanded) {
    if (isExpanded) {
      return createSvg('sv-ctrl-icon', 12, [
        ['polyline', { points: '6,3 6,6 3,6' }],
        ['polyline', { points: '10,3 10,6 13,6' }],
        ['polyline', { points: '6,13 6,10 3,10' }],
        ['polyline', { points: '10,13 10,10 13,10' }],
      ]);
    }
    return createSvg('sv-ctrl-icon', 12, [
      ['polyline', { points: '3,6.2 3,3 6.2,3' }],
      ['polyline', { points: '9.8,3 13,3 13,6.2' }],
      ['polyline', { points: '3,9.8 3,13 6.2,13' }],
      ['polyline', { points: '9.8,13 13,13 13,9.8' }],
    ]);
  }

  function createCloseIcon(size) {
    return createSvg('sv-close-icon', size || 12, [
      ['line', { x1: '3.5', y1: '3.5', x2: '12.5', y2: '12.5' }],
      ['line', { x1: '12.5', y1: '3.5', x2: '3.5', y2: '12.5' }],
    ]);
  }

  function createExternalIcon() {
    return createSvg('sv-link-ext', 11, [
      ['path', { d: 'M6 3.5H3.5v9h9V10' }],
      ['path', { d: 'M8.5 3.5h4v4' }],
      ['line', { x1: '7.5', y1: '8.5', x2: '12.5', y2: '3.5' }],
    ]);
  }

  /* ==================== UI Construction ==================== */
  function insertToggleButton() {
    var existing = document.getElementById('street-toggle');
    if (existing) {
      dom.toggleBtn = existing;
      dom.toggleLabel = existing.querySelector('.sv-toggle-label');
      if (!existing.dataset.svWired) {
        existing.addEventListener('click', toggle);
        existing.dataset.svWired = '1';
      }
      return existing;
    }

    var viewToggle = document.querySelector('.view-toggle');
    var mode3d = document.getElementById('mode-3d');
    if (!viewToggle && !mode3d) return null;

    var btn = document.createElement('button');
    btn.id = 'street-toggle';
    btn.type = 'button';
    btn.className = 'mode-btn sv-toggle-btn';
    btn.setAttribute('aria-pressed', 'false');
    btn.dataset.svWired = '1';

    var icon = createStreetIcon('sv-toggle-icon', 13);
    var label = document.createElement('span');
    label.className = 'sv-toggle-label';
    btn.appendChild(icon);
    btn.appendChild(label);

    btn.addEventListener('click', toggle);

    if (mode3d && mode3d.parentNode) {
      mode3d.insertAdjacentElement('afterend', btn);
    } else if (viewToggle) {
      viewToggle.appendChild(btn);
    }

    dom.toggleBtn = btn;
    dom.toggleLabel = label;
    return btn;
  }

  function ensureOverlayDom() {
    if (dom.root && document.body.contains(dom.root)) return;

    var root = document.createElement('div');
    root.className = 'sv-root';
    root.id = 'sv-overlay-root';
    root.hidden = true;

    // 1) Compact Help Chip
    var chip = document.createElement('div');
    chip.className = 'sv-chip';
    chip.id = 'street-help-chip';
    chip.setAttribute('role', 'region');
    chip.hidden = true;

    var chipLead = document.createElement('div');
    chipLead.className = 'sv-chip-lead';

    var dot = document.createElement('span');
    dot.className = 'sv-chip-dot';
    dot.setAttribute('aria-hidden', 'true');

    var chipText = document.createElement('span');
    chipText.className = 'sv-chip-text';

    chipLead.appendChild(dot);
    chipLead.appendChild(chipText);

    var chipActions = document.createElement('div');
    chipActions.className = 'sv-chip-actions';

    var pickRoadBtn = document.createElement('button');
    pickRoadBtn.type = 'button';
    pickRoadBtn.id = 'street-pick-road';
    pickRoadBtn.className = 'sv-chip-btn sv-chip-btn--primary';
    pickRoadBtn.appendChild(createRoadIcon(11));
    var pickRoadLabel = document.createElement('span');
    pickRoadLabel.className = 'sv-chip-btn-label';
    pickRoadBtn.appendChild(pickRoadLabel);
    pickRoadBtn.addEventListener('click', function () {
      pickNearbyRoad();
    });

    var pickCenterBtn = document.createElement('button');
    pickCenterBtn.type = 'button';
    pickCenterBtn.id = 'street-pick-center';
    pickCenterBtn.className = 'sv-chip-btn sv-chip-btn--secondary';
    pickCenterBtn.addEventListener('click', function () {
      pickCenter();
    });

    var chipClose = document.createElement('button');
    chipClose.type = 'button';
    chipClose.className = 'sv-chip-close';
    chipClose.appendChild(createCloseIcon(11));
    chipClose.addEventListener('click', deactivate);

    chipActions.appendChild(pickRoadBtn);
    chipActions.appendChild(pickCenterBtn);
    chipActions.appendChild(chipClose);

    chip.appendChild(chipLead);
    chip.appendChild(chipActions);

    // 2) Inset / Expandable Street View Panel
    var panel = document.createElement('section');
    panel.className = 'sv-panel';
    panel.id = 'street-panel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'false');
    panel.hidden = true;

    var head = document.createElement('div');
    head.className = 'sv-panel-head';

    var titleWrap = document.createElement('div');
    titleWrap.className = 'sv-panel-title-wrap';
    titleWrap.appendChild(createStreetIcon('sv-panel-icon', 14));

    var titleEl = document.createElement('h3');
    titleEl.className = 'sv-panel-title';
    titleEl.id = 'street-panel-title';
    titleWrap.appendChild(titleEl);
    panel.setAttribute('aria-labelledby', 'street-panel-title');

    var headActions = document.createElement('div');
    headActions.className = 'sv-panel-actions';

    var sizeBtn = document.createElement('button');
    sizeBtn.type = 'button';
    sizeBtn.id = 'street-panel-size';
    sizeBtn.className = 'sv-ctrl-btn sv-size-btn';
    sizeBtn.setAttribute('aria-pressed', 'false');
    sizeBtn.addEventListener('click', function () {
      if (state.panelSize === 'expanded') {
        setPanelSize(state.prevNonExpandedSize === 'large' ? 'compact' : 'large');
      } else {
        setPanelSize(state.panelSize === 'large' ? 'compact' : 'large');
      }
    });

    var expandBtn = document.createElement('button');
    expandBtn.type = 'button';
    expandBtn.id = 'street-panel-expand';
    expandBtn.className = 'sv-ctrl-btn sv-expand-btn';
    expandBtn.setAttribute('aria-pressed', 'false');
    var expandIconHost = document.createElement('span');
    expandIconHost.className = 'sv-ctrl-icon-host';
    var expandText = document.createElement('span');
    expandText.className = 'sv-expand-text';
    expandBtn.appendChild(expandIconHost);
    expandBtn.appendChild(expandText);
    expandBtn.addEventListener('click', function () {
      if (state.panelSize === 'expanded') {
        setPanelSize(state.prevNonExpandedSize || 'compact');
      } else {
        setPanelSize('expanded');
      }
    });

    var closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.id = 'street-panel-close';
    closeBtn.className = 'sv-close-btn';
    closeBtn.appendChild(createCloseIcon(12));
    closeBtn.addEventListener('click', deactivate);

    headActions.appendChild(sizeBtn);
    headActions.appendChild(expandBtn);
    headActions.appendChild(closeBtn);

    head.appendChild(titleWrap);
    head.appendChild(headActions);

    var body = document.createElement('div');
    body.className = 'sv-panel-body';

    // Provider Tabs: Google Street View | Kakao Roadview
    var tabs = document.createElement('div');
    tabs.className = 'sv-tabs';
    tabs.id = 'street-tabs';
    tabs.setAttribute('role', 'tablist');

    var tabGoogle = document.createElement('button');
    tabGoogle.type = 'button';
    tabGoogle.id = 'street-tab-google';
    tabGoogle.className = 'sv-tab sv-tab--active';
    tabGoogle.dataset.svProvider = 'google';
    tabGoogle.setAttribute('role', 'tab');
    tabGoogle.setAttribute('aria-selected', 'true');
    tabGoogle.setAttribute('aria-controls', 'street-tabpanel-google');
    tabGoogle.addEventListener('click', function () {
      setProvider('google');
    });

    var tabKakao = document.createElement('button');
    tabKakao.type = 'button';
    tabKakao.id = 'street-tab-kakao';
    tabKakao.className = 'sv-tab';
    tabKakao.dataset.svProvider = 'kakao';
    tabKakao.setAttribute('role', 'tab');
    tabKakao.setAttribute('aria-selected', 'false');
    tabKakao.setAttribute('aria-controls', 'street-tabpanel-kakao');
    tabKakao.addEventListener('click', function () {
      setProvider('kakao');
    });

    tabs.addEventListener('keydown', function (e) {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      var next = state.activeProvider === 'google' ? 'kakao' : 'google';
      setProvider(next);
      var focusEl = next === 'google' ? tabGoogle : tabKakao;
      try { focusEl.focus(); } catch (_) {}
    });

    tabs.appendChild(tabGoogle);
    tabs.appendChild(tabKakao);

    // Stage Container (holds active tabpanel)
    var stage = document.createElement('div');
    stage.className = 'sv-stage';

    // Google Tab Panel
    var googlePane = document.createElement('div');
    googlePane.className = 'sv-tabpanel';
    googlePane.id = 'street-tabpanel-google';
    googlePane.setAttribute('role', 'tabpanel');
    googlePane.setAttribute('aria-labelledby', 'street-tab-google');

    var statusEl = document.createElement('div');
    statusEl.className = 'sv-status';
    statusEl.id = 'street-pano-status';
    statusEl.setAttribute('role', 'status');
    statusEl.setAttribute('aria-live', 'polite');
    statusEl.hidden = true;

    var statusMsg = document.createElement('span');
    statusMsg.className = 'sv-status-msg';

    var statusRoadBtn = document.createElement('button');
    statusRoadBtn.type = 'button';
    statusRoadBtn.className = 'sv-status-action';
    statusRoadBtn.hidden = true;
    statusRoadBtn.addEventListener('click', function () {
      pickNearbyRoad();
    });

    statusEl.appendChild(statusMsg);
    statusEl.appendChild(statusRoadBtn);

    // Embedded Google StreetViewPanorama stage (shown ONLY when OK & valid auth)
    var panoWrap = document.createElement('div');
    panoWrap.className = 'sv-pano-wrap';
    panoWrap.id = 'street-pano-wrap';
    panoWrap.hidden = true;

    var panoCanvas = document.createElement('div');
    panoCanvas.className = 'sv-pano-canvas';
    panoCanvas.id = 'street-pano-canvas';

    var panoMeta = document.createElement('div');
    panoMeta.className = 'sv-pano-meta';
    panoMeta.id = 'street-pano-meta';

    panoWrap.appendChild(panoCanvas);
    panoWrap.appendChild(panoMeta);

    googlePane.appendChild(statusEl);
    googlePane.appendChild(panoWrap);

    // Kakao Roadview Tab Panel (iframe created ONLY on explicit user selection)
    var kakaoPane = document.createElement('div');
    kakaoPane.className = 'sv-tabpanel sv-tabpanel--kakao';
    kakaoPane.id = 'street-tabpanel-kakao';
    kakaoPane.setAttribute('role', 'tabpanel');
    kakaoPane.setAttribute('aria-labelledby', 'street-tab-kakao');
    kakaoPane.hidden = true;

    var kakaoWrap = document.createElement('div');
    kakaoWrap.className = 'sv-kakao-wrap';
    kakaoWrap.id = 'street-kakao-wrap';

    var kakaoMeta = document.createElement('div');
    kakaoMeta.className = 'sv-pano-meta sv-kakao-meta';
    kakaoMeta.id = 'street-kakao-meta';

    kakaoPane.appendChild(kakaoWrap);
    kakaoPane.appendChild(kakaoMeta);

    stage.appendChild(googlePane);
    stage.appendChild(kakaoPane);

    // Coords bar
    var coordsRow = document.createElement('div');
    coordsRow.className = 'sv-coords-row';

    var coordsMeta = document.createElement('div');
    coordsMeta.className = 'sv-coords-meta';

    var coordsLabel = document.createElement('span');
    coordsLabel.className = 'sv-coords-label';

    var coordsVal = document.createElement('span');
    coordsVal.className = 'sv-coords-value';
    coordsVal.id = 'street-coords-value';

    coordsMeta.appendChild(coordsLabel);
    coordsMeta.appendChild(coordsVal);

    var copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'sv-copy-btn';
    copyBtn.addEventListener('click', copyCurrentCoords);

    coordsRow.appendChild(coordsMeta);
    coordsRow.appendChild(copyBtn);

    // Two clearly labeled external links (always available)
    var linksWrap = document.createElement('div');
    linksWrap.className = 'sv-links';

    var googleLink = document.createElement('a');
    googleLink.id = 'street-link-google';
    googleLink.className = 'sv-link sv-link--google';
    googleLink.target = '_blank';
    googleLink.rel = 'noopener noreferrer';
    var googleMain = document.createElement('span');
    googleMain.className = 'sv-link-main';
    googleLink.appendChild(googleMain);
    googleLink.appendChild(createExternalIcon());

    var kakaoLink = document.createElement('a');
    kakaoLink.id = 'street-link-kakao';
    kakaoLink.className = 'sv-link sv-link--kakao';
    kakaoLink.target = '_blank';
    kakaoLink.rel = 'noopener noreferrer';
    var kakaoMain = document.createElement('span');
    kakaoMain.className = 'sv-link-main';
    kakaoLink.appendChild(kakaoMain);
    kakaoLink.appendChild(createExternalIcon());

    linksWrap.appendChild(googleLink);
    linksWrap.appendChild(kakaoLink);

    // Footer: coverage notice + repick cue
    var foot = document.createElement('div');
    foot.className = 'sv-panel-foot';

    var disclaimer = document.createElement('p');
    disclaimer.className = 'sv-disclaimer';

    var repickBtn = document.createElement('button');
    repickBtn.type = 'button';
    repickBtn.className = 'sv-repick-btn';
    repickBtn.addEventListener('click', function () {
      if (state.panelSize === 'expanded') {
        setPanelSize(state.prevNonExpandedSize || 'compact');
      }
      if (!state.active) activate();
      if (dom.pickRoadBtn && !dom.pickRoadBtn.hidden) {
        try { dom.pickRoadBtn.focus(); } catch (_) {}
      } else if (dom.pickCenterBtn) {
        try { dom.pickCenterBtn.focus(); } catch (_) {}
      }
    });

    foot.appendChild(disclaimer);
    foot.appendChild(repickBtn);

    body.appendChild(tabs);
    body.appendChild(stage);
    body.appendChild(coordsRow);
    body.appendChild(linksWrap);
    body.appendChild(foot);

    panel.appendChild(head);
    panel.appendChild(body);

    root.appendChild(chip);
    root.appendChild(panel);
    document.body.appendChild(root);

    dom.root = root;
    dom.chip = chip;
    dom.chipText = chipText;
    dom.pickRoadBtn = pickRoadBtn;
    dom.pickRoadLabel = pickRoadLabel;
    dom.pickCenterBtn = pickCenterBtn;
    dom.chipClose = chipClose;
    dom.panel = panel;
    dom.panelTitle = titleEl;
    dom.sizeBtn = sizeBtn;
    dom.expandBtn = expandBtn;
    dom.expandIconHost = expandIconHost;
    dom.expandText = expandText;
    dom.closeBtn = closeBtn;
    dom.tabs = tabs;
    dom.tabGoogle = tabGoogle;
    dom.tabKakao = tabKakao;
    dom.googlePane = googlePane;
    dom.kakaoPane = kakaoPane;
    dom.kakaoWrap = kakaoWrap;
    dom.kakaoMeta = kakaoMeta;
    dom.kakaoIframe = null;
    dom.statusEl = statusEl;
    dom.statusMsg = statusMsg;
    dom.statusRoadBtn = statusRoadBtn;
    dom.panoWrap = panoWrap;
    dom.panoCanvas = panoCanvas;
    dom.panoMeta = panoMeta;
    dom.coordsLabel = coordsLabel;
    dom.coordsVal = coordsVal;
    dom.copyBtn = copyBtn;
    dom.googleLink = googleLink;
    dom.googleMain = googleMain;
    dom.kakaoLink = kakaoLink;
    dom.kakaoMain = kakaoMain;
    dom.disclaimer = disclaimer;
    dom.repickBtn = repickBtn;

    attachPanoCanvasResizeObserver();
    renderSizeControls();
  }

  function updateNearbyRoadButton() {
    if (!dom.pickRoadBtn) return;
    var preset = getCurrentSiteRoadPreset();
    if (!preset) {
      dom.pickRoadBtn.hidden = true;
      return;
    }
    var roadName = getRoadDisplayName(preset);
    dom.pickRoadBtn.hidden = false;
    if (dom.pickRoadLabel) dom.pickRoadLabel.textContent = t('pickRoad');
    var tip = t('pickRoadTitle')(roadName);
    dom.pickRoadBtn.title = tip;
    dom.pickRoadBtn.setAttribute('aria-label', tip);
  }

  function renderSizeControls() {
    if (!dom.panel || !dom.root) return;

    var isExpanded = state.panelSize === 'expanded';
    var isLarge = state.panelSize === 'large';
    var hasInlineStage = (state.activeProvider === 'kakao' && Boolean(dom.kakaoIframe))
      || (state.activeProvider === 'google' && state.panoStatus === 'ok' && !gmapsAuthFailed);

    dom.root.classList.toggle('sv-root--expanded', isExpanded);
    dom.panel.classList.toggle('sv-panel--pano', hasInlineStage);
    dom.panel.classList.toggle('sv-panel--large', isLarge);
    dom.panel.classList.toggle('sv-panel--expanded', isExpanded);

    // Hide help chip while expanded so it never overlaps the expanded header
    if (dom.chip && state.active) {
      dom.chip.hidden = isExpanded;
    }

    if (dom.sizeBtn) {
      dom.sizeBtn.hidden = isExpanded;
      dom.sizeBtn.textContent = '';
      dom.sizeBtn.appendChild(createSizeIcon(isLarge));
      var sizeTitle = isLarge ? t('sizeCompact') : t('sizeEnlarge');
      dom.sizeBtn.title = sizeTitle;
      dom.sizeBtn.setAttribute('aria-label', sizeTitle);
      dom.sizeBtn.setAttribute('aria-pressed', isLarge ? 'true' : 'false');
    }

    if (dom.expandBtn) {
      dom.expandIconHost.textContent = '';
      dom.expandIconHost.appendChild(createExpandIcon(isExpanded));
      dom.expandText.textContent = isExpanded ? t('restoreLabel') : '';
      dom.expandText.hidden = !isExpanded;
      var expandTitle = isExpanded ? t('restoreTitle') : t('expandLabel');
      dom.expandBtn.title = expandTitle;
      dom.expandBtn.setAttribute('aria-label', expandTitle);
      dom.expandBtn.setAttribute('aria-pressed', isExpanded ? 'true' : 'false');
      dom.expandBtn.classList.toggle('sv-expand-btn--active', isExpanded);
    }
  }

  function setPanelSize(nextSize) {
    var valid = (nextSize === 'compact' || nextSize === 'large' || nextSize === 'expanded')
      ? nextSize
      : 'compact';

    if (valid !== 'expanded') {
      state.prevNonExpandedSize = valid;
    }
    state.panelSize = valid;
    renderSizeControls();
    syncOverlayBounds();
    if (state.activeProvider === 'google' && state.panoStatus === 'ok' && !gmapsAuthFailed) {
      scheduleGmapResize();
    }
    return state.panelSize;
  }

  function applyLocalization() {
    if (dom.toggleBtn) {
      if (dom.toggleLabel) dom.toggleLabel.textContent = t('toggleLabel');
      dom.toggleBtn.title = t('toggleTitle');
      dom.toggleBtn.setAttribute('aria-label', t('toggleTitle'));
    }
    if (!dom.root) return;

    dom.chip.setAttribute('aria-label', t('panelTitle'));
    dom.chipText.textContent = state.panelOpen ? t('chipPicked') : t('chipPrompt');
    updateNearbyRoadButton();
    dom.pickCenterBtn.textContent = t('pickCenter');
    dom.pickCenterBtn.title = t('pickCenterTitle');
    dom.pickCenterBtn.setAttribute('aria-label', t('pickCenterTitle'));
    dom.chipClose.title = t('exitLabel');
    dom.chipClose.setAttribute('aria-label', t('exitLabel'));

    dom.panelTitle.textContent = state.activeProvider === 'kakao' && dom.tabs.hidden && !dom.kakaoWrap.hidden ? t('tabKakao') : t('panelTitle');
    dom.closeBtn.title = t('closePanel');
    dom.closeBtn.setAttribute('aria-label', t('closePanel'));

    dom.tabs.setAttribute('aria-label', t('tabListLabel'));
    dom.tabGoogle.textContent = t('tabGoogle');
    dom.tabKakao.textContent = t('tabKakao');
    if (!dom.kakaoWrap.hidden) dom.kakaoMeta.textContent = t('kakaoMetaNote');
    if (dom.kakaoIframe) {
      dom.kakaoIframe.title = t('kakaoIframeTitle');
    }

    dom.coordsLabel.textContent = t('coordsLabel');
    if (!copyResetTimer) {
      dom.copyBtn.textContent = t('copy');
    }
    dom.googleMain.textContent = t('googleLink');
    dom.googleLink.title = t('googleLinkTitle');
    dom.googleLink.setAttribute('aria-label', t('googleLinkTitle'));
    dom.kakaoMain.textContent = t('kakaoLink');
    dom.kakaoLink.title = t('kakaoLinkTitle');
    dom.kakaoLink.setAttribute('aria-label', t('kakaoLinkTitle'));
    dom.disclaimer.textContent = t('disclaimer');
    dom.repickBtn.textContent = t('repick');
    dom.repickBtn.title = t('repickTitle');

    renderSizeControls();
    renderPanoStatus();
  }

  function syncOverlayBounds() {
    if (!dom.root) return;
    var activeContainer = is3DMode()
      ? document.getElementById('cesium-container')
      : document.getElementById('map');

    if (!activeContainer) {
      activeContainer = document.querySelector('main');
    }
    if (!activeContainer) return;

    var rect = activeContainer.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      dom.root.style.top = Math.round(rect.top) + 'px';
      dom.root.style.left = Math.round(rect.left) + 'px';
      dom.root.style.width = Math.round(rect.width) + 'px';
      dom.root.style.height = Math.round(rect.height) + 'px';
    }
  }

  function copyCurrentCoords() {
    if (!state.point || !dom.copyBtn) return;
    var text = formatCoord(state.point.lat) + ', ' + formatCoord(state.point.lng);
    var markCopied = function () {
      dom.copyBtn.textContent = t('copied');
      clearTimeout(copyResetTimer);
      copyResetTimer = setTimeout(function () {
        copyResetTimer = null;
        if (dom.copyBtn) dom.copyBtn.textContent = t('copy');
      }, 1400);
    };

    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard.writeText(text).then(markCopied, function () {});
      return;
    }
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      markCopied();
    } catch (_) {}
  }

  /* ==================== Kakao Roadview Iframe Lifecycle ==================== */
  function releaseKakaoIframe() {
    state.kakaoLoadedForSeq = 0;
    if (dom.kakaoIframe) {
      try {
        dom.kakaoIframe.src = 'about:blank';
      } catch (_) {}
      if (dom.kakaoIframe.parentNode) {
        dom.kakaoIframe.parentNode.removeChild(dom.kakaoIframe);
      }
      dom.kakaoIframe = null;
    }
    if (dom.kakaoWrap) {
      dom.kakaoWrap.textContent = '';
    }
  }

  function mountKakaoIframeForCurrentPoint() {
    if (!dom.kakaoWrap || !state.point || !state.links || !state.links.kakao) return;
    if (dom.kakaoIframe && state.kakaoLoadedForSeq === requestSeq) return;

    releaseKakaoIframe();

    // Kakao's mobile site routes this link to its app and disallows framing.
    // Let mobile users choose which app to open without navigating the host page.
    const nativeMap = navigator.userAgentData?.mobile || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent)
      || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    dom.kakaoWrap.hidden = !!nativeMap;
    if (nativeMap) {
      dom.kakaoMeta.textContent = getLang() === 'en'
        ? 'Open this point in your maps app or a new tab.'
        : '선택한 위치를 지도 앱이나 새 창에서 확인하세요.';
      return;
    }
    var iframe = document.createElement('iframe');
    iframe.id = 'street-kakao-iframe';
    iframe.className = 'sv-kakao-frame';
    iframe.title = t('kakaoIframeTitle');
    iframe.setAttribute('loading', 'eager');
    iframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
    iframe.allowFullscreen = true;
    // Official public Kakao Roadview link only — never overlay anything over the viewer
    iframe.src = state.links.kakao;

    dom.kakaoWrap.appendChild(iframe);
    dom.kakaoIframe = iframe;
    state.kakaoLoadedForSeq = requestSeq;
  }

  function updateProviderTabsUi() {
    if (!dom.tabGoogle || !dom.tabKakao || !dom.googlePane || !dom.kakaoPane) return;
    var isKakao = state.activeProvider === 'kakao';

    dom.tabGoogle.classList.toggle('sv-tab--active', !isKakao);
    dom.tabGoogle.setAttribute('aria-selected', isKakao ? 'false' : 'true');
    dom.tabGoogle.tabIndex = isKakao ? -1 : 0;

    dom.tabKakao.classList.toggle('sv-tab--active', isKakao);
    dom.tabKakao.setAttribute('aria-selected', isKakao ? 'true' : 'false');
    dom.tabKakao.tabIndex = isKakao ? 0 : -1;

    dom.googlePane.hidden = isKakao;
    dom.kakaoPane.hidden = !isKakao;
  }

  // An unavailable Google embed should never leave a blank pane. Keep
  // the official Google Maps deep link and display the selected Korean road.
  function showRoadview() {
    if (!state.panelOpen) return;
    setProvider('kakao');
    dom.tabs.hidden = true;
    dom.panelTitle.textContent = dom.kakaoWrap.hidden ? t('panelTitle') : t('tabKakao');
  }

  function setProvider(provider) {
    var target = provider === 'kakao' ? 'kakao' : 'google';
    state.activeProvider = target;
    updateProviderTabsUi();

    if (target === 'kakao') {
      if (svPanorama && typeof svPanorama.setVisible === 'function') {
        try { svPanorama.setVisible(false); } catch (_) {}
      }
      if (state.panelOpen && state.point) {
        mountKakaoIframeForCurrentPoint();
      }
    } else {
      // Release third-party Kakao iframe when switching back to Google
      releaseKakaoIframe();
      if (state.panelOpen && state.panoStatus === 'ok' && state.panoId && !gmapsAuthFailed && svClasses) {
        mountOrUpdateGooglePanorama(svClasses, state.panoId);
      }
      renderPanoStatus();
    }

    renderSizeControls();
    return state.activeProvider;
  }

  /* ==================== Markers (2D Leaflet & 3D Cesium) ==================== */
  function clearLeafletMarker() {
    if (!leafletMarker) return;
    try {
      var lmap = window.LeafletMap;
      if (lmap && typeof lmap.removeLayer === 'function') {
        lmap.removeLayer(leafletMarker);
      } else if (typeof leafletMarker.remove === 'function') {
        leafletMarker.remove();
      }
    } catch (_) {}
    leafletMarker = null;
  }

  function clearCesiumMarker() {
    clearTimeout(cesiumSyncTimer);
    cesiumSyncTimer = null;
    if (!cesiumMarker) return;
    try {
      var v = window._cesiumViewer;
      if (v && typeof v.isDestroyed === 'function' && !v.isDestroyed() && v.entities) {
        v.entities.remove(cesiumMarker);
        if (v.scene && typeof v.scene.requestRender === 'function') {
          v.scene.requestRender();
        }
      }
    } catch (_) {}
    cesiumMarker = null;
  }

  function clearAllMarkers() {
    clearLeafletMarker();
    clearCesiumMarker();
  }

  function placeLeafletMarker(lat, lng) {
    clearLeafletMarker();
    var lmap = window.LeafletMap;
    if (!lmap || typeof window.L === 'undefined' || typeof window.L.marker !== 'function') return;
    try {
      var icon = window.L.divIcon({
        className: 'sv-map-pin-wrap',
        html: '<span class="sv-map-pin"><span class="sv-map-pin-pulse"></span><span class="sv-map-pin-core"></span></span>',
        iconSize: [28, 28],
        iconAnchor: [14, 14],
      });
      leafletMarker = window.L.marker([lat, lng], {
        icon: icon,
        interactive: false,
        keyboard: false,
        zIndexOffset: 1500,
      }).addTo(lmap);
    } catch (_) {
      leafletMarker = null;
    }
  }

  function placeCesiumMarker(lat, lng) {
    clearCesiumMarker();
    var v = window._cesiumViewer;
    if (!v || (typeof v.isDestroyed === 'function' && v.isDestroyed())) return;
    if (typeof window.Cesium === 'undefined' || !v.entities) return;
    try {
      var isApart = document.documentElement && document.documentElement.dataset.theme === 'apart';
      var fillHex = isApart ? '#a56632' : '#4cc99e';
      var outlineHex = isApart ? '#fffdf8' : '#ffffff';
      var pointSpec = {
        pixelSize: 12,
        color: window.Cesium.Color.fromCssColorString(fillHex),
        outlineColor: window.Cesium.Color.fromCssColorString(outlineHex),
        outlineWidth: 3,
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      };
      if (window.Cesium.HeightReference && window.Cesium.HeightReference.CLAMP_TO_GROUND !== undefined) {
        pointSpec.heightReference = window.Cesium.HeightReference.CLAMP_TO_GROUND;
      }
      cesiumMarker = v.entities.add({
        position: window.Cesium.Cartesian3.fromDegrees(lng, lat, 0),
        point: pointSpec,
      });
      if (v.scene && typeof v.scene.requestRender === 'function') {
        v.scene.requestRender();
      }
    } catch (_) {
      cesiumMarker = null;
    }
  }

  function syncMarkersForPoint(point) {
    if (!point) {
      clearAllMarkers();
      return;
    }
    placeLeafletMarker(point.lat, point.lng);
    placeCesiumMarker(point.lat, point.lng);
  }

  /* ==================== Coordinate Picking (2D & 3D) ==================== */
  function pickLeafletLatLngFromEvent(e) {
    var lmap = window.LeafletMap;
    var mapEl = document.getElementById('map');
    if (!lmap || !mapEl || typeof lmap.containerPointToLatLng !== 'function') return null;

    var rect = mapEl.getBoundingClientRect();
    var cx = e.clientX;
    var cy = e.clientY;

    // Handle synthetic .click() where clientX/clientY default to (0, 0) outside map rect
    if ((!Number.isFinite(cx) || !Number.isFinite(cy)) || (cx === 0 && cy === 0 && (rect.left > 0 || rect.top > 0))) {
      var target = e.target;
      if (target && target !== mapEl && typeof target.getBoundingClientRect === 'function') {
        var tr = target.getBoundingClientRect();
        if (tr.width > 0 && tr.height > 0) {
          cx = tr.left + tr.width / 2;
          cy = tr.top + tr.height / 2;
        }
      }
      if ((cx === 0 && cy === 0) && typeof lmap.getCenter === 'function') {
        var c = lmap.getCenter();
        return c ? normalizeCoords(c.lat, c.lng) : null;
      }
    }

    var localX = cx - rect.left;
    var localY = cy - rect.top;
    var pt = (typeof window.L !== 'undefined' && typeof window.L.point === 'function')
      ? window.L.point(localX, localY)
      : { x: localX, y: localY };

    try {
      var latLng = lmap.containerPointToLatLng(pt);
      return latLng ? normalizeCoords(latLng.lat, latLng.lng) : null;
    } catch (_) {
      return null;
    }
  }

  function pickCesiumLatLngAtCanvasXY(viewer, localX, localY) {
    if (!viewer || (typeof viewer.isDestroyed === 'function' && viewer.isDestroyed())) return null;
    if (typeof window.Cesium === 'undefined' || !viewer.scene || !viewer.camera) return null;

    var Cesium = window.Cesium;
    var pos = new Cesium.Cartesian2(localX, localY);
    var cart = null;

    // 1) Terrain pick via camera ray + globe.pick
    try {
      var ray = viewer.camera.getPickRay(pos);
      if (ray && viewer.scene.globe && typeof viewer.scene.globe.pick === 'function') {
        cart = viewer.scene.globe.pick(ray, viewer.scene);
      }
    } catch (_) {}

    // 2) Depth/surface pickPosition fallback (e.g. 3D buildings/tilesets or mocked scene)
    if (!Cesium.defined(cart) && viewer.scene.pickPositionSupported && typeof viewer.scene.pickPosition === 'function') {
      try {
        var picked = viewer.scene.pickPosition(pos);
        if (Cesium.defined(picked)) {
          cart = picked;
        }
      } catch (_) {}
    }

    // 3) Ellipsoid fallback
    if (!Cesium.defined(cart) && typeof viewer.camera.pickEllipsoid === 'function') {
      try {
        var ellipsoid = viewer.scene.globe ? viewer.scene.globe.ellipsoid : Cesium.Ellipsoid.WGS84;
        cart = viewer.camera.pickEllipsoid(pos, ellipsoid);
      } catch (_) {}
    }

    if (!Cesium.defined(cart)) return null;
    try {
      var carto = Cesium.Cartographic.fromCartesian(cart);
      if (!carto) return null;
      return normalizeCoords(
        Cesium.Math.toDegrees(carto.latitude),
        Cesium.Math.toDegrees(carto.longitude)
      );
    } catch (_) {
      return null;
    }
  }

  function pickCesiumLatLngFromClientXY(clientX, clientY) {
    var viewer = window._cesiumViewer;
    if (!viewer || (typeof viewer.isDestroyed === 'function' && viewer.isDestroyed())) return null;
    var canvas = (viewer.scene && viewer.scene.canvas) || document.querySelector('#cesium-container canvas');
    if (!canvas) return null;

    var rect = canvas.getBoundingClientRect();
    var x = clientX - rect.left;
    var y = clientY - rect.top;
    if (!Number.isFinite(x) || !Number.isFinite(y) || (clientX === 0 && clientY === 0 && (rect.left > 0 || rect.top > 0))) {
      x = rect.width / 2;
      y = rect.height / 2;
    }
    return pickCesiumLatLngAtCanvasXY(viewer, x, y);
  }

  function getActiveMapCenter() {
    if (is3DMode()) {
      var viewer = window._cesiumViewer;
      if (viewer && !(typeof viewer.isDestroyed === 'function' && viewer.isDestroyed())) {
        var canvas = viewer.scene && viewer.scene.canvas;
        if (canvas && canvas.clientWidth > 0 && canvas.clientHeight > 0) {
          var picked = pickCesiumLatLngAtCanvasXY(viewer, canvas.clientWidth / 2, canvas.clientHeight / 2);
          if (picked) return picked;
        }
        try {
          if (viewer.camera && viewer.camera.positionCartographic && typeof window.Cesium !== 'undefined') {
            var c = viewer.camera.positionCartographic;
            var camCoord = normalizeCoords(
              window.Cesium.Math.toDegrees(c.latitude),
              window.Cesium.Math.toDegrees(c.longitude)
            );
            if (camCoord) return camCoord;
          }
        } catch (_) {}
      }
    }

    var lmap = window.LeafletMap;
    if (lmap && typeof lmap.getCenter === 'function') {
      try {
        var center = lmap.getCenter();
        if (center) return normalizeCoords(center.lat, center.lng);
      } catch (_) {}
    }

    return null;
  }

  /* ==================== MapPopup Guard (3D VworldBuildings) ==================== */
  function installMapPopupGuard() {
    if (mapPopupGuarded) return;
    if (window.MapPopup && typeof window.MapPopup.show === 'function') {
      origMapPopupShow = window.MapPopup.show;
      window.MapPopup.show = function () {
        if (state.active) return;
        return origMapPopupShow.apply(this, arguments);
      };
      mapPopupGuarded = true;
    }
  }

  function removeMapPopupGuard() {
    if (!mapPopupGuarded) return;
    if (window.MapPopup && origMapPopupShow) {
      window.MapPopup.show = origMapPopupShow;
    }
    origMapPopupShow = null;
    mapPopupGuarded = false;
  }

  /* ==================== Click & Gesture Interception ==================== */
  var PROTECTED_CONTROL_SELECTOR = [
    '.leaflet-control-container',
    '.leaflet-control',
    '#cesium-source-credit',
    '#cesium-error-overlay',
    '.cesium-viewer-toolbar',
    '.cesium-viewer-bottom',
    '.cesium-widget-credits',
    '.sv-root',
    'header',
    '#sidebar',
    '#legend',
    '#legend-toggle',
    '#mobile-sidebar-fab',
    '#mobile-sidebar-backdrop',
    '.modal',
  ].join(', ');

  function getActiveMapElement() {
    return is3DMode()
      ? document.getElementById('cesium-container')
      : document.getElementById('map');
  }

  function isTargetInsidePickableMap(target) {
    if (!target) return false;
    var el = target.nodeType === 3 ? target.parentElement : target;
    if (!el || el.nodeType !== 1) return false;
    var mapEl = getActiveMapElement();
    if (!mapEl || !mapEl.contains(el)) return false;
    if (typeof el.closest === 'function' && el.closest(PROTECTED_CONTROL_SELECTOR)) {
      return false;
    }
    return true;
  }

  function onLeafletDrag() {
    lastMapGestureAt = Date.now();
  }

  function onPointerDownCapture(e) {
    if (!state.active) return;
    if (!isTargetInsidePickableMap(e.target)) {
      pointerTrack = null;
      return;
    }
    var pid = e.pointerId !== undefined ? e.pointerId : 'mouse';
    activePointers.set(pid, true);

    if (activePointers.size > 1) {
      if (pointerTrack) pointerTrack.multiTouch = true;
      return;
    }

    if (e.button !== undefined && e.button !== 0) {
      pointerTrack = null;
      return;
    }

    pointerTrack = {
      pointerId: pid,
      pointerType: e.pointerType || 'mouse',
      startX: e.clientX,
      startY: e.clientY,
      startTime: Date.now(),
      dragged: false,
      multiTouch: false,
      in3D: is3DMode(),
    };
  }

  function onPointerMoveCapture(e) {
    if (!state.active || !pointerTrack) return;
    var pid = e.pointerId !== undefined ? e.pointerId : 'mouse';
    if (pointerTrack.pointerId !== pid) return;
    var dx = e.clientX - pointerTrack.startX;
    var dy = e.clientY - pointerTrack.startY;
    if (Math.hypot(dx, dy) > DRAG_THRESHOLD_PX) {
      pointerTrack.dragged = true;
    }
  }

  function onPointerUpCapture(e) {
    var pid = e.pointerId !== undefined ? e.pointerId : 'mouse';
    activePointers.delete(pid);
    if (!state.active || !pointerTrack || pointerTrack.pointerId !== pid) return;

    var dx = e.clientX - pointerTrack.startX;
    var dy = e.clientY - pointerTrack.startY;
    if (Math.hypot(dx, dy) > DRAG_THRESHOLD_PX) {
      pointerTrack.dragged = true;
    }

    // Touch fallback for 3D Cesium where canvas pointerdown preventDefault can suppress native click
    if (
      pointerTrack.in3D &&
      pointerTrack.pointerType === 'touch' &&
      !pointerTrack.dragged &&
      !pointerTrack.multiTouch &&
      (Date.now() - pointerTrack.startTime) < 500
    ) {
      var upX = e.clientX;
      var upY = e.clientY;
      var capturedSeq = requestSeq;
      clearTimeout(touchFallbackTimer);
      touchFallbackTimer = setTimeout(function () {
        touchFallbackTimer = null;
        if (!state.active || capturedSeq !== requestSeq) return;
        if (Date.now() - lastTouchPickAt < 250) return;
        var pt = pickCesiumLatLngFromClientXY(upX, upY);
        if (pt) {
          lastTouchPickAt = Date.now();
          pickPoint(pt.lat, pt.lng);
        }
      }, 65);
    }
  }

  function onPointerCancelCapture(e) {
    var pid = e.pointerId !== undefined ? e.pointerId : 'mouse';
    activePointers.delete(pid);
    if (pointerTrack && pointerTrack.pointerId === pid) {
      pointerTrack.dragged = true;
    }
  }

  function onMapClickCapture(e) {
    if (!state.active) return;
    if (!isTargetInsidePickableMap(e.target)) return;

    if (e.button !== undefined && e.button !== 0) return;

    var track = pointerTrack;
    pointerTrack = null;

    if (track) {
      if (track.dragged || track.multiTouch) return;
      if (Date.now() - lastMapGestureAt < GESTURE_COOLDOWN_MS) return;
    }

    // Intercept genuine map click before polygons, marker buttons, or popups handle it
    e.preventDefault();
    e.stopPropagation();
    if (typeof e.stopImmediatePropagation === 'function') {
      e.stopImmediatePropagation();
    }

    clearTimeout(touchFallbackTimer);
    touchFallbackTimer = null;

    var coord = null;
    if (is3DMode()) {
      coord = pickCesiumLatLngFromClientXY(e.clientX, e.clientY);
      if (window._cesiumViewer && !(typeof window._cesiumViewer.isDestroyed === 'function' && window._cesiumViewer.isDestroyed())) {
        try { window._cesiumViewer.selectedEntity = undefined; } catch (_) {}
      }
      if (window.MapPopup && typeof window.MapPopup.hide === 'function') {
        try { window.MapPopup.hide(); } catch (_) {}
      }
    } else {
      coord = pickLeafletLatLngFromEvent(e);
      if (window.LeafletMap && typeof window.LeafletMap.closePopup === 'function') {
        try { window.LeafletMap.closePopup(); } catch (_) {}
      }
    }

    if (coord) {
      lastTouchPickAt = Date.now();
      pickPoint(coord.lat, coord.lng);
    }
  }

  function attachMapListeners() {
    if (mapListenersAttached) return;
    document.addEventListener('pointerdown', onPointerDownCapture, { capture: true, passive: true });
    document.addEventListener('pointermove', onPointerMoveCapture, { capture: true, passive: true });
    document.addEventListener('pointerup', onPointerUpCapture, { capture: true, passive: true });
    document.addEventListener('pointercancel', onPointerCancelCapture, { capture: true, passive: true });
    document.addEventListener('click', onMapClickCapture, true);
    mapListenersAttached = true;

    var lmap = window.LeafletMap;
    if (lmap && typeof lmap.on === 'function') {
      leafletBoundMap = lmap;
      lmap.on('dragstart', onLeafletDrag);
      lmap.on('dragend', onLeafletDrag);
    }

    installMapPopupGuard();
  }

  function detachMapListeners() {
    if (mapListenersAttached) {
      document.removeEventListener('pointerdown', onPointerDownCapture, { capture: true });
      document.removeEventListener('pointermove', onPointerMoveCapture, { capture: true });
      document.removeEventListener('pointerup', onPointerUpCapture, { capture: true });
      document.removeEventListener('pointercancel', onPointerCancelCapture, { capture: true });
      document.removeEventListener('click', onMapClickCapture, true);
      mapListenersAttached = false;
    }

    if (leafletBoundMap && typeof leafletBoundMap.off === 'function') {
      try {
        leafletBoundMap.off('dragstart', onLeafletDrag);
        leafletBoundMap.off('dragend', onLeafletDrag);
      } catch (_) {}
    }
    leafletBoundMap = null;
    activePointers.clear();
    pointerTrack = null;
    clearTimeout(touchFallbackTimer);
    touchFallbackTimer = null;

    removeMapPopupGuard();
  }

  /* ==================== Google Maps JS API (Lazy In-Panel Panorama) ==================== */
  function triggerGmapResizeNow() {
    if (!svPanorama || !dom.panoWrap || dom.panoWrap.hidden || gmapsAuthFailed) return;
    if (window.google && window.google.maps && window.google.maps.event && typeof window.google.maps.event.trigger === 'function') {
      try { window.google.maps.event.trigger(svPanorama, 'resize'); } catch (_) {}
    }
  }

  function scheduleGmapResize() {
    if (gmapResizeRaf && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(gmapResizeRaf);
      gmapResizeRaf = null;
    }
    clearTimeout(gmapResizeTimer);
    triggerGmapResizeNow();
    if (typeof requestAnimationFrame === 'function') {
      gmapResizeRaf = requestAnimationFrame(function () {
        gmapResizeRaf = null;
        triggerGmapResizeNow();
      });
    }
    gmapResizeTimer = setTimeout(function () {
      gmapResizeTimer = null;
      triggerGmapResizeNow();
    }, 240);
  }

  function attachPanoCanvasResizeObserver() {
    if (panoCanvasObserver || typeof ResizeObserver === 'undefined' || !dom.panoCanvas) return;
    panoCanvasObserver = new ResizeObserver(function (entries) {
      if (!entries || !entries.length) return;
      var cr = entries[0].contentRect;
      if (cr && cr.width > 0 && cr.height > 0 && state.activeProvider === 'google' && state.panoStatus === 'ok' && !gmapsAuthFailed) {
        triggerGmapResizeNow();
      }
    });
    panoCanvasObserver.observe(dom.panoCanvas);
  }

  function handleGoogleCredentialFailure() {
    gmapsAuthFailed = true;
    hidePanoramaStage();
    if (state.panelOpen) showRoadview();
    if (state.panelOpen) {
      state.panoStatus = 'error';
      renderPanoStatus();
      renderSizeControls();
    }
  }

  function hookGmAuthFailure() {
    if (gmapsAuthHooked) return;
    gmapsAuthHooked = true;
    var prev = window.gm_authFailure;
    window.gm_authFailure = function () {
      handleGoogleCredentialFailure();
      if (typeof prev === 'function') {
        try { prev.apply(this, arguments); } catch (_) {}
      }
    };
  }

  function attachGmapErrorObserver() {
    if (gmapErrorObserver || typeof MutationObserver === 'undefined' || !dom.panoCanvas) return;
    gmapErrorObserver = new MutationObserver(function () {
      if (!dom.panoCanvas || gmapsAuthFailed) return;
      if (dom.panoCanvas.querySelector('.gm-err-container, .gm-err-content')) {
        handleGoogleCredentialFailure();
      }
    });
    gmapErrorObserver.observe(dom.panoCanvas, { childList: true, subtree: true });
  }

  async function resolveStreetViewClasses() {
    if (!window.google || !window.google.maps) return null;
    var maps = window.google.maps;
    if (typeof maps.importLibrary === 'function') {
      try {
        var lib = await maps.importLibrary('streetView');
        if (lib && lib.StreetViewService && lib.StreetViewPanorama) {
          return {
            StreetViewService: lib.StreetViewService,
            StreetViewPanorama: lib.StreetViewPanorama,
            StreetViewStatus: lib.StreetViewStatus || maps.StreetViewStatus,
            StreetViewPreference: lib.StreetViewPreference || maps.StreetViewPreference,
          };
        }
      } catch (_) {}
    }
    if (maps.StreetViewService && maps.StreetViewPanorama) {
      return {
        StreetViewService: maps.StreetViewService,
        StreetViewPanorama: maps.StreetViewPanorama,
        StreetViewStatus: maps.StreetViewStatus,
        StreetViewPreference: maps.StreetViewPreference,
      };
    }
    return null;
  }

  function loadGoogleMapsApi(key) {
    var cleanKey = sanitizeStreetKey(key) || getStreetKey();
    if (!cleanKey || gmapsAuthFailed) {
      return Promise.reject(new Error('street_key_unavailable'));
    }

    // Reuse if already loaded (or pre-provided by environment/tests)
    if (window.google && window.google.maps) {
      hookGmAuthFailure();
      return resolveStreetViewClasses().then(function (cls) {
        if (cls && !gmapsAuthFailed) {
          svClasses = cls;
          return cls;
        }
        throw new Error('street_view_lib_missing');
      });
    }

    if (gmapsLoadPromise) return gmapsLoadPromise;

    hookGmAuthFailure();

    gmapsLoadPromise = new Promise(function (resolve, reject) {
      var cbName = '__twinlandSvGmapsCb_' + Date.now();
      var script = document.createElement('script');
      var settled = false;
      var timer = null;

      function cleanup() {
        clearTimeout(timer);
        try { delete window[cbName]; } catch (_) { window[cbName] = undefined; }
      }

      function fail(reason) {
        if (settled) return;
        settled = true;
        cleanup();
        gmapsLoadPromise = null;
        if (script.parentNode) script.parentNode.removeChild(script);
        reject(new Error(reason));
      }

      window[cbName] = function () {
        if (settled) return;
        cleanup();
        resolveStreetViewClasses().then(function (cls) {
          if (settled) return;
          if (!cls || gmapsAuthFailed) {
            settled = true;
            gmapsLoadPromise = null;
            reject(new Error('street_view_unavailable'));
            return;
          }
          svClasses = cls;
          settled = true;
          resolve(cls);
        }, function () {
          fail('street_view_import_failed');
        });
      };

      timer = setTimeout(function () {
        fail('gmaps_timeout');
      }, GMAPS_LOAD_TIMEOUT_MS);

      script.async = true;
      script.defer = true;
      script.dataset.svGmaps = '1';
      script.onerror = function () {
        fail('gmaps_script_error');
      };

      // Official Google Maps JS API endpoint — quarterly release, KR region (key never logged)
      var params = [
        'key=' + encodeURIComponent(cleanKey),
        'v=quarterly',
        'region=KR',
        'language=' + encodeURIComponent(getLang()),
        'loading=async',
        'callback=' + encodeURIComponent(cbName),
      ];
      script.src = 'https://maps.googleapis.com/maps/api/js?' + params.join('&');
      document.head.appendChild(script);
    });

    return gmapsLoadPromise;
  }

  function queryNearestPanorama(service, req, okStatus) {
    return new Promise(function (resolve) {
      var settled = false;
      function finish(data, status) {
        if (settled) return;
        settled = true;
        resolve({ data: data, status: status });
      }
      try {
        var ret = service.getPanorama(req, function (data, status) {
          finish(data, status);
        });
        if (ret && typeof ret.then === 'function') {
          ret.then(function (res) {
            var data = (res && res.data) ? res.data : res;
            var valid = Boolean(data && data.location && data.location.pano);
            finish(data, valid ? (okStatus || 'OK') : 'ZERO_RESULTS');
          }, function (err) {
            finish(null, (err && err.code) || 'ERROR');
          });
        }
      } catch (_) {
        finish(null, 'ERROR');
      }
    });
  }

  function extractLatLng(ll) {
    if (!ll) return null;
    var la = typeof ll.lat === 'function' ? ll.lat() : ll.lat;
    var ln = typeof ll.lng === 'function' ? ll.lng() : ll.lng;
    if (Number.isFinite(la) && Number.isFinite(ln)) {
      return { lat: la, lng: ln };
    }
    return null;
  }

  function updatePanoLink(panoId) {
    if (!panoId || !state.links) return;
    // Opening the exact scene also works when the nearest panorama is off the picked point.
    const url = new URL(state.links.google);
    url.searchParams.set('pano', panoId);
    dom.googleLink.href = url.toString();
  }

  function attachPanoramaListeners(pano) {
    if (!pano || svPanoramaListenersAttached || typeof pano.addListener !== 'function') return;
    svPanoramaListenersAttached = true;

    pano.addListener('status_changed', function () {
      if (!state.panelOpen || state.activeProvider !== 'google' || gmapsAuthFailed) return;
      if (typeof pano.getStatus !== 'function') return;
      var st = pano.getStatus();
      var okStatus = (svClasses && svClasses.StreetViewStatus && svClasses.StreetViewStatus.OK) || 'OK';
      if (st && st !== okStatus && st !== 'OK') {
        hidePanoramaStage();
        state.panoStatus = (st === 'ZERO_RESULTS' || st === 'NOT_FOUND') ? 'unavailable' : 'error';
        renderPanoStatus();
        renderSizeControls();
      }
    });

    pano.addListener('pano_changed', function () {
      if (!state.panelOpen || !state.point || state.panoStatus !== 'ok' || gmapsAuthFailed) return;
      try {
        var current = pano.getPano();
        if (current && current !== state.panoId) {
          state.panoId = current;
          state.panoDate = '';
          state.panoDesc = '';
          updatePanoLink(current);
        }
        var loc = typeof pano.getLocation === 'function' ? pano.getLocation() : null;
        var pos = typeof pano.getPosition === 'function' ? pano.getPosition() : (loc && loc.latLng);
        var coords = extractLatLng(pos);
        if (coords) {
          state.panoDistanceM = haversineMeters(state.point.lat, state.point.lng, coords.lat, coords.lng);
        }
        if (loc) {
          var nextDesc = String(loc.shortDescription || loc.description || '').trim();
          if (nextDesc) state.panoDesc = nextDesc;
        }
        renderPanoMeta();
      } catch (_) {}
    });
  }

  function mountOrUpdateGooglePanorama(cls, panoId) {
    if (!cls || !panoId || !dom.panoWrap || !dom.panoCanvas || gmapsAuthFailed) return;

    // Ensure container is visible & sized BEFORE instantiating/updating StreetViewPanorama
    dom.panoWrap.hidden = false;
    renderSizeControls();
    attachGmapErrorObserver();

    if (!svPanorama) {
      svPanorama = new cls.StreetViewPanorama(dom.panoCanvas, {
        pano: panoId,
        addressControl: true,
        linksControl: true,
        zoomControl: true,
        panControl: false,
        enableCloseButton: false,
        fullscreenControl: true,
        motionTracking: false,
        motionTrackingControl: false,
        visible: true,
      });
      attachPanoramaListeners(svPanorama);
    } else {
      if (typeof svPanorama.setPano === 'function') svPanorama.setPano(panoId);
      if (typeof svPanorama.setVisible === 'function') svPanorama.setVisible(true);
    }

    scheduleGmapResize();

    // Immediate guard if Google already rendered an error overlay synchronously
    if (dom.panoCanvas.querySelector('.gm-err-container, .gm-err-content')) {
      handleGoogleCredentialFailure();
    }
  }

  function hidePanoramaStage() {
    if (gmapResizeRaf && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(gmapResizeRaf);
      gmapResizeRaf = null;
    }
    clearTimeout(gmapResizeTimer);
    gmapResizeTimer = null;

    if (svPanorama && typeof svPanorama.setVisible === 'function') {
      try { svPanorama.setVisible(false); } catch (_) {}
    }
    if (dom.panoWrap) dom.panoWrap.hidden = true;
    if (dom.panel) dom.panel.classList.remove('sv-panel--pano');
    if (dom.panoMeta) dom.panoMeta.textContent = '';
    state.panoId = '';
    state.panoMetaText = '';
    state.panoDistanceM = null;
    state.panoDate = '';
    state.panoDesc = '';
    state.panoSearchRadiusM = null;
  }

  function renderPanoMeta() {
    if (!dom.panoMeta) return;
    var parts = [];
    var label = state.panoDesc || t('panoFallbackName');
    if (label) parts.push(label);

    if (typeof state.panoDistanceM === 'number' && Number.isFinite(state.panoDistanceM)) {
      if (state.panoDistanceM <= 8) {
        parts.push(t('panoNearPick')(state.panoDistanceM));
      } else {
        parts.push(t('panoOffsetMeters')(state.panoDistanceM));
      }
    }

    if (state.panoDate) parts.push(state.panoDate);

    var line = parts.join(' · ');
    state.panoMetaText = line;
    dom.panoMeta.textContent = line;
    dom.panoMeta.title = line;
    dom.panoMeta.hidden = !line;
  }

  function shouldOfferRoadShortcutInStatus() {
    var preset = getCurrentSiteRoadPreset();
    if (!preset || !state.point) return null;
    var dist = haversineMeters(state.point.lat, state.point.lng, preset.lat, preset.lng);
    if (dist <= 30) return null;
    return preset;
  }

  function renderPanoStatus() {
    if (!dom.statusEl || !dom.statusMsg) return;
    dom.statusEl.className = 'sv-status';
    if (dom.statusRoadBtn) dom.statusRoadBtn.hidden = true;

    if (state.panoStatus === 'loading') {
      dom.statusEl.classList.add('sv-status--loading');
      dom.statusMsg.textContent = t('panoLoading');
      dom.statusEl.hidden = false;
    } else if (state.panoStatus === 'unavailable') {
      dom.statusEl.classList.add('sv-status--warn');
      dom.statusMsg.textContent = t('panoUnavailable');
      var preset = shouldOfferRoadShortcutInStatus();
      if (preset && dom.statusRoadBtn) {
        dom.statusRoadBtn.textContent = t('pickRoadAction')(getRoadDisplayName(preset));
        dom.statusRoadBtn.hidden = false;
      }
      dom.statusEl.hidden = false;
    } else if (state.panoStatus === 'error') {
      dom.statusEl.classList.add('sv-status--warn');
      dom.statusMsg.textContent = t('panoError');
      dom.statusEl.hidden = false;
    } else if (state.panoStatus === 'idle' && state.panelOpen && (runtimeKeyLoaded || typeof window.loadTwinlandStreetKey !== 'function') && !getStreetKey()) {
      dom.statusEl.classList.add('sv-status--info');
      dom.statusMsg.textContent = t('panoNoKey');
      dom.statusEl.hidden = false;
    } else {
      dom.statusMsg.textContent = '';
      dom.statusEl.hidden = true;
    }

    if (state.panoStatus === 'ok') {
      renderPanoMeta();
    }
  }

  function isZeroResultsStatus(st, cls) {
    var zeroStatus = (cls && cls.StreetViewStatus && cls.StreetViewStatus.ZERO_RESULTS) || 'ZERO_RESULTS';
    return st === zeroStatus || st === 'ZERO_RESULTS' || st === 'NOT_FOUND';
  }

  async function loadInPanelPanorama(lat, lng, seq) {
    hidePanoramaStage();

    if (gmapsAuthFailed) {
      state.panoStatus = 'error';
      renderPanoStatus();
      renderSizeControls();
      return;
    }

    if (typeof window.loadTwinlandStreetKey === 'function' && !runtimeKeyLoaded) {
      state.panoStatus = 'loading';
      renderPanoStatus();
    }

    // First user-selected point MUST await window.loadTwinlandStreetKey() BEFORE getStreetKey()
    await ensureStreetKeyLoaded();

    // Guard against stale async picks or panel closure during key fetch
    if (seq !== requestSeq || !state.active || !state.panelOpen) return;

    var key = getStreetKey();
    if (!key) {
      hidePanoramaStage();
      state.panoStatus = 'idle';
      renderPanoStatus();
      renderSizeControls();
      return;
    }

    if (gmapsAuthFailed) {
      hidePanoramaStage();
      state.panoStatus = 'error';
      renderPanoStatus();
      renderSizeControls();
      return;
    }

    state.panoStatus = 'loading';
    renderPanoStatus();

    try {
      var cls = await loadGoogleMapsApi(key);
      if (seq !== requestSeq || !state.active || !state.panelOpen || gmapsAuthFailed) return;

      if (!svService) {
        svService = new cls.StreetViewService();
      }

      var okStatus = (cls.StreetViewStatus && cls.StreetViewStatus.OK) || 'OK';
      var pref = (cls.StreetViewPreference && cls.StreetViewPreference.NEAREST) || 'nearest';

      // Step 1: Prefer nearest panorama within 350m
      var usedRadius = PANO_RADIUS_PRIMARY_M;
      var res = await queryNearestPanorama(svService, {
        location: { lat: lat, lng: lng },
        radius: PANO_RADIUS_PRIMARY_M,
        preference: pref,
      }, okStatus);

      if (seq !== requestSeq || !state.active || !state.panelOpen || gmapsAuthFailed) return;

      var data = res && res.data;
      var panoId = data && data.location && data.location.pano;

      // Step 2: If none within 350m, try within 650m
      if (!(res && res.status === okStatus && panoId) && isZeroResultsStatus(res && res.status, cls)) {
        usedRadius = PANO_RADIUS_FALLBACK_M;
        res = await queryNearestPanorama(svService, {
          location: { lat: lat, lng: lng },
          radius: PANO_RADIUS_FALLBACK_M,
          preference: pref,
        }, okStatus);

        if (seq !== requestSeq || !state.active || !state.panelOpen || gmapsAuthFailed) return;

        data = res && res.data;
        panoId = data && data.location && data.location.pano;
      }

      if (res && res.status === okStatus && panoId) {
        var coords = extractLatLng(data.location.latLng);
        state.panoId = panoId;
        updatePanoLink(panoId);
        state.panoDistanceM = coords ? haversineMeters(lat, lng, coords.lat, coords.lng) : null;
        state.panoDesc = String(data.location.shortDescription || data.location.description || '').trim();
        state.panoDate = String(data.imageDate || '').trim();
        state.panoSearchRadiusM = usedRadius;
        state.panoStatus = 'ok';

        if (state.activeProvider === 'google') {
          mountOrUpdateGooglePanorama(cls, panoId);
        }
        renderPanoStatus();
        renderSizeControls();
      } else {
        hidePanoramaStage();
        state.panoStatus = isZeroResultsStatus(res && res.status, cls) ? 'unavailable' : 'error';
        renderPanoStatus();
        renderSizeControls();
      }
    } catch (_) {
      if (seq !== requestSeq || !state.active || !state.panelOpen) return;
      hidePanoramaStage();
      state.panoStatus = 'error';
      renderPanoStatus();
      renderSizeControls();
    }
  }

  /* ==================== Core Lifecycle API ==================== */
  function activate() {
    ensureOverlayDom();
    insertToggleButton();

    state.active = true;
    document.body.classList.add('sv-picking');

    if (dom.toggleBtn) {
      dom.toggleBtn.setAttribute('aria-pressed', 'true');
      dom.toggleBtn.classList.add('sv-active');
    }

    // Dismiss open map popups when entering Street View picking mode
    if (window.LeafletMap && typeof window.LeafletMap.closePopup === 'function') {
      try { window.LeafletMap.closePopup(); } catch (_) {}
    }
    if (window.MapPopup && typeof window.MapPopup.hide === 'function') {
      try { window.MapPopup.hide(); } catch (_) {}
    }

    syncOverlayBounds();
    dom.root.hidden = false;
    dom.chip.hidden = state.panelSize === 'expanded' && state.panelOpen;
    applyLocalization();
    attachMapListeners();
    return true;
  }

  function deactivate() {
    // Invalidate all pending async key / panorama / script callbacks immediately
    requestSeq += 1;

    state.active = false;
    state.panelOpen = false;
    state.panelSize = 'compact';
    state.prevNonExpandedSize = 'compact';
    state.activeProvider = 'google';
    state.point = null;
    state.links = null;
    state.panoStatus = 'idle';

    detachMapListeners();
    clearAllMarkers();
    hidePanoramaStage();
    releaseKakaoIframe();

    clearTimeout(copyResetTimer);
    copyResetTimer = null;

    if (document.body) {
      document.body.classList.remove('sv-picking');
    }
    if (dom.toggleBtn) {
      dom.toggleBtn.setAttribute('aria-pressed', 'false');
      dom.toggleBtn.classList.remove('sv-active');
    }
    if (dom.root) {
      dom.root.classList.remove('sv-root--expanded');
      dom.root.hidden = true;
    }
    if (dom.panel) {
      dom.panel.classList.remove('sv-panel--pano', 'sv-panel--large', 'sv-panel--expanded');
      dom.panel.hidden = true;
    }
    if (dom.chip) dom.chip.hidden = true;
    if (dom.statusEl) dom.statusEl.hidden = true;
    updateProviderTabsUi();
    renderSizeControls();
  }

  function toggle() {
    if (state.active || state.panelOpen) {
      deactivate();
      return false;
    }
    return activate();
  }

  function pickPoint(lat, lng) {
    var norm = normalizeCoords(lat, lng);
    if (!norm) return null;

    ensureOverlayDom();
    if (!state.active) {
      activate();
    }

    var seq = ++requestSeq;
    var links = buildLinks(norm.lat, norm.lng);

    // Only a deliberate new point selection starts a new street view request.
    releaseKakaoIframe();
    state.activeProvider = 'google';
    updateProviderTabsUi();

    state.point = norm;
    state.links = links;
    state.panelOpen = true;
    state.panoStatus = (typeof window.loadTwinlandStreetKey === 'function' && !runtimeKeyLoaded)
      ? 'loading'
      : state.panoStatus;

    syncOverlayBounds();
    syncMarkersForPoint(norm);

    dom.coordsVal.textContent = formatCoord(norm.lat) + ', ' + formatCoord(norm.lng);
    dom.googleLink.href = links.google;
    dom.kakaoLink.href = links.kakao;

    clearTimeout(copyResetTimer);
    copyResetTimer = null;
    dom.copyBtn.textContent = t('copy');

    dom.root.hidden = false;
    dom.chip.hidden = state.panelSize === 'expanded';
    dom.panel.hidden = false;
    applyLocalization();

    dom.tabs.hidden = false;
    if (gmapsAuthFailed) {
      showRoadview();
    } else {
      loadInPanelPanorama(norm.lat, norm.lng, seq).then(function () {
        if (seq === requestSeq && state.active && state.panelOpen &&
            (state.panoStatus !== 'ok' || gmapsAuthFailed)) showRoadview();
      });
    }

    return {
      lat: norm.lat,
      lng: norm.lng,
      links: { google: links.google, kakao: links.kakao },
    };
  }

  function pickCenter() {
    var center = getActiveMapCenter();
    if (!center) return null;
    return pickPoint(center.lat, center.lng);
  }

  function pickNearbyRoad() {
    var preset = getCurrentSiteRoadPreset();
    if (!preset) return null;
    return pickPoint(preset.lat, preset.lng);
  }

  function getState() {
    var preset = getCurrentSiteRoadPreset();
    return {
      active: state.active,
      panelOpen: state.panelOpen,
      panelSize: state.panelSize,
      provider: state.activeProvider,
      mode: is3DMode() ? '3d' : '2d',
      point: state.point ? { lat: state.point.lat, lng: state.point.lng } : null,
      links: state.links ? { google: state.links.google, kakao: state.links.kakao } : null,
      nearbyRoad: preset ? {
        site: preset.site,
        lat: preset.lat,
        lng: preset.lng,
        name: getRoadDisplayName(preset),
      } : null,
      hasKey: Boolean(getStreetKey()),
      panoStatus: state.panoStatus,
      panoDesc: state.panoDesc,
      panoDistanceM: state.panoDistanceM,
      lang: getLang(),
    };
  }

  /* ==================== Global Events & Observers ==================== */
  function onKeyDown(e) {
    if (e.key !== 'Escape') return;
    if (!state.active && !state.panelOpen) return;
    // Yield to open top-level modals
    if (document.querySelector('.modal:not(.hidden)')) return;
    e.stopPropagation();
    deactivate();
  }

  function onSiteChange() {
    deactivate();
    updateNearbyRoadButton();
  }

  function onWindowResize() {
    if (state.active || state.panelOpen) {
      syncOverlayBounds();
      if (state.activeProvider === 'google' && state.panoStatus === 'ok' && !gmapsAuthFailed) {
        scheduleGmapResize();
      }
    }
  }

  function handleModeOrThemeChange() {
    if (state.active || state.panelOpen) {
      syncOverlayBounds();
    }
    if (state.point) {
      syncMarkersForPoint(state.point);
      if (is3DMode() && !window._cesiumViewer) {
        clearTimeout(cesiumSyncTimer);
        var capturedSeq = requestSeq;
        var tries = 0;
        var retrySync = function () {
          if (capturedSeq !== requestSeq || !state.point || !is3DMode()) return;
          if (window._cesiumViewer && !(typeof window._cesiumViewer.isDestroyed === 'function' && window._cesiumViewer.isDestroyed())) {
            placeCesiumMarker(state.point.lat, state.point.lng);
            syncOverlayBounds();
            return;
          }
          if (++tries < 20) {
            cesiumSyncTimer = setTimeout(retrySync, 250);
          }
        };
        cesiumSyncTimer = setTimeout(retrySync, 250);
      }
    }
  }

  function setupObservers() {
    document.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('twinland:sitechange', onSiteChange);
    window.addEventListener('resize', onWindowResize);

    if (typeof MutationObserver !== 'undefined') {
      htmlObserver = new MutationObserver(function (mutations) {
        var langChanged = false;
        var themeChanged = false;
        var siteChanged = false;
        for (var i = 0; i < mutations.length; i++) {
          if (mutations[i].attributeName === 'lang') langChanged = true;
          if (mutations[i].attributeName === 'data-theme') themeChanged = true;
          if (mutations[i].attributeName === 'data-site') siteChanged = true;
        }
        if (langChanged || siteChanged) applyLocalization();
        if (themeChanged) handleModeOrThemeChange();
      });
      htmlObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['lang', 'data-theme', 'data-site'],
      });

      if (document.body) {
        bodyObserver = new MutationObserver(function () {
          handleModeOrThemeChange();
        });
        bodyObserver.observe(document.body, {
          attributes: true,
          attributeFilter: ['class'],
        });
      }
    }

    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(function () {
        if (state.active || state.panelOpen) syncOverlayBounds();
      });
      var mapEl = document.getElementById('map');
      var cesiumEl = document.getElementById('cesium-container');
      var mainEl = document.querySelector('main');
      if (mapEl) resizeObserver.observe(mapEl);
      if (cesiumEl) resizeObserver.observe(cesiumEl);
      if (mainEl) resizeObserver.observe(mainEl);
    }
  }

  function destroy() {
    deactivate();
    document.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('twinland:sitechange', onSiteChange);
    window.removeEventListener('resize', onWindowResize);
    if (htmlObserver) { htmlObserver.disconnect(); htmlObserver = null; }
    if (bodyObserver) { bodyObserver.disconnect(); bodyObserver = null; }
    if (resizeObserver) { resizeObserver.disconnect(); resizeObserver = null; }
    if (panoCanvasObserver) { panoCanvasObserver.disconnect(); panoCanvasObserver = null; }
    if (gmapErrorObserver) { gmapErrorObserver.disconnect(); gmapErrorObserver = null; }
    if (dom.toggleBtn && dom.toggleBtn.parentNode) {
      dom.toggleBtn.removeEventListener('click', toggle);
      dom.toggleBtn.parentNode.removeChild(dom.toggleBtn);
    }
    if (dom.root && dom.root.parentNode) {
      dom.root.parentNode.removeChild(dom.root);
    }
    dom = {};
    cachedRuntimeKey = '';
    runtimeKeyLoaded = false;
    runtimeKeyPromise = null;
    runtimeKeyLoaderRef = null;
    gmapsLoadPromise = null;
    svClasses = null;
    svService = null;
    svPanorama = null;
    svPanoramaListenersAttached = false;
    gmapsAuthFailed = false;
    state.initialized = false;
  }

  function init() {
    if (state.initialized) return;
    state.initialized = true;
    insertToggleButton();
    ensureOverlayDom();
    applyLocalization();
    setupObservers();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  window.TwinlandStreetView = {
    activate: activate,
    deactivate: deactivate,
    toggle: toggle,
    isActive: function () { return state.active; },
    pickPoint: pickPoint,
    pickCenter: pickCenter,
    pickNearbyRoad: pickNearbyRoad,
    getNearbyRoad: function () {
      var p = getCurrentSiteRoadPreset();
      return p ? { site: p.site, lat: p.lat, lng: p.lng, name: getRoadDisplayName(p) } : null;
    },
    setProvider: setProvider,
    setPanelSize: setPanelSize,
    getState: getState,
    buildLinks: buildLinks,
    refreshLanguage: applyLocalization,
    destroy: destroy,
  };
})();
