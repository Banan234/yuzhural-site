// Файл отправляет виртуальные pageview-события при переходах внутри SPA.

import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { isAnalyticsEnabled, pauseReplayOnPrivateRoute, trackEvent, trackPageview } from '../lib/analytics';

const formFields = Object.freeze({
  name: 'name',
  phone: 'phone',
  email: 'email',
  comment: 'comment',
  preferredChannel: 'contact-method',
  'home-contact-channel': 'contact-method',
  consent: 'consent',
  cutConfirmation: 'cut-confirmation',
});
const contactChoices = new Set(['phone', 'email', 'whatsapp', 'telegram']);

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
    const formProgress = new WeakMap();

    function recordFormInput(event) {
      const field = event.target;
      if (!field.matches?.('input:not([type="hidden"]), textarea, select')) return;
      if (field.closest('[aria-hidden="true"]')) return;
      const form = field.closest('form[data-analytics-form]');
      if (!form || !isAnalyticsEnabled()) return;
      const operation = form.dataset.analyticsForm;
      let progress = formProgress.get(form);
      if (progress?.operation !== operation) {
        progress = { operation, fields: new Set() };
        formProgress.set(form, progress);
        trackEvent('form-start', { operation });
      }

      const fieldKey = Object.hasOwn(formFields, field.name)
        ? formFields[field.name]
        : field.type === 'file' ? 'attachment' : null;
      if (!fieldKey) return;
      const choice = fieldKey === 'contact-method' && contactChoices.has(field.value)
        ? field.value
        : undefined;
      const progressKey = choice ? fieldKey + ':' + choice : fieldKey;
      if (progress.fields.has(progressKey)) return;
      progress.fields.add(progressKey);
      trackEvent('form-field', { operation, field: fieldKey, choice });
    }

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
    document.addEventListener('input', recordFormInput, true);
    return () => {
      document.removeEventListener('click', recordLink, true);
      document.removeEventListener('input', recordFormInput, true);
    };
  }, []);
}
