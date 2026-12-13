'use strict';

// GitHub is the source of truth for each three-platform release. A signed OSS
// manifest may only be generated from files downloaded back from a public tag.
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { version } = require('../../package.json');
const { targets } = require('../../src/main/uwork/releaseChannel.json');

const repo = 'Jas0nxlee/UWork_Enterprise';
const tag = 'uwork-v' + version;
const platforms = Object.fromEntries(targets.map(({ platform, suffix }) => [platform, suffix]));
const installers = Object.values(platforms).map(suffix => 'UWork-Enterprise-' + version + '-' + suffix);
const names = installers.flatMap(name => [name, name + '.sha256']);
const revision = /^[0-9a-f]{40}$/;
const maxSize = 2 * 1024 ** 3 - 1;

async function sha256(file) {
  const hash = createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

async function verifyFiles(dir) {
  const result = {};
  if (installers.length !== 3 || new Set(names).size !== 6) throw new Error('Invalid release target inventory');
  const entries = fs.readdirSync(dir);
  if (entries.length !== names.length || !names.every(name => entries.includes(name))) {
    throw new Error('Expected exactly three UWork installers and their SHA-256 files');
  }
  for (const name of names) {
    const file = path.join(dir, name);
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size <= 0 || stat.size > (name.endsWith('.sha256') ? 256 : maxSize)) {
      throw new Error('Invalid release file: ' + name);
    }
    result[name] = { sha256: await sha256(file), size: stat.size };
  }
  for (const name of installers) {
    const checksum = fs.readFileSync(path.join(dir, name + '.sha256'), 'utf8');
    if (checksum !== result[name].sha256 + '  ' + name + '\n') throw new Error('Bad checksum for ' + name);
  }
  return result;
}

function verifyRelease(release, draft, commit, files) {
  if (!revision.test(commit) || !Number.isSafeInteger(release.id) || release.draft !== draft
      || release.prerelease !== false || release.tag_name !== tag || release.target_commitish !== commit
      || release.assets.length !== names.length || (!draft && !release.published_at)) {
    throw new Error('Wrong UWork release, revision, publication state or asset count');
  }
  for (const name of names) {
    const asset = release.assets.find(item => item.name === name);
    if (!Number.isSafeInteger(asset?.id) || asset.state !== 'uploaded' || !/^sha256:[0-9a-f]{64}$/.test(asset.digest)
        || !Number.isSafeInteger(asset.size) || asset.size <= 0 || asset.size > (name.endsWith('.sha256') ? 256 : maxSize)
        || (files && (asset.size !== files[name].size || asset.digest !== 'sha256:' + files[name].sha256))) {
      throw new Error('GitHub asset missing or changed: ' + name);
    }
  }
}

function gh(...args) {
  return execFileSync('gh', args, { encoding: 'utf8' }).trim();
}

function api(route) {
  return JSON.parse(gh('api', 'repos/' + repo + '/' + route));
}

function resolvedCommit(ref) {
  return gh('api', 'repos/' + repo + '/commits/' + ref, '--jq', '.sha');
}

function requireCurrentHead(commit) {
  if (resolvedCommit('main') !== commit) throw new Error('main changed during packaging. Publish the new commit instead.');
}

async function publish(dir, commit) {
  const files = await verifyFiles(dir);
  requireCurrentHead(commit);
  // A retry can finish an interrupted draft from this exact commit. Never
  // replace assets in an already published release or retarget an existing tag.
  const existing = gh('api', 'repos/' + repo + '/releases', '--paginate',
    '--jq', '.[] | select(.tag_name == "' + tag + '") | .id');
  if (existing) {
    if (!/^\d+$/.test(existing)) throw new Error('Ambiguous release tag');
    const previous = api('releases/' + existing);
    if (!previous.draft || previous.prerelease || previous.target_commitish !== commit || previous.tag_name !== tag
        || previous.assets.some(asset => !names.includes(asset.name))) {
      throw new Error('Version already released or used by another commit. Bump the version or use sync_only.');
    }
  } else {
    gh('release', 'create', tag, '-R', repo, '--draft', '--target', commit,
      '--title', 'UWork 企业版 ' + version,
      '--notes', [
        '提供 macOS Apple Silicon（DMG）、Windows x64（离线安装程序）和 Linux x64（AppImage）。',
        '安装包可公开下载，使用时仍需企业微信登录。每个安装包均附 SHA-256 校验文件。',
        'Mac 仅使用本地临时签名，未经 Developer ID 签名和公证。Windows 安装包未签名，系统可能提示无法验证开发者。',
      ].join('\n\n'));
  }
  const id = gh('release', 'view', tag, '-R', repo, '--json', 'apiUrl', '--jq', '.apiUrl').split('/').pop();
  if (!/^\d+$/.test(id) || (existing && id !== existing)) throw new Error('Unexpected draft ID');
  const route = 'releases/' + id;
  const draft = api(route);
  if (!draft.draft || draft.tag_name !== tag || draft.target_commitish !== commit) throw new Error('Unexpected draft');
  gh('release', 'upload', tag, '-R', repo, '--clobber', ...names.map(name => path.join(dir, name)));
  verifyRelease(api(route), true, commit, files);
  requireCurrentHead(commit);
  const refs = api('git/matching-refs/tags/' + tag);
  if (refs.some(ref => ref.ref === 'refs/tags/' + tag && ref.object.sha !== commit)) throw new Error('Conflicting tag');
  gh('release', 'edit', tag, '-R', repo, '--draft=false', '--latest');
  verifyRelease(api(route), false, commit, files);
  if (resolvedCommit(tag) !== commit) throw new Error('Unexpected published revision');
  console.log('Published', tag, commit, 'with all six verified assets.', 'https://github.com/' + repo + '/releases/tag/' + tag);
}

async function fetchPublished(dir, head) {
  const commit = resolvedCommit(tag);
  if (!revision.test(commit)) throw new Error('Invalid published revision');
  if (commit !== head) {
    // Allow a mirror-only retry after a fix to this workflow on main.
    if (process.env.SYNC_ONLY !== 'true' || gh('api', 'repos/' + repo + '/compare/' + commit + '...' + head, '--jq', '.status') !== 'ahead') {
      throw new Error('The release tag does not match this main branch');
    }
  }
  const release = api('releases/tags/' + tag);
  verifyRelease(release, false, commit);
  fs.mkdirSync(dir, { recursive: true });
  for (const asset of release.assets) {
    const fd = fs.openSync(path.join(dir, asset.name), 'wx', 0o600);
    try {
      execFileSync('gh', ['api', 'repos/' + repo + '/releases/assets/' + asset.id,
        '-H', 'Accept: application/octet-stream'], { stdio: ['ignore', fd, 'inherit'] });
    } finally {
      fs.closeSync(fd);
    }
  }
  verifyRelease(release, false, commit, await verifyFiles(dir));
  if (resolvedCommit(tag) !== commit) throw new Error('Tag changed during download');
  fs.appendFileSync(process.env.GITHUB_OUTPUT, 'commit=' + commit + '\n');
  console.log('Verified published release', tag, commit, 'and all six downloaded assets.');
}

if (require.main === module) {
  const { GITHUB_REPOSITORY, GITHUB_REF, GITHUB_SHA, RUNNER_TEMP } = process.env;
  const [year, month, day] = version.split('.').map(Number);
  if (new Date(Date.UTC(year, month - 1, day)).getUTCMonth() + 1 !== month
      || GITHUB_REPOSITORY !== repo || GITHUB_REF !== 'refs/heads/main' || !revision.test(GITHUB_SHA)
      || !/^20\d\d\.(?:[1-9]|1[012])\.(?:[1-9]|[12]\d|3[01])$/.test(version)) throw new Error('Unexpected release context');
  const run = process.argv[2] === 'publish' ? publish : process.argv[2] === 'fetch' ? fetchPublished : undefined;
  if (!run) throw new Error('Expected publish or fetch');
  run(path.join(RUNNER_TEMP, 'uwork-public'), GITHUB_SHA).catch(error => {
    console.error('Release verification failed:', error.message);
    process.exitCode = 1;
  });
}

module.exports = { repo, version, tag, installers, platforms, verifyFiles, verifyRelease, sha256 };
