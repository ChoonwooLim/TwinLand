// Twinverse Apart — Hanam Standalone Basemap Controller
// Exposes window.initHanamBases(map) for Leaflet 1.9.4 (no external JS/DOM dependencies except L).
// - Default basemap: Esri World_Imagery (loaded immediately)
// - On-demand basemaps: OpenTopoMap terrain (z17 native -> z19 scaled) & official OSM roads
// - Seamless zero-flash transitions, strict attribution dedup, race/rapid-toggle guards,
//   bulletproof terrain fallback to OSM with explicit localized notice & click-to-retry,
//   and bidirectional Esri <-> OSM general fallback.

(function (global) {
  'use strict';

  var VALID_BASEMAPS = {
    esri: true,
    terrain: true,
    osm: true,
  };

  var BUTTON_SELECTOR = '[data-basemap="esri"], [data-basemap="terrain"], [data-basemap="osm"]';

  var BASEMAP_TIMEOUT_MS = {
    esri: 8500,
    terrain: 7000,
    osm: 8500,
  };

  var PARTIAL_COMMIT_DELAY_MS = 900;
  var MIN_VALID_TILE_PX = 16;

  // 1x1 transparent GIF to prevent browser broken-image / gray placeholder boxes on tile errors
  var TRANSPARENT_TILE_URL = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

  var TILE_SPECS = {
    esri: {
      url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      options: {
        maxZoom: 21,
        maxNativeZoom: 18,
        attribution: 'Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community',
      },
    },
    terrain: {
      url: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png',
      options: {
        subdomains: 'abc',
        maxZoom: 21,
        maxNativeZoom: 17,
        attribution: 'Map data: &copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors, SRTM | Map style: &copy; <a href="https://opentopomap.org" target="_blank" rel="noopener noreferrer">OpenTopoMap</a> (<a href="https://creativecommons.org/licenses/by-sa/3.0/" target="_blank" rel="noopener noreferrer">CC-BY-SA</a>)',
      },
    },
    osm: {
      url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
      options: {
        maxZoom: 21,
        maxNativeZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors',
      },
    },
  };

  var MESSAGES = {
    ko: {
      terrainToOsmTimeout: '지형 지도 응답이 지연되어 도로 지도(OSM)로 전환했습니다. 지형을 다시 누르면 재시도합니다.',
      terrainToOsmNoData: '현재 영역의 지형 지도 데이터가 없어 도로 지도(OSM)로 전환했습니다. 지형을 다시 누르면 재시도합니다.',
      terrainToOsmError: '지형 지도를 불러오지 못해 도로 지도(OSM)로 전환했습니다. 지형을 다시 누르면 재시도합니다.',
      terrainToEsri: '지형 지도를 불러오지 못해 위성 지도(Esri)로 전환했습니다. 지형을 다시 누르면 재시도합니다.',
      esriToOsmTimeout: '위성 지도 응답이 지연되어 도로 지도(OSM)로 전환했습니다. 위성을 다시 누르면 재시도합니다.',
      esriToOsmError: '위성 지도를 불러오지 못해 도로 지도(OSM)로 전환했습니다. 위성을 다시 누르면 재시도합니다.',
      osmToEsriTimeout: '도로 지도(OSM) 응답이 지연되어 위성 지도(Esri)로 전환했습니다. 도로를 다시 누르면 재시도합니다.',
      osmToEsriError: '도로 지도(OSM)를 불러오지 못해 위성 지도(Esri)로 전환했습니다. 도로를 다시 누르면 재시도합니다.',
      allFailed: '배경 지도를 불러오지 못했습니다. 네트워크를 확인한 뒤 지도 버튼을 다시 눌러 재시도해 주세요.',
    },
    en: {
      terrainToOsmTimeout: 'Terrain map timed out; switched to OSM map. Click Terrain again to retry.',
      terrainToOsmNoData: 'Terrain map data is unavailable here; switched to OSM map. Click Terrain again to retry.',
      terrainToOsmError: 'Terrain map failed to load; switched to OSM map. Click Terrain again to retry.',
      terrainToEsri: 'Terrain map failed to load; switched to Esri imagery. Click Terrain again to retry.',
      esriToOsmTimeout: 'Satellite imagery timed out; switched to OSM map. Click Satellite again to retry.',
      esriToOsmError: 'Satellite imagery failed to load; switched to OSM map. Click Satellite again to retry.',
      osmToEsriTimeout: 'OSM map timed out; switched to Esri imagery. Click Roads again to retry.',
      osmToEsriError: 'OSM map failed to load; switched to Esri imagery. Click Roads again to retry.',
      allFailed: 'Failed to load basemap tiles. Check your connection and click a basemap button to retry.',
    },
  };

  function normalizeBasemapName(name) {
    if (typeof name !== 'string') return null;
    var clean = name.trim().toLowerCase();
    return VALID_BASEMAPS[clean] ? clean : null;
  }

  function detectLang() {
    var html = document.documentElement;
    var dataLang = html ? (html.getAttribute('data-lang') || '').trim().toLowerCase() : '';
    if (dataLang === 'en' || dataLang.indexOf('en-') === 0) return 'en';
    if (dataLang === 'ko' || dataLang.indexOf('ko-') === 0) return 'ko';

    try {
      var params = new URLSearchParams(global.location ? global.location.search : '');
      var qLang = (params.get('lang') || '').trim().toLowerCase();
      if (qLang === 'en' || qLang.indexOf('en-') === 0) return 'en';
      if (qLang === 'ko' || qLang.indexOf('ko-') === 0) return 'ko';
    } catch (_) {}

    var htmlLang = html ? (html.getAttribute('lang') || '').trim().toLowerCase() : '';
    if (htmlLang === 'en' || htmlLang.indexOf('en-') === 0) return 'en';
    return 'ko';
  }

  function getNoticeMessage(failedName, fallbackName, cause) {
    var copy = MESSAGES[detectLang()] || MESSAGES.ko;
    if (!fallbackName) return copy.allFailed;

    if (failedName === 'terrain') {
      if (fallbackName === 'osm') {
        if (cause === 'timeout') return copy.terrainToOsmTimeout;
        if (cause === 'nodata') return copy.terrainToOsmNoData;
        return copy.terrainToOsmError;
      }
      return copy.terrainToEsri;
    }
    if (failedName === 'esri') {
      return cause === 'timeout' ? copy.esriToOsmTimeout : copy.esriToOsmError;
    }
    if (failedName === 'osm') {
      return cause === 'timeout' ? copy.osmToEsriTimeout : copy.osmToEsriError;
    }
    return copy.allFailed;
  }

  function isValidLoadedTile(tile) {
    if (!tile) return true;
    if (tile.tagName === 'IMG' && typeof tile.naturalWidth === 'number') {
      return Boolean(tile.complete && tile.naturalWidth >= MIN_VALID_TILE_PX && tile.naturalHeight >= MIN_VALID_TILE_PX);
    }
    return true;
  }

  function hideBrokenTile(tile) {
    if (tile && tile.style) {
      tile.style.visibility = 'hidden';
    }
  }

  function createTileLayer(name, suppressAttribution, initialOpacity, zIndex) {
    var spec = TILE_SPECS[name];
    var opts = {
      maxZoom: spec.options.maxZoom,
      maxNativeZoom: spec.options.maxNativeZoom,
      attribution: spec.options.attribution,
      errorTileUrl: TRANSPARENT_TILE_URL,
      opacity: initialOpacity,
      zIndex: zIndex,
    };
    if (spec.options.subdomains) {
      opts.subdomains = spec.options.subdomains;
    }

    var layer = global.L.tileLayer(spec.url, opts);
    layer._hanamBasemapName = name;
    layer._hanamAttrSuppressed = Boolean(suppressAttribution);
    layer.getAttribution = function () {
      return this._hanamAttrSuppressed ? '' : (this.options.attribution || '');
    };
    return layer;
  }

  function initHanamBases(map) {
    if (!map || typeof global.L === 'undefined') {
      return {
        getStatus: function () {
          return { checked: true, basemap: 'esri', failedBasemaps: [] };
        },
        switchBasemap: function () {
          return false;
        },
      };
    }

    // Tear down any previous controller attached to this map instance
    if (typeof map._hanamBasesCleanup === 'function') {
      try { map._hanamBasesCleanup(); } catch (_) {}
    }

    var destroyed = false;
    var switchSeq = 0;

    // Logical selection reflected in UI & getStatus().basemap
    var selectedBasemap = 'esri';

    // Currently committed visible basemap layer on the map
    var activeName = null;
    var activeLayer = null;
    var activeHasVisibleTiles = false;
    var activeMonitor = null;

    // In-flight staged layer waiting to load over activeLayer (prevents empty flash)
    var pending = null;

    // Track failed basemaps (returned as Array copy from getStatus)
    var failedBasemaps = new Set();

    // Status element tracking (#base-status)
    var initialStatusEl = document.getElementById('base-status');
    var statusUsesHiddenClass = Boolean(initialStatusEl && initialStatusEl.classList.contains('hidden'));
    var noticeVisible = false;

    // Registered DOM listeners for clean teardown
    var boundButtons = [];

    function getStatusEl() {
      return document.getElementById('base-status');
    }

    function hideStatusNotice() {
      noticeVisible = false;
      var el = getStatusEl();
      if (!el) return;
      if (!el.getAttribute('role')) el.setAttribute('role', 'status');
      el.textContent = '';
      el.hidden = true;
      if (statusUsesHiddenClass) el.classList.add('hidden');
    }

    function showStatusNotice(message) {
      var text = String(message || '').trim();
      if (!text) {
        hideStatusNotice();
        return;
      }
      noticeVisible = true;
      var el = getStatusEl();
      if (!el) return;
      if (!el.getAttribute('role')) el.setAttribute('role', 'status');
      el.textContent = text;
      el.hidden = false;
      if (statusUsesHiddenClass) el.classList.remove('hidden');
    }

    function syncButtons(currentName) {
      var buttons = document.querySelectorAll(BUTTON_SELECTOR);
      for (var i = 0; i < buttons.length; i++) {
        var btn = buttons[i];
        var key = btn.getAttribute('data-basemap');
        var isActive = key === currentName;
        btn.classList.toggle('active', isActive);
        btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
      }
    }

    function isMapVisible() {
      try {
        var container = typeof map.getContainer === 'function' ? map.getContainer() : null;
        if (!container) return true;
        if (container.style && container.style.display === 'none') return false;
        if (container.offsetWidth > 0 && container.offsetHeight > 0) return true;
        if (typeof map.getSize === 'function') {
          var sz = map.getSize();
          return Boolean(sz && sz.x > 0 && sz.y > 0);
        }
        return false;
      } catch (_) {
        return true;
      }
    }

    function revealLayerAttribution(layer) {
      if (!layer || !layer._hanamAttrSuppressed) return;
      layer._hanamAttrSuppressed = false;
      if (map.attributionControl && typeof map.attributionControl.addAttribution === 'function') {
        var attr = layer.getAttribution();
        if (attr) {
          map.attributionControl.addAttribution(attr);
        }
      }
    }

    function detachPending(removeFromMap) {
      if (!pending) return;
      var p = pending;
      pending = null;
      if (p.timeoutId) {
        clearTimeout(p.timeoutId);
        p.timeoutId = null;
      }
      if (p.partialCommitId) {
        clearTimeout(p.partialCommitId);
        p.partialCommitId = null;
      }
      if (p.layer && p.handlers) {
        p.layer.off('tileloadstart', p.handlers.onTileLoadStart);
        p.layer.off('tileload', p.handlers.onTileLoad);
        p.layer.off('tileerror', p.handlers.onTileError);
        p.layer.off('load', p.handlers.onLoad);
      }
      if (removeFromMap && p.layer && p.layer !== activeLayer && map.hasLayer(p.layer)) {
        map.removeLayer(p.layer);
      }
    }

    function detachActiveMonitor() {
      if (!activeMonitor) return;
      var m = activeMonitor;
      activeMonitor = null;
      if (m.timeoutId) {
        clearTimeout(m.timeoutId);
        m.timeoutId = null;
      }
      if (m.layer && m.handlers) {
        m.layer.off('loading', m.handlers.onLoading);
        m.layer.off('tileloadstart', m.handlers.onTileLoadStart);
        m.layer.off('tileload', m.handlers.onTileLoad);
        m.layer.off('tileerror', m.handlers.onTileError);
        m.layer.off('load', m.handlers.onLoad);
      }
    }

    function pickFallbackBasemap(failedName) {
      if (failedName === 'terrain') {
        if (!failedBasemaps.has('osm')) return 'osm';
        if (!failedBasemaps.has('esri')) return 'esri';
        return null;
      }
      if (failedName === 'esri') {
        return failedBasemaps.has('osm') ? null : 'osm';
      }
      if (failedName === 'osm') {
        return failedBasemaps.has('esri') ? null : 'esri';
      }
      return null;
    }

    function attachActiveHealthMonitor(name, layer, token) {
      detachActiveMonitor();

      var state = {
        name: name,
        layer: layer,
        token: token,
        batchStarted: 0,
        batchLoaded: 0,
        batchErrored: 0,
        failedOver: false,
        timeoutId: null,
        handlers: null,
      };

      function clearBatchTimer() {
        if (state.timeoutId) {
          clearTimeout(state.timeoutId);
          state.timeoutId = null;
        }
      }

      function isCurrentActive() {
        return !destroyed && activeMonitor === state && activeLayer === layer && pending === null && state.token === switchSeq && !state.failedOver;
      }

      function triggerActiveFailure(cause) {
        if (!isCurrentActive()) return;
        state.failedOver = true;
        clearBatchTimer();
        handleBasemapFailure(name, cause);
      }

      var handlers = {
        onLoading: function () {
          if (!isCurrentActive()) return;
          clearBatchTimer();
          state.batchStarted = 0;
          state.batchLoaded = 0;
          state.batchErrored = 0;
        },
        onTileLoadStart: function () {
          if (!isCurrentActive()) return;
          state.batchStarted++;
          if (!state.timeoutId && state.batchLoaded === 0 && isMapVisible()) {
            var timeoutMs = BASEMAP_TIMEOUT_MS[name] || 8500;
            state.timeoutId = setTimeout(function () {
              state.timeoutId = null;
              if (!isCurrentActive() || state.batchLoaded > 0 || !isMapVisible()) return;
              triggerActiveFailure('timeout');
            }, timeoutMs);
          }
        },
        onTileLoad: function (e) {
          if (!isCurrentActive()) return;
          var tile = e && e.tile;
          if (!isValidLoadedTile(tile)) {
            hideBrokenTile(tile);
            state.batchErrored++;
            var allBad = state.batchLoaded === 0 && (state.batchErrored >= 3 || (state.batchStarted > 0 && state.batchErrored >= state.batchStarted));
            if (allBad) {
              triggerActiveFailure('nodata');
            }
            return;
          }
          state.batchLoaded++;
          activeHasVisibleTiles = true;
          clearBatchTimer();
          failedBasemaps.delete(name);
        },
        onTileError: function (e) {
          if (!isCurrentActive()) return;
          hideBrokenTile(e && e.tile);
          state.batchErrored++;
          var allFailed = state.batchLoaded === 0 && (state.batchErrored >= 3 || (state.batchStarted > 0 && state.batchErrored >= state.batchStarted));
          var severeFailure = state.batchErrored >= 6 && state.batchErrored > state.batchLoaded * 2;
          if (allFailed || severeFailure) {
            triggerActiveFailure('tileerror');
          }
        },
        onLoad: function () {
          if (!isCurrentActive()) return;
          clearBatchTimer();
          if (state.batchLoaded === 0 && state.batchErrored > 0) {
            triggerActiveFailure('tileerror');
          }
        },
      };

      state.handlers = handlers;
      layer.on('loading', handlers.onLoading);
      layer.on('tileloadstart', handlers.onTileLoadStart);
      layer.on('tileload', handlers.onTileLoad);
      layer.on('tileerror', handlers.onTileError);
      layer.on('load', handlers.onLoad);
      activeMonitor = state;
    }

    function commitPendingLayer(p) {
      if (destroyed || !p || pending !== p || p.token !== switchSeq) return;

      // Detach staging listeners without removing the promoted layer from map
      detachPending(false);

      var prevLayer = activeLayer;
      var nextLayer = p.layer;
      var nextName = p.name;

      // Remove old basemap first (decrements old attribution), then reveal new attribution
      if (prevLayer && prevLayer !== nextLayer) {
        detachActiveMonitor();
        if (map.hasLayer(prevLayer)) {
          map.removeLayer(prevLayer);
        }
      }

      if (typeof nextLayer.setOpacity === 'function') {
        nextLayer.setOpacity(1);
      }
      if (typeof nextLayer.setZIndex === 'function') {
        nextLayer.setZIndex(1);
      }
      revealLayerAttribution(nextLayer);

      activeLayer = nextLayer;
      activeName = nextName;
      activeHasVisibleTiles = p.loaded > 0;
      selectedBasemap = nextName;
      failedBasemaps.delete(nextName);
      syncButtons(selectedBasemap);

      // Keep fallback notice visible when this commit was a fallback; clear on direct success
      if (!p.isFallback) {
        hideStatusNotice();
      }

      attachActiveHealthMonitor(nextName, nextLayer, p.token);
    }

    function handleBasemapFailure(failedName, cause) {
      if (destroyed) return;
      failedBasemaps.add(failedName);

      var fallbackName = pickFallbackBasemap(failedName);
      var noticeText = getNoticeMessage(failedName, fallbackName, cause);
      showStatusNotice(noticeText);

      if (fallbackName) {
        startTransition(fallbackName, { isFallback: true, forceRetry: false });
      } else {
        // No healthy fallback available; ensure failed staged layer is removed cleanly
        detachPending(true);
        syncButtons(selectedBasemap);
      }
    }

    function startTransition(name, opts) {
      var options = opts || {};
      var isFallback = Boolean(options.isFallback);
      var forceRetry = Boolean(options.forceRetry);

      var token = ++switchSeq;
      selectedBasemap = name;
      syncButtons(selectedBasemap);

      if (!isFallback) {
        failedBasemaps.delete(name);
        hideStatusNotice();
      }

      // If initial visible layer already painted tiles before first commit, preserve it underneath
      if (!activeLayer && pending && pending.loaded > 0 && pending.layer && map.hasLayer(pending.layer) && !pending.layer._hanamAttrSuppressed) {
        var promoted = pending;
        detachPending(false);
        activeLayer = promoted.layer;
        activeName = promoted.name;
        activeHasVisibleTiles = true;
      }

      // Abort any previous in-flight transition cleanly (prevents late-load races & attribution leaks)
      detachPending(true);

      // Fast path: target basemap is ALREADY the loaded active layer and not a forced retry
      if (activeName === name && activeLayer && map.hasLayer(activeLayer) && !forceRetry && !failedBasemaps.has(name)) {
        if (typeof activeLayer.setOpacity === 'function') activeLayer.setOpacity(1);
        if (typeof activeLayer.setZIndex === 'function') activeLayer.setZIndex(1);
        attachActiveHealthMonitor(name, activeLayer, token);
        return true;
      }

      // Keep any currently visible tiles underneath while the new layer loads to prevent empty flashes.
      // Only remove immediately if the previous layer never rendered any visible tiles.
      var keepExistingUnderneath = Boolean(activeLayer && map.hasLayer(activeLayer) && activeHasVisibleTiles);
      if (!keepExistingUnderneath && activeLayer) {
        detachActiveMonitor();
        if (map.hasLayer(activeLayer)) {
          map.removeLayer(activeLayer);
        }
        activeLayer = null;
        activeName = null;
        activeHasVisibleTiles = false;
      }

      // Stage new layer invisibly at zIndex 2 over existing layer (or visible at zIndex 1 if map is empty)
      var suppressAttr = keepExistingUnderneath;
      var initialOpacity = keepExistingUnderneath ? 0 : 1;
      var initialZIndex = keepExistingUnderneath ? 2 : 1;
      var nextLayer = createTileLayer(name, suppressAttr, initialOpacity, initialZIndex);

      var session = {
        token: token,
        name: name,
        layer: nextLayer,
        isFallback: isFallback,
        started: 0,
        loaded: 0,
        errored: 0,
        badTiles: 0,
        settled: false,
        timeoutId: null,
        partialCommitId: null,
        handlers: null,
      };

      function isCurrentPending() {
        return !destroyed && pending === session && session.token === switchSeq && !session.settled;
      }

      function armTimeout() {
        if (session.timeoutId || session.loaded > 0 || !isCurrentPending() || !isMapVisible()) return;
        var timeoutMs = BASEMAP_TIMEOUT_MS[name] || 8500;
        session.timeoutId = setTimeout(function () {
          session.timeoutId = null;
          if (!isCurrentPending() || session.loaded > 0 || !isMapVisible()) return;
          failPending('timeout');
        }, timeoutMs);
      }

      function schedulePartialCommit() {
        if (session.partialCommitId || !isCurrentPending()) return;
        session.partialCommitId = setTimeout(function () {
          session.partialCommitId = null;
          if (!isCurrentPending()) return;
          if (session.loaded > 0 && session.loaded >= session.errored) {
            session.settled = true;
            commitPendingLayer(session);
          }
        }, PARTIAL_COMMIT_DELAY_MS);
      }

      function failPending(cause) {
        if (!isCurrentPending()) return;
        session.settled = true;
        detachPending(true);
        handleBasemapFailure(name, cause);
      }

      var handlers = {
        onTileLoadStart: function () {
          if (!isCurrentPending()) return;
          session.started++;
          armTimeout();
        },
        onTileLoad: function (e) {
          if (!isCurrentPending()) return;
          var tile = e && e.tile;
          if (!isValidLoadedTile(tile)) {
            hideBrokenTile(tile);
            session.errored++;
            session.badTiles++;
            var allBad = session.loaded === 0 && (session.errored >= 3 || (session.started > 0 && session.errored >= session.started));
            if (allBad) {
              failPending('nodata');
            }
            return;
          }

          session.loaded++;
          if (session.timeoutId) {
            clearTimeout(session.timeoutId);
            session.timeoutId = null;
          }

          // If initial load (no layer underneath), keep streaming visibly and promote once ready
          // If staged over existing layer, allow partial commit if most tiles loaded and 1 edge tile lags
          if (session.loaded >= Math.max(2, Math.ceil(session.started * 0.7)) || (session.started <= 1 && session.loaded >= 1)) {
            schedulePartialCommit();
          }
        },
        onTileError: function (e) {
          if (!isCurrentPending()) return;
          hideBrokenTile(e && e.tile);
          session.errored++;
          var allFailed = session.loaded === 0 && (session.errored >= 3 || (session.started > 0 && session.errored >= session.started));
          var severeFailure = session.errored >= 5 && session.errored > session.loaded * 2;
          if (allFailed || severeFailure) {
            failPending('tileerror');
          }
        },
        onLoad: function () {
          if (!isCurrentPending()) return;
          if (session.timeoutId) {
            clearTimeout(session.timeoutId);
            session.timeoutId = null;
          }
          if (session.loaded === 0) {
            if (session.errored > 0) {
              failPending(session.badTiles > 0 ? 'nodata' : 'tileerror');
              return;
            }
            // No tiles started yet (e.g. map not yet sized/loaded): re-arm timeout if map is ready
            if (map._loaded && isMapVisible()) {
              armTimeout();
            }
            return;
          }
          if (session.errored >= 3 && session.errored > session.loaded * 2) {
            failPending(session.badTiles >= session.errored ? 'nodata' : 'tileerror');
            return;
          }
          session.settled = true;
          commitPendingLayer(session);
        },
      };

      session.handlers = handlers;
      pending = session;

      nextLayer.on('tileloadstart', handlers.onTileLoadStart);
      nextLayer.on('tileload', handlers.onTileLoad);
      nextLayer.on('tileerror', handlers.onTileError);
      nextLayer.on('load', handlers.onLoad);

      nextLayer.addTo(map);

      // Arm timeout immediately if map view is already initialized (catches silent zero-tile stalls)
      if (map._loaded && isMapVisible()) {
        armTimeout();
      }

      return true;
    }

    function switchBasemap(name) {
      if (destroyed) return false;
      var normalized = normalizeBasemapName(name);
      if (!normalized) return false;

      var isSame = normalized === selectedBasemap;
      var needsRetry = failedBasemaps.has(normalized) || activeName !== normalized || !activeLayer || !activeHasVisibleTiles;
      if (isSame && !needsRetry && !pending) {
        if (noticeVisible) hideStatusNotice();
        syncButtons(selectedBasemap);
        return true;
      }

      return startTransition(normalized, {
        isFallback: false,
        forceRetry: isSame && needsRetry,
      });
    }

    function getStatus() {
      return {
        checked: true,
        basemap: selectedBasemap,
        failedBasemaps: Array.from(failedBasemaps),
      };
    }

    function bindButtons() {
      var buttons = document.querySelectorAll(BUTTON_SELECTOR);
      for (var i = 0; i < buttons.length; i++) {
        (function (btn) {
          var onClick = function () {
            if (destroyed) return;
            if (btn.disabled || btn.getAttribute('aria-disabled') === 'true') return;
            var target = btn.getAttribute('data-basemap');
            if (!target) return;
            switchBasemap(target);
          };
          btn.addEventListener('click', onClick);
          boundButtons.push({ el: btn, handler: onClick });
        })(buttons[i]);
      }
    }

    function cleanup() {
      if (destroyed) return;
      destroyed = true;
      switchSeq++;
      detachPending(true);
      detachActiveMonitor();
      if (activeLayer && map.hasLayer(activeLayer)) {
        map.removeLayer(activeLayer);
      }
      activeLayer = null;
      activeName = null;
      for (var i = 0; i < boundButtons.length; i++) {
        boundButtons[i].el.removeEventListener('click', boundButtons[i].handler);
      }
      boundButtons.length = 0;
      if (map._hanamBasesCleanup === cleanup) {
        delete map._hanamBasesCleanup;
      }
    }

    map._hanamBasesCleanup = cleanup;
    if (typeof map.once === 'function') {
      map.once('unload', cleanup);
    }

    // Initialize status (hidden by default), buttons, and default Esri World_Imagery layer
    hideStatusNotice();
    bindButtons();
    startTransition('esri', { isFallback: false, forceRetry: false });

    return {
      getStatus: getStatus,
      switchBasemap: switchBasemap,
    };
  }

  global.initHanamBases = initHanamBases;
})(window);
