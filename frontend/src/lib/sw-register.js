/* Service Worker 등록 + 강제 update 핸들러.
 *
 * 사용:
 *   import { registerSW } from './lib/sw-register.js';
 *   registerSW({ onUpdate: () => toast('새 버전이 있어요'), autoReloadDelayMs: 3000 });
 *
 * 동작:
 *   - 페이지 로드 시 /sw.js 등록
 *   - 60초마다 reg.update() 호출 → 새 빌드 자동 감지
 *   - 기존 controller 가 있던 페이지의 업그레이드만 onUpdate 콜백 + 자동 reload (중복 방지)
 */

const UPDATE_CHECK_INTERVAL_MS = 60_000;

export function registerSW({ onUpdate = null, autoReloadDelayMs = 0 } = {}) {
  if (typeof window === 'undefined') return;
  if (!('serviceWorker' in navigator)) return;
  // file:// 등 비 HTTPS 환경 (localhost 제외) 에선 SW 등록 안 됨 — 브라우저가 알아서 처리

  const sw = navigator.serviceWorker;
  let hadController = Boolean(sw.controller);
  let ignoreInitialMessage = !hadController;
  let initialController = sw.controller || null;
  let updateNotified = false;

  const notifyUpdate = (payload) => {
    if (updateNotified) return;
    updateNotified = true;
    if (typeof onUpdate === 'function') {
      onUpdate(payload);
    }
    if (autoReloadDelayMs > 0) {
      setTimeout(() => window.location.reload(), autoReloadDelayMs);
    }
  };

  sw.addEventListener('controllerchange', () => {
    if (!hadController) {
      // 이전 controller 가 없던 첫 방문 페이지의 최초 활성화는 업그레이드로 취급하지 않음
      hadController = true;
      initialController = sw.controller || null;
      return;
    }
    // 최초 controller 이후 새로운 controller 로 교체된 경우 이후 NEW_VERSION 은 정상 처리
    ignoreInitialMessage = false;
    initialController = null;
  });

  window.addEventListener('load', async () => {
    try {
      const reg = await sw.register('/sw.js', { scope: '/' });
      console.info('[sw] registered:', reg.scope);

      // 주기적으로 새 빌드 확인
      setInterval(() => {
        reg.update().catch(() => {});
      }, UPDATE_CHECK_INTERVAL_MS);

      // 페이지가 다시 visible 될 때도 한번 더 확인
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') reg.update().catch(() => {});
      });

      // 새 SW 가 installed 되면 알림
      reg.addEventListener('updatefound', () => {
        const newWorker = reg.installing;
        if (!newWorker) return;
        newWorker.addEventListener('statechange', () => {
          if (
            newWorker.state === 'installed' &&
            sw.controller &&
            sw.controller !== newWorker
          ) {
            // 첫 SW 가 아니라 NEW 버전이 대기 중
            handleUpdate(reg, notifyUpdate);
          }
        });
      });
    } catch (e) {
      console.warn('[sw] register failed:', e);
    }
  });

  // 활성화된 SW 가 'NEW_VERSION' 메시지 보내면 알림 (안전망)
  sw.addEventListener('message', (event) => {
    if (event.data?.type !== 'NEW_VERSION') return;
    if (ignoreInitialMessage) {
      const source = event.source || sw.controller || null;
      const isLaterWorker = Boolean(
        initialController && source && source !== initialController
      );
      ignoreInitialMessage = false;
      if (!isLaterWorker) {
        return;
      }
    }
    if (updateNotified) return;
    console.info('[sw] NEW_VERSION received:', event.data.version);
    notifyUpdate({ version: event.data.version });
  });
}

function handleUpdate(reg, notifyUpdate) {
  notifyUpdate({ reg });
  const waitingWorker = reg.waiting;
  if (waitingWorker) waitingWorker.postMessage({ type: 'SKIP_WAITING' });
}
