import type { Session } from 'electron';

const upstream = {
  analytics: 'rlogs.youdao.com',
  publicCatalog: ['lobsterai-server.youdao.com', 'lobsterai-server.inner.youdao.com'],
  updates: 'api-overmind.youdao.com',
  downloads: ['lobsterai.youdao.com', 'lobsterai.inner.youdao.com'],
} as const;

export function isRetiredUworkEndpoint(raw: string): boolean {
  const url = new URL(raw);
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (host === upstream.analytics) return true;
  if (host === upstream.updates) return /\/lobsterai\/(test|prod)\/update(?:-manual)?(?:\/|$)/i.test(url.pathname);
  if (upstream.publicCatalog.some(domain => domain === host)) return /^\/api\/(?:models\/pricing-catalog\/?$|client-banners\/)/i.test(url.pathname);
  return upstream.downloads.some(domain => domain === host) && url.hash.startsWith('#/download-list');
}

/** Backstop for renderer fetches, cached configuration and redirected requests on the app transport. */
export function installUworkNetworkPolicy(session: Pick<Session, 'webRequest'>): void {
  session.webRequest.onBeforeRequest({ urls: ['https://*.youdao.com/*', 'http://*.youdao.com/*'] },
    ({ url }, done) => done({ cancel: isRetiredUworkEndpoint(url) }));
}
