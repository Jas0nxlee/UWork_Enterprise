import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { describe, expect, test } from 'vitest';

import {
  isNewerBuild, parseTestTicket, readTestTicket, TestChannel, verifiedManifest, verifyInstaller,
} from './updateManifest';

const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const recipient = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
const hash = (value: Buffer) => createHash('sha256').update(value).digest('hex');
const bytes = Buffer.from('mock image');
const manifest = {
  product: TestChannel.product, platform: TestChannel.platform, arch: TestChannel.arch, channel: TestChannel.channel,
  version: '2026.12.12', sha256: hash(bytes), size: bytes.length, commit: 'a'.repeat(40),
};
const prefix = 'https://' + TestChannel.host + TestChannel.prefix + manifest.version + '/' + manifest.sha256;
const raw = Buffer.from(JSON.stringify(manifest));
const now = Date.now();
const ticket = {
  manifestUrl: prefix + '.json?test=1', packageUrl: prefix + '.dmg?test=1', expiresAt: now + 300000,
  version: manifest.version, commit: manifest.commit, sha256: manifest.sha256, manifestSha256: hash(raw),
};
function seal(data: unknown) {
  const message = Buffer.from(JSON.stringify(data));
  return JSON.stringify({ payload: message.toString('base64'), signature: sign('sha256', message, privateKey).toString('base64') });
}

describe('private enterprise updates', () => {
  test('disabled by default, no reuse of legacy update state or downloaded bytes', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'uwork-channel-'));
    try {
      fs.writeFileSync(path.join(root, 'app-update.json'), JSON.stringify(ticket));
      expect(readTestTicket(root, recipient)).toBeNull();
      fs.writeFileSync(path.join(root, TestChannel.file), seal(ticket), { mode: 0o600 });
      expect(readTestTicket(root, '')).toBeNull();
      if (process.platform === TestChannel.platform) {
        expect(readTestTicket(root, recipient)).toEqual(ticket);
        fs.chmodSync(path.join(root, TestChannel.file), 0o644);
        expect(readTestTicket(root, recipient)).toBeNull();
      }
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });

  test('only a signed unexpired enrollment can select these two exact HTTPS objects', () => {
    const valid = seal(ticket);
    expect(parseTestTicket(valid, recipient, now)).toEqual(ticket);
    expect(() => parseTestTicket(valid, recipient, ticket.expiresAt)).toThrow();
    expect(() => parseTestTicket(valid.replace('"payload":"', '"payload":"ab'), recipient, now)).toThrow();
    for (const address of [
      'https://lobsterai.youdao.com/download.dmg', ticket.packageUrl.replace('test/', 'prod/'),
      ticket.packageUrl.replace('https:', 'http:'), ticket.packageUrl.replace('.com/', '.com:9443/'),
      ticket.packageUrl.replace('https://', 'https://user@'), ticket.packageUrl + '#fragment',
      ticket.packageUrl.replace('.dmg', '.exe'), ticket.packageUrl.replace(TestChannel.host, TestChannel.host + '.example.org'),
    ]) expect(() => parseTestTicket(seal({ ...ticket, packageUrl: address }), recipient, now)).toThrow();
  });

  test('rejects a mismatched product, platform, channel, digest, revision, version or size', () => {
    expect(verifiedManifest(raw, ticket)).toEqual(manifest);
    expect(() => verifiedManifest(Buffer.concat([raw, bytes]), ticket)).toThrow();
    for (const change of [
      { product: 'com.lobsterai.app' }, { platform: 'win32' }, { arch: 'x64' }, { channel: 'stable' },
      { sha256: '0'.repeat(64) }, { commit: '0'.repeat(40) }, { version: '2026.12.13' },
      { size: 0 }, { size: TestChannel.maxInstallerBytes + 1 },
    ]) {
      const next = Buffer.from(JSON.stringify({ ...manifest, ...change }));
      expect(() => verifiedManifest(next, { ...ticket, manifestSha256: hash(next) })).toThrow();
    }
  });

  test('only exact release builds can supersede the installed version', () => {
    expect(isNewerBuild(manifest.version, '2026.12.9')).toBe(true);
    expect(isNewerBuild(manifest.version, '2026.12.12-rc.1')).toBe(true);
    for (const value of [manifest.version, '2026.12.13', 'unknown', '2027.1.1-rc.1']) {
      expect(isNewerBuild(manifest.version, value)).toBe(false);
    }
    expect(isNewerBuild('2026.12.13-beta', manifest.version)).toBe(false);
  });

  test('detects replacement between download and installation, even at the same size', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'uwork-dmg-'));
    const file = path.join(root, 'fixture.dmg');
    try {
      fs.writeFileSync(file, bytes);
      await verifyInstaller(file, manifest);
      fs.writeFileSync(file, Buffer.alloc(bytes.length));
      await expect(verifyInstaller(file, manifest)).rejects.toThrow('digest');
      fs.writeFileSync(file, '');
      await expect(verifyInstaller(file, manifest)).rejects.toThrow('size');
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
});
