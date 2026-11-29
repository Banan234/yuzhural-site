import { analyticsPath, safeEventParams } from './analyticsEvents.js';
import { recordDiagnosticAction, clearDiagnosticActions } from './errorTracking.js';
// Файл инкапсулирует Яндекс.Метрику и превращает события в no-op без настроенного счётчика.

// Тонкая обёртка над Яндекс.Метрикой. Если переменная VITE_YANDEX_METRIKA_ID
// не задана — все вызовы превращаются в no-op и ничего не подгружается.
//
// Используем Метрику как простую event-шину для целей B2B-аналитики:
// quote-open, quote-submit, price-download, product-view, search-submit и т.п.
//
// Если в будущем добавится Google Analytics или собственный backend,
// достаточно расширить trackEvent / trackPageview здесь.

import {
  COOKIE_CONSENT_CHANGE_EVENT,
  COOKIE_CONSENT_COOKIE,
  hasAnalyticsConsent,
} from './cookieConsent';

const COUNTER_ID = import.meta.env.VITE_YANDEX_METRIKA_ID;
const MAX_PENDING_HITS = 50;
let isReady = false;
let initPromise = null;
const pendingHits = [];
let replayActive = false;
let replayPaused = false;
let metrikaBlocked = false;
const confirmedForms = new Set();
let previousPageview = null;
let consentListenerBound = false;

function isClient() {
  return typeof window !== 'undefined' && typeof document !== 'undefined';
}

function counterIdNumber() {
  const num = Number(COUNTER_ID);
  return Number.isFinite(num) && num > 0 ? num : null;
}

function clearYandexCookies() {
  if (!isClient()) return;
  try {
    const names = document.cookie
      .split(';')
      .map((part) => part.trim().split('=')[0])
      .filter((name) => /^_ym(?:_|$)/.test(name));
    for (const name of names) {
      document.cookie = `${name}=; Max-Age=0; Path=/; SameSite=Lax`;
    }
  } catch {
    // Consent revocation must not break the page if browser storage is blocked.
  }
}

function bindConsentListener() {
  if (!isClient() || consentListenerBound) return;
  consentListenerBound = true;
  const sync = (event) => {
    const allowed =
      event.type === 'storage'
        ? hasAnalyticsConsent()
        : event.detail?.analytics === true;
    if (allowed) {
      initAnalytics();
    } else {
      pendingHits.length = 0;
      clearDiagnosticActions();
      if (isReady && window.ym) {
        if (Array.isArray(window.ym.a)) window.ym.a.length = 0;
        try {
          window.ym(counterIdNumber(), 'destruct');
        } catch {
          // Continue revocation even if the tracker has become unavailable.
        }
      }
      replayActive = false;
      replayPaused = false;
      previousPageview = null;
      isReady = false;
      initPromise = null;
      clearYandexCookies();
    }
  };
  window.addEventListener(COOKIE_CONSENT_CHANGE_EVENT, sync);
  window.addEventListener('storage', (event) => {
    if (event.key === COOKIE_CONSENT_COOKIE) sync(event);
  });
}

function deferAfterBootstrap(callback) {
  const scheduleIdle =
    window.requestIdleCallback ||
    ((idleCallback) => window.setTimeout(idleCallback, 1200));
  const schedule = () => scheduleIdle(callback, { timeout: 3000 });

  if (document.readyState === 'complete') {
    window.setTimeout(schedule, 0);
    return;
  }

  window.addEventListener('load', schedule, { once: true });
}

function sendEvent(id, name, params) {
  if (!hasAnalyticsConsent() || !window.ym || !name) return;
  if (params) {
    window.ym(id, 'reachGoal', name, params);
  } else {
    window.ym(id, 'reachGoal', name);
  }
}

function sendPageview(id, url) {
  if (!hasAnalyticsConsent() || !window.ym) return;
  const target = analyticsPath(url || window.location.pathname);
  const externalReferrer = document.referrer && /^https?:/i.test(document.referrer)
    ? new URL(document.referrer).origin
    : '';
  const referer = previousPageview ? window.location.origin + previousPageview : externalReferrer;
  window.ym(id, 'hit', target, { referer, title: target });
  previousPageview = target;
}

function flushPendingHits(id) {
  while (pendingHits.length > 0) {
    const hit = pendingHits.shift();
    try {
      if (hit.type === 'event') {
        sendEvent(id, hit.name, hit.params);
      } else {
        sendPageview(id, hit.url);
      }
    } catch (error) {
      console.warn('analytics: pending hit failed', error);
    }
  }
}

function enqueueHit(hit) {
  if (pendingHits.length >= MAX_PENDING_HITS) {
    pendingHits.shift();
  }
  pendingHits.push(hit);
  initAnalytics();
}

function isAdminPage() {
  return /^\/admin(?:\/|$)/.test(window.location.pathname);
}

function canReplayPage() {
  return !replayPaused && import.meta.env.VITE_YANDEX_WEBVISOR === 'true' &&
    !/^\/(?:admin|cart|specification|internal)(?:\/|$)/.test(window.location.pathname) &&
    !window.location.search && !window.location.hash;
}

export function pauseReplayOnPrivateRoute() {
  if (!replayActive || canReplayPage()) return;
  try {
    if (Array.isArray(window.ym?.a)) window.ym.a.length = 0;
    window.ym?.(counterIdNumber(), 'destruct');
  } catch {
    // A tracker extension or blocked script must not interrupt navigation.
  }
  replayPaused = true;
  replayActive = false;
  isReady = false;
  initPromise = null;
  void initAnalytics();
}

export function initAnalytics() {
  if (!isClient() || isAdminPage() || metrikaBlocked) return Promise.resolve(false);
  bindConsentListener();
  if (!hasAnalyticsConsent()) return Promise.resolve(false);
  if (isReady) return Promise.resolve(true);
  if (initPromise) return initPromise;
  const id = counterIdNumber();
  if (!id) return Promise.resolve(false);

  initPromise = new Promise((resolve) => {
    deferAfterBootstrap(() => {
      if (isReady) {
        resolve(true);
        return;
      }
      if (!hasAnalyticsConsent() || isAdminPage()) {
        initPromise = null;
        resolve(false);
        return;
      }

      // Стандартный snippet от Яндекса, переписанный читаемо. Скрипт остаётся
      // async, а сама вставка откладывается до load/idle, чтобы не трогать LCP.
      /* eslint-disable */
      (function (m, e, t, r, i, k, a) {
        m[i] =
          m[i] ||
          function () {
            (m[i].a = m[i].a || []).push(arguments);
          };
        m[i].l = 1 * new Date();
        for (let j = 0; j < e.scripts.length; j++) {
          if (e.scripts[j].src === r) return;
        }
        k = e.createElement(t);
        a = e.getElementsByTagName(t)[0];
        k.async = 1;
        k.addEventListener('error', () => {
          metrikaBlocked = true;
          replayActive = false;
          pendingHits.length = 0;
          if (Array.isArray(window.ym?.a)) window.ym.a.length = 0;
        }, { once: true });
        k.src = r;
        a.parentNode.insertBefore(k, a);
      })(
        window,
        document,
        'script',
        'https://mc.yandex.ru/metrika/tag.js',
        'ym'
      );
      /* eslint-enable */

      try {
        replayActive = canReplayPage();
        window.ym(id, 'init', {
          clickmap: false,
          trackLinks: false,
          accurateTrackBounce: false,
          defer: true,
          webvisor: replayActive,
        });

        isReady = true;
        if (!previousPageview && !pendingHits.some(({ type }) => type === 'pageview')) {
          sendPageview(id);
        }
        flushPendingHits(id);
        resolve(true);
      } catch {
        isReady = false;
        replayActive = false;
        metrikaBlocked = true;
        pendingHits.length = 0;
        resolve(false);
      }
    });
  });

  return initPromise;
}

export function trackEvent(name, params) {
  if (!isClient() || isAdminPage()) return;
  bindConsentListener();
  if (!hasAnalyticsConsent()) return;
  params = safeEventParams(name, params);
  if (params === null) return;
  recordDiagnosticAction(name, params);
  const id = counterIdNumber();
  if (!id || metrikaBlocked) return;
  if (!isReady || !window.ym) {
    enqueueHit({ type: 'event', name, params });
    return;
  }
  try {
    sendEvent(id, name, params);
  } catch (error) {
    // Метрика никогда не должна валить приложение.
    console.warn('analytics: trackEvent failed', error);
  }
}

export function trackConfirmedForm(operation, count, requestId) {
  if (!hasAnalyticsConsent()) return;
  if (requestId) {
    if (confirmedForms.has(requestId)) return;
    confirmedForms.add(requestId);
    if (confirmedForms.size > 100) confirmedForms.delete(confirmedForms.values().next().value);
  }
  trackEvent('form-success', { operation, count });
}

export function trackPageview(url) {
  url = analyticsPath(url);
  if (!isClient() || isAdminPage()) return;
  bindConsentListener();
  if (!hasAnalyticsConsent()) return;
  const id = counterIdNumber();
  if (!id || metrikaBlocked) return;
  if (!isReady || !window.ym) {
    enqueueHit({ type: 'pageview', url });
    return;
  }
  try {
    sendPageview(id, url);
  } catch (error) {
    console.warn('analytics: trackPageview failed', error);
  }
}

export function isAnalyticsEnabled() {
  return Boolean(counterIdNumber()) && hasAnalyticsConsent();
}
