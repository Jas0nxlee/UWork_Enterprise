import { thinkingConfigFromLevels } from '../../shared/providers/modelThinking';
import type { UworkModel } from '../../shared/uwork/types';
import type { LobsterProviderModelConfig } from '../libs/dsh/dshProviderSync';
import type { GatewayModel, GatewayPlanModels } from './gatewayTypes';

// Per-model fallback declarations from uwork-desktop/cordis.patch.yml.
const gpt = ['low', 'medium', 'high', 'xhigh', 'max'];
const deepseek = ['low', 'high', 'max'];
const preferredModelId = 'ucas-deepseek-flash';
const release: Record<string, [number, boolean, string[], string?]> = {
  'ucas-gpt-max': [1_000_000, true, gpt], 'ucas-gpt-mini': [1_000_000, true, gpt],
  'ucas-kimi': [1_048_576, true, deepseek], 'ucas-glm': [1_000_000, false, deepseek, 'deepseek'],
  [preferredModelId]: [1_048_576, true, deepseek, 'deepseek'], 'ucas-deepseek-pro': [1_048_576, true, deepseek, 'deepseek'],
};

export function authorizedModels(catalog: readonly GatewayModel[], plan: GatewayPlanModels): (UworkModel & LobsterProviderModelConfig)[] {
  const models = catalog.flatMap(m => {
    if (!plan.unrestricted && !plan.models.includes(m.id)) return [];
    const known = Object.hasOwn(release, m.id) ? release[m.id] : undefined;
    const contextWindow = m.contextWindow ?? known?.[0];
    const maxTokens = m.maxOutputTokens ?? (known ? 32768 : undefined);
    const text = m.inputModalities?.includes('text') ?? Boolean(known);
    const supportsThinking = m.supportsReasoning ?? (known ? true : undefined);
    const supportsTools = m.supportsTools ?? Boolean(known);
    const levels = m.reasoningLevels ?? known?.[2];
    const thinkingConfig = supportsThinking ? thinkingConfigFromLevels(levels) : undefined;
    if (!text || !supportsTools || !contextWindow || !maxTokens || supportsThinking === undefined || (supportsThinking && !thinkingConfig)) return [];
    return [{
      id: m.id, name: m.id, contextWindow, maxTokens,
      supportsImage: (m.inputModalities?.includes('image') ?? m.supportsVision ?? known?.[1]) && m.supportsVision !== false,
      supportsThinking,
      ...(thinkingConfig ? { thinkingConfig, thinkingLevelMap: Object.fromEntries(thinkingConfig.options.map(o => [o.level, o.level === 'off' ? 'none' : o.level])) } : {}),
      ...(known ? { compat: { maxTokensField: 'max_tokens', supportsReasoningEffort: true, ...(known[3] ? { thinkingFormat: known[3] } : {}) } } : {}),
    }];
  });
  // New agents use the first eligible model. Preserve the remaining gateway order.
  const preferred = models.findIndex(model => model.id === preferredModelId);
  if (preferred > 0) models.unshift(...models.splice(preferred, 1));
  return models;
}
