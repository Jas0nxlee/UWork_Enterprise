'use strict';

const fs = require('node:fs');
const path = require('node:path');

// Keep the checked NSIS install/repair/rollback paths intact. Neither of the
// original product's uninstall extensions owns this app's data or telemetry.
function enterpriseInstaller() {
  const source = fs.readFileSync(path.join(__dirname, '../nsis-installer.nsh'), 'utf8');
  const result = source
    .replace(/^!include "\$\{__FILEDIR__\}\\nsis-uninstall-(analytics|remote-identity)\.nsh"\r?$/gm, '')
    .replace(/^[ \t]*!insertmacro Lobster(PrepareUninstallAnalytics|ReportUninstallAnalytics|CleanRemovedProfileIdentity)\r?$/gm, '')
    .replace(/\bLobsterAI\b/g, 'UWork Enterprise');
  if (/__FILEDIR__|UninstallAnalytics|CleanRemovedProfileIdentity|youdao\.com/i.test(result)
      || !result.includes('$APPDATA\\UWork Enterprise\\install-timing.log')
      || !result.includes('!macro customUnInstall') || !result.includes('!insertmacro LobsterUnregisterOpenWith')) {
    throw new Error('Review the Windows installer template before publishing');
  }
  return result;
}

module.exports = { enterpriseInstaller };
