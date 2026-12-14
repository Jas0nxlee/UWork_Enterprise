import { afterEach, describe, expect, test } from 'vitest';

import { getLanguage, lookupTranslation, setLanguage, t } from './i18n';

describe('main i18n lookupTranslation', () => {
  const initialLanguage = getLanguage();

  afterEach(() => {
    setLanguage(initialLanguage);
  });

  test.each(['zh', 'en'] as const)('uses UWork status messages for every IM connector and email in %s', (lang) => {
    setLanguage(lang);
    for (const channel of ['Qq', 'Telegram', 'Discord', 'Feishu', 'Dingtalk', 'Wecom', 'Weixin', 'Nim']) {
      const hint = t(`im${channel}OpenClawHint`);
      expect(hint).toContain('UWork');
      expect(hint).not.toMatch(/OpenClaw|LobsterAI|邮箱|email/i);
    }
    const ready = t('imWecomConfigReadyOpenClaw', { botId: 'test-id' });
    expect(ready).toContain('UWork');
    expect(ready).toContain('test-id');
    expect(t('emailGatewayRestarting')).toMatch(/UWork (邮箱|email)/);
  });

  test('returns translated copy for known keys in the active language', () => {
    setLanguage('zh');
    expect(lookupTranslation('coworkErrorOAuthInvalid')).toBe(t('coworkErrorOAuthInvalid'));

    setLanguage('en');
    expect(lookupTranslation('coworkErrorOAuthInvalid')).toBe(t('coworkErrorOAuthInvalid'));
    expect(lookupTranslation('coworkErrorOAuthInvalid')).toContain('OAuth');
  });

  test('returns undefined for missing or prototype keys instead of echoing the raw key', () => {
    expect(lookupTranslation('nonExistentTranslationKey')).toBeUndefined();
    expect(lookupTranslation('toString')).toBeUndefined();
    expect(lookupTranslation('constructor')).toBeUndefined();
    expect(t('nonExistentTranslationKey')).toBe('nonExistentTranslationKey');
  });
});
