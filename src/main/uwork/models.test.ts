import { describe, expect, it } from 'vitest';

import { authorizedModels } from './models';

const unrestricted = {unrestricted: true, hasSubscription: true, models: []};
describe('UCAS model capability mapping', () => {
  it('prefers DeepSeek Flash only when authorized and eligible for agent use', () => {
    const flash = { id: 'ucas-deepseek-flash' };
    const others = [{ id: 'ucas-kimi' }, { id: 'ucas-glm' }];
    const catalog = [...others, flash];
    expect(authorizedModels(catalog, unrestricted).map(m => m.id)).toEqual([flash.id, ...others.map(m => m.id)]);
    const plan = { ...unrestricted, unrestricted: false, models: ['ucas-glm'] };
    expect(authorizedModels(catalog, plan).map(m => m.id)).toEqual(plan.models);
    expect(authorizedModels([...others, { ...flash, supportsTools: false }], unrestricted).map(m => m.id))
      .toEqual(others.map(m => m.id));
  });
  it('takes explicit endpoint restrictions ahead of release metadata and filters unsupported agent models', () => {
    const result = authorizedModels([{id:'ucas-glm', contextWindow:64000, supportsReasoning:false}, {id:'ucas-kimi',supportsTools:false}, {id:'unknown'}], unrestricted);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({id:'ucas-glm',contextWindow:64000,supportsImage:false,supportsThinking:false});
    expect(result[0].thinkingConfig).toBeUndefined();
    expect(authorizedModels([{id:'ucas-kimi'}], {...unrestricted, unrestricted:false})).toEqual([]);
  });
  it('retains the max wire effort and model-specific image capability', () => {
    const [model] = authorizedModels([{id:'ucas-deepseek-flash'}], unrestricted);
    expect(model.thinkingLevelMap?.max).toBe('max');
    expect(model.supportsImage).toBe(true);
    expect(model.compat?.thinkingFormat).toBe('deepseek');
  });
});
