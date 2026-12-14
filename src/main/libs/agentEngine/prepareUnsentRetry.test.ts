import { expect, test, vi } from 'vitest';

import { DshDeliveryOutcome } from '../../../shared/dshEngine/hostConstants';
import type { CoworkStore } from '../../coworkStore';
import { createSubmissionOwner, getRetryableUserMessage } from './prepareUnsentRetry';

vi.mock('../../i18n', () => ({ t: (key: string) => key }));

const storeFor = (delivery: DshDeliveryOutcome | null, status = 'idle', submissionOwner = 'same') => ({
  getLatestUserMessage: () => ({ id: 'last', content: 'hello', metadata: { dshDelivery: delivery, submissionOwner, requestId: 'desktop-original' } }),
  getSession: () => ({ status }),
}) as unknown as CoworkStore;

test('only the latest confirmed unsent message can reuse its original request', () => {
  const store = storeFor(DshDeliveryOutcome.Unsent);
  expect(getRetryableUserMessage(store, 'chat', 'last', 'same').requestId).toBe('desktop-original');
  expect(() => getRetryableUserMessage(store, 'chat', 'older', 'same')).toThrow();
  expect(() => getRetryableUserMessage(store, 'chat', 'last', 'different')).toThrow();
  expect(() => getRetryableUserMessage(storeFor(DshDeliveryOutcome.Unsent, 'running'), 'chat', 'last', 'same')).toThrow();
});

test.each(['enterprise:1:user-a', null])('recovers the exact route and account for new and legacy submissions (%s)', account => {
  const route = 'https://lobsterai-server.youdao.com';
  const owner = createSubmissionOwner(route, account);
  expect(owner).toMatch(/^uwork:v1:[0-9a-f]{64}$/);
  const legacy = JSON.stringify([route, account]);
  for (const stored of [legacy, owner]) {
    const store = storeFor(DshDeliveryOutcome.Unsent, 'idle', stored);
    const retry = (key: string) => getRetryableUserMessage(store, 'chat', 'last', key);
    const result = retry(createSubmissionOwner(route, account));
    expect(result.requestId).toBe('desktop-original');
    expect(result.message.metadata?.submissionOwner).toBe(stored);
    expect(() => retry(createSubmissionOwner(route, 'enterprise:2:user-a'))).toThrow('authAccountChanged');
    expect(() => retry(createSubmissionOwner(route, account === null ? 'null' : null))).toThrow('authAccountChanged');
    expect(() => retry(createSubmissionOwner(route + '/', account))).toThrow('authAccountChanged');
    expect(() => retry(createSubmissionOwner('https://lobsterai-server.inner.youdao.com', account))).toThrow('authAccountChanged');
  }
});

test('rejects malformed, noncanonical and unknown submission owner formats', () => {
  const route = 'http://127.0.0.1:9401';
  const owner = createSubmissionOwner(route, null);
  for (const stored of ['[', JSON.stringify([route, null], null, 2), owner.replace('v1', 'v2'), createSubmissionOwner('http://127.0.0.1:9402', null)]) {
    const store = storeFor(DshDeliveryOutcome.Unsent, 'idle', stored);
    expect(() => getRetryableUserMessage(store, 'chat', 'last', owner)).toThrow('authAccountChanged');
  }
});

test.each([null, DshDeliveryOutcome.Unconfirmed, DshDeliveryOutcome.Interrupted, DshDeliveryOutcome.Cancelled])(
  'delivery state %s cannot be submitted again', delivery => {
    expect(() => getRetryableUserMessage(storeFor(delivery), 'chat', 'last', 'same')).toThrow();
  },
);
