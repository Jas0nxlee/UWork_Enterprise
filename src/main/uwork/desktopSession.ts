import { randomUUID } from 'node:crypto';
import path from 'node:path';

import { app, BrowserWindow } from 'electron';

import { UworkChannel } from '../../shared/uwork/constants';
import { bindCoworkProjectOwner } from '../libs/coworkWorkingDirectory';
import type { UworkAccount } from './account';
import { UworkProfiles } from './profiles';
import type { VerifiedIdentity } from './protocol';

export class UworkDesktopSession {
  readonly profiles: UworkProfiles;
  login: BrowserWindow | null = null;
  private signedIn?: () => void;
  private current = false;
  private restart?: () => void;

  constructor() {
    this.profiles = new UworkProfiles(app.getPath('userData'));
    app.setPath('sessionData', this.profiles.browserDirectory);
  }

  get browser(): string { return this.profiles.browser; }
  get grant(): string | undefined { return this.profiles.grant; }

  bind(identity: VerifiedIdentity, encrypted?: string): string {
    const directory = this.profiles.bind(identity, encrypted);
    app.setPath('userData', directory);
    bindCoworkProjectOwner(path.basename(directory));
    this.current = true;
    return directory;
  }

  forget(): void {
    this.profiles.forget();
  }

  changed(verified: boolean): void {
    if (!verified && this.login && !this.login.isDestroyed()) this.login.webContents.send(UworkChannel.changed);
    if (verified) this.signedIn?.();
    else if (this.current) {
      this.current = false;
      this.restart?.();
    }
  }

  /** No employee DB, runtime, scheduled jobs or unrestricted preload before authentication. */
  async unlock(account: UworkAccount, options: {
    devUrl?: string;
    preload: string;
    renderer: string;
    restart: () => void;
  }): Promise<boolean> {
    this.restart = options.restart;
    if (this.profiles.grant) {
      await account.restore();
      if (account.hasVerifiedSession()) return true;
      // Chromium has already opened the previous sign-in's web storage. A
      // rejected/expired grant must return to a fresh process, never reuse it.
      this.profiles.forget();
      app.relaunch();
      app.exit(0);
      return false;
    }

    const win = new BrowserWindow({
      width: 1050, height: 710, minWidth: 620, minHeight: 510, show: false,
      autoHideMenuBar: true,
      webPreferences: {
        nodeIntegration: false, contextIsolation: true, sandbox: true,
        partition: 'uwork-login-' + randomUUID(),
        preload: path.join(path.dirname(options.preload), 'uworkLoginPreload.js'),
      },
    });
    this.login = win;
    const ready = new Promise<void>(resolve => { this.signedIn = resolve; });
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', event => event.preventDefault());
    win.webContents.session.setPermissionRequestHandler((_contents, _permission, done) => done(false));
    win.on('closed', () => {
      if (!this.current) app.exit(0);
    });
    win.once('ready-to-show', () => { if (!win.isDestroyed()) win.show(); });
    if (options.devUrl) await win.loadURL(new URL('uwork-login.html', options.devUrl).href);
    else await win.loadFile(path.join(options.renderer, 'uwork-login.html'));
    await ready;
    this.signedIn = undefined;
    win.hide();
    return account.hasVerifiedSession();
  }

  dismissLogin(): void {
    const win = this.login;
    this.login = null;
    if (win && !win.isDestroyed()) win.destroy();
  }
}
