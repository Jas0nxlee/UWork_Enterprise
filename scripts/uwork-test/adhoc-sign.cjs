'use strict';

// Local consistency checks for the private Apple Silicon pilot only.
const { signAsync } = require('@electron/osx-sign');
const { execFileSync } = require('node:child_process');

exports.sign = async (options) => {
  if (process.platform !== 'darwin' || process.arch !== 'arm64') throw new Error('Unsupported test host');
  execFileSync('/usr/bin/xattr', ['-cr', options.app]);
  await signAsync({
    ...options, identity: '-', identityValidation: false, preAutoEntitlements: false,
    gatekeeperAssess: false,
    optionsForFile: file => ({ ...options.optionsForFile(file), timestamp: 'none' }),
  });
};
