import { expect, test } from 'vitest';

import { imageEditMaskContext } from '../imageEditing/prompts';
import { ImageEditOperation } from '../imageEditing/types';
import { buildCoverImagePrompt } from '../pptCreation/cover';
import { publicToolName, UWorkToolName } from './toolNames';

test('maps only the known UWork tool IDs for display', () => {
  for (const name of Object.values(UWorkToolName)) {
    expect(publicToolName(name)).toBe(name);
    const prefix = /^(uwork_(image|video|render|agent_settings|skin))/.test(name) ? 'lobsterai_' : 'lobster_';
    expect(publicToolName(name.replace(/^uwork_/, prefix))).toBe(name);
  }
  for (const name of ['lobster_custom', 'acme__lobster_memory_save', 'uwork__uwork_image_generate']) {
    expect(publicToolName(name)).toBe(name);
  }
});

test('built-in image editing and presentation prompts reference only the public generator', () => {
  const mask = imageEditMaskContext({
    id: 'erase', operation: ImageEditOperation.Erase, guidePath: 'mask.png', createdAt: 1, regions: [],
    source: {
      id: 'image', rootId: 'image', sessionId: 'session', title: 'Image', width: 20, height: 20,
      createdAt: 1, operation: ImageEditOperation.Original, filePath: 'input.png',
    },
  });
  for (const prompt of [mask, buildCoverImagePrompt('Campus', 'Paper')]) {
    expect(prompt).toContain(UWorkToolName.ImageGenerate);
    expect(prompt).not.toMatch(/lobster/i);
  }
});
