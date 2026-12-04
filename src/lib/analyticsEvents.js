const fields = {
  'search-submit': ['source', 'length'],
  'search-empty': [],
  'search-results': ['outcome', 'count'],
  'catalog-filter': ['operation', 'outcome'],
  'catalog-load': ['outcome'],
  'catalog-sort': ['operation'],
  'catalog-view': ['operation'],
  'catalog-page': ['source', 'count'],
  'product-view': ['sku', 'category'],
  'product-variant': ['sku'],
  'cart-add': ['sku'],
  'cart-remove': ['sku'],
  'cart-quantity': ['sku'],
  'cart-open': [],
  'quote-open': ['source', 'kind'],
  'callback-open': ['source', 'kind'],
  'quote-submit': ['source', 'items', 'total', 'channel', 'hasEmail'],
  'callback-submit': ['source'],
  'lead-submit': ['source'],
  'lead-widget-open': ['source'],
  'lead-widget-submit': ['source', 'channel'],
  'form-start': ['operation'],
  'form-field': ['operation', 'field', 'choice'],
  'form-attempt': ['operation', 'count'],
  'form-success': ['operation', 'count'],
  'form-failure': ['operation', 'outcome', 'count'],
  'form-invalid': ['operation'],
  'price-download': ['source', 'items'],
  'navigation-click': ['operation'],
  'contact-click': ['operation'],
  'service-action': ['operation', 'outcome'],
};

export function safeEventParams(name, params = {}) {
  if (!Object.hasOwn(fields, name)) return null;
  return Object.fromEntries(
    fields[name].flatMap((key) => {
      const value = params?.[key];
      if (typeof value === 'boolean' || Number.isFinite(value)) return [[key, value]];
      if (typeof value === 'string' && /^[a-z0-9_-]{1,64}$/i.test(value)) {
        return [[key, value]];
      }
      return [];
    })
  );
}

export function analyticsPath(value) {
  const pathname = String(value || '/').split(/[?#]/, 1)[0];
  return /^\/(?:[a-z0-9_-]+\/?)*$/i.test(pathname) ? pathname : '/other';
}
