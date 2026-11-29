import { expect, it, vi } from 'vitest';
import { expectOkApiJson } from './apiResponse.js';
import { captureException } from './errorTracking.js';

vi.mock('./errorTracking.js', () => ({ captureException: vi.fn() }));

it('correlates server failures without forwarding response data or the URL query', async () => {
  const response = new Response('not-json-private-body', {
    status: 503,
    headers: { 'X-Request-Id': 'test-request' },
  });
  Object.defineProperty(response, 'url', {
    value: 'https://example.com/api/products?search=private',
  });
  await expect(expectOkApiJson(response)).rejects.toMatchObject({
    status: 503,
    reportedByApi: true,
  });
  expect(captureException).toHaveBeenCalledWith(
    expect.objectContaining({ message: 'API products returned 503' }),
    { operation: 'products', status: 503, request_id: 'test-request' }
  );
  captureException.mockClear();
  await expect(expectOkApiJson(new Response('{"ok":false}', { status: 400 })))
    .rejects.toMatchObject({ status: 400 });
  expect(captureException).not.toHaveBeenCalled();
});
