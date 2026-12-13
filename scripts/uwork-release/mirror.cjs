'use strict';

// GitHub's public release is the source of the bytes. Publish the shared
// pointer last, after all six OSS objects are readable without credentials.
const { createHash, createPrivateKey, createPublicKey, sign, verify } = require('node:crypto');
const path = require('node:path');
const channel = require('../../src/main/uwork/releaseChannel.json');
const notes = require('./notes.json');
const { repo, version, installers, verifyFiles } = require('./release.cjs');

const publicBase = 'https://' + channel.host + '/';
const latest = channel.prefix + 'latest.json';
const sizeLimit = 16384;
class PublishingError extends Error {}

function validVersion(value) {
  if (!/^20\d\d\.([1-9]|1[012])\.([1-9]|[12]\d|3[01])$/.test(value)) return false;
  const [year, month, day] = value.split('.').map(Number);
  return new Date(Date.UTC(year, month - 1, day)).getUTCMonth() + 1 === month;
}

function releaseDocument(files, commit, privateKey, publicKey = channel.publicKey) {
  if (!validVersion(version) || !/^[0-9a-f]{40}$/.test(commit) || privateKey.asymmetricKeyType !== 'ed25519'
    || createPublicKey(privateKey).export({ type: 'spki', format: 'der' }).toString('base64') !== publicKey) {
    throw new PublishingError('Invalid release version, commit or metadata key');
  }
  const packages = channel.targets.map(({ platform, arch, suffix }) => {
    const filename = 'UWork-Enterprise-' + version + '-' + suffix;
    const info = files[filename];
    if (!installers.includes(filename) || !info || !files[filename + '.sha256'] || !/^[0-9a-f]{64}$/.test(info.sha256)
      || !Number.isSafeInteger(info.size) || info.size < 1 || info.size >= 2 * 1024 ** 3) {
      throw new PublishingError('Invalid or incomplete GitHub release');
    }
    return { platform, arch, filename, sha256: info.sha256, size: info.size };
  });
  const release = { product: channel.product, channel: channel.channel, version, commit, packages };
  if (notes.version === version) {
    for (const list of [notes.zh, notes.en]) {
      if (!Array.isArray(list) || list.length > 8
        || list.some(n => typeof n !== 'string' || !n.trim() || n.length > 240)) {
        throw new PublishingError('Invalid bilingual release notes');
      }
    }
    release.notes = { zh: notes.zh, en: notes.en };
  }
  const signature = sign(null, Buffer.from(JSON.stringify(release)), privateKey).toString('base64');
  const bytes = Buffer.from(JSON.stringify({ release, signature }) + '\n');
  if (bytes.length > sizeLimit) throw new PublishingError('Oversized manifest');
  return bytes;
}

function verifiedRelease(previous, publicKey = channel.publicKey) {
  if (previous.length > sizeLimit) throw new PublishingError('Oversized current manifest');
  const { release, signature } = JSON.parse(previous.toString('utf8'));
  const key = createPublicKey({ key: Buffer.from(publicKey, 'base64'), type: 'spki', format: 'der' });
  const proof = Buffer.from(signature, 'base64');
  if (key.asymmetricKeyType !== 'ed25519' || proof.toString('base64') !== signature
    || !verify(null, Buffer.from(JSON.stringify(release)), key, proof)
    || release.product !== channel.product || release.channel !== channel.channel || !validVersion(release.version)) {
    throw new PublishingError('Untrusted current manifest');
  }
  return release;
}

function checkPrevious(previous, candidate, publicKey) {
  if (previous === null) return;
  const release = verifiedRelease(previous, publicKey);
  if (release.version === version && previous.equals(candidate)) return;
  const parts = release.version.split('.').map(Number);
  const next = version.split('.').map(Number);
  const change = parts.findIndex((n, i) => n !== next[i]);
  if (change < 0 || next[change] < parts[change]) throw new PublishingError('Refusing a downgrade or changed version');
}

async function readPublic(key, info, fetcher) {
  const response = await fetcher(publicBase + key, {
    redirect: 'error', credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(900000),
  });
  if (response.status !== 200 || !response.body || (response.headers.has('content-length')
    && Number(response.headers.get('content-length')) !== info.size)) {
    await response.body?.cancel();
    throw new PublishingError('Anonymous read failed: ' + key + ' (HTTP ' + response.status + ')');
  }
  const hash = createHash('sha256');
  let length = 0;
  for await (const chunk of response.body) {
    length += chunk.length;
    if (length > info.size) throw new PublishingError('Oversized OSS object');
    hash.update(chunk);
  }
  if (length !== info.size || hash.digest('hex') !== info.sha256) throw new PublishingError('OSS digest mismatch: ' + key);
}

async function currentManifest(client) {
  try {
    return (await client.get(latest, { headers: { Range: 'bytes=0-' + sizeLimit } })).content;
  } catch (error) {
    if (error.status === 404 && error.code === 'NoSuchKey') return null;
    throw error;
  }
}

async function mirrorRelease(client, dir, files, bytes, fetcher = fetch, publicKey = channel.publicKey) {
  const before = await currentManifest(client);
  checkPrevious(before, bytes, publicKey);
  const jobs = await Promise.allSettled(installers.map(async name => {
    for (const file of [name, name + '.sha256']) {
      const key = channel.prefix + version + '/' + file;
      const info = files[file];
      try {
        await client.put(key, path.join(dir, file), {
          mime: file.endsWith('.sha256') ? 'text/plain' : 'application/octet-stream',
          headers: {
            'x-oss-forbid-overwrite': 'true',
            'Cache-Control': 'public, max-age=31536000, immutable',
            'Content-Disposition': 'attachment; filename="' + file + '"',
          },
        });
      } catch (error) {
        // Retry a partially completed sync only after reading the old bytes back.
        if (error.status !== 409 || error.code !== 'FileAlreadyExists') throw error;
      }
      await readPublic(key, info, fetcher);
      console.log('Verified anonymous download', file, info.size, info.sha256);
    }
  }));
  for (const result of jobs) if (result.status === 'rejected') throw result.reason;
  const existing = await currentManifest(client);
  checkPrevious(existing, bytes, publicKey);
  if (!existing?.equals(bytes)) {
    if (before ? !before.equals(existing ?? Buffer.alloc(0)) : existing !== null) {
      throw new PublishingError('Manifest changed during synchronization');
    }
    await client.put(latest, bytes, { mime: 'application/json', headers: {
      'Cache-Control': 'no-cache, no-store, max-age=0, must-revalidate',
      ...(existing ? {} : { 'x-oss-forbid-overwrite': 'true' }),
    } });
  }
  await readPublic(latest, { size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }, fetcher);
}

function createPublisher() {
  const env = process.env;
  const { UWORK_OSS_BUCKET: bucket, UWORK_OSS_ENDPOINT: endpoint, UWORK_OSS_REGION: region, UWORK_OSS_PREFIX: prefix } = env;
  if (env.GITHUB_REPOSITORY !== repo || env.GITHUB_REF !== 'refs/heads/main'
    || bucket !== 'uwork-enterprise-updates-bj' || endpoint !== 'https://oss-cn-beijing.aliyuncs.com'
    || region !== 'cn-beijing' || prefix !== channel.prefix || channel.host !== bucket + '.' + new URL(endpoint).hostname
    || !env.ALIYUN_SECURITY_TOKEN || !env.ALIYUN_ACCESS_KEY_ID || !env.ALIYUN_ACCESS_KEY_SECRET) {
    throw new PublishingError('OSS destination or temporary publisher identity is missing or invalid');
  }
  const OSS = require('ali-oss');
  return new OSS({
    accessKeyId: env.ALIYUN_ACCESS_KEY_ID, accessKeySecret: env.ALIYUN_ACCESS_KEY_SECRET,
    stsToken: env.ALIYUN_SECURITY_TOKEN, endpoint, region: 'oss-' + region,
    bucket, authorizationV4: true, secure: true, timeout: 900000,
  });
}

async function main() {
  const env = process.env;
  const dir = path.join(env.RUNNER_TEMP, 'uwork-public');
  const files = await verifyFiles(dir);
  const commit = env.UWORK_RELEASE_COMMIT || env.GITHUB_SHA;
  const privateKey = createPrivateKey({
    key: Buffer.from(env.UWORK_MANIFEST_PRIVATE_KEY, 'base64'), type: 'pkcs8', format: 'der',
  });
  delete env.UWORK_MANIFEST_PRIVATE_KEY;
  const bytes = releaseDocument(files, commit, privateKey);
  const client = createPublisher();
  await mirrorRelease(client, dir, files, bytes);
  console.log('Published all three UWork targets', version, commit, publicBase + latest);
}

if (require.main === module) main().catch(error => {
  // Never serialize SDK errors, request headers or cloud credentials.
  const code = /^[A-Za-z]{1,64}$/.test(error?.code) ? error.code : 'Unavailable';
  console.error('OSS release failed', error instanceof PublishingError ? error.message : code, Number(error?.status) || 0);
  process.exitCode = 1;
});

module.exports = {
  releaseDocument, mirrorRelease, checkPrevious, verifiedRelease, currentManifest, createPublisher, readPublic,
};
