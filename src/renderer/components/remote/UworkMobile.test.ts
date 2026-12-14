import { MobileFailure, type MobileState, MobileStatus } from '@shared/uwork/mobile';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, test, vi } from 'vitest';

import { i18nService } from '../../services/i18n';
import { UworkMobileService, uworkMobileService } from '../../services/uworkMobile';
import { UworkMobileDialog, UworkMobilePanel } from './UworkMobile';

const off: MobileState = { status: MobileStatus.Off, deviceName: 'Office Mac', generation: 'employee-a', enabled: false };
const waiting: MobileState = { ...off, enabled: true, status: MobileStatus.Waiting };

afterEach(() => vi.restoreAllMocks());

test.each([
  [off, 'remoteDisabled'],
  [{ ...waiting, status: MobileStatus.Connecting }, 'remoteConnecting'],
  [waiting, 'uworkMobileWaiting'],
  [{ ...waiting, status: MobileStatus.Verifying }, 'uworkMobileVerifying'],
  [{ ...waiting, status: MobileStatus.Connected }, 'uworkMobileConnected'],
  [{ ...waiting, status: MobileStatus.Reconnecting }, 'remoteReconnecting'],
  [{ ...off, status: MobileStatus.Failed, detail: MobileFailure.Identity }, 'uworkMobileIdentityError'],
] as const)('both mobile surfaces reflect %s without the retired account flow', (state, key) => {
  vi.spyOn(uworkMobileService, 'getSnapshot').mockReturnValue({ state, busy: false, error: null });
  const dialog = renderToStaticMarkup(createElement(UworkMobileDialog, { onClose: vi.fn() }));
  const settings = renderToStaticMarkup(createElement(UworkMobilePanel));
  for (const html of [dialog, settings]) {
    expect(html).toContain(i18nService.t(key));
    expect(html).toContain(i18nService.t('uworkMobileInstructions'));
    expect(html).toContain(i18nService.t('uworkMobileScope'));
    expect(html).toContain(i18nService.t('uworkMobileStop'));
    expect(html).toContain('aria-checked="' + String(state.enabled) + '"');
    expect(html).toContain(off.deviceName);
    expect(html).not.toContain(i18nService.t('remoteSignedOut'));
    expect(html).not.toContain(i18nService.t('remoteLoginUnavailable'));
    expect(html).not.toContain(i18nService.t('remoteKeepAwake'));
  }
});

test('a missing enterprise session disables the switch and never shows raw errors', () => {
  const state = { ...off, status: MobileStatus.Failed, generation: null, detail: 'private error' };
  vi.spyOn(uworkMobileService, 'getSnapshot').mockReturnValue({ state, busy: false, error: null });
  const html = renderToStaticMarkup(createElement(UworkMobilePanel));
  expect(html).toContain('disabled=""');
  expect(html).not.toContain(state.detail);
});

test('one read-only subscription serves both surfaces and rejects stale actions and replies', async () => {
  const nextAccount = { ...off, generation: 'employee-b' };
  let finish!: (result: MobileState) => void;
  const api = {
    state: vi.fn().mockResolvedValueOnce(off).mockResolvedValue(nextAccount),
    onChange: vi.fn((_listener: () => void) => vi.fn()),
    setEnabled: vi.fn(() => new Promise<MobileState>(resolve => { finish = resolve; })),
  };
  const service = new UworkMobileService(() => api);
  const close = service.subscribe(vi.fn());
  const leave = service.subscribe(vi.fn());
  await Promise.resolve();
  expect(api.state).toHaveBeenCalledTimes(1);
  expect(api.onChange).toHaveBeenCalledTimes(1);
  expect(api.setEnabled).not.toHaveBeenCalled();
  const pending = service.toggle(off);
  await service.toggle(off);
  api.onChange.mock.calls[0][0]();
  finish(waiting);
  await pending;
  await service.toggle(off);
  expect(api.setEnabled).toHaveBeenCalledExactlyOnceWith(true, off.generation);
  expect(service.getSnapshot().state).toBe(nextAccount);
  close();
  expect(service.getSnapshot().state).toBe(nextAccount);
  leave();
  expect(service.getSnapshot().state).toBeNull();
  expect(api.onChange.mock.results[0].value).toHaveBeenCalledOnce();
});

test('stopping uses the displayed generation and failed IPC only offers a fresh read', async () => {
  const api = {
    state: vi.fn().mockResolvedValueOnce(waiting).mockResolvedValue(off),
    onChange: () => vi.fn(),
    setEnabled: vi.fn().mockRejectedValue(new Error('transport failed')),
  };
  const service = new UworkMobileService(() => api);
  const close = service.subscribe(vi.fn());
  await Promise.resolve();
  await service.toggle(waiting);
  expect(service.getSnapshot()).toEqual({ state: null, busy: false, error: 'remoteSettingsUnconfirmed' });
  await service.refresh();
  expect(service.getSnapshot().state).toBe(off);
  expect(api.setEnabled).toHaveBeenCalledExactlyOnceWith(false, off.generation);
  close();
});
