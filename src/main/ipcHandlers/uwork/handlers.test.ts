import type { BrowserWindow, IpcMainInvokeEvent } from 'electron';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { LegacyPreviewStatus, UworkChannel } from '../../../shared/uwork/constants';
import type { LegacyPreview } from '../../../shared/uwork/types';
import type { UworkAccount } from '../../uwork/account';
import { registerUworkHandlers } from './handlers';

const mocks = vi.hoisted(() => ({
  handle: vi.fn(),
  choose: vi.fn(),
  scan: vi.fn(),
}));
vi.mock('electron', () => ({ ipcMain: { handle: mocks.handle }, dialog: { showOpenDialog: mocks.choose } }));
vi.mock('../../uwork/legacyPreview/service', () => ({ runLegacyPreview: mocks.scan }));
vi.mock('../../uwork/market/service', () => ({}));

function setup() {
  const session = { verified: true, blocked: false, generation: 'first' };
  const owner = { isDestroyed: () => false, webContents: { mainFrame: {} } } as BrowserWindow;
  const event = { sender: owner.webContents, senderFrame: owner.webContents.mainFrame } as IpcMainInvokeEvent;
  registerUworkHandlers({
    account: {
      state: () => ({ account: { generation: session.generation } }),
      hasVerifiedSession: () => session.verified,
    } as UworkAccount,
    window: () => owner, blocked: () => session.blocked,
    confirmSignOut: vi.fn(), install: vi.fn(),
  });
  const invoke = mocks.handle.mock.calls.find(([channel]) => channel === UworkChannel.previewLegacy)![1];
  return { invoke, session, event };
}

describe('legacy preview IPC', () => {
  beforeEach(() => { vi.resetAllMocks(); });

  test('rejects other frames, signed-out and blocked windows before any file access', async () => {
    const { invoke, session, event } = setup();
    expect(() => invoke({ ...event, senderFrame: {} })).toThrow();
    session.verified = false;
    expect(await invoke(event)).toEqual({ status: LegacyPreviewStatus.Unavailable });
    session.verified = true;
    session.blocked = true;
    expect(await invoke(event, true)).toEqual({ status: LegacyPreviewStatus.Unavailable });
    expect(mocks.choose).not.toHaveBeenCalled();
    expect(mocks.scan).not.toHaveBeenCalled();
  });

  test('only accepts a directory supplied by the native picker and respects cancellation', async () => {
    const { invoke, event } = setup();
    mocks.scan.mockResolvedValue({ status: LegacyPreviewStatus.Missing });
    await invoke(event, '/arbitrary/renderer/path');
    expect(mocks.scan).toHaveBeenCalledWith(undefined);
    mocks.choose.mockResolvedValueOnce({ canceled: true, filePaths: [] })
      .mockResolvedValueOnce({ canceled: false, filePaths: ['/chosen'] });
    expect(await invoke(event, true)).toEqual({ status: LegacyPreviewStatus.Cancelled });
    await invoke(event, true);
    expect(mocks.scan).toHaveBeenCalledTimes(2);
    expect(mocks.scan).toHaveBeenLastCalledWith('/chosen');
  });

  test('prevents overlapping scans and discards results after account changes', async () => {
    const { invoke, event, session } = setup();
    const pending = Promise.withResolvers<LegacyPreview>();
    mocks.scan.mockReturnValue(pending.promise);
    const first = invoke(event);
    expect(await invoke(event)).toEqual({ status: LegacyPreviewStatus.Unavailable });
    session.generation = 'another';
    pending.resolve({ status: LegacyPreviewStatus.Missing });
    expect(await first).toEqual({ status: LegacyPreviewStatus.Cancelled });
    expect(mocks.scan).toHaveBeenCalledTimes(1);
  });
});
