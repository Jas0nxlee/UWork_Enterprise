import { expect, test, vi } from 'vitest';

import { AppUpdateFailure, AppUpdateSource, AppUpdateStatus } from '../../shared/appUpdate/constants';
import { UworkUpdateFlow } from './updateFlow';
import { ReleaseChannel, type UpdatePackage } from './updateManifest';

const item: UpdatePackage = {
  platform: ReleaseChannel.macPlatform, arch: ReleaseChannel.macArch, version: '2026.12.13', sha256: 'b'.repeat(64),
  filename: 'test.dmg', size: 120, url: 'https://example.com/test.dmg', commit: 'c'.repeat(40),
};
function fixture() {
  const runtime = {
    enabled: vi.fn(() => true),
    installed: vi.fn(() => '2026.12.12'),
    current: vi.fn(async () => item),
    cached: vi.fn(async (): Promise<string | undefined> => undefined),
    download: vi.fn(async () => 'local-package'),
    install: vi.fn(async () => {}),
    publish: vi.fn(),
  };
  return { runtime, flow: new UworkUpdateFlow(runtime) };
}

test('checks coalesce and notify without starting a download, followed by two explicit user decisions', async () => {
  const { runtime, flow } = fixture();
  const [a, b] = await Promise.all([flow.checkNow(), flow.checkNow()]);
  expect(runtime.current).toHaveBeenCalledTimes(1);
  expect(a).toEqual(b);
  expect(a.state).toMatchObject({ source: AppUpdateSource.Auto, status: AppUpdateStatus.Available, readyFilePath: null });
  expect(runtime.download).not.toHaveBeenCalled();
  expect((await flow.installReadyUpdate()).success).toBe(false);
  expect(runtime.install).not.toHaveBeenCalled();
  const gate = Promise.withResolvers<string>();
  runtime.download.mockReturnValueOnce(gate.promise);
  const response = await flow.retryDownload();
  expect(response.state.status).toBe(AppUpdateStatus.Downloading);
  await Promise.all([flow.checkNow(), flow.retryDownload()]);
  expect(runtime.download).toHaveBeenCalledOnce();
  gate.resolve('verified');
  await vi.waitFor(() => expect(flow.getState().status).toBe(AppUpdateStatus.Ready));
  expect(runtime.install).not.toHaveBeenCalled();
  expect((await flow.installReadyUpdate()).success).toBe(true);
  expect(runtime.install).toHaveBeenCalledExactlyOnceWith(item, 'verified', expect.any(Function));
});

test('no access when disabled, and no notification for the same or an older release', async () => {
  const { runtime, flow } = fixture();
  runtime.enabled.mockReturnValue(false);
  await flow.checkNow({ manual: true });
  expect(runtime.current).not.toHaveBeenCalled();
  runtime.enabled.mockReturnValue(true);
  for (const v of [item.version, '2027.1.1']) {
    runtime.installed.mockReturnValue(v);
    expect((await flow.checkNow()).updateFound).toBe(false);
  }
  expect(runtime.cached).not.toHaveBeenCalled();
  expect(runtime.download).not.toHaveBeenCalled();
});

test('a failed check retries, a failed transfer is recoverable, and a disabled policy blocks installation', async () => {
  const { runtime, flow } = fixture();
  runtime.current.mockRejectedValueOnce(new Error('offline'));
  expect((await flow.checkNow()).error).toBe(AppUpdateFailure.Check);
  expect((await flow.checkNow({ manual: true })).state.source).toBe(AppUpdateSource.Manual);
  runtime.download.mockRejectedValueOnce(new Error('interrupted'));
  await flow.retryDownload();
  await vi.waitFor(() => expect(flow.getState().errorMessage).toBe(AppUpdateFailure.Download));
  await flow.retryDownload();
  await vi.waitFor(() => expect(flow.getState().status).toBe(AppUpdateStatus.Ready));
  runtime.current.mockRejectedValueOnce(new Error('offline'));
  expect((await flow.checkNow()).state.status).toBe(AppUpdateStatus.Ready);
  runtime.enabled.mockReturnValue(false);
  expect((await flow.installReadyUpdate()).success).toBe(false);
  expect(runtime.install).not.toHaveBeenCalled();
  expect(flow.getState().readyFilePath).toBeNull();
});

test('a cached, validated installer can be used after restart but an unverified replacement cannot', async () => {
  const { runtime, flow } = fixture();
  runtime.cached.mockResolvedValue('validated');
  expect((await flow.checkNow()).state.status).toBe(AppUpdateStatus.Ready);
  expect(runtime.download).not.toHaveBeenCalled();
  runtime.current.mockResolvedValueOnce({ ...item, sha256: 'f'.repeat(64) });
  expect((await flow.checkNow()).success).toBe(false);
  runtime.install.mockRejectedValueOnce(new Error('digest mismatch'));
  expect((await flow.installReadyUpdate()).error).toBe(AppUpdateFailure.Install);
  expect(flow.getState().readyFilePath).toBeNull();
});

test('an update prompt cannot approve a different version during a periodic check', async () => {
  const { runtime, flow } = fixture();
  await flow.checkNow();
  const next = Promise.withResolvers<UpdatePackage>();
  runtime.current.mockReturnValueOnce(next.promise);
  const poll = flow.checkNow();
  const userClick = flow.retryDownload();
  next.resolve({ ...item, version: '2027.1.1' });
  await poll;
  expect((await userClick).success).toBe(false);
  expect(runtime.download).not.toHaveBeenCalled();
  expect(flow.getState().info?.latestVersion).toBe('2027.1.1');
});

test.each(ReleaseChannel.targets.slice(1))('$platform shows the verified package and remains usable', async target => {
  const { runtime, flow } = fixture();
  runtime.current.mockResolvedValue({ ...item, platform: target.platform, arch: target.arch });
  runtime.cached.mockResolvedValue('verified-package');
  expect((await flow.checkNow()).state.info?.revealOnReady).toBe(true);
  expect((await flow.installReadyUpdate()).state.status).toBe(AppUpdateStatus.Ready);
  expect(runtime.install).toHaveBeenCalledOnce();
});
