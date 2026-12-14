import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { afterEach, describe, expect, test } from 'vitest';

const creator = process.env.UWORK_SKILL_CREATOR_DIR ?? resolve('SKILLs', 'skill-creator');
const python = process.env.UWORK_SKILL_PYTHON ?? (process.platform === 'win32' ? 'python' : 'python3');
const temporary: string[] = [];
const description = '在 UWork 中核实发票号码';
const cases = [
  { query: '请核实这张发票', should_trigger: true },
  { query: '核对发票号码 <sample>', should_trigger: true },
  { query: '修改合同措辞', should_trigger: false },
  { query: '列出我有的技能', should_trigger: false },
];

function run(...args: string[]) {
  // Isolate from site packages. The packaged runtime need not include a YAML library.
  return execFileSync(python, ['-B', '-S', '-X', 'utf8', ...args], {
    cwd: creator,
    encoding: 'utf8',
    env: { ...process.env, PYTHONPATH: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

const command = (name: string, ...args: string[]) => JSON.parse(run('-m', 'scripts.' + name, ...args));

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'uwork-creator-'));
  temporary.push(dir);
  const file = (name: string) => join(dir, name);
  const save = (name: string, data: unknown) => {
    writeFileSync(file(name), JSON.stringify(data));
    return file(name);
  };
  const root = file('invoice-check');
  const skill = join(root, 'SKILL.md');
  mkdirSync(root);
  writeFileSync(skill, `---\nname: invoice-check\ndescription: >-\n  ${description}\n---\n核对号码\n`);
  const args = ['--skill-path', root, '--eval-set', save('cases.json', cases)];
  return { args, dir, root, skill, file, save };
}

afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('UWork built-in skill creator', () => {
  test('prepares blind sheets, scores recorded decisions and compares revisions offline', () => {
    const { args, file, save, skill } = fixture();
    const original = readFileSync(skill, 'utf8');
    const base = command('run_eval', ...args, '--prepare');
    expect(base.description).toBe(description);
    expect(base.decisions).toEqual(cases.map(({ query }) => ({ query, triggered: [null] })));
    base.decisions.forEach((row: { triggered: boolean[] }, i: number) => { row.triggered = [!cases[i].should_trigger]; });
    const scores = command('run_eval', ...args, '--decisions', save('base.json', base));
    expect(scores.summary).toEqual({ passed: 0, failed: 4, total: 4 });
    const baseline = command('run_loop', ...args, '--decisions', file('base.json'));
    const review = ['--results', save('first.json', baseline)];
    const brief = command('improve_description', ...review);
    expect(brief.misses).toHaveLength(1);
    expect(brief.false_positives).toHaveLength(1);
    for (const item of baseline.history[0].test_results) {
      expect(JSON.stringify(brief)).not.toContain(item.query);
    }
    const candidate = '仅在核对发票号码时使用，查询技能列表时无需调用';
    const next = command('improve_description', ...review, '--candidate', candidate);
    expect(next.decisions).toEqual(cases.map(({ query }) => ({ query, triggered: [null] })));
    next.decisions.forEach((row: { triggered: boolean[] }, i: number) => { row.triggered = [cases[i].should_trigger]; });
    const results = command('run_loop', ...args, '--decisions', file('base.json'), save('next.json', next),
      '--report', file('review.html'));
    expect(results).toMatchObject({
      source: 'session-review', best_description: candidate, best_score: '2/2', train_size: 2, test_size: 2,
    });
    const html = readFileSync(file('review.html'), 'utf8');
    expect(html).toContain('UWork');
    expect(html).toContain('Session judgments');
    expect(html).toContain('&lt;sample&gt;');
    expect(readFileSync(skill, 'utf8')).toBe(original);
  });

  test('refuses missing, partial and malformed judgments and mismatched baselines', () => {
    const { args, save } = fixture();
    const record = command('run_eval', ...args, '--prepare');
    const score = () => command('run_eval', ...args, '--decisions', save('sheet.json', record));
    expect(() => command('run_eval', ...args)).toThrow();
    expect(score).toThrow('Incomplete judgments');
    record.decisions = cases.map(({ query }) => ({ query, triggered: [false] }));
    record.decisions[0].triggered[0] = 'false';
    expect(score).toThrow('Incomplete judgments');
    record.decisions[0].triggered[0] = true;
    record.description = 'outdated';
    expect(() => command('run_loop', ...args, '--decisions', save('sheet.json', record))).toThrow('current SKILL.md');
    record.decisions.pop();
    expect(score).toThrow('one decision row');
  });

  test('exports a UWork ZIP archive and rejects invalid skill metadata', () => {
    const { dir, root, skill } = fixture();
    run('-m', 'scripts.package_skill', root, dir);
    const zip = join(dir, 'invoice-check.zip');
    expect(run('-c', 'import zipfile,sys; print(zipfile.ZipFile(sys.argv[1]).namelist())', zip))
      .toContain('invoice-check/SKILL.md');
    writeFileSync(skill, '---\nname: invoice-check\ndescription: ""\n---\n');
    expect(() => run('-m', 'scripts.package_skill', root, dir)).toThrow();
  });

  test('keeps routing evaluation and viewer guidance in UWork', () => {
    for (const path of ['SKILL.md', 'eval-viewer/viewer.html', 'scripts/generate_report.py',
      'scripts/run_eval.py', 'scripts/improve_description.py', 'scripts/run_loop.py']) {
      expect(readFileSync(join(creator, path), 'utf8')).not.toMatch(/\b(?:claude|anthropic|lobsterai)\b/i);
    }
  });
});
