// Файл отправляет виртуальные pageview-события при переходах внутри SPA.

import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { pauseReplayOnPrivateRoute, trackEvent, trackPageview } from '../lib/analytics';

// Шлёт виртуальный pageview в Метрику при каждом переходе по SPA-роутингу.
// Вызывается один раз — например, в MainLayout.
export function usePageviewTracking() {
  const location = useLocation();
  const previousUrlRef = useRef(null);

  useEffect(() => {
    pauseReplayOnPrivateRoute();
  }, [location.pathname, location.search, location.hash]);

  useEffect(() => {
    const url = location.pathname;
    if (previousUrlRef.current === url) return;
    previousUrlRef.current = url;
    trackPageview(url);
    if (/^\/cart\/?$/.test(url)) trackEvent('cart-open');
  }, [location.pathname]);

  useEffect(() => {
    function recordLink(event) {
      const link = event.target.closest?.('a[href]');
      if (!link) return;
      const { protocol, hostname, pathname, origin } = link;
      const contact = protocol === 'tel:' ? 'phone'
        : protocol === 'mailto:' ? 'email'
          : ['t.me', 'telegram.me'].includes(hostname) ? 'telegram'
            : ['wa.me', 'api.whatsapp.com'].includes(hostname) ? 'whatsapp'
              : null;
      if (contact) trackEvent('contact-click', { operation: contact });
      else if (/^(?:maps\.yandex\.|yandex\.(?:ru|com)$)/.test(hostname) &&
          (hostname.startsWith('maps.') || pathname.startsWith('/maps'))) {
        trackEvent('service-action', { operation: 'map-open' });
      } else if (origin === window.location.origin) {
        if (/^\/price(?:-buyer)?\.(?:xls|xlsx)$/.test(pathname)) {
          trackEvent('price-download', { source: 'header' });
        }
        if (pathname.startsWith('/catalog')) trackEvent('navigation-click', { operation: 'catalog' });
        else if (/^\/(?:services|calculator)(?:\/|$)/.test(pathname)) {
          trackEvent('navigation-click', { operation: 'service' });
        }
      }
    }
    document.addEventListener('click', recordLink, true);
    return () => document.removeEventListener('click', recordLink, true);
  }, []);
}
