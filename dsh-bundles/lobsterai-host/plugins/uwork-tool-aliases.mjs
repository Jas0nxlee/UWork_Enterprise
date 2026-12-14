// Shared by the host and the pinned DSH schema/dispatch patch. Only alias
// built-in identities. Never translate arbitrary user text, paths or tool data.
const hostNames = [
  'lobster_agent_rules', 'lobster_enable_tools', 'lobster_memory_search',
  'lobster_memory_get', 'lobster_memory_save', 'lobster_schedule', 'lobster_skill_install',
  'lobsterai_image_generate', 'lobsterai_video_generate', 'lobsterai_render_html_to_image',
  'lobsterai_skin_manage', 'lobsterai_agent_settings',
];
const byHost = new Map(hostNames.map(name => [name, name.replace(/^lobster(ai)?_/, 'uwork_')]));
const byPublic = new Map([...byHost].map(([host, exposed]) => [exposed, host]));

export function publicToolName(name) {
  return byHost.get(name) ?? name.replace(/^mcp__lobster-(?=(?:browser|word|excel|ppt)__)/, 'mcp__uwork-');
}

export function hostToolName(name) {
  return byPublic.get(name) ?? name.replace(/^mcp__uwork-(?=(?:browser|word|excel|ppt)__)/, 'mcp__lobster-');
}

// The original validation schema is also used by native clients. Never mutate it.
export function publicParameters(name, schema) {
  const target = schema?.properties?.eraseTarget;
  if (name !== 'lobsterai_image_generate' || !target?.enum?.includes('lobsterai_watermark')) return schema;
  return {
    ...schema,
    properties: {
      ...schema.properties,
      eraseTarget: {
        ...target,
        enum: target.enum.map(value => value === 'lobsterai_watermark' ? 'uwork_watermark' : value),
      },
    },
  };
}

export function hostArguments(name, args) {
  if (name === 'lobsterai_image_generate' && args?.eraseTarget === 'uwork_watermark') {
    return { ...args, eraseTarget: 'lobsterai_watermark' };
  }
  if (name === 'skill' && args?.name === 'lobsterai-image-processing') {
    return { ...args, name: 'uwork-image-processing' };
  }
  return args;
}
