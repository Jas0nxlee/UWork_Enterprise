import { EventEmitter } from 'node:events';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { UworkAccount } from './account';
import deployment from './organizations.json';

const mock = vi.hoisted(() => ({ fetch: vi.fn(), open: vi.fn() }));
vi.mock('electron', () => ({
  net: { fetch: mock.fetch },
  safeStorage: { getSelectedStorageBackend: () => 'gnome_libsecret', isEncryptionAvailable: () => true, encryptString: (s: string) => Buffer.from(s), decryptString: (b: Buffer) => b.toString() },
  BrowserWindow: class extends EventEmitter {
    webContents = Object.assign(new EventEmitter(), { setWindowOpenHandler: vi.fn(), session: { setPermissionRequestHandler: vi.fn() } });
    loadURL(url: string) { mock.open(url, this.webContents); return Promise.resolve(); }
    destroy() { this.emit('closed'); }
    isDestroyed() { return false; }
  },
}));
const org = deployment.organizations[0];
const claims = Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url');
const token = 'header.' + claims + '.signature';
const auth = { token, user: { id: 'employee', name: 'Employee', org_id: org.orgId } };
let values: Map<string, string>;
let account: UworkAccount;
const create = (browser = 'qa-browser') => new UworkAccount({
  profiles: {
    browser, get grant() { return values.get('qa-grant'); },
    bind: (_identity, encrypted) => { if (encrypted) values.set('qa-grant', encrypted); return 'qa'; },
    forget: () => { values.delete('qa-grant'); },
  },
  changed: () => {}, read: k => values.get(k), write: (k,v) => { if (v === null) values.delete(k); else values.set(k,v); },
});
beforeEach(() => {
  values = new Map(); account = create();
  mock.open.mockImplementation((raw: string, web: EventEmitter) => {
    const login = new URL(raw);
    const callback = new URL(login.searchParams.get('redirect_uri')!);
    callback.searchParams.set('state', org.orgId);
    callback.searchParams.set('code', 'temporary-code');
    queueMicrotask(() => web.emit('will-navigate', { preventDefault: () => {} }, callback.href));
  });
  mock.fetch.mockImplementation((raw: string, init: RequestInit) => {
    const url = new URL(raw);
    const response = (o: unknown) => Promise.resolve(Response.json(o));
    if (url.pathname === '/api/auth/handoff/start') return Promise.resolve(new Response(null, {status:404}));
    if (url.pathname === '/api/auth/login' || url.pathname === '/api/auth/refresh') return response(auth);
    if (url.pathname === '/api/auth/orgs') return response({ llm_base_url: 'https://llm.ucas.com.cn:15000' });
    if (url.pathname === '/api/usage/models') return response({ models: ['ucas-glm'], unrestricted: false, hasSubscription: true });
    if (url.pathname === '/api/keys') return response({ keys: [{ id:'primary', alias:'UWork', masked_key:'masked', status:'active' }] });
    if (url.pathname === '/api/keys/primary/reveal') return response({key:'fixture-model-key'});
    if (url.pathname === '/v1/models') {
      expect(new Headers(init.headers).get('authorization')).toBe('Bearer fixture-model-key');
      return response({data: ['ucas-glm','ucas-kimi']});
    }
    throw new Error('Unexpected test request');
  });
});
afterEach(() => { account.signOut(); vi.clearAllMocks(); });

describe('UWork account and model routing', () => {
  const advertise = (endpoint: unknown) => {
    const normal = mock.fetch.getMockImplementation()!;
    mock.fetch.mockImplementation((raw, init) => new URL(raw).pathname === '/api/auth/orgs'
      ? Promise.resolve(Response.json({ llm_base_url: endpoint, llm_base_url_internal: 'https://ignored.example' }))
      : normal(raw, init));
  };

  it('uses the pinned gateway for an empty endpoint without widening the employee plan', async () => {
    advertise('');
    await account.signIn(org.orgId, null);
    await account.sync(false);
    expect(account.state().message).toBe('');
    expect(account.state().models.map(model => model.id)).toEqual(['ucas-glm']);
    expect(account.provider()?.baseUrl).toBe('https://llm.ucas.com.cn:15000/v1');
    expect(mock.fetch.mock.calls.some(([url]) => url === 'https://llm.ucas.com.cn:15000/v1/models')).toBe(true);
  });

  it.each([null, undefined, 'http://llm.ucas.com.cn:15000', 'https://other.example', 'invalid'])(
    'rejects malformed or untrusted endpoints before requesting any key material (%s)', async endpoint => {
      advertise(endpoint);
      await account.signIn(org.orgId, null);
      await account.sync(false);
      expect(account.hasVerifiedSession()).toBe(true);
      expect(account.state().message).toContain('invalid');
      expect(account.provider()).toBeNull();
      expect(mock.fetch.mock.calls.some(([url]) => url.endsWith('/reveal'))).toBe(false);
    },
  );

  it('verifies the issuer, routes only authorized models, and keeps credentials out of public state', async () => {
    await account.signIn(org.orgId, null);
    expect(account.state().message).toBe('');
    expect(account.hasVerifiedSession()).toBe(true);
    expect(account.provider()).toBeNull();
    await account.sync(false);
    expect(account.state().models.map(m => m.id)).toEqual(['ucas-glm']);
    expect(account.provider()?.apiKey).toBe('fixture-model-key');
    await expect(account.sync(true, 'previous-account')).rejects.toThrow('account has changed');
    expect(JSON.stringify(account.state())).not.toContain('fixture-model-key');
    expect(JSON.stringify(account.state())).not.toContain(token);
    const restored = create();
    try { await restored.restore(); expect(restored.state().account?.name).toBe('Employee'); }
    finally { restored.signOut(); }
    account.signOut();
    expect(account.provider()).toBeNull();
    expect(account.state().models).toEqual([]);
  });
  it('rejects a copied encrypted grant from another browser profile before sending it', async () => {
    await account.signIn(org.orgId, null);
    mock.fetch.mockClear();
    const wrongProfile = create('other-browser');
    await wrongProfile.restore();
    expect(wrongProfile.hasVerifiedSession()).toBe(false);
    expect(mock.fetch).not.toHaveBeenCalled();
  });
  it('keeps the workbench locked when the issuer refuses to verify the login', async () => {
    const normal = mock.fetch.getMockImplementation()!;
    mock.fetch.mockImplementation((raw, init) => new URL(raw).pathname === '/api/auth/refresh'
      ? Promise.resolve(new Response(null, { status: 401 })) : normal(raw, init));
    await account.signIn(org.orgId, null);
    expect(account.hasVerifiedSession()).toBe(false);
    expect(account.state().account).toBeNull();
    expect(account.provider()).toBeNull();
  });
  it('cancels an outstanding sign-in without repopulating a signed-out account', async () => {
    let finish!: (response: Response) => void;
    mock.fetch.mockImplementationOnce(() => new Promise(r => { finish = r; }));
    const started = account.signIn(org.orgId, null);
    account.signOut();
    finish(new Response(null, {status:404}));
    await started;
    expect(mock.open).not.toHaveBeenCalled();
    expect(account.state().account).toBeNull();
  });
});
