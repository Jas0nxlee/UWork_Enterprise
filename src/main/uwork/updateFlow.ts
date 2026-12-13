import {
  type AppUpdateCheckResult,
  type AppUpdateDownloadProgress,
  AppUpdateFailure,
  type AppUpdateRuntimeState,
  AppUpdateSource,
  AppUpdateStatus,
} from '../../shared/appUpdate/constants';
import { isNewerBuild, ReleaseChannel, type UpdatePackage } from './updateManifest';

interface UpdateRuntime {
  enabled(): boolean;
  installed(): string;
  current(): Promise<UpdatePackage>;
  cached(item: UpdatePackage): Promise<string | undefined>;
  download(item: UpdatePackage, source: AppUpdateSource, progress: (progress: AppUpdateDownloadProgress) => void): Promise<string>;
  install(item: UpdatePackage, file: string, assertAllowed: () => void): Promise<void>;
  publish(state: AppUpdateRuntimeState): void;
}

const idle = (): AppUpdateRuntimeState => ({
  status: AppUpdateStatus.Idle, source: null, info: null, progress: null,
  readyFilePath: null, readyFileHash: null, errorMessage: null,
});

// Only a manifest verified in the main process can select an installer. IPC
// reports user intent and cannot supply a version, path, URL or expected hash.
export class UworkUpdateFlow {
  private state = idle();
  private selected?: UpdatePackage;
  private pending?: Promise<AppUpdateCheckResult>;

  constructor(private readonly runtime: UpdateRuntime) {}

  enabled(): boolean { return this.runtime.enabled(); }
  getState(): AppUpdateRuntimeState { return this.state; }

  private set(state: AppUpdateRuntimeState) {
    this.state = state;
    this.runtime.publish(state);
  }

  private result(success: boolean, error?: string): AppUpdateCheckResult {
    return { success, state: this.state, updateFound: !!this.state.info, ...(error ? { error } : {}) };
  }

  private clear(): AppUpdateCheckResult {
    this.selected = undefined;
    this.set(idle());
    return this.result(true);
  }

  private ready(file: string, item: UpdatePackage, errorMessage: string | null = null) {
    this.set({ ...this.state, status: AppUpdateStatus.Ready, progress: null,
      readyFilePath: file, readyFileHash: item.sha256, errorMessage });
  }

  checkNow(options?: { manual?: boolean }): Promise<AppUpdateCheckResult> {
    if (this.pending) return this.pending;
    if (this.state.status === AppUpdateStatus.Downloading || this.state.status === AppUpdateStatus.Installing) {
      return Promise.resolve(this.result(true));
    }
    if (!this.enabled()) return Promise.resolve(this.clear());
    const source = options?.manual ? AppUpdateSource.Manual : AppUpdateSource.Auto;
    this.pending = this.check(source).finally(() => { this.pending = undefined; });
    return this.pending;
  }

  private async check(source: AppUpdateSource): Promise<AppUpdateCheckResult> {
    if (!this.selected) this.set({ ...idle(), status: AppUpdateStatus.Checking, source });
    try {
      const item = await this.runtime.current();
      if (!this.enabled() || !isNewerBuild(item.version, this.runtime.installed())) return this.clear();
      if (this.selected) {
        if (this.selected.version === item.version && this.selected.sha256 === item.sha256) return this.result(true);
        if (!isNewerBuild(item.version, this.selected.version)) throw new Error('Inconsistent release');
      }
      const cached = await this.runtime.cached(item);
      if (!this.enabled()) return this.clear();
      this.selected = item;
      this.set({
        ...idle(), source, status: cached ? AppUpdateStatus.Ready : AppUpdateStatus.Available,
        readyFilePath: cached ?? null, readyFileHash: cached ? item.sha256 : null,
        info: {
          latestVersion: item.version, date: item.version.split('.').map(n => n.padStart(2, '0')).join('-'),
          url: item.url, revealOnReady: item.platform !== ReleaseChannel.macPlatform,
          changeLog: {
            zh: { title: 'UWork ' + item.version, content: item.notes?.zh ?? [] },
            en: { title: 'UWork ' + item.version, content: item.notes?.en ?? [] },
          },
        },
      });
      return this.result(true);
    } catch {
      if (!this.enabled()) return this.clear();
      // A failed periodic check must not discard an already verified package.
      if (!this.selected) this.set({ ...idle(), source, status: AppUpdateStatus.Error, errorMessage: AppUpdateFailure.Check });
      return this.result(false, AppUpdateFailure.Check);
    }
  }

  async retryDownload(): Promise<AppUpdateCheckResult> {
    const item = this.selected;
    if (this.pending) await this.pending;
    if (!this.enabled()) return this.clear();
    if (!item || this.selected !== item
      || (this.state.status !== AppUpdateStatus.Available && this.state.status !== AppUpdateStatus.Error)) {
      return this.result(false);
    }
    const source = this.state.source ?? AppUpdateSource.Manual;
    this.set({ ...this.state, status: AppUpdateStatus.Downloading, errorMessage: null, progress: null });
    // The renderer waits for the start acknowledgement, not a multi-minute transfer.
    void this.download(item, source);
    return this.result(true);
  }

  private async download(item: UpdatePackage, source: AppUpdateSource) {
    try {
      const file = await this.runtime.download(item, source, progress => {
        if (this.enabled()) this.set({ ...this.state, progress });
      });
      if (!this.enabled()) this.clear();
      else this.ready(file, item);
    } catch {
      if (!this.enabled()) this.clear();
      else this.set({ ...this.state, status: AppUpdateStatus.Error, errorMessage: AppUpdateFailure.Download, progress: null });
    }
  }

  async installReadyUpdate(): Promise<AppUpdateCheckResult> {
    const item = this.selected;
    const file = this.state.readyFilePath;
    if (this.pending) await this.pending;
    if (!item || this.selected !== item || !file || this.state.status !== AppUpdateStatus.Ready) return this.result(false);
    const assertAllowed = () => {
      if (!this.enabled() || this.selected !== item || !isNewerBuild(item.version, this.runtime.installed())) {
        throw new Error('Installation no longer permitted');
      }
    };
    try {
      assertAllowed();
      this.set({ ...this.state, status: AppUpdateStatus.Installing, errorMessage: null });
      await this.runtime.install(item, file, assertAllowed);
      if (item.platform !== ReleaseChannel.macPlatform) this.ready(file, item);
      return this.result(true);
    } catch {
      if (!this.enabled()) this.clear();
      else this.set({ ...this.state, status: AppUpdateStatus.Error, readyFileHash: null, readyFilePath: null,
        errorMessage: AppUpdateFailure.Install });
      return this.result(false, AppUpdateFailure.Install);
    }
  }
}
