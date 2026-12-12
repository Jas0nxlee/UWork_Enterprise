import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

import { TestChannel } from './updateManifest';

const run = promisify(execFile);

export async function verifyMacBundle(bundle: string, version: string): Promise<void> {
  const stat = await fs.lstat(bundle);
  if (!stat.isDirectory() || path.basename(bundle) !== TestChannel.executable + '.app') {
    throw new Error('Unexpected application path');
  }
  const plist = path.join(bundle, 'Contents', 'Info.plist');
  const fields = {
    CFBundleIdentifier: TestChannel.product,
    CFBundleShortVersionString: version,
    CFBundleExecutable: TestChannel.executable,
  };
  for (const [key, expected] of Object.entries(fields)) {
    const { stdout } = await run('/usr/libexec/PlistBuddy', ['-c', 'Print :' + key, plist]);
    if (stdout.trim() !== expected) throw new Error('Unexpected macOS bundle ' + key);
  }
  const binary = path.join(bundle, 'Contents', 'MacOS', TestChannel.executable);
  const { stdout } = await run('/usr/bin/lipo', ['-archs', binary]);
  if (stdout.trim() !== TestChannel.arch) throw new Error('Unexpected application architecture');
  // Ad-hoc code signatures only establish bundle consistency. Trust comes from
  // the separately authenticated, locally approved digest of the entire DMG.
  await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', bundle], { timeout: 120000 });
}
