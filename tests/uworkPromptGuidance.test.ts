import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { expect, test } from 'vitest';

import { DSH_BUILTIN_DEVELOPER_AGENT_PRESET_IDS } from '../src/shared/dshEngine/hostConstants';

const read = (file: string) => readFileSync(file, 'utf8');
const sdk = 'node_modules/@deepseek-ai';
const runtime = 'vendor/dsh-runtime/current';
const patch = createRequire(import.meta.url)('../scripts/dsh-patches/0.2.2-rc.5/18-uwork-prompt-guidance.cjs') as {
  apply: (root: string) => string;
};

test('repository instructions and built-in prompts use UWork even when the repository is the workspace', () => {
  for (const file of ['AGENTS.md', 'src/main/AGENTS.md', 'src/renderer/AGENTS.md', 'scripts/AGENTS.md',
    'resources/SYSTEM_PROMPT.md', 'src/main/uwork/engineering-experts.json']) {
    expect(read(file), file).not.toMatch(/Lobster ?AI|有道龙虾|\/mnt\/skills/);
  }
  expect(read('resources/SYSTEM_PROMPT.md')).toContain('命令说明默认使用简体中文');
});

test.skipIf(!existsSync(join(runtime, sdk)))('all pinned tool descriptions and developer presets get the UWork guidance', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'uwork-prompts-'));
  const file = (name: string) => join(tmp, sdk, name);
  const presets = DSH_BUILTIN_DEVELOPER_AGENT_PRESET_IDS.map(id => `dsh-web-app/presets/${id}.patch.yml`);
  const shells = ['bash', 'pwsh'].map(name => `dsh-tool-${name}/lib/index.js`);
  const skill = 'dsh-tool-skill/lib/index.js';
  try {
    for (const name of [...presets, ...shells, skill]) {
      mkdirSync(dirname(file(name)), { recursive: true });
      writeFileSync(file(name), read(join(runtime, sdk, name)));
    }
    patch.apply(tmp);
    expect(patch.apply(tmp)).toContain('updated 0');
    for (const preset of presets) expect(read(file(preset))).toContain('You are UWork,');
    for (const shell of shells) {
      expect(read(file(shell))).toContain('查看当前目录的文件');
      expect(read(file(shell))).not.toContain('List files in current directory');
    }
    const catalog = read(file(skill));
    expect(catalog).toContain('For inventory questions, answer from the catalog');
    expect(catalog.match(/Do not use tools or inspect files to list skills\./g)).toHaveLength(2);
    writeFileSync(file(skill), catalog.replace('For inventory questions', 'Changed upstream text'));
    expect(() => patch.apply(tmp)).toThrow('Unexpected UWork prompt anchors');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
