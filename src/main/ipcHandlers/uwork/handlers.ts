import { type BrowserWindow, dialog, ipcMain, type IpcMainInvokeEvent } from 'electron';

import { LegacyPreviewStatus, UworkChannel } from '../../../shared/uwork/constants';
import type { LegacyPreview } from '../../../shared/uwork/types';
import type { UworkAccount } from '../../uwork/account';
import type { UsageMetric, UsagePeriod } from '../../uwork/gatewayTypes';
import { runLegacyPreview } from '../../uwork/legacyPreview/service';
import { installCompanySkill, listCompanySkills } from '../../uwork/market/service';

interface Deps {
  account: UworkAccount;
  window(): BrowserWindow | null;
  blocked(): boolean;
  confirmSignOut(): Promise<boolean>;
  install(zip: string, signal: AbortSignal, marketSlug: string): Promise<{ success: boolean; error?: string }>;
}

export function registerUworkHandlers(deps: Deps) {
  const { account } = deps;
  const checked = <T extends unknown[], R>(action: (...args: T) => R) =>
    (event: IpcMainInvokeEvent, ...args: T) => {
      const owner = deps.window();
      if (!owner || owner.isDestroyed() || event.sender !== owner.webContents || event.senderFrame !== owner.webContents.mainFrame) {
        throw new Error('UWork requires the main application window');
      }
      return action(...args);
    };
  ipcMain.handle(UworkChannel.state, checked(() => account.state()));
  let previewBusy = false;
  ipcMain.handle(UworkChannel.previewLegacy, checked(async (chooseDirectory?: boolean): Promise<LegacyPreview> => {
    const owner = deps.window();
    const generation = account.state().account?.generation;
    const authorized = () => owner && !owner.isDestroyed() && deps.window() === owner
      && !deps.blocked() && account.hasVerifiedSession() && account.state().account?.generation === generation;
    if (!generation || !authorized() || previewBusy) return { status: LegacyPreviewStatus.Unavailable };
    previewBusy = true;
    try {
      let selected: string | undefined;
      if (chooseDirectory === true) {
        const pick = await dialog.showOpenDialog(owner, { properties: ['openDirectory', 'showHiddenFiles'] });
        if (pick.canceled || !pick.filePaths[0] || !authorized()) return { status: LegacyPreviewStatus.Cancelled };
        selected = pick.filePaths[0];
      }
      const result = await runLegacyPreview(selected);
      return authorized() ? result : { status: LegacyPreviewStatus.Cancelled };
    } catch {
      return { status: LegacyPreviewStatus.Unavailable };
    } finally {
      previewBusy = false;
    }
  }));
  ipcMain.handle(UworkChannel.signIn, checked((org: string) => {
    if (!deps.blocked()) throw new Error('Sign out before changing accounts');
    return account.signIn(org, deps.window());
  }));
  ipcMain.handle(UworkChannel.signOut, checked(async () => {
    if (!account.hasVerifiedSession() || await deps.confirmSignOut()) account.signOut();
  }));
  ipcMain.handle(UworkChannel.models, checked((create: boolean, generation: string) => {
    if (typeof generation !== 'string') throw new Error('Enterprise account binding required');
    return account.sync(create === true, generation);
  }));
  ipcMain.handle(UworkChannel.overview, checked(() => account.overview()));
  ipcMain.handle(UworkChannel.usage, checked((period: UsagePeriod, metric: UsageMetric) => account.usage(period, metric)));
  ipcMain.handle(UworkChannel.catalog, checked(() => {
    if (deps.blocked()) throw new Error('Sign in to UWork to view skills');
    return listCompanySkills();
  }));
  ipcMain.handle(UworkChannel.install, checked((slug: string, version: string) => {
    if (deps.blocked()) throw new Error('Sign in to UWork to install skills');
    return installCompanySkill(slug, version, (zip, signal) => deps.install(zip, signal, slug));
  }));
}
