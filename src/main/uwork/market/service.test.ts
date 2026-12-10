import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import { afterEach, expect, it, vi } from 'vitest';
import { ZipFile } from 'yazl';

import { installCompanySkill } from './service';

afterEach(() => vi.unstubAllGlobals());
const sha = (b: string | Buffer) => createHash('sha256').update(b).digest('hex');

it('passes the verified ZIP to LobsterAI and rejects changed content before installation', async () => {
  const content = Buffer.from('---\nname: weather\ndescription: forecast\n---\n');
  const zip = new ZipFile();
  zip.addBuffer(content, 'SKILL.md');
  const chunks: Buffer[] = [];
  const ready = new Promise<Buffer>((resolve, reject) => {
    zip.outputStream.on('data', (chunk: Buffer) => chunks.push(chunk));
    zip.outputStream.on('error', reject);
    zip.outputStream.on('end', () => resolve(Buffer.concat(chunks)));
  });
  zip.end();
  const data = await ready;
  let fingerprint = sha('SKILL.md:' + sha(content) + '\n');
  const path = '/skillhub/api/v1/skills/global/weather/versions/1.0.0/download';
  vi.stubGlobal('fetch', async (raw: string) => {
    const url = new URL(raw);
    if (url.pathname.endsWith('clawhub.json')) return Response.json({apiBase:'/skillhub/api/v1'});
    if (url.pathname.endsWith('/resolve')) return Response.json({code:0, data:{namespace:'global', slug:'weather', version:'1.0.0', fingerprint, downloadUrl:path}});
    if (url.pathname === path) return new Response(new Uint8Array(data));
    throw new Error('Unexpected fixture URL');
  });
  const install = vi.fn(async (file: string) => { expect(await readFile(file)).toEqual(data); return true; });
  expect(await installCompanySkill('weather','1.0.0',install)).toBe(true);
  fingerprint = '0'.repeat(64);
  await expect(installCompanySkill('weather','1.0.0',install)).rejects.toMatchObject({details:{reason:'fingerprint'}});
  expect(install).toHaveBeenCalledTimes(1);
});
