import { SkinToolName } from '../skin/constants';
import { DSH_AGENT_RULES_TOOL, DSH_HTML_RENDER_TOOL, DSH_SKILL_INSTALL_TOOL } from './hostConstants';

/** Public names are used in prompts and stored activity events, not bridge dispatch. */
export const UWorkToolName = {
  AgentRules: 'uwork_agent_rules',
  AgentSettings: 'uwork_agent_settings',
  EnableTools: 'uwork_enable_tools',
  ImageGenerate: 'uwork_image_generate',
  MemoryGet: 'uwork_memory_get',
  MemorySave: 'uwork_memory_save',
  MemorySearch: 'uwork_memory_search',
  RenderHtmlToImage: 'uwork_render_html_to_image',
  Schedule: 'uwork_schedule',
  SkillInstall: 'uwork_skill_install',
  SkinManage: 'uwork_skin_manage',
  VideoGenerate: 'uwork_video_generate',
} as const;
export type UWorkToolName = typeof UWorkToolName[keyof typeof UWorkToolName];

export const UWorkWatermarkTarget = 'uwork_watermark';
export const AgentSettingsPrivateTool = 'lobsterai_agent_settings';

// Keep the lookup exact. Never rewrite user-defined tool names or persisted history.
const legacyTools = new Map<string, UWorkToolName>([
  [DSH_AGENT_RULES_TOOL, UWorkToolName.AgentRules],
  [AgentSettingsPrivateTool, UWorkToolName.AgentSettings],
  ['lobster_enable_tools', UWorkToolName.EnableTools],
  ['lobsterai_image_generate', UWorkToolName.ImageGenerate],
  ['lobster_memory_get', UWorkToolName.MemoryGet],
  ['lobster_memory_save', UWorkToolName.MemorySave],
  ['lobster_memory_search', UWorkToolName.MemorySearch],
  [DSH_HTML_RENDER_TOOL, UWorkToolName.RenderHtmlToImage],
  ['lobster_schedule', UWorkToolName.Schedule],
  [DSH_SKILL_INSTALL_TOOL, UWorkToolName.SkillInstall],
  [SkinToolName.Manage, UWorkToolName.SkinManage],
  ['lobsterai_video_generate', UWorkToolName.VideoGenerate],
]);

export const publicToolName = (name: string): string => legacyTools.get(name) ?? name;
