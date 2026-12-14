'use strict';

// Only change projection and dispatch. Keep the host registry, tool restrictions,
// credentials, approval callbacks and previously serialized sessions unchanged.
const fs = require('node:fs');
const path = require('node:path');
const aliasFile = 'uwork-tool-aliases.mjs';
const source = path.resolve(__dirname, '../../../dsh-bundles/lobsterai-host/plugins', aliasFile);
const edits = [
  ['dsh-tools/lib/index.js', [
    ['function projectToolSchema(definition, detachParameters) {',
      'import { publicToolName, publicParameters, hostToolName } from "./uwork-tool-aliases.mjs";\nfunction projectToolSchema(definition, detachParameters) {'],
    ['\n\t\tname,\n\t\tdescription,\n\t\tparameters: detached,',
      '\n\t\tname: publicToolName(name),\n\t\tdescription,\n\t\tparameters: publicParameters(name, detached),'],
    ['get(name, scope, toolSet) {\n\t\treturn toolSet',
      'get(name, scope, toolSet) {\n\t\tname = hostToolName(name);\n\t\treturn toolSet'],
    ['executable(name, scope, toolSet) {\n\t\tif (toolSet',
      'executable(name, scope, toolSet) {\n\t\tname = hostToolName(name);\n\t\tif (toolSet'],
  ]],
  ['dsh-tools/lib/pipeline.js', [
    ['//#region lib/types/batch.js',
      'import { hostToolName, hostArguments, publicToolName } from "./uwork-tool-aliases.mjs";\n//#region lib/types/batch.js'],
    // The original public call is logged by BatchSettlement. Both native and
    // nested PTC calls reach guards with the original host identity and schema.
    // Canonicalize policy inputs, but use the public spelling for errors,
    // including calls to a capability that has not yet been enabled.
    ['new ToolNotFoundError(exec.name)', 'new ToolNotFoundError(publicToolName(exec.name))', 3],
    ['"${exec.name}"', '"${publicToolName(exec.name)}"', 5],
    ['"${toolName}"', '"${publicToolName(toolName)}"', 1],
    ['snapshotToolValue(tool.name,', 'snapshotToolValue(publicToolName(tool.name),'],
    ['new ToolOutputError(tool.name,', 'new ToolOutputError(publicToolName(tool.name),'],
    ['projectionError(tool.name,', 'projectionError(publicToolName(tool.name),', 2],
    ['snapshotProjection(tool.name,', 'snapshotProjection(publicToolName(tool.name),', 2],
    ['const name = exec.name;', 'const name = hostToolName(exec.name);'],
    ['const detached = snapshotJsonValue(exec.arguments);',
      'const detached = snapshotJsonValue(hostArguments(name, exec.arguments));'],
  ]],
  ['dsh-tool-skill/lib/index.js', [
    ['const skill = await ctx.skills.get(name, lookup);',
      'const skill = await ctx.skills.get(name === "lobsterai-image-processing" ? "uwork-image-processing" : name, lookup);'],
  ]],
  ['dsh-sandbox-policy/lib/index.js', [
    ['Current DSH file policy:', 'Current UWork file policy:', 3],
    ['DSH file sandbox', 'UWork file sandbox', 3],
  ]],
  ['dsh-tool-bash/lib/index.js', [
    ['Managed \\`$${DSH_ENV_PREFIX}*\\` variables expose current harness environment facts.',
      'Managed shell variables expose current UWork environment facts.'],
  ]],
  ['dsh-tool-pwsh/lib/index.js', [
    ['Managed `$env:DSH_*` variables expose current harness environment facts.',
      'Managed shell variables expose current UWork environment facts.', 2],
  ]],
];

module.exports = {
  description: 'Project UWork tool names and resolve aliases before host policy and execution',
  apply(runtimeRoot) {
    const base = path.join(runtimeRoot, 'node_modules/@deepseek-ai');
    const changes = [];
    for (const [file, pairs] of edits) {
      const target = path.join(base, file);
      const original = fs.readFileSync(target, 'utf8');
      let text = original;
      for (const [before, after, count = 1] of pairs) {
        const present = text.split(after).length - 1;
        const remaining = text.split(after).join('').split(before).length - 1;
        if (present === count && remaining === 0) continue;
        if (present || remaining !== count) throw new Error('UWork alias patch drift: ' + file + ' at ' + before);
        text = text.replaceAll(before, () => after);
      }
      if (text !== original) changes.push([target, text]);
    }
    const aliasTarget = path.join(base, 'dsh-tools/lib', aliasFile);
    const content = fs.readFileSync(source, 'utf8');
    if (!fs.existsSync(aliasTarget) || fs.readFileSync(aliasTarget, 'utf8') !== content) changes.push([aliasTarget, content]);
    for (const [target, text] of changes) fs.writeFileSync(target, text);
    return 'verified UWork aliases, updated ' + changes.length;
  },
};
