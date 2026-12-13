import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, test } from 'vitest';

import channel from '../src/main/uwork/releaseChannel.json';

const load = createRequire(import.meta.url);
type Digests = Record<string, { sha256: string; size: number }>;
const { tag, version, installers, verifyFiles, verifyRelease } = load('../scripts/uwork-release/release.cjs') as {
  tag: string;
  version: string;
  installers: string[];
  verifyFiles(dir: string): Promise<Digests>;
  verifyRelease(input: unknown, draft: boolean, commit: string, files?: Digests): void;
};
const { enterpriseInstaller } = load('../scripts/uwork-release/nsis.cjs') as { enterpriseInstaller(): string };
const revision = 'e'.repeat(40);
const temp: string[] = [];

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uwork-release-'));
  temp.push(dir);
  for (const name of installers) {
    const file = path.join(dir, name);
    const bytes = Buffer.from('payload ' + name);
    fs.writeFileSync(file, bytes);
    fs.writeFileSync(file + '.sha256', createHash('sha256').update(bytes).digest('hex') + '  ' + name + '\n');
  }
  return dir;
}

afterEach(() => {
  for (const dir of temp.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('UWork enterprise release', () => {
  test('always collects three native installers with matching checksums', async () => {
    expect(installers).toEqual([
      'UWork-Enterprise-' + version + '-mac-arm64.dmg',
      'UWork-Enterprise-' + version + '-win-x64.exe',
      'UWork-Enterprise-' + version + '-linux-x64.AppImage',
    ]);
    const dir = fixture();
    expect(Object.keys(await verifyFiles(dir))).toHaveLength(6);
    fs.unlinkSync(path.join(dir, installers[1]));
    await expect(verifyFiles(dir)).rejects.toThrow('three');
    const changed = fixture();
    fs.appendFileSync(path.join(changed, installers[0]), 'x');
    await expect(verifyFiles(changed)).rejects.toThrow('checksum');
    const extra = fixture();
    fs.writeFileSync(path.join(extra, 'test.ticket'), 'extra data');
    await expect(verifyFiles(extra)).rejects.toThrow('three');
    const mismatched = fixture();
    fs.copyFileSync(path.join(mismatched, installers[1] + '.sha256'), path.join(mismatched, installers[2] + '.sha256'));
    await expect(verifyFiles(mismatched)).rejects.toThrow('checksum');
  });

  test('gates draft publication and OSS copy on the exact matching GitHub release and uploaded assets', async () => {
    const files = await verifyFiles(fixture());
    const assets = Object.entries(files).map(([name, { size, sha256 }], i) => ({
      id: i + 1, name, size, state: 'uploaded', digest: 'sha256:' + sha256,
    }));
    const draft = { id: 42, draft: true, prerelease: false, tag_name: tag, target_commitish: revision, assets };
    const published = { ...draft, draft: false, published_at: '2026-12-13T01:30:00Z' };
    expect(() => verifyRelease(draft, true, revision, files)).not.toThrow();
    expect(() => verifyRelease(published, false, revision, files)).not.toThrow();
    expect(() => verifyRelease(draft, false, revision, files)).toThrow();
    expect(() => verifyRelease(published, true, revision, files)).toThrow();
    for (const change of [
      { published_at: null }, { target_commitish: 'a'.repeat(40) }, { prerelease: true },
      { tag_name: 'unrelated' }, { assets: assets.slice(1) }, { assets: [...assets.slice(1), assets[1]] },
      { assets: [{ ...assets[0], digest: assets[1].digest }, ...assets.slice(1)] },
      { assets: [{ ...assets[0], size: 2 * 1024 ** 3 }, ...assets.slice(1)] },
      { assets: [{ ...assets[0], state: 'open' }, ...assets.slice(1)] },
    ]) {
      expect(() => verifyRelease({ ...published, ...change }, false, revision, files)).toThrow();
    }
  });

  test('isolates the Windows and Linux install identities and keeps required resources in each build', () => {
    const config = load('../scripts/uwork-release/builder.cjs');
    expect(config.appId).toBe(channel.product);
    expect(config.mac.appId).toBe(channel.product);
    expect(config.protocols).toEqual([]);
    expect(config.publish).toBeNull();
    expect(config.nsis.artifactName).toBe(installers[1]);
    expect(config.linux.artifactName).toBe(installers[2]);
    expect(config.win.target).toEqual(['nsis']);
    expect(config.win.executableName).toBe('UWork Enterprise');
    expect(config.win.sign).toBeUndefined();
    const resources = (target: { extraResources: { to: string }[] }) => target.extraResources.map(item => item.to);
    for (const target of [config.mac, config.win, config.linux]) {
      expect(resources(target)).toEqual(expect.arrayContaining([
        'SKILLs', 'dsh-bundles/lobsterai-host', 'dsh-bundles/lobsterai-channels', 'tray',
      ]));
    }
    expect(resources(config.win)).toEqual(expect.arrayContaining(['mingit', 'python-win']));
    expect(resources(config.linux)).not.toContain('python-win');
    const nsis = enterpriseInstaller();
    expect(nsis).toContain('!insertmacro LobsterRegisterOpenWith');
    expect(nsis).toContain('!insertmacro LobsterUnregisterOpenWith');
    expect(nsis).toContain('!insertmacro stopLobsterAIProcesses');
    expect(nsis).toContain('LOBSTER_APP_ASAR_BYTES');
    expect(nsis).toContain('$APPDATA\\UWork Enterprise\\skills-backup');
    expect(nsis).not.toMatch(/UninstallAnalytics|__FILEDIR__|nsis-uninstall-|\\LobsterAI\\|youdao\.com|CleanRemovedProfileIdentity/);
  });
});
