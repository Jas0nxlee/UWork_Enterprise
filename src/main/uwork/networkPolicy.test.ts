import { expect, test } from 'vitest';

import { isRetiredUworkEndpoint } from './networkPolicy';

test.each([
  'rlogs.youdao.com/collect',
  'lobsterai-server.youdao.com/api/models/pricing-catalog?retry=1',
  'lobsterai-server.inner.youdao.com/api/client-banners/active-list',
  'lobsterai-server.youdao.com/api/client-banners/snapshot',
  'api-overmind.youdao.com/openapi/get/luna/hardware/lobsterai/test/update',
  'api-overmind.youdao.com/openapi/get/luna/hardware/lobsterai/prod/update-manual',
  'lobsterai.youdao.com/#/download-list',
])('retired endpoint %s is blocked', endpoint => {
  expect(isRetiredUworkEndpoint('https://' + endpoint)).toBe(true);
});

test('normal enterprise API and WeCom requests are unaffected', () => {
  expect(isRetiredUworkEndpoint('https://llm.ucas.com.cn:15000/v1/models')).toBe(false);
  expect(isRetiredUworkEndpoint('https://login.work.weixin.qq.com/wwlogin/sso/login')).toBe(false);
});
