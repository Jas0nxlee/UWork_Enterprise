import fs from 'node:fs';
import path from 'node:path';

import { app, BrowserWindow, session } from 'electron';

import {
  APP_UPDATE_FILE_INVALID_ERROR,
  type AppUpdateCheckResult,
  AppUpdateIpc,
  type AppUpdateRuntimeState,
  AppUpdateSource,
  AppUpdateStatus,
} from '../../shared/appUpdate/constants';
import { downloadUpdate, installUpdate } from '../libs/appUpdateInstaller';
import { verifyMacBundle } from './macUpdate';
import {
  isNewerBuild, readTestTicket, TestChannel, type TestManifest, verifiedManifest, verifyInstaller,
} from './updateManifest';

declare const __UWORK_TEST_RECIPIENT__: string;

function idle(): AppUpdateRuntimeState {
  return { status: AppUpdateStatus.Idle, source: null, info: null, progress: null,
    readyFilePath: null, readyFileHash: null, errorMessage: null };
}

async function fetchManifest(url: string): Promise<Buffer> {
  const response = await session.defaultSession.fetch(url, {
    credentials: 'omit', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(30000),
  });
  if (!response.ok || !response.body) throw new Error('Unavailable update manifest');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > TestChannel.maxManifestBytes) {
      await reader.cancel();
      throw new Error('Oversized update manifest');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

/**
 * The test enrollment belongs to this installation. Employee state is only
 * accessed after unlock. Never revive an upstream URL or a cached installer.
 */
export class UworkUpdates {
  private readonly base = app.getPath('userData');
  private state = idle();
  private ready?: TestManifest;

  constructor(private readonly policy: { active(): boolean; managedOff(): boolean }) {}

  private ticket() {
    if (!app.isPackaged || process.platform !== TestChannel.platform || process.arch !== TestChannel.arch
      || !this.policy.active() || this.policy.managedOff()) return null;
    return readTestTicket(this.base, typeof __UWORK_TEST_RECIPIENT__ === 'string' ? __UWORK_TEST_RECIPIENT__ : '');
  }

  enabled(): boolean { return !!this.ticket(); }

  getState(): AppUpdateRuntimeState { return this.state; }

  private set(state: AppUpdateRuntimeState) {
    this.state = state;
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send(AppUpdateIpc.StateChanged, state);
    }
  }

  private result(success: boolean): AppUpdateCheckResult {
    return { success, state: this.state, updateFound: !!this.state.info,
      ...(this.state.errorMessage ? { error: this.state.errorMessage } : {}) };
  }

  private fail(): AppUpdateCheckResult {
    this.ready = undefined;
    this.set({ ...this.state, status: AppUpdateStatus.Error, progress: null, readyFilePath: null,
      readyFileHash: null, errorMessage: APP_UPDATE_FILE_INVALID_ERROR });
    return this.result(false);
  }

  async checkNow(options?: { manual?: boolean }): Promise<AppUpdateCheckResult> {
    if (this.state.status === AppUpdateStatus.Checking || this.state.status === AppUpdateStatus.Downloading
        || this.state.status === AppUpdateStatus.Installing) return this.result(true);
    const ticket = this.ticket();
    if (!ticket || !isNewerBuild(ticket.version, app.getVersion())) {
      this.set(idle());
      return this.result(true);
    }
    if (this.ready?.sha256 === ticket.sha256) return this.result(true);
    const source = options?.manual ? AppUpdateSource.Manual : AppUpdateSource.Auto;
    this.set({ ...idle(), status: AppUpdateStatus.Checking, source });
    let file: string | undefined;
    try {
      const item = verifiedManifest(await fetchManifest(ticket.manifestUrl), ticket);
      if (this.ticket()?.manifestSha256 !== ticket.manifestSha256) throw new Error('Update disabled');
      const url = new URL(ticket.packageUrl);
      this.set({ ...this.state, status: AppUpdateStatus.Downloading,
        info: {
          latestVersion: item.version, date: item.version, url: url.origin + url.pathname,
          changeLog: {
            zh: { title: 'UWork ' + item.version, content: [] },
            en: { title: 'UWork ' + item.version, content: [] },
          },
        } });
      const result = await downloadUpdate(ticket.packageUrl, source, progress => {
        this.set({ ...this.state, progress });
      }, item.size);
      file = result.filePath;
      await verifyInstaller(file, item);
      if (this.ticket()?.manifestSha256 !== ticket.manifestSha256) throw new Error('Update disabled');
      this.ready = item;
      this.set({ ...this.state, status: AppUpdateStatus.Ready, readyFilePath: file, readyFileHash: item.sha256 });
      return this.result(true);
    } catch {
      if (file) await fs.promises.unlink(file).catch(() => {});
      return this.fail();
    }
  }

  retryDownload(): Promise<AppUpdateCheckResult> { return this.checkNow({ manual: true }); }

  private completionFile() { return path.join(app.getPath('userData'), 'uwork-installed-version'); }

  consumeCompletedUpdateVersion(): string | null {
    try {
      const file = this.completionFile();
      const version = fs.readFileSync(file, 'utf8');
      fs.unlinkSync(file);
      if (version === app.getVersion()) return version;
    } catch { /* No completed install for this account. */ }
    return null;
  }

  async installReadyUpdate(): Promise<AppUpdateCheckResult> {
    const item = this.ready;
    const file = this.state.readyFilePath;
    if (!item || !file || this.state.status !== AppUpdateStatus.Ready) return this.result(false);
    this.set({ ...this.state, status: AppUpdateStatus.Installing });
    try {
      const checkPolicy = () => {
        const ticket = this.ticket();
        if (ticket?.sha256 !== item.sha256 || ticket.version !== item.version || ticket.commit !== item.commit
            || !isNewerBuild(item.version, app.getVersion())) throw new Error('Update no longer permitted');
      };
      checkPolicy();
      await verifyInstaller(file, item);
      await installUpdate(file, { verifyMacBundle: async (source, target) => {
        await verifyMacBundle(source, item.version);
        await verifyMacBundle(target, app.getVersion());
        checkPolicy();
        fs.writeFileSync(this.completionFile(), item.version, { mode: 0o600, flag: 'wx' });
      } });
      return this.result(true);
    } catch {
      await fs.promises.unlink(this.completionFile()).catch(() => {});
      await fs.promises.unlink(file).catch(() => {});
      return this.fail();
    }
  }
}
