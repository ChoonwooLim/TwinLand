// TwinLand - 필지 경계 지도
// 기본 항공 배경: Esri World Imagery (무인증 즉시 렌더) + OSM 자동 폴백
// VWorld 오픈API(WMTS/WMS/주소/WFS/NED): 동일 출처 무자격 프록시(/api/vworld/*) + 상태 점검 + 오프라인 참고 경계 지원
// 기본 필지: 경기도 여주시 북내면 상교리 41필지 (DATA/전체지번.png 기준, 총 316,270 m²)


// 헤더의 프로젝트 제목·부제목을 현재 PARCELS 기반으로 갱신
function updateProjectHeader() {
  const parcels = window.PARCELS || [];
  const prefix = window.ADDRESS_PREFIX || '';
  const titleEl = document.getElementById('project-title');
  const subEl = document.getElementById('project-subtitle');

  // location (동/리) 자동 추출 — 가장 빈도 높은 값
  const locCounts = {};
  parcels.forEach(p => { const l = p.location || ''; if (l) locCounts[l] = (locCounts[l] || 0) + 1; });
  const topLoc = Object.entries(locCounts).sort((a, b) => b[1] - a[1])[0]?.[0] || '';

  // 시·군·면 추출 (예: '경기도 여주시 북내면' → '여주시 북내면')
  const shortPrefix = prefix.replace(/^경기도\s+|^강원도\s+|^충청북도\s+|^충청남도\s+|^전라북도\s+|^전라남도\s+|^경상북도\s+|^경상남도\s+|^제주특별자치도\s+|^서울특별시\s+|^부산광역시\s+|^대구광역시\s+|^인천광역시\s+|^광주광역시\s+|^대전광역시\s+|^울산광역시\s+/, '');

  if (titleEl) titleEl.textContent = shortPrefix || 'TwinLand';

  if (subEl) {
    const totalM2 = parcels.reduce((s, p) => s + (Number(p.area_m2) || 0), 0);
    const totalHa = (totalM2 / 10000);
    const totalPyeong = Math.round(totalM2 * 0.3025);
    const haTxt = totalHa >= 100 ? totalHa.toFixed(0) : totalHa.toFixed(1);
    const pyTxt = totalPyeong >= 10000
      ? `${(totalPyeong / 10000).toFixed(1)} 만평`
      : `${totalPyeong.toLocaleString()} 평`;
    const full = `${prefix} ${topLoc}`.trim() || 'TwinLand 필지';
    subEl.textContent = `${full} · ${parcels.length}필지 · 약 ${haTxt} ha (${pyTxt})`;
  }
}

// ==================== 상수 ====================
const VWORLD_STATUS_TIMEOUT_MS = 5000;
const VWORLD_API_TIMEOUT_MS = 10000;
const BASEMAP_TILE_TIMEOUT_MS = 8500;
const VWORLD_EXCLUSIVE_BASEMAPS = new Set(['satellite', 'base']);

const BASEMAP_LABELS = {
  esri: 'Esri 위성',
  osm: 'OSM',
  terrain: 'OpenTopoMap 지형',
  satellite: 'VWorld 위성',
  base: 'VWorld 일반',
};

const VWORLD_REASON_LABELS = {
  ok: '정상',
  expired: '인증키 만료',
  missing: 'VWorld 키 미설정',
  invalid: 'VWorld 키 오류',
  unavailable: 'VWorld 서비스 응답 없음',
};

function vworldReasonText(reason) {
  return VWORLD_REASON_LABELS[reason] || 'VWorld 일시 중단';
}

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ==================== 상태 ====================
let map = null;
let baseLayers = {};
let basePrimaryTileLayers = {};
let currentBaseLayer = null;
let currentBaseLayerName = null;
let cadastralLayer = null;
const polygonsById = {};   // no -> { polygon, label, parcel, source }
window.polygonsById = polygonsById;
let resolvedParcels = [];  // 성공(또는 참고 경계) 필지
const wmsLayers = {};      // { layerKey: L.tileLayer.wms }

// VWorld 가용성 상태 (초기에는 점검 전)
let vworldStatus = { available: false, reason: 'unavailable', checked: false };
window.VWORLD_STATUS = vworldStatus;

// 사용자 지도 조작 여부 (로딩 후 자동 fitBounds 가 사용자 조작을 덮어쓰지 않도록)
let userHasInteractedWithMap = false;
let isProgrammaticMove = false;
let hasAutoFittedInitial = false;

// 베이스맵 타일 상태 감시
let basemapSessionCounter = 0;
let basemapMonitor = null;
const failedBasemaps = new Set();
let preferredBasemapBeforeFallback = null;

// 필지 로드 실행 제어 (중복/재시도 시 이전 작업 취소)
let parcelLoadRunId = 0;
let activeLoadAbortController = null;
let isRechecking = false;

// 상태 바 통합 상태
const statusState = {
  parcelText: '지도 준비 중...',
  done: 0,
  total: 1,
  basemapNotice: '',
  basemapDetail: '',
  basemapFailedName: null,
  vworldNotice: '',
  vworldDetail: '',
  showRetry: false,
  tone: 'normal', // 'normal' | 'degraded' | 'error'
};

// ==================== 상태 표시 (진행 영역) ====================
function ensureProgressRetryButton() {
  const wrap = document.getElementById('progress');
  if (!wrap) return null;
  let btn = document.getElementById('progress-retry-btn');
  if (btn) return btn;

  const textEl = document.getElementById('progress-text');
  btn = document.createElement('button');
  btn.id = 'progress-retry-btn';
  btn.type = 'button';
  btn.textContent = '재시도';
  btn.hidden = true;
  btn.title = '지도·VWorld 연결 상태 다시 확인';
  btn.style.cssText = [
    'margin-left:6px',
    'padding:1px 6px',
    'font-size:11px',
    'line-height:1.4',
    'border-radius:3px',
    'border:1px solid rgba(255,255,255,0.28)',
    'background:rgba(255,255,255,0.1)',
    'color:inherit',
    'cursor:pointer',
    'vertical-align:middle',
  ].join(';');
  btn.addEventListener('click', () => {
    recheckAndRetry({ userInitiated: true });
  });

  if (textEl && textEl.parentNode === wrap) {
    textEl.insertAdjacentElement('afterend', btn);
  } else {
    wrap.appendChild(btn);
  }
  return btn;
}

function renderStatus() {
  const wrap = document.getElementById('progress');
  const textEl = document.getElementById('progress-text');
  const fillEl = document.getElementById('progress-bar-fill');
  const retryBtn = ensureProgressRetryButton();

  const parts = [];
  if (statusState.basemapNotice) parts.push(statusState.basemapNotice);
  if (statusState.parcelText) parts.push(statusState.parcelText);
  const display = parts.join(' · ') || '준비 완료';

  if (textEl) textEl.textContent = display;

  if (fillEl) {
    const pct = statusState.total > 0
      ? Math.max(0, Math.min(100, (statusState.done / statusState.total) * 100))
      : 100;
    fillEl.style.width = `${pct}%`;
    if (statusState.tone === 'error') {
      fillEl.style.background = '#ef6b6b';
    } else if (statusState.tone === 'degraded') {
      fillEl.style.background = '#e6a23c';
    } else {
      fillEl.style.background = '';
    }
  }

  if (wrap) {
    wrap.classList.toggle('progress-degraded', statusState.tone === 'degraded');
    wrap.classList.toggle('progress-error', statusState.tone === 'error');
    const detailParts = [statusState.basemapDetail, statusState.vworldDetail, statusState.parcelText].filter(Boolean);
    wrap.title = detailParts.join('\n');
  }

  if (retryBtn) {
    const needRetry = Boolean(statusState.showRetry || statusState.basemapNotice || (!vworldStatus.available && vworldStatus.checked));
    retryBtn.hidden = !needRetry;
    retryBtn.disabled = isRechecking;
    retryBtn.textContent = isRechecking ? '확인 중...' : '재시도';
  }
}

function updateProgress(done, total, text, opts = {}) {
  statusState.done = done;
  statusState.total = total;
  statusState.parcelText = text;
  if (opts.tone) statusState.tone = opts.tone;
  if (typeof opts.showRetry === 'boolean') statusState.showRetry = opts.showRetry;
  if (typeof opts.vworldDetail === 'string') statusState.vworldDetail = opts.vworldDetail;
  renderStatus();
}

function updateParcelCounter(shown, total) {
  const el = document.getElementById('count');
  if (el) el.textContent = `(${shown}/${total})`;
}

// ==================== 범례 토글 ====================
function setupLegendToggle() {
  const btn = document.getElementById('legend-toggle');
  const legend = document.getElementById('legend');
  const close = document.getElementById('legend-close');
  if (!btn || !legend) return;

  const LEGEND_STORAGE_KEY = 'twinland_legend_open';
  const setState = (open, persist = true) => {
    if (open) {
      legend.hidden = false;
      btn.setAttribute('aria-pressed', 'true');
    } else {
      legend.hidden = true;
      btn.setAttribute('aria-pressed', 'false');
    }
    if (persist) {
      try { localStorage.setItem(LEGEND_STORAGE_KEY, open ? '1' : '0'); } catch {}
    }
  };

  // 초기 상태 복원 (없으면 닫힘)
  let initial = false;
  try { initial = localStorage.getItem(LEGEND_STORAGE_KEY) === '1'; } catch {}
  setState(initial, false);

  btn.addEventListener('click', () => setState(true));
  close?.addEventListener('click', () => setState(false));
  // ESC 닫기 (범례가 열린 상태 + 다른 모달 없을 때만)
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (legend.hidden) return;
    // 다른 모달이 열려있으면 우선순위 양보
    const otherModalOpen = document.querySelector('.modal:not(.hidden)');
    if (otherModalOpen) return;
    setState(false);
  });
}

// ==================== 사이드바 모바일 도구 버튼 — 헤더 버튼 프록시 ====================
function setupMobileTools() {
  const sidebar = document.getElementById('sidebar');
  if (!sidebar) return;
  sidebar.querySelectorAll('.mobile-tool-btn[data-proxy]').forEach((btn) => {
    // 기존 '키 재설정' 모바일 버튼이 남아있으면 연결 재확인 용도로 정돈
    if (btn.dataset.proxy === 'reset-key') {
      const iconEl = btn.querySelector('.mobile-tool-icon');
      const labelEl = btn.querySelector('.mobile-tool-label');
      if (iconEl && iconEl.textContent.trim() === '🔑') iconEl.textContent = '🔄';
      if (labelEl && labelEl.textContent.includes('키')) labelEl.textContent = '연결 재확인';
    }
    btn.addEventListener('click', () => {
      const targetId = btn.dataset.proxy;
      const target = document.getElementById(targetId);
      if (!target) return;
      // 사이드바 닫고 → 헤더 버튼 클릭 트리거
      sidebar.classList.remove('open');
      document.getElementById('mobile-sidebar-backdrop')?.classList.remove('open');
      document.getElementById('mobile-sidebar-fab')?.classList.remove('hidden');
      // 짧게 지연 후 클릭 (transition 끝난 뒤 실행)
      setTimeout(() => target.click(), 260);
    });
  });
}

// ==================== 모바일 사이드바 토글 ====================
function setupMobileSidebar() {
  const sidebar = document.getElementById('sidebar');
  const fab = document.getElementById('mobile-sidebar-fab');
  const backdrop = document.getElementById('mobile-sidebar-backdrop');
  const closeBtn = document.getElementById('mobile-sidebar-close');
  if (!sidebar || !fab) return;

  const open = () => {
    sidebar.classList.add('open');
    backdrop?.classList.add('open');
    fab.classList.add('hidden');
  };
  const close = () => {
    sidebar.classList.remove('open');
    backdrop?.classList.remove('open');
    fab.classList.remove('hidden');
  };

  fab.addEventListener('click', open);
  backdrop?.addEventListener('click', close);
  closeBtn?.addEventListener('click', close);

  // ESC 로도 닫기
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && sidebar.classList.contains('open')) close();
  });
}

// ==================== 키 모달 비활성화 & 재확인/재시도 액션 ====================
function setupRetryAction() {
  // 시작 시 키 입력 모달을 띄우지 않음 (서버 프록시 기반 무자격 방식)
  const keyModal = document.getElementById('key-modal');
  if (keyModal) keyModal.classList.add('hidden');

  const retryBtn = document.getElementById('reset-key');
  if (retryBtn) {
    retryBtn.title = '지도·VWorld 연결 상태 재확인 및 다시 시도';
    retryBtn.setAttribute('aria-label', '연결 재확인 및 다시 시도');
    if (retryBtn.textContent.trim() === '🔑' || !retryBtn.textContent.trim()) {
      retryBtn.textContent = '🔄';
    }
    retryBtn.addEventListener('click', () => {
      recheckAndRetry({ userInitiated: true });
    });
  }
}

// ==================== 초기화 ====================
function init() {
  setupRetryAction();
  updateProjectHeader();
  setupMobileSidebar();
  setupMobileTools();
  setupLegendToggle();
  buildParcelList();
  setupFilters();
  setupCollapsibles();

  const total = (window.PARCELS || []).length;
  updateParcelCounter(0, total);

  // config/key 여부와 무관하게 Leaflet 지도와 Esri 기본 항공 타일을 즉시 생성
  startMap();
}

// ==================== VWorld 가용성 점검 ====================
async function checkVWorldStatus(timeoutMs = VWORLD_STATUS_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch('/api/vworld/status', {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      let reason = 'unavailable';
      try {
        const body = await res.json();
        if (body && typeof body.reason === 'string') reason = body.reason;
      } catch {}
      return { available: false, reason, checked: true };
    }
    const data = await res.json();
    const available = Boolean(data && data.available);
    const reason = (data && typeof data.reason === 'string')
      ? data.reason
      : (available ? 'ok' : 'unavailable');
    return { available, reason, checked: true };
  } catch (e) {
    console.warn('[vworld] 상태 확인 실패:', e?.name === 'AbortError' ? 'timeout' : (e?.message || e));
    return { available: false, reason: 'unavailable', checked: true };
  } finally {
    clearTimeout(timer);
  }
}

function setControlDisabledState(el, disabled, reasonTooltip) {
  if (!el) return;
  if (!('origTitle' in el.dataset)) {
    el.dataset.origTitle = el.getAttribute('title') || '';
  }
  el.disabled = disabled;
  if (disabled) {
    el.setAttribute('aria-disabled', 'true');
    el.classList.add('vworld-disabled');
    if (reasonTooltip) el.title = reasonTooltip;
  } else {
    el.removeAttribute('aria-disabled');
    el.classList.remove('vworld-disabled');
    el.title = el.dataset.origTitle || '';
  }

  // 체크박스의 부모 label 시각 표시 (비활성 사유 안내)
  const label = el.closest && el.closest('label');
  if (label) {
    if (!('origTitle' in label.dataset)) {
      label.dataset.origTitle = label.getAttribute('title') || '';
    }
    label.classList.toggle('vworld-disabled', disabled);
    label.style.opacity = disabled ? '0.5' : '';
    label.style.cursor = disabled ? 'not-allowed' : '';
    label.title = disabled ? (reasonTooltip || '') : (label.dataset.origTitle || '');
  }
}

function applyVWorldAvailability(status) {
  vworldStatus = {
    available: Boolean(status?.available),
    reason: status?.reason || (status?.available ? 'ok' : 'unavailable'),
    checked: true,
  };
  window.VWORLD_STATUS = vworldStatus;

  const unavailable = !vworldStatus.available;
  const reasonLabel = vworldReasonText(vworldStatus.reason);
  const tooltip = unavailable ? `${reasonLabel} — VWorld 서비스 복구 시 사용 가능` : '';

  // 1) VWorld 전용 베이스맵 버튼만 비활성화 (Esri, 지형, OSM 은 항상 유지)
  document.querySelectorAll('.basemap-btn').forEach(btn => {
    const bm = btn.dataset.basemap;
    if (VWORLD_EXCLUSIVE_BASEMAPS.has(bm)) {
      setControlDisabledState(btn, unavailable, tooltip);
    }
  });

  // 현재 활성 베이스맵이 VWorld 전용인데 중단된 경우 Esri(또는 OSM)로 전환
  if (unavailable && VWORLD_EXCLUSIVE_BASEMAPS.has(currentBaseLayerName)) {
    const target = failedBasemaps.has('esri') ? 'osm' : 'esri';
    switchBasemap(target, { isFallback: false });
  }

  // 2) 지적편집도(VWorld WMS) 체크박스
  const cadastralCb = document.getElementById('toggle-cadastral');
  if (cadastralCb) {
    if (unavailable) {
      if (!('wanted' in cadastralCb.dataset)) {
        cadastralCb.dataset.wanted = cadastralCb.checked ? '1' : '0';
      }
      cadastralCb.checked = false;
      if (cadastralLayer && map && map.hasLayer(cadastralLayer)) {
        map.removeLayer(cadastralLayer);
      }
      setControlDisabledState(cadastralCb, true, tooltip);
    } else {
      setControlDisabledState(cadastralCb, false, '');
      const wanted = cadastralCb.dataset.wanted !== '0';
      delete cadastralCb.dataset.wanted;
      cadastralCb.checked = wanted;
      if (wanted && cadastralLayer && map && !map.hasLayer(cadastralLayer)) {
        cadastralLayer.addTo(map);
        restackMapLayers();
      }
    }
  }

  // 3) VWorld WMS GIS 오버레이 체크박스 (.wms-toggle) — 산림청 POI(#toggle-mountain-poi)는 비-VWorld이므로 유지
  document.querySelectorAll('.wms-toggle').forEach(cb => {
    if (unavailable) {
      if (cb.checked) {
        cb.checked = false;
        toggleWMSLayer(cb.value, false, cb);
      }
      setControlDisabledState(cb, true, tooltip);
    } else {
      setControlDisabledState(cb, false, '');
    }
  });

  // 4) 인접 부지 WFS/NED 오버레이 (.layer-toggle)
  document.querySelectorAll('.layer-toggle').forEach(cb => {
    if (unavailable) {
      if (cb.checked) {
        cb.checked = false;
        removeAdjacentLayer(cb.value);
      }
      setControlDisabledState(cb, true, tooltip);
    } else {
      setControlDisabledState(cb, false, '');
    }
  });

  // 5) 3D VWorld 건물 (#toggle-vworld-3d) — Google 3D / OSM 건물은 유지
  const vworld3dCb = document.getElementById('toggle-vworld-3d');
  if (vworld3dCb) {
    if (unavailable && vworld3dCb.checked) {
      vworld3dCb.checked = false;
      if (window.VworldBuildings?.toggle) window.VworldBuildings.toggle(false);
    }
    setControlDisabledState(vworld3dCb, unavailable, tooltip);
  }

  statusState.vworldDetail = unavailable ? `VWorld 상태: ${reasonLabel}` : '';
  renderStatus();
}

// ==================== 베이스맵 타일 감시 & 자동 폴백 ====================
function isMapContainerVisible() {
  const el = document.getElementById('map');
  return Boolean(el && el.style.display !== 'none' && el.offsetWidth > 0 && el.offsetHeight > 0);
}

function clearBasemapTimer() {
  if (basemapMonitor && basemapMonitor.timeoutId) {
    clearTimeout(basemapMonitor.timeoutId);
    basemapMonitor.timeoutId = null;
  }
}

function attachBasemapHealthListeners(name, tileLayer) {
  if (!tileLayer || tileLayer._twinlandHealthBound) return;
  tileLayer._twinlandHealthBound = true;

  tileLayer.on('tileloadstart', () => {
    const m = basemapMonitor;
    if (!m || m.name !== name || m.failedOver) return;
    m.started++;
    if (!m.timeoutId && m.loaded === 0 && isMapContainerVisible()) {
      const sid = m.sessionId;
      m.timeoutId = setTimeout(() => {
        const cur = basemapMonitor;
        if (!cur || cur.sessionId !== sid || cur.failedOver || cur.loaded > 0) return;
        if (!isMapContainerVisible()) return;
        handleBasemapFailure(name, 'timeout');
      }, BASEMAP_TILE_TIMEOUT_MS);
    }
  });

  tileLayer.on('tileload', () => {
    const m = basemapMonitor;
    if (!m || m.name !== name) return;
    m.loaded++;
    clearBasemapTimer();
    failedBasemaps.delete(name);
    if (statusState.basemapFailedName === name) {
      statusState.basemapNotice = '';
      statusState.basemapDetail = '';
      statusState.basemapFailedName = null;
      if (vworldStatus.available) statusState.tone = 'normal';
      renderStatus();
    }
  });

  tileLayer.on('tileerror', () => {
    const m = basemapMonitor;
    if (!m || m.name !== name || m.failedOver) return;
    m.errored++;
    const allFailed = m.loaded === 0 && (m.errored >= 3 || (m.started > 0 && m.errored >= m.started));
    const severeFailure = m.errored >= 6 && m.errored > m.loaded * 2;
    if (allFailed || severeFailure) {
      handleBasemapFailure(name, 'tileerror');
    }
  });

  tileLayer.on('load', () => {
    const m = basemapMonitor;
    if (!m || m.name !== name || m.failedOver) return;
    if (m.loaded === 0 && m.errored > 0) {
      handleBasemapFailure(name, 'tileerror');
    }
  });
}

function pickFallbackBasemap(failedName) {
  // Esri(또는 지형) 실패 시 공식 OSM 으로 폴백
  if (failedName === 'esri') {
    return failedBasemaps.has('osm') ? null : 'osm';
  }
  if (failedName === 'terrain' || failedName === 'satellite' || failedName === 'base') {
    if (!failedBasemaps.has('esri')) return 'esri';
    if (!failedBasemaps.has('osm')) return 'osm';
    return null;
  }
  if (failedName === 'osm') {
    if (!failedBasemaps.has('esri')) return 'esri';
    return null;
  }
  return null;
}

function handleBasemapFailure(failedName, cause) {
  if (!basemapMonitor || basemapMonitor.name !== failedName || basemapMonitor.failedOver) return;
  basemapMonitor.failedOver = true;
  clearBasemapTimer();
  failedBasemaps.add(failedName);

  const label = BASEMAP_LABELS[failedName] || failedName;
  const causeLabel = cause === 'timeout' ? '응답 시간 초과' : '타일 로드 오류';
  console.warn(`[basemap] ${label} ${causeLabel}`);

  const fallbackName = pickFallbackBasemap(failedName);
  if (fallbackName) {
    if (!preferredBasemapBeforeFallback && !VWORLD_EXCLUSIVE_BASEMAPS.has(failedName)) {
      preferredBasemapBeforeFallback = failedName;
    }
    const fbLabel = BASEMAP_LABELS[fallbackName] || fallbackName;
    statusState.basemapNotice = `${label} ${cause === 'timeout' ? '지연' : '오류'}→${fbLabel}`;
    statusState.basemapDetail = `${label} ${causeLabel}로 ${fbLabel} 지도로 자동 전환됨`;
    statusState.basemapFailedName = failedName;
    statusState.showRetry = true;
    if (statusState.tone === 'normal') statusState.tone = 'degraded';
    switchBasemap(fallbackName, { isFallback: true });
    renderStatus();
  } else {
    statusState.basemapNotice = '배경 타일 로드 실패';
    statusState.basemapDetail = `${label} ${causeLabel} (네트워크 확인 후 재시도)`;
    statusState.basemapFailedName = failedName;
    statusState.showRetry = true;
    statusState.tone = 'error';
    renderStatus();
  }
}

function restackMapLayers() {
  if (!map) return;
  Object.values(wmsLayers).forEach(tl => {
    if (tl && map.hasLayer(tl)) tl.bringToFront();
  });
  if (cadastralLayer && map.hasLayer(cadastralLayer)) {
    cadastralLayer.bringToFront();
  }
  Object.values(polygonsById).forEach(({ polygon, label }) => {
    if (polygon && map.hasLayer(polygon)) polygon.bringToFront();
    if (label && map.hasLayer(label)) label.setZIndexOffset(1000);
  });
}

function switchBasemap(name, opts = {}) {
  const { isFallback = false, forceRetry = false } = opts;
  if (!map) return false;
  if (VWORLD_EXCLUSIVE_BASEMAPS.has(name) && !vworldStatus.available) {
    return false;
  }
  const next = baseLayers[name];
  if (!next) return false;
  if (next === currentBaseLayer && !forceRetry) return true;

  clearBasemapTimer();
  const sameLayer = next === currentBaseLayer;

  if (!isFallback) {
    failedBasemaps.delete(name);
    preferredBasemapBeforeFallback = null;
    if (statusState.basemapFailedName) {
      statusState.basemapNotice = '';
      statusState.basemapDetail = '';
      statusState.basemapFailedName = null;
      if (vworldStatus.available) statusState.tone = 'normal';
    }
  }

  basemapMonitor = {
    sessionId: ++basemapSessionCounter,
    name,
    started: 0,
    loaded: 0,
    errored: 0,
    failedOver: false,
    timeoutId: null,
  };

  if (sameLayer) {
    if (typeof next.redraw === 'function') {
      next.redraw();
    } else if (typeof next.eachLayer === 'function') {
      next.eachLayer(l => { if (typeof l.redraw === 'function') l.redraw(); });
    }
  } else {
    if (currentBaseLayer && map.hasLayer(currentBaseLayer)) {
      map.removeLayer(currentBaseLayer);
    }
    currentBaseLayer = next;
    currentBaseLayerName = name;
    currentBaseLayer.addTo(map);
  }

  restackMapLayers();

  document.querySelectorAll('.basemap-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.basemap === name);
  });
  renderStatus();
  return true;
}

// ==================== 지도 조작 & 안전한 fitBounds ====================
function safeProgrammaticFitBounds(bounds, options) {
  if (!map || !bounds || !bounds.isValid || !bounds.isValid()) return;
  isProgrammaticMove = true;
  const reset = () => { isProgrammaticMove = false; };
  try {
    map.once('moveend', reset);
    map.fitBounds(bounds, options);
  } finally {
    setTimeout(reset, 450);
  }
}

function mergeBounds(boundsList) {
  let merged = null;
  for (const b of boundsList) {
    if (!b || !b.isValid || !b.isValid()) continue;
    merged = merged ? merged.extend(b) : L.latLngBounds(b.getSouthWest(), b.getNorthEast());
  }
  return merged;
}

// ==================== 지도 초기화 ====================
function startMap() {
  // 여주시 북내면 상교리 대략 중심 (필지 로드 시 사용자 조작 전이면 자동 fitBounds)
  map = L.map('map', {
    center: window.TwinlandSites?.yeoju.center ?? [37.40528, 127.64989],
    zoom: 15,
    zoomControl: true,
  });
  window.LeafletMap = map;

  // 사용자 직접 패닝/줌 감지 → 이후 지연 로드되는 필지/마커가 화면을 되돌리지 않게 보호
  map.on('dragstart', () => { userHasInteractedWithMap = true; });
  map.on('zoomstart', () => { if (!isProgrammaticMove) userHasInteractedWithMap = true; });
  map.on('movestart', () => { if (!isProgrammaticMove) userHasInteractedWithMap = true; });

  // 2D/3D 토글
  const btn2d = document.getElementById('mode-2d');
  const btn3d = document.getElementById('mode-3d');
  btn2d?.addEventListener('click', () => {
    if (!window.CesiumApp) return;
    window.CesiumApp.hide();
    btn2d.classList.add('active');
    btn3d?.classList.remove('active');
  });
  btn3d?.addEventListener('click', async () => {
    if (!window.CesiumApp) return;
    btn3d.disabled = true;
    btn3d.textContent = '3D 로딩...';
    try {
      await window.CesiumApp.show();
      if (!document.body.classList.contains('mode-3d')) return;
      btn3d.classList.add('active');
      btn2d?.classList.remove('active');
    } catch (e) {
      console.error('3D 전환 실패:', e);
      alert('3D 로드 실패: ' + e.message);
    } finally {
      btn3d.disabled = false;
      btn3d.textContent = '3D';
    }
  });

  // 베이스 레이어
  // 1) Esri World Imagery — 기본 초기 항공 지도 (VWorld 라벨 미부착, 무인증 즉시 렌더)
  const esriImagery = L.tileLayer(
    'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    {
      maxZoom: 19,
      maxNativeZoom: 18,
      attribution: 'Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community',
    }
  );
  // 2) 공식 OpenStreetMap — Esri 실패 시 자동 폴백 + 직접 선택 가능
  const osm = L.tileLayer(
    'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    {
      maxZoom: 19,
      maxNativeZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }
  );
  // OpenTopoMap has contour coverage here where the former Esri layer returned gray placeholders.
  const topo = L.tileLayer(
    'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png',
    {
      maxZoom: 19, maxNativeZoom: 17,
      attribution: 'Map data &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors, SRTM | <a href="https://opentopomap.org">OpenTopoMap</a> (<a href="https://creativecommons.org/licenses/by-sa/3.0/">CC BY-SA</a>)',
    }
  );
  // 4) VWorld 위성 + 하이브리드 (동일 출처 무자격 프록시)
  const satellite = L.tileLayer(
    '/api/vworld/wmts/Satellite/{z}/{y}/{x}.jpeg',
    { maxZoom: 19, maxNativeZoom: 19, attribution: '&copy; VWorld' }
  );
  const satelliteHybrid = L.tileLayer(
    '/api/vworld/wmts/Hybrid/{z}/{y}/{x}.png',
    { maxZoom: 19, maxNativeZoom: 19 }
  );
  satelliteHybrid.on('tileerror', () => {
    if (!satelliteHybrid._erroredOnce) {
      satelliteHybrid._erroredOnce = true;
      console.warn('[basemap] VWorld Hybrid 라벨 타일 응답 없음');
    }
  });
  // 5) VWorld 일반지도 (동일 출처 무자격 프록시)
  const base = L.tileLayer(
    '/api/vworld/wmts/Base/{z}/{y}/{x}.png',
    { maxZoom: 19, maxNativeZoom: 19, attribution: '&copy; VWorld' }
  );

  baseLayers = {
    esri: esriImagery,
    osm,
    terrain: topo,
    satellite: L.layerGroup([satellite, satelliteHybrid]),
    base,
  };
  basePrimaryTileLayers = {
    esri: esriImagery,
    osm,
    terrain: topo,
    satellite,
    base,
  };

  Object.entries(basePrimaryTileLayers).forEach(([name, tl]) => {
    attachBasemapHealthListeners(name, tl);
  });

  // 초기 기본 베이스맵: Esri 항공 (상태 점검을 기다리지 않고 즉시 렌더)
  switchBasemap('esri');

  // 지적편집도 overlay (동일 출처 무자격 프록시 — VWorld 정상 확인 후 부착)
  cadastralLayer = L.tileLayer.wms('/api/vworld/wms', {
    layers: 'lp_pa_cbnd_bubun',
    format: 'image/png',
    transparent: true,
    version: '1.3.0',
    maxZoom: 19,
  });
  cadastralLayer.on('tileerror', () => {
    if (!cadastralLayer._erroredOnce) {
      cadastralLayer._erroredOnce = true;
      console.warn('[WMS] 지적편집도 타일 응답 없음');
    }
  });

  // 베이스맵 전환 버튼 (이미 실패한 레이어 재클릭 시 수동 재시도)
  document.querySelectorAll('.basemap-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.basemap;
      if (!target || btn.disabled) return;
      const retry = target === currentBaseLayerName && failedBasemaps.has(target);
      switchBasemap(target, { forceRetry: retry });
    });
  });

  const cadastralCb = document.getElementById('toggle-cadastral');
  cadastralCb?.addEventListener('change', (e) => {
    if (!vworldStatus.available) {
      e.target.checked = false;
      return;
    }
    if (e.target.checked) {
      cadastralLayer.addTo(map);
      restackMapLayers();
    } else if (map.hasLayer(cadastralLayer)) {
      map.removeLayer(cadastralLayer);
    }
  });

  const labelsCb = document.getElementById('toggle-labels');
  labelsCb?.addEventListener('change', (e) => {
    Object.values(polygonsById).forEach(({ label, parcel }) => {
      if (!label) return;
      if (e.target.checked && isParcelVisibleByFilter(parcel)) label.addTo(map);
      else if (map.hasLayer(label)) map.removeLayer(label);
    });
    if (window.CesiumApp && window.CesiumApp.toggleLabels) {
      window.CesiumApp.toggleLabels(e.target.checked);
    }
  });

  // 인접 부지·GIS 탭·WMS·필지 스타일·산림 POI 컨트롤 즉시 부착
  setupAdjacentLayers();
  setupGisTabs();
  setupWMSLayers();
  setupLeafletParcelStyleControls();
  setupMountainPoiToggle();

  // 비동기로 VWorld 상태 확인 후 필지 로드 (기본 타일 렌더 차단 없음)
  recheckAndRetry({ userInitiated: false });
}

// ==================== 연결 재확인 + 재시도 ====================
async function recheckAndRetry(opts = {}) {
  const { userInitiated = false } = opts;
  if (isRechecking) return;
  isRechecking = true;

  const resetBtn = document.getElementById('reset-key');
  if (resetBtn) resetBtn.disabled = true;

  // 사용자가 수동 재시도한 경우, 이전 실패/폴백 베이스맵이 있을 때만 타일도 재시도
  if (userInitiated) {
    const hadBasemapIssue = failedBasemaps.size > 0 || Boolean(preferredBasemapBeforeFallback) || Boolean(statusState.basemapNotice);
    const targetBm = preferredBasemapBeforeFallback || currentBaseLayerName || 'esri';
    failedBasemaps.clear();
    preferredBasemapBeforeFallback = null;
    if (hadBasemapIssue && !VWORLD_EXCLUSIVE_BASEMAPS.has(targetBm)) {
      switchBasemap(targetBm, { forceRetry: true });
    }
  }

  const total = (window.PARCELS || []).length;
  updateProgress(0, Math.max(total, 1), 'VWorld 서비스 상태 확인 중...', {
    tone: 'normal',
    showRetry: false,
  });

  try {
    const status = await checkVWorldStatus(VWORLD_STATUS_TIMEOUT_MS);
    applyVWorldAvailability(status);
    await loadAllParcels({
      vworldAvailable: status.available,
      vworldReason: status.reason,
      userInitiated,
    });
  } finally {
    isRechecking = false;
    if (resetBtn) resetBtn.disabled = false;
    renderStatus();
  }
}

// ==================== GIS 오버레이 탭 ====================
// VWorld WMS 레이어 ID 매핑. 출처: VWorld 오픈API 문서 + KLIS 데이터셋 카탈로그.
// (β) 로 표기된 것은 레이어 ID 가 서버에서 응답 없을 수 있어 사용자 검증 필요.
const WMS_LAYER_CONFIG = {
  // 🏞 토지용도
  uq161:    { layer: 'lt_c_uq161',    label: '용도지역' },
  uq162:    { layer: 'lt_c_uq162',    label: '용도지구' },
  uq163:    { layer: 'lt_c_uq163',    label: '도시계획시설' },
  landuse:  { layer: 'lt_c_landuse',  label: '토지이용현황' },
  // ⛰ 경사·환경
  slope:    { layer: 'lt_c_damden',   label: '경사도' },
  eco:      { layer: 'lt_c_ecoltm',   label: '생태자연도' },
  kemp:     { layer: 'lt_c_kemp',     label: '국토환경성평가' },
  // 🚧 규제
  ud801:    { layer: 'lt_c_ud801',    label: '개발제한구역' },
  waprl:    { layer: 'lt_c_waprl',    label: '상수원보호구역' },
  wkmstrm:  { layer: 'lt_c_wkmstrm',  label: '수변구역' },
  asetl:    { layer: 'lt_c_asetl',    label: '군사시설보호구역' },
  ascult:   { layer: 'lt_c_ascult',   label: '문화재보호구역' },
  // 🛣 교통
  'road-net': { layer: 'lt_l_moctlink', label: '도로망' },
  'rail-net': { layer: 'lt_l_rwrlline', label: '철도망' },
  // 🌲 산림 — VWorld 카탈로그에 존재하는 산림청 관련 레이어 후보
  'forest-stand': { layer: 'lt_c_forest',    label: '임상도' },
  'forest-soil':  { layer: 'lt_c_umsatang',  label: '산림입지토양도' },
  'forest-class': { layer: 'lt_c_umhilmos',  label: '산지구분도' },
  'landslide':    { layer: 'lt_c_axisalko',  label: '산사태위험지도' },
  'eco-nature':   { layer: 'lt_c_uu401',     label: '자연환경보전지역' },
};

// ==================== 2D (Leaflet) 필지 스타일 ====================
// cesium-app.js 와 `twinland_style` localStorage 키를 공유한다. 양 모듈이
// 같은 DOM 입력에 각자 리스너를 달고 각자 레이어에 반영.
const PARCEL_STYLE_KEY = 'twinland_style';
const LEAFLET_STYLE_DEFAULTS = {
  alpha: 0.35,          // fillOpacity
  outlineWidth: 2.5,    // weight
  fill: true,
  outline: true,
  colors: { ...(window.CATEGORY_COLORS || {}) },
  uniform: false,
  uniformColor: '#9c27b0',
};
function loadLeafletParcelStyle() {
  try {
    const raw = localStorage.getItem(PARCEL_STYLE_KEY);
    const s = raw ? JSON.parse(raw) : {};
    const merged = { ...LEAFLET_STYLE_DEFAULTS, ...s };
    merged.colors = { ...LEAFLET_STYLE_DEFAULTS.colors, ...(s.colors || {}) };
    if (typeof merged.uniform !== 'boolean') merged.uniform = false;
    if (!merged.uniformColor) merged.uniformColor = LEAFLET_STYLE_DEFAULTS.uniformColor;
    return merged;
  } catch { return { ...LEAFLET_STYLE_DEFAULTS }; }
}
const leafletParcelStyle = loadLeafletParcelStyle();

function saveLeafletParcelStyle() {
  let existing = {};
  try { existing = JSON.parse(localStorage.getItem(PARCEL_STYLE_KEY) || '{}'); } catch {}
  const merged = { ...existing, ...leafletParcelStyle };
  merged.colors = { ...(existing.colors || {}), ...leafletParcelStyle.colors };
  try { localStorage.setItem(PARCEL_STYLE_KEY, JSON.stringify(merged)); } catch {}
}

function parcelColorFor(parcel) {
  if (leafletParcelStyle.uniform) return leafletParcelStyle.uniformColor || '#9c27b0';
  return leafletParcelStyle.colors[parcel.category] || '#9e9e9e';
}

function applyLeafletParcelStyle() {
  Object.values(polygonsById).forEach(({ polygon, parcel }) => {
    if (!polygon || !parcel) return;
    const base = parcelColorFor(parcel);
    polygon.setStyle({
      color: base,
      fillColor: base,
      fillOpacity: leafletParcelStyle.fill ? leafletParcelStyle.alpha : 0,
      opacity: leafletParcelStyle.outline ? 0.95 : 0,
      weight: leafletParcelStyle.outline ? leafletParcelStyle.outlineWidth : 0,
    });
  });
}

function setupLeafletParcelStyleControls() {
  const alphaEl = document.getElementById('style-alpha');
  const alphaLbl = document.getElementById('style-alpha-val');
  if (alphaEl) {
    alphaEl.value = leafletParcelStyle.alpha;
    if (alphaLbl) alphaLbl.textContent = `${Math.round(leafletParcelStyle.alpha * 100)}%`;
    alphaEl.addEventListener('input', (e) => {
      leafletParcelStyle.alpha = parseFloat(e.target.value);
      if (alphaLbl) alphaLbl.textContent = `${Math.round(leafletParcelStyle.alpha * 100)}%`;
      applyLeafletParcelStyle(); saveLeafletParcelStyle();
    });
  }
  const owEl = document.getElementById('style-outline-width');
  const owLbl = document.getElementById('style-outline-width-val');
  if (owEl) {
    owEl.value = leafletParcelStyle.outlineWidth;
    if (owLbl) owLbl.textContent = `${leafletParcelStyle.outlineWidth}px`;
    owEl.addEventListener('input', (e) => {
      leafletParcelStyle.outlineWidth = parseFloat(e.target.value);
      if (owLbl) owLbl.textContent = `${leafletParcelStyle.outlineWidth}px`;
      applyLeafletParcelStyle(); saveLeafletParcelStyle();
    });
  }
  const fillEl = document.getElementById('style-fill');
  if (fillEl) {
    fillEl.checked = leafletParcelStyle.fill;
    fillEl.addEventListener('change', (e) => {
      leafletParcelStyle.fill = e.target.checked;
      applyLeafletParcelStyle(); saveLeafletParcelStyle();
    });
  }
  const outEl = document.getElementById('style-outline');
  if (outEl) {
    outEl.checked = leafletParcelStyle.outline;
    outEl.addEventListener('change', (e) => {
      leafletParcelStyle.outline = e.target.checked;
      applyLeafletParcelStyle(); saveLeafletParcelStyle();
    });
  }
  ['전', '답', '임', '임야', '대'].forEach(cat => {
    const el = document.getElementById(`style-color-${cat}`);
    if (!el) return;
    el.value = leafletParcelStyle.colors[cat] || '#9e9e9e';
    el.addEventListener('input', (e) => {
      leafletParcelStyle.colors[cat] = e.target.value;
      if (!leafletParcelStyle.uniform) applyLeafletParcelStyle();
      saveLeafletParcelStyle();
    });
  });
  const uEl = document.getElementById('style-uniform');
  const ucEl = document.getElementById('style-uniform-color');
  if (uEl) {
    uEl.checked = !!leafletParcelStyle.uniform;
    uEl.addEventListener('change', (e) => {
      leafletParcelStyle.uniform = e.target.checked;
      applyLeafletParcelStyle(); saveLeafletParcelStyle();
      if (window.CesiumApp?.applyStyle) {
        window.CesiumApp.applyStyle({ uniform: leafletParcelStyle.uniform, uniformColor: leafletParcelStyle.uniformColor });
      }
    });
  }
  if (ucEl) {
    ucEl.value = leafletParcelStyle.uniformColor;
    ucEl.addEventListener('input', (e) => {
      leafletParcelStyle.uniformColor = e.target.value;
      if (leafletParcelStyle.uniform) applyLeafletParcelStyle();
      saveLeafletParcelStyle();
      if (window.CesiumApp?.applyStyle) {
        window.CesiumApp.applyStyle({ uniformColor: leafletParcelStyle.uniformColor });
      }
    });
  }
}

// ==================== Mountain POI 지도 오버레이 ====================
let _mountainPoiLayerGroup = null;
let _mountainPoiCache = null;

const POI_CATEGORY_COLOR = {
  '이정표': '#ffd54f', '안내판': '#81c784', '갈림길': '#ffb74d',
  '정상': '#e57373', '봉우리': '#ba68c8', '화장실': '#4fc3f7',
  '쉼터': '#aed581', '주차장': '#90caf9', '야영지': '#a5d6a7',
  '전망대': '#ff8a65', '대피소': '#f06292', '수원': '#4dd0e1',
  '약수': '#64b5f6', '능선지점': '#dce775', '기타': '#b0bec5',
};

async function loadMountainPoi() {
  if (_mountainPoiCache) return _mountainPoiCache;
  const items = [];
  Object.values(polygonsById).forEach(entry => {
    const f = entry?.polygon?.feature;
    if (f && f.geometry) items.push(f.geometry);
  });
  if (items.length === 0) return null;
  try {
    const r = await fetch('/api/forest/nearby-poi', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ parcels: items, radius_m: 5000, limit: 2000 }),
    });
    if (!r.ok) return null;
    _mountainPoiCache = await r.json();
    return _mountainPoiCache;
  } catch { return null; }
}

function renderMountainPoi(data) {
  if (!data || !data.points) return;
  _mountainPoiLayerGroup = L.layerGroup();
  data.points.forEach(p => {
    const color = POI_CATEGORY_COLOR[p.category] || '#b0bec5';
    const marker = L.circleMarker([p.lat, p.lng], {
      radius: 5,
      color: '#222',
      weight: 1,
      fillColor: color,
      fillOpacity: 0.85,
    });
    marker.bindPopup(
      `<div class="popup-title">🥾 ${escapeHtml(p.name || '등산 지점')}</div>` +
      `<div class="popup-row"><strong>분류</strong><span>${escapeHtml(p.category || '-')}</span></div>` +
      `<div class="popup-row"><strong>상세</strong><span>${escapeHtml(p.detail || '-')}</span></div>` +
      `<div class="popup-row"><strong>거리</strong><span>${Math.round(p.distance_m)}m</span></div>`
    );
    marker.addTo(_mountainPoiLayerGroup);
  });
  _mountainPoiLayerGroup.addTo(map);
}

function setupMountainPoiToggle() {
  const cb = document.getElementById('toggle-mountain-poi');
  if (!cb) return;
  cb.addEventListener('change', async () => {
    if (cb.checked) {
      cb.disabled = true;
      try {
        const data = await loadMountainPoi();
        if (!data || !data.total) {
          alert('주변 POI 데이터가 없습니다. (산림청 등산로 포인트 적재 필요)');
          cb.checked = false;
          return;
        }
        renderMountainPoi(data);
      } finally {
        cb.disabled = false;
      }
    } else if (_mountainPoiLayerGroup) {
      map.removeLayer(_mountainPoiLayerGroup);
      _mountainPoiLayerGroup = null;
    }
  });
}

function setupGisTabs() {
  const buttons = document.querySelectorAll('.tab-button');
  const panels  = document.querySelectorAll('.tab-panel');
  buttons.forEach(btn => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.tab;
      buttons.forEach(b => b.classList.toggle('active', b === btn));
      panels.forEach(p => p.classList.toggle('active', p.id === `tab-${target}`));
    });
  });
}

function setupWMSLayers() {
  document.querySelectorAll('.wms-toggle').forEach(cb => {
    cb.addEventListener('change', () => toggleWMSLayer(cb.value, cb.checked, cb));
  });
}

function toggleWMSLayer(key, enabled, cb) {
  const cfg = WMS_LAYER_CONFIG[key];
  if (!cfg || !map) return;
  if (enabled) {
    if (!vworldStatus.available) {
      if (cb) cb.checked = false;
      return;
    }
    if (!wmsLayers[key]) {
      const tl = L.tileLayer.wms('/api/vworld/wms', {
        layers: cfg.layer,
        format: 'image/png',
        transparent: true,
        version: '1.3.0',
        maxZoom: 19,
        opacity: 0.75,
      });
      tl.on('tileerror', () => {
        if (!tl._erroredOnce) {
          tl._erroredOnce = true;
          console.warn(`[WMS] ${cfg.label} (${cfg.layer}) 타일 응답 없음 — VWorld 에서 제공 안할 수 있음`);
        }
      });
      wmsLayers[key] = tl;
    }
    wmsLayers[key].addTo(map);
    restackMapLayers();
  } else {
    if (wmsLayers[key] && map.hasLayer(wmsLayers[key])) {
      map.removeLayer(wmsLayers[key]);
    }
  }
}

// ==================== 인접 부지 오버레이 ====================
// 연속지적도(LP_PA_CBND_BUBUN)는 지목 속성 미노출.
// → BBOX 로 전체 PNU 가져와 VWorld NED getLandCharacteristics 로 ladUseSittnNm(토지이용상황) 보강.
const ADJ_LAYER_CONFIG = {
  road:     { label: '도로',           color: '#ff5722', fillOpacity: 0.45, matchAny: ['도로', '국도', '지방도', '고속도'] },
  ditch:    { label: '구거',           color: '#00e5ff', fillOpacity: 0.40, matchAny: ['구거'] },
  river:    { label: '하천·제방·유지', color: '#2196f3', fillOpacity: 0.40, matchAny: ['하천', '제방', '유지'] },
  public:   { label: '국공유지',       color: '#ffc107', fillOpacity: 0.40, matchAny: null, note: 'ownership' },
  military: { label: '군유지',         color: '#ff1744', fillOpacity: 0.45, matchAny: null, note: 'ownership' },
};

// 사용자 커스터마이즈 — localStorage 에 영속
const ADJ_STYLE_STORAGE_KEY = 'twinland_adj_layer_styles_v1';
function loadAdjStyles() {
  try {
    const raw = localStorage.getItem(ADJ_STYLE_STORAGE_KEY);
    const saved = raw ? JSON.parse(raw) : {};
    Object.keys(ADJ_LAYER_CONFIG).forEach(type => {
      const s = saved[type];
      if (!s) return;
      if (typeof s.color === 'string') ADJ_LAYER_CONFIG[type].color = s.color;
      if (typeof s.fillOpacity === 'number') ADJ_LAYER_CONFIG[type].fillOpacity = s.fillOpacity;
    });
  } catch (e) { console.warn('[adj-style] load 실패:', e.message); }
}
function saveAdjStyles() {
  const out = {};
  Object.entries(ADJ_LAYER_CONFIG).forEach(([type, cfg]) => {
    out[type] = { color: cfg.color, fillOpacity: cfg.fillOpacity };
  });
  try { localStorage.setItem(ADJ_STYLE_STORAGE_KEY, JSON.stringify(out)); }
  catch (e) { console.warn('[adj-style] save 실패:', e.message); }
}
loadAdjStyles();

// 지목 코드 (KLIS 표준, 28종)
const JIMOK_CODE_ROAD = new Set(['14', '도']);
const ADJACENCY_MAX_METERS = 15;

const adjacentLayerGroups = {}; // type -> L.LayerGroup
window.adjacentLayerGroups = adjacentLayerGroups;
let _adjBBoxCached = null;
let _targetVertexSetsCache = null;

function getTargetBBoxString() {
  if (_adjBBoxCached) return _adjBBoxCached;
  const polys = Object.values(polygonsById);
  if (polys.length === 0) return null;
  let bounds = polys[0].polygon.getBounds();
  polys.slice(1).forEach(({ polygon }) => { bounds = bounds.extend(polygon.getBounds()); });
  const pad = 0.003; // 약 300m
  const sw = bounds.getSouthWest(), ne = bounds.getNorthEast();
  _adjBBoxCached = `BOX(${sw.lng - pad},${sw.lat - pad},${ne.lng + pad},${ne.lat + pad})`;
  return _adjBBoxCached;
}

// BBOX 전체 필지 (캐시)
let _bboxParcelsCache = null;
async function loadBBoxParcels(bbox) {
  if (_bboxParcelsCache) return _bboxParcelsCache;
  const bboxCacheKey = `bbox:${bbox}`;
  const stored = cacheGet(bboxCacheKey);
  if (stored) {
    console.info(`[adjacent] BBOX 캐시 적중 (${stored.length}건)`);
    _bboxParcelsCache = stored;
    return stored;
  }
  console.info('[adjacent] BBOX WFS 쿼리', bbox);
  const feats = await wfsQuery({ geomFilter: bbox, size: '1000', crs: 'EPSG:4326' });
  console.info(`[adjacent] BBOX 응답 ${feats.length}건`);
  cacheSet(bboxCacheKey, feats);
  _bboxParcelsCache = feats;
  return feats;
}

// PNU 별 토지이용상황 (NED getLandCharacteristics) — 개별 캐시, 무자격 프록시
async function fetchLandCharacteristics(pnu) {
  if (!pnu) return null;
  const cached = cacheGet('char:' + pnu);
  if (cached !== null) return cached;
  const url = '/api/vworld/ned/getLandCharacteristics?' + new URLSearchParams({
    pnu, format: 'json', domain: window.location.hostname || 'localhost',
  });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), VWORLD_API_TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      if (res.status === 401 || res.status === 403 || res.status === 502 || res.status === 503 || res.status === 504) {
        const err = new Error(`HTTP ${res.status}`);
        err.vworldFatal = true;
        err.vworldReason = 'unavailable';
        throw err;
      }
      throw new Error(`HTTP ${res.status}`);
    }
    const data = await res.json();
    if (data && data.available === false) {
      const err = new Error(vworldReasonText(data.reason));
      err.vworldFatal = true;
      err.vworldReason = data.reason || 'unavailable';
      throw err;
    }
    const root = data?.landCharacteristicss || data?.response;
    const resultCode = root?.resultCode || data?.response?.status;
    if (resultCode && resultCode !== 'OK' && resultCode !== 'NORMAL_SERVICE') {
      const code = String(data?.response?.error?.code || resultCode).toUpperCase();
      if (code === 'EXPIRE_KEY' || code === 'INVALID_KEY' || code === 'MISSING_KEY') {
        const err = new Error(`${code}: ${data?.response?.error?.text || ''}`);
        err.vworldFatal = true;
        err.vworldReason = code === 'EXPIRE_KEY' ? 'expired' : (code === 'MISSING_KEY' ? 'missing' : 'invalid');
        throw err;
      }
      throw new Error(`${resultCode}: ${root?.resultMsg || ''}`);
    }
    const fields = root?.field || root?.fields?.field || [];
    const arr = Array.isArray(fields) ? fields : [fields];
    if (arr.length === 0) { cacheSet('char:' + pnu, { ladUseSittnNm: null }); return { ladUseSittnNm: null }; }
    arr.sort((a, b) => String(b.lastUpdtDt || '').localeCompare(String(a.lastUpdtDt || '')));
    const pick = arr[0];
    const result = {
      ladUseSittnNm: pick.ladUseSittnNm || pick.prposArea1Nm || null,
      raw: pick,
    };
    cacheSet('char:' + pnu, result);
    return result;
  } catch (e) {
    if (e?.vworldFatal) throw e;
    console.warn(`[adjacent] getLandCharacteristics 실패 pnu=${pnu}:`, e?.message || e);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// GeoJSON Feature 의 모든 외곽 꼭짓점을 L.LatLng 배열로
function featureVertices(feature) {
  const out = [];
  const g = feature && feature.geometry;
  if (!g) return out;
  const rings = g.type === 'Polygon' ? g.coordinates
              : g.type === 'MultiPolygon' ? g.coordinates.flat(1)
              : [];
  for (const ring of rings) {
    for (const c of ring) {
      out.push(L.latLng(c[1], c[0]));
    }
  }
  return out;
}

function getTargetVertexSets() {
  if (_targetVertexSetsCache) return _targetVertexSetsCache;
  const sets = [];
  Object.values(polygonsById).forEach(({ polygon }) => {
    const f = polygon && polygon.feature;
    if (!f) return;
    const verts = featureVertices(f);
    if (verts.length === 0) return;
    sets.push({ verts, bounds: L.latLngBounds(verts) });
  });
  _targetVertexSetsCache = sets;
  return sets;
}

function isAdjacentToTargets(candidateFeature, maxMeters = ADJACENCY_MAX_METERS) {
  const candVerts = featureVertices(candidateFeature);
  if (candVerts.length === 0) return false;
  const candBounds = L.latLngBounds(candVerts);
  const bufDeg = maxMeters / 111000;
  const targetSets = getTargetVertexSets();
  for (const { verts, bounds } of targetSets) {
    const expanded = L.latLngBounds(
      [bounds.getSouth() - bufDeg, bounds.getWest() - bufDeg],
      [bounds.getNorth() + bufDeg, bounds.getEast() + bufDeg]
    );
    if (!expanded.intersects(candBounds)) continue;
    for (let i = 0; i < candVerts.length; i++) {
      for (let j = 0; j < verts.length; j++) {
        if (candVerts[i].distanceTo(verts[j]) <= maxMeters) return true;
      }
    }
  }
  return false;
}

function detectRoadFromProps(props) {
  if (!props) return false;
  const jibun = String(props.jibun || '');
  const suffixMatch = jibun.match(/([가-힣]+)$/);
  if (suffixMatch) {
    const suf = suffixMatch[1];
    if (suf === '도' || suf === '도로') return true;
  }
  const codeLike = String(
    props.jimok || props.JIMOK ||
    props.gosamjijok || props.GOSAMJIJOK ||
    props.jimokCd || props.jimok_cd ||
    props.jimok_nm || props.jimokNm || ''
  );
  if (!codeLike) return false;
  if (JIMOK_CODE_ROAD.has(codeLike)) return true;
  if (codeLike === '도로') return true;
  return false;
}

let _roadViewSync = null;  // 도로 오버레이 화면추적 moveend 핸들러

function getViewBBoxString() {
  if (!map || !map.getBounds) return null;
  const b = map.getBounds();
  return `BOX(${b.getWest()},${b.getSouth()},${b.getEast()},${b.getNorth()})`;
}

async function loadRoadAdjacentByCadastral(cfg) {
  if (!vworldStatus.available) return;
  const bbox = getViewBBoxString() || getTargetBBoxString();
  if (!bbox) { alert('지도 준비 후 다시 시도해주세요'); return; }
  updateProgress(0, 1, `${cfg.label}: 화면 범위 필지 수집 중...`);
  const parcels = await wfsQuery({ geomFilter: bbox, size: '1000', crs: 'EPSG:4326' });

  const targetPnus = new Set();
  Object.values(polygonsById).forEach(({ polygon }) => {
    const f = polygon && polygon.feature;
    if (f && f.properties && f.properties.pnu) targetPnus.add(f.properties.pnu);
  });

  updateProgress(0, 1, `${cfg.label}: 인접도 계산 중... (${parcels.length}필지)`);

  const adjacentCandidates = parcels.filter(f => {
    if (!f.properties || !f.properties.pnu) return false;
    return !targetPnus.has(f.properties.pnu);
  });
  console.info(`[road-adj] BBOX ${parcels.length} → 후보 ${adjacentCandidates.length}건`);

  const propMatched = adjacentCandidates.filter(f => detectRoadFromProps(f.properties));
  console.info(`[road-adj] 속성 기반 매칭 ${propMatched.length}건`);

  let matched = propMatched;

  if (matched.length === 0 && adjacentCandidates.length > 0 && adjacentCandidates.length <= 80) {
    console.info('[road-adj] 속성 매칭 0건 → 후보 NED 조회로 폴백(≤80건)');
    const concurrency = 4;
    const q = [...adjacentCandidates];
    let done = 0;
    let fatalError = null;
    const fallbackMatched = [];
    async function worker() {
      while (q.length && !fatalError) {
        const f = q.shift();
        if (!f) break;
        const pnu = f.properties.pnu;
        try {
          const info = await fetchLandCharacteristics(pnu);
          const name = info?.ladUseSittnNm || '';
          if (name && cfg.matchAny.some(kw => name.includes(kw))) {
            f.properties._ladUseSittnNm = name;
            fallbackMatched.push(f);
          }
        } catch (err) {
          if (err?.vworldFatal) { fatalError = err; break; }
        }
        done++;
        if (done % 5 === 0 || done === adjacentCandidates.length) {
          updateProgress(done, adjacentCandidates.length,
            `${cfg.label}: NED 폴백 ${done}/${adjacentCandidates.length} (매칭 ${fallbackMatched.length})`);
        }
      }
    }
    await Promise.all(Array.from({ length: concurrency }, worker));
    if (fatalError) throw fatalError;
    matched = fallbackMatched;
  }

  if (matched.length === 0) {
    if (parcels.length > 0) {
      console.info('[road-adj] 진단용 BBOX 샘플 속성:', parcels.slice(0, 3).map(f => f.properties));
    }
    updateProgress(1, 1, `${cfg.label}: 인접 도로 없음`);
    alert(`${cfg.label}: 인접 ${adjacentCandidates.length}필지 중 "도" 지번 매칭 0건.\n` +
          `속성 필드 확인이 필요하면 DevTools 콘솔에 샘플이 출력되어 있습니다.`);
    return;
  }

  renderAdjacentLayer('road', matched, cfg);
  const capNote = parcels.length >= 1000 ? ' (화면이 넓어 일부 누락 가능 — 줌인 권장)' : '';
  updateProgress(1, 1, `${cfg.label}: ${matched.length}건 표시${capNote}`);

  if (!_roadViewSync) {
    let _t = null;
    _roadViewSync = () => {
      clearTimeout(_t);
      _t = setTimeout(() => {
        if (adjacentLayerGroups['road'] && vworldStatus.available) {
          loadRoadAdjacentByCadastral(cfg).catch(err => {
            console.warn('[adjacent] 도로 화면 추적 조회 실패:', err?.message || err);
          });
        }
      }, 600);
    };
    map.on('moveend', _roadViewSync);
  }
}

async function loadAdjacentLayer(type) {
  const cfg = ADJ_LAYER_CONFIG[type];
  if (!cfg) return;
  if (!vworldStatus.available) {
    const cb = document.querySelector(`.layer-toggle[value="${type}"]`);
    if (cb) cb.checked = false;
    return;
  }
  const bbox = getTargetBBoxString();
  if (!bbox) {
    alert('필지 로드 완료 후 다시 시도해주세요');
    const cb = document.querySelector(`.layer-toggle[value="${type}"]`);
    if (cb) cb.checked = false;
    return;
  }

  if (type === 'road') {
    try { await loadRoadAdjacentByCadastral(cfg); }
    catch (e) {
      console.error('[adjacent] 도로 로드 실패:', e);
      if (e?.vworldFatal) {
        applyVWorldAvailability({ available: false, reason: e.vworldReason || 'unavailable' });
        updateProgress(1, 1, `${vworldReasonText(e.vworldReason)} · ${cfg.label} 조회 중단`, { tone: 'degraded', showRetry: true });
      } else {
        alert(`${cfg.label} 로드 실패: ${e.message}`);
      }
      const cb = document.querySelector(`.layer-toggle[value="${type}"]`);
      if (cb) cb.checked = false;
    }
    return;
  }

  if (!cfg.matchAny) {
    alert(
      `${cfg.label} 레이어는 VWorld 공개 API 에서 소유구분 속성 미제공으로\n` +
      `현재 표시가 불가합니다.\n\n추후 KAIS/등기 연계 후 복구 예정.`
    );
    const cb = document.querySelector(`.layer-toggle[value="${type}"]`);
    if (cb) cb.checked = false;
    return;
  }

  try {
    updateProgress(0, 1, `${cfg.label}: BBOX 필지 수집 중...`);
    const parcels = await loadBBoxParcels(bbox);

    const targetPnus = new Set();
    Object.values(polygonsById).forEach(({ polygon }) => {
      const f = polygon.feature;
      if (f && f.properties && f.properties.pnu) targetPnus.add(f.properties.pnu);
    });
    const candidates = parcels.filter(f => !targetPnus.has(f.properties?.pnu) && f.properties?.pnu);

    const matched = [];
    let done = 0;
    let fatalError = null;
    const concurrency = 4;
    const q = [...candidates];
    async function worker() {
      while (q.length && !fatalError) {
        const f = q.shift();
        if (!f) break;
        const pnu = f.properties.pnu;
        try {
          const info = await fetchLandCharacteristics(pnu);
          const name = info?.ladUseSittnNm || '';
          if (name && cfg.matchAny.some(kw => name.includes(kw))) {
            f.properties._ladUseSittnNm = name;
            matched.push(f);
          }
        } catch (err) {
          if (err?.vworldFatal) { fatalError = err; break; }
        }
        done++;
        if (done % 10 === 0 || done === candidates.length) {
          updateProgress(done, Math.max(candidates.length, 1), `${cfg.label}: ${done}/${candidates.length} 조회 (매칭 ${matched.length})`);
        }
      }
    }
    await Promise.all(Array.from({ length: concurrency }, worker));
    if (fatalError) throw fatalError;

    if (matched.length === 0) {
      updateProgress(1, 1, `${cfg.label}: 매칭 필지 없음`);
      alert(`${cfg.label}: BBOX ${candidates.length}필지 조회했으나 매칭 0건.\n(키워드: ${cfg.matchAny.join(', ')})`);
      return;
    }
    renderAdjacentLayer(type, matched, cfg);
    updateProgress(1, 1, `${cfg.label}: ${matched.length}건 표시`);
  } catch (e) {
    console.error(`[adjacent] ${cfg.label} 로드 실패:`, e);
    if (e?.vworldFatal) {
      applyVWorldAvailability({ available: false, reason: e.vworldReason || 'unavailable' });
      updateProgress(1, 1, `${vworldReasonText(e.vworldReason)} · ${cfg.label} 조회 중단`, { tone: 'degraded', showRetry: true });
    } else {
      alert(`${cfg.label} 로드 실패: ${e.message}`);
    }
    const cb = document.querySelector(`.layer-toggle[value="${type}"]`);
    if (cb) cb.checked = false;
  }
}

function styleForAdjLayer(type) {
  const cfg = ADJ_LAYER_CONFIG[type];
  return {
    color: cfg.color,
    weight: 1.5,
    opacity: 0.9,
    fillColor: cfg.color,
    fillOpacity: typeof cfg.fillOpacity === 'number' ? cfg.fillOpacity : 0.4,
    dashArray: type === 'road' ? '4,3' : null,
  };
}

const adjacentFeaturesByType = {};
window.adjacentFeaturesByType = adjacentFeaturesByType;

function renderAdjacentLayer(type, features, cfg) {
  if (adjacentLayerGroups[type]) { map.removeLayer(adjacentLayerGroups[type]); delete adjacentLayerGroups[type]; }
  const group = L.layerGroup();
  const style = styleForAdjLayer(type);
  features.forEach(f => {
    const layer = L.geoJSON(f, { style });
    const p = f.properties || {};
    layer.bindPopup(
      `<div class="popup-title">${escapeHtml(cfg.label)}</div>` +
      `<div class="popup-row"><strong>지번</strong><span>${escapeHtml(p.jibun || '-')}</span></div>` +
      `<div class="popup-row"><strong>이용상황</strong><span>${escapeHtml(p._ladUseSittnNm || '-')}</span></div>` +
      (p.pnu ? `<div class="popup-row"><strong>PNU</strong><span style="font-family:monospace;font-size:11px">${escapeHtml(p.pnu)}</span></div>` : '')
    );
    layer.addTo(group);
  });
  group.addTo(map);
  restackMapLayers();
  adjacentLayerGroups[type] = group;
  adjacentFeaturesByType[type] = features;
  updateLegendAdjVisibility();
  if (window.CesiumApp?.setAdjacentLayer) {
    window.CesiumApp.setAdjacentLayer(type, features, ADJ_LAYER_CONFIG[type]);
  }
}

function reapplyAdjLayerStyle(type) {
  const group = adjacentLayerGroups[type];
  const style = styleForAdjLayer(type);
  if (group) {
    group.eachLayer(sub => {
      if (typeof sub.setStyle === 'function') sub.setStyle(style);
      else if (sub.eachLayer) sub.eachLayer(inner => inner.setStyle && inner.setStyle(style));
    });
  }
  if (window.CesiumApp?.restyleAdjacentLayer) {
    window.CesiumApp.restyleAdjacentLayer(type, ADJ_LAYER_CONFIG[type]);
  }
}

function syncAdjSwatches(type) {
  const cfg = ADJ_LAYER_CONFIG[type];
  document.querySelectorAll(`.layer-swatch[data-type="${type}"], .legend-color[data-type="${type}"]`).forEach(el => {
    el.style.background = cfg.color;
  });
}

function updateLegendAdjVisibility() {
  document.querySelectorAll('.legend-adj').forEach(el => {
    const type = el.dataset.type;
    const active = Boolean(adjacentLayerGroups[type]);
    if (active) el.removeAttribute('hidden');
    else el.setAttribute('hidden', '');
  });
}

function setupAdjacentStyleControls() {
  Object.keys(ADJ_LAYER_CONFIG).forEach(type => {
    const cfg = ADJ_LAYER_CONFIG[type];
    const colorEl = document.querySelector(`.adj-color[data-type="${type}"]`);
    const alphaEl = document.querySelector(`.adj-alpha[data-type="${type}"]`);
    if (colorEl) {
      colorEl.value = cfg.color;
      colorEl.addEventListener('input', (e) => {
        cfg.color = e.target.value;
        syncAdjSwatches(type);
        reapplyAdjLayerStyle(type);
        saveAdjStyles();
      });
    }
    if (alphaEl) {
      alphaEl.value = String(Math.round((cfg.fillOpacity ?? 0.4) * 100));
      alphaEl.addEventListener('input', (e) => {
        cfg.fillOpacity = Math.max(0, Math.min(1, parseInt(e.target.value, 10) / 100));
        reapplyAdjLayerStyle(type);
        saveAdjStyles();
      });
    }
    syncAdjSwatches(type);
  });
  updateLegendAdjVisibility();
}

function removeAdjacentLayer(type) {
  const g = adjacentLayerGroups[type];
  if (g && map) {
    map.removeLayer(g);
    delete adjacentLayerGroups[type];
  }
  delete adjacentFeaturesByType[type];
  if (type === 'road' && _roadViewSync && map) { map.off('moveend', _roadViewSync); _roadViewSync = null; }
  updateLegendAdjVisibility();
  if (window.CesiumApp?.clearAdjacentLayer) {
    window.CesiumApp.clearAdjacentLayer(type);
  }
}

function setupAdjacentLayers() {
  setupAdjacentStyleControls();
  document.querySelectorAll('.layer-toggle').forEach(cb => {
    cb.addEventListener('change', async () => {
      const type = cb.value;
      if (cb.checked) {
        cb.disabled = true;
        try { await loadAdjacentLayer(type); }
        finally { cb.disabled = !vworldStatus.available; }
      } else {
        removeAdjacentLayer(type);
      }
    });
  });
}

// ==================== 필지 목록 (사이드바) ====================
function buildParcelList() {
  const container = document.getElementById('parcel-list');
  if (!container) return;
  container.innerHTML = '';
  const parcels = window.PARCELS || [];
  parcels.forEach(p => {
    const areaM2 = Number(p.area_m2) || 0;
    const areaPyeong = p.area_pyeong != null ? (Number(p.area_pyeong) || 0) : Math.round(areaM2 * 0.3025);
    const item = document.createElement('div');
    item.className = 'parcel-item';
    item.dataset.no = p.no;
    item.innerHTML = `
      <span class="parcel-no">${escapeHtml(p.no)}</span>
      <span class="parcel-lot">${escapeHtml(p.location || '')} ${escapeHtml(p.lot || '')}</span>
      <span class="parcel-meta">${areaPyeong.toLocaleString()}평</span>
    `;
    item.addEventListener('click', () => {
      const entry = polygonsById[p.no];
      if (entry && entry.polygon && map) {
        userHasInteractedWithMap = true;
        safeProgrammaticFitBounds(entry.polygon.getBounds(), { maxZoom: 18, padding: [40, 40] });
        if (map.hasLayer(entry.polygon)) {
          entry.polygon.openPopup();
        }
        document.querySelectorAll('.parcel-item').forEach(el => el.classList.remove('active'));
        item.classList.add('active');
      }
    });
    container.appendChild(item);
  });
}

function markParcelStatus(no, status) {
  const el = document.querySelector(`.parcel-item[data-no="${no}"]`);
  if (!el) return;
  el.classList.toggle('failed', status === 'failed');
  el.classList.toggle('parcel-reference', status === 'fallback');
  el.style.order = status === 'failed' ? '1' : '0';
  if (status === 'fallback') {
    el.dataset.source = 'fallback';
    el.title = '보관 지도에서 판독한 위치 추정선 · 측량용 사용 불가';
  } else if (status === 'cache') {
    el.dataset.source = 'cache';
    el.title = vworldStatus.available ? '' : '로컬 캐시 경계';
  } else if (status === 'failed') {
    el.dataset.source = 'none';
    el.title = !vworldStatus.available
      ? `${vworldReasonText(vworldStatus.reason)} — 경계 없음`
      : '경계 조회 실패';
  } else {
    el.dataset.source = 'live';
    el.title = '';
  }
}

// ==================== 사이드바 섹션 접기/펴기 ====================
function setupCollapsibles() {
  const COLLAPSE_KEY = 'twinland_collapsed_sections';
  let collapsed = {};
  try { collapsed = JSON.parse(localStorage.getItem(COLLAPSE_KEY) || '{}'); } catch (e) {}

  const toggles = [
    ...document.querySelectorAll('.sidebar-section > h3'),
    ...document.querySelectorAll('.filter-group > strong'),
  ];
  toggles.forEach((title) => {
    const parent = title.parentElement;
    const id = (title.textContent || '').replace(/\s+/g, ' ').trim();
    if (collapsed[id]) parent.classList.add('collapsed');
    title.addEventListener('click', () => {
      parent.classList.toggle('collapsed');
      collapsed[id] = parent.classList.contains('collapsed');
      try { localStorage.setItem(COLLAPSE_KEY, JSON.stringify(collapsed)); } catch {}
    });
  });
}

// ==================== 필터 ====================
function isParcelVisibleByFilter(parcel) {
  if (!parcel) return true;
  const catEls = document.querySelectorAll('.filter-category');
  const ownerEls = document.querySelectorAll('.filter-owner');
  const activeCats = Array.from(catEls).filter(el => el.checked).map(el => el.value);
  const activeOwners = Array.from(ownerEls).filter(el => el.checked).map(el => el.value);
  const catOk = catEls.length === 0 || !parcel.category || activeCats.includes(parcel.category);
  const ownerOk = ownerEls.length === 0 || !parcel.owner || activeOwners.includes(parcel.owner);
  return catOk && ownerOk;
}

function applyParcelFilters() {
  if (!map) return;
  const labelsChecked = Boolean(document.getElementById('toggle-labels')?.checked);
  Object.values(polygonsById).forEach(({ polygon, label, parcel }) => {
    const visible = isParcelVisibleByFilter(parcel);
    if (visible) {
      if (polygon && !map.hasLayer(polygon)) polygon.addTo(map);
      if (label) {
        if (labelsChecked && !map.hasLayer(label)) label.addTo(map);
        else if (!labelsChecked && map.hasLayer(label)) map.removeLayer(label);
      }
    } else {
      if (polygon && map.hasLayer(polygon)) map.removeLayer(polygon);
      if (label && map.hasLayer(label)) map.removeLayer(label);
    }
  });
}

function setupFilters() {
  const parcels = window.PARCELS || [];
  const cats = [...new Set(parcels.map(p => p.category).filter(Boolean))];
  const owners = [...new Set(parcels.map(p => p.owner).filter(Boolean))];

  const catContainer = document.getElementById('filter-categories');
  const ownerContainer = document.getElementById('filter-owners');
  if (catContainer) {
    catContainer.innerHTML = cats.map(c =>
      `<label><input type="checkbox" class="filter-category" value="${escapeHtml(c)}" checked /> ${escapeHtml(c)}</label>`
    ).join('');
  }
  if (ownerContainer) {
    ownerContainer.innerHTML = owners.map(o =>
      `<label><input type="checkbox" class="filter-owner" value="${escapeHtml(o)}" checked /> ${escapeHtml(o)}</label>`
    ).join('');
  }

  document.querySelectorAll('.filter-category, .filter-owner').forEach(el => {
    el.addEventListener('change', applyParcelFilters);
  });
}

// ==================== localStorage 캐시 & 유효성 검증 ====================
const CACHE_PREFIX = 'vw_v1:';
function cacheGet(key) {
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + key);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}
function cacheSet(key, value) {
  try {
    localStorage.setItem(CACHE_PREFIX + key, JSON.stringify(value));
  } catch (e) {
    console.warn('[cache] localStorage 저장 실패 (쿼터 초과 가능):', e.message);
  }
}
window.clearVWorldCache = function() {
  let n = 0;
  for (let i = localStorage.length - 1; i >= 0; i--) {
    const k = localStorage.key(i);
    if (k && k.startsWith(CACHE_PREFIX)) { localStorage.removeItem(k); n++; }
  }
  console.info(`[cache] ${n}건 삭제. 새로고침(F5)하세요.`);
  return n;
};

function isValidGeoJsonFeature(feat) {
  if (!feat || typeof feat !== 'object') return false;
  const g = feat.geometry;
  if (!g || typeof g !== 'object') return false;
  if (g.type !== 'Polygon' && g.type !== 'MultiPolygon') return false;
  if (!Array.isArray(g.coordinates) || g.coordinates.length === 0) return false;
  return true;
}

function isValidGeocode(geo) {
  return Boolean(
    geo &&
    typeof geo === 'object' &&
    Number.isFinite(Number(geo.lng)) &&
    Number.isFinite(Number(geo.lat))
  );
}

function getCachedParcelPolygon(parcel) {
  const address = typeof window.buildAddress === 'function' ? window.buildAddress(parcel) : '';
  const cachedGeo = address ? cacheGet('geo:' + address) : null;
  if (isValidGeocode(cachedGeo) && cachedGeo.pnu) {
    const byPnu = cacheGet('poly:' + cachedGeo.pnu);
    if (isValidGeoJsonFeature(byPnu)) return byPnu;
  }
  if (address) {
    const byAddr = cacheGet('poly:' + address);
    if (isValidGeoJsonFeature(byAddr)) return byAddr;
  }
  return null;
}

function getFallbackParcelFeature(parcel) {
  if (!window.TwinlandFallback || typeof window.TwinlandFallback.get !== 'function') {
    return null;
  }
  try {
    const feat = window.TwinlandFallback.get(parcel);
    return isValidGeoJsonFeature(feat) ? feat : null;
  } catch (e) {
    console.warn('[fallback] TwinlandFallback.get 오류:', e?.message || e);
    return null;
  }
}

// ==================== VWorld API 호출 (무자격 동일 출처 프록시) ====================
function createVWorldError(message, opts = {}) {
  const err = new Error(message);
  if (opts.fatal) err.vworldFatal = true;
  if (opts.reason) err.vworldReason = opts.reason;
  if (opts.suspectKey) err.vworldSuspectKey = true;
  return err;
}

function classifyVWorldErrorCode(code, text = '') {
  const c = String(code || '').toUpperCase();
  const t = String(text || '');
  if (c === 'EXPIRE_KEY' || t.includes('만료')) return { fatal: true, reason: 'expired' };
  if (c === 'MISSING_KEY' || t.includes('미설정')) return { fatal: true, reason: 'missing' };
  if (c === 'INVALID_KEY' || c === 'AUTH_ERROR' || c === 'DOMAIN_ERROR') return { fatal: true, reason: 'invalid' };
  if (c === 'SERVICE_UNAVAILABLE') return { fatal: true, reason: 'unavailable' };
  if (c === 'INCORRECT_KEY') return { fatal: false, suspectKey: true, reason: 'invalid' };
  return { fatal: false };
}

async function fetchWithRetry(url, opts = {}) {
  const { retries = 1, delay = 500, signal = null } = opts;
  let lastErr;

  for (let i = 0; i <= retries; i++) {
    if (signal?.aborted) throw createVWorldError('요청 취소됨');
    const reqController = new AbortController();
    const timer = setTimeout(() => reqController.abort(), VWORLD_API_TIMEOUT_MS);
    const onOuterAbort = () => reqController.abort();
    signal?.addEventListener('abort', onOuterAbort, { once: true });

    try {
      const res = await fetch(url, { signal: reqController.signal });
      if (!res.ok) {
        let body = null;
        try { body = await res.json(); } catch {}
        if (res.status === 401 || res.status === 403 || res.status === 502 || res.status === 503 || res.status === 504) {
          const reason = body?.reason || (res.status === 401 || res.status === 403 ? 'invalid' : 'unavailable');
          throw createVWorldError(body?.detail || `HTTP ${res.status}`, { fatal: true, reason });
        }
        throw createVWorldError(`HTTP ${res.status}`);
      }

      const data = await res.json();
      if (data && data.available === false) {
        throw createVWorldError(vworldReasonText(data.reason), {
          fatal: true,
          reason: data.reason || 'unavailable',
        });
      }

      const status = data?.response?.status;
      if (status === 'OK') return data;
      if (status === 'NOT_FOUND') {
        throw createVWorldError('해당 지번 없음');
      }

      const err = data?.response?.error;
      if (err) {
        const cls = classifyVWorldErrorCode(err.code, err.text);
        const msg = `${err.code}: ${err.text || ''}`;
        if (cls.fatal) throw createVWorldError(msg, { fatal: true, reason: cls.reason });
        if (err.code === 'INCORRECT_KEY' || err.code === 'TIMEOUT') {
          lastErr = createVWorldError(msg, { suspectKey: cls.suspectKey, reason: cls.reason });
        } else {
          throw createVWorldError(msg);
        }
      } else {
        throw createVWorldError(status || 'VWorld 응답 오류');
      }
    } catch (e) {
      if (e?.vworldFatal) throw e;
      if (signal?.aborted) throw e;
      if (e?.name === 'AbortError') {
        lastErr = createVWorldError('요청 시간 초과', { reason: 'unavailable' });
      } else {
        lastErr = e;
      }
      // NOT_FOUND 등 비재시도 오류는 즉시 반환
      if (lastErr?.message === '해당 지번 없음') throw lastErr;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onOuterAbort);
    }

    if (i < retries) {
      await new Promise(r => setTimeout(r, delay * (i + 1)));
    }
  }
  throw lastErr;
}

async function geocodeParcel(parcel, signal) {
  const address = window.buildAddress(parcel);
  const cached = cacheGet('geo:' + address);
  if (isValidGeocode(cached)) {
    console.debug('[cache] geocode 적중:', address);
    return { lng: Number(cached.lng), lat: Number(cached.lat), pnu: cached.pnu || null };
  }
  const url = '/api/vworld/address?' + new URLSearchParams({
    service: 'address',
    request: 'getcoord',
    version: '2.0',
    crs: 'epsg:4326',
    address,
    type: 'PARCEL',
    format: 'json',
    errorformat: 'json',
  });
  const data = await fetchWithRetry(url, { signal });
  const pt = data?.response?.result?.point;
  if (!pt || !Number.isFinite(parseFloat(pt.x)) || !Number.isFinite(parseFloat(pt.y))) {
    throw new Error('좌표 응답 없음');
  }
  const pnu = data.response.refined?.structure?.level4LC || null;
  const result = { lng: parseFloat(pt.x), lat: parseFloat(pt.y), pnu };
  cacheSet('geo:' + address, result);
  return result;
}

async function wfsQuery(filterParams, signal) {
  const url = '/api/vworld/data?' + new URLSearchParams({
    service: 'data',
    request: 'GetFeature',
    data: 'LP_PA_CBND_BUBUN',
    ...filterParams,
    geometry: 'true',
    attribute: 'true',
    format: 'json',
    domain: window.location.hostname || 'localhost',
  });
  const data = await fetchWithRetry(url, { signal });
  const fc = data?.response?.result?.featureCollection;
  return (fc && Array.isArray(fc.features)) ? fc.features : [];
}

// 3단계 fallback: PNU → POINT → BBOX(근처 폴리곤 중 지번 번호 매칭)
async function fetchParcelPolygon(geocoded, parcel, signal) {
  const cacheKey = 'poly:' + (geocoded.pnu || window.buildAddress(parcel));
  const cached = cacheGet(cacheKey);
  if (isValidGeoJsonFeature(cached)) {
    console.debug('[cache] polygon 적중:', parcel.lot);
    return cached;
  }
  const feature = await _fetchParcelPolygonImpl(geocoded, parcel, signal);
  if (!isValidGeoJsonFeature(feature)) throw new Error('유효하지 않은 폴리곤');
  cacheSet(cacheKey, feature);
  return feature;
}

async function _fetchParcelPolygonImpl(geocoded, parcel, signal) {
  const { lng, lat, pnu } = geocoded;

  // 1차: PNU attrFilter
  if (pnu) {
    try {
      const feats = await wfsQuery({ attrFilter: `pnu:=:${pnu}`, size: '1' }, signal);
      if (feats.length > 0) return feats[0];
    } catch (e) {
      if (e?.vworldFatal) throw e;
    }
  }

  // 2차: POINT geomFilter
  try {
    const feats = await wfsQuery({ geomFilter: `POINT(${lng} ${lat})`, size: '1' }, signal);
    if (feats.length > 0) return feats[0];
  } catch (e) {
    if (e?.vworldFatal) throw e;
  }

  // 3차: BBOX geomFilter (약 30m 반경) + 지번번호 매칭
  const d = 0.0003;
  const bbox = `BOX(${lng - d},${lat - d},${lng + d},${lat + d})`;
  const feats = await wfsQuery({ geomFilter: bbox, size: '30' }, signal);
  if (feats.length === 0) throw new Error('폴리곤 없음');

  const lotStr = String(parcel.lot || '');
  const lotMatch = lotStr.match(/^(산)?(\d+)(?:-(\d+))?$/);
  if (lotMatch) {
    const [, san, jibun, bu] = lotMatch;
    const jibunNum = parseInt(jibun, 10);
    const buNum = bu ? parseInt(bu, 10) : 0;
    const isSan = san === '산';
    const match = feats.find(f => {
      const p = f.properties || {};
      return parseInt(p.jibun || 0, 10) === jibunNum
          && parseInt(p.bonbun || 0, 10) === jibunNum
          && parseInt(p.bubun || 0, 10) === buNum;
    });
    if (match) return match;
    const suffix = `${isSan ? '2' : '1'}${String(jibunNum).padStart(4, '0')}${String(buNum).padStart(4, '0')}`;
    const byPnu = feats.find(f => (f.properties?.pnu || '').endsWith(suffix));
    if (byPnu) return byPnu;
  }
  return feats[0];
}

// ==================== 전체 로드 ====================
async function loadAllParcels(opts = {}) {
  const { vworldAvailable = false, vworldReason = 'unavailable' } = opts;

  const runId = ++parcelLoadRunId;
  if (activeLoadAbortController) {
    activeLoadAbortController.abort();
  }
  activeLoadAbortController = new AbortController();
  const signal = activeLoadAbortController.signal;

  const parcels = window.PARCELS || [];
  const total = parcels.length;

  if (total === 0) {
    updateParcelCounter(0, 0);
    const msg = vworldAvailable
      ? '등록된 필지 없음'
      : `${vworldReasonText(vworldReason)} · 등록된 필지 없음`;
    updateProgress(1, 1, msg, {
      tone: vworldAvailable ? 'normal' : 'degraded',
      showRetry: !vworldAvailable,
    });
    return;
  }

  let done = 0;
  let success = 0;
  let liveCount = 0;
  let cacheCount = 0;
  let fallbackCount = 0;
  const allBounds = [];

  // VWorld 중단 시: API 폭격 없이 로컬 캐시 + TwinlandFallback 만 즉시 동기 로드
  if (!vworldAvailable) {
    for (const parcel of parcels) {
      if (runId !== parcelLoadRunId) return;
      const cachedFeat = getCachedParcelPolygon(parcel);
      if (cachedFeat) {
        if (renderParcel(parcel, cachedFeat, allBounds, { source: 'cache' })) {
          success++;
          cacheCount++;
        }
      } else {
        const fbFeat = getFallbackParcelFeature(parcel);
        if (fbFeat && renderParcel(parcel, fbFeat, allBounds, { source: 'fallback' })) {
          success++;
          fallbackCount++;
        } else {
          markParcelStatus(parcel.no, 'failed');
        }
      }
      done++;
    }

    finalizeParcelLoad({
      total,
      success,
      liveCount,
      cacheCount,
      fallbackCount,
      allBounds,
      vworldAvailable: false,
      vworldReason,
    });
    return;
  }

  // VWorld 가용 시: 캐시 우선 → 미적중 건만 제한 동시성으로 VWorld 조회 (치명 오류 시 즉시 차단)
  updateProgress(0, total, '필지 경계 로드 중...', { tone: 'normal', showRetry: false });

  let circuitTripped = false;
  let circuitReason = vworldReason;
  let consecutiveKeySuspects = 0;

  const queue = [...parcels];
  const concurrency = 2;

  async function worker() {
    while (queue.length > 0) {
      if (runId !== parcelLoadRunId) return;
      const parcel = queue.shift();
      if (!parcel) break;

      // 1) 기존 유효 로컬 캐시 적중 시 즉시 사용 (API 호출 0회)
      const cachedFeat = getCachedParcelPolygon(parcel);
      if (cachedFeat) {
        if (renderParcel(parcel, cachedFeat, allBounds, { source: 'cache' })) {
          success++;
          cacheCount++;
        }
        done++;
        updateParcelCounter(success, total);
        updateProgress(done, total, `로드 중 ${done}/${total} (표시 ${success})`);
        continue;
      }

      // 2) 서킷 브레이커 작동 후에는 추가 VWorld 호출 금지 → 참고 경계만 확인
      if (circuitTripped) {
        const fbFeat = getFallbackParcelFeature(parcel);
        if (fbFeat && renderParcel(parcel, fbFeat, allBounds, { source: 'fallback' })) {
          success++;
          fallbackCount++;
        } else {
          markParcelStatus(parcel.no, 'failed');
        }
        done++;
        continue;
      }

      // 3) 실시간 VWorld 지오코딩 + WFS 폴리곤 조회
      try {
        const pt = await geocodeParcel(parcel, signal);
        const feature = await fetchParcelPolygon(pt, parcel, signal);
        if (runId !== parcelLoadRunId) return;
        if (renderParcel(parcel, feature, allBounds, { source: 'live' })) {
          success++;
          liveCount++;
          consecutiveKeySuspects = 0;
        }
      } catch (e) {
        if (runId !== parcelLoadRunId) return;
        console.warn(`필지 ${parcel.no} (${parcel.lot}) 실패:`, e?.message || e);

        if (e?.vworldFatal) {
          circuitTripped = true;
          circuitReason = e.vworldReason || 'unavailable';
          activeLoadAbortController?.abort();
        } else if (e?.vworldSuspectKey) {
          consecutiveKeySuspects++;
          if (consecutiveKeySuspects >= 2) {
            circuitTripped = true;
            circuitReason = e.vworldReason || 'invalid';
            activeLoadAbortController?.abort();
          }
        }

        // 실시간 실패 시 오프라인 참고 경계가 있으면 표시 (가짜 도형 생성 금지)
        const fbFeat = getFallbackParcelFeature(parcel);
        if (fbFeat && renderParcel(parcel, fbFeat, allBounds, { source: 'fallback' })) {
          success++;
          fallbackCount++;
        } else {
          markParcelStatus(parcel.no, 'failed');
        }
      }

      done++;
      updateParcelCounter(success, total);
      if (!circuitTripped) {
        updateProgress(done, total, `로드 중 ${done}/${total} (표시 ${success})`);
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  if (runId !== parcelLoadRunId) return;

  if (circuitTripped) {
    applyVWorldAvailability({ available: false, reason: circuitReason });
  }

  finalizeParcelLoad({
    total,
    success,
    liveCount,
    cacheCount,
    fallbackCount,
    allBounds,
    vworldAvailable: !circuitTripped,
    vworldReason: circuitTripped ? circuitReason : 'ok',
  });
}

function finalizeParcelLoad({
  total,
  success,
  liveCount,
  cacheCount,
  fallbackCount,
  allBounds,
  vworldAvailable,
  vworldReason,
}) {
  updateParcelCounter(success, total);
  applyLeafletParcelStyle();
  applyParcelFilters();
  restackMapLayers();

  if (vworldAvailable) {
    const refSuffix = fallbackCount > 0 ? ` (참고 ${fallbackCount})` : '';
    const nextTone = statusState.tone === 'error'
      ? 'error'
      : (statusState.basemapNotice ? 'degraded' : 'normal');
    updateProgress(total, total, `완료: ${success}/${total}필지 표시됨${refSuffix}`, {
      tone: nextTone,
      showRetry: Boolean(statusState.basemapNotice),
    });
  } else {
    const reasonLabel = vworldReasonText(vworldReason);
    let summary;
    if (success > 0) {
      const refKind = fallbackCount > 0 && cacheCount === 0
        ? '참고 경계'
        : (cacheCount > 0 && fallbackCount === 0 ? '캐시 경계' : '참고·캐시 경계');
      summary = document.documentElement.lang === 'en' ? `Offline outlines · ${success}/${total}` : `${reasonLabel} · ${refKind.replace(' 경계', '')} ${success}/${total}`;
    } else {
      summary = `${reasonLabel} · 지적 경계 조회 불가`;
    }
    updateProgress(success > 0 ? success : 0, total, summary, {
      tone: statusState.tone === 'error' ? 'error' : 'degraded',
      showRetry: true,
      vworldDetail: `${reasonLabel} — VWorld 전용 레이어 비활성화됨`,
    });
  }

  // 사용자가 지도를 이미 이동/줌했으면 화면을 강제로 되돌리지 않음
  if (allBounds.length > 0 && !userHasInteractedWithMap && !hasAutoFittedInitial) {
    const merged = mergeBounds(allBounds);
    if (merged) {
      hasAutoFittedInitial = true;
      safeProgrammaticFitBounds(merged, { padding: [40, 40] });
    }
  }
}

// ==================== 렌더링 ====================
function renderParcel(parcel, feature, allBounds, opts = {}) {
  if (!map || !parcel || !isValidGeoJsonFeature(feature)) return false;
  const source = opts.source || 'live';

  // 재시도 시 중복 폴리곤/라벨 방지
  const prev = polygonsById[parcel.no];
  if (prev) {
    if (prev.polygon && map.hasLayer(prev.polygon)) map.removeLayer(prev.polygon);
    if (prev.label && map.hasLayer(prev.label)) map.removeLayer(prev.label);
  }

  // 3D 뷰에서도 재사용할 수 있게 Cesium 에 등록
  if (window.CesiumApp && typeof window.CesiumApp.register === 'function') {
    window.CesiumApp.register(parcel, feature);
  }

  const color = parcelColorFor(parcel);
  const geojson = L.geoJSON(feature, {
    style: {
      color,
      weight: leafletParcelStyle.outline ? leafletParcelStyle.outlineWidth : 0,
      opacity: leafletParcelStyle.outline ? 0.95 : 0,
      fillColor: color,
      fillOpacity: leafletParcelStyle.fill ? leafletParcelStyle.alpha : 0,
    },
  });

  const layers = geojson.getLayers();
  const polygon = layers[0];
  if (!polygon || typeof polygon.getBounds !== 'function') return false;
  if (!polygon.feature) polygon.feature = feature;

  polygon.bindPopup(buildPopup(parcel, feature, source));
  polygon.on('click', () => {
    document.querySelectorAll('.parcel-item').forEach(el => el.classList.remove('active'));
    const li = document.querySelector(`.parcel-item[data-no="${parcel.no}"]`);
    if (li) li.classList.add('active');
  });

  const visible = isParcelVisibleByFilter(parcel);
  if (visible) {
    polygon.addTo(map);
  }

  // 지번 라벨 (폴리곤 중심점)
  const bounds = polygon.getBounds();
  if (!bounds || !bounds.isValid()) return false;
  const center = bounds.getCenter();
  const label = L.marker(center, {
    icon: L.divIcon({
      className: source === 'fallback' ? 'parcel-label parcel-label-ref' : 'parcel-label',
      html: escapeHtml(parcel.lot || ''),
      iconSize: [60, 16],
      iconAnchor: [30, 8],
    }),
    interactive: false,
  });
  if (visible && document.getElementById('toggle-labels')?.checked) {
    label.addTo(map);
  }

  polygonsById[parcel.no] = { polygon, label, parcel, source };
  allBounds.push(bounds);

  const existingIdx = resolvedParcels.findIndex(p => p.no === parcel.no);
  if (existingIdx >= 0) resolvedParcels[existingIdx] = parcel;
  else resolvedParcels.push(parcel);

  markParcelStatus(parcel.no, source);
  _adjBBoxCached = null;
  _targetVertexSetsCache = null;
  return true;
}

function buildPopup(parcel, feature, source = 'live') {
  const props = feature.properties || {};
  const areaM2 = Number(parcel.area_m2) || 0;
  const areaPyeong = parcel.area_pyeong != null ? (Number(parcel.area_pyeong) || 0) : Math.round(areaM2 * 0.3025);
  const memoHtml = parcel.memo ? ` <small>(${escapeHtml(parcel.memo)})</small>` : '';

  let sourceRow = '';
  if (source === 'fallback') {
    sourceRow = '<div class="popup-row"><strong>출처</strong><span>보관 지도에서 판독한 위치 추정선 · 측량용 사용 불가</span></div>';
  } else if (source === 'cache' && !vworldStatus.available) {
    sourceRow = '<div class="popup-row"><strong>경계 출처</strong><span>로컬 캐시 경계 (오프라인)</span></div>';
  }

  return `
    <div class="popup-title">${escapeHtml(parcel.location || '')} ${escapeHtml(parcel.lot || '')}</div>
    <div class="popup-row"><strong>No.</strong><span>${escapeHtml(parcel.no)}</span></div>
    <div class="popup-row"><strong>지목</strong><span>${escapeHtml(parcel.category || '—')}</span></div>
    <div class="popup-row"><strong>면적</strong><span>${areaM2.toLocaleString()}㎡ (${areaPyeong.toLocaleString()}평)</span></div>
    <div class="popup-row"><strong>소유자</strong><span>${escapeHtml(parcel.owner || '—')}${memoHtml}</span></div>
    ${props.pnu ? `<div class="popup-row"><strong>PNU</strong><span style="font-family:monospace;font-size:11px">${escapeHtml(props.pnu)}</span></div>` : ''}
    ${sourceRow}
  `;
}

// 외부 점검·연동용 헬퍼
window.TwinlandMap = {
  switchBasemap,
  recheckAndRetry,
  getStatus: () => ({
    ...vworldStatus,
    basemap: currentBaseLayerName,
    failedBasemaps: Array.from(failedBasemaps),
    parcelCount: Object.keys(polygonsById).length,
  }),
};

// ==================== 시작 ====================
document.addEventListener('DOMContentLoaded', init);
