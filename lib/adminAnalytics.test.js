import { afterEach, expect, it, vi } from 'vitest';
import { createAnalyticsReport } from './adminAnalytics.js';

afterEach(() => vi.unstubAllGlobals());

it('keeps the OAuth token on the server and caches one report per period', async () => {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ totals: [12, 8, 2] }),
  });
  vi.stubGlobal('fetch', fetchMock);
  const read = createAnalyticsReport({
    VITE_YANDEX_METRIKA_ID: '123',
    METRIKA_REPORT_TOKEN: 'server-secret',
    METRIKA_REPORT_GOALS: '{"search-results":15,"search-empty":16}',
  });
  const [first, second] = await Promise.all([read(7), read(7)]);
  expect(first).toEqual(second);
  expect(first).toMatchObject({ status: 'ready', visits: 12, emptySearchShare: 0.25 });
  expect(JSON.stringify(first)).not.toContain('server-secret');
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(fetchMock.mock.calls[0][0].searchParams.get('metrics')).toContain('ym:s:goal16reaches');
  await read(30);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  await expect(read(90)).rejects.toMatchObject({ status: 400 });
});

it('distinguishes missing configuration, an outage and genuinely empty data', async () => {
  const env = { VITE_YANDEX_METRIKA_ID: '123', METRIKA_REPORT_TOKEN: 'token' };
  const fetchMock = vi.fn()
    .mockRejectedValueOnce(new Error('network offline'))
    .mockResolvedValueOnce({ ok: true, json: async () => ({ totals: [0] }) });
  vi.stubGlobal('fetch', fetchMock);
  expect(await createAnalyticsReport({})(7)).toMatchObject({ status: 'unconfigured' });
  const read = createAnalyticsReport(env);
  expect(await read(7)).toMatchObject({ status: 'unavailable' });
  expect(await read(30)).toMatchObject({ status: 'empty', visits: 0 });
});
