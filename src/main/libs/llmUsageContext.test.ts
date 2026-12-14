import { beforeEach, describe, expect, test } from 'vitest';

import { formatLlmTraceparent } from '../../shared/cowork/llmTurnUsage';
import {
  clearLlmUsageContexts, configureLlmUsageContextResolver, getLlmUsageHeaders, getMediaUsageContext,
  LlmUsageHeader, type LlmUsageOrigin, matchesUsageOrigin, registerLlmUsageContext, usageServerKey,
} from './llmUsageContext';

beforeEach(() => {
  clearLlmUsageContexts();
  configureLlmUsageContextResolver(undefined);
  return () => {
    clearLlmUsageContexts();
    configureLlmUsageContextResolver(undefined);
  };
});

test('recovers the exact evicted or reloaded origin and revalidates its account', () => {
  const traceId = 'a'.repeat(32);
  const traceparent = formatLlmTraceparent(traceId, 'b'.repeat(16));
  let owner = 'account-a:1';
  configureLlmUsageContextResolver((id, registration) => id === traceId ? {
    sessionId: 'original-session', userMessage: 'original prompt',
    owner: owner.startsWith('account-a:') ? owner : null,
  } : registration ?? null);
  registerLlmUsageContext(traceId, 'original-session', 'original prompt');
  for (let i = 1; i <= 513; i++) {
    registerLlmUsageContext(i.toString(16).padStart(32, '0'), 'other-session', 'other prompt');
  }
  expect(getLlmUsageHeaders(traceparent, undefined, owner)).toMatchObject({
    [LlmUsageHeader.Session]: 'original-session', [LlmUsageHeader.Turn]: traceId,
  });
  clearLlmUsageContexts();
  expect(getLlmUsageHeaders(traceparent, undefined, owner)[LlmUsageHeader.Session]).toBe('original-session');
  owner = 'account-b:2';
  expect(getLlmUsageHeaders(traceparent, undefined, owner)).toEqual({});
  owner = 'account-a:3';
  expect(getLlmUsageHeaders(traceparent, undefined, owner)[LlmUsageHeader.Session]).toBe('original-session');
});

describe('persisted UWork usage origin', () => {
  const ownerAccountKey = 'enterprise:41:user-a';
  const origin = { sessionId: 'session', ownerAccountKey };
  const endpoint = 'https://lobsterai-server.youdao.com';
  const serverKey = usageServerKey(endpoint);

  test('uses a stable local identifier without recording the network address', () => {
    expect(serverKey).toMatch(/^uwork:v1:[0-9a-f]{64}$/);
    expect(usageServerKey(endpoint)).toBe(serverKey);
    expect(usageServerKey('http://127.0.0.1:4001')).not.toBe(usageServerKey('http://127.0.0.1:4002'));
  });

  test.each([{ serverKey }, { serverBaseUrl: endpoint }])('accepts only the same account and exact route (%o)', key => {
    const stored = { ...origin, ...key };
    expect(matchesUsageOrigin(stored, ownerAccountKey, endpoint)).toBe(true);
    expect(matchesUsageOrigin(stored, 'enterprise:42:user-a', endpoint)).toBe(false);
    expect(matchesUsageOrigin(stored, undefined, endpoint)).toBe(false);
    expect(matchesUsageOrigin(stored, ownerAccountKey, 'https://lobsterai-server.inner.youdao.com')).toBe(false);
    expect(matchesUsageOrigin(stored, ownerAccountKey, endpoint + '/')).toBe(false);
  });

  test('rejects incomplete and conflicting ownership metadata', () => {
    for (const malformed of [{}, { serverKey: '' }, { serverKey, serverBaseUrl: endpoint }]) {
      expect(matchesUsageOrigin({ ...origin, ...malformed } as LlmUsageOrigin, ownerAccountKey, endpoint)).toBe(false);
    }
  });
});

describe('media turn attribution', () => {
  test('captures the exact user turn and bounded original input before async work', () => {
    const message = { content: '字'.repeat(250), metadata: { llmTrace: { traceId: 'a'.repeat(32), startedAt: 1000 } } };
    const context = getMediaUsageContext('session', message);
    message.metadata.llmTrace.traceId = 'b'.repeat(32);
    expect(context).toEqual({ sessionId: 'session', turnId: 'a'.repeat(32), userMessage: '字'.repeat(200) });
  });
  test('does not infer missing legacy attribution', () => {
    expect(getMediaUsageContext('session', { content: '图片' })).toBeUndefined();
    expect(getMediaUsageContext(undefined, { content: '图片' })).toBeUndefined();
  });
});
