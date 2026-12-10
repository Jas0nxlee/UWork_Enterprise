import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { extractPackage } from './archive';
import { readCatalog } from './catalog';
import { downloadPackage, skillIdentity } from './download';

const options = {
  baseUrl: 'https://aihub.ucas.com.cn/skillhub', timeoutMs: 30_000, maxResponseBytes: 1_048_576,
  upstreamPageSize: 50, maxPages: 100, maxItems: 5000, resultPageSize: 50, maxArchiveBytes: 25 * 1024 ** 2,
  maxArchiveEntries: 4096, maxFileBytes: 16 * 1024 ** 2, maxExpandedBytes: 100 * 1024 ** 2, maxPathBytes: 512,
};

export const listCompanySkills = () => readCatalog(options, AbortSignal.timeout(options.timeoutMs));

export async function installCompanySkill<T>(slug: string, version: string, install: (zip: string, signal: AbortSignal) => Promise<T>) {
  const { canonical } = skillIdentity(slug);
  const temp = await mkdtemp(join(tmpdir(), 'uwork-skill-'));
  const signal = AbortSignal.timeout(120_000);
  try {
    const archive = join(temp, canonical + '.zip');
    const { fingerprint } = await downloadPackage(options, canonical, version, archive, signal);
    const directory = join(temp, 'verified');
    await mkdir(directory);
    await extractPackage(archive, directory, fingerprint, options, signal);
    // SkillManager owns a second staging directory, including for a pending security review.
    return await install(archive, signal);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}
