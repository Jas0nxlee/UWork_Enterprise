'use strict';

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { version } = require('../../package.json');

const repo = 'Jas0nxlee/UWork_Enterprise';
const installer = 'UWork-Enterprise-' + version + '-mac-arm64.dmg';

function gh(...args) {
  return execFileSync('gh', args, { encoding: 'utf8' }).trim();
}

function getDraft(id, commit) {
  if (!/^\d+$/.test(id) || !/^[0-9a-f]{40}$/.test(commit)) throw new Error('Invalid draft ID or revision');
  const release = JSON.parse(gh('api', 'repos/' + repo + '/releases/' + id));
  if (!release.draft || release.target_commitish !== commit
      || !release.tag_name.startsWith('uwork-test-' + version + '-')
      || !/^[a-z0-9.-]+$/.test(release.tag_name)) throw new Error('Expected the matching private test draft');
  const asset = release.assets.find(a => a.name === installer && a.state === 'uploaded');
  if (!asset || !/^sha256:[a-f0-9]{64}$/.test(asset.digest) || asset.size < 1 || asset.size > 4 * 1024 ** 3) {
    throw new Error('Test disk image or GitHub checksum missing');
  }
  return { release, asset, sha256: asset.digest.slice(7) };
}

function download(asset, dest) {
  const fd = fs.openSync(dest, 'wx', 0o600);
  try {
    execFileSync('gh', ['api', 'repos/' + repo + '/releases/assets/' + asset.id,
      '-H', 'Accept: application/octet-stream'], { stdio: ['ignore', fd, 'inherit'] });
  } finally {
    fs.closeSync(fd);
  }
}

if (require.main === module) {
  const { GITHUB_SHA, GITHUB_RUN_ID, GITHUB_RUN_ATTEMPT, GITHUB_OUTPUT, GITHUB_REPOSITORY, GITHUB_REF } = process.env;
  if (GITHUB_REPOSITORY !== repo || GITHUB_REF !== 'refs/heads/main') throw new Error('Unexpected source');
  if (process.argv[2] === 'create') {
    const tag = ['uwork-test', version, GITHUB_RUN_ID, GITHUB_RUN_ATTEMPT].join('-');
    const file = path.join(process.argv[3], installer);
    const checksum = fs.readFileSync(file + '.sha256', 'utf8').split(' ')[0];
    gh('release', 'create', tag, '-R', repo, '--draft', '--prerelease', '--target', GITHUB_SHA,
      '--title', 'UWork 企业版 ' + version + ' · Apple Silicon 内测',
      '--notes', '仅供内部验证。使用临时签名，未公证。请勿公开发布。', file, file + '.sha256');
    const id = gh('release', 'view', tag, '-R', repo, '--json', 'apiUrl', '-q', '.apiUrl').split('/').pop();
    const draft = getDraft(id, GITHUB_SHA);
    if (checksum !== draft.sha256 || fs.statSync(file).size !== draft.asset.size) throw new Error('Draft differs from build');
    fs.appendFileSync(GITHUB_OUTPUT, 'draft_id=' + id + '\n');
    console.log('Verified GitHub draft', id, tag, draft.sha256);
  } else if (process.argv[2] === 'fetch') {
    const { release, asset, sha256 } = getDraft(process.env.DRAFT_ID, GITHUB_SHA);
    const file = path.join(process.env.RUNNER_TEMP, installer);
    download(asset, file);
    fs.appendFileSync(GITHUB_OUTPUT, 'sha256=' + sha256 + '\ntag=' + release.tag_name + '\n');
  } else throw new Error('Expected create or fetch');
}

module.exports = { getDraft, download, installer, repo, version };
