import { createHash, createPublicKey, verify } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const TestChannel = {
  product: 'io.github.jas0nxlee.uwork.enterprise',
  platform: 'darwin',
  arch: 'arm64',
  channel: 'test',
  executable: 'UWork 企业版',
  host: 'uwork-enterprise-updates-bj.oss-cn-beijing.aliyuncs.com',
  prefix: '/uwork-enterprise/test/',
  file: 'uwork-test-channel.json',
  maxManifestBytes: 16384,
  maxInstallerBytes: 4 * 1024 ** 3,
} as const;

export interface TestManifest {
  product: string;
  platform: string;
  arch: string;
  channel: string;
  commit: string;
  version: string;
  sha256: string;
  size: number;
}

interface TestTicket {
  manifestUrl: string;
  packageUrl: string;
  expiresAt: number;
  manifestSha256: string;
  sha256: string;
  version: string;
  commit: string;
}

const digest = /^[0-9a-f]{64}$/;
const versionPattern = /^(20\d{2})\.([1-9]|1[012])\.([1-9]|[12]\d|3[01])$/;
const revision = /^[0-9a-f]{40}$/;

export function isNewerBuild(next: string, installed: string): boolean {
  if (!versionPattern.test(next)) return false;
  const base = installed.replace(/-rc\.[1-9]\d*$/, '');
  if (!versionPattern.test(base)) return false;
  const a = next.split('.').map(Number);
  const b = base.split('.').map(Number);
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return installed !== base;
}

// The enrollment utility authenticates the digest against the private GitHub
// draft. Neither the OSS object nor a writable preferences file can supply a key.
export function parseTestTicket(raw: string, recipient: string, now: number): TestTicket {
  const { payload, signature } = JSON.parse(raw);
  const key = createPublicKey({ key: Buffer.from(recipient, 'base64'), type: 'spki', format: 'der' });
  const data = Buffer.from(payload, 'base64');
  if (key.asymmetricKeyType !== 'rsa' || !verify('sha256', data, key, Buffer.from(signature, 'base64'))) {
    throw new Error('Untrusted update ticket');
  }
  const ticket: TestTicket = JSON.parse(data.toString('utf8'));
  if (!Number.isSafeInteger(ticket.expiresAt) || ticket.expiresAt <= now || ticket.expiresAt > now + 3600000
    || !versionPattern.test(ticket.version) || !digest.test(ticket.sha256) || !revision.test(ticket.commit)
    || !digest.test(ticket.manifestSha256)) throw new Error('Invalid or expired update ticket');
  const prefix = TestChannel.prefix + ticket.version + '/' + ticket.sha256;
  for (const [address, suffix] of [[ticket.manifestUrl, '.json'], [ticket.packageUrl, '.dmg']]) {
    const url = new URL(address);
    if (url.protocol !== 'https:' || url.host !== TestChannel.host || url.username || url.password
        || url.hash || !url.search || url.pathname !== prefix + suffix) throw new Error('Unexpected update address');
  }
  return ticket;
}

export function readTestTicket(base: string, recipient: string): TestTicket | null {
  if (!recipient) return null;
  try {
    const file = path.join(base, TestChannel.file);
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size > 32768 || (stat.mode & 0o077) || stat.uid !== process.getuid?.()) return null;
    return parseTestTicket(fs.readFileSync(file, 'utf8'), recipient, Date.now());
  } catch {
    return null;
  }
}

export function verifiedManifest(raw: Buffer, ticket: TestTicket): TestManifest {
  if (raw.length > TestChannel.maxManifestBytes
      || createHash('sha256').update(raw).digest('hex') !== ticket.manifestSha256) {
    throw new Error('Unexpected update manifest digest');
  }
  const item: TestManifest = JSON.parse(raw.toString('utf8'));
  if (item.product !== TestChannel.product || item.platform !== TestChannel.platform || item.arch !== TestChannel.arch
      || item.channel !== TestChannel.channel || item.commit !== ticket.commit || item.version !== ticket.version
      || item.sha256 !== ticket.sha256 || !Number.isSafeInteger(item.size) || item.size <= 0
      || item.size > TestChannel.maxInstallerBytes) throw new Error('Invalid enterprise manifest');
  return item;
}

export async function verifyInstaller(file: string, manifest: TestManifest): Promise<void> {
  const stat = await fs.promises.lstat(file);
  if (!stat.isFile() || stat.size !== manifest.size) throw new Error('Unexpected installer size');
  const hash = createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  if (hash.digest('hex') !== manifest.sha256) throw new Error('Unexpected installer digest');
}
