import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

import { ReleaseChannel } from './updateManifest';

const run = promisify(execFile);

export async function verifyMacBundle(bundle: string, version: string): Promise<void> {
  const stat = await fs.lstat(bundle);
  if (!stat.isDirectory() || path.basename(bundle) !== ReleaseChannel.executable + '.app') {
    throw new Error('Unexpected application path');
  }
  const plist = path.join(bundle, 'Contents', 'Info.plist');
  const fields = {
    CFBundleIdentifier: ReleaseChannel.product,
    CFBundleShortVersionString: version,
    CFBundleExecutable: ReleaseChannel.executable,
  };
  for (const [key, expected] of Object.entries(fields)) {
    const { stdout } = await run('/usr/libexec/PlistBuddy', ['-c', 'Print :' + key, plist]);
    if (stdout.trim() !== expected) throw new Error('Unexpected macOS bundle ' + key);
  }
  const binary = path.join(bundle, 'Contents', 'MacOS', ReleaseChannel.executable);
  const { stdout } = await run('/usr/bin/lipo', ['-archs', binary]);
  if (stdout.trim() !== ReleaseChannel.macArch) throw new Error('Unexpected application architecture');
  // Ad-hoc signing checks local consistency. The pinned publisher key binds
  // the SHA-256 digest of the entire DMG to the selected release.
  await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', bundle], { timeout: 120000 });
}
