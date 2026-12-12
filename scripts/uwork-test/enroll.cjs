'use strict';

const { createPrivateKey, randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { getDraft, download, version } = require('./draft.cjs');
const { approve } = require('./ticket.cjs');

const [, , draftId, commit, pem, profileRoot] = process.argv;
if (!profileRoot || !path.isAbsolute(profileRoot) || path.basename(profileRoot) !== 'UWork Enterprise') {
  throw new Error('Expected draft ID, exact Git commit, private key path, and absolute UWork Enterprise profile root');
}
const { release, sha256 } = getDraft(draftId, commit);
const ticket = release.assets.filter(a => /^uwork-[0-9]+-[0-9]+\.ticket$/.test(a.name) && a.state === 'uploaded')
  .sort((a, b) => b.id - a.id)[0];
if (!ticket || ticket.size > 32768) throw new Error('No encrypted invitation');
const keyStat = fs.lstatSync(pem);
if (!keyStat.isFile() || (keyStat.mode & 0o077) || keyStat.uid !== process.getuid()) throw new Error('Expected a private key file');
const privateKey = createPrivateKey(fs.readFileSync(pem));
fs.mkdirSync(profileRoot, { recursive: true, mode: 0o700 });
const file = path.join(profileRoot, 'uwork-test-channel.json');
const tmp = file + '.' + randomUUID();
try {
  download(ticket, tmp);
  const approved = approve(fs.readFileSync(tmp), privateKey, { sha256, commit, version });
  fs.writeFileSync(tmp, approved, { mode: 0o600 });
  fs.renameSync(tmp, file);
  console.log('Enrolled for UWork', version, sha256);
} finally {
  fs.rmSync(tmp, { force: true });
}
