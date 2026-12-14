import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { expect, test } from 'vitest';

import { publicToolName, UWorkToolName, UWorkWatermarkTarget } from '../src/shared/dshEngine/toolNames';
import { LOBSTERAI_WATERMARK_TARGET } from '../src/shared/media/constants';

const sdk = 'node_modules/@deepseek-ai';
const runtime = resolve('vendor/dsh-runtime/current');
const plugin = resolve('dsh-bundles/lobsterai-host/plugins');
const aliases = import(pathToFileURL(join(plugin, 'uwork-tool-aliases.mjs')).href);
const host = 'lobsterai_image_generate';
const imageSkill = 'uwork-image-processing';
const patch = createRequire(import.meta.url)('../scripts/dsh-patches/0.2.2-rc.5/19-uwork-tool-aliases.cjs') as {
  apply(root: string): string;
};

test('runtime and desktop round-trip only built-in names and retain admission across resume', async () => {
  const api = await aliases;
  for (const name of Object.values(UWorkToolName)) {
    const original = api.hostToolName(name);
    expect(publicToolName(original)).toBe(name);
    expect(api.publicToolName(original)).toBe(name);
    expect(api.hostToolName(original)).toBe(original);
    expect(api.publicToolName(name)).toBe(name);
  }
  for (const id of ['mcp__lobster-custom__foo', 'lobster_custom', 'thirdparty__lobster_schedule']) {
    expect(api.hostToolName(id)).toBe(id);
    expect(api.publicToolName(id)).toBe(id);
  }
  const { collectAdmittedCapabilitiesFromTools } = await import(pathToFileURL(join(plugin, 'tool-disclosure-helpers.mjs')).href);
  for (const prefix of ['lobster', 'uwork']) {
    const names = ['word', 'excel', 'ppt', 'browser'].map(id => ({ name: 'mcp__' + prefix + '-' + id + '__read' }));
    expect(new Set(collectAdmittedCapabilitiesFromTools(names))).toEqual(new Set(['word', 'excel', 'ppt', 'browser']));
  }
});

test('watermark translation is confined to the image schema and structured arguments', async () => {
  const { publicParameters, hostArguments } = await aliases;
  const input = { properties: { eraseTarget: { enum: [LOBSTERAI_WATERMARK_TARGET] } } };
  const published = publicParameters(host, input);
  expect(published.properties.eraseTarget.enum).toEqual([UWorkWatermarkTarget]);
  expect(input.properties.eraseTarget.enum).toEqual([LOBSTERAI_WATERMARK_TARGET]);
  expect(publicParameters('other', input)).toBe(input);
  const args = { eraseTarget: UWorkWatermarkTarget, prompt: 'uwork_watermark' };
  expect(hostArguments(host, args)).toEqual({ ...args, eraseTarget: LOBSTERAI_WATERMARK_TARGET });
  expect(hostArguments('other', args)).toBe(args);
  expect(hostArguments('skill', { name: 'lobsterai-image-processing' })).toEqual({ name: imageSkill });
  expect(hostArguments('skill', { name: imageSkill })).toEqual({ name: imageSkill });
});

test.skipIf(!existsSync(join(runtime, sdk)))('pinned projection patch is repeatable and fails on drift', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'uwork-tools-'));
  try {
    for (const file of ['dsh-tools/lib/index.js', 'dsh-tools/lib/pipeline.js', 'dsh-tool-skill/lib/index.js',
      'dsh-sandbox-policy/lib/index.js', 'dsh-tool-bash/lib/index.js', 'dsh-tool-pwsh/lib/index.js']) {
      const dest = join(tmp, sdk, file);
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, readFileSync(join(runtime, sdk, file)));
    }
    patch.apply(tmp);
    expect(patch.apply(tmp)).toContain('updated 0');
    const pipeline = readFileSync(join(tmp, sdk, 'dsh-tools/lib/pipeline.js'), 'utf8');
    expect(pipeline).toContain('new ToolNotFoundError(publicToolName(exec.name))');
    expect(pipeline).not.toContain('new ToolNotFoundError(exec.name)');
    const file = join(tmp, sdk, 'dsh-tools/lib/index.js');
    const text = readFileSync(file, 'utf8');
    expect(text).toContain('name: publicToolName(name)');
    writeFileSync(file, text.replace('name: publicToolName(name)', 'name: changed(name)'));
    expect(() => patch.apply(tmp)).toThrow('patch drift');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
