// Файл проверяет health-мониторинг, дедупликацию уведомлений и защищённые проверки.

import { describe, expect, it, vi } from 'vitest';
import {
  buildMonitorChecks,
  checkMonitorEndpoint,
  formatMonitorNotification,
  getMonitorConfig,
  runHealthMonitor,
  summarizeMonitorResults,
} from './monitorHealth.js';

function mockResponse(status, payload = {}) {
  return {
    status,
    text: async () => JSON.stringify(payload),
  };
}

function healthyFetch(url) {
  if (url.endsWith('/healthz'))
    return Promise.resolve(mockResponse(200, { text: 'ok\n' }));
  if (url.endsWith('/'))
    return Promise.resolve(mockResponse(200, { text: '<html></html>' }));
  if (url.endsWith('/sitemap.xml')) {
    return Promise.resolve(mockResponse(200, { text: '<urlset></urlset>' }));
  }
  if (url.endsWith('/api/health'))
    return Promise.resolve(mockResponse(200, { ok: true }));
  if (url.endsWith('/api/forms/health')) {
    return Promise.resolve(
      mockResponse(503, { ok: false, status: 'unavailable' })
    );
  }
  if (url.endsWith('/api/runtime'))
    return Promise.resolve(mockResponse(200, { ok: true }));
  return Promise.resolve(mockResponse(200, { ok: true, status: 'ready' }));
}

describe('monitor config', () => {
  it('строит базовые проверки и не включает приватные endpoints без токена', () => {
    const config = getMonitorConfig({
      env: { SITE_URL: 'https://example.test', MONITOR_CHECK_FORMS: 'false' },
      projectPath: '/tmp/project',
    });
    expect(config.baseUrl).toBe('https://example.test');
    expect(buildMonitorChecks(config).map((item) => item.key)).toEqual([
      'web',
      'homepage',
      'sitemap',
      'api',
    ]);
  });

  it('добавляет runtime/VK при наличии internal token', () => {
    const config = getMonitorConfig({
      env: {
        SITE_URL: 'https://example.test',
        INTERNAL_METRICS_TOKEN: 'secret',
        MONITOR_CHECK_FORMS: 'true',
        MONITOR_CHECK_VK: 'true',
      },
    });
    expect(buildMonitorChecks(config).map((item) => item.key)).toEqual([
      'web',
      'homepage',
      'sitemap',
      'api',
      'forms',
      'runtime',
      'vk',
    ]);
  });
});

describe('checkMonitorEndpoint', () => {
  it('принимает намеренно отключённые формы без тревоги', async () => {
    const result = await checkMonitorEndpoint(
      { key: 'forms', path: '/api/forms/health', kind: 'forms' },
      {
        baseUrl: 'https://example.test',
        timeoutMs: 1000,
        retries: 0,
        requireForms: false,
      },
      {
        fetchImpl: async () =>
          mockResponse(503, { ok: false, status: 'unavailable' }),
      }
    );
    expect(result.ok).toBe(true);
  });

  it('передаёт bearer token для runtime', async () => {
    const fetchImpl = vi.fn(async (_url, options) => {
      expect(options.headers.Authorization).toBe('Bearer secret');
      return mockResponse(200, { ok: true });
    });
    const result = await checkMonitorEndpoint(
      { key: 'runtime', path: '/api/runtime', kind: 'runtime' },
      {
        baseUrl: 'https://example.test',
        timeoutMs: 1000,
        retries: 0,
        internalToken: 'secret',
      },
      { fetchImpl }
    );
    expect(result.ok).toBe(true);
  });

  it('разрешает отключённый VK только при явном флаге', async () => {
    const result = await checkMonitorEndpoint(
      { key: 'vk', path: '/api/vk/health?refresh=1', kind: 'vk' },
      {
        baseUrl: 'https://example.test',
        timeoutMs: 1000,
        retries: 0,
        internalToken: 'secret',
        allowDisabledVk: true,
      },
      {
        fetchImpl: async () =>
          mockResponse(503, { ok: false, status: 'unavailable' }),
      }
    );
    expect(result.ok).toBe(true);
  });

  it('отличает настоящий healthz от HTML с HTTP 200', async () => {
    const result = await checkMonitorEndpoint(
      { key: 'web', path: '/healthz', kind: 'liveness' },
      { baseUrl: 'https://example.test', timeoutMs: 1000, retries: 0 },
      { fetchImpl: async () => mockResponse(200, { text: '<html></html>' }) }
    );
    expect(result.ok).toBe(false);
  });
});

describe('runHealthMonitor', () => {
  it('уведомляет только при переходе в down и при восстановлении', async () => {
    let state = {};
    const notify = vi.fn(async () => ({ ok: true }));
    const failingFetch = async (url) => {
      if (url.endsWith('/healthz')) return mockResponse(500);
      return healthyFetch(url);
    };

    const first = await runHealthMonitor({
      env: {
        MONITOR_BASE_URL: 'https://example.test',
        MONITOR_CHECK_FORMS: 'false',
        MONITOR_WEBHOOK_URL: 'https://hooks.example.test',
      },
      fetchImpl: failingFetch,
      readState: async () => state,
      writeState: async (_path, next) => {
        state = next;
      },
      notify,
      now: new Date('2026-09-08T00:00:00Z'),
    });
    expect(first.ok).toBe(false);
    expect(first.shouldNotify).toBe(true);
    expect(notify).toHaveBeenCalledTimes(1);

    const repeated = await runHealthMonitor({
      env: {
        MONITOR_BASE_URL: 'https://example.test',
        MONITOR_CHECK_FORMS: 'false',
        MONITOR_WEBHOOK_URL: 'https://hooks.example.test',
      },
      fetchImpl: failingFetch,
      readState: async () => state,
      writeState: async (_path, next) => {
        state = next;
      },
      notify,
    });
    expect(repeated.shouldNotify).toBe(false);
    expect(notify).toHaveBeenCalledTimes(1);

    const recovered = await runHealthMonitor({
      env: {
        MONITOR_BASE_URL: 'https://example.test',
        MONITOR_CHECK_FORMS: 'false',
        MONITOR_WEBHOOK_URL: 'https://hooks.example.test',
      },
      fetchImpl: healthyFetch,
      readState: async () => state,
      writeState: async (_path, next) => {
        state = next;
      },
      notify,
    });
    expect(recovered.ok).toBe(true);
    expect(recovered.shouldNotify).toBe(true);
    expect(notify).toHaveBeenCalledTimes(2);
  });
});

describe('monitor formatting', () => {
  it('формирует сообщение без секретов и с результатами проверок', () => {
    const message = formatMonitorNotification({
      status: 'down',
      results: [
        {
          key: 'web',
          ok: false,
          reason: 'таймаут',
          status: 0,
          durationMs: 100,
        },
      ],
      now: new Date('2026-09-08T00:00:00Z'),
    });
    expect(message).toContain('Сбой сайта');
    expect(message).toContain('web');
    expect(message).not.toContain('secret');
    expect(summarizeMonitorResults([{ ok: true, key: 'web' }])).toMatchObject({
      ok: true,
      failed: [],
    });
  });
});

describe('persistent notification incident state', () => {
  it('notifies one unchanged incident once, then recovery/new failure separately', async () => {
    const fs = await import('node:fs/promises');
    const os = await import('node:os');
    const path = await import('node:path');
    const root = await fs.mkdtemp(
      path.join(os.tmpdir(), 'monitor-transition-')
    );
    const notify = vi.fn(async () => ({ ok: true }));
    const env = {
      MONITOR_BASE_URL: 'https://example.test',
      MONITOR_CHECK_FORMS: 'false',
      MONITOR_WEBHOOK_URL: 'https://hooks.example.test',
      MONITOR_RETRIES: '0',
      MONITOR_STATE_FILE: 'monitor.json',
    };
    const down = async (url) =>
      url.endsWith('/api/health')
        ? mockResponse(503, { ok: false })
        : healthyFetch(url);
    const other = async (url) =>
      url.endsWith('/healthz') ? mockResponse(503, {}) : healthyFetch(url);
    const run = (fetchImpl) =>
      runHealthMonitor({ env, projectPath: root, fetchImpl, notify });
    try {
      for (let i = 0; i < 4; i++) await run(down);
      expect(notify).toHaveBeenCalledTimes(1);
      await run(healthyFetch);
      await run(healthyFetch);
      expect(notify).toHaveBeenCalledTimes(2);
      await run(down);
      expect(notify).toHaveBeenCalledTimes(3);
      await run(other);
      await run(other);
      expect(notify).toHaveBeenCalledTimes(4);
      expect(
        JSON.parse(await fs.readFile(path.join(root, 'monitor.json'), 'utf8'))
          .notified
      ).toBe(true);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });
  it('does not acknowledge failed delivery and retries both down and recovery', async () => {
    let state = {};
    const notify = vi
      .fn()
      .mockResolvedValueOnce({ ok: false })
      .mockResolvedValueOnce({ ok: true })
      .mockRejectedValueOnce(new Error('test send failure'))
      .mockResolvedValue({ ok: true });
    const env = {
      MONITOR_BASE_URL: 'https://example.test',
      MONITOR_CHECK_FORMS: 'false',
      MONITOR_WEBHOOK_URL: 'https://hooks.example.test',
      MONITOR_RETRIES: '0',
    };
    const down = async (url) =>
      url.endsWith('/api/health')
        ? mockResponse(503, { ok: false })
        : healthyFetch(url);
    const run = (fetchImpl) =>
      runHealthMonitor({
        env,
        fetchImpl,
        notify,
        readState: async () => state,
        writeState: async (_, next) => {
          state = next;
        },
      });
    await run(down);
    expect(state.notified).toBe(false);
    expect(state.notificationPending).toBe(true);
    await run(down);
    await run(down);
    expect(notify).toHaveBeenCalledTimes(2);
    expect(state.notified).toBe(true);
    await run(healthyFetch);
    expect(state.notified).toBe(false);
    expect(state.notificationPending).toBe(true);
    await run(healthyFetch);
    await run(healthyFetch);
    expect(notify).toHaveBeenCalledTimes(4);
    expect(state.notified).toBe(true);
    expect(state.notificationPending).toBe(false);
  });
  it('does not treat HTTP errors or explicit webhook ok=false as delivery', async () => {
    const { sendMonitorNotification } = await import('./monitorHealth.js');
    for (const response of [
      mockResponse(500, {}),
      mockResponse(200, { ok: false }),
    ]) {
      expect(
        (
          await sendMonitorNotification(
            'https://hooks.example.test',
            'synthetic',
            { fetchImpl: async () => response }
          )
        ).ok
      ).toBe(false);
    }
    expect(
      (
        await sendMonitorNotification(
          'https://hooks.example.test',
          'synthetic',
          { fetchImpl: async () => mockResponse(200, { ok: true }) }
        )
      ).ok
    ).toBe(true);
  });
});

it('sends monitoring mail to the import recipient and rejects an unaccepted delivery', async () => {
  const { sendMonitorEmail } = await import('./monitorHealth.js');
  const env = {
    PRICE_IMPORT_REPORT_TO: 'reports@example.test',
    SMTP_FROM: 'system@example.test',
    SMTP_HOST: 'smtp.example.test',
    SMTP_USER: 'system@example.test',
    SMTP_PASS: 'synthetic-only',
  };
  const sendMail = vi.fn()
    .mockResolvedValueOnce({ accepted: [], rejected: ['reports@example.test'] })
    .mockResolvedValueOnce({ accepted: ['reports@example.test'], rejected: [] });
  const createTransport = () => ({ sendMail });
  const message = 'Сбой сайта\n/catalog/ — HTTP 429';
  expect(await sendMonitorEmail(env, message, createTransport)).toEqual({ ok: false });
  expect(await sendMonitorEmail(env, message, createTransport)).toEqual({ ok: true });
  expect(sendMail.mock.calls[0][0]).toMatchObject({
    to: env.PRICE_IMPORT_REPORT_TO,
    subject: 'ЮУЭК — Сбой сайта',
    text: message,
  });
});

it('retries email without duplicating a successful webhook and reports recovery', async () => {
  let state = {};
  const notify = vi.fn().mockResolvedValue({ ok: true });
  const notifyEmail = vi.fn().mockResolvedValueOnce({ ok: false }).mockResolvedValue({ ok: true });
  const run = (status) => runHealthMonitor({
    env: {
      MONITOR_BASE_URL: 'https://example.test',
      MONITOR_CHECK_FORMS: 'false',
      MONITOR_WEBHOOK_URL: 'https://hooks.example.test',
      PRICE_IMPORT_REPORT_TO: 'reports@example.test',
      MONITOR_RETRIES: '0',
    },
    fetchImpl: (url) => new URL(url).pathname === '/api/products'
      ? mockResponse(status, { ok: status === 200, items: [{}] })
      : new URL(url).pathname === '/catalog/'
        ? healthyFetch('https://example.test/')
        : healthyFetch(url),
    readState: async () => state,
    writeState: async (_, next) => { state = next; },
    notify,
    notifyEmail,
  });
  const first = await run(429);
  expect(first.notification.ok).toBe(false);
  await run(429);
  await run(429);
  expect(notify).toHaveBeenCalledTimes(1);
  expect(notifyEmail).toHaveBeenCalledTimes(2);
  expect(notifyEmail.mock.calls[0][1]).toMatch(/HTTP 429/);
  const recovered = await run(200);
  expect(recovered.notification.ok).toBe(true);
  expect(notifyEmail.mock.calls[2][1]).toContain('Сайт восстановлен');
});
