import { randomUUID } from 'node:crypto';

import { BrowserWindow, net, safeStorage } from 'electron';

import type { UworkState } from '../../shared/uwork/types';
import type { LobsterProviderConfig } from '../libs/dsh/dshProviderSync';
import { GatewayClient, GatewayRequestError } from './gateway';
import type { UsageMetric, UsagePeriod } from './gatewayTypes';
import { authorizedModels } from './models';
import deployment from './organizations.json';
import { parseConfiguration, parseHandoff, parseIdentity, request, type VerifiedIdentity } from './protocol';

const config = parseConfiguration(deployment);
const gatewayConfig = { apiBaseUrl: config.apiBaseUrl, allowedModelEndpointOrigins: ['https://llm.ucas.com.cn:15000'], timeoutMs: 30_000, maxItems: 10000, maxResponseBytes: 524288 };
const fetchEnterprise: typeof fetch = (input, init) => net.fetch(String(input), { ...init, credentials: 'omit' });
type Organization = typeof deployment.organizations[number];

interface Ports {
  read(key: string): string | undefined;
  write(key: string, value: string | null): void;
  changed(): void;
  profiles: {
    readonly browser: string;
    readonly grant?: string;
    bind(identity: VerifiedIdentity, encrypted?: string): string;
    forget(): void;
  };
}

export class UworkAccount {
  private generation = randomUUID();
  private identity: VerifiedIdentity | null = null;
  private route: LobsterProviderConfig | null = null;
  private controller = new AbortController();
  private window: BrowserWindow | null = null;
  private expiry?: ReturnType<typeof setTimeout>;
  private pending = false;
  private syncing = false;
  private keyRequired = false;
  private message = '';
  constructor(private readonly ports: Ports) {}

  state(): UworkState {
    return {
      organizations: deployment.organizations.map(({ orgId, label }) => ({ orgId, label })),
      account: this.identity ? { name: this.identity.name, orgId: this.identity.orgId, generation: this.generation } : null,
      models: (this.route?.models ?? []).map(m => ({ id: m.id, name: m.name ?? m.id, supportsImage: m.supportsImage, supportsThinking: m.supportsThinking, contextWindow: m.contextWindow, maxTokens: m.maxTokens, thinkingConfig: m.thinkingConfig })),
      keyRequired: this.keyRequired, syncing: this.syncing, signInPending: this.pending, message: this.message,
    };
  }
  hasVerifiedSession() {
    return this.identity !== null && this.identity.expiresAt > Date.now();
  }
  /** Main process only. reset() revokes every outstanding mobile connection. */
  mobileSession() {
    return this.identity && this.hasVerifiedSession() && !this.controller.signal.aborted
      ? { identity: this.identity, signal: this.controller.signal, generation: this.generation } : null;
  }
  provider() {
    return this.hasVerifiedSession() ? this.route : null;
  }
  private reset() {
    this.generation = randomUUID();
    this.controller.abort();
    this.controller = new AbortController();
    clearTimeout(this.expiry);
    this.pending = false;
    this.closeWindow();
    this.identity = null;
    this.route = null;
    this.message = '';
    this.syncing = false;
    this.keyRequired = false;
  }
  signOut() {
    // Do not relaunch into an old encrypted grant if removal failed.
    this.ports.profiles.forget();
    this.reset();
    this.ports.changed();
  }
  private closeWindow() {
    const win = this.window;
    this.window = null;
    if (win && !win.isDestroyed()) win.destroy();
  }
  private async refresh(identity: VerifiedIdentity, signal: AbortSignal) {
    const reply = await request(config, '/api/auth/refresh', {}, signal, identity.token, fetchEnterprise);
    if (reply.status !== 200) throw new Error('Enterprise session verification failed (HTTP ' + reply.status + ')');
    const verified = parseIdentity(reply.body, identity.orgId, Date.now());
    if (verified.userId !== identity.userId) throw new Error('Enterprise account mismatch');
    signal.throwIfAborted();
    return verified;
  }
  private async activate(identity: VerifiedIdentity, signal: AbortSignal) {
    const verified = await this.refresh(identity, signal);
    signal.throwIfAborted();
    const encrypted = safeStorage.isEncryptionAvailable()
        && !(process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')
      ? safeStorage.encryptString(JSON.stringify({ ...verified, browser: this.ports.profiles.browser })).toString('base64') : undefined;
    this.ports.profiles.bind(verified, encrypted);
    this.identity = verified;
    this.pending = false;
    this.closeWindow();
    const expire = () => {
      if (signal.aborted) return;
      const remaining = verified.expiresAt - Date.now();
      if (remaining <= 0) this.signOut();
      else this.expiry = setTimeout(expire, Math.min(remaining, 2_147_483_647));
    };
    expire();
    this.ports.changed();
  }
  async restore() {
    const signal = this.controller.signal;
    const saved = this.ports.profiles.grant;
    if (!saved) return;
    try {
      const stored = JSON.parse(safeStorage.decryptString(Buffer.from(saved, 'base64'))) as VerifiedIdentity & { browser: string };
      if (stored.browser !== this.ports.profiles.browser) throw new Error('UWork browser profile mismatch');
      if (!deployment.organizations.some(org => org.orgId === stored.orgId)) throw new Error('Unknown organization');
      await this.activate(stored, signal);
    } catch (error) {
      if (!signal.aborted) { this.message = (error as Error).message; this.ports.changed(); }
    }
  }
  private async gateway(signal: AbortSignal) {
    const identity = this.identity;
    if (!identity || identity.expiresAt <= Date.now()) throw new Error('Please sign in to UWork');
    return new GatewayClient(gatewayConfig, { ...identity, generation: this.generation, signal }, fetchEnterprise);
  }
  async sync(createKey: boolean, generation: string = this.generation) {
    if (generation !== this.generation) throw new Error('The enterprise account has changed');
    if (this.syncing) return;
    if (!this.identity) throw new Error('Please sign in to UWork');
    const signal = this.controller.signal;
    const intent = 'uwork.key-intent.' + JSON.stringify([this.identity.orgId, this.identity.userId]);
    this.syncing = true;
    this.route = null;
    this.keyRequired = false;
    this.message = '';
    this.ports.changed();
    try {
      const client = await this.gateway(signal);
      const [baseUrl, plan, keys] = await Promise.all([client.readPublicEndpoint(), client.readPlanModels(), client.listKeys()]);
      signal.throwIfAborted();
      const alias = this.ports.read(intent);
      const existing = keys.find(k => k.status === 'active' && (!alias || k.alias === alias));
      let apiKey: string;
      if (existing) {
        apiKey = await client.revealKey(existing.id);
      } else if (alias) {
        throw new Error('Previous key request is awaiting confirmation by the gateway');
      } else if (createKey) {
        const name = 'UWork-' + randomUUID();
        this.ports.write(intent, name);
        try {
          apiKey = (await client.generateKey(name)).apiKey;
        } catch (error) {
          if (error instanceof GatewayRequestError && error.mutationOutcome === 'unchanged') this.ports.write(intent, null);
          throw error;
        }
      } else {
        this.keyRequired = true;
        return;
      }
      signal.throwIfAborted();
      this.ports.write(intent, null);
      const catalog = await client.listEndpointModels(baseUrl, apiKey);
      signal.throwIfAborted();
      this.route = { enabled: true, apiFormat: 'openai', baseUrl, apiKey, models: authorizedModels(catalog, plan) };
    } catch (error) {
      if (!signal.aborted) this.message = (error as Error).message;
    } finally {
      if (!signal.aborted) { this.syncing = false; this.ports.changed(); }
    }
  }
  async overview() {
    const signal = this.controller.signal;
    const client = await this.gateway(signal);
    const [endpoint, keys, subscriptions] = await Promise.all([client.readPublicEndpoint(), client.listKeys(), client.readSubscriptions()]);
    signal.throwIfAborted();
    return { endpoint, keys, subscriptions };
  }
  async usage(period: UsagePeriod, metric: UsageMetric) {
    if (!['7d','month','30d'].includes(period) || !['requests','cost','tokens'].includes(metric)) throw new Error('Invalid usage query');
    const signal = this.controller.signal;
    const result = await (await this.gateway(signal)).readUsage({period, metric});
    signal.throwIfAborted();
    return result;
  }
  async signIn(orgId: string, parent: BrowserWindow | null) {
    if (this.identity) throw new Error('Sign out before changing accounts');
    const org = deployment.organizations.find(o => o.orgId === orgId);
    if (!org) throw new Error('Unknown organization');
    this.signOut();
    this.pending = true;
    this.ports.changed();
    const owner = this.controller.signal;
    const signal = AbortSignal.any([owner, AbortSignal.timeout(config.attemptTimeoutMs)]);
    try {
      const reply = await request(config, '/api/auth/handoff/start', { org_id: orgId }, signal, undefined, fetchEnterprise);
      if (reply.status !== 201 && ![404, 405, 501].includes(reply.status)) throw new Error('Enterprise login unavailable (HTTP ' + reply.status + ')');
      const handoff = reply.status === 201 ? parseHandoff(reply.body, Date.now(), Date.now() + config.attemptTimeoutMs) : null;
      signal.throwIfAborted();
      const nonce = handoff?.id ?? randomUUID();
      const callback = new URL(org.callbackUrl);
      callback.searchParams.set('uwork_nonce', nonce);
      const login = new URL('https://login.work.weixin.qq.com/wwlogin/sso/login');
      login.search = new URLSearchParams({ login_type: 'CorpApp', appid: org.corpId, agentid: org.agentId, redirect_uri: callback.href, state: orgId, lang: 'zh' }).toString();
      const active = AbortSignal.any([signal, AbortSignal.timeout(Math.max(1, (handoff?.expiresAt ?? Date.now() + config.attemptTimeoutMs) - Date.now()))]);
      const body = await this.authorize(org, login, nonce, handoff, parent, active);
      active.throwIfAborted();
      await this.activate(parseIdentity(body, orgId, Date.now()), owner);
    } catch (error) {
      if (!owner.aborted) { this.pending = false; this.closeWindow(); this.message = (error as Error).message; this.ports.changed(); }
    }
  }
  private authorize(org: Organization, login: URL, nonce: string, handoff: ReturnType<typeof parseHandoff> | null, parent: BrowserWindow | null, signal: AbortSignal) {
    const callback = new URL(org.callbackUrl);
    const win = new BrowserWindow({ parent: parent ?? undefined, width: 540, height: 680, title: 'UWork · 企业微信登录', autoHideMenuBar: true,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, partition: 'uwork-signin-' + randomUUID() } });
    this.window = win;
    win.webContents.setWindowOpenHandler(() => ({action: 'deny'}));
    win.webContents.session.setPermissionRequestHandler((_contents, _permission, done) => done(false));
    const lifetime = new AbortController();
    const active = AbortSignal.any([signal, lifetime.signal]);
    return new Promise<unknown>((resolve, reject) => {
      let processing = false;
      let timer: ReturnType<typeof setTimeout>;
      const finish = (body?: unknown, error?: Error) => {
        if (lifetime.signal.aborted) return;
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
        lifetime.abort();
        if (error) reject(error); else resolve(body);
      };
      const onAbort = () => finish(undefined, new Error('Sign-in cancelled or expired'));
      signal.addEventListener('abort', onAbort, {once: true});
      win.once('closed', onAbort);
      const navigate = (event: Electron.Event, raw: string) => {
        const url = new URL(raw);
        if (url.origin === callback.origin && url.pathname === callback.pathname && url.searchParams.has('code')) {
          event.preventDefault();
          if (processing) return;
          const single = (key: string) => url.searchParams.getAll(key).length === 1 ? url.searchParams.get(key) : null;
          const code = single('code');
          if (!code || code.length > 4096 || url.username || url.password || url.hash || single('state') !== org.orgId || single('uwork_nonce') !== nonce) {
            finish(undefined, new Error('Enterprise callback mismatch')); return;
          }
          processing = true;
          void request(config, '/api/auth/login', { code, org_id: org.orgId }, active, undefined, fetchEnterprise)
            .then(r => r.status === 200 ? finish(r.body) : finish(undefined, new Error('Enterprise login rejected')), e => finish(undefined, e));
        } else if (![login.origin, 'https://open.work.weixin.qq.com', callback.origin].includes(url.origin)) event.preventDefault();
      };
      win.webContents.on('will-navigate', navigate);
      win.webContents.on('will-redirect', navigate);
      void win.loadURL(login.href).catch(() => { if (!processing) finish(undefined, new Error('Could not open WeCom sign-in')); });
      const poll = async () => {
        if (!handoff || active.aborted || processing) return;
        try {
          const r = await request(config, '/api/auth/handoff/claim', { handoff_id: handoff.id, handoff_secret: handoff.secret }, active, undefined, fetchEnterprise);
          if (processing || active.aborted) return;
          if (r.status === 200) finish(r.body);
          else if (r.status === 202) timer = setTimeout(poll, config.pollIntervalMs);
          else finish(undefined, new Error('Enterprise handoff rejected'));
        } catch (error) { if (!processing) finish(undefined, error as Error); }
      };
      if (handoff) timer = setTimeout(poll, config.pollIntervalMs);
    });
  }
}
