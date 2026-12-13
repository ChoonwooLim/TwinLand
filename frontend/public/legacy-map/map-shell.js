// TwinLand Shared Map UI Shell, Lazy Cesium Loader & Apart postMessage Bridge
// Owns: window.ensureMapCesium, site focus (yeoju/hanam), Apart iframe bridge, accessible shell UI.

(function () {
  'use strict';

  const APART_ORIGIN = 'https://apart.twinverse.org';
  const CESIUM_CSS_URL = 'https://cdn.jsdelivr.net/npm/cesium@1.118/Build/Cesium/Widgets/widgets.css';
  const CESIUM_JS_URL = 'https://cdn.jsdelivr.net/npm/cesium@1.118/Build/Cesium/Cesium.js';
  const VALID_SITES = new Set(['hanam', 'yeoju']);

  const params = new URLSearchParams(window.location.search);
  const rawTheme = (params.get('theme') || '').trim().toLowerCase();
  const isApartTheme = rawTheme === 'apart';
  const lang = (params.get('lang') || '').trim().toLowerCase() === 'en' ? 'en' : 'ko';
  const initialSite = normalizeSite(params.get('site')) || 'yeoju';

  const COPY = {
    ko: {
      hanamFallbackLabel: '하남 덕풍동',
      yeojuFallbackLabel: '여주시 북내면',
      hanamSuffix: '가상 설계',
      yeojuSuffixFallback: '필지 분석',
      virtualBadge: '가상 설계',
      hanamNotice: '디지털 트윈 조성 계획선 · 지적 경계와 다를 수 있습니다.',
      hanamSubtitle: '디지털 트윈 조성 계획선 · 지적 경계와 다를 수 있습니다.',
      hanamPopupNote: '디지털 트윈 조성 계획선입니다. 실제 지적 경계와 다를 수 있습니다.',
      returnYeoju: '여주 부지로 돌아가기',
      collapsedPill: '가상 설계 · 여주로 돌아가기',
      dismissNotice: '안내 닫기',
      dismissStatus: '상태 알림 닫기',
      siteRegionLabel: '현장 위치 안내',
      siteDataUnavailable: '선택한 현장의 위치 데이터를 불러올 수 없습니다.',
      leafletMissing: '지도 라이브러리를 불러오지 못했습니다. 페이지를 새로고침해 주세요.',
      cesiumFailed: '3D 엔진(Cesium)을 불러오지 못했습니다. 2D 지도로 계속 이용하실 수 있습니다.',
      mapAvailabilityHint: '지도 서비스 연결을 확인 중입니다. 잠시 후 다시 시도하거나 베이스 지도를 전환해 보세요.',
    },
    en: {
      hanamFallbackLabel: 'Hanam Deokpung-dong',
      yeojuFallbackLabel: 'Yeoju Buknae-myeon',
      hanamSuffix: 'Virtual Design',
      yeojuSuffixFallback: 'Parcel Analysis',
      virtualBadge: 'Virtual Design',
      hanamNotice: 'Digital twin site plan outline · May differ from cadastral boundaries.',
      hanamSubtitle: 'Digital twin site plan outline · May differ from cadastral boundaries.',
      hanamPopupNote: 'Digital twin site plan outline. Boundaries may differ from official cadastral records.',
      returnYeoju: 'Return to Yeoju',
      collapsedPill: 'Virtual Design · Return to Yeoju',
      dismissNotice: 'Dismiss notice',
      dismissStatus: 'Dismiss status message',
      siteRegionLabel: 'Site location notice',
      siteDataUnavailable: 'Location metadata for the selected site is currently unavailable.',
      leafletMissing: 'The map library failed to load. Please refresh the page and try again.',
      cesiumFailed: 'Failed to load the 3D engine (Cesium). You can continue using the 2D map.',
      mapAvailabilityHint: 'Checking map service availability. You may switch basemaps or retry shortly.',
    },
  };

  function getHanamPalette() {
    if (isApartTheme) {
      return {
        stroke2D: '#e09b3e',
        fill2D: '#f2bf81',
        weight2D: 2.25,
        opacity2D: 0.95,
        dashArray2D: '7, 5',
        fillOpacity2D: 0.18,
        fill3D: '#e5a54b',
        fillAlpha3D: 0.24,
        stroke3D: '#f2bf81',
        strokeAlpha3D: 0.96,
        strokeWidth3D: 2.6,
        pin3D: '#e09b3e',
        pinOutline3D: '#fffdf8',
      };
    }
    return {
      stroke2D: '#4cc99e',
      fill2D: '#4cc99e',
      weight2D: 2,
      opacity2D: 0.9,
      dashArray2D: '6, 4',
      fillOpacity2D: 0.14,
      fill3D: '#4cc99e',
      fillAlpha3D: 0.2,
      stroke3D: '#4cc99e',
      strokeAlpha3D: 0.95,
      strokeWidth3D: 2.2,
      pin3D: '#4cc99e',
      pinOutline3D: '#ffffff',
    };
  }

  function t(key) {
    return (COPY[lang] && COPY[lang][key]) || COPY.ko[key] || '';
  }

  function normalizeSite(value) {
    if (typeof value !== 'string') return null;
    const clean = value.trim().toLowerCase();
    return VALID_SITES.has(clean) ? clean : null;
  }

  function hasParentWindow() {
    try {
      return Boolean(window.parent && window.parent !== window);
    } catch (_) {
      return false;
    }
  }

  function prefersReducedMotion() {
    return Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // ==================== Early HTML Attribute Sync ====================
  (function syncHtmlAttributesEarly() {
    const html = document.documentElement;
    if (!html) return;
    html.setAttribute('lang', lang);
    html.setAttribute('data-lang', lang);
    html.setAttribute('data-site', initialSite);
    if (isApartTheme) {
      html.setAttribute('data-theme', 'apart');
    }
  })();

  // ==================== Lazy Cesium 1.118 Loader ====================
  let cesiumLoadPromise = null;

  function ensureStylesheet(href) {
    const existing = document.querySelector('link[rel="stylesheet"][href="' + href + '"]');
    if (existing) return Promise.resolve();
    return new Promise(function (resolve) {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = href;
      link.setAttribute('data-cesium-lazy', '1');
      link.onload = function () { resolve(); };
      link.onerror = function () {
        console.warn('[map-shell] Cesium CSS load failed:', href);
        resolve();
      };
      document.head.appendChild(link);
    });
  }

  function ensureScript(src) {
    return new Promise(function (resolve, reject) {
      if (window.Cesium) {
        resolve(window.Cesium);
        return;
      }
      const existing = document.querySelector('script[src="' + src + '"]');
      if (existing) {
        if (existing.dataset.loaded === '1' && window.Cesium) {
          resolve(window.Cesium);
          return;
        }
        existing.addEventListener('load', function () {
          if (window.Cesium) resolve(window.Cesium);
          else reject(new Error('Cesium loaded without global Cesium'));
        }, { once: true });
        existing.addEventListener('error', function () {
          reject(new Error('Failed to load Cesium script'));
        }, { once: true });
        return;
      }
      const script = document.createElement('script');
      script.src = src;
      script.async = true;
      script.setAttribute('data-cesium-lazy', '1');
      script.onload = function () {
        script.dataset.loaded = '1';
        if (window.Cesium) resolve(window.Cesium);
        else reject(new Error('Cesium script loaded without window.Cesium'));
      };
      script.onerror = function () {
        script.remove();
        reject(new Error('Failed to load Cesium 1.118 from jsDelivr'));
      };
      document.head.appendChild(script);
    });
  }

  window.ensureMapCesium = function ensureMapCesium() {
    if (window.Cesium) return Promise.resolve(window.Cesium);
    if (cesiumLoadPromise) return cesiumLoadPromise;
    cesiumLoadPromise = Promise.all([
      ensureStylesheet(CESIUM_CSS_URL),
      ensureScript(CESIUM_JS_URL),
    ])
      .then(function () {
        if (!window.Cesium) {
          throw new Error('Cesium global unavailable after lazy load');
        }
        return window.Cesium;
      })
      .catch(function (err) {
        cesiumLoadPromise = null;
        setAvailabilityNotice(t('cesiumFailed'), 'warn');
        throw err;
      });
    return cesiumLoadPromise;
  };

  // ==================== Shell State ====================
  const state = {
    activeSite: initialSite,
    pendingSite: null,
    pendingFocusNotify: false,
    readyPosted: false,
    mapReady: false,
    mapAttached: false,
    map: null,
    focusSeq: 0,
    internalMove: false,
    deferredYeojuBounds: null,
    yeojuSweepScheduled: false,
    hanamLayerGroup: null,
    hanamCesiumEntities: [],
    hiddenYeojuCesiumEntities: new Map(),
    hanamNoticeDismissed: false,
    savedYeojuHeader: null,
    savedCadastralChecked: null,
    needs2DRedrawForSite: null,
    availabilityNotice: null,
    mapPollTimer: null,
    cesiumModeWatcherTimer: null,
    cesiumSyncTimeout: null,
    userInteracted2D: false,
    userInteractedCesium: false,
  };

  // ==================== PostMessage Bridge (Strict Origin/Source/Theme) ====================
  function postToApartParent(payload) {
    if (!isApartTheme || !hasParentWindow()) return;
    try {
      window.parent.postMessage(payload, APART_ORIGIN);
    } catch (err) {
      console.warn('[map-shell] postMessage to parent failed:', err && err.message ? err.message : err);
    }
  }

  function postReadyOnce() {
    if (state.readyPosted) return;
    state.readyPosted = true;
    postToApartParent({ source: 'twinland-map', type: 'ready' });
  }

  function postFocused(site) {
    const valid = normalizeSite(site);
    if (!valid) return;
    postToApartParent({ source: 'twinland-map', type: 'focused', site: valid });
  }

  window.addEventListener('message', function onParentMessage(event) {
    if (!isApartTheme) return;
    if (!hasParentWindow()) return;
    if (event.source !== window.parent) return;
    if (event.origin !== APART_ORIGIN) return;

    const data = event.data;
    if (!data || typeof data !== 'object') return;
    if (data.source !== 'twinverse-apart') return;
    if (data.type !== 'focus') return;

    const site = normalizeSite(data.site);
    if (!site) return;

    requestSiteFocus(site, { fromParent: true });
  });

  // ==================== Site Config Helpers (No Hardcoded Coordinates) ====================
  function getSiteConfig(site) {
    const registry = window.TwinlandSites;
    if (!registry || typeof registry !== 'object') return null;
    const cfg = registry[site];
    return cfg && typeof cfg === 'object' ? cfg : null;
  }

  function parseLatLng(raw) {
    if (Array.isArray(raw) && raw.length >= 2) {
      const lat = Number(raw[0]);
      const lng = Number(raw[1]);
      if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
        return [lat, lng];
      }
    } else if (raw && typeof raw === 'object') {
      const lat = Number(raw.lat);
      const lng = Number(raw.lng != null ? raw.lng : raw.lon);
      if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
        return [lat, lng];
      }
    }
    return null;
  }

  function getFeatureBounds(feature) {
    if (!feature || typeof window.L === 'undefined') return null;
    try {
      const temp = window.L.geoJSON(feature);
      const bounds = temp.getBounds();
      if (bounds && bounds.isValid()) return bounds;
    } catch (err) {
      console.warn('[map-shell] Invalid site GeoJSON feature:', err && err.message ? err.message : err);
    }
    return null;
  }

  function resolveSiteCenter(cfg) {
    if (!cfg) return null;
    const direct = parseLatLng(cfg.center);
    if (direct) return direct;
    const bounds = getFeatureBounds(cfg.feature);
    if (bounds) {
      const c = bounds.getCenter();
      return [c.lat, c.lng];
    }
    return null;
  }

  function resolveSiteZoom(site, cfg) {
    if (cfg && Number.isFinite(Number(cfg.zoom))) {
      return Number(cfg.zoom);
    }
    return site === 'hanam' ? 16 : 15;
  }

  function getSiteLabel(site, cfg) {
    if (cfg) {
      if (lang === 'en') {
        const en = cfg.labelEn || (cfg.labels && cfg.labels.en) || cfg.label || cfg.name;
        if (en) return String(en);
      } else {
        const ko = cfg.labelKo || (cfg.labels && cfg.labels.ko) || cfg.label || cfg.name;
        if (ko) return String(ko);
      }
    }
    return site === 'hanam' ? t('hanamFallbackLabel') : t('yeojuFallbackLabel');
  }

  function getYeojuParcelBounds() {
    if (typeof window.L === 'undefined') return null;
    const entries = Object.values(window.polygonsById || {});
    let merged = null;
    for (let i = 0; i < entries.length; i++) {
      const poly = entries[i] && entries[i].polygon;
      if (!poly || typeof poly.getBounds !== 'function') continue;
      const b = poly.getBounds();
      if (!b || !b.isValid()) continue;
      merged = merged ? merged.extend(b) : window.L.latLngBounds(b.getSouthWest(), b.getNorthEast());
    }
    if (merged && merged.isValid()) return merged;
    if (state.deferredYeojuBounds && typeof state.deferredYeojuBounds.isValid === 'function' && state.deferredYeojuBounds.isValid()) {
      return state.deferredYeojuBounds;
    }
    const yeojuCfg = getSiteConfig('yeoju');
    if (yeojuCfg && yeojuCfg.feature) {
      return getFeatureBounds(yeojuCfg.feature);
    }
    return null;
  }

  // ==================== Header Snapshot & Update (No Project Storage Mutation) ====================
  function getHeaderSuffixEl() {
    return document.querySelector('header h1 .project-suffix');
  }

  function captureYeojuHeaderIfNeeded() {
    if (state.savedYeojuHeader) return;
    const titleEl = document.getElementById('project-title');
    const subEl = document.getElementById('project-subtitle');
    const suffixEl = getHeaderSuffixEl();
    if (!titleEl && !subEl && !suffixEl) return;
    state.savedYeojuHeader = {
      title: titleEl ? titleEl.textContent : '',
      subtitle: subEl ? subEl.textContent : '',
      suffix: suffixEl ? suffixEl.textContent : '',
    };
  }

  function applyHeaderForSite(site) {
    const titleEl = document.getElementById('project-title');
    const subEl = document.getElementById('project-subtitle');
    const suffixEl = getHeaderSuffixEl();
    if (site === 'hanam') {
      captureYeojuHeaderIfNeeded();
      const cfg = getSiteConfig('hanam');
      if (titleEl) titleEl.textContent = getSiteLabel('hanam', cfg);
      if (suffixEl) suffixEl.textContent = t('hanamSuffix');
      if (subEl) subEl.textContent = t('hanamSubtitle');
    } else if (state.savedYeojuHeader) {
      if (titleEl && state.savedYeojuHeader.title) titleEl.textContent = state.savedYeojuHeader.title;
      if (suffixEl) suffixEl.textContent = state.savedYeojuHeader.suffix || t('yeojuSuffixFallback');
      if (subEl && state.savedYeojuHeader.subtitle) subEl.textContent = state.savedYeojuHeader.subtitle;
    }
  }

  // Re-sync Hanam header suffix if apart-theme.js loads asynchronously after initial shell boot
  function watchApartThemeReady() {
    if (!isApartTheme || typeof MutationObserver === 'undefined') return;
    const html = document.documentElement;
    if (!html || html.dataset.apartApplied === '1') return;
    const observer = new MutationObserver(function () {
      if (html.dataset.apartApplied !== '1') return;
      observer.disconnect();
      const suffixEl = getHeaderSuffixEl();
      if (suffixEl && state.savedYeojuHeader) {
        const localizedSuffix = (suffixEl.textContent || '').trim();
        if (localizedSuffix && localizedSuffix !== t('hanamSuffix')) {
          state.savedYeojuHeader.suffix = localizedSuffix;
        }
      }
      if (state.activeSite === 'hanam') {
        applyHeaderForSite('hanam');
      }
    });
    observer.observe(html, { attributes: true, attributeFilter: ['data-apart-applied'] });
  }

  // ==================== Overlay UI Rendering ====================
  function getOverlayHost() {
    let host = document.getElementById('map-shell-overlay');
    if (host) return host;
    const main = document.querySelector('main');
    if (!main) return null;
    host = document.createElement('div');
    host.id = 'map-shell-overlay';
    host.className = 'map-shell-overlay';
    host.setAttribute('aria-live', 'polite');
    main.appendChild(host);
    return host;
  }

  function renderOverlay() {
    const host = getOverlayHost();
    if (!host) return;
    host.innerHTML = '';

    // 1. Hanam site plan notice (standalone only — Apart header already explains; switch via parent only)
    if (state.activeSite === 'hanam' && !isApartTheme) {
      const cfg = getSiteConfig('hanam');
      const customNotice = cfg && (lang === 'en' ? (cfg.noticeEn || cfg.notice) : cfg.notice);
      const noticeText = customNotice || t('hanamNotice');

      if (state.hanamNoticeDismissed) {
        const pill = document.createElement('button');
        pill.type = 'button';
        pill.className = 'map-shell-pill';
        pill.setAttribute('data-shell-action', 'focus-yeoju');
        pill.innerHTML =
          '<span class="map-shell-badge-dot" aria-hidden="true"></span>' +
          '<span>' + escapeHtml(t('collapsedPill')) + '</span>';
        pill.addEventListener('click', function () {
          requestSiteFocus('yeoju', { fromShell: true });
        });
        host.appendChild(pill);
      } else {
        const card = document.createElement('section');
        card.id = 'map-shell-notice';
        card.className = 'map-shell-notice';
        card.setAttribute('role', 'region');
        card.setAttribute('aria-label', t('siteRegionLabel'));

        card.innerHTML =
          '<div class="map-shell-notice-main">' +
            '<span class="map-shell-badge">' +
              '<span class="map-shell-badge-dot" aria-hidden="true"></span>' +
              escapeHtml(t('virtualBadge')) +
            '</span>' +
            '<span class="map-shell-notice-text">' + escapeHtml(noticeText) + '</span>' +
          '</div>' +
          '<div class="map-shell-notice-actions">' +
            '<button type="button" class="map-shell-btn" data-shell-action="focus-yeoju">' +
              escapeHtml(t('returnYeoju')) +
            '</button>' +
            '<button type="button" class="map-shell-icon-btn" data-shell-action="dismiss-notice" aria-label="' +
              escapeHtml(t('dismissNotice')) + '" title="' + escapeHtml(t('dismissNotice')) + '">✕</button>' +
          '</div>';

        const returnBtn = card.querySelector('[data-shell-action="focus-yeoju"]');
        if (returnBtn) {
          returnBtn.addEventListener('click', function () {
            requestSiteFocus('yeoju', { fromShell: true });
          });
        }
        const dismissBtn = card.querySelector('[data-shell-action="dismiss-notice"]');
        if (dismissBtn) {
          dismissBtn.addEventListener('click', function () {
            state.hanamNoticeDismissed = true;
            renderOverlay();
          });
        }
        host.appendChild(card);
      }
    }

    // 2. Graceful availability / status banner (if any)
    if (state.availabilityNotice && state.availabilityNotice.message) {
      const banner = document.createElement('div');
      banner.id = 'map-shell-status';
      banner.className = 'map-shell-status';
      banner.setAttribute('role', 'status');
      banner.setAttribute('data-level', state.availabilityNotice.level || 'info');
      banner.innerHTML =
        '<span class="map-shell-status-text">' + escapeHtml(state.availabilityNotice.message) + '</span>' +
        '<button type="button" class="map-shell-icon-btn" aria-label="' + escapeHtml(t('dismissStatus')) +
          '" title="' + escapeHtml(t('dismissStatus')) + '">✕</button>';
      const closeBtn = banner.querySelector('button');
      if (closeBtn) {
        closeBtn.addEventListener('click', function () {
          clearAvailabilityNotice();
        });
      }
      host.appendChild(banner);
    }
  }

  function setAvailabilityNotice(message, level) {
    if (!message) {
      clearAvailabilityNotice();
      return;
    }
    state.availabilityNotice = { message: String(message), level: level || 'info' };
    renderOverlay();
  }

  function clearAvailabilityNotice() {
    if (!state.availabilityNotice) return;
    state.availabilityNotice = null;
    renderOverlay();
  }

  // ==================== Yeoju / Hanam Leaflet Layer Isolation ====================
  function hideYeojuOverlaysOnMap(map) {
    if (!map) return;
    const polys = window.polygonsById || {};
    Object.keys(polys).forEach(function (key) {
      const entry = polys[key];
      if (!entry) return;
      if (entry.polygon && map.hasLayer(entry.polygon)) {
        map.removeLayer(entry.polygon);
      }
      if (entry.label && map.hasLayer(entry.label)) {
        map.removeLayer(entry.label);
      }
    });

    const adj = window.adjacentLayerGroups || {};
    Object.keys(adj).forEach(function (key) {
      const grp = adj[key];
      if (grp && map.hasLayer(grp)) {
        map.removeLayer(grp);
      }
    });

    // Sweep any unindexed Yeoju parcel-label divIcons (never touching our own shell layers)
    if (typeof map.eachLayer === 'function') {
      const staleLabels = [];
      map.eachLayer(function (layer) {
        if (!layer || layer._twinlandShellLayer) return;
        const iconClass = layer.options && layer.options.icon && layer.options.icon.options && layer.options.icon.options.className;
        if (typeof iconClass === 'string' && iconClass.indexOf('parcel-label') !== -1) {
          staleLabels.push(layer);
        }
      });
      staleLabels.forEach(function (layer) {
        if (map.hasLayer(layer)) map.removeLayer(layer);
      });
    }
  }

  function restoreYeojuOverlaysOnMap(map) {
    if (!map) return;

    const catChecks = document.querySelectorAll('.filter-category');
    const ownerChecks = document.querySelectorAll('.filter-owner');
    const hasFilterUI = catChecks.length > 0 || ownerChecks.length > 0;
    const activeCats = new Set(Array.from(document.querySelectorAll('.filter-category:checked')).map(function (el) { return el.value; }));
    const activeOwners = new Set(Array.from(document.querySelectorAll('.filter-owner:checked')).map(function (el) { return el.value; }));
    const labelsToggle = document.getElementById('toggle-labels');
    const showLabels = labelsToggle ? Boolean(labelsToggle.checked) : true;

    const polys = window.polygonsById || {};
    Object.keys(polys).forEach(function (key) {
      const entry = polys[key];
      if (!entry || !entry.polygon) return;
      const parcel = entry.parcel || {};
      const catOk = !hasFilterUI || catChecks.length === 0 || !parcel.category || activeCats.has(parcel.category);
      const ownerOk = !hasFilterUI || ownerChecks.length === 0 || !parcel.owner || activeOwners.has(parcel.owner);
      if (catOk && ownerOk) {
        if (!map.hasLayer(entry.polygon)) entry.polygon.addTo(map);
        if (entry.label && showLabels && !map.hasLayer(entry.label)) {
          entry.label.addTo(map);
        }
      }
    });

    const adj = window.adjacentLayerGroups || {};
    Object.keys(adj).forEach(function (type) {
      const grp = adj[type];
      if (!grp) return;
      const cb = document.querySelector('.layer-toggle[value="' + type + '"]');
      if ((!cb || cb.checked) && !map.hasLayer(grp)) {
        grp.addTo(map);
      }
    });
  }

  function setCadastralSuspendedForHanam(suspend) {
    const cb = document.getElementById('toggle-cadastral');
    if (!cb) return;
    if (suspend) {
      if (state.savedCadastralChecked === null) {
        state.savedCadastralChecked = Boolean(cb.checked);
      }
      if (cb.checked) {
        cb.checked = false;
        try { cb.dispatchEvent(new Event('change')); } catch (_) {}
      }
    } else if (state.savedCadastralChecked !== null) {
      const prev = state.savedCadastralChecked;
      state.savedCadastralChecked = null;
      if (cb.checked !== prev) {
        cb.checked = prev;
        try { cb.dispatchEvent(new Event('change')); } catch (_) {}
      }
    }
  }

  function scheduleYeojuLayerSweep() {
    if (state.yeojuSweepScheduled || state.activeSite !== 'hanam' || !state.map) return;
    state.yeojuSweepScheduled = true;
    const run = function () {
      state.yeojuSweepScheduled = false;
      if (state.activeSite !== 'hanam' || !state.map) return;
      hideYeojuOverlaysOnMap(state.map);
    };
    if (typeof queueMicrotask === 'function') queueMicrotask(run);
    else setTimeout(run, 0);
  }

  function clearHanamLayers(map) {
    if (state.hanamLayerGroup && map && map.hasLayer(state.hanamLayerGroup)) {
      map.removeLayer(state.hanamLayerGroup);
    }
    state.hanamLayerGroup = null;
  }

  function renderHanamLayers(map, cfg, center) {
    clearHanamLayers(map);
    if (!map || typeof window.L === 'undefined') return;

    const label = getSiteLabel('hanam', cfg);
    const palette = getHanamPalette();
    const group = window.L.layerGroup();
    group._twinlandShellLayer = true;

    if (cfg && cfg.feature) {
      try {
        const featureLayer = window.L.geoJSON(cfg.feature, {
          style: {
            color: palette.stroke2D,
            weight: palette.weight2D,
            opacity: palette.opacity2D,
            dashArray: palette.dashArray2D,
            fillColor: palette.fill2D,
            fillOpacity: palette.fillOpacity2D,
          },
        });
        featureLayer._twinlandShellLayer = true;
        featureLayer.eachLayer(function (sub) { sub._twinlandShellLayer = true; });
        featureLayer.bindPopup(
          '<div class="popup-title">' + escapeHtml(label) + '</div>' +
          '<div class="map-shell-popup-note">' + escapeHtml(t('hanamPopupNote')) + '</div>'
        );
        featureLayer.addTo(group);
      } catch (err) {
        console.warn('[map-shell] Failed to render Hanam feature:', err && err.message ? err.message : err);
      }
    }

    if (center) {
      // Discreet architectural pin without duplicate text pill (header already shows Hanam title)
      const marker = window.L.marker(center, {
        title: label,
        alt: label,
        zIndexOffset: 900,
        icon: window.L.divIcon({
          className: 'map-shell-site-marker',
          html:
            '<div class="map-shell-marker-pin" role="img" aria-label="' + escapeHtml(label) + '">' +
              '<span class="map-shell-marker-halo" aria-hidden="true"></span>' +
              '<span class="map-shell-marker-core" aria-hidden="true"></span>' +
            '</div>',
          iconSize: [22, 22],
          iconAnchor: [11, 11],
          popupAnchor: [0, -13],
        }),
      });
      marker._twinlandShellLayer = true;
      marker.bindPopup(
        '<div class="popup-title">' + escapeHtml(label) + '</div>' +
        '<div class="map-shell-popup-note">' + escapeHtml(t('hanamPopupNote')) + '</div>'
      );
      marker.addTo(group);
    }

    group.addTo(map);
    state.hanamLayerGroup = group;
  }

  function closeConflictingPopupsAndModals(map) {
    if (map && typeof map.closePopup === 'function') {
      try { map.closePopup(); } catch (_) {}
    }
    if (window.MapPopup && typeof window.MapPopup.hide === 'function') {
      try { window.MapPopup.hide(); } catch (_) {}
    }
    ['landinfo-modal', 'projects-modal', 'newproject-modal', 'editor-modal'].forEach(function (id) {
      const el = document.getElementById(id);
      if (el) el.classList.add('hidden');
    });
    const sidebar = document.getElementById('sidebar');
    if (sidebar) sidebar.classList.remove('open');
    const backdrop = document.getElementById('mobile-sidebar-backdrop');
    if (backdrop) backdrop.classList.remove('open');
  }

  // ==================== 3D (Cesium) Support ====================
  function isIn3DMode() {
    const body3d = document.body && document.body.classList.contains('mode-3d');
    const cesiumEl = document.getElementById('cesium-container');
    const container3d = Boolean(cesiumEl && cesiumEl.classList.contains('active'));
    return Boolean(body3d || container3d);
  }

  function cancelPending3DWatchers() {
    if (state.cesiumModeWatcherTimer) {
      clearInterval(state.cesiumModeWatcherTimer);
      state.cesiumModeWatcherTimer = null;
    }
    if (state.cesiumSyncTimeout) {
      clearTimeout(state.cesiumSyncTimeout);
      state.cesiumSyncTimeout = null;
    }
  }

  function extractGeoJsonOuterRings(geojson) {
    const rings = [];
    if (!geojson || typeof geojson !== 'object') return rings;

    function pushRing(rawRing) {
      if (!Array.isArray(rawRing) || rawRing.length < 3) return;
      const cleaned = [];
      for (let i = 0; i < rawRing.length; i++) {
        const pt = rawRing[i];
        if (!Array.isArray(pt) || pt.length < 2) continue;
        const lng = Number(pt[0]);
        const lat = Number(pt[1]);
        if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
        const prev = cleaned.length ? cleaned[cleaned.length - 1] : null;
        if (prev && prev[0] === lng && prev[1] === lat) continue;
        cleaned.push([lng, lat]);
      }
      if (cleaned.length >= 3) rings.push(cleaned);
    }

    function walkGeom(geom) {
      if (!geom || typeof geom !== 'object') return;
      if (geom.type === 'Feature') {
        walkGeom(geom.geometry);
      } else if (geom.type === 'FeatureCollection' && Array.isArray(geom.features)) {
        geom.features.forEach(walkGeom);
      } else if (geom.type === 'Polygon' && Array.isArray(geom.coordinates) && geom.coordinates[0]) {
        pushRing(geom.coordinates[0]);
      } else if (geom.type === 'MultiPolygon' && Array.isArray(geom.coordinates)) {
        geom.coordinates.forEach(function (poly) {
          if (Array.isArray(poly) && poly[0]) pushRing(poly[0]);
        });
      }
    }

    walkGeom(geojson);
    return rings;
  }

  function flattenLngLatRing(ring, closed) {
    const pts = ring.slice();
    if (pts.length >= 2) {
      const first = pts[0];
      const last = pts[pts.length - 1];
      const isClosed = first[0] === last[0] && first[1] === last[1];
      if (closed && !isClosed) {
        pts.push([first[0], first[1]]);
      } else if (!closed && isClosed) {
        pts.pop();
      }
    }
    const flat = [];
    for (let i = 0; i < pts.length; i++) {
      flat.push(pts[i][0], pts[i][1]);
    }
    return flat;
  }

  function ensureCesiumViewerHooks(viewer) {
    if (!viewer || viewer.isDestroyed() || viewer._twinlandShellHooked) return;
    viewer._twinlandShellHooked = true;

    // Track explicit user gestures on Cesium canvas so camera automation never interrupts them
    const canvas = viewer.scene && viewer.scene.canvas;
    if (canvas && typeof canvas.addEventListener === 'function') {
      const markUser3D = function () { state.userInteractedCesium = true; };
      canvas.addEventListener('pointerdown', markUser3D, { passive: true });
      canvas.addEventListener('wheel', markUser3D, { passive: true });
      canvas.addEventListener('touchstart', markUser3D, { passive: true });
    }
  }

  function hideYeojuCesiumEntities(viewer) {
    if (!viewer || viewer.isDestroyed() || !viewer.entities) return;
    const values = viewer.entities.values || [];
    for (let i = 0; i < values.length; i++) {
      const ent = values[i];
      if (!ent || ent._twinlandShellEntity) continue;
      if (!state.hiddenYeojuCesiumEntities.has(ent)) {
        state.hiddenYeojuCesiumEntities.set(ent, ent.show !== false);
      }
      ent.show = false;
    }
    if (window.CesiumApp && typeof window.CesiumApp.toggleLabels === 'function') {
      try { window.CesiumApp.toggleLabels(false); } catch (_) {}
    }
  }

  function restoreYeojuCesiumEntities(viewerArg) {
    const viewer = viewerArg || window._cesiumViewer;
    if (viewer && !viewer.isDestroyed() && state.hiddenYeojuCesiumEntities.size > 0) {
      state.hiddenYeojuCesiumEntities.forEach(function (prevShow, ent) {
        try {
          if (viewer.entities.contains(ent)) {
            ent.show = prevShow;
          }
        } catch (_) {}
      });
      try { viewer.scene.requestRender(); } catch (_) {}
    }
    state.hiddenYeojuCesiumEntities.clear();
    const labelsToggle = document.getElementById('toggle-labels');
    if (window.CesiumApp && typeof window.CesiumApp.toggleLabels === 'function') {
      try { window.CesiumApp.toggleLabels(labelsToggle ? Boolean(labelsToggle.checked) : true); } catch (_) {}
    }
  }

  function clearHanamCesiumEntities() {
    const viewer = window._cesiumViewer;
    if (viewer && !viewer.isDestroyed() && state.hanamCesiumEntities.length) {
      state.hanamCesiumEntities.forEach(function (ent) {
        try { viewer.entities.remove(ent); } catch (_) {}
      });
      try { viewer.scene.requestRender(); } catch (_) {}
    }
    state.hanamCesiumEntities = [];
  }

  function exit3DTo2D() {
    cancelPending3DWatchers();
    clearHanamCesiumEntities();
    restoreYeojuCesiumEntities();
    if (window.CesiumApp && typeof window.CesiumApp.hide === 'function') {
      try { window.CesiumApp.hide(); } catch (_) {}
    } else {
      const mapEl = document.getElementById('map');
      const cesiumEl = document.getElementById('cesium-container');
      if (mapEl) mapEl.style.display = '';
      if (cesiumEl) cesiumEl.classList.remove('active');
      if (document.body) document.body.classList.remove('mode-3d');
    }
    const btn2d = document.getElementById('mode-2d');
    const btn3d = document.getElementById('mode-3d');
    if (btn2d) btn2d.classList.add('active');
    if (btn3d) btn3d.classList.remove('active');
    if (state.map && typeof state.map.invalidateSize === 'function') {
      state.map.invalidateSize({ animate: false });
    }
  }

  function computeHanam3DRange(viewer, featureBounds) {
    const Cesium = window.Cesium;
    const canvas = viewer && viewer.scene && viewer.scene.canvas;
    const w = (canvas && canvas.clientWidth) || window.innerWidth || 1024;
    const h = (canvas && canvas.clientHeight) || window.innerHeight || 700;
    const isPortrait = h > w;

    let diagMeters = 620;
    if (featureBounds && Cesium) {
      try {
        const sw = featureBounds.getSouthWest();
        const ne = featureBounds.getNorthEast();
        const d = Cesium.Cartesian3.distance(
          Cesium.Cartesian3.fromDegrees(sw.lng, sw.lat),
          Cesium.Cartesian3.fromDegrees(ne.lng, ne.lat)
        );
        if (Number.isFinite(d) && d > 20) diagMeters = d;
      } catch (_) {}
    }

    const factor = isPortrait ? 1.75 : 1.35;
    return Math.max(450, Math.min(1500, Math.round(diagMeters * factor)));
  }

  function frameCesiumTarget(viewer, lat, lng, rangeMeters, options) {
    const Cesium = window.Cesium;
    if (!viewer || viewer.isDestroyed() || !Cesium) return false;
    const opts = options || {};
    const instant = Boolean(opts.instant || prefersReducedMotion());
    const target = Cesium.Cartesian3.fromDegrees(lng, lat, 0);
    const range = Math.max(250, Math.min(3500, Number(rangeMeters) || 900));
    const offset = new Cesium.HeadingPitchRange(0, Cesium.Math.toRadians(-48), range);
    try {
      if (typeof viewer.camera.cancelFlight === 'function') {
        viewer.camera.cancelFlight();
      }
      if (instant) {
        viewer.camera.lookAt(target, offset);
        viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
      } else {
        viewer.camera.flyToBoundingSphere(new Cesium.BoundingSphere(target, 1), {
          offset: offset,
          duration: opts.duration != null ? opts.duration : 1.0,
        });
      }
      viewer.scene.requestRender();
      return true;
    } catch (err) {
      console.warn('[map-shell] Cesium camera frame failed:', err && err.message ? err.message : err);
      return false;
    }
  }

  function renderHanamCesiumEntities(viewer, cfg, center) {
    const Cesium = window.Cesium;
    if (!viewer || viewer.isDestroyed() || !Cesium) return;

    clearHanamCesiumEntities();

    const label = getSiteLabel('hanam', cfg);
    const palette = getHanamPalette();
    const fillColor = Cesium.Color.fromCssColorString(palette.fill3D).withAlpha(palette.fillAlpha3D);
    const strokeColor = Cesium.Color.fromCssColorString(palette.stroke3D).withAlpha(palette.strokeAlpha3D);
    const pinColor = Cesium.Color.fromCssColorString(palette.pin3D);
    const pinOutline = Cesium.Color.fromCssColorString(palette.pinOutline3D);

    const rings = cfg && cfg.feature ? extractGeoJsonOuterRings(cfg.feature) : [];
    const outlineMaterial = typeof Cesium.PolylineDashMaterialProperty === 'function'
      ? new Cesium.PolylineDashMaterialProperty({
          color: strokeColor,
          gapColor: Cesium.Color.TRANSPARENT,
          dashLength: 14.0,
        })
      : strokeColor;

    rings.forEach(function (ring) {
      try {
        const polyFlat = flattenLngLatRing(ring, false);
        if (polyFlat.length >= 6) {
          const polyEnt = viewer.entities.add({
            name: label,
            polygon: {
              hierarchy: new Cesium.PolygonHierarchy(Cesium.Cartesian3.fromDegreesArray(polyFlat)),
              material: fillColor,
              classificationType: Cesium.ClassificationType.BOTH,
            },
          });
          polyEnt._twinlandShellEntity = true;
          state.hanamCesiumEntities.push(polyEnt);
        }

        const lineFlat = flattenLngLatRing(ring, true);
        if (lineFlat.length >= 8) {
          const lineEnt = viewer.entities.add({
            name: label,
            polyline: {
              positions: Cesium.Cartesian3.fromDegreesArray(lineFlat),
              width: palette.strokeWidth3D,
              clampToGround: true,
              classificationType: Cesium.ClassificationType.BOTH,
              material: outlineMaterial,
            },
          });
          lineEnt._twinlandShellEntity = true;
          state.hanamCesiumEntities.push(lineEnt);
        }
      } catch (err) {
        console.warn('[map-shell] Cesium Hanam polygon failed:', err && err.message ? err.message : err);
      }
    });

    if (center) {
      try {
        const pinEnt = viewer.entities.add({
          name: label,
          position: Cesium.Cartesian3.fromDegrees(center[1], center[0]),
          point: {
            pixelSize: 9,
            color: pinColor,
            outlineColor: pinOutline,
            outlineWidth: 2,
            heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          },
        });
        pinEnt._twinlandShellEntity = true;
        state.hanamCesiumEntities.push(pinEnt);
      } catch (err) {
        console.warn('[map-shell] Cesium Hanam pin failed:', err && err.message ? err.message : err);
      }
    }

    try { viewer.scene.requestRender(); } catch (_) {}
  }

  function isCameraSensiblyNearHanam(viewer, center) {
    const Cesium = window.Cesium;
    if (!viewer || viewer.isDestroyed() || !Cesium || !center) return false;
    try {
      const target = Cesium.Cartesian3.fromDegrees(center[1], center[0], 0);
      const camPos = viewer.camera.positionWC || viewer.camera.position;
      const dist = Cesium.Cartesian3.distance(camPos, target);
      const carto = Cesium.Cartographic.fromCartesian(camPos);
      const height = carto ? carto.height : Infinity;
      return Number.isFinite(dist) && Number.isFinite(height) &&
        dist >= 200 && dist <= 1850 &&
        height >= 100 && height <= 1450;
    } catch (_) {
      return false;
    }
  }

  function syncCesiumForHanam(options) {
    const opts = options || {};
    const viewer = window._cesiumViewer;
    const Cesium = window.Cesium;
    if (!viewer || viewer.isDestroyed() || !Cesium) return false;
    const cfg = getSiteConfig('hanam');
    const center = resolveSiteCenter(cfg);
    if (!center) return false;

    ensureCesiumViewerHooks(viewer);
    hideYeojuCesiumEntities(viewer);
    renderHanamCesiumEntities(viewer, cfg, center);

    if (!opts.forceCamera && state.userInteractedCesium) {
      return true;
    }

    // Preserve sensible Leaflet-matched 3D snapshot when entering 3D from Hanam 2D;
    // re-frame cleanly when switching sites in 3D or if camera is zoomed out / stuck on Yeoju
    if (!opts.forceCamera && isCameraSensiblyNearHanam(viewer, center)) {
      return true;
    }

    const featureBounds = cfg && cfg.feature ? getFeatureBounds(cfg.feature) : null;
    const range = computeHanam3DRange(viewer, featureBounds);
    return frameCesiumTarget(viewer, center[0], center[1], range, {
      instant: opts.instant != null ? opts.instant : !opts.forceCamera,
    });
  }

  function flyCesiumToYeoju(options) {
    const opts = options || {};
    const viewer = window._cesiumViewer;
    clearHanamCesiumEntities();
    restoreYeojuCesiumEntities(viewer);

    if (!viewer || viewer.isDestroyed() || !window.Cesium) return false;

    const bounds = getYeojuParcelBounds();
    if (bounds) {
      const c = bounds.getCenter();
      if (frameCesiumTarget(viewer, c.lat, c.lng, 1800, { instant: opts.instant })) return true;
    }
    const cfg = getSiteConfig('yeoju');
    const center = resolveSiteCenter(cfg);
    if (center) {
      if (frameCesiumTarget(viewer, center[0], center[1], 1800, { instant: opts.instant })) return true;
    }
    return false;
  }

  function watch3DActivationForHanam(options) {
    const opts = options || {};
    cancelPending3DWatchers();
    const started = Date.now();
    state.cesiumModeWatcherTimer = setInterval(function () {
      if (state.activeSite !== 'hanam' || Date.now() - started > 15000) {
        cancelPending3DWatchers();
        return;
      }
      const btn3d = document.getElementById('mode-3d');
      const ready = isIn3DMode() && window._cesiumViewer && !window._cesiumViewer.isDestroyed() &&
        window.Cesium && (!btn3d || !btn3d.disabled);
      if (ready) {
        clearInterval(state.cesiumModeWatcherTimer);
        state.cesiumModeWatcherTimer = null;
        // Let CesiumApp.show() finish its microtask/frame before syncing Hanam layers & verifying camera
        state.cesiumSyncTimeout = setTimeout(function () {
          state.cesiumSyncTimeout = null;
          if (state.activeSite === 'hanam' && isIn3DMode()) {
            syncCesiumForHanam({ forceCamera: Boolean(opts.forceCamera) });
          }
        }, 40);
      }
    }, 60);
  }

  // ==================== Core Focus Execution ====================
  function moveLeafletSafely(map, fn) {
    state.internalMove = true;
    try {
      if (typeof map.stop === 'function') map.stop();
      fn();
    } finally {
      state.internalMove = false;
    }
  }

  function focusYeojuIn2D(map, immediate) {
    const animate = !immediate && !prefersReducedMotion();
    const bounds = getYeojuParcelBounds();
    if (bounds) {
      moveLeafletSafely(map, function () {
        map.fitBounds(bounds, { padding: [40, 40], animate: animate });
      });
      return true;
    }
    const cfg = getSiteConfig('yeoju');
    const center = resolveSiteCenter(cfg);
    if (center) {
      const zoom = resolveSiteZoom('yeoju', cfg);
      moveLeafletSafely(map, function () {
        map.setView(center, zoom, { animate: animate });
      });
      return true;
    }
    return false;
  }

  function focusHanamIn2D(map, cfg, immediate) {
    const center = resolveSiteCenter(cfg);
    const featureBounds = cfg && cfg.feature ? getFeatureBounds(cfg.feature) : null;
    if (!center && !featureBounds) return { moved: false, hasValidSize: false };

    const size = typeof map.getSize === 'function' ? map.getSize() : null;
    const hasValidSize = Boolean(size && size.x >= 100 && size.y >= 100);
    const viewportWidth = hasValidSize ? size.x : (window.innerWidth || 1024);
    const isMobile = viewportWidth <= 768;
    const pad = isMobile ? 30 : 60;
    const animate = !immediate && !prefersReducedMotion();

    moveLeafletSafely(map, function () {
      if (featureBounds && hasValidSize) {
        // Desktop fits at zoom 17 when both blocks fit with 60px padding each side;
        // mobile fits bounds cleanly with ~30px padding each side.
        map.fitBounds(featureBounds, {
          padding: [pad, pad],
          maxZoom: 17,
          animate: animate,
        });
      } else if (center) {
        map.setView(center, isMobile ? 16 : 17, { animate: animate });
      } else if (featureBounds) {
        map.fitBounds(featureBounds, {
          padding: [pad, pad],
          maxZoom: 17,
          animate: animate,
        });
      }
    });

    return { moved: true, hasValidSize: hasValidSize };
  }

  function applySiteFocus(site, options) {
    const opts = options || {};
    const valid = normalizeSite(site);
    if (!valid) return false;

    window.dispatchEvent(new CustomEvent('twinland:sitechange', {detail: {site: valid}}));
    const seq = ++state.focusSeq;
    const map = state.map || window.LeafletMap || null;
    state.activeSite = valid;
    state.userInteracted2D = false;
    state.userInteractedCesium = false;
    cancelPending3DWatchers();
    document.documentElement.setAttribute('data-site', valid);

    if (!map) {
      state.pendingSite = valid;
      if (opts.fromParent) state.pendingFocusNotify = true;
      renderOverlay();
      return false;
    }

    if (valid === 'hanam') {
      state.hanamNoticeDismissed = false;
      closeConflictingPopupsAndModals(map);
      hideYeojuOverlaysOnMap(map);
      setCadastralSuspendedForHanam(true);
      applyHeaderForSite('hanam');
      renderOverlay();

      const cfg = getSiteConfig('hanam');
      const center = resolveSiteCenter(cfg);
      const featureBounds = cfg && cfg.feature ? getFeatureBounds(cfg.feature) : null;

      if (!center && !featureBounds) {
        clearHanamLayers(map);
        clearHanamCesiumEntities();
        setAvailabilityNotice(t('siteDataUnavailable'), 'warn');
        state.needs2DRedrawForSite = null;
      } else {
        if (state.availabilityNotice && state.availabilityNotice.message === t('siteDataUnavailable')) {
          clearAvailabilityNotice();
        }
        renderHanamLayers(map, cfg, center);

        if (isIn3DMode()) {
          // Stay in 3D smoothly: hide Yeoju 3D layers, show Hanam's two terrain-clamped polygons + pin
          if (window._cesiumViewer && !window._cesiumViewer.isDestroyed() && window.Cesium) {
            syncCesiumForHanam({ forceCamera: true, instant: opts.immediate });
          } else {
            watch3DActivationForHanam({ forceCamera: true });
          }
          state.needs2DRedrawForSite = 'hanam';
        } else {
          clearHanamCesiumEntities();
          if (typeof map.invalidateSize === 'function') {
            map.invalidateSize({ animate: false });
          }
          const result = focusHanamIn2D(map, cfg, opts.immediate);
          // Re-check size once layout settles after sidebar hides; re-fit only if container was 0x0
          requestAnimationFrame(function () {
            if (seq !== state.focusSeq || state.activeSite !== 'hanam' || isIn3DMode()) return;
            if (typeof map.invalidateSize === 'function') map.invalidateSize({ animate: false });
            if (!result.hasValidSize && !state.userInteracted2D) {
              focusHanamIn2D(map, cfg, true);
            }
          });
          state.needs2DRedrawForSite = null;
        }
      }
    } else {
      // Return to Yeoju without touching project localStorage
      clearHanamLayers(map);
      clearHanamCesiumEntities();
      restoreYeojuCesiumEntities();
      setCadastralSuspendedForHanam(false);
      applyHeaderForSite('yeoju');
      restoreYeojuOverlaysOnMap(map);
      if (state.availabilityNotice && state.availabilityNotice.message === t('siteDataUnavailable')) {
        clearAvailabilityNotice();
      }
      renderOverlay();

      if (isIn3DMode()) {
        const moved3D = flyCesiumToYeoju({ instant: opts.immediate });
        if (moved3D) {
          state.needs2DRedrawForSite = 'yeoju';
        } else {
          exit3DTo2D();
          if (typeof map.invalidateSize === 'function') map.invalidateSize({ animate: false });
          focusYeojuIn2D(map, opts.immediate);
          state.needs2DRedrawForSite = null;
        }
      } else {
        if (typeof map.invalidateSize === 'function') {
          map.invalidateSize({ animate: false });
        }
        if (!opts.skipInitialYeojuMove) {
          focusYeojuIn2D(map, opts.immediate);
        }
        requestAnimationFrame(function () {
          if (seq !== state.focusSeq || state.activeSite !== 'yeoju' || isIn3DMode()) return;
          if (typeof map.invalidateSize === 'function') map.invalidateSize({ animate: false });
        });
        state.needs2DRedrawForSite = null;
      }
    }

    if (seq === state.focusSeq && state.readyPosted && (opts.fromParent || opts.fromShell || opts.notifyParent)) {
      postFocused(valid);
    }
    return true;
  }

  function requestSiteFocus(site, options) {
    const valid = normalizeSite(site);
    if (!valid) return false;
    if (!state.mapReady) {
      state.pendingSite = valid;
      if (options && options.fromParent) state.pendingFocusNotify = true;
      state.activeSite = valid;
      document.documentElement.setAttribute('data-site', valid);
      renderOverlay();
      return false;
    }
    return applySiteFocus(valid, options);
  }

  // ==================== Attach to Leaflet Map Globals ====================
  function attachLeafletMap(map) {
    if (!map || state.mapAttached) return;
    state.mapAttached = true;
    state.map = map;

    // Prevent late Yeoju parcel loading from yanking camera away from Hanam
    if (typeof map.fitBounds === 'function') {
      const origFitBounds = map.fitBounds.bind(map);
      map.fitBounds = function guardedFitBounds(bounds, options) {
        if (state.activeSite === 'hanam' && !state.internalMove) {
          state.deferredYeojuBounds = bounds;
          return map;
        }
        return origFitBounds(bounds, options);
      };
    }
    if (typeof map.flyToBounds === 'function') {
      const origFlyToBounds = map.flyToBounds.bind(map);
      map.flyToBounds = function guardedFlyToBounds(bounds, options) {
        if (state.activeSite === 'hanam' && !state.internalMove) {
          state.deferredYeojuBounds = bounds;
          return map;
        }
        return origFlyToBounds(bounds, options);
      };
    }

    // Suppress late-arriving Yeoju parcel polygons/labels while focused on Hanam
    // and track user 2D gestures so layout retries never interrupt user interaction
    if (typeof map.on === 'function') {
      map.on('layeradd', function (ev) {
        if (state.activeSite !== 'hanam') return;
        const layer = ev && ev.layer;
        if (!layer || layer._twinlandShellLayer) return;
        scheduleYeojuLayerSweep();
      });
      map.on('dragstart', function () {
        state.userInteracted2D = true;
      });
      map.on('zoomstart', function () {
        if (!state.internalMove) state.userInteracted2D = true;
      });
    }

    // Snapshot Yeoju header after projects.js / app.js initial DOMContentLoaded updates
    captureYeojuHeaderIfNeeded();

    const targetSite = state.pendingSite || initialSite;
    const shouldNotifyFocused = Boolean(state.pendingFocusNotify || targetSite === 'hanam');
    state.pendingSite = null;
    state.pendingFocusNotify = false;
    state.mapReady = true;

    applySiteFocus(targetSite, {
      immediate: true,
      skipInitialYeojuMove: targetSite === 'yeoju' && !shouldNotifyFocused,
      notifyParent: false,
    });

    postReadyOnce();
    if (shouldNotifyFocused) {
      postFocused(state.activeSite);
    }
  }

  function pollForLeafletMap() {
    if (state.mapAttached) return;
    if (window.LeafletMap) {
      if (state.mapPollTimer) {
        clearInterval(state.mapPollTimer);
        state.mapPollTimer = null;
      }
      attachLeafletMap(window.LeafletMap);
      return;
    }
    if (state.mapPollTimer) return;

    let attempts = 0;
    const maxAttempts = 600; // up to 30s
    state.mapPollTimer = setInterval(function () {
      attempts++;
      if (window.LeafletMap) {
        clearInterval(state.mapPollTimer);
        state.mapPollTimer = null;
        attachLeafletMap(window.LeafletMap);
        return;
      }
      if (attempts === 40) {
        // ~2s without LeafletMap: check if key modal is blocking in embedded mode
        const keyModal = document.getElementById('key-modal');
        if (isApartTheme && keyModal && !keyModal.classList.contains('hidden')) {
          setAvailabilityNotice(t('mapAvailabilityHint'), 'warn');
        }
      }
      if (attempts >= maxAttempts) {
        clearInterval(state.mapPollTimer);
        state.mapPollTimer = null;
      }
    }, 50);
  }

  // ==================== DOM Wiring & Graceful Availability Helpers ====================
  function wireShellDom() {
    // Allow dismissing VWorld key modal gracefully
    const keyClose = document.getElementById('key-close');
    const keyModal = document.getElementById('key-modal');
    if (keyClose && keyModal) {
      keyClose.addEventListener('click', function () {
        keyModal.classList.add('hidden');
      });
    }

    // Re-check map readiness after manual key save in standalone mode
    const keySave = document.getElementById('key-save');
    if (keySave) {
      keySave.addEventListener('click', function () {
        setTimeout(pollForLeafletMap, 60);
      });
    }

    // Keep 2D/3D transitions aligned with active site
    const btn2d = document.getElementById('mode-2d');
    if (btn2d) {
      btn2d.addEventListener('click', function () {
        cancelPending3DWatchers();
        clearHanamCesiumEntities();
        restoreYeojuCesiumEntities();
        state.userInteractedCesium = false;
        if (state.needs2DRedrawForSite && state.map) {
          const siteToRedraw = state.needs2DRedrawForSite;
          state.needs2DRedrawForSite = null;
          setTimeout(function () {
            if (!state.map || isIn3DMode()) return;
            state.map.invalidateSize({ animate: false });
            if (siteToRedraw === 'yeoju' && state.activeSite === 'yeoju') {
              focusYeojuIn2D(state.map, false);
            } else if (siteToRedraw === 'hanam' && state.activeSite === 'hanam') {
              focusHanamIn2D(state.map, getSiteConfig('hanam'), false);
            }
          }, 60);
        }
      });
    }

    const btn3d = document.getElementById('mode-3d');
    if (btn3d) {
      btn3d.addEventListener('click', function () {
        state.userInteractedCesium = false;
        if (state.activeSite === 'hanam') {
          watch3DActivationForHanam({ forceCamera: false });
        } else {
          cancelPending3DWatchers();
          clearHanamCesiumEntities();
          restoreYeojuCesiumEntities();
        }
      });
    }

    // Graceful fallback if local vendor Leaflet failed to load
    if (typeof window.L === 'undefined') {
      const mapEl = document.getElementById('map');
      if (mapEl && !mapEl.children.length) {
        mapEl.innerHTML =
          '<div class="map-shell-fatal" role="alert">' +
            '<div class="map-shell-fatal-card">' + escapeHtml(t('leafletMissing')) + '</div>' +
          '</div>';
      }
      setAvailabilityNotice(t('leafletMissing'), 'warn');
      return;
    }

    // Listen for optional status events from app.js / fallback workers
    window.addEventListener('twinland:map-status', function (ev) {
      const detail = ev && ev.detail;
      if (!detail) return;
      if (detail.message) setAvailabilityNotice(detail.message, detail.level || 'info');
      else if (detail.clear) clearAvailabilityNotice();
    });

    // Defer one macrotask so projects.js & app.js DOMContentLoaded listeners complete first
    watchApartThemeReady();
    setTimeout(function () {
      captureYeojuHeaderIfNeeded();
      if (state.activeSite === 'hanam') {
        applyHeaderForSite('hanam');
        renderOverlay();
      }
      pollForLeafletMap();
    }, 0);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', wireShellDom);
  } else {
    wireShellDom();
  }

  // Public shell handle for diagnostics or interop
  window.TwinlandMapShell = {
    getSite: function () { return state.activeSite; },
    getLang: function () { return lang; },
    isApartTheme: function () { return isApartTheme; },
    focusSite: function (site) { return requestSiteFocus(site, { fromShell: true }); },
    setAvailabilityNotice: setAvailabilityNotice,
    clearAvailabilityNotice: clearAvailabilityNotice,
    ensureCesium: window.ensureMapCesium,
  };
})();
