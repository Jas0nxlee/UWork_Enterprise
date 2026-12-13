import fs from 'node:fs';
import path from 'node:path';

import { LegacyDirectoryStatus, LegacyPreviewStatus } from '../../../shared/uwork/constants';
import { PreviewError, type PreviewReader } from './reader';

export function legacyHomes(env: NodeJS.ProcessEnv, fallback: string, platform = process.platform) {
  const desktop = env.ZCODE_DESKTOP_HOME_DIR?.trim() || env.HOME?.trim() || env.USERPROFILE?.trim() || fallback;
  // The original writer expanded ~/ via os.homedir(), even when Desktop used another HOME.
  const historical = (platform === 'win32' ? env.USERPROFILE : env.HOME)?.trim() || fallback;
  return { desktop, historical };
}

export function networkPath(file: string) {
  return file.startsWith('\\\\') || file.startsWith('//');
}

export function directoryStatus(directory: string): LegacyDirectoryStatus {
  if (!path.isAbsolute(directory) || networkPath(directory)) return LegacyDirectoryStatus.Unchecked;
  try {
    return fs.statSync(directory, { throwIfNoEntry: false })?.isDirectory()
      ? LegacyDirectoryStatus.Available : LegacyDirectoryStatus.Missing;
  } catch {
    return LegacyDirectoryStatus.Unchecked;
  }
}

function configuredSessionDb(config?: Record<string, unknown>) {
  const storage = config?.storage;
  if (!storage || typeof storage !== 'object' || !('sessionDbPath' in storage)) return;
  if (typeof storage.sessionDbPath !== 'string' || !storage.sessionDbPath.trim()) {
    throw new PreviewError(LegacyPreviewStatus.Unsupported);
  }
  return storage.sessionDbPath.trim();
}

function projectConfigDirectories(workspace: string): string[] {
  if (networkPath(workspace)) return [];
  const directories = [];
  for (let dir = workspace; ; dir = path.dirname(dir)) {
    directories.push(dir);
    const marker = fs.statSync(path.join(dir, '.git'), { throwIfNoEntry: false });
    if (marker?.isDirectory() || marker?.isFile()) return directories.reverse();
    if (path.dirname(dir) === dir) return [workspace];
  }
}

export function resolveLegacyPaths(
  reader: PreviewReader,
  env: NodeJS.ProcessEnv,
  home: string,
  selected?: string,
) {
  const { desktop, historical } = legacyHomes(env, home);
  const settings = selected ? undefined : reader.json(path.join(desktop, '.uwork', 'v2', 'setting.json'));
  if (settings?.pendingDataDirectoryMigration) throw new PreviewError(LegacyPreviewStatus.PendingMove);
  const saved = settings?.dataBaseDir;
  if (saved != null && typeof saved !== 'string') throw new PreviewError(LegacyPreviewStatus.Unsupported);
  const base = (typeof saved === 'string' && saved.trim()) || env.UWORK_DATA_BASE_DIR?.trim()
    || env.ZCODE_DATA_BASE_DIR?.trim() || desktop;
  const root = selected && path.basename(selected) === '.uwork' ? selected : path.join(selected || base, '.uwork');
  const storage = (!selected && env.ZCODE_STORAGE_DIR?.trim()) || root;
  if (!path.isAbsolute(root) || !path.isAbsolute(storage)) throw new PreviewError(LegacyPreviewStatus.Unsupported);
  const cli = path.basename(storage) === 'cli' ? storage : path.join(storage, 'cli');
  const managed = path.join(cli, 'db', 'db.sqlite');
  const shared = path.join(historical, '.zcode', 'cli', 'db', 'db.sqlite');
  const index = path.join(root, 'v2', 'tasks-index.sqlite');
  const overrides = new Map<string, string | undefined>();
  const configPaths = new Map<string, string | undefined>();
  function configPath(file: string) {
    if (!configPaths.has(file)) configPaths.set(file, configuredSessionDb(reader.json(file)));
    return configPaths.get(file);
  }
  let environment: string | undefined;
  if (!selected) {
    for (const [key, value] of Object.entries(env)) {
      if (key === 'ZCODE_SESSION_DB_PATH' || key === 'ZCODE_SESSION_DB') environment = value?.trim();
    }
  }

  function sessionOverride(workspace: string) {
    if (overrides.has(workspace)) return overrides.get(workspace);
    let configured = environment;
    if (!configured) {
      configured = configPath(path.join(cli, 'config.json'));
      for (const directory of projectConfigDirectories(workspace)) {
        for (const filename of ['zcode.json', path.join('.zcode', 'config.json')]) {
          configured = configPath(path.join(directory, filename)) ?? configured;
        }
      }
    }
    const result = configured?.startsWith('~/') ? path.resolve(historical, configured.slice(2))
      : configured ? path.resolve(workspace, configured) : undefined;
    overrides.set(workspace, result);
    return result;
  }

  return { root, index, cli, managed, shared, sessionOverride };
}
