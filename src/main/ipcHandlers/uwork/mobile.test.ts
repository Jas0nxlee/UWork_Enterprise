import { EventEmitter } from 'node:events';

import type { BrowserWindow } from 'electron';
import { beforeEach, expect, test, vi } from 'vitest';

import { UworkMobileChannel } from '../../../shared/uwork/constants';
import { MobileStatus } from '../../../shared/uwork/mobile';
import type { RelayOptions } from '../../uwork/mobile/relay';
import { registerUworkMobileHandlers } from './mobile';

const mocks = vi.hoisted(() => ({ handle: vi.fn(), start: vi.fn(), stop: vi.fn(async () => {}) }));
vi.mock('electron', () => ({ ipcMain: { handle: mocks.handle }, app: { getVersion: () => 'fixture' } }));
vi.mock('../../uwork/mobile/relay', () => ({ startRelay: mocks.start }));

function setup() {
  const owner = new AbortController();
  const identity = { userId: 'employee', orgId: 'org', token: 'private-token', expiresAt: Date.now() + 10000, name: 'test' };
  const generation = 'current';
  const sender = Object.assign(new EventEmitter(), { isDestroyed: () => false, mainFrame: {}, send: vi.fn() });
  const window = { isDestroyed: () => false, webContents: sender } as unknown as BrowserWindow;
  const event = { sender, senderFrame: sender.mainFrame };
  mocks.start.mockImplementation((options: RelayOptions) => {
    options.onStatus(MobileStatus.Waiting);
    return { deviceSid: 'private-sid', send: vi.fn(), stop: mocks.stop };
  });
  const controller = registerUworkMobileHandlers({
    window: () => window,
    account: { mobileSession: () => ({ identity, generation, signal: owner.signal }), state: vi.fn() },
    store: vi.fn(), blocked: () => false, defaultCwd: vi.fn(), defaultModel: vi.fn(), canView: vi.fn(),
    permission: vi.fn(), start: vi.fn(), resume: vi.fn(), stop: vi.fn(),
  });
  const method = (name: string) => mocks.handle.mock.calls.find(([channel]) => channel === name)![1];
  return { sender, owner, generation, event, controller, read: method(UworkMobileChannel.State), set: method(UworkMobileChannel.SetEnabled) };
}

beforeEach(() => { vi.clearAllMocks(); });

test('only the main frame of the current desktop can enable a paired phone and passive reads stay offline', () => {
  const { event, read, set, generation } = setup();
  expect(read(event)).toMatchObject({ enabled: false, status: MobileStatus.Off, generation });
  expect(() => read({ ...event, sender: {} })).toThrow();
  expect(() => set({ ...event, senderFrame: {} }, true, generation)).toThrow();
  expect(() => set(event, 'true', generation)).toThrow();
  expect(() => set(event, true, 'obsolete')).toThrow();
  expect(mocks.start).not.toHaveBeenCalled();
});

test('renderer state omits secrets and the original window cannot leave a connection behind', async () => {
  const { event, set, generation, controller, sender } = setup();
  const state = set(event, true, generation);
  expect(state).toEqual({ enabled: true, generation, deviceName: expect.any(String), status: MobileStatus.Waiting });
  expect(sender.send).toHaveBeenCalledWith(UworkMobileChannel.Changed);
  expect(mocks.start).toHaveBeenCalledOnce();
  sender.emit('destroyed');
  expect(controller.state().enabled).toBe(false);
  await controller.stop();
  expect(mocks.stop).toHaveBeenCalledOnce();
});

test('logout invalidates a running connection and stale IPC immediately', () => {
  const { event, set, generation, read, owner } = setup();
  set(event, true, generation);
  owner.abort();
  expect(read(event)).toMatchObject({ enabled: false, generation: null });
  expect(mocks.stop).toHaveBeenCalledOnce();
  expect(() => set(event, true, generation)).toThrow();
});
