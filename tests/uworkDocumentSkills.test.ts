import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, test } from 'vitest';

const skills = resolve('SKILLs');
const source = (path: string) => readFileSync(resolve(skills, path), 'utf8');
const python = process.platform === 'win32' ? 'python' : 'python3';

describe('UWork bundled skill guidance', () => {
  test.each([
    'docx/SKILL.md', 'docx/ooxml.md', 'frontend-design/SKILL.md', 'pdf/SKILL.md',
    'baidu-drive/SKILL.md', 'baidu-drive/reference/bdpan-commands.md', 'baidu-drive/reference/authentication.md',
  ])('keeps %s independent of other assistants and their install paths', (path) => {
    const text = source(path);
    expect(text).toContain('UWork');
    expect(text).not.toMatch(/claude|lobsterai|\/mnt\/skills/i);
  });

  test('Baidu Drive only points to bundled scripts and excludes conversation data', () => {
    const commands = source('baidu-drive/reference/bdpan-commands.md');
    expect(commands).not.toMatch(/--session-input|--session-id/);
    const paths = [...commands.matchAll(/scripts\/[\w-]+\.sh/g)].map(match => match[0]);
    expect(new Set(paths)).toEqual(new Set(['scripts/install.sh', 'scripts/login.sh']));
    for (const script of paths) {
      expect(source(`baidu-drive/${script}`)).not.toContain('CLAUDE_SKILL_DIR');
    }
  });

  // Load the isolated validator directly. Its standalone API requires only Python's standard library.
  test.skipIf(spawnSync(python, ['--version']).status !== 0).each(['docx', 'pptx'])(
    '%s validates UWork and legacy revisions without discarding prior reviewer text',
    (skill) => {
      const result = execFileSync(python, ['-B', '-'], {
        cwd: resolve(skills, skill, 'ooxml/scripts/validation'),
        input: `
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile
from redlining import RedliningValidator

def xml(body):
    return f'<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p>{body}</w:p></w:body></w:document>'

def insert(author, change_id, text):
    return f'<w:ins w:author="{author}" w:id="{change_id}"><w:r><w:t>{text}</w:t></w:r></w:ins>'

with TemporaryDirectory() as directory:
    root = Path(directory)
    (root / 'word').mkdir()
    document = root / 'word/document.xml'
    original = root / 'original.docx'
    for prior in ('Reviewer', 'Claude', 'UWork'):
        before = insert(prior, 1, 'reviewed')
        with ZipFile(original, 'w') as archive:
            archive.writestr('word/document.xml', xml(before + '<w:r><w:t>old</w:t></w:r>'))
        for author in ('UWork', 'Claude'):
            added = insert(author, 2, 'new')
            removed = f'<w:del w:author="{author}" w:id="3"><w:r><w:delText>old</w:delText></w:r></w:del>'
            document.write_text(xml(before + removed + added))
            assert RedliningValidator(root, original).validate()
            assert not RedliningValidator(root, root/'missing.docx').validate()
            document.write_text(xml(insert(prior, 1, 'tampered') + removed + added))
            assert not RedliningValidator(root, original).validate()
print('verified')
`,
        encoding: 'utf8',
      });
      expect(result.trim()).toMatch(/verified$/);
    },
  );
});
