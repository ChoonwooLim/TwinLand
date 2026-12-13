// Twinverse Apart — Hanam 3D Globe Controller (Cesium 1.118)
// Standalone vanilla JS module for hanam.html (data-site="hanam", data-theme="apart").
// Public interface: window.HanamGlobe = { async show(), hide(), focus(), render(view) }
// Integrates with window.LeafletMap, window.CESIUM_ION_TOKEN, map-controls.js, and street-view.js.

(function (global) {
  'use strict';

  const CESIUM_CSS_URL = 'https://cdn.jsdelivr.net/npm/cesium@1.118/Build/Cesium/Widgets/widgets.css';
  const CESIUM_JS_URL = 'https://cdn.jsdelivr.net/npm/cesium@1.118/Build/Cesium/Cesium.js';
  const ESRI_IMAGERY_URL = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
  const OSM_IMAGERY_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';

  const DEFAULT_CENTER = { lat: 37.5474, lng: 127.20226, range: 900 };
  const DEFAULT_PITCH_DEG = -45;
  const CESIUM_LOAD_TIMEOUT_MS = 20000;
  const ION_TERRAIN_TIMEOUT_MS = 6000;
  const GOOGLE_3D_ION_ASSET_ID = 2275207;
  const ION_WORLD_TERRAIN_ASSET_ID = 1;
  const MERCATOR_EQUATOR_MPP = 156543.03392804097;

  // Twinverse Apart editorial 3D palette — visually distinct tiers for plan, union, and lot
  const KIND_STYLES = {
    plan: {
      fillColor: '#e5a54b',
      fillAlpha: 0.22,
      outlineColor: '#f2bf81',
      outlineAlpha: 0.96,
      outlineWidth: 2.5,
      holeWidth: 2.1,
      dashed: true,
      dashLength: 14.0,
      polyZIndex: 1,
      lineZIndex: 11,
    },
    union: {
      fillColor: '#f7e7ce',
      fillAlpha: 0.28,
      outlineColor: '#fff3dc',
      outlineAlpha: 0.98,
      outlineWidth: 3.0,
      holeWidth: 2.5,
      dashed: false,
      polyZIndex: 2,
      lineZIndex: 12,
    },
    lot: {
      fillColor: '#d97932',
      fillAlpha: 0.34,
      outlineColor: '#fff6e5',
      outlineAlpha: 0.99,
      outlineWidth: 2.6,
      holeWidth: 2.2,
      haloColor: '#2b1c12',
      haloAlpha: 0.78,
      haloWidth: 4.8,
      holeHaloWidth: 4.0,
      dashed: false,
      polyZIndex: 3,
      haloZIndex: 13,
      lineZIndex: 14,
    },
  };

  // ==================== Runtime State ====================
  let viewer = null;
  let cesiumLoadPromise = null;
  let initPromise = null;
  let isShown = false;
  let showSessionId = 0;

  let baseImageryLayer = null;
  let activeImagerySource = 'esri'; // 'esri' | 'osm'
  let ionTerrainActive = false;

  let googleTileset = null;
  let osmBuildings = null;
  let google3dActive = false;
  let osmBuildingsActive = false;
  let google3dBusy = false;
  let osmBuildingsBusy = false;

  let latestView = null;
  let needsEntitySync = false;
  let renderedEntities = [];
  let saved3DPov = null;
  let lastSyncedLeafletView = null;

  let resizeObserver = null;
  let resizeRafId = null;
  let noticeTimerId = null;
  let unloadHooked = false;
  let langObserver = null;

  const wiredControls = new WeakSet();

  // ==================== Localization & Helpers ====================
  function isEnglish() {
    const lang = String((document.documentElement && document.documentElement.lang) || 'ko').trim().toLowerCase();
    return lang === 'en' || lang.indexOf('en-') === 0;
  }

  function msg(ko, en) {
    return isEnglish() ? en : ko;
  }

  function prefersReducedMotion() {
    return Boolean(global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  function getIonToken() {
    const token = String(global.CESIUM_ION_TOKEN || '').trim();
    if (!token || token === 'PASTE_YOUR_KEY_HERE' || token === 'YOUR_CESIUM_ION_TOKEN') {
      return '';
    }
    return token;
  }

  function getContainer() {
    return document.getElementById('cesium-container');
  }

  function isViewerAlive() {
    return Boolean(viewer && typeof viewer.isDestroyed === 'function' && !viewer.isDestroyed());
  }

  function requestRenderSafe() {
    if (isViewerAlive() && viewer.scene && typeof viewer.scene.requestRender === 'function') {
      try {
        viewer.scene.requestRender();
      } catch (_) {}
    }
  }

  function getGlobeButtons() {
    return {
      googleBtn: document.querySelector('.globe-options [data-globe="toggle-google-3d"]'),
      osmBtn: document.querySelector('.globe-options [data-globe="toggle-osm-buildings"]'),
    };
  }

  // ==================== Non-Blocking Transient Notice (No alert()) ====================
  function clearTransientNotice() {
    if (noticeTimerId) {
      clearTimeout(noticeTimerId);
      noticeTimerId = null;
    }
    const container = getContainer();
    if (!container) return;
    const el = container.querySelector('#hanam-globe-notice');
    if (el) el.remove();
  }

  function showTransientNotice(text) {
    const container = getContainer();
    if (!container || !text) return;
    clearTransientNotice();

    const el = document.createElement('div');
    el.id = 'hanam-globe-notice';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    el.style.cssText = [
      'position:absolute', 'top:12px', 'left:50%', 'transform:translateX(-50%)', 'z-index:25',
      'max-width:min(420px, calc(100% - 24px))', 'padding:7px 13px', 'border-radius:6px',
      'background:rgba(53, 35, 24, 0.92)', 'border:1px solid rgba(242, 191, 129, 0.45)',
      'color:#faf4e9', 'font-size:12px', 'line-height:1.4', 'text-align:center',
      'box-shadow:0 8px 24px rgba(27, 17, 10, 0.36)', 'pointer-events:none',
    ].join(';');
    el.textContent = String(text);
    container.appendChild(el);

    noticeTimerId = setTimeout(() => {
      noticeTimerId = null;
      if (el.parentNode) el.parentNode.removeChild(el);
    }, 4500);
  }

  // ==================== Credits Overlay ====================
  function updateCreditOverlay() {
    const container = getContainer();
    if (!container) return;
    container.dataset.imagerySource = activeImagerySource;

    let badge = container.querySelector('#cesium-source-credit');
    if (!badge) {
      badge = document.createElement('div');
      badge.id = 'cesium-source-credit';
      badge.className = 'cesium-source-credit';
      badge.style.cssText = [
        'position:absolute', 'right:10px', 'bottom:8px', 'z-index:20',
        'padding:4px 10px', 'border-radius:4px',
        'background:rgba(43, 28, 18, 0.82)',
        'border:1px solid rgba(242, 191, 129, 0.32)',
        'color:#faf4e9',
        'font-size:11px', 'line-height:1.35', 'letter-spacing:0.01em',
        'backdrop-filter:blur(4px)', '-webkit-backdrop-filter:blur(4px)',
        'pointer-events:auto', 'user-select:none',
      ].join(';');
      container.appendChild(badge);
    }

    badge.setAttribute('aria-label', msg('3D 지도 출처', '3D map attribution'));

    const imageryText = activeImagerySource === 'osm'
      ? msg('Map © OpenStreetMap contributors (대체 지도)', 'Map © OpenStreetMap contributors (Fallback)')
      : 'Imagery © Esri, Maxar, Earthstar Geographics';
    const terrainText = ionTerrainActive ? ' · Terrain: Cesium Ion' : '';
    badge.textContent = `${imageryText}${terrainText}`;
  }

  // ==================== WebGL Check ====================
  function checkWebGLSupport() {
    try {
      const canvas = document.createElement('canvas');
      if (!canvas || typeof canvas.getContext !== 'function') {
        return {
          ok: false,
          reason: msg(
            '브라우저가 Canvas/WebGL을 지원하지 않습니다.',
            'This browser does not support Canvas/WebGL.'
          ),
        };
      }
      const attrs = { failIfMajorPerformanceCaveat: false };
      const gl = canvas.getContext('webgl2', attrs)
        || canvas.getContext('webgl', attrs)
        || canvas.getContext('experimental-webgl', attrs);
      if (!gl) {
        return {
          ok: false,
          reason: msg(
            '현재 브라우저에서 WebGL을 사용할 수 없습니다.',
            'WebGL is unavailable or disabled in this browser.'
          ),
        };
      }
      try {
        const loseCtx = gl.getExtension('WEBGL_lose_context');
        if (loseCtx) loseCtx.loseContext();
      } catch (_) {}
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        reason: (err && err.message)
          ? err.message
          : msg('WebGL 컨텍스트를 초기화할 수 없습니다.', 'Failed to initialize WebGL context.'),
      };
    }
  }

  // ==================== Lazy Cesium 1.118 Loader ====================
  function ensureStylesheet(href) {
    const existing = document.querySelector('link[rel="stylesheet"][href="' + href + '"]');
    if (existing) return Promise.resolve();
    return new Promise((resolve) => {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = href;
      link.setAttribute('data-cesium-lazy', '1');
      link.onload = () => resolve();
      link.onerror = () => {
        console.warn('[HanamGlobe] Cesium CSS load failed:', href);
        resolve();
      };
      document.head.appendChild(link);
    });
  }

  function ensureScript(src) {
    return new Promise((resolve, reject) => {
      if (global.Cesium) {
        resolve(global.Cesium);
        return;
      }

      let settled = false;
      let timerId = null;
      const done = (fn, val) => {
        if (settled) return;
        settled = true;
        if (timerId) {
          clearTimeout(timerId);
          timerId = null;
        }
        fn(val);
      };

      timerId = setTimeout(() => {
        done(reject, new Error(msg(
          '3D 지도 엔진(Cesium) 로드 시간이 초과되었습니다.',
          'Timed out loading the 3D globe engine (Cesium).'
        )));
      }, CESIUM_LOAD_TIMEOUT_MS);

      const existing = document.querySelector('script[src="' + src + '"]');
      if (existing) {
        if (existing.dataset.loaded === '1' && global.Cesium) {
          done(resolve, global.Cesium);
          return;
        }
        existing.addEventListener('load', () => {
          if (global.Cesium) done(resolve, global.Cesium);
          else done(reject, new Error(msg(
            'Cesium 스크립트 로드 후 전역 객체가 준비되지 않았습니다.',
            'Cesium loaded without exposing global Cesium.'
          )));
        }, { once: true });
        existing.addEventListener('error', () => {
          done(reject, new Error(msg(
            '3D 지도 엔진(Cesium)을 불러오지 못했습니다.',
            'Failed to load Cesium 1.118 script.'
          )));
        }, { once: true });
        return;
      }

      const script = document.createElement('script');
      script.src = src;
      script.async = true;
      script.setAttribute('data-cesium-lazy', '1');
      script.onload = () => {
        script.dataset.loaded = '1';
        if (global.Cesium) done(resolve, global.Cesium);
        else done(reject, new Error(msg(
          'Cesium 스크립트 로드 후 전역 객체가 준비되지 않았습니다.',
          'Cesium script loaded without window.Cesium.'
        )));
      };
      script.onerror = () => {
        if (script.parentNode) script.parentNode.removeChild(script);
        done(reject, new Error(msg(
          '3D 지도 엔진(Cesium)을 불러오지 못했습니다.',
          'Failed to load Cesium 1.118 from jsDelivr.'
        )));
      };
      document.head.appendChild(script);
    });
  }

  async function ensureCesiumLoaded() {
    if (typeof global.Cesium !== 'undefined') return global.Cesium;
    if (!cesiumLoadPromise) {
      cesiumLoadPromise = Promise.all([
        ensureStylesheet(CESIUM_CSS_URL),
        ensureScript(CESIUM_JS_URL),
      ])
        .then(() => {
          if (typeof global.Cesium === 'undefined') {
            throw new Error(msg(
              'Cesium 전역 객체를 사용할 수 없습니다.',
              'Cesium global is unavailable after loading.'
            ));
          }
          return global.Cesium;
        })
        .catch((err) => {
          cesiumLoadPromise = null;
          throw err;
        });
    }
    return cesiumLoadPromise;
  }

  // ==================== Imagery & Terrain Providers ====================
  function createEsriImageryProvider(Cesium) {
    return new Cesium.UrlTemplateImageryProvider({
      url: ESRI_IMAGERY_URL,
      tilingScheme: new Cesium.WebMercatorTilingScheme(),
      maximumLevel: 18,
      credit: new Cesium.Credit('© Esri, Maxar, Earthstar Geographics'),
    });
  }

  function createOsmImageryProvider(Cesium) {
    return new Cesium.UrlTemplateImageryProvider({
      url: OSM_IMAGERY_URL,
      tilingScheme: new Cesium.WebMercatorTilingScheme(),
      maximumLevel: 19,
      credit: new Cesium.Credit('© OpenStreetMap contributors'),
    });
  }

  async function loadTerrainProvider(Cesium, ionToken) {
    if (!ionToken) {
      return { provider: new Cesium.EllipsoidTerrainProvider(), isIon: false };
    }

    let timerId = null;
    try {
      const terrainPromise = Cesium.CesiumTerrainProvider.fromIonAssetId(ION_WORLD_TERRAIN_ASSET_ID);
      if (terrainPromise && typeof terrainPromise.catch === 'function') {
        terrainPromise.catch(() => {});
      }
      const terrain = await Promise.race([
        terrainPromise,
        new Promise((_, reject) => {
          timerId = setTimeout(
            () => reject(new Error(`Ion World Terrain timeout (${ION_TERRAIN_TIMEOUT_MS}ms)`)),
            ION_TERRAIN_TIMEOUT_MS
          );
        }),
      ]);
      clearTimeout(timerId);
      return { provider: terrain, isIon: true };
    } catch (err) {
      if (timerId) clearTimeout(timerId);
      console.warn('[HanamGlobe] Ion World Terrain unavailable, falling back to Ellipsoid:', err && err.message ? err.message : err);
      return { provider: new Cesium.EllipsoidTerrainProvider(), isIon: false };
    }
  }

  function attachEsriFallback(Cesium, esriProvider) {
    let esriSuccessCount = 0;
    let esriConsecutiveFailures = 0;
    let switchedToOsm = false;

    const switchToOsm = () => {
      if (switchedToOsm || !isViewerAlive()) return;
      switchedToOsm = true;
      console.warn('[HanamGlobe] Esri imagery unavailable — switching to OpenStreetMap fallback.');
      try {
        const osmProvider = createOsmImageryProvider(Cesium);
        const osmLayer = new Cesium.ImageryLayer(osmProvider);
        viewer.imageryLayers.add(osmLayer, 0);
        if (baseImageryLayer && viewer.imageryLayers.contains(baseImageryLayer)) {
          viewer.imageryLayers.remove(baseImageryLayer, true);
        }
        baseImageryLayer = osmLayer;
        activeImagerySource = 'osm';
        updateCreditOverlay();
        requestRenderSafe();
      } catch (err) {
        console.error('[HanamGlobe] OSM imagery fallback failed:', err);
      }
    };

    if (typeof esriProvider.requestImage === 'function') {
      const origRequestImage = esriProvider.requestImage.bind(esriProvider);
      esriProvider.requestImage = function (x, y, level, request) {
        if (switchedToOsm) return undefined;
        const res = origRequestImage(x, y, level, request);
        if (res && typeof res.then === 'function') {
          return res.then((img) => {
            if (img) {
              esriSuccessCount += 1;
              esriConsecutiveFailures = 0;
            }
            return img;
          });
        }
        return res;
      };
    }

    if (esriProvider.errorEvent && typeof esriProvider.errorEvent.addEventListener === 'function') {
      esriProvider.errorEvent.addEventListener((err) => {
        if (switchedToOsm) {
          if (err) err.retry = false;
          return;
        }
        esriConsecutiveFailures += 1;
        if (err) err.retry = false;

        const initialUnavailable = esriSuccessCount === 0 && esriConsecutiveFailures >= 3;
        const sustainedFailure = esriSuccessCount > 0 && esriConsecutiveFailures >= 8;
        if (initialUnavailable || sustainedFailure) {
          switchToOsm();
        }
      });
    }
  }

  function attachIonTerrainFallback(Cesium, terrainProvider) {
    if (!terrainProvider || !terrainProvider.errorEvent) return;
    let terrainFailures = 0;
    let fallbackDone = false;

    terrainProvider.errorEvent.addEventListener((err) => {
      if (fallbackDone) {
        if (err) err.retry = false;
        return;
      }
      terrainFailures += 1;
      if (err) err.retry = false;
      if (terrainFailures >= 4 && isViewerAlive()) {
        fallbackDone = true;
        console.warn('[HanamGlobe] Ion terrain tiles failed — switching to Ellipsoid terrain.');
        viewer.terrainProvider = new Cesium.EllipsoidTerrainProvider();
        ionTerrainActive = false;
        updateCreditOverlay();
        requestRenderSafe();
      }
    });
  }

  // ==================== 2D <-> 3D POV Conversion ====================
  function getCanvasViewportSize() {
    const canvas = isViewerAlive() && viewer.scene && viewer.scene.canvas;
    const container = getContainer();
    const w = (canvas && canvas.clientWidth) || (container && container.clientWidth) || global.innerWidth || 1024;
    const h = (canvas && canvas.clientHeight) || (container && container.clientHeight) || global.innerHeight || 700;
    return { width: Math.max(1, w), height: Math.max(1, h) };
  }

  function getFrustumFovX(Cesium, v, viewport) {
    const aspect = viewport.width / viewport.height;
    const frustum = v && v.camera && v.camera.frustum;
    if (frustum) {
      if (Number.isFinite(frustum.fovy) && frustum.fovy > 0) {
        return 2 * Math.atan(Math.tan(frustum.fovy / 2) * aspect);
      }
      if (Number.isFinite(frustum.fov) && frustum.fov > 0) {
        if (aspect >= 1) return frustum.fov;
        return 2 * Math.atan(Math.tan(frustum.fov / 2) * aspect);
      }
    }
    const defaultFov = Cesium.Math.toRadians(60);
    return aspect >= 1 ? defaultFov : 2 * Math.atan(Math.tan(defaultFov / 2) * aspect);
  }

  function sampleGlobeHeight(Cesium, lng, lat) {
    if (!isViewerAlive() || !viewer.scene || !viewer.scene.globe) return 0;
    try {
      const h = viewer.scene.globe.getHeight(Cesium.Cartographic.fromDegrees(lng, lat));
      return (typeof h === 'number' && Number.isFinite(h)) ? h : 0;
    } catch (_) {
      return 0;
    }
  }

  function captureLeafletView() {
    const lmap = global.LeafletMap;
    if (!lmap) return null;
    try {
      const center = typeof lmap.getCenter === 'function' ? lmap.getCenter() : null;
      const bounds = typeof lmap.getBounds === 'function' ? lmap.getBounds() : null;
      const zoom = typeof lmap.getZoom === 'function' ? lmap.getZoom() : null;
      const size = typeof lmap.getSize === 'function' ? lmap.getSize() : null;

      let rect = null;
      if (bounds && typeof bounds.isValid === 'function' && bounds.isValid()) {
        const sw = bounds.getSouthWest();
        const ne = bounds.getNorthEast();
        if (
          sw && ne &&
          Number.isFinite(sw.lng) && Number.isFinite(sw.lat) &&
          Number.isFinite(ne.lng) && Number.isFinite(ne.lat) &&
          ne.lng > sw.lng && ne.lat > sw.lat
        ) {
          rect = { west: sw.lng, south: sw.lat, east: ne.lng, north: ne.lat };
        }
      }

      const c = (center && Number.isFinite(center.lat) && Number.isFinite(center.lng))
        ? { lat: center.lat, lng: center.lng }
        : null;

      if (!c && !rect) return null;

      return {
        center: c,
        bounds: rect,
        zoom: Number.isFinite(zoom) ? zoom : null,
        width: size && Number.isFinite(size.x) && size.x > 0 ? size.x : null,
        height: size && Number.isFinite(size.y) && size.y > 0 ? size.y : null,
      };
    } catch (err) {
      console.warn('[HanamGlobe] Failed to capture 2D Leaflet view:', err && err.message ? err.message : err);
      return null;
    }
  }

  function leafletViewsMatch(a, b) {
    if (!a || !b || !a.center || !b.center) return false;
    const dLat = Math.abs(a.center.lat - b.center.lat);
    const dLng = Math.abs(a.center.lng - b.center.lng);
    const zoomMatch = (a.zoom === null && b.zoom === null)
      || (a.zoom !== null && b.zoom !== null && Math.abs(a.zoom - b.zoom) < 0.08);
    return dLat < 1e-5 && dLng < 1e-5 && zoomMatch;
  }

  function focusOnLeafletView(leafletView, options) {
    const Cesium = global.Cesium;
    if (!isViewerAlive() || !Cesium) return false;
    const view = leafletView || captureLeafletView();
    if (!view) return false;

    const opts = options || {};
    const instant = Boolean(opts.instant || !isShown || prefersReducedMotion());
    const viewport = getCanvasViewportSize();
    const fovX = getFrustumFovX(Cesium, viewer, viewport);
    const tanHalfFovX = Math.max(0.1, Math.tan(fovX / 2));

    let lng = DEFAULT_CENTER.lng;
    let lat = DEFAULT_CENTER.lat;
    if (view.center) {
      lng = view.center.lng;
      lat = view.center.lat;
    } else if (view.bounds) {
      lng = (view.bounds.west + view.bounds.east) / 2;
      lat = (view.bounds.south + view.bounds.north) / 2;
    }

    let range = DEFAULT_CENTER.range;
    let computed = false;

    if (view.bounds) {
      const wPt = Cesium.Cartesian3.fromDegrees(view.bounds.west, lat, 0);
      const ePt = Cesium.Cartesian3.fromDegrees(view.bounds.east, lat, 0);
      const visibleWidth = Cesium.Cartesian3.distance(wPt, ePt);
      if (Number.isFinite(visibleWidth) && visibleWidth > 10) {
        range = visibleWidth / (2 * tanHalfFovX);
        computed = true;
      }
    }

    if (!computed && Number.isFinite(view.zoom)) {
      const mpp = MERCATOR_EQUATOR_MPP * Math.cos(lat * Math.PI / 180) / Math.pow(2, view.zoom);
      const widthPx = view.width || viewport.width;
      if (Number.isFinite(mpp) && mpp > 0) {
        const visibleWidth = mpp * widthPx;
        range = visibleWidth / (2 * tanHalfFovX);
      }
    }

    range = Math.max(120, Math.min(8000000, range));
    const groundHeight = sampleGlobeHeight(Cesium, lng, lat);
    const target = Cesium.Cartesian3.fromDegrees(lng, lat, groundHeight);
    const offset = new Cesium.HeadingPitchRange(0, Cesium.Math.toRadians(DEFAULT_PITCH_DEG), range);

    try {
      if (typeof viewer.camera.cancelFlight === 'function') {
        viewer.camera.cancelFlight();
      }
      if (instant) {
        viewer.camera.lookAt(target, offset);
        viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
      } else {
        viewer.camera.flyToBoundingSphere(new Cesium.BoundingSphere(target, 1), {
          offset,
          duration: opts.duration != null ? opts.duration : 0.9,
        });
      }
      requestRenderSafe();
      return true;
    } catch (err) {
      console.warn('[HanamGlobe] Failed to sync 2D view to 3D camera:', err && err.message ? err.message : err);
      return false;
    }
  }

  function pickCenterGroundCartesian(Cesium, v, viewport) {
    const center = new Cesium.Cartesian2(viewport.width / 2, viewport.height / 2);
    let cart = null;

    try {
      const ray = v.camera.getPickRay(center);
      if (ray && v.scene.globe && typeof v.scene.globe.pick === 'function') {
        cart = v.scene.globe.pick(ray, v.scene);
      }
    } catch (_) {}

    if (!Cesium.defined(cart) && v.scene.pickPositionSupported && typeof v.scene.pickPosition === 'function') {
      try {
        const picked = v.scene.pickPosition(center);
        if (Cesium.defined(picked)) cart = picked;
      } catch (_) {}
    }

    if (!Cesium.defined(cart) && typeof v.camera.pickEllipsoid === 'function') {
      try {
        const ellipsoid = v.scene.globe ? v.scene.globe.ellipsoid : Cesium.Ellipsoid.WGS84;
        cart = v.camera.pickEllipsoid(center, ellipsoid);
      } catch (_) {}
    }

    return Cesium.defined(cart) ? cart : null;
  }

  function captureCesiumPov() {
    const Cesium = global.Cesium;
    if (!isViewerAlive() || !Cesium || !viewer.camera) return null;

    try {
      const camPos = (viewer.camera.positionWC || viewer.camera.position).clone();
      const heading = viewer.camera.heading;
      const pitch = viewer.camera.pitch;
      const roll = viewer.camera.roll;
      const viewport = getCanvasViewportSize();
      const fovX = getFrustumFovX(Cesium, viewer, viewport);

      let lat = null;
      let lng = null;
      let range = null;

      const groundCart = pickCenterGroundCartesian(Cesium, viewer, viewport);
      if (groundCart) {
        const groundCarto = Cesium.Cartographic.fromCartesian(groundCart);
        if (groundCarto) {
          lat = Cesium.Math.toDegrees(groundCarto.latitude);
          lng = Cesium.Math.toDegrees(groundCarto.longitude);
          range = Cesium.Cartesian3.distance(camPos, groundCart);
        }
      }

      if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
        const camCarto = viewer.camera.positionCartographic;
        if (camCarto) {
          lat = Cesium.Math.toDegrees(camCarto.latitude);
          lng = Cesium.Math.toDegrees(camCarto.longitude);
          range = Math.max(120, Number.isFinite(camCarto.height) ? camCarto.height : DEFAULT_CENTER.range);
        }
      }

      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

      return {
        destination: camPos,
        heading: Number.isFinite(heading) ? heading : 0,
        pitch: Number.isFinite(pitch) ? pitch : Cesium.Math.toRadians(DEFAULT_PITCH_DEG),
        roll: Number.isFinite(roll) ? roll : 0,
        lat,
        lng,
        range: Number.isFinite(range) && range > 1 ? range : DEFAULT_CENTER.range,
        fovX,
        viewportWidth: viewport.width,
      };
    } catch (err) {
      console.warn('[HanamGlobe] Failed to capture 3D POV:', err && err.message ? err.message : err);
      return null;
    }
  }

  function restoreCesiumPov(pov) {
    const Cesium = global.Cesium;
    if (!isViewerAlive() || !Cesium || !pov || !pov.destination) return false;
    try {
      if (typeof viewer.camera.cancelFlight === 'function') {
        viewer.camera.cancelFlight();
      }
      viewer.camera.setView({
        destination: pov.destination,
        orientation: {
          heading: pov.heading,
          pitch: pov.pitch,
          roll: pov.roll,
        },
      });
      requestRenderSafe();
      return true;
    } catch (_) {
      return false;
    }
  }

  function syncCesiumPovToLeaflet(pov) {
    const lmap = global.LeafletMap;
    if (!lmap || !pov || !Number.isFinite(pov.lat) || !Number.isFinite(pov.lng)) return;

    try {
      const cosLat = Math.max(0.05, Math.cos(pov.lat * Math.PI / 180));
      const tanHalfFovX = Math.max(0.1, Math.tan(pov.fovX / 2));
      const visibleWidth = 2 * pov.range * tanHalfFovX;
      const mapSize = typeof lmap.getSize === 'function' ? lmap.getSize() : null;
      const widthPx = (mapSize && Number.isFinite(mapSize.x) && mapSize.x > 0)
        ? mapSize.x
        : pov.viewportWidth;

      const mpp = visibleWidth / Math.max(1, widthPx);
      let zoom = (Number.isFinite(mpp) && mpp > 0)
        ? Math.log2((MERCATOR_EQUATOR_MPP * cosLat) / mpp)
        : (typeof lmap.getZoom === 'function' ? lmap.getZoom() : 16);

      const minZoom = (typeof lmap.getMinZoom === 'function' && Number.isFinite(lmap.getMinZoom()))
        ? Math.max(2, lmap.getMinZoom())
        : 3;
      const maxZoom = (typeof lmap.getMaxZoom === 'function' && Number.isFinite(lmap.getMaxZoom()))
        ? Math.min(20, lmap.getMaxZoom())
        : 19;

      if (!Number.isFinite(zoom)) zoom = 16;
      zoom = Math.max(minZoom, Math.min(maxZoom, zoom));

      if (typeof lmap.stop === 'function') lmap.stop();
      if (typeof lmap.setView === 'function') {
        lmap.setView([pov.lat, pov.lng], zoom, { animate: false });
      }
    } catch (err) {
      console.warn('[HanamGlobe] Failed to sync 3D POV to 2D map:', err && err.message ? err.message : err);
    }
  }

  // ==================== GeoJSON Normalization, Cutouts & Interior Label Point ====================
  function sanitizeRing(rawRing) {
    if (!Array.isArray(rawRing) || rawRing.length < 3) return null;
    const pts = [];
    for (let i = 0; i < rawRing.length; i++) {
      const pt = rawRing[i];
      if (!Array.isArray(pt) || pt.length < 2) continue;
      const lng = Number(pt[0]);
      const lat = Number(pt[1]);
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
      if (Math.abs(lat) > 90 || Math.abs(lng) > 180) continue;
      const prev = pts.length ? pts[pts.length - 1] : null;
      if (prev && prev[0] === lng && prev[1] === lat) continue;
      pts.push([lng, lat]);
    }
    if (pts.length >= 2) {
      const first = pts[0];
      const last = pts[pts.length - 1];
      if (first[0] === last[0] && first[1] === last[1]) {
        pts.pop();
      }
    }
    return pts.length >= 3 ? pts : null;
  }

  function extractPolygonsWithHoles(geometry) {
    const out = [];
    if (!geometry || typeof geometry !== 'object') return out;

    const pushPoly = (rawRings) => {
      if (!Array.isArray(rawRings) || rawRings.length === 0) return;
      const outer = sanitizeRing(rawRings[0]);
      if (!outer) return;
      const holes = [];
      for (let i = 1; i < rawRings.length; i++) {
        const hole = sanitizeRing(rawRings[i]);
        if (hole) holes.push(hole);
      }
      out.push({ outer, holes });
    };

    if (geometry.type === 'Polygon') {
      pushPoly(geometry.coordinates);
    } else if (geometry.type === 'MultiPolygon' && Array.isArray(geometry.coordinates)) {
      for (let i = 0; i < geometry.coordinates.length; i++) {
        pushPoly(geometry.coordinates[i]);
      }
    }
    return out;
  }

  function flattenRingDegrees(ring, closed) {
    const flat = [];
    for (let i = 0; i < ring.length; i++) {
      flat.push(ring[i][0], ring[i][1]);
    }
    if (closed && ring.length > 0) {
      flat.push(ring[0][0], ring[0][1]);
    }
    return flat;
  }

  function ringSignedArea(ring) {
    let sum = 0;
    const n = ring.length;
    for (let i = 0; i < n; i++) {
      const [x1, y1] = ring[i];
      const [x2, y2] = ring[(i + 1) % n];
      sum += (x1 * y2) - (x2 * y1);
    }
    return sum * 0.5;
  }

  function ringAreaCentroid(ring) {
    const n = ring.length;
    if (n === 0) return null;
    let twiceArea = 0;
    let cx = 0;
    let cy = 0;
    for (let i = 0; i < n; i++) {
      const [x1, y1] = ring[i];
      const [x2, y2] = ring[(i + 1) % n];
      const cross = (x1 * y2) - (x2 * y1);
      twiceArea += cross;
      cx += (x1 + x2) * cross;
      cy += (y1 + y2) * cross;
    }
    if (Math.abs(twiceArea) < 1e-12) {
      let sx = 0;
      let sy = 0;
      for (let i = 0; i < n; i++) {
        sx += ring[i][0];
        sy += ring[i][1];
      }
      return [sx / n, sy / n];
    }
    return [cx / (3 * twiceArea), cy / (3 * twiceArea)];
  }

  function pointInRing(lng, lat, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const xi = ring[i][0], yi = ring[i][1];
      const xj = ring[j][0], yj = ring[j][1];
      const intersect = ((yi > lat) !== (yj > lat))
        && (lng < ((xj - xi) * (lat - yi)) / ((yj - yi) || 1e-18) + xi);
      if (intersect) inside = !inside;
    }
    return inside;
  }

  function pointInPolygonWithHoles(lng, lat, poly) {
    if (!pointInRing(lng, lat, poly.outer)) return false;
    for (let i = 0; i < poly.holes.length; i++) {
      if (pointInRing(lng, lat, poly.holes[i])) return false;
    }
    return true;
  }

  function findInteriorAnchor(poly) {
    const centroid = ringAreaCentroid(poly.outer);
    if (centroid && pointInPolygonWithHoles(centroid[0], centroid[1], poly)) {
      return centroid;
    }

    // Fallback scanline search so concave lots or lots with cutouts keep labels strictly inside
    let minLng = Infinity, maxLng = -Infinity, minLat = Infinity, maxLat = -Infinity;
    for (let i = 0; i < poly.outer.length; i++) {
      const [x, y] = poly.outer[i];
      if (x < minLng) minLng = x;
      if (x > maxLng) maxLng = x;
      if (y < minLat) minLat = y;
      if (y > maxLat) maxLat = y;
    }

    const allRings = [poly.outer].concat(poly.holes);
    const rows = 9;
    let bestPoint = null;
    let bestSpan = -1;

    for (let r = 1; r < rows; r++) {
      const y = minLat + ((maxLat - minLat) * r) / rows;
      const xs = [];
      for (let k = 0; k < allRings.length; k++) {
        const ring = allRings[k];
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
          const [x1, y1] = ring[i];
          const [x2, y2] = ring[j];
          if ((y1 > y) !== (y2 > y)) {
            xs.push(x1 + ((y - y1) * (x2 - x1)) / (y2 - y1));
          }
        }
      }
      xs.sort((a, b) => a - b);
      for (let i = 0; i + 1 < xs.length; i += 2) {
        const span = xs[i + 1] - xs[i];
        if (span > bestSpan) {
          const midX = (xs[i] + xs[i + 1]) * 0.5;
          if (pointInPolygonWithHoles(midX, y, poly)) {
            bestSpan = span;
            bestPoint = [midX, y];
          }
        }
      }
    }

    return bestPoint || centroid || poly.outer[0];
  }

  function normalizeKind(raw) {
    const k = String(raw || '').trim().toLowerCase();
    if (k === 'lot' || k === 'union' || k === 'plan') return k;
    return 'plan';
  }

  function computeViewBounds(view) {
    if (!view || !Array.isArray(view.features) || view.features.length === 0) return null;
    let west = Infinity;
    let south = Infinity;
    let east = -Infinity;
    let north = -Infinity;
    let count = 0;

    for (let i = 0; i < view.features.length; i++) {
      const feat = view.features[i];
      if (!feat || !feat.geometry) continue;
      const polys = extractPolygonsWithHoles(feat.geometry);
      for (let p = 0; p < polys.length; p++) {
        const ring = polys[p].outer;
        for (let j = 0; j < ring.length; j++) {
          const [lng, lat] = ring[j];
          if (lng < west) west = lng;
          if (lng > east) east = lng;
          if (lat < south) south = lat;
          if (lat > north) north = lat;
          count += 1;
        }
      }
    }

    if (count === 0 || !Number.isFinite(west) || !Number.isFinite(south)) return null;
    return { west, south, east, north };
  }

  // ==================== Entity Rendering (Clamp to Terrain & Google 3D, Holes, No Duplicates) ====================
  function clearRenderedEntities() {
    if (renderedEntities.length === 0) return;
    if (isViewerAlive() && viewer.entities) {
      viewer.entities.suspendEvents();
      try {
        for (let i = 0; i < renderedEntities.length; i++) {
          try {
            viewer.entities.remove(renderedEntities[i]);
          } catch (_) {}
        }
      } finally {
        viewer.entities.resumeEvents();
      }
    }
    renderedEntities = [];
  }

  function buildOutlineMaterial(Cesium, styleCfg) {
    const color = Cesium.Color.fromCssColorString(styleCfg.outlineColor).withAlpha(styleCfg.outlineAlpha);
    if (styleCfg.dashed && typeof Cesium.PolylineDashMaterialProperty === 'function') {
      return new Cesium.PolylineDashMaterialProperty({
        color,
        gapColor: Cesium.Color.TRANSPARENT,
        dashLength: styleCfg.dashLength || 14.0,
      });
    }
    return color;
  }

  function addGroundRingOutline(Cesium, ring, styleCfg, isHole, outlineMaterial, haloColor) {
    const flatClosed = flattenRingDegrees(ring, true);
    if (flatClosed.length < 8) return;
    const positions = Cesium.Cartesian3.fromDegreesArray(flatClosed);

    if (haloColor) {
      const haloEnt = viewer.entities.add({
        polyline: {
          positions,
          width: isHole ? (styleCfg.holeHaloWidth || styleCfg.haloWidth) : styleCfg.haloWidth,
          clampToGround: true,
          classificationType: Cesium.ClassificationType.BOTH,
          material: haloColor,
          zIndex: styleCfg.haloZIndex,
        },
      });
      renderedEntities.push(haloEnt);
    }

    const lineEnt = viewer.entities.add({
      polyline: {
        positions,
        width: isHole ? styleCfg.holeWidth : styleCfg.outlineWidth,
        clampToGround: true,
        classificationType: Cesium.ClassificationType.BOTH,
        material: outlineMaterial,
        zIndex: styleCfg.lineZIndex,
      },
    });
    renderedEntities.push(lineEnt);
  }

  function renderViewToViewer(view) {
    const Cesium = global.Cesium;
    if (!isViewerAlive() || !Cesium || !viewer.entities) return;

    clearRenderedEntities();

    if (!view || !Array.isArray(view.features) || view.features.length === 0) {
      if (isShown) requestRenderSafe();
      return;
    }

    // Cache materials per kind for this render pass
    const materialCache = {};
    const getKindResources = (kind) => {
      if (!materialCache[kind]) {
        const cfg = KIND_STYLES[kind] || KIND_STYLES.plan;
        materialCache[kind] = {
          cfg,
          fill: Cesium.Color.fromCssColorString(cfg.fillColor).withAlpha(cfg.fillAlpha),
          outline: buildOutlineMaterial(Cesium, cfg),
          halo: cfg.haloColor
            ? Cesium.Color.fromCssColorString(cfg.haloColor).withAlpha(cfg.haloAlpha)
            : null,
        };
      }
      return materialCache[kind];
    };

    const labelFill = Cesium.Color.fromCssColorString('#fffdf8');
    const labelOutline = Cesium.Color.fromCssColorString('#2b1c12');
    const labelBg = Cesium.Color.fromCssColorString('#352318').withAlpha(0.84);
    const labelBgPadding = new Cesium.Cartesian2(7, 4);
    const labelPixelOffset = new Cesium.Cartesian2(0, -6);
    const labelScaleByDistance = new Cesium.NearFarScalar(150, 1.05, 4500, 0.72);
    const labelDisplayCondition = new Cesium.DistanceDisplayCondition(0, 12000);

    viewer.entities.suspendEvents();
    try {
      for (let i = 0; i < view.features.length; i++) {
        const feat = view.features[i];
        if (!feat || !feat.geometry) continue;

        const props = (feat.properties && typeof feat.properties === 'object') ? feat.properties : {};
        const kind = normalizeKind(props.kind);
        const { cfg, fill, outline, halo } = getKindResources(kind);
        const polygons = extractPolygonsWithHoles(feat.geometry);
        if (polygons.length === 0) continue;

        let primaryPolyForLabel = null;
        let maxAbsArea = -1;

        for (let p = 0; p < polygons.length; p++) {
          const poly = polygons[p];
          const outerPositions = Cesium.Cartesian3.fromDegreesArray(flattenRingDegrees(poly.outer, false));
          const holeHierarchies = [];
          for (let h = 0; h < poly.holes.length; h++) {
            const holePositions = Cesium.Cartesian3.fromDegreesArray(flattenRingDegrees(poly.holes[h], false));
            holeHierarchies.push(new Cesium.PolygonHierarchy(holePositions));
          }

          const polyEnt = viewer.entities.add({
            polygon: {
              hierarchy: new Cesium.PolygonHierarchy(outerPositions, holeHierarchies),
              material: fill,
              classificationType: Cesium.ClassificationType.BOTH,
              zIndex: cfg.polyZIndex,
            },
          });
          renderedEntities.push(polyEnt);

          // Visible ground-clamped outlines for outer boundary and every cutout hole
          addGroundRingOutline(Cesium, poly.outer, cfg, false, outline, halo);
          for (let h = 0; h < poly.holes.length; h++) {
            addGroundRingOutline(Cesium, poly.holes[h], cfg, true, outline, halo);
          }

          if (kind === 'lot') {
            const area = Math.abs(ringSignedArea(poly.outer));
            if (area > maxAbsArea) {
              maxAbsArea = area;
              primaryPolyForLabel = poly;
            }
          }
        }

        // Labels ONLY if kind === 'lot' and non-empty label is supplied
        if (kind === 'lot' && primaryPolyForLabel) {
          const rawLabel = typeof props.label === 'string' ? props.label.trim() : '';
          if (rawLabel) {
            const anchor = findInteriorAnchor(primaryPolyForLabel);
            if (anchor) {
              const labelEnt = viewer.entities.add({
                position: Cesium.Cartesian3.fromDegrees(anchor[0], anchor[1], 0),
                label: {
                  text: rawLabel,
                  font: '600 13px Pretendard, "Apple SD Gothic Neo", "Malgun Gothic", sans-serif',
                  fillColor: labelFill,
                  outlineColor: labelOutline,
                  outlineWidth: 3,
                  style: Cesium.LabelStyle.FILL_AND_OUTLINE,
                  showBackground: true,
                  backgroundColor: labelBg,
                  backgroundPadding: labelBgPadding,
                  heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
                  verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
                  horizontalOrigin: Cesium.HorizontalOrigin.CENTER,
                  pixelOffset: labelPixelOffset,
                  disableDepthTestDistance: Number.POSITIVE_INFINITY,
                  scaleByDistance: labelScaleByDistance,
                  distanceDisplayCondition: labelDisplayCondition,
                },
              });
              renderedEntities.push(labelEnt);
            }
          }
        }
      }
    } finally {
      viewer.entities.resumeEvents();
    }

    if (isShown) requestRenderSafe();
  }

  // ==================== Globe Option Controls (.globe-options) ====================
  function syncGlobeControlStates() {
    const { googleBtn, osmBtn } = getGlobeButtons();
    const ready = isShown && isViewerAlive();
    const hasToken = Boolean(getIonToken());

    if (googleBtn) {
      googleBtn.classList.toggle('active', google3dActive);
      googleBtn.setAttribute('aria-pressed', google3dActive ? 'true' : 'false');
      googleBtn.disabled = !ready || !hasToken || google3dBusy;
      if (google3dBusy) googleBtn.setAttribute('aria-busy', 'true');
      else googleBtn.removeAttribute('aria-busy');
      googleBtn.title = hasToken
        ? msg('Google 실사 3D 타일 전환', 'Toggle Google Photorealistic 3D Tiles')
        : msg('Cesium Ion 토큰이 설정되어야 사용할 수 있습니다.', 'Requires a configured Cesium Ion token.');
    }

    if (osmBtn) {
      osmBtn.classList.toggle('active', osmBuildingsActive);
      osmBtn.setAttribute('aria-pressed', osmBuildingsActive ? 'true' : 'false');
      osmBtn.disabled = !ready || !hasToken || osmBuildingsBusy;
      if (osmBuildingsBusy) osmBtn.setAttribute('aria-busy', 'true');
      else osmBtn.removeAttribute('aria-busy');
      osmBtn.title = hasToken
        ? msg('OSM 3D 건물 전환', 'Toggle OSM 3D Buildings')
        : msg('Cesium Ion 토큰이 설정되어야 사용할 수 있습니다.', 'Requires a configured Cesium Ion token.');
    }

    if (document.body) {
      document.body.classList.toggle('google-imagery', Boolean(ready && google3dActive && googleTileset && googleTileset.show));
    }
  }

  async function setGoogle3D(nextOn) {
    const Cesium = global.Cesium;
    if (!isViewerAlive() || !Cesium || google3dBusy) return;

    const wantOn = Boolean(nextOn);
    if (wantOn && !getIonToken()) {
      google3dActive = false;
      syncGlobeControlStates();
      showTransientNotice(msg(
        'Google 실사 3D는 Cesium Ion 토큰이 필요합니다.',
        'Google Photorealistic 3D requires a Cesium Ion token.'
      ));
      return;
    }

    google3dBusy = true;
    syncGlobeControlStates();

    try {
      if (wantOn && !googleTileset) {
        const tileset = await Cesium.Cesium3DTileset.fromIonAssetId(GOOGLE_3D_ION_ASSET_ID);
        if (!isViewerAlive()) {
          try { tileset.destroy(); } catch (_) {}
          return;
        }
        if ('showCreditsOnScreen' in tileset) {
          tileset.showCreditsOnScreen = true;
        }
        viewer.scene.primitives.add(tileset);
        googleTileset = tileset;
      }

      if (googleTileset && isViewerAlive()) {
        googleTileset.show = wantOn;
        google3dActive = wantOn;
        if (isShown) requestRenderSafe();
      } else {
        google3dActive = false;
      }
    } catch (err) {
      console.warn('[HanamGlobe] Google Photorealistic 3D load failed:', err && err.message ? err.message : err);
      google3dActive = false;
      if (googleTileset && isViewerAlive()) {
        googleTileset.show = false;
      }
      showTransientNotice(msg(
        'Google 실사 3D를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.',
        'Unable to load Google Photorealistic 3D Tiles.'
      ));
    } finally {
      google3dBusy = false;
      syncGlobeControlStates();
    }
  }

  async function setOsmBuildings(nextOn) {
    const Cesium = global.Cesium;
    if (!isViewerAlive() || !Cesium || osmBuildingsBusy) return;

    const wantOn = Boolean(nextOn);
    if (wantOn && !getIonToken()) {
      osmBuildingsActive = false;
      syncGlobeControlStates();
      showTransientNotice(msg(
        'OSM 3D 건물은 Cesium Ion 토큰이 필요합니다.',
        'OSM 3D Buildings require a Cesium Ion token.'
      ));
      return;
    }

    osmBuildingsBusy = true;
    syncGlobeControlStates();

    try {
      if (wantOn && !osmBuildings) {
        const buildings = await Cesium.createOsmBuildingsAsync();
        if (!isViewerAlive()) {
          try { buildings.destroy(); } catch (_) {}
          return;
        }
        viewer.scene.primitives.add(buildings);
        osmBuildings = buildings;
      }

      if (osmBuildings && isViewerAlive()) {
        osmBuildings.show = wantOn;
        osmBuildingsActive = wantOn;
        if (isShown) requestRenderSafe();
      } else {
        osmBuildingsActive = false;
      }
    } catch (err) {
      console.warn('[HanamGlobe] OSM Buildings load failed:', err && err.message ? err.message : err);
      osmBuildingsActive = false;
      if (osmBuildings && isViewerAlive()) {
        osmBuildings.show = false;
      }
      showTransientNotice(msg(
        'OSM 3D 건물을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.',
        'Unable to load OSM 3D Buildings.'
      ));
    } finally {
      osmBuildingsBusy = false;
      syncGlobeControlStates();
    }
  }

  function wireGlobeControls() {
    const { googleBtn, osmBtn } = getGlobeButtons();

    if (googleBtn && !wiredControls.has(googleBtn)) {
      wiredControls.add(googleBtn);
      googleBtn.addEventListener('click', () => {
        setGoogle3D(!google3dActive);
      });
    }

    if (osmBtn && !wiredControls.has(osmBtn)) {
      wiredControls.add(osmBtn);
      osmBtn.addEventListener('click', () => {
        setOsmBuildings(!osmBuildingsActive);
      });
    }

    syncGlobeControlStates();
  }

  // ==================== Resize & Lifecycle Observers ====================
  function scheduleResizeAndRender() {
    if (resizeRafId && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(resizeRafId);
      resizeRafId = null;
    }
    const run = () => {
      resizeRafId = null;
      if (!isShown || !isViewerAlive()) return;
      try {
        viewer.resize();
        requestRenderSafe();
      } catch (_) {}
    };
    if (typeof requestAnimationFrame === 'function') {
      resizeRafId = requestAnimationFrame(run);
    } else {
      run();
    }
  }

  function startResizeWatch() {
    stopResizeWatch();
    const container = getContainer();
    if (container && typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        if (isShown && isViewerAlive()) {
          scheduleResizeAndRender();
        }
      });
      resizeObserver.observe(container);
    }
    global.addEventListener('resize', scheduleResizeAndRender);
  }

  function stopResizeWatch() {
    if (resizeRafId && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(resizeRafId);
      resizeRafId = null;
    }
    if (resizeObserver) {
      resizeObserver.disconnect();
      resizeObserver = null;
    }
    global.removeEventListener('resize', scheduleResizeAndRender);
  }

  function ensureGlobalObservers() {
    if (!langObserver && typeof MutationObserver !== 'undefined' && document.documentElement) {
      langObserver = new MutationObserver(() => {
        if (isViewerAlive()) {
          updateCreditOverlay();
          syncGlobeControlStates();
        }
      });
      langObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['lang'],
      });
    }

    if (!unloadHooked) {
      unloadHooked = true;
      global.addEventListener('beforeunload', () => {
        destroyViewer();
      });
    }
  }

  function destroyViewer() {
    stopResizeWatch();
    clearTransientNotice();
    renderedEntities = [];
    needsEntitySync = Boolean(latestView);
    googleTileset = null;
    osmBuildings = null;
    baseImageryLayer = null;
    google3dActive = false;
    osmBuildingsActive = false;
    google3dBusy = false;
    osmBuildingsBusy = false;
    ionTerrainActive = false;
    saved3DPov = null;
    lastSyncedLeafletView = null;

    if (document.body) {
      document.body.classList.remove('google-imagery');
    }

    if (viewer) {
      try {
        if (typeof viewer.isDestroyed === 'function' && !viewer.isDestroyed()) {
          viewer.useDefaultRenderLoop = false;
          viewer.destroy();
        }
      } catch (_) {}
      viewer = null;
    }
    global._cesiumViewer = null;
  }

  // ==================== Lazy Viewer Initialization ====================
  async function ensureViewerInitialized() {
    if (isViewerAlive()) return viewer;
    if (initPromise) return initPromise;

    initPromise = (async () => {
      const container = getContainer();
      if (!container) {
        throw new Error(msg(
          '3D 지도 컨테이너(#cesium-container)를 찾을 수 없습니다.',
          '3D container (#cesium-container) was not found.'
        ));
      }

      const webgl = checkWebGLSupport();
      if (!webgl.ok) {
        throw new Error(webgl.reason);
      }

      const Cesium = await ensureCesiumLoaded();

      // Abort cleanly if hidden while awaiting Cesium script
      if (!isShown) {
        return null;
      }

      const ionToken = getIonToken();
      if (Cesium.Ion) {
        Cesium.Ion.defaultAccessToken = ionToken;
      }

      const esriProvider = createEsriImageryProvider(Cesium);
      baseImageryLayer = new Cesium.ImageryLayer(esriProvider);
      activeImagerySource = 'esri';

      const terrainResult = await loadTerrainProvider(Cesium, ionToken);
      ionTerrainActive = terrainResult.isIon;

      // Abort cleanly if hidden while awaiting terrain metadata
      if (!isShown) {
        return null;
      }

      // Ensure container is active & laid out before WebGL context creation
      container.classList.add('active');

      let created = null;
      try {
        created = new Cesium.Viewer(container, {
          baseLayerPicker: false,
          geocoder: false,
          homeButton: false,
          sceneModePicker: false,
          navigationHelpButton: false,
          animation: false,
          timeline: false,
          fullscreenButton: false,
          infoBox: false,
          selectionIndicator: false,
          requestRenderMode: true,
          maximumRenderTimeChange: Infinity,
          baseLayer: baseImageryLayer,
          terrainProvider: terrainResult.provider,
        });
      } catch (err) {
        global._cesiumViewer = null;
        const leftover = container.querySelector('.cesium-viewer');
        if (leftover) leftover.remove();
        throw new Error(
          (err && err.message)
            ? err.message
            : msg('3D 뷰어 초기화에 실패했습니다.', 'Failed to initialize 3D Viewer.')
        );
      }

      viewer = created;
      global._cesiumViewer = viewer;

      // Prevent default double-click entity zoom/lock on ground overlays
      if (viewer.cesiumWidget && viewer.cesiumWidget.screenSpaceEventHandler) {
        viewer.cesiumWidget.screenSpaceEventHandler.removeInputAction(
          Cesium.ScreenSpaceEventType.LEFT_DOUBLE_CLICK
        );
      }

      viewer.clock.shouldAnimate = false;
      viewer.scene.globe.depthTestAgainstTerrain = false;
      viewer.scene.globe.enableLighting = false;
      viewer.scene.globe.baseColor = Cesium.Color.fromCssColorString('#1b1511');
      viewer.scene.backgroundColor = Cesium.Color.fromCssColorString('#140f0c');

      // Handle WebGL context loss/restoration without alerting
      const canvas = viewer.scene && viewer.scene.canvas;
      if (canvas && typeof canvas.addEventListener === 'function') {
        canvas.addEventListener('webglcontextlost', (evt) => {
          if (evt && typeof evt.preventDefault === 'function') evt.preventDefault();
          console.error('[HanamGlobe] WebGL context lost.');
          if (isViewerAlive()) {
            viewer.useDefaultRenderLoop = false;
          }
          showTransientNotice(msg(
            '3D 그래픽 컨텍스트가 중단되었습니다. 2D로 전환하거나 다시 시도해 주세요.',
            '3D graphics context was lost. Switch to 2D or reload.'
          ));
        });
        canvas.addEventListener('webglcontextrestored', () => {
          if (isShown && isViewerAlive()) {
            viewer.useDefaultRenderLoop = true;
            viewer.resize();
            requestRenderSafe();
            clearTransientNotice();
          }
        });
      }

      attachEsriFallback(Cesium, esriProvider);
      if (terrainResult.isIon) {
        attachIonTerrainFallback(Cesium, terrainResult.provider);
      }

      updateCreditOverlay();
      ensureGlobalObservers();

      return viewer;
    })().finally(() => {
      initPromise = null;
    });

    return initPromise;
  }

  // ==================== Public API: show, hide, focus, render ====================
  async function show() {
    const wasShown = isShown;
    const incomingLeafletView = !wasShown ? captureLeafletView() : null;
    const sessionId = ++showSessionId;
    isShown = true;

    const container = getContainer();
    if (!container) {
      isShown = false;
      throw new Error(msg(
        '3D 지도 컨테이너(#cesium-container)를 찾을 수 없습니다.',
        '3D container (#cesium-container) was not found.'
      ));
    }

    container.classList.add('active');
    clearTransientNotice();

    try {
      const v = await ensureViewerInitialized();

      // Cancelled by hide() or superseded by a newer show() while lazy-loading
      if (!isShown || sessionId !== showSessionId) {
        if (!isShown && isViewerAlive()) {
          viewer.useDefaultRenderLoop = false;
        }
        return;
      }

      if (!v || !isViewerAlive()) {
        throw new Error(msg(
          '3D 뷰어를 시작할 수 없습니다.',
          'Unable to start 3D Viewer.'
        ));
      }

      global._cesiumViewer = viewer;
      viewer.useDefaultRenderLoop = true;
      if (viewer.clock) viewer.clock.shouldAnimate = false;
      viewer.resize();

      wireGlobeControls();
      updateCreditOverlay();

      // Synchronously render latest supplied view data (no duplicates, no auto-zoom)
      if (needsEntitySync || (latestView && renderedEntities.length === 0)) {
        renderViewToViewer(latestView);
        needsEntitySync = false;
      }

      // Preserve POV on 2D -> 3D transition
      if (!wasShown) {
        if (saved3DPov && lastSyncedLeafletView && leafletViewsMatch(incomingLeafletView, lastSyncedLeafletView)) {
          restoreCesiumPov(saved3DPov);
        } else if (!focusOnLeafletView(incomingLeafletView, { instant: true })) {
          focus({ instant: true });
        }
      }

      startResizeWatch();
      scheduleResizeAndRender();
      syncGlobeControlStates();
    } catch (err) {
      if (sessionId === showSessionId) {
        isShown = false;
        stopResizeWatch();
        container.classList.remove('active');
        if (document.body) {
          document.body.classList.remove('google-imagery');
        }
        if (isViewerAlive()) {
          try {
            viewer.useDefaultRenderLoop = false;
          } catch (_) {}
        } else {
          global._cesiumViewer = null;
        }
        syncGlobeControlStates();
      }
      throw err;
    }
  }

  function hide() {
    const wasShown = isShown;
    showSessionId += 1;
    isShown = false;

    stopResizeWatch();
    clearTransientNotice();

    if (isViewerAlive()) {
      // Preserve current 3D POV back into 2D Leaflet before stopping render loop
      if (wasShown) {
        const pov = captureCesiumPov();
        if (pov) {
          saved3DPov = pov;
          syncCesiumPovToLeaflet(pov);
          lastSyncedLeafletView = captureLeafletView();
        }
      }

      try {
        if (viewer.camera && typeof viewer.camera.cancelFlight === 'function') {
          viewer.camera.cancelFlight();
        }
        if (viewer.clock) {
          viewer.clock.shouldAnimate = false;
        }
        viewer.useDefaultRenderLoop = false;
      } catch (_) {}
    }

    const container = getContainer();
    if (container) {
      container.classList.remove('active');
    }

    if (document.body) {
      document.body.classList.remove('google-imagery');
    }

    syncGlobeControlStates();

    if (global.LeafletMap && typeof global.LeafletMap.invalidateSize === 'function') {
      try {
        global.LeafletMap.invalidateSize({ animate: false });
      } catch (_) {}
    }
  }

  function focus(options) {
    const Cesium = global.Cesium;
    if (!isViewerAlive() || !Cesium) return;

    const opts = options || {};
    const instant = Boolean(opts.instant || !isShown || prefersReducedMotion());
    const bounds = computeViewBounds(latestView);
    const viewport = getCanvasViewportSize();

    let lng = DEFAULT_CENTER.lng;
    let lat = DEFAULT_CENTER.lat;
    let range = DEFAULT_CENTER.range;

    if (bounds) {
      lng = (bounds.west + bounds.east) * 0.5;
      lat = (bounds.south + bounds.north) * 0.5;

      const sw = Cesium.Cartesian3.fromDegrees(bounds.west, bounds.south, 0);
      const ne = Cesium.Cartesian3.fromDegrees(bounds.east, bounds.north, 0);
      const diag = Cesium.Cartesian3.distance(sw, ne);
      if (Number.isFinite(diag) && diag > 5) {
        const isPortrait = viewport.height > viewport.width;
        const factor = isPortrait ? 1.75 : 1.35;
        range = Math.max(220, Math.min(50000, Math.round(diag * factor)));
      }
    }

    const groundHeight = sampleGlobeHeight(Cesium, lng, lat);
    const target = Cesium.Cartesian3.fromDegrees(lng, lat, groundHeight);
    const offset = new Cesium.HeadingPitchRange(0, Cesium.Math.toRadians(DEFAULT_PITCH_DEG), range);

    // Clear stale 2D-sync snapshot so subsequent transitions track the new POV
    saved3DPov = null;
    lastSyncedLeafletView = null;

    try {
      if (typeof viewer.camera.cancelFlight === 'function') {
        viewer.camera.cancelFlight();
      }
      if (instant) {
        viewer.camera.lookAt(target, offset);
        viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
      } else {
        viewer.camera.flyToBoundingSphere(new Cesium.BoundingSphere(target, 1), {
          offset,
          duration: opts.duration != null ? opts.duration : 1.0,
        });
      }
      if (isShown) requestRenderSafe();
    } catch (err) {
      console.warn('[HanamGlobe] focus() failed:', err && err.message ? err.message : err);
    }
  }

  function render(view) {
    latestView = (view && typeof view === 'object') ? view : null;
    if (isShown && isViewerAlive()) {
      renderViewToViewer(latestView);
      needsEntitySync = false;
    } else {
      needsEntitySync = true;
    }
  }

  global.HanamGlobe = {
    show,
    hide,
    focus,
    render,
  };
})(window);
