import { createHash, generateKeyPairSync, type KeyObject, sign } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

import { afterEach, expect, test, vi } from 'vitest';

import { ReleaseChannel, releaseManifestUrl, verifiedManifest } from '../src/main/uwork/updateManifest';

const require = createRequire(import.meta.url);
type Files = Record<string, { sha256: string; size: number }>;
interface Store {
  get(key: string): Promise<{ content: Buffer }>;
  put(key: string, data: Buffer | string, options: { headers: Record<string, string> }): Promise<void>;
}
const { verifyFiles, installers, version } = require('../scripts/uwork-release/release.cjs') as {
  verifyFiles(dir: string): Promise<Files>;
  installers: string[];
  version: string;
};
const { releaseDocument, mirrorRelease, checkPrevious } = require('../scripts/uwork-release/mirror.cjs') as {
  releaseDocument(files: Files, commit: string, privateKey: KeyObject, publicKey: string): Buffer;
  mirrorRelease(client: Store, dir: string, files: Files, bytes: Buffer, fetcher: typeof fetch, key: string): Promise<void>;
  checkPrevious(previous: Buffer | null, candidate: Buffer, key: string): void;
};
const { publishPage } = require('../scripts/uwork-release/download-page.cjs') as {
  publishPage(client: Store, github: unknown, fetcher: typeof fetch, publicKey: string): Promise<{
    content: Buffer;
    manifestHash: string;
  }>;
};
const revision = 'd'.repeat(40);
const latest = ReleaseChannel.prefix + 'latest.json';
const page = ReleaseChannel.prefix + 'index.html';
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const key = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
const roots: string[] = [];
afterEach(() => {
  for (const dir of roots.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

async function fixture() {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uwork-oss-'));
  roots.push(dir);
  for (const name of installers) {
    fs.writeFileSync(path.join(dir, name), name);
    const digest = createHash('sha256').update(name).digest('hex');
    fs.writeFileSync(path.join(dir, name + '.sha256'), digest + '  ' + name + '\n');
  }
  const files = await verifyFiles(dir);
  const bytes = releaseDocument(files, revision, privateKey, key);
  const objects = new Map<string, Buffer>();
  const client: Store = {
    async get(name) {
      const content = objects.get(name);
      if (!content) throw Object.assign(new Error('missing'), { status: 404, code: 'NoSuchKey' });
      return { content };
    },
    async put(name, data, { headers }) {
      if (objects.has(name) && headers['x-oss-forbid-overwrite'] === 'true') {
        throw Object.assign(new Error('conflict'), { status: 409, code: 'FileAlreadyExists' });
      }
      objects.set(name, typeof data === 'string' ? fs.readFileSync(data) : data);
    },
  };
  const read: typeof fetch = async (url, options) => {
    const target = new URL(String(url));
    expect(target.origin).toBe(new URL(releaseManifestUrl).origin);
    expect(target.search).toBe('');
    expect(options).toMatchObject({ credentials: 'omit', redirect: 'error', cache: 'no-store' });
    const data = objects.get(target.pathname.slice(1));
    if (data && new Headers(options?.headers).get('range') === 'bytes=0-0') {
      return new Response(new Uint8Array(data.subarray(0, 1)), {
        status: 206, headers: { 'Content-Range': 'bytes 0-0/' + data.length },
      });
    }
    return data ? new Response(new Uint8Array(data)) : new Response(null, { status: 404 });
  };
  const run = (reader = read) => mirrorRelease(client, dir, files, bytes, reader, key);
  const github = {
    id: 42, draft: false, prerelease: false, tag_name: 'uwork-v' + version, published_at: '2026-01-01',
    target_commitish: revision,
    assets: Object.entries(files).map(([name, file], id) => ({
      id, name, state: 'uploaded', size: file.size, digest: 'sha256:' + file.sha256,
    })),
  };
  return { dir, files, bytes, objects, read, run, github, client };
}

test('publishes exactly six objects before the pointer and all clients verify the same public manifest', async () => {
  const { run, objects, files, bytes } = await fixture();
  await run();
  expect(objects.size).toBe(7);
  expect(Array.from(objects.keys()).at(-1)).toBe(latest);
  for (const { platform, arch } of ReleaseChannel.targets) {
    const item = verifiedManifest(bytes, platform, arch, key);
    expect(item.version).toBe(version);
    expect(item.sha256).toBe(files[item.filename].sha256);
    expect(objects.has(new URL(item.url).pathname.slice(1))).toBe(true);
    expect(objects.has(new URL(item.url).pathname.slice(1) + '.sha256')).toBe(true);
  }
  await run();
  expect(objects.size).toBe(7);
  expect(() => verifiedManifest(bytes, 'darwin', 'arm64')).toThrow();
});

test('a partial public read never promotes the new version and retries reuse the identical files', async () => {
  const { run, objects, read } = await fixture();
  await expect(run((url, options) => String(url).endsWith('.exe')
    ? Promise.resolve(new Response(null, { status: 403 })) : read(url, options))).rejects.toThrow('403');
  expect(objects.has(latest)).toBe(false);
  await run();
  expect(objects.has(latest)).toBe(true);
});

test('publishing cannot silently replace an existing installer, even when the size matches', async () => {
  const { files, objects, run } = await fixture();
  const name = installers[0];
  const object = ReleaseChannel.prefix + version + '/' + name;
  const different = Buffer.alloc(files[name].size);
  objects.set(object, different);
  await expect(run()).rejects.toThrow('digest mismatch');
  expect(objects.get(object)).toEqual(different);
  expect(objects.has(latest)).toBe(false);
});

test('a rollback, an unsigned existing pointer and a changed release with the same version all stop publication', async () => {
  const { bytes, files, objects, run } = await fixture();
  const future = { ...JSON.parse(bytes.toString()).release, version: '2099.12.31' };
  const signature = sign(null, Buffer.from(JSON.stringify(future)), privateKey).toString('base64');
  const newer = Buffer.from(JSON.stringify({ release: future, signature }));
  objects.set(latest, newer);
  await expect(run()).rejects.toThrow('downgrade');
  expect(objects.size).toBe(1);
  expect(() => checkPrevious(Buffer.from('{}'), bytes, key)).toThrow();
  expect(() => checkPrevious(bytes, releaseDocument(files, 'f'.repeat(40), privateKey, key), key)).toThrow('changed');
  expect(() => releaseDocument(files, revision, generateKeyPairSync('ed25519').privateKey, key)).toThrow();
  delete files[installers[2]];
  expect(() => releaseDocument(files, revision, privateKey, key)).toThrow();
});

test('the employee page comes from OSS and contains exactly three verified direct downloads', async () => {
  const { run, client, objects, github, read, files, bytes } = await fixture();
  await run();
  const put = vi.spyOn(client, 'put');
  const { content, manifestHash } = await publishPage(client, github, read, key);
  expect(put).toHaveBeenCalledExactlyOnceWith(page, content, expect.objectContaining({ mime: 'text/html; charset=utf-8' }));
  expect(objects.get(page)).toEqual(content);
  expect(objects.get(latest)).toEqual(bytes);
  expect(manifestHash).toBe(createHash('sha256').update(bytes).digest('hex'));
  const html = content.toString();
  expect(html).not.toMatch(/<script|{{|[?&]Signature=/i);
  const urls = installers.map(name => new URL(version + '/' + name, releaseManifestUrl).href);
  expect(Array.from(html.matchAll(/class="button" href="([^"]+)"/g), match => match[1])).toEqual(urls);
  for (const [i, url] of urls.entries()) {
    expect(html).toContain('href="' + url + '.sha256"');
    expect(html).toContain(files[installers[i]].sha256);
  }
  expect((await publishPage(client, github, read, key)).content).toEqual(content);
});

test('a missing installer, bad checksum or changed pointer preserves the previous page', async () => {
  const { run, client, objects, github, read } = await fixture();
  await run();
  const previous = Buffer.from('previous page');
  objects.set(page, previous);
  for (const unavailable of [installers[0], installers[1] + '.sha256', latest]) {
    const partial: typeof fetch = async (url, options) => String(url).endsWith(unavailable)
      ? new Response(null, { status: 403 }) : read(url, options);
    await expect(publishPage(client, github, partial, key)).rejects.toThrow();
    expect(objects.get(page)).toEqual(previous);
  }
  const checksum = ReleaseChannel.prefix + version + '/' + installers[2] + '.sha256';
  objects.set(checksum, Buffer.alloc(objects.get(checksum)!.length));
  await expect(publishPage(client, github, read, key)).rejects.toThrow('digest mismatch');
  expect(objects.get(page)).toEqual(previous);
});

test('the page rejects drafts, stale metadata, tampering and a failed OSS readback', async () => {
  const { run, client, objects, github, bytes, read } = await fixture();
  await run();
  for (const change of [{ draft: true }, { prerelease: true }, { target_commitish: 'f'.repeat(40) }]) {
    await expect(publishPage(client, { ...github, ...change }, read, key)).rejects.toThrow();
  }
  const envelope = JSON.parse(bytes.toString());
  objects.set(latest, Buffer.from(JSON.stringify({ ...envelope, signature: envelope.signature + '!' })));
  await expect(publishPage(client, github, read, key)).rejects.toThrow('Untrusted');
  envelope.release.packages[0].filename = '../redirect.html';
  objects.set(latest, Buffer.from(JSON.stringify(envelope)));
  await expect(publishPage(client, github, read, key)).rejects.toThrow('Untrusted');
  envelope.signature = sign(null, Buffer.from(JSON.stringify(envelope.release)), privateKey).toString('base64');
  objects.set(latest, Buffer.from(JSON.stringify(envelope)));
  await expect(publishPage(client, github, read, key)).rejects.toThrow('invalid release package');
  expect(objects.has(page)).toBe(false);
  objects.set(latest, bytes);
  const broken: Store = { ...client, get: async name => name === page ? { content: Buffer.alloc(0) } : client.get(name) };
  await expect(publishPage(broken, github, read, key)).rejects.toThrow('readback');
});
