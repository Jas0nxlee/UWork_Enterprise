import type { MobileApi, MobileState } from '@shared/uwork/mobile';

export const hasUworkMobile = () => typeof window !== 'undefined' && Boolean(window.electron?.uworkMobile);

interface MobileSnapshot {
  state: MobileState | null;
  busy: boolean;
  error: string | null;
}

const initial: MobileSnapshot = { state: null, busy: false, error: null };

/** Both entry points observe the same main-process connection. Opening either is read-only. */
export class UworkMobileService {
  private snapshot = initial;
  private listeners = new Set<() => void>();
  private stopListening?: () => void;
  private revision = 0;
  private subscription = 0;

  constructor(private readonly api: () => MobileApi = () => window.electron.uworkMobile) {}

  getSnapshot = () => this.snapshot;

  private publish(next: Partial<MobileSnapshot>) {
    this.snapshot = { ...this.snapshot, ...next };
    this.listeners.forEach(listener => listener());
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    if (this.listeners.size === 1) {
      const subscription = ++this.subscription;
      this.stopListening = this.api().onChange(() => {
        if (subscription === this.subscription) void this.refresh();
      });
      void this.refresh();
    }
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size) return;
      this.subscription++;
      this.revision++;
      this.stopListening?.();
      this.snapshot = initial;
    };
  };

  refresh = async () => {
    const revision = ++this.revision;
    try {
      const state = await this.api().state();
      if (revision === this.revision) this.publish({ state, error: null });
    } catch {
      if (revision === this.revision) this.publish({ state: null, error: 'remoteStateUnavailable' });
    }
  };

  async toggle(displayed: MobileState) {
    if (this.snapshot.busy || !displayed.generation || this.snapshot.state !== displayed) return;
    const revision = ++this.revision;
    const subscription = this.subscription;
    this.publish({ busy: true, error: null });
    try {
      const state = await this.api().setEnabled(!displayed.enabled, displayed.generation);
      // A notification may already have triggered a newer read, including an account change.
      if (revision === this.revision) this.publish({ state });
    } catch {
      if (revision === this.revision) this.publish({ state: null, error: 'remoteSettingsUnconfirmed' });
    } finally {
      if (subscription === this.subscription) this.publish({ busy: false });
    }
  }
}

export const uworkMobileService = new UworkMobileService();
