// TwinLand - 3D 뷰어 (Cesium)
// 2D 에서 로드한 필지 GeoJSON 을 3D 로 재사용
// VWorld / Cesium Ion 키 없이도 Esri World Imagery (+ OSM 자동 폴백) 와 평면 지형으로 독립 동작

window.CesiumApp = (function () {
  const ESRI_IMAGERY_URL = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
  const OSM_IMAGERY_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
  const DEFAULT_VIEW_CENTER = { lat: 37.354, lng: 127.620, range: 2500 }; // 여주시 북내면 기본 위치
  const ION_TERRAIN_TIMEOUT_MS = 6000;
  const VWORLD_STATUS_TTL_MS = 60000;

  let viewer = null;
  let initialized = false;
  let initPromise = null;
  let cesiumLoadPromise = null;
  let showRequested = false;
  let entitiesByNo = {};
  const addingParcelNos = new Set();
  let googleTileset = null;
  let osmBuildings = null;
  const allParcelGroups = [];  // { parcel, ringCoords, terrainHeights, top, wall, label }
  const labelEntities = [];
  let labelsVisible = true;

  // 베이스 이미지 및 지형 상태 (크레딧·폴백 관리)
  let baseImageryLayer = null;
  let activeImagerySource = 'esri'; // 'esri' | 'osm'
  let ionTerrainActive = false;

  // VWorld 상태 캐시 (/api/vworld/status)
  let vworldStatusCache = null; // { checkedAt: number, available: boolean }

  // 필지 스타일 기본값 (프로젝트에서 불러온 값이 있으면 병합)
  const defaultStyle = {
    height: 8,
    alpha: 0.55,
    fill: true,
    outline: true,
    outlineWidth: 2,
    uniform: false,
    uniformColor: '#9c27b0',
    colors: Object.assign({}, window.CATEGORY_COLORS || {
      '전': '#f9a825', '답': '#1976d2', '임': '#00e676',
      '임야': '#e91e63', '대': '#ffeb3b',
    }),
  };
  let storedStyle = null;
  try {
    const raw = localStorage.getItem('twinland_style');
    storedStyle = raw ? JSON.parse(raw) : null;
  } catch (e) {}
  const style = Object.assign({}, defaultStyle, storedStyle || {});
  style.colors = Object.assign({}, defaultStyle.colors, (storedStyle && storedStyle.colors) || {});

  // 2D 에서 성공한 필지 feature 를 저장해두기 위한 수집 함수
  const collected = {};
  function register(parcel, feature) {
    if (!parcel || parcel.no == null || !feature) return;
    collected[parcel.no] = { parcel, feature };
    // init 이 이미 끝난 상태면 즉시 추가
    if (viewer && !viewer.isDestroyed() && !entitiesByNo[parcel.no] && !addingParcelNos.has(parcel.no)) {
      addParcel(parcel, feature);
    }
  }

  function getIonToken() {
    const token = String(window.CESIUM_ION_TOKEN || '').trim();
    if (!token || token === 'PASTE_YOUR_KEY_HERE' || token === 'YOUR_CESIUM_ION_TOKEN') {
      return '';
    }
    return token;
  }

  function getVWorldKey() {
    let key = String(window.VWORLD_KEY || '').trim();
    if (!key) {
      try { key = String(localStorage.getItem('vworld_api_key') || '').trim(); } catch (e) {}
    }
    if (!key || key === 'PASTE_YOUR_KEY_HERE') return '';
    return key;
  }

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // ==================== Cesium 지연 로드 ====================
  async function ensureCesiumLoaded() {
    if (typeof window.Cesium !== 'undefined') return window.Cesium;
    if (typeof window.ensureMapCesium !== 'function') {
      throw new Error('Cesium 라이브러리가 로드되지 않았습니다.');
    }
    if (!cesiumLoadPromise) {
      cesiumLoadPromise = Promise.resolve()
        .then(() => window.ensureMapCesium())
        .then(() => {
          if (typeof window.Cesium === 'undefined') {
            throw new Error('Cesium 스크립트 로드 후 전역 객체가 준비되지 않았습니다.');
          }
          return window.Cesium;
        })
        .catch((err) => {
          cesiumLoadPromise = null;
          throw err;
        });
    }
    return cesiumLoadPromise;
  }

  // ==================== WebGL 지원 감지 및 오류 UI ====================
  function checkWebGLSupport() {
    try {
      const canvas = document.createElement('canvas');
      if (!canvas || typeof canvas.getContext !== 'function') {
        return { ok: false, reason: '브라우저가 Canvas/WebGL 컨텍스트를 지원하지 않습니다.' };
      }
      const attrs = { failIfMajorPerformanceCaveat: false };
      const gl = canvas.getContext('webgl2', attrs)
        || canvas.getContext('webgl', attrs)
        || canvas.getContext('experimental-webgl', attrs);
      if (!gl) {
        return {
          ok: false,
          reason: '현재 브라우저에서 WebGL이 비활성화되어 있거나 그래픽 가속을 사용할 수 없습니다.',
        };
      }
      try {
        const loseCtx = gl.getExtension('WEBGL_lose_context');
        if (loseCtx) loseCtx.loseContext();
      } catch (e) {}
      return { ok: true };
    } catch (e) {
      return {
        ok: false,
        reason: (e && e.message) ? `WebGL 초기화 오류: ${e.message}` : 'WebGL 컨텍스트를 생성할 수 없습니다.',
      };
    }
  }

  function returnTo2D() {
    hide();
    const btn2d = document.getElementById('mode-2d');
    const btn3d = document.getElementById('mode-3d');
    if (btn2d) btn2d.classList.add('active');
    if (btn3d) btn3d.classList.remove('active');
  }

  function clearErrorOverlay() {
    const container = document.getElementById('cesium-container');
    if (!container) return;
    delete container.dataset.cesiumError;
    const prev = container.querySelector('#cesium-error-overlay');
    if (prev) prev.remove();
  }

  function showErrorOverlay(code, title, detail) {
    const container = document.getElementById('cesium-container');
    if (!container) return;
    clearErrorOverlay();
    container.dataset.cesiumError = code || 'error';

    const overlay = document.createElement('div');
    overlay.id = 'cesium-error-overlay';
    overlay.setAttribute('role', 'alert');
    overlay.setAttribute('aria-live', 'assertive');
    overlay.style.cssText = [
      'position:absolute', 'inset:0', 'z-index:40',
      'display:flex', 'align-items:center', 'justify-content:center', 'padding:24px',
      'background:radial-gradient(circle at center, rgba(16, 28, 24, 0.94), rgba(5, 8, 6, 0.98))',
      'color:#eaf5ee', 'font-family:inherit',
    ].join(';');

    overlay.innerHTML = `
      <div style="max-width:440px;width:100%;padding:24px 26px;border-radius:12px;background:rgba(14,22,18,0.92);border:1px solid rgba(120,200,160,0.32);box-shadow:0 16px 48px rgba(0,0,0,0.55);text-align:center;">
        <div style="font-size:32px;line-height:1;margin-bottom:12px;">⚠️</div>
        <h3 style="margin:0 0 10px;font-size:17px;font-weight:700;color:#eaf5ee;">${escapeHtml(title)}</h3>
        <p style="margin:0 0 18px;font-size:13px;line-height:1.6;color:rgba(234,245,238,0.8);">${escapeHtml(detail)}</p>
        <div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap;">
          <button type="button" id="cesium-error-back-2d" style="padding:8px 16px;border-radius:6px;border:1px solid rgba(76,201,158,0.65);background:#2e6e5a;color:#eaffef;font-size:13px;font-weight:600;cursor:pointer;">2D 지도로 돌아가기</button>
          <button type="button" id="cesium-error-retry" style="padding:8px 16px;border-radius:6px;border:1px solid rgba(120,200,160,0.32);background:rgba(255,255,255,0.06);color:#eaf5ee;font-size:13px;font-weight:500;cursor:pointer;">다시 시도</button>
        </div>
      </div>
    `;
    container.appendChild(overlay);

    const backBtn = overlay.querySelector('#cesium-error-back-2d');
    const retryBtn = overlay.querySelector('#cesium-error-retry');
    if (backBtn) backBtn.addEventListener('click', returnTo2D);
    if (retryBtn) retryBtn.addEventListener('click', () => { show(); });
  }

  // ==================== 소스 크레딧 배지 (styles.css 에서 .cesium-viewer-bottom 숨김 대응) ====================
  function updateCreditOverlay() {
    const container = document.getElementById('cesium-container');
    if (!container) return;
    container.dataset.imagerySource = activeImagerySource;

    let badge = container.querySelector('#cesium-source-credit');
    if (!badge) {
      badge = document.createElement('div');
      badge.id = 'cesium-source-credit';
      badge.className = 'cesium-source-credit';
      badge.setAttribute('aria-label', '3D 지도 출처');
      badge.style.cssText = [
        'position:absolute', 'right:10px', 'bottom:8px', 'z-index:20',
        'padding:4px 10px', 'border-radius:5px',
        'background:rgba(6, 12, 10, 0.76)',
        'border:1px solid rgba(120, 200, 160, 0.28)',
        'color:rgba(234, 245, 238, 0.9)',
        'font-size:11px', 'line-height:1.35', 'letter-spacing:0.01em',
        'backdrop-filter:blur(4px)', '-webkit-backdrop-filter:blur(4px)',
        'pointer-events:auto', 'user-select:none',
      ].join(';');
      container.appendChild(badge);
    }

    const imageryText = activeImagerySource === 'osm'
      ? 'Map © OpenStreetMap contributors (대체 지도)'
      : 'Imagery © Esri, Maxar, Earthstar Geographics';
    const terrainText = ionTerrainActive ? ' · Terrain: Cesium Ion' : '';
    badge.textContent = `${imageryText}${terrainText}`;
  }

  // ==================== 2D Leaflet 현재 뷰 캡처 & 3D 카메라 동기화 ====================
  function captureLeafletView() {
    const lmap = window.LeafletMap;
    if (!lmap) return null;
    try {
      const center = typeof lmap.getCenter === 'function' ? lmap.getCenter() : null;
      const bounds = typeof lmap.getBounds === 'function' ? lmap.getBounds() : null;
      const zoom = typeof lmap.getZoom === 'function' ? lmap.getZoom() : null;

      let rect = null;
      if (bounds && typeof bounds.isValid === 'function' && bounds.isValid()) {
        const sw = bounds.getSouthWest();
        const ne = bounds.getNorthEast();
        if (
          sw && ne &&
          isFinite(sw.lng) && isFinite(sw.lat) &&
          isFinite(ne.lng) && isFinite(ne.lat) &&
          ne.lng > sw.lng && ne.lat > sw.lat
        ) {
          rect = { west: sw.lng, south: sw.lat, east: ne.lng, north: ne.lat };
        }
      }
      const c = (center && isFinite(center.lat) && isFinite(center.lng))
        ? { lat: center.lat, lng: center.lng }
        : null;
      if (!rect && !c) return null;
      return { center: c, bounds: rect, zoom: isFinite(zoom) ? zoom : null };
    } catch (e) {
      console.warn('[Cesium] 2D 뷰 범위 조회 실패:', e && e.message ? e.message : e);
      return null;
    }
  }

  function focusOnLeafletView(leafletView, options) {
    if (!viewer || viewer.isDestroyed()) return;
    const instant = !!(options && options.instant);
    const view = leafletView || captureLeafletView();

    let lng = DEFAULT_VIEW_CENTER.lng;
    let lat = DEFAULT_VIEW_CENTER.lat;
    let range = DEFAULT_VIEW_CENTER.range;

    if (view) {
      if (view.center) {
        lng = view.center.lng;
        lat = view.center.lat;
      } else if (view.bounds) {
        lng = (view.bounds.west + view.bounds.east) / 2;
        lat = (view.bounds.south + view.bounds.north) / 2;
      }

      if (view.bounds) {
        const sw = Cesium.Cartesian3.fromDegrees(view.bounds.west, view.bounds.south);
        const ne = Cesium.Cartesian3.fromDegrees(view.bounds.east, view.bounds.north);
        const diag = Cesium.Cartesian3.distance(sw, ne);
        if (isFinite(diag) && diag > 10) {
          range = Math.max(250, Math.min(8000000, diag * 0.72));
        }
      } else if (isFinite(view.zoom)) {
        const mpp = 156543.03392 * Math.cos(lat * Math.PI / 180) / Math.pow(2, view.zoom);
        if (isFinite(mpp) && mpp > 0) {
          range = Math.max(250, Math.min(8000000, mpp * 900));
        }
      }
    }

    const target = Cesium.Cartesian3.fromDegrees(lng, lat, 0);
    const offset = new Cesium.HeadingPitchRange(0, Cesium.Math.toRadians(-45), range);

    if (instant) {
      viewer.camera.lookAt(target, offset);
      viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
    } else {
      viewer.camera.flyToBoundingSphere(new Cesium.BoundingSphere(target, 1), {
        offset,
        duration: 1.0,
      });
    }
    viewer.scene.requestRender();
  }

  function getFlyBounds() {
    const lats = [], lngs = [];
    Object.values(collected).forEach(({ feature }) => {
      const coords = extractCoords(feature.geometry);
      coords.forEach(([lng, lat]) => { lngs.push(lng); lats.push(lat); });
    });
    if (lats.length === 0) return null;
    return {
      west:  Math.min(...lngs), east:  Math.max(...lngs),
      south: Math.min(...lats), north: Math.max(...lats),
    };
  }

  function extractCoords(geom) {
    // GeoJSON geometry → flat [[lng,lat], ...]
    const out = [];
    const walk = (arr) => {
      if (!Array.isArray(arr) || arr.length === 0) return;
      if (typeof arr[0] === 'number') out.push(arr);
      else arr.forEach(walk);
    };
    if (geom && geom.coordinates) walk(geom.coordinates);
    return out;
  }

  // ==================== 지형 및 위성 베이스 레이어 구성 ====================
  async function loadTerrainProvider(ionToken) {
    if (!ionToken) {
      console.info('[Cesium] Ion 토큰 미설정 → 평면(Ellipsoid) 지형 사용');
      return { provider: new Cesium.EllipsoidTerrainProvider(), isIon: false };
    }

    let timerId = null;
    try {
      const terrainPromise = Cesium.CesiumTerrainProvider.fromIonAssetId(1);
      // 타임아웃 이후 뒤늦게 reject 될 때 unhandledrejection 방지
      if (terrainPromise && typeof terrainPromise.catch === 'function') {
        terrainPromise.catch(() => {});
      }
      const terrain = await Promise.race([
        terrainPromise,
        new Promise((_, reject) => {
          timerId = setTimeout(
            () => reject(new Error(`Ion World Terrain 응답 시간 초과 (${ION_TERRAIN_TIMEOUT_MS}ms)`)),
            ION_TERRAIN_TIMEOUT_MS
          );
        }),
      ]);
      clearTimeout(timerId);
      return { provider: terrain, isIon: true };
    } catch (e) {
      if (timerId) clearTimeout(timerId);
      console.warn('[Cesium] World Terrain 로드 실패, 평면(Ellipsoid)으로 fallback:', e && e.message ? e.message : e);
      return { provider: new Cesium.EllipsoidTerrainProvider(), isIon: false };
    }
  }

  function createEsriImageryProvider() {
    return new Cesium.UrlTemplateImageryProvider({
      url: ESRI_IMAGERY_URL,
      tilingScheme: new Cesium.WebMercatorTilingScheme(),
      maximumLevel: 18,
      credit: new Cesium.Credit('© Esri, Maxar, Earthstar Geographics'),
    });
  }

  function createOsmImageryProvider() {
    return new Cesium.UrlTemplateImageryProvider({
      url: OSM_IMAGERY_URL,
      tilingScheme: new Cesium.WebMercatorTilingScheme(),
      maximumLevel: 19,
      credit: new Cesium.Credit('© OpenStreetMap contributors'),
    });
  }

  function attachEsriFallback(esriProvider) {
    let esriSuccessCount = 0;
    let esriConsecutiveFailures = 0;
    let switchedToOsm = false;

    const switchToOsm = () => {
      if (switchedToOsm || !viewer || viewer.isDestroyed()) return;
      switchedToOsm = true;
      console.warn('[Cesium] Esri 위성 타일 연속 실패 — OpenStreetMap으로 자동 전환합니다.');
      try {
        const osmProvider = createOsmImageryProvider();
        const osmLayer = new Cesium.ImageryLayer(osmProvider);
        viewer.imageryLayers.add(osmLayer, 0);
        if (baseImageryLayer && viewer.imageryLayers.contains(baseImageryLayer)) {
          viewer.imageryLayers.remove(baseImageryLayer, true);
        }
        baseImageryLayer = osmLayer;
        activeImagerySource = 'osm';
        updateCreditOverlay();
        viewer.scene.requestRender();
      } catch (e) {
        console.error('[Cesium] OSM 대체 지도 전환 실패:', e);
      }
    };

    // 실제 성공한 타일 수를 추적해 일시적 단일 오류로 오탐 전환하지 않도록 방지
    if (typeof esriProvider.requestImage === 'function') {
      const origRequestImage = esriProvider.requestImage.bind(esriProvider);
      esriProvider.requestImage = function (x, y, level, request) {
        if (switchedToOsm) return undefined;
        const result = origRequestImage(x, y, level, request);
        if (result && typeof result.then === 'function') {
          return result.then((img) => {
            if (img) {
              esriSuccessCount += 1;
              esriConsecutiveFailures = 0;
            }
            return img;
          });
        }
        return result;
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

        // 초기 로드에서 성공 타일 없이 3회 연속 실패하거나, 운영 중 8회 연속 실패 시 OSM 전환
        const initialUnavailable = (esriSuccessCount === 0 && esriConsecutiveFailures >= 3);
        const sustainedFailure = (esriSuccessCount > 0 && esriConsecutiveFailures >= 8);
        if (initialUnavailable || sustainedFailure) {
          switchToOsm();
        }
      });
    }
  }

  function attachIonTerrainFallback(terrainProvider) {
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
      if (terrainFailures >= 4 && viewer && !viewer.isDestroyed()) {
        fallbackDone = true;
        console.warn('[Cesium] Ion 지형 타일 연속 실패 — 평면(Ellipsoid) 지형으로 전환합니다.');
        viewer.terrainProvider = new Cesium.EllipsoidTerrainProvider();
        ionTerrainActive = false;
        updateCreditOverlay();
        viewer.scene.requestRender();
      }
    });
  }

  // ==================== 초기화 ====================
  async function init(initialLeafletView) {
    if (initialized && viewer && !viewer.isDestroyed()) return true;
    if (initPromise) return initPromise;

    initPromise = (async () => {
      // 1) WebGL 지원 확인
      const webgl = checkWebGLSupport();
      if (!webgl.ok) {
        console.error('[Cesium] WebGL 비활성화/미지원:', webgl.reason);
        showErrorOverlay(
          'webgl-disabled',
          '3D 지도를 표시할 수 없습니다 (WebGL 비활성화)',
          `${webgl.reason} 브라우저 설정에서 하드웨어 가속 및 WebGL을 활성화한 뒤 다시 시도하거나 2D 지도를 이용해주세요.`
        );
        return false;
      }

      // 2) Cesium 지연 로드 (이미 로드되어 있으면 재요청 안 함)
      try {
        await ensureCesiumLoaded();
      } catch (e) {
        console.error('[Cesium] 스크립트 로드 실패:', e);
        showErrorOverlay(
          'cesium-load-failed',
          '3D 지도 엔진을 불러오지 못했습니다',
          (e && e.message) || '네트워크 상태를 확인한 뒤 다시 시도하거나 2D 지도를 이용해주세요.'
        );
        return false;
      }

      // 3) Cesium Ion 토큰 설정 — 미설정 시 기본 내장 토큰 요청 차단
      const ionToken = getIonToken();
      if (Cesium.Ion) {
        Cesium.Ion.defaultAccessToken = ionToken;
      }

      // 4) 라벨 초기 상태 동기화 (2D 체크박스)
      const labelToggle = document.getElementById('toggle-labels');
      if (labelToggle) labelsVisible = !!labelToggle.checked;

      // 5) Esri World Imagery (WebMercator) + Ion 지형(설정 시 타임아웃 포함) / 평면 폴백
      const esriProvider = createEsriImageryProvider();
      baseImageryLayer = new Cesium.ImageryLayer(esriProvider);
      activeImagerySource = 'esri';

      const terrainResult = await loadTerrainProvider(ionToken);
      ionTerrainActive = terrainResult.isIon;

      // 대기 중 사용자가 2D로 복귀했으면 숨겨진 컨테이너에 Viewer 를 만들지 않고 중단
      if (!showRequested) {
        return false;
      }

      // 6) Viewer 생성
      window._cesiumViewer = null;
      try {
        viewer = new Cesium.Viewer('cesium-container', {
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
          baseLayer: baseImageryLayer,
          terrainProvider: terrainResult.provider,
        });
      } catch (e) {
        console.error('[Cesium] Viewer 생성 실패:', e);
        viewer = null;
        window._cesiumViewer = null;
        const container = document.getElementById('cesium-container');
        if (container) {
          const leftover = container.querySelector('.cesium-viewer');
          if (leftover) leftover.remove();
        }
        showErrorOverlay(
          'viewer-init-failed',
          '3D 뷰어를 시작할 수 없습니다',
          `WebGL 또는 그래픽 컨텍스트 초기화 중 오류가 발생했습니다. (${(e && e.message) || '알 수 없는 오류'})`
        );
        return false;
      }

      initialized = true;
      window._cesiumViewer = viewer;

      // 배경색·분위기 (폴리곤 가시성 위해 depthTest 비활성)
      viewer.scene.globe.depthTestAgainstTerrain = false;
      viewer.scene.globe.baseColor = Cesium.Color.fromCssColorString('#14202b');
      viewer.scene.backgroundColor = Cesium.Color.fromCssColorString('#0b1020');

      // WebGL 컨텍스트 손실 대응
      if (viewer.scene && viewer.scene.canvas) {
        viewer.scene.canvas.addEventListener('webglcontextlost', (evt) => {
          if (evt && typeof evt.preventDefault === 'function') evt.preventDefault();
          console.error('[Cesium] WebGL 컨텍스트가 손실되었습니다.');
          showErrorOverlay(
            'webgl-context-lost',
            '3D 그래픽 컨텍스트가 중단되었습니다',
            '브라우저의 WebGL 컨텍스트가 해제되었습니다. 2D 지도로 돌아가거나 페이지를 새로고침해주세요.'
          );
        });
      }

      // Esri 연속 타일 실패 시 OSM 자동 폴백 & Ion 지형 런타임 폴백 연결
      attachEsriFallback(esriProvider);
      if (terrainResult.isIon) {
        attachIonTerrainFallback(terrainResult.provider);
      }

      // 출처 크레딧 배지 표시
      updateCreditOverlay();

      // 초기 카메라: 필지가 없더라도 지구 전체가 아닌 2D 현재 뷰 범위에 즉시 맞춤
      if (document.documentElement.dataset.site === 'hanam' || Object.keys(collected).length === 0) {
        focusOnLeafletView(initialLeafletView, { instant: true });
      }

      // 필지 폴리곤 추가 — 지형 샘플링이 끝날 때까지 대기
      await syncCollectedParcels();

      // 2D 에서 이미 켜져있던 인접 레이어들 drained 렌더
      flushPendingAdjLayers();

      return true;
    })().finally(() => {
      initPromise = null;
    });

    return initPromise;
  }

  async function syncCollectedParcels() {
    if (!viewer || viewer.isDestroyed()) return;
    const pending = Object.values(collected).filter(
      ({ parcel }) => !entitiesByNo[parcel.no] && !addingParcelNos.has(parcel.no)
    );
    if (pending.length === 0) return;
    await Promise.all(pending.map(({ parcel, feature }) => addParcel(parcel, feature)));
  }

  async function addParcel(parcel, feature) {
    if (!viewer || viewer.isDestroyed()) return;
    if (entitiesByNo[parcel.no] || addingParcelNos.has(parcel.no)) return;
    addingParcelNos.add(parcel.no);

    try {
      const polygons = normalizePolygons(feature.geometry);
      if (polygons.length === 0) return;

      const visible = document.documentElement.dataset.site !== 'hanam' && isParcelFilteredIn(parcel);
      const canSampleTerrain = !(viewer.terrainProvider instanceof Cesium.EllipsoidTerrainProvider)
        && Boolean(viewer.terrainProvider && viewer.terrainProvider.availability);

      // 지번 라벨 (지형 표면에 밀착) — 첫 폴리곤 중심점에 1개 생성
      const center = polygonCentroid(polygons[0]);
      let labelEntity = null;
      if (center) {
        labelEntity = viewer.entities.add({
          position: Cesium.Cartesian3.fromDegrees(center[0], center[1]),
          show: visible && labelsVisible,
          label: {
            text: parcel.lot || '',
            font: 'bold 13px sans-serif',
            fillColor: Cesium.Color.WHITE,
            outlineColor: Cesium.Color.BLACK,
            outlineWidth: 3,
            style: Cesium.LabelStyle.FILL_AND_OUTLINE,
            heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
            verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
            pixelOffset: new Cesium.Cartesian2(0, -4),
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
            scaleByDistance: new Cesium.NearFarScalar(100, 1.2, 5000, 0.6),
          },
        });
        labelEntities.push(labelEntity);
      }

      for (let idx = 0; idx < polygons.length; idx++) {
        const ringCoords = polygons[idx];
        let terrainHeights = ringCoords.map(() => 0);

        if (canSampleTerrain) {
          const carto = ringCoords.map(([lng, lat]) => Cesium.Cartographic.fromDegrees(lng, lat));
          try {
            const sampled = await Cesium.sampleTerrainMostDetailed(viewer.terrainProvider, carto);
            terrainHeights = sampled.map((c) => (typeof c.height === 'number' && !isNaN(c.height)) ? c.height : 0);
          } catch (e) {
            console.warn('[Cesium] terrain sampling 실패:', e && e.message ? e.message : e);
          }
        }

        if (!viewer || viewer.isDestroyed()) return;

        const group = buildParcelGroup(parcel, ringCoords, terrainHeights, document.documentElement.dataset.site !== 'hanam' && isParcelFilteredIn(parcel), idx === 0 ? labelEntity : null);
        allParcelGroups.push(group);
        if (idx === 0) entitiesByNo[parcel.no] = group.top;
      }

      if (viewer && !viewer.isDestroyed()) viewer.scene.requestRender();
    } finally {
      addingParcelNos.delete(parcel.no);
    }
  }

  // ==================== 필터 동기화 (지목 / 소유자) ====================
  function isParcelFilteredIn(parcel) {
    if (!parcel) return true;
    const catChecks = document.querySelectorAll('.filter-category');
    const ownerChecks = document.querySelectorAll('.filter-owner');

    let catOk = true;
    if (catChecks.length > 0 && parcel.category) {
      catOk = Array.from(catChecks).some((el) => el.checked && el.value === parcel.category);
    }
    let ownerOk = true;
    if (ownerChecks.length > 0 && parcel.owner) {
      ownerOk = Array.from(ownerChecks).some((el) => el.checked && el.value === parcel.owner);
    }
    return catOk && ownerOk;
  }

  function applyFilters() {
    allParcelGroups.forEach((g) => {
      const vis = document.documentElement.dataset.site !== 'hanam' && isParcelFilteredIn(g.parcel);
      if (g.top) g.top.show = vis;
      if (g.wall) g.wall.show = vis;
      if (g.label) g.label.show = vis && labelsVisible;
    });
    if (viewer && !viewer.isDestroyed()) viewer.scene.requestRender();
  }

  function toggleLabels(on) {
    labelsVisible = !!on;
    allParcelGroups.forEach((g) => {
      if (g.label) g.label.show = document.documentElement.dataset.site !== 'hanam' && labelsVisible && isParcelFilteredIn(g.parcel);
    });
    if (viewer && !viewer.isDestroyed()) viewer.scene.requestRender();
  }

  // ========== 인접 레이어 (도로·구거·하천 등) 3D 렌더링 ==========
  // 2D Leaflet 에서 쓰던 GeoJSON 을 받아 Cesium 에서 지형에 드레이프되는
  // classification 폴리곤으로 그린다.
  // 2D 호출 순서가 init() 보다 앞설 수 있으므로 pending 큐로 지연 렌더.
  const adjEntities = {};                // type -> [Cesium.Entity ...]
  const adjPending = {};                 // type -> { features, cfg } (viewer 없을 때 저장)

  function materialFor(cfg) {
    const baseColor = Cesium.Color.fromCssColorString((cfg && cfg.color) || '#888888');
    const alpha = (cfg && typeof cfg.fillOpacity === 'number') ? cfg.fillOpacity : 0.4;
    return { baseColor, fillColor: baseColor.withAlpha(alpha) };
  }

  function renderAdjFeatures(type, features, cfg) {
    const { fillColor } = materialFor(cfg);
    const list = [];
    features.forEach((f) => {
      const polygons = normalizePolygons(f.geometry);
      polygons.forEach((ring) => {
        if (!ring || ring.length < 3) return;
        const positions = Cesium.Cartesian3.fromDegreesArray(
          ring.flatMap(([lng, lat]) => [lng, lat])
        );
        const entity = viewer.entities.add({
          polygon: {
            hierarchy: new Cesium.PolygonHierarchy(positions),
            material: fillColor,
            classificationType: Cesium.ClassificationType.TERRAIN,
          },
        });
        entity._adjType = type;
        list.push(entity);
      });
    });
    adjEntities[type] = list;
    viewer.scene.requestRender();
  }

  function setAdjacentLayer(type, features, cfg) {
    clearAdjacentLayer(type);
    if (!features || features.length === 0) return;
    if (!viewer || viewer.isDestroyed()) {
      adjPending[type] = { features, cfg };
      return;
    }
    renderAdjFeatures(type, features, cfg);
  }

  function clearAdjacentLayer(type) {
    delete adjPending[type];
    const list = adjEntities[type];
    if (!list) return;
    if (viewer && !viewer.isDestroyed()) {
      list.forEach((e) => viewer.entities.remove(e));
      viewer.scene.requestRender();
    }
    delete adjEntities[type];
  }

  function restyleAdjacentLayer(type, cfg) {
    if (adjPending[type]) adjPending[type].cfg = cfg;
    const list = adjEntities[type];
    if (!list || !viewer || viewer.isDestroyed()) return;
    const { fillColor } = materialFor(cfg);
    list.forEach((e) => {
      if (e.polygon) e.polygon.material = fillColor;
    });
    viewer.scene.requestRender();
  }

  function flushPendingAdjLayers() {
    if (!viewer || viewer.isDestroyed()) return;
    Object.entries(adjPending).forEach(([type, { features, cfg }]) => {
      if (features && features.length > 0) renderAdjFeatures(type, features, cfg);
    });
    Object.keys(adjPending).forEach((k) => delete adjPending[k]);
  }

  function topPositionsFor(ringCoords, terrainHeights, extraHeight) {
    const lift = extraHeight > 0 ? extraHeight : 0.5;  // 바닥 드레이프 시 살짝 띄움
    const flat = [];
    ringCoords.forEach(([lng, lat], i) => {
      flat.push(lng, lat, (terrainHeights[i] || 0) + lift);
    });
    return Cesium.Cartesian3.fromDegreesArrayHeights(flat);
  }

  function buildParcelGroup(parcel, ringCoords, terrainHeights, visible, labelEntity) {
    const baseHex = style.uniform ? (style.uniformColor || '#9e9e9e') : (style.colors[parcel.category] || '#9e9e9e');
    const fillColor = Cesium.Color.fromCssColorString(baseHex).withAlpha(style.alpha);
    const outlineColor = Cesium.Color.fromCssColorString(baseHex);
    const h = Math.max(style.height, 0);
    const show = visible !== false;

    const top = viewer.entities.add({
      name: `${parcel.location || ''} ${parcel.lot || ''}`.trim(),
      show,
      polygon: {
        hierarchy: topPositionsFor(ringCoords, terrainHeights, h),
        material: fillColor,
        fill: style.fill,
        perPositionHeight: true,
        outline: style.outline,
        outlineColor: outlineColor,
        outlineWidth: style.outlineWidth,
      },
      description: buildPopup(parcel),
    });

    let wall = null;
    if (h > 0) {
      wall = viewer.entities.add({
        show,
        wall: {
          positions: Cesium.Cartesian3.fromDegreesArray(ringCoords.flatMap(([lng, lat]) => [lng, lat])),
          minimumHeights: terrainHeights.slice(),
          maximumHeights: terrainHeights.map((t) => t + h),
          material: fillColor,
          fill: style.fill,
          outline: style.outline,
          outlineColor: outlineColor,
          outlineWidth: style.outlineWidth,
        },
      });
    }

    return { parcel, ringCoords, terrainHeights, top, wall, label: labelEntity || null };
  }

  function normalizePolygons(geom) {
    if (!geom) return [];
    if (geom.type === 'Polygon') return [geom.coordinates[0]];         // outer ring
    if (geom.type === 'MultiPolygon') return geom.coordinates.map((p) => p[0]);
    return [];
  }

  function polygonCentroid(ring) {
    if (!ring || ring.length === 0) return null;
    let lng = 0, lat = 0;
    ring.forEach(([x, y]) => { lng += x; lat += y; });
    return [lng / ring.length, lat / ring.length];
  }

  function buildPopup(parcel) {
    const areaM2 = Number(parcel.area_m2) || 0;
    const areaPy = Number(parcel.area_pyeong) || 0;
    return `
      <div style="font-weight:700;font-size:15px;color:#1a237e;margin-bottom:4px">${escapeHtml(parcel.location || '')} ${escapeHtml(parcel.lot || '')}</div>
      <div>지목: ${escapeHtml(parcel.category || '-')}</div>
      <div>면적: ${areaM2.toLocaleString()}㎡ (${areaPy.toLocaleString()}평)</div>
      <div>소유자: ${escapeHtml(parcel.owner || '-')} (${escapeHtml(parcel.memo || '')})</div>
    `;
  }

  // ==================== 3D 표시 / 숨김 ====================
  async function show() {
    showRequested = true;
    // 중요: #map 을 숨기기 전에 현재 2D Leaflet 뷰의 중심·범위를 캡처
    const leafletView = captureLeafletView();

    const mapEl = document.getElementById('map');
    const cesiumEl = document.getElementById('cesium-container');
    if (mapEl) mapEl.style.display = 'none';
    if (cesiumEl) cesiumEl.classList.add('active');
    document.body.classList.add('mode-3d');
    clearErrorOverlay();

    const isFirstLoad = !initialized || !viewer || viewer.isDestroyed();
    if (isFirstLoad) {
      const ok = await init(leafletView);
      if (!ok || !showRequested) return;
      wireControls();
    } else {
      viewer.resize();
      await syncCollectedParcels();
      if (!showRequested) return;
    }

    applyFilters();

    // 필지 폴리곤이 있으면 필지에 포커스, 없으면 현재 2D 뷰 범위(window.LeafletMap)로 포커스 (최초/재진입 모두)
    const visibleTops = getVisibleParcelTops();
    if (document.documentElement.dataset.site !== 'hanam' && visibleTops.length > 0) {
      await frameAllParcels(visibleTops);
    } else {
      focusOnLeafletView(leafletView, { instant: true });
    }
  }

  function getVisibleParcelTops() {
    const visible = allParcelGroups
      .filter((g) => g.top && g.top.show)
      .map((g) => g.top);
    if (visible.length > 0) return visible;
    return allParcelGroups.map((g) => g.top).filter(Boolean);
  }

  async function frameAllParcels(topsArg) {
    if (!viewer || viewer.isDestroyed()) return;
    const tops = Array.isArray(topsArg) ? topsArg : getVisibleParcelTops();
    if (tops.length === 0) return;
    viewer.flyTo(tops, {
      duration: 1.2,
      offset: new Cesium.HeadingPitchRange(0, Cesium.Math.toRadians(-45), 0),
    });
  }

  function applyStyle(patch) {
    Object.assign(style, patch || {});
    if (patch && patch.colors) Object.assign(style.colors, patch.colors);
    try { localStorage.setItem('twinland_style', JSON.stringify(style)); } catch (e) {}
    if (!viewer || viewer.isDestroyed()) return;
    const h = Math.max(style.height, 0);
    allParcelGroups.forEach((g) => {
      const baseHex = style.uniform ? (style.uniformColor || '#9e9e9e') : (style.colors[g.parcel.category] || '#9e9e9e');
      const fillColor = Cesium.Color.fromCssColorString(baseHex).withAlpha(style.alpha);
      const outlineColor = Cesium.Color.fromCssColorString(baseHex);

      // 상단: 지형 따라가는 perPositionHeight 폴리곤
      g.top.polygon.hierarchy = new Cesium.PolygonHierarchy(
        topPositionsFor(g.ringCoords, g.terrainHeights, h)
      );
      g.top.polygon.material = fillColor;
      g.top.polygon.fill = style.fill;
      g.top.polygon.outline = style.outline;
      g.top.polygon.outlineColor = outlineColor;
      g.top.polygon.outlineWidth = style.outlineWidth;

      // 벽: 높이 > 0 일 때만 존재
      if (h > 0) {
        const wallPositions = Cesium.Cartesian3.fromDegreesArray(
          g.ringCoords.flatMap(([lng, lat]) => [lng, lat])
        );
        const maxHeights = g.terrainHeights.map((t) => t + h);
        if (!g.wall) {
          g.wall = viewer.entities.add({
            show: g.top ? g.top.show : true,
            wall: {
              positions: wallPositions,
              minimumHeights: g.terrainHeights.slice(),
              maximumHeights: maxHeights,
              material: fillColor,
              fill: style.fill,
              outline: style.outline,
              outlineColor: outlineColor,
              outlineWidth: style.outlineWidth,
            },
          });
        } else {
          g.wall.show = g.top ? g.top.show : true;
          g.wall.wall.maximumHeights = maxHeights;
          g.wall.wall.material = fillColor;
          g.wall.wall.fill = style.fill;
          g.wall.wall.outline = style.outline;
          g.wall.wall.outlineColor = outlineColor;
          g.wall.wall.outlineWidth = style.outlineWidth;
        }
      } else if (g.wall) {
        viewer.entities.remove(g.wall);
        g.wall = null;
      }
    });
    viewer.scene.requestRender();
  }

  function getStyle() { return JSON.parse(JSON.stringify(style)); }

  // ==================== 3D 건물 레이어 (Ion 토큰 미설정 시 외부 요청 차단) ====================
  async function toggleGoogle3D(on) {
    if (!viewer || viewer.isDestroyed()) return;
    const checkbox = document.getElementById('toggle-google-3d');
    if (on && !googleTileset) {
      if (!getIonToken()) {
        if (checkbox) checkbox.checked = false;
        alert('Google 실사 3D 건물은 Cesium Ion 토큰이 설정된 경우에만 사용할 수 있습니다.');
        return;
      }
      try {
        googleTileset = await Cesium.Cesium3DTileset.fromIonAssetId(2275207);
        viewer.scene.primitives.add(googleTileset);
      } catch (e) {
        console.error('[Cesium] Google 3D Tiles 로드 실패:', e);
        if (checkbox) checkbox.checked = false;
        alert('Google 3D Tiles 로드 실패 — Cesium Ion 토큰 확인 필요');
        return;
      }
    }
    if (googleTileset) {
      googleTileset.show = !!on;
      document.body.classList.toggle('google-imagery', !!on);
      viewer.scene.requestRender();
    }
  }

  async function toggleOsmBuildings(on) {
    if (!viewer || viewer.isDestroyed()) return;
    const checkbox = document.getElementById('toggle-osm-buildings');
    if (on && !osmBuildings) {
      if (!getIonToken()) {
        if (checkbox) checkbox.checked = false;
        alert('OSM 박스 건물(3D Tiles)은 Cesium Ion 토큰이 설정된 경우에만 사용할 수 있습니다.');
        return;
      }
      try {
        osmBuildings = await Cesium.createOsmBuildingsAsync();
        viewer.scene.primitives.add(osmBuildings);
      } catch (e) {
        console.error('[Cesium] OSM Buildings 로드 실패:', e);
        if (checkbox) checkbox.checked = false;
        alert('OSM Buildings 로드 실패');
        return;
      }
    }
    if (osmBuildings) {
      osmBuildings.show = !!on;
      viewer.scene.requestRender();
    }
  }

  // ==================== 주소 및 좌표 검색 ====================
  // "37.5665, 126.9780" / "37.5665 126.978" 형태의 위경도 입력 파싱 (위도 우선)
  function parseLatLng(s) {
    const m = String(s || '').match(/^\s*(-?\d{1,3}(?:\.\d+)?)\s*[,\s]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/);
    if (!m) return null;
    const a = parseFloat(m[1]), b = parseFloat(m[2]);
    if (Math.abs(a) <= 90 && Math.abs(b) <= 180) return { lat: a, lng: b };
    if (Math.abs(b) <= 90 && Math.abs(a) <= 180) return { lat: b, lng: a }; // 경도,위도 순 보정
    return null;
  }

  // VWorld getcoord 는 주소뿐 아니라 건물명(structure.detail)에도 매칭되어,
  // 한국에 동명 건물이 있는 외국 지명("맨하탄" 등)을 엉뚱한 국내 좌표로 반환할 때가 있다.
  // 질의어의 모든 토큰이 정제주소(refined.text)에 실제로 등장할 때만 신뢰한다.
  function vworldAddressMatches(query, refinedText) {
    if (!refinedText) return true; // 정제주소가 없으면 기존 동작 유지(보수적)
    const norm = (s) => (s || '').replace(/\s+/g, '');
    const hay = norm(refinedText);
    const tokens = String(query).trim().split(/\s+/).filter(Boolean);
    if (!tokens.length) return false;
    return tokens.every((t) => hay.includes(norm(t)));
  }

  function flyToLngLat(lng, lat, height) {
    if (!viewer || viewer.isDestroyed()) return;
    const range = (typeof height === 'number' && isFinite(height) && height > 0) ? height : 2000;
    const target = Cesium.Cartesian3.fromDegrees(lng, lat, 0);
    viewer.camera.flyToBoundingSphere(new Cesium.BoundingSphere(target, 1), {
      offset: new Cesium.HeadingPitchRange(0, Cesium.Math.toRadians(-45), range),
      duration: 1.8,
    });
  }

  // 지오코더 결과(사각형=도시/지역, Cartesian3=지점)에 맞춰 카메라 이동
  function flyToGeocodeDestination(dest) {
    if (dest instanceof Cesium.Rectangle) {
      const c = Cesium.Rectangle.center(dest);
      const sw = Cesium.Cartographic.toCartesian(Cesium.Rectangle.southwest(dest));
      const ne = Cesium.Cartographic.toCartesian(Cesium.Rectangle.northeast(dest));
      const diag = Cesium.Cartesian3.distance(sw, ne);
      flyToLngLat(
        Cesium.Math.toDegrees(c.longitude),
        Cesium.Math.toDegrees(c.latitude),
        Math.min(200000, Math.max(2500, diag * 0.8))
      );
    } else if (dest) {
      const carto = Cesium.Cartographic.fromCartesian(dest);
      flyToLngLat(
        Cesium.Math.toDegrees(carto.longitude),
        Cesium.Math.toDegrees(carto.latitude),
        Math.max(2000, carto.height + 2000)
      );
    }
  }

  async function fetchWithTimeout(url, options, timeoutMs) {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      const opts = Object.assign({}, options || {}, controller ? { signal: controller.signal } : {});
      return await fetch(url, opts);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  // /api/vworld/status 확인 — unavailable 보고 시 깨진 VWorld 호출 건너뜀
  async function isVWorldAvailable() {
    const now = Date.now();
    if (vworldStatusCache && (now - vworldStatusCache.checkedAt) < VWORLD_STATUS_TTL_MS) {
      return vworldStatusCache.available;
    }

    const key = getVWorldKey();
    try {
      const resp = await fetchWithTimeout('/api/vworld/status', { cache: 'no-store' }, 3000);
      if (resp.status === 404) {
        // 엔드포인트 미제공 환경에서는 기존 키 유무로 판단
        const avail = Boolean(key);
        vworldStatusCache = { checkedAt: now, available: avail };
        return avail;
      }
      if (!resp.ok) {
        vworldStatusCache = { checkedAt: now, available: false };
        return false;
      }
      const data = await resp.json().catch(() => null);
      if (!data || typeof data !== 'object') {
        vworldStatusCache = { checkedAt: now, available: false };
        return false;
      }

      let available = true;
      if (typeof data.available === 'boolean') available = data.available;
      else if (typeof data.vworld_available === 'boolean') available = data.vworld_available;
      else if (typeof data.ok === 'boolean') available = data.ok;
      else if (typeof data.valid === 'boolean') available = data.valid;
      else if (typeof data.working === 'boolean') available = data.working;
      else if (typeof data.enabled === 'boolean') available = data.enabled;
      else if (typeof data.status === 'string') {
        const st = data.status.toLowerCase();
        available = (st === 'ok' || st === 'available' || st === 'healthy' || st === 'ready' || st === 'valid');
      }
      if (data.configured === false || data.key_valid === false || data.expired === true) {
        available = false;
      }

      vworldStatusCache = { checkedAt: now, available };
      return available;
    } catch (e) {
      console.warn('[Cesium] /api/vworld/status 확인 실패 — VWorld 지오코딩 건너뜀:', e && e.message ? e.message : e);
      vworldStatusCache = { checkedAt: now, available: false };
      return false;
    }
  }

  // 전 세계 지명 검색 (도쿄/맨해튼/캘리포니아 등) — Cesium Ion 지오코더 (토큰 설정 시만 호출)
  let ionGeocoder = null;
  async function ionGeocode(query) {
    if (!getIonToken() || !viewer || viewer.isDestroyed()) return null;
    if (!ionGeocoder) ionGeocoder = new Cesium.IonGeocoderService({ scene: viewer.scene });
    const results = await ionGeocoder.geocode(query, Cesium.GeocodeType.SEARCH);
    return (results && results.length) ? results[0].destination : null;
  }

  // 전 세계 지명 폴백 — OpenStreetMap Nominatim (토큰 불필요)
  // 대표 지점(lat/lon) 중심으로 이동하고, bbox 크기로 높이를 추정(3km~200km).
  async function osmGeocode(query) {
    const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&accept-language=ko&q=${encodeURIComponent(query)}`;
    const resp = await fetchWithTimeout(url, { headers: { Accept: 'application/json' } }, 8000);
    if (!resp.ok) return null;
    const arr = await resp.json();
    if (!arr || !arr.length) return null;
    const r = arr[0];
    const lat = parseFloat(r.lat), lng = parseFloat(r.lon);
    if (!isFinite(lat) || !isFinite(lng)) return null;
    let height = 3000;
    if (r.boundingbox && r.boundingbox.length === 4) {
      const [s, n, w, e] = r.boundingbox.map(parseFloat);
      if (isFinite(s) && isFinite(n) && isFinite(w) && isFinite(e)) {
        const diag = Cesium.Cartesian3.distance(
          Cesium.Cartesian3.fromDegrees(w, s),
          Cesium.Cartesian3.fromDegrees(e, n)
        );
        if (isFinite(diag) && diag > 0) {
          height = Math.min(200000, Math.max(3000, diag * 0.5));
        }
      }
    }
    return { lng, lat, height };
  }

  async function flyToAddress(query) {
    if (!viewer || viewer.isDestroyed() || !query) return;

    // 1) 위도/경도 직접 입력
    const coord = parseLatLng(query);
    if (coord) { flyToLngLat(coord.lng, coord.lat, 2000); return; }

    // 2) 한국 주소 — VWorld 지오코더 (/api/vworld/status 가 사용 가능할 때만 시도)
    const vworldReady = await isVWorldAvailable();
    if (vworldReady) {
      const key = getVWorldKey();
      const keyParam = key ? `&key=${encodeURIComponent(key)}` : '';
      try {
        const url = `/api/vworld/address?service=address&request=getcoord&address=${encodeURIComponent(query)}&type=road${keyParam}&format=json`;
        let resp = await fetchWithTimeout(url, {}, 5000);
        if (!resp.ok) {
          if (resp.status === 401 || resp.status === 403 || resp.status === 503) {
            vworldStatusCache = { checkedAt: Date.now(), available: false };
          }
          throw new Error(`HTTP ${resp.status}`);
        }
        let json = await resp.json();
        const errCode = json && json.response && json.response.error && json.response.error.code;
        if (errCode === 'INCORRECT_KEY' || errCode === 'INVALID_KEY' || errCode === 'EXPIRED_KEY') {
          vworldStatusCache = { checkedAt: Date.now(), available: false };
          throw new Error(errCode);
        }
        let pt = json && json.response && json.response.result && json.response.result.point;
        let refined = json && json.response && json.response.refined && json.response.refined.text;
        if (!pt) {
          resp = await fetchWithTimeout(url.replace('type=road', 'type=parcel'), {}, 5000);
          if (resp.ok) {
            json = await resp.json();
            pt = json && json.response && json.response.result && json.response.result.point;
            refined = json && json.response && json.response.refined && json.response.refined.text;
          }
        }
        if (pt && vworldAddressMatches(query, refined)) {
          const x = parseFloat(pt.x), y = parseFloat(pt.y);
          if (isFinite(x) && isFinite(y)) {
            flyToLngLat(x, y, 1500);
            return;
          }
        }
      } catch (e) {
        console.warn('[Cesium] VWorld 지오코딩 실패, 전역 검색으로 전환:', (e && e.message) || e);
      }
    }

    // 3) 전 세계 지명 — Cesium Ion 지오코더 (Ion 토큰이 설정된 경우에만)
    if (getIonToken()) {
      try {
        const dest = await ionGeocode(query);
        if (dest) { flyToGeocodeDestination(dest); return; }
      } catch (e) {
        console.warn('[Cesium] Ion 지오코딩 실패, OSM 으로 전환:', (e && e.message) || e);
      }
    }

    // 4) 전 세계 지명 폴백 — OSM Nominatim (토큰 불필요)
    try {
      const d = await osmGeocode(query);
      if (d) { flyToLngLat(d.lng, d.lat, d.height); return; }
    } catch (e) {
      console.error('[Cesium] OSM 지오코딩 오류:', e);
    }

    alert(`위치를 찾지 못했습니다: ${query}\n(예: "서울 강남구", "Tokyo", "Manhattan", 또는 "37.5665, 126.9780")`);
  }

  // ==================== 컨트롤 바인딩 ====================
  function wireControls() {
    // 2D 모드에서 이미 localStorage 를 업데이트했을 수 있으므로 재동기화
    try {
      const raw = localStorage.getItem('twinland_style');
      const s = raw ? JSON.parse(raw) : null;
      if (s) {
        Object.assign(style, s);
        if (s.colors) Object.assign(style.colors, s.colors);
      }
    } catch (e) {}

    const g = document.getElementById('toggle-google-3d');
    const o = document.getElementById('toggle-osm-buildings');
    const input = document.getElementById('fly-address');
    const btn = document.getElementById('fly-btn');
    for (const [box, toggle] of [[g, toggleGoogle3D], [o, toggleOsmBuildings]]) {
      if (!box || box.dataset.wired) continue;
      const control = document.querySelector('[data-globe="' + box.id + '"]');
      const sync = () => {
        if (!control) return;
        control.disabled = box.disabled;
        control.setAttribute('aria-pressed', String(box.checked));
      };
      control?.addEventListener('click', () => box.click());
      box.addEventListener('change', async () => {
        box.disabled = true;
        sync();
        try { await toggle(box.checked); }
        finally { box.disabled = false; sync(); }
      });
      box.dataset.wired = '1';
      sync();
    }
    if (btn && input && !btn.dataset.wired) {
      const go = () => flyToAddress(input.value.trim());
      btn.addEventListener('click', go);
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
      btn.dataset.wired = '1';
    }

    // 위도/경도 직접 입력 셀
    const latIn = document.getElementById('fly-lat');
    const lngIn = document.getElementById('fly-lng');
    const latlngBtn = document.getElementById('fly-latlng-btn');
    if (latlngBtn && latIn && lngIn && !latlngBtn.dataset.wired) {
      const goCoord = () => {
        const lat = parseFloat(latIn.value), lng = parseFloat(lngIn.value);
        if (!isFinite(lat) || !isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
          alert('위도(-90~90)와 경도(-180~180)를 올바르게 입력하세요.');
          return;
        }
        flyToLngLat(lng, lat, 2000);
      };
      latlngBtn.addEventListener('click', goCoord);
      const onEnter = (e) => { if (e.key === 'Enter') goCoord(); };
      latIn.addEventListener('keydown', onEnter);
      lngIn.addEventListener('keydown', onEnter);
      latlngBtn.dataset.wired = '1';
    }

    // 지목·소유자 필터 변경 시 3D 필지에도 즉시 반영 (위임 리스너로 중복 방지)
    ['filter-categories', 'filter-owners'].forEach((id) => {
      const box = document.getElementById(id);
      if (box && !box.dataset.wiredCesiumFilter) {
        box.addEventListener('change', () => applyFilters());
        box.dataset.wiredCesiumFilter = '1';
      }
    });

    // 3D 모드에서 사이드바 필지 목록 클릭 시 해당 필지로 이동
    const parcelList = document.getElementById('parcel-list');
    if (parcelList && !parcelList.dataset.wiredCesiumList) {
      parcelList.addEventListener('click', (e) => {
        if (!document.body.classList.contains('mode-3d') || !viewer || viewer.isDestroyed()) return;
        const item = e.target && e.target.closest ? e.target.closest('.parcel-item') : null;
        if (!item || !item.dataset.no) return;
        const ent = entitiesByNo[item.dataset.no];
        if (ent && ent.show) {
          viewer.flyTo(ent, {
            duration: 1.0,
            offset: new Cesium.HeadingPitchRange(0, Cesium.Math.toRadians(-45), 0),
          });
        }
      });
      parcelList.dataset.wiredCesiumList = '1';
    }

    // 필지 스타일 컨트롤
    const wireRange = (id, valueId, key, fmt) => {
      const el = document.getElementById(id);
      const lbl = document.getElementById(valueId);
      if (!el || el.dataset.wired) return;
      el.value = style[key];
      if (lbl) lbl.textContent = fmt ? fmt(style[key]) : style[key];
      el.addEventListener('input', (e) => {
        const v = parseFloat(e.target.value);
        if (lbl) lbl.textContent = fmt ? fmt(v) : v;
        applyStyle({ [key]: v });
      });
      el.dataset.wired = '1';
    };
    wireRange('style-height', 'style-height-val', 'height', (v) => `${v}m`);
    wireRange('style-alpha', 'style-alpha-val', 'alpha', (v) => `${Math.round(v * 100)}%`);
    wireRange('style-outline-width', 'style-outline-width-val', 'outlineWidth', (v) => `${v}px`);

    const wireCheck = (id, key) => {
      const el = document.getElementById(id);
      if (!el || el.dataset.wired) return;
      el.checked = !!style[key];
      el.addEventListener('change', (e) => applyStyle({ [key]: e.target.checked }));
      el.dataset.wired = '1';
    };
    wireCheck('style-fill', 'fill');
    wireCheck('style-outline', 'outline');

    // 카테고리별 색깔 color picker
    ['전', '답', '임', '임야', '대'].forEach((cat) => {
      const id = `style-color-${cat}`;
      const el = document.getElementById(id);
      if (!el || el.dataset.wired) return;
      el.value = style.colors[cat] || '#9e9e9e';
      el.addEventListener('input', (e) => {
        applyStyle({ colors: { [cat]: e.target.value } });
      });
      el.dataset.wired = '1';
    });

    // 단일색 토글 + 색상 — 2D Leaflet 쪽에서도 리스너를 달기 때문에 양쪽 동시 반영
    const uEl = document.getElementById('style-uniform');
    if (uEl && !uEl.dataset.wiredCesium) {
      uEl.checked = !!style.uniform;
      uEl.addEventListener('change', (e) => applyStyle({ uniform: e.target.checked }));
      uEl.dataset.wiredCesium = '1';
    }
    const ucEl = document.getElementById('style-uniform-color');
    if (ucEl && !ucEl.dataset.wiredCesium) {
      ucEl.value = style.uniformColor || defaultStyle.uniformColor;
      ucEl.addEventListener('input', (e) => applyStyle({ uniformColor: e.target.value }));
      ucEl.dataset.wiredCesium = '1';
    }
  }

  function hide() {
    showRequested = false;
    const mapEl = document.getElementById('map');
    const cesiumEl = document.getElementById('cesium-container');
    if (mapEl) mapEl.style.display = '';
    if (cesiumEl) cesiumEl.classList.remove('active');
    document.body.classList.remove('mode-3d');
    // Leaflet 지도는 크기가 바뀌었을 수 있으니 invalidate
    if (window.LeafletMap && typeof window.LeafletMap.invalidateSize === 'function') {
      window.LeafletMap.invalidateSize();
    }
  }

  return {
    register, show, hide,
    toggleGoogle3D, toggleOsmBuildings, toggleLabels, flyToAddress,
    applyStyle, getStyle,
    setAdjacentLayer, clearAdjacentLayer, restyleAdjacentLayer,
  };
})();
