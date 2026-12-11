import { PublishingRecoveryAnalyticsOutcome } from '@shared/analytics/constants';
import { AuthSubscriptionStatus } from '@shared/auth/constants';
import {
  PublishingResourceKind,
  PublishingSubscriptionRecoveryMode,
} from '@shared/publishing/constants';
import { afterEach, describe, expect, test, vi } from 'vitest';

import {
  type PublishingSubscriptionRecoveryAuthSnapshot,
  PublishingSubscriptionRecoveryCoordinator,
  type PublishingSubscriptionRecoveryDependencies,
  PublishingSubscriptionRecoveryRefreshOutcome,
  resolvePublishingSubscriptionRecoveryRefreshOutcome,
} from './publishingSubscriptionRecovery';

const OWNER = 'personal:42';
const OTHER_OWNER = 'personal:84';

const createHarness = (
  reportImplementation: PublishingSubscriptionRecoveryDependencies['reportResult'] = async () => true,
) => {
  let snapshot: PublishingSubscriptionRecoveryAuthSnapshot = {
    ownerAccountKey: OWNER,
    subscriptionStatus: AuthSubscriptionStatus.Free,
  };
  const reportResult = vi.fn(reportImplementation);
  const clearAnalyticsState = vi.fn();
  const coordinator = new PublishingSubscriptionRecoveryCoordinator({
    now: () => 10,
    getAuthSnapshot: () => snapshot,
    reportResult,
    clearAnalyticsState,
    setTimer: (callback, delayMs) => setTimeout(callback, delayMs),
    clearTimer: timer => clearTimeout(timer),
  });
  return {
    coordinator,
    reportResult,
    clearAnalyticsState,
    setSnapshot: (next: PublishingSubscriptionRecoveryAuthSnapshot) => {
      snapshot = next;
    },
  };
};

const arm = (coordinator: PublishingSubscriptionRecoveryCoordinator): void => {
  coordinator.arm({
    ownerAccountKey: OWNER,
    resourceKind: PublishingResourceKind.File,
    resourceKey: 'share-1',
    recoveryMode: PublishingSubscriptionRecoveryMode.Automatic,
    traceId: 'attempt-1',
  });
};

afterEach(() => {
  vi.useRealTimers();
});

describe('publishing subscription recovery coordinator', () => {
  test('consumes the armed focus refresh once and isolates it by owner', () => {
    const { coordinator } = createHarness();
    arm(coordinator);
    expect(coordinator.consumeFocusRefreshRequest(OTHER_OWNER)).toBe(false);
    expect(coordinator.consumeFocusRefreshRequest(OWNER)).toBe(true);
    expect(coordinator.consumeFocusRefreshRequest(OWNER)).toBe(false);
  });

  test('treats a rejected target refresh as pending for the bounded retry window', async () => {
    vi.useFakeTimers();
    const refresh = vi.fn(async () => {
      throw new Error('temporary detail failure');
    });
    const { coordinator, reportResult, setSnapshot } = createHarness();
    coordinator.registerTarget({
      ownerAccountKey: OWNER,
      resourceKind: PublishingResourceKind.File,
      resourceKey: 'share-1',
      recoveryMode: PublishingSubscriptionRecoveryMode.Automatic,
      traceId: 'attempt-1',
      refresh,
    });
    arm(coordinator);
    setSnapshot({ ownerAccountKey: OWNER, subscriptionStatus: AuthSubscriptionStatus.Active });
    coordinator.observeAuthSnapshot({
      ownerAccountKey: OWNER,
      subscriptionStatus: AuthSubscriptionStatus.Active,
    });

    await vi.advanceTimersByTimeAsync(3_000);
    await vi.advanceTimersByTimeAsync(10_000);
    await vi.advanceTimersByTimeAsync(30_000);

    expect(refresh).toHaveBeenCalledTimes(4);
    expect(reportResult).toHaveBeenCalledWith({
      ownerAccountKey: OWNER,
      resourceKey: 'share-1',
      outcome: PublishingRecoveryAnalyticsOutcome.RetryExhausted,
    });
  });

  test('retries a failed terminal analytics result on the next active auth snapshot', async () => {
    const reportImplementation = vi.fn()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    const { coordinator, reportResult, setSnapshot } = createHarness(
      reportImplementation,
    );
    coordinator.registerTarget({
      ownerAccountKey: OWNER,
      resourceKind: PublishingResourceKind.File,
      resourceKey: 'share-1',
      recoveryMode: PublishingSubscriptionRecoveryMode.Automatic,
      traceId: 'attempt-1',
      refresh: async () => PublishingSubscriptionRecoveryRefreshOutcome.Restored,
    });
    arm(coordinator);
    setSnapshot({ ownerAccountKey: OWNER, subscriptionStatus: AuthSubscriptionStatus.Active });
    coordinator.observeAuthSnapshot({
      ownerAccountKey: OWNER,
      subscriptionStatus: AuthSubscriptionStatus.Active,
    });
    await vi.waitFor(() => expect(reportResult).toHaveBeenCalledTimes(1));

    coordinator.observeAuthSnapshot({
      ownerAccountKey: OWNER,
      subscriptionStatus: AuthSubscriptionStatus.Active,
    });
    await vi.waitFor(() => expect(reportResult).toHaveBeenCalledTimes(2));
    expect(reportResult).toHaveBeenLastCalledWith({
      ownerAccountKey: OWNER,
      resourceKey: 'share-1',
      outcome: PublishingRecoveryAnalyticsOutcome.Restored,
    });
  });

  test('drops pending analytics results without interrupting business recovery on opt-out', async () => {
    const { coordinator, clearAnalyticsState, reportResult, setSnapshot } = createHarness(
      vi.fn(async () => false),
    );
    coordinator.registerTarget({
      ownerAccountKey: OWNER,
      resourceKind: PublishingResourceKind.File,
      resourceKey: 'share-1',
      recoveryMode: PublishingSubscriptionRecoveryMode.Automatic,
      traceId: 'attempt-1',
      refresh: async () => PublishingSubscriptionRecoveryRefreshOutcome.Restored,
    });
    arm(coordinator);
    setSnapshot({ ownerAccountKey: OWNER, subscriptionStatus: AuthSubscriptionStatus.Active });
    coordinator.observeAuthSnapshot({
      ownerAccountKey: OWNER,
      subscriptionStatus: AuthSubscriptionStatus.Active,
    });
    await vi.waitFor(() => expect(reportResult).toHaveBeenCalledTimes(1));

    coordinator.clearAnalytics();
    coordinator.observeAuthSnapshot({
      ownerAccountKey: OWNER,
      subscriptionStatus: AuthSubscriptionStatus.Active,
    });
    await Promise.resolve();

    expect(clearAnalyticsState).toHaveBeenCalledWith();
    expect(reportResult).toHaveBeenCalledTimes(1);
  });

  test('keeps an intent until its target registers and clears exposure state on owner change', async () => {
    const { coordinator, clearAnalyticsState, setSnapshot } = createHarness();
    arm(coordinator);
    setSnapshot({ ownerAccountKey: OWNER, subscriptionStatus: AuthSubscriptionStatus.Active });
    coordinator.observeAuthSnapshot({
      ownerAccountKey: OWNER,
      subscriptionStatus: AuthSubscriptionStatus.Active,
    });
    await Promise.resolve();
    expect(coordinator.consumeFocusRefreshRequest(OWNER)).toBe(true);

    setSnapshot({ ownerAccountKey: OTHER_OWNER, subscriptionStatus: AuthSubscriptionStatus.Free });
    coordinator.observeAuthSnapshot({
      ownerAccountKey: OTHER_OWNER,
      subscriptionStatus: AuthSubscriptionStatus.Free,
    });
    expect(clearAnalyticsState).toHaveBeenCalledWith(OWNER);
  });

  test('uses the refreshed authoritative mode instead of the captured mode', () => {
    expect(resolvePublishingSubscriptionRecoveryRefreshOutcome({
      expectedMode: PublishingSubscriptionRecoveryMode.RedeployRequired,
      currentMode: PublishingSubscriptionRecoveryMode.RedeployRequired,
      isRestored: false,
    })).toBe(PublishingSubscriptionRecoveryRefreshOutcome.RedeployReady);
    expect(resolvePublishingSubscriptionRecoveryRefreshOutcome({
      expectedMode: PublishingSubscriptionRecoveryMode.RedeployRequired,
      currentMode: PublishingSubscriptionRecoveryMode.None,
      isRestored: false,
    })).toBe(PublishingSubscriptionRecoveryRefreshOutcome.ResourceUnavailable);
    expect(resolvePublishingSubscriptionRecoveryRefreshOutcome({
      expectedMode: PublishingSubscriptionRecoveryMode.Automatic,
      currentMode: PublishingSubscriptionRecoveryMode.None,
      isRestored: true,
    })).toBe(PublishingSubscriptionRecoveryRefreshOutcome.Restored);
  });
});
