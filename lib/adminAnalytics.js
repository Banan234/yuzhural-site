const REPORT_TTL_MS = 15 * 60 * 1000;
const DAYS = [7, 30];
const GOALS = [
  'product-view', 'cart-add', 'form-attempt', 'form-success',
  'search-results', 'search-empty',
];

export const analyticsDay = (value = new Date()) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Yekaterinburg',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(value);

function startDate(days) {
  const date = new Date(analyticsDay());
  date.setUTCDate(date.getUTCDate() - days + 1);
  return date.toISOString().slice(0, 10);
}

export function createAnalyticsReport(env, readFailures = () => null) {
  const cache = new Map();
  const counter = env.VITE_YANDEX_METRIKA_ID;
  const token = env.METRIKA_REPORT_TOKEN;
  let goalIds = {};
  try {
    goalIds = JSON.parse(env.METRIKA_REPORT_GOALS || '{}') || {};
  } catch {
    // Visits remain available independently of goal configuration.
  }

  async function fetchTotals(days) {
    const goals = GOALS.filter((goal) => /^\d+$/.test(String(goalIds[goal] ?? '')));
    const metrics = ['ym:s:visits', ...goals.map((goal) => `ym:s:goal${goalIds[goal]}reaches`)];
    const url = new URL('https://api-metrika.yandex.net/stat/v1/data');
    url.search = new URLSearchParams({
      ids: counter,
      date1: startDate(days),
      date2: analyticsDay(),
      metrics: metrics.join(','),
      accuracy: 'full',
    });
    try {
      const response = await fetch(url, {
        headers: { Authorization: `OAuth ${token}` },
        signal: AbortSignal.timeout(5000),
        redirect: 'error',
      });
      if (!response.ok) return { status: 'unavailable' };
      const { totals } = await response.json();
      if (!Array.isArray(totals) || totals.length !== metrics.length ||
          !totals.every(Number.isFinite)) return { status: 'unavailable' };

      const counts = Object.fromEntries(goals.map((goal, index) => [goal, totals[index + 1]]));
      const searches = counts['search-results'];
      return {
        status: totals[0] === 0 ? 'empty' : 'ready',
        updatedAt: new Date().toISOString(),
        visits: totals[0],
        counts,
        emptySearchShare: searches > 0 && Number.isFinite(counts['search-empty'])
          ? counts['search-empty'] / searches
          : null,
      };
    } catch {
      return { status: 'unavailable' };
    }
  }

  return async (days) => {
    if (!DAYS.includes(days)) throw Object.assign(new Error('Выберите 7 или 30 дней'), { status: 400 });
    const failures = await readFailures(startDate(days));
    const metrikaUrl = /^\d+$/.test(counter || '')
      ? `https://metrika.yandex.ru/dashboard?id=${counter}`
      : null;
    let sentryUrl = null;
    try {
      const url = new URL(env.ADMIN_SENTRY_URL);
      if (url.protocol === 'https:' && !url.username && !url.password) {
        url.search = '';
        url.hash = '';
        sentryUrl = url.href;
      }
    } catch {
      // The link is optional.
    }
    if (!metrikaUrl || !token) {
      return { status: 'unconfigured', failures, metrikaUrl, sentryUrl };
    }

    let entry = cache.get(days);
    if (!entry || entry.expiresAt <= Date.now()) {
      entry = { expiresAt: Infinity };
      entry.promise = fetchTotals(days).then((report) => {
        entry.expiresAt = Date.now() + (report.status === 'unavailable' ? 60_000 : REPORT_TTL_MS);
        return report;
      });
      cache.set(days, entry);
    }
    return { ...(await entry.promise), failures, metrikaUrl, sentryUrl };
  };
}
