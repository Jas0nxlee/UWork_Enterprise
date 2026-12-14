import { hostname } from 'node:os';

import { app, type BrowserWindow, ipcMain, type IpcMainInvokeEvent } from 'electron';

import { CoworkIpcChannel } from '../../../shared/cowork/constants';
import { UworkMobileChannel } from '../../../shared/uwork/constants';
import type { UworkAccount } from '../../uwork/account';
import { createCommands, type MobileCommands } from '../../uwork/mobile/commands';
import { connectMobile } from '../../uwork/mobile/connection';
import { createMobileController } from '../../uwork/mobile/controller';
import { createMobileData, type MobileDesktop } from '../../uwork/mobile/data';

interface Deps extends MobileDesktop {
  account: Pick<UworkAccount, 'mobileSession' | 'state'>;
  window(): BrowserWindow | null;
  blocked(): boolean;
}

export function registerUworkMobileHandlers(deps: Deps) {
  const contents = () => {
    const win = deps.window();
    return win && !win.isDestroyed() && !win.webContents.isDestroyed() ? win.webContents : null;
  };
  const data = createMobileData(deps, () => deps.account.state().models, id =>
    contents()?.send(CoworkIpcChannel.SessionsChanged, { sessionIds: [id] }));
  let commands: MobileCommands | undefined;
  const controller = createMobileController({
    deviceName: hostname(), appVersion: app.getVersion(), blocked: deps.blocked, account: deps.account,
    connect: (relay, check) => connectMobile(relay, check, data, commands ??= createCommands(data)),
    changed() {
      if (!controller.state().enabled) commands = undefined;
      contents()?.send(UworkMobileChannel.Changed);
    },
  });
  function check(event: IpcMainInvokeEvent) {
    const sender = contents();
    if (!sender || sender !== event.sender || sender.mainFrame !== event.senderFrame) {
      throw new Error('UWork requires the main application window');
    }
  }
  const close = () => { void controller.stop(); };
  ipcMain.handle(UworkMobileChannel.State, event => {
    check(event);
    return controller.state();
  });
  ipcMain.handle(UworkMobileChannel.SetEnabled, (event, enabled: boolean, generation: string) => {
    check(event);
    const state = controller.setEnabled(enabled, generation);
    event.sender.removeListener('destroyed', close);
    if (state.enabled) event.sender.once('destroyed', close);
    return state;
  });
  return controller;
}
