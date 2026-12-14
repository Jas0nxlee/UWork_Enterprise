import { DshSkillInstallAction } from '../../../shared/dshEngine/hostConstants';
import { publicToolName, UWorkToolName } from '../../../shared/dshEngine/toolNames';
import { canonicalSkillId } from '../../../shared/skills/constants';
import { APP_NAME } from '../../constants/app';
import { i18nService } from '../../services/i18n';
import { BUNDLED_SKILL_DISPLAY_NAMES } from '../skills/bundledSkillNames';

// Limit aliases to known host tools. The protocol names are still used for
// dispatch, approvals and raw tool details, including on historical turns.
const SKILL_TOOL = 'skill';
const HOST_TOOL_LABELS = new Map<string, string>([
  [UWorkToolName.SkillInstall, 'coworkToolSkillManager'],
  [SKILL_TOOL, 'skills'],
  [UWorkToolName.AgentRules, 'agentRulesTitle'],
  [UWorkToolName.AgentSettings, 'agentSettings'],
  [UWorkToolName.RenderHtmlToImage, 'coworkToolHtmlImage'],
  [UWorkToolName.SkinManage, 'aiSkin'],
  [UWorkToolName.Schedule, 'scheduledTasksTitle'],
  [UWorkToolName.EnableTools, 'coworkToolEnable'],
  [UWorkToolName.MemoryGet, 'coworkToolMemoryRead'],
  [UWorkToolName.MemorySearch, 'coworkToolMemorySearch'],
  [UWorkToolName.MemorySave, 'coworkToolMemorySave'],
  [UWorkToolName.ImageGenerate, 'coworkToolImage'],
  [UWorkToolName.VideoGenerate, 'coworkToolVideo'],
]);

export const getHostToolLabel = (toolName: string): string | null => {
  const key = HOST_TOOL_LABELS.get(publicToolName(toolName.toLowerCase()));
  return key ? i18nService.t(key) : null;
};

export const getSkillActivityLabel = (
  toolName: string,
  input: Record<string, unknown> | undefined,
  live: boolean,
): string | null => {
  if (publicToolName(toolName) === UWorkToolName.SkillInstall) {
    if (input?.action === DshSkillInstallAction.Inspect) {
      return i18nService.t(live ? 'coworkActivityInspectSkills' : 'coworkActivityInspectedSkills');
    }
    if (input?.action === DshSkillInstallAction.Install) {
      return i18nService.t(live ? 'coworkActivityInstallSkill' : 'coworkActivityRanSkillInstall');
    }
  }
  const name = typeof input?.name === 'string' ? input.name.trim() : '';
  if (toolName === SKILL_TOOL && name) {
    const target = BUNDLED_SKILL_DISPLAY_NAMES[canonicalSkillId(name)]?.[i18nService.getLanguage()] || name;
    return i18nService.t(live ? 'coworkActivityReadSkill' : 'coworkActivityReadSkillDone')
      .replace('{target}', () => target);
  }
  return null;
};

// Only model-authored step narration passes through here. Keep literal code,
// paths, URLs, package names and file names intact, even while streaming.
export function displayActivityNarration(text: string): string {
  if (!/lobster ?ai/i.test(text)) return text;
  return text.replace(
    /```[\s\S]*?(?:```|$)|`[^`\n]*(?:`|(?=\n)|$)|(?<![\w./\\@:-])(Lobster ?AI)(?![\w/\\@-]|\.\w)/gi,
    (literal, product) => product ? APP_NAME : literal,
  );
}

// Older models sometimes returned an English-only description in a Chinese
// chat. Keep it available in the terminal detail, alongside the actual command.
export function needsLocalizedCommand(description: string): boolean {
  return i18nService.getLanguage() === 'zh' && !/\p{Script=Han}/u.test(description);
}

export function commandActivityLabel(description: string | null, live: boolean): string {
  if (description && !needsLocalizedCommand(description)) return description;
  if (description && /^(?:list|find|locate|inspect|search|check|look up)\b.*\bskills?\b/i.test(description)) {
    return i18nService.t(live ? 'coworkActivityFindSkills' : 'coworkActivitySearchedSkills');
  }
  return i18nService.t(live ? 'coworkActivityLiveCommandGeneric' : 'coworkActivityDoneCommandGeneric');
}
