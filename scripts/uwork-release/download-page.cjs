'use strict';

const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const channel = require('../../src/main/uwork/releaseChannel.json');
const { createPublisher, currentManifest, readPublic, verifiedRelease } = require('./mirror.cjs');
const { verifyRelease, version } = require('./release.cjs');

const base = 'https://' + channel.host + '/' + channel.prefix;
const pointer = channel.prefix + 'latest.json';
const index = channel.prefix + 'index.html';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

function inventory(bytes, github, publicKey) {
  const release = verifiedRelease(bytes, publicKey);
  if (release.version !== version || release.packages?.length !== 3 || channel.targets.length !== 3) {
    throw new Error('The signed release does not match this build');
  }

  const files = {};
  const packages = channel.targets.map(({ platform, arch, suffix }) => {
    const name = 'UWork-Enterprise-' + version + '-' + suffix;
    const item = release.packages.find(p => p.platform === platform && p.arch === arch);
    if (!item || item.filename !== name || typeof item.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(item.sha256)
        || !Number.isSafeInteger(item.size) || item.size < 1) {
      throw new Error('Missing or invalid release package: ' + platform);
    }
    const checksum = Buffer.from(item.sha256 + '  ' + name + '\n');
    files[name] = { size: item.size, sha256: item.sha256 };
    files[name + '.sha256'] = { size: checksum.length, sha256: digest(checksum) };
    return { platform, name, url: base + version + '/' + name, ...files[name] };
  });
  verifyRelease(github, false, release.commit, files);
  return { packages, files };
}

function renderPage(packages) {
  const icon = size => fs.readFileSync(path.join(__dirname, '../../build/icons/png/', size + 'x' + size + '.png')).toString('base64');
  const values = new Map([['version', version], ['icon', icon(64)], ['hero', icon(256)]]);
  for (const item of packages) {
    values.set(item.platform + '.url', item.url);
    values.set(item.platform + '.size', (item.size / 1e6).toFixed(1) + ' MB');
    values.set(item.platform + '.sha256', item.sha256);
  }
  // Only canonical URLs, validated hashes, numeric fields and local images enter the HTML.
  const template = fs.readFileSync(path.join(__dirname, 'download.html'), 'utf8');
  return Buffer.from(template.replace(/{{([^{}]+)}}/g, (_, field) => {
    if (!values.has(field)) throw new Error('Unknown download field: ' + field);
    return values.get(field);
  }));
}

async function checkDownload(item, files, fetcher) {
  const response = await fetcher(item.url, {
    credentials: 'omit', redirect: 'error', cache: 'no-store', headers: { Range: 'bytes=0-0' },
    signal: AbortSignal.timeout(30000),
  });
  await response.body?.cancel();
  if (response.status !== 206 || response.headers.get('content-range') !== 'bytes 0-0/' + item.size) {
    throw new Error('Package is unavailable or has changed: ' + item.name);
  }
  const checksum = item.name + '.sha256';
  await readPublic(channel.prefix + version + '/' + checksum, files[checksum], fetcher);
}

// The page follows the app's signed pointer. This job cannot publish a new app version.
async function publishPage(client, github, fetcher = fetch, publicKey = channel.publicKey) {
  const bytes = await currentManifest(client);
  if (!bytes) throw new Error('The release manifest is not published');
  const { packages, files } = inventory(bytes, github, publicKey);
  await Promise.all(packages.map(item => checkDownload(item, files, fetcher)));
  const page = renderPage(packages);
  const manifestHash = digest(bytes);
  await readPublic(pointer, { size: bytes.length, sha256: manifestHash }, fetcher);
  await client.put(index, page, {
    mime: 'text/html; charset=utf-8',
    headers: { 'Cache-Control': 'no-cache, must-revalidate' },
  });
  const { content } = await client.get(index);
  if (!content.equals(page)) throw new Error('OSS download page readback failed');
  return { content, manifestHash };
}

async function main() {
  const temp = process.env.RUNNER_TEMP;
  const github = JSON.parse(fs.readFileSync(path.join(temp, 'published-release.json'), 'utf8'));
  const { content, manifestHash } = await publishPage(createPublisher(), github);
  const folder = path.join(temp, 'uwork-page');
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, 'index.html'), content, { flag: 'wx' });
  const pageHash = digest(content);
  fs.appendFileSync(process.env.GITHUB_OUTPUT, 'page_hash=' + pageHash + '\nmanifest_hash=' + manifestHash + '\n');
  console.log('Verified three public installers and OSS page', index, version, pageHash);
}

if (require.main === module) main().catch(error => {
  // Keep SDK requests, credentials and response bodies out of the Actions log.
  const code = /^[A-Za-z]{1,64}$/.test(error?.code) ? error.code : 'Unavailable';
  console.error('Download page verification or upload failed', code, Number(error?.status) || 0);
  process.exitCode = 1;
});

module.exports = { inventory, renderPage, publishPage };
