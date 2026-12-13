import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { describe, expect, test, vi } from 'vitest';

import {
  fetchRelease, isNewerBuild, ReleaseChannel, releaseManifestUrl, supportedTarget, verifiedManifest, verifyInstaller,
} from './updateManifest';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const key = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
const bytes = Buffer.from('fixture');
const hash = createHash('sha256').update(bytes).digest('hex');
const version = '2026.12.13';
const packages = ReleaseChannel.targets.map(({ platform, arch, suffix }) => ({
  platform, arch, filename: 'UWork-Enterprise-' + version + '-' + suffix, size: bytes.length, sha256: hash,
}));
const release = { product: ReleaseChannel.product, channel: ReleaseChannel.channel, version, commit: 'a'.repeat(40), packages };
const [mac, windows, linux] = packages;

function seal(data: unknown) {
  return Buffer.from(JSON.stringify({
    release: data, signature: sign(null, Buffer.from(JSON.stringify(data)), privateKey).toString('base64'),
  }));
}

describe('public UWork updates', () => {
  test.each(ReleaseChannel.targets)('selects only the $platform $arch package, without a ticket', target => {
    const selected = verifiedManifest(seal(release), target.platform, target.arch, key);
    expect(selected.url).toBe('https://' + ReleaseChannel.host + '/' + ReleaseChannel.prefix + version
      + '/UWork-Enterprise-' + version + '-' + target.suffix);
    expect(supportedTarget(target.platform, target.arch)).toBe(true);
    expect(new URL(selected.url).search).toBe('');
  });

  test('rejects an unknown publisher, modified or oversized metadata, and the previous invitation format', () => {
    const msg = seal(release);
    expect(() => verifiedManifest(msg, mac.platform, mac.arch)).toThrow();
    expect(() => verifiedManifest(Buffer.from(msg.toString().replace(hash, '0'.repeat(64))), mac.platform, mac.arch, key)).toThrow();
    expect(() => verifiedManifest(Buffer.alloc(ReleaseChannel.maxManifestBytes + 1), mac.platform, mac.arch, key)).toThrow();
    expect(() => verifiedManifest(Buffer.from('{"payload":"legacy","signature":"old"}'), mac.platform, mac.arch, key)).toThrow();
    expect(() => verifiedManifest(msg, 'darwin', 'x64', key)).toThrow();
    expect(supportedTarget('linux', 'arm64')).toBe(false);
  });

  test('even a signed release must match product, channel, revision, filenames, size and the complete matrix', () => {
    for (const override of [
      { product: 'com.lobsterai.app' }, { channel: 'test' }, { commit: 'short' }, { version: '2026.2.30' },
      { packages: [mac, windows] }, { packages: [mac, mac, linux] }, { url: 'https://example.com' },
      { packages: [mac, windows, { ...linux, filename: '../attack.AppImage' }] },
      { packages: [mac, windows, { ...linux, size: 0 }] },
      { packages: [mac, windows, { ...linux, size: ReleaseChannel.maxInstallerBytes + 1 }] },
      { packages: [mac, windows, { ...linux, sha256: 'no' }] },
      { packages: [mac, { ...windows, arch: 'arm64' }, linux] },
      { packages: [{ ...mac, filename: windows.filename }, windows, linux] },
      { packages: [{ ...mac, url: 'https://example.com/install' }, windows, linux] },
    ]) expect(() => verifiedManifest(seal({ ...release, ...override }), mac.platform, mac.arch, key)).toThrow();
  });

  test('uses an anonymous, cache-free GET and refuses redirection, partial bodies or oversized responses', async () => {
    const mock = vi.fn(async () => new Response('not available', { status: 403 }));
    await expect(fetchRelease(mock, mac.platform, mac.arch)).rejects.toThrow();
    expect(mock).toHaveBeenCalledWith(releaseManifestUrl, expect.objectContaining({
      credentials: 'omit', redirect: 'error', cache: 'no-store',
    }));
    expect(mock).toHaveBeenCalledTimes(1);
    await expect(fetchRelease(async () => new Response('x', { status: 206 }), mac.platform, mac.arch)).rejects.toThrow();
    await expect(fetchRelease(async () => new Response(new Uint8Array(17000)), mac.platform, mac.arch)).rejects.toThrow('Oversized');
  });

  test('only real release dates can supersede an installed version, including a local release candidate', () => {
    expect(isNewerBuild(version, '2026.12.9')).toBe(true);
    expect(isNewerBuild(version, version + '-rc.1')).toBe(true);
    expect(isNewerBuild('2028.2.29', version)).toBe(true);
    for (const value of [version, '2026.12.14', 'unknown', '2027.1.1-rc.1']) {
      expect(isNewerBuild(version, value)).toBe(false);
    }
    for (const value of ['2027.2.29', '2027.1.1-beta', '2027.3.32', '2027.1.01']) {
      expect(isNewerBuild(value, version)).toBe(false);
    }
  });

  test('detects replacement, including a same-size replacement or a symbolic link', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'uwork-release-'));
    const file = path.join(root, mac.filename);
    try {
      fs.writeFileSync(file, bytes);
      await verifyInstaller(file, mac);
      if (process.platform !== 'win32') {
        fs.symlinkSync(file, file + '.link');
        await expect(verifyInstaller(file + '.link', mac)).rejects.toThrow('size');
      }
      fs.writeFileSync(file, Buffer.alloc(bytes.length));
      await expect(verifyInstaller(file, mac)).rejects.toThrow('digest');
      fs.writeFileSync(file, '');
      await expect(verifyInstaller(file, mac)).rejects.toThrow('size');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
