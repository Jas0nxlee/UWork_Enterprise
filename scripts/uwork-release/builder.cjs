'use strict';

const fs = require('node:fs');
const path = require('node:path');

const { version } = require('../../package.json');
const source = require('../electron-builder-config.cjs');
const { enterpriseInstaller } = require('./nsis.cjs');

const nsisInclude = path.resolve(__dirname, '../../build-tar/uwork-installer.nsh');
if (process.platform === 'win32') {
  fs.mkdirSync(path.dirname(nsisInclude), { recursive: true });
  fs.writeFileSync(nsisInclude, enterpriseInstaller(), 'utf8');
}

// The base builder has already moved shared assets into mac/win. Derive the
// Linux payload here, excluding Windows-only Python and the console shim.
const linuxResources = source.win.extraResources.filter(resource =>
  resource.to !== 'python-win' && resource.to !== 'connector-cli/windows-hide.cjs');
const win = {
  ...source.win,
  target: ['nsis'],
  executableName: 'UWork Enterprise',
  extraResources: [...source.win.extraResources, { from: 'resources/mingit', to: 'mingit' }],
};
delete win.sign;

const productName = 'UWork 企业版';
module.exports = {
  ...source,
  appId: 'io.github.jas0nxlee.uwork.enterprise',
  productName,
  extraMetadata: {
    name: 'uwork-enterprise',
    productName,
    description: 'UWork Enterprise',
    author: { name: 'UWork Enterprise' },
  },
  protocols: [],
  publish: null,
  win,
  nsis: {
    ...source.nsis,
    include: nsisInclude,
    artifactName: 'UWork-Enterprise-' + version + '-win-x64.exe',
  },
  linux: {
    category: 'Office',
    target: ['AppImage'],
    executableName: 'uwork-enterprise',
    icon: 'build/icons/png',
    artifactName: 'UWork-Enterprise-' + version + '-linux-x64.AppImage',
    extraResources: linuxResources,
  },
};
