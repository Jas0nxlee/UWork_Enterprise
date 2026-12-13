import { createHash, createPublicKey, verify } from 'node:crypto';
import fs from 'node:fs';

import { z } from 'zod';

import channel from './releaseChannel.json';

export const ReleaseChannel = {
  ...channel,
  executable: 'UWork 企业版',
  macPlatform: 'darwin',
  macArch: 'arm64',
  linuxPlatform: 'linux',
  maxManifestBytes: 16384,
  maxInstallerBytes: 2 * 1024 ** 3 - 1,
} as const;

const base = 'https://' + channel.host + '/' + channel.prefix;
export const releaseManifestUrl = base + 'latest.json';

function buildDate(version: string): number {
  if (!/^20\d\d\.([1-9]|1[012])\.([1-9]|[12]\d|3[01])$/.test(version)) return NaN;
  const [year, month, day] = version.split('.').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() + 1 === month ? date.getTime() : NaN;
}

export function isNewerBuild(next: string, installed: string): boolean {
  const stable = installed.replace(/-rc\.[1-9]\d*$/, '');
  return buildDate(next) > buildDate(stable)
    || (next === stable && stable !== installed && Number.isFinite(buildDate(next)));
}

const assetSchema = z.object({
  platform: z.string(),
  arch: z.string(),
  filename: z.string(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  size: z.number().int().positive().max(ReleaseChannel.maxInstallerBytes),
}).strict();
const notes = z.array(z.string().trim().min(1).max(240)).max(8);
const releaseSchema = z.object({
  product: z.literal(channel.product),
  channel: z.literal(channel.channel),
  version: z.string().refine(v => Number.isFinite(buildDate(v))),
  commit: z.string().regex(/^[0-9a-f]{40}$/),
  packages: z.array(assetSchema).length(channel.targets.length),
  notes: z.object({ zh: notes, en: notes }).strict().optional(),
}).strict();
const signedSchema = z.object({
  release: z.record(z.string(), z.unknown()),
  signature: z.string().regex(/^[A-Za-z0-9+/]{86}==$/),
}).strict();

export type UpdatePackage = z.infer<typeof assetSchema> & {
  version: string;
  commit: string;
  url: string;
  notes?: { zh: string[]; en: string[] };
};

export function supportedTarget(platform: string, arch: string): boolean {
  return channel.targets.some(t => t.platform === platform && t.arch === arch);
}

// A public object is not the trust anchor. The release key ships with the app,
// and neither the manifest nor the renderer can choose a new host or path.
export function verifiedManifest(
  raw: Buffer, platform: string, arch: string, publicKey = channel.publicKey,
): UpdatePackage {
  if (raw.length > ReleaseChannel.maxManifestBytes) throw new Error('Manifest exceeds size limit');
  const envelope = signedSchema.parse(JSON.parse(raw.toString('utf8')));
  const key = createPublicKey({ key: Buffer.from(publicKey, 'base64'), type: 'spki', format: 'der' });
  const signature = Buffer.from(envelope.signature, 'base64');
  if (key.asymmetricKeyType !== 'ed25519' || signature.toString('base64') !== envelope.signature
    || !verify(null, Buffer.from(JSON.stringify(envelope.release)), key, signature)) {
    throw new Error('Invalid UWork release signature');
  }
  const release = releaseSchema.parse(envelope.release);
  for (const target of channel.targets) {
    const asset = release.packages.find(p => p.platform === target.platform && p.arch === target.arch);
    if (!asset || asset.filename !== 'UWork-Enterprise-' + release.version + '-' + target.suffix) {
      throw new Error('Missing or incorrect release asset');
    }
  }
  const selected = release.packages.find(p => p.platform === platform && p.arch === arch);
  if (!selected) throw new Error('Unsupported UWork target');
  return {
    ...selected, version: release.version, commit: release.commit, notes: release.notes,
    url: base + release.version + '/' + selected.filename,
  };
}

export async function fetchRelease(
  fetcher: typeof fetch, platform: string, arch: string,
): Promise<UpdatePackage> {
  const response = await fetcher(releaseManifestUrl, {
    credentials: 'omit', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(30000),
  });
  if (response.status !== 200 || !response.body) {
    await response.body?.cancel();
    throw new Error('Unavailable update manifest');
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > ReleaseChannel.maxManifestBytes) {
        await reader.cancel();
        throw new Error('Oversized update manifest');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return verifiedManifest(Buffer.concat(chunks), platform, arch);
}

export async function verifyInstaller(file: string, manifest: Pick<UpdatePackage, 'size' | 'sha256'>): Promise<void> {
  const stat = await fs.promises.lstat(file);
  if (!stat.isFile() || stat.size !== manifest.size) throw new Error('Unexpected installer size');
  const hash = createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  if (hash.digest('hex') !== manifest.sha256) throw new Error('Unexpected installer digest');
}
