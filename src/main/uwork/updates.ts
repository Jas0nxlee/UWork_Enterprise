import fs from 'node:fs';
import path from 'node:path';

import { app, BrowserWindow, session, shell } from 'electron';

import { AppUpdateIpc } from '../../shared/appUpdate/constants';
import { APP_UPDATE_DOWNLOAD_DIR_NAME } from '../appConstants';
import { downloadUpdate, installUpdate } from '../libs/appUpdateInstaller';
import { verifyMacBundle } from './macUpdate';
import { UworkUpdateFlow } from './updateFlow';
import { fetchRelease, ReleaseChannel, supportedTarget, type UpdatePackage, verifyInstaller } from './updateManifest';

function completionFile() {
  return path.join(app.getPath('userData'), 'uwork-installed-version');
}

async function cachePath(item: UpdatePackage) {
  const dir = path.join(app.getPath('userData'), APP_UPDATE_DOWNLOAD_DIR_NAME);
  await fs.promises.mkdir(dir, { mode: 0o700, recursive: true });
  if (!(await fs.promises.lstat(dir)).isDirectory()) throw new Error('Invalid update directory');
  return path.join(dir, item.filename);
}

async function cached(item: UpdatePackage): Promise<string | undefined> {
  const file = await cachePath(item);
  try {
    await verifyInstaller(file, item);
    return file;
  } catch {
    return undefined;
  }
}

export class UworkUpdates extends UworkUpdateFlow {
  constructor(policy: { active(): boolean; managedOff(): boolean }) {
    super({
      enabled: () => app.isPackaged && supportedTarget(process.platform, process.arch)
        && policy.active() && !policy.managedOff(),
      installed: () => app.getVersion(),
      current: () => fetchRelease((input, init) => session.defaultSession.fetch(String(input), init), process.platform, process.arch),
      cached,
      async download(item, source, progress) {
        const target = await cachePath(item);
        const { filePath } = await downloadUpdate(item.url, source, progress, item.size);
        try {
          await verifyInstaller(filePath, item);
          if (item.platform === ReleaseChannel.linuxPlatform) await fs.promises.chmod(filePath, 0o700);
          await fs.promises.rename(filePath, target);
          return target;
        } catch (error) {
          await fs.promises.unlink(filePath).catch(() => {});
          throw error;
        }
      },
      async install(item, file, assertAllowed) {
        if (file !== await cachePath(item)) throw new Error('Unexpected installer path');
        await verifyInstaller(file, item);
        assertAllowed();
        if (item.platform !== ReleaseChannel.macPlatform) {
          shell.showItemInFolder(file);
          return;
        }
        try {
          await installUpdate(file, { verifyMacBundle: async (source, target) => {
            await verifyMacBundle(source, item.version);
            await verifyMacBundle(target, app.getVersion());
            assertAllowed();
            fs.writeFileSync(completionFile(), item.version, { mode: 0o600, flag: 'wx' });
          } });
        } catch (error) {
          await fs.promises.unlink(completionFile()).catch(() => {});
          throw error;
        }
      },
      publish(state) {
        for (const win of BrowserWindow.getAllWindows()) {
          if (!win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send(AppUpdateIpc.StateChanged, state);
        }
      },
    });
  }

  consumeCompletedUpdateVersion(): string | null {
    try {
      const file = completionFile();
      const version = fs.readFileSync(file, 'utf8');
      fs.unlinkSync(file);
      if (version === app.getVersion()) return version;
    } catch { /* No completed install for this account. */ }
    return null;
  }
}
