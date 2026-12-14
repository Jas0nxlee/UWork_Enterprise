'use strict';

const fs = require('node:fs');
const path = require('node:path');

// Never modify immutable session headers. Normalize old IDs on lookup and
// projection so a resume, fork, or blank-session selection uses the same preset.
const canonical = 'function canonicalUWorkPreset(id) { return id === "lobsterai" ? "uwork" : id; }';
const targets = [
  ['dsh-agent-preset-registry', [
    ['const agentPresetSchema = z$1.union', canonical + '\nconst agentPresetSchema = z$1.union'],
    ['init: (header) => header.agentPreset ?? null,', 'init: (header) => canonicalUWorkPreset(header.agentPreset) ?? null,'],
    ['? event.data.agentPreset : state,', '? canonicalUWorkPreset(event.data.agentPreset) : state,'],
    ['view: (state) => state', 'view: (state) => canonicalUWorkPreset(state)'],
    ['return this.config.selectedDefault.get() ?? this.config.default;', 'return canonicalUWorkPreset(this.config.selectedDefault.get() ?? this.config.default);'],
    ['return this.agentPresetProjectionHandle.stateOf(session);', 'return canonicalUWorkPreset(this.agentPresetProjectionHandle.stateOf(session));'],
    ['const wanted = id ?? this.defaultId;', 'const wanted = canonicalUWorkPreset(id) ?? this.defaultId;', 2],
    ['const record = this.definitions.get(agentPreset);', 'const record = this.definitions.get(canonicalUWorkPreset(agentPreset));'],
    ['async select(agent, agentPreset) {', 'async select(agent, agentPreset) {\n\t\t\tagentPreset = canonicalUWorkPreset(agentPreset);'],
    ['this.agentPresetProjectionHandle.stateOf(agent.session) === agentPreset', 'this.presetForSession(agent.session) === agentPreset'],
  ]],
  ['dsh-api-session-controller', [
    ['var ApiSessionPresetConflict = class extends', canonical + '\nvar ApiSessionPresetConflict = class extends'],
    ['presets.resolve(presetId)', 'presets.resolve(canonicalUWorkPreset(presetId))'],
    ['observation.projections.values.agentPreset ?? void 0', 'canonicalUWorkPreset(observation.projections.values.agentPreset) ?? void 0', 2],
  ]],
];

module.exports = {
  description: 'Expose the UWork default preset and accept historical preset IDs',
  apply(runtimeRoot) {
    const changes = [];
    for (const [pkg, edits] of targets) {
      const file = path.join(runtimeRoot, 'node_modules/@deepseek-ai', pkg, 'lib/index.js');
      const original = fs.readFileSync(file, 'utf8');
      let text = original;
      for (const [before, after, count = 1] of edits) {
        const matched = text.split(after).length - 1;
        if (matched === count && text.split(after).join('').indexOf(before) === -1) continue;
        if (matched || text.split(before).length !== count + 1) throw new Error('Unexpected preset anchor in ' + pkg + ': ' + before);
        text = text.split(before).join(after);
      }
      if (text !== original) changes.push([file, text]);
    }
    for (const [file, text] of changes) fs.writeFileSync(file, text);
    return 'verified UWork preset compatibility, updated ' + changes.length;
  },
};
