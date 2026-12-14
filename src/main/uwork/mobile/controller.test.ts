import { randomUUID } from 'node:crypto';

import { describe, expect, test, vi } from 'vitest';

import { MobileFailure, MobileStatus } from '../../../shared/uwork/mobile';
import { createMobileController } from './controller';
import type { Relay, RelayOptions } from './relay';

function fixture() {
  const owner = new AbortController();
  const session = {
    identity: { orgId: 'one', userId: 'employee', token: 'fixture-token', expiresAt: Date.now() + 60_000, name: 'User' },
    signal: owner.signal, generation: randomUUID(),
  };
  const changed = vi.fn();
  const account = { mobileSession: vi.fn((): typeof session | null => session) };
  const blocked = vi.fn(() => false);
  const stop = vi.fn(async () => {});
  const send = vi.fn(() => true);
  const start = vi.fn((options: RelayOptions) => {
    options.onStatus(MobileStatus.Connecting);
    return { send, stop, deviceSid: 'internal-device' };
  });
  const connect = vi.fn((relay: Relay, assertCurrent: () => void) => {
    assertCurrent();
    relay.send({ view: true });
    return { dispose: vi.fn(), receive: vi.fn() };
  });
  const controller = createMobileController({
    account, changed, blocked, deviceName: 'Desktop', appVersion: 'test', connect,
  }, start);
  const enable = () => {
    controller.setEnabled(true, session.generation);
    return start.mock.calls.at(-1)![0];
  };
  return { controller, session, owner, account, blocked, start, stop, send, connect, enable };
}

describe('UWork mobile controller', () => {
  test('requires explicit enable with the current employee generation and returns only public state', () => {
    const f = fixture();
    const { generation } = f.session;
    expect(f.controller.state()).toEqual({ status: MobileStatus.Off, enabled: false, generation, deviceName: 'Desktop' });
    expect(() => f.controller.setEnabled(true, 'stale')).toThrow();
    f.blocked.mockReturnValue(true);
    expect(() => f.enable()).toThrow();
    expect(f.controller.state().generation).toBeNull();
    expect(f.start).not.toHaveBeenCalled();
    f.blocked.mockReturnValue(false);
    const relay = f.enable();
    f.enable();
    expect(f.start).toHaveBeenCalledOnce();
    relay.onStatus(MobileStatus.Waiting);
    expect(f.controller.state()).toEqual({ status: MobileStatus.Waiting, enabled: true, generation, deviceName: 'Desktop' });
    expect(() => f.controller.setEnabled(false, 'previous')).toThrow();
    expect(relay.signal.aborted).toBe(false);
    f.owner.abort();
    expect(relay.signal.aborted).toBe(true);
    expect(f.controller.state()).toEqual({ status: MobileStatus.Off, enabled: false, generation: null, deviceName: 'Desktop' });
  });

  test('admits payloads only after authentication and never sends a stale reply to a replacement phone', async () => {
    const f = fixture();
    const relay = f.enable();
    relay.onStatus(MobileStatus.Verifying);
    relay.onPayload({ ignored: true });
    expect(f.connect).not.toHaveBeenCalled();
    relay.onStatus(MobileStatus.Connected);
    relay.onStatus(MobileStatus.Connected);
    expect(f.connect).toHaveBeenCalledOnce();
    const [oldProxy, oldGuard] = f.connect.mock.calls[0];
    const first = f.connect.mock.results[0].value;
    relay.onPayload({ request: 1 });
    expect(first.receive).toHaveBeenCalledExactlyOnceWith({ request: 1 });
    relay.onStatus(MobileStatus.Verifying);
    expect(first.dispose).toHaveBeenCalledOnce();
    relay.onStatus(MobileStatus.Connected);
    expect(f.connect).toHaveBeenCalledTimes(2);
    expect(oldGuard).toThrow();
    expect(oldProxy.send({ stale: true })).toBe(false);
    await oldProxy.stop();
    expect(f.controller.state().status).toBe(MobileStatus.Connected);
    expect(f.send).toHaveBeenCalledTimes(2);
    relay.onStatus(MobileStatus.Reconnecting);
    expect(f.connect.mock.results[1].value.dispose).toHaveBeenCalledOnce();
    await f.controller.stop();
  });

  test('disabling takes effect synchronously even if directory deletion is still pending', async () => {
    const f = fixture();
    const pending = Promise.withResolvers<void>();
    f.stop.mockReturnValueOnce(pending.promise);
    const old = f.enable();
    old.onStatus(MobileStatus.Connected);
    const snapshot = f.controller.setEnabled(false, f.session.generation);
    expect(snapshot.status).toBe(MobileStatus.Off);
    expect(old.signal.aborted).toBe(true);
    const next = f.enable();
    next.onStatus(MobileStatus.Connected);
    old.onStatus(MobileStatus.Failed, MobileFailure.Directory);
    old.onPayload({ stale: true });
    expect(f.controller.state().status).toBe(MobileStatus.Connected);
    expect(f.connect.mock.results[1].value.receive).not.toHaveBeenCalled();
    pending.resolve();
    await f.controller.stop();
    expect(f.stop).toHaveBeenCalledTimes(2);
  });

  test('fails closed when an account changes without an intervening UI event', () => {
    const f = fixture();
    const relay = f.enable();
    relay.onStatus(MobileStatus.Connected);
    f.account.mobileSession.mockReturnValue({ ...f.session, generation: randomUUID() });
    relay.onPayload({ stale: true });
    expect(f.connect.mock.results[0].value.receive).not.toHaveBeenCalled();
    expect(f.connect.mock.calls[0][1]).toThrow();
    expect(f.controller.state().enabled).toBe(false);
    expect(relay.currentIdentity?.()).toBeNull();
  });

  test('sanitizes errors, supports retry and never reuses a failed wire', async () => {
    const f = fixture();
    f.enable().onStatus(MobileStatus.Failed, 'untrusted error');
    expect(f.controller.state()).toMatchObject({ enabled: false, status: MobileStatus.Failed, detail: MobileFailure.Relay });
    f.connect.mockImplementationOnce(() => { throw new Error('private'); });
    f.enable().onStatus(MobileStatus.Connected);
    expect(f.controller.state().detail).toBe(MobileFailure.Relay);
    const final = f.enable();
    final.onStatus(MobileStatus.Connected);
    expect(f.controller.state()).toMatchObject({ enabled: true, status: MobileStatus.Connected });
    await f.controller.stop();
  });
});
