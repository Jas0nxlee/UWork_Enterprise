import { afterEach, expect, test, vi } from 'vitest';

afterEach(() => {
  vi.resetModules();
  vi.unstubAllGlobals();
});

test('repair language application refreshes the splash hint without rewriting config', async () => {
  const setItem = vi.fn();
  vi.stubGlobal('localStorage', { getItem: vi.fn(() => null), setItem });
  vi.stubGlobal('navigator', { language: 'zh-CN' });
  vi.doMock('./config', () => ({
    configService: {
      getConfig: vi.fn(),
      updateConfig: vi.fn(),
    },
  }));
  const { i18nService } = await import('./i18n');

  i18nService.setLanguage('en', { persist: false });

  expect(setItem).toHaveBeenCalledWith('lobster-language', 'en');
});

test.each([
  [undefined, 'zh'],
  ['zh', 'zh'],
  ['en', 'en'],
])('initializes language %s independently of the macOS locale', async (stored, expected) => {
  const updateConfig = vi.fn(async () => undefined);
  const getSystemLocale = vi.fn(async () => 'en-US');
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() });
  vi.stubGlobal('navigator', { language: 'en-US' });
  vi.stubGlobal('window', { electron: { appInfo: { getSystemLocale } } });
  vi.doMock('./config', () => ({
    configService: { getConfig: () => ({ language: stored }), updateConfig },
  }));
  const { i18nService } = await import('./i18n');
  expect(i18nService.getLanguage()).toBe('zh');
  await i18nService.initialize();
  expect(i18nService.getLanguage()).toBe(expected);
  expect(getSystemLocale).not.toHaveBeenCalled();
  expect(updateConfig).toHaveBeenCalledWith({ language: expected, language_initialized: true });
});
test('repair language wins over a locale lookup that completes late', async () => {
  let resolveLocale: ((locale: string) => void) | undefined;
  const locale = new Promise<string>((resolve) => { resolveLocale = resolve; });
  const updateConfig = vi.fn(async () => undefined);
  const setItem = vi.fn();
  vi.stubGlobal('localStorage', { getItem: vi.fn(() => null), setItem });
  vi.stubGlobal('navigator', { language: 'zh-CN' });
  vi.stubGlobal('window', {
    electron: { appInfo: { getSystemLocale: vi.fn(() => locale) } },
  });
  vi.doMock('./config', () => ({
    configService: {
      getConfig: vi.fn(() => ({ language: 'zh', language_initialized: false })),
      updateConfig,
    },
  }));
  const { i18nService } = await import('./i18n');

  const pendingInitialization = i18nService.initialize();
  i18nService.setLanguage('zh', { persist: false });
  resolveLocale?.('en-US');
  await pendingInitialization;

  expect(i18nService.getLanguage()).toBe('zh');
  expect(updateConfig).not.toHaveBeenCalled();
  expect(setItem).toHaveBeenLastCalledWith('lobster-language', 'zh');
});
