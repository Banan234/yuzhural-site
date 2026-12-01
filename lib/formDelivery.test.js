import { afterEach, describe, expect, it, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import {
  createFormDelivery,
  formatMailTime,
  mailPageLink,
} from './formDelivery.js';
const dirs = [];
afterEach(async () => {
  await Promise.all(
    dirs.splice(0).map((d) => fs.rm(d, { recursive: true, force: true }))
  );
});
const input = () => ({
  kind: 'quote',
  submissionId: 'test-submission-00001',
  payload: { name: 'Клиент' },
  managerMail: {
    from: 'sales@example.test',
    to: 'sales@example.test',
    subject: 'КП',
    html: 'Состав',
  },
  customerEmail: 'buyer@example.test',
  customerSummary: '<p>Кабель</p>',
});
const env = { QUOTE_TO_EMAIL: 'sales@example.test' };
describe('persistent form delivery', () => {
  it.each([
    [{ responseCode: 550 }, 'retry_required'],
    [{ code: 'ETIMEDOUT' }, 'uncertain'],
  ])('records manager delivery failure without retrying ambiguous acceptance', async (failure, status) => {
    const sendMail = vi.fn().mockRejectedValue(Object.assign(new Error('SMTP failed'), failure));
    const updateRequestDelivery = vi.fn();
    const saveRequest = vi.fn();
    const deliver = createFormDelivery({ env, directory: null, sendMail, saveRequest, updateRequestDelivery });
    const request = input();
    await expect(deliver(request)).rejects.toThrow();
    const [{ requestId, deliveryAttempt }] = saveRequest.mock.calls[0];
    expect(updateRequestDelivery).toHaveBeenLastCalledWith(requestId, deliveryAttempt, status);
    sendMail.mockResolvedValue({});
    if (status === 'uncertain') {
      await expect(deliver(request)).rejects.toMatchObject({ status: 503 });
      expect(sendMail).toHaveBeenCalledTimes(1);
    } else {
      await expect(deliver(request)).resolves.toMatchObject({ requestId });
      expect(updateRequestDelivery).toHaveBeenLastCalledWith(requestId, deliveryAttempt, 'accepted');
    }
  });

  it('records the confirmed pieces and timestamp with the request number', async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'yuek-delivery-'));
    dirs.push(directory);
    const sendMail = vi.fn().mockResolvedValue({});
    const saveRequest = vi.fn();
    const parts = [
      { group: 1, id: 1, sku: 'YU-1', quantity: 140 },
      { group: 1, id: 2, sku: 'YU-2', quantity: 60 },
    ];
    const delivery = createFormDelivery({ env, sendMail, saveRequest, directory });
    const request = { ...input(), cutConfirmation: { parts } };
    const result = await delivery(request);
    const [file] = await fs.readdir(directory);
    const receipt = JSON.parse(await fs.readFile(path.join(directory, file), 'utf8'));
    expect(receipt).toMatchObject({
      requestId: result.requestId,
      cutConfirmation: { parts, confirmedAt: expect.any(String) },
    });
    await delivery(request);
    expect(saveRequest.mock.calls.map(([record]) => record.cutConfirmation))
      .toEqual([receipt.cutConfirmation]);
    expect(sendMail).toHaveBeenCalledTimes(2);
  });

  it('links a correction only with proof of the prior submission and keeps it on retry', async () => {
    const requests = new Map();
    const deliver = createFormDelivery({
      env,
      sendMail: vi.fn().mockResolvedValue({}),
      saveRequest: async (record) => requests.set(record.requestId, record),
      directory: null,
    });
    const original = {
      ...input(),
      kind: 'lead',
      submissionId: randomUUID(),
      payload: { phone: '+79001234567' },
      customerEmail: undefined,
    };
    const { requestId } = await deliver(original);
    const correction = {
      ...original,
      payload: { phone: '+79001234568' },
      previousRequestId: requestId,
    };

    const unlinked = await deliver({ ...correction, submissionId: randomUUID() });
    expect(unlinked.requestId).not.toBe(requestId);
    expect(requests.get(requestId).payload).toEqual(original.payload);

    const linked = await deliver({
      ...correction,
      submissionId: randomUUID(),
      previousSubmissionId: original.submissionId,
    });
    expect(linked.requestId).toBe(requestId);
    await deliver(original);
    expect(requests.get(requestId).payload).toEqual(correction.payload);
  });

  it('sends manager and receipt once, including after reconstruction', async () => {
    const directory = await fs.mkdtemp(
      path.join(os.tmpdir(), 'yuek-delivery-')
    );
    dirs.push(directory);
    const sendMail = vi.fn().mockResolvedValue({});
    const deliver = createFormDelivery({ env, sendMail, directory });
    const [a, b] = await Promise.all([deliver(input()), deliver(input())]);
    expect(a).toEqual(b);
    expect(a.receiptEmailStatus).toBe('sent');
    expect(sendMail).toHaveBeenCalledTimes(2);
    expect(
      await createFormDelivery({ env, sendMail, directory })(input())
    ).toEqual(a);
    expect(sendMail).toHaveBeenCalledTimes(2);
    const stored = await fs.readFile(
      path.join(directory, (await fs.readdir(directory))[0]),
      'utf8'
    );
    expect(stored).not.toContain('Клиент');
    expect(sendMail.mock.calls[1][0]).toMatchObject({
      to: 'buyer@example.test',
      replyTo: 'sales@example.test',
    });
  });
  it('rejects changed data and retains accepted manager delivery when receipt is rejected', async () => {
    const sendMail = vi
      .fn()
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(
        Object.assign(new Error('rejected'), { responseCode: 550 })
      )
      .mockResolvedValue({});
    const deliver = createFormDelivery({ env, sendMail, directory: null });
    const first = await deliver(input());
    expect(first.receiptEmailStatus).toBe('pending');
    expect((await deliver(input())).receiptEmailStatus).toBe('sent');
    expect(
      sendMail.mock.calls.filter(([m]) => m.to === 'sales@example.test')
    ).toHaveLength(1);
    await expect(
      deliver({ ...input(), payload: { name: 'Другой' } })
    ).rejects.toMatchObject({ status: 409 });
  });
  it('does not resend after an ambiguous SMTP timeout, including after restart', async () => {
    const directory = await fs.mkdtemp(
      path.join(os.tmpdir(), 'yuek-delivery-')
    );
    dirs.push(directory);
    const sendMail = vi
      .fn()
      .mockRejectedValue(
        Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })
      );
    await expect(
      createFormDelivery({ env, sendMail, directory })(input())
    ).rejects.toMatchObject({ status: 503 });
    await expect(
      createFormDelivery({ env, sendMail, directory })(input())
    ).rejects.toMatchObject({ status: 503 });
    expect(sendMail).toHaveBeenCalledTimes(1);
  });
  it('uses local working time and does not build foreign or unsafe page links', () => {
    expect(formatMailTime('2026-11-06T06:00:00Z')).toContain('11:00');
    expect(
      mailPageLink('/catalog/', { SITE_URL: 'http://localhost:5173' })
    ).toContain('http://localhost:5173/catalog/');
    expect(
      mailPageLink('javascript:alert(1)', { SITE_URL: 'https://example.test' })
    ).not.toContain('<a');
  });
});
