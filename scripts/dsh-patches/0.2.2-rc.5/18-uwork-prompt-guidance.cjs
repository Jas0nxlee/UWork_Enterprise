'use strict';

// The web presets own their role text, including minimal's complete prompt.
// Patch only the pinned model-facing prose. Keep tool names, schemas, scopes,
// approval callbacks and the catalog's stored entries unchanged.
const fs = require('node:fs');
const path = require('node:path');

const commandHint = 'Briefly describe this command for the UWork activity list in Simplified Chinese unless the user explicitly requests another language. Examples: ls → 查看当前目录的文件, git status → 检查工作区状态. Keep the command itself unchanged.';
const lookup = 'For a skill inventory, lookup or recommendation, answer directly from the latest catalog. Do not use tools or inspect files to list skills. For task execution,';
const targets = [
  ...['bash', 'pwsh'].map(shell => {
    const example = shell === 'bash' ? '"npm install" → "Install package dependencies"' : '"Get-Process" → "List running processes"';
    const original = 'Clear, concise description of what this command does in active voice, 5-10 words (shown in the UI). Examples: "ls" → "List files in current directory"; "git status" → "Show working tree status"; ' + example + '.';
    return [`dsh-tool-${shell}/lib/index.js`, [[JSON.stringify(original), JSON.stringify(commandHint)]]];
  }),
  ['dsh-tool-skill/lib/index.js', [
    ['Call it before acting on a task that names or clearly matches a skill in the session skill catalog.',
      'Use only for executing a task that names or clearly matches a catalog skill. For inventory questions, answer from the catalog without calling tools.'],
    ['If the user names a skill, or the task clearly matches a skill\'s description,',
      lookup + ' if the user names a skill or the task clearly matches its description,'],
    ['If the user names a listed skill, or the task clearly matches its description,',
      lookup + ' if the user names a listed skill or the task clearly matches its description,'],
  ]],
  ...['standard', 'ptc', 'cordis'].map(preset => [
    `dsh-web-app/presets/${preset}.patch.yml`,
    [['You are a coding agent powered by the {{model}} model.', 'You are UWork, a coding assistant powered by the {{model}} model.']],
  ]),
  ['dsh-web-app/presets/minimal.patch.yml', [
    ['You are a helpful software engineer assistant.', 'You are UWork, a software engineering assistant.'],
  ]],
];

module.exports = {
  description: 'Unify UWork preset identities, command summaries and skill catalog instructions',
  apply(runtimeRoot) {
    const changes = [];
    for (const [file, edits] of targets) {
      const target = path.join(runtimeRoot, 'node_modules/@deepseek-ai', file);
      const original = fs.readFileSync(target, 'utf8');
      let text = original;
      for (const [before, after] of edits) {
        if (!text.includes(before) && text.split(after).length === 2) continue;
        if (text.split(before).length !== 2 || text.includes(after)) {
          throw new Error('Unexpected UWork prompt anchors in ' + file);
        }
        text = text.replace(before, () => after);
      }
      if (text !== original) changes.push([target, text]);
    }
    for (const [target, text] of changes) fs.writeFileSync(target, text);
    return `verified ${targets.length} prompt sources, updated ${changes.length}`;
  },
};
