import { generateKeyPairSync, type KeyObject } from 'node:crypto';
import { createRequire } from 'node:module';

import { expect, test } from 'vitest';

import { parseTestTicket, TestChannel } from '../src/main/uwork/updateManifest';

const { encrypt, approve } = createRequire(import.meta.url)('../scripts/uwork-test/ticket.cjs') as {
  encrypt(ticket: unknown, publicKey: KeyObject): Buffer;
  approve(envelope: Buffer, key: KeyObject, expected: { version: string; sha256: string; commit: string }): string;
};

test('only the enrolled Mac can open a private draft invitation and authorize its matching image', () => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const recipient = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  const expected = { sha256: 'd'.repeat(64), version: '2026.12.12', commit: 'a'.repeat(40) };
  const base = 'https://' + TestChannel.host + TestChannel.prefix + expected.version + '/' + expected.sha256;
  const ticket = {
    ...expected, manifestSha256: '2'.repeat(64), expiresAt: Date.now() + 300000,
    manifestUrl: base + '.json?test=private', packageUrl: base + '.dmg?test=private',
  };
  const blob = encrypt(ticket, publicKey);
  expect(blob.includes('test=private')).toBe(false);
  const signed = approve(blob, privateKey, expected);
  expect(parseTestTicket(signed, recipient, Date.now())).toEqual(ticket);
  expect(() => approve(blob, privateKey, { ...expected, sha256: '0'.repeat(64) })).toThrow();
  expect(() => approve(blob, privateKey, { ...expected, commit: '0'.repeat(40) })).toThrow();
  expect(() => approve(blob, privateKey, { ...expected, version: '2026.12.11' })).toThrow();
  const other = generateKeyPairSync('rsa', { modulusLength: 2048 });
  expect(() => approve(blob, other.privateKey, expected)).toThrow();
  blob[blob.length - 1] ^= 1;
  expect(() => approve(blob, privateKey, expected)).toThrow();
});
