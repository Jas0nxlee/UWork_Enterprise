'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const asar = require('@electron/asar');

const { platforms, version, sha256 } = require('./release.cjs');
const { verifyPackagedRemoteWorkers } = require('../electron-builder-hooks.cjs');
const { experts } = require('../../src/main/uwork/engineering-experts.json');

const platform = process.platform;
const mac = platform === 'darwin';
const windows = platform === 'win32';
const target = platforms[platform]?.split('.')[0];

function verifyPayload(resources) {
  const archive = path.join(resources, 'app.asar');
  const json = file => JSON.parse(asar.extractFile(archive, path.normalize(file)).toString('utf8'));
  assert.equal(json('package.json').version, version);
  assert.equal(json('package.json').name, 'uwork-enterprise');
  assert.equal(json('dsh-runtime/runtime-build-info.json').target, target);
  for (const file of ['dist/uwork-login.html', 'dist-electron/uworkLoginPreload.js', 'dist-electron/main.js',
    'dsh-runtime/lib/bin.js', 'dsh-runtime/node_modules/@deepseek-ai/dsh-app-boot/package.json']) {
    assert(asar.statFile(archive, path.normalize(file)).size > 0, file);
  }
  verifyPackagedRemoteWorkers(archive);
  asar.uncacheAll();
  const required = [
    'dsh-bundles/lobsterai-host/package.json', 'dsh-bundles/lobsterai-channels/package.json',
    'app.asar.unpacked/dsh-runtime/package-manager/pnpm/package.json',
    'app.asar.unpacked/node_modules/better-sqlite3/prebuilds/' + platform + '-' + process.arch + '.node',
    'SKILLs/imap-smtp-email/node_modules/nodemailer/package.json', 'SKILLs/pptx/node_modules/sharp/package.json',
  ];
  if (windows) required.push('mingit/cmd/git.exe', 'python-win/python.exe');
  const defaults = JSON.parse(fs.readFileSync(path.join(resources, 'SKILLs/skills.config.json'), 'utf8')).defaults;
  for (const id of new Set(experts.flatMap(expert => expert.skillIds))) {
    assert(defaults[id]?.enabled, 'Disabled UWork expert skill: ' + id);
    required.push('SKILLs/' + id + '/SKILL.md');
  }
  for (const file of required) assert(fs.statSync(path.join(resources, file)).isFile(), file);
}

async function main() {
  assert(target && process.arch === (mac ? 'arm64' : 'x64'), 'Use a native runner for the target platform');
  const work = path.join(process.env.RUNNER_TEMP, 'uwork-build');
  const assets = path.join(process.env.RUNNER_TEMP, 'uwork-public');
  const name = 'UWork-Enterprise-' + version + '-' + platforms[platform];
  const image = path.join(work, name);
  if (mac) {
    execFileSync('bash', [path.join(__dirname, 'package.sh'), work], { stdio: 'inherit' });
    verifyPayload(path.join(work, 'image/UWork 企业版.app/Contents/Resources'));
  } else {
    execFileSync(process.execPath, [
      require.resolve('electron-builder/cli.js'), ...(windows ? ['--win', 'nsis'] : ['--linux', 'AppImage']),
      '--x64', '--config', path.join(__dirname, 'builder.cjs'), '--publish', 'never',
      '--config.electronDist=' + path.dirname(require('electron')),
    ], {
      stdio: 'inherit',
      env: { ...process.env, LOBSTERAI_BUILD_OUTPUT_DIR: work, CSC_IDENTITY_AUTO_DISCOVERY: 'false' },
    });
    const unpacked = path.join(work, windows ? 'win-unpacked' : 'linux-unpacked');
    verifyPayload(path.join(unpacked, 'resources'));
    const binary = path.join(unpacked, windows ? 'UWork Enterprise.exe' : 'uwork-enterprise');
    const output = execFileSync(binary, ['-p', 'process.platform+"-"+process.arch'], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, timeout: 30000, encoding: 'utf8',
    });
    assert.equal(output.trim(), platform + '-x64', 'Packaged Electron runtime mismatch');
    if (!windows) {
      execFileSync(image, ['--appimage-offset'], { timeout: 30000, stdio: 'inherit' });
    } else {
      const file = fs.openSync(image, 'r');
      try {
        const magic = Buffer.alloc(2);
        fs.readSync(file, magic);
        assert.equal(magic.toString(), 'MZ', 'Missing NSIS executable');
      } finally {
        fs.closeSync(file);
      }
    }
  }
  fs.mkdirSync(assets);
  const digest = await sha256(image);
  fs.renameSync(image, path.join(assets, name));
  fs.writeFileSync(path.join(assets, name + '.sha256'), digest + '  ' + name + '\n');
  console.log('Verified native package', name, digest);
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
