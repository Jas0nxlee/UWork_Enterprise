import { createHmac } from 'node:crypto';
import { EventEmitter } from 'node:events';

import { afterEach, describe, expect, test, vi } from 'vitest';
import { type ClientOptions, WebSocket } from 'ws';

import { MobileFailure, MobileStatus } from '../../../shared/uwork/mobile';
import type { VerifiedIdentity } from '../protocol';
import { type Relay, RelayFrame as Frame, startRelay } from './relay';
import { relayOrigin } from './relayDirectory';

class Socket extends EventEmitter {
  readyState = WebSocket.OPEN;
  bufferedAmount = 0;
  outgoing: Record<string, unknown>[] = [];
  send(raw: string) { this.outgoing.push(JSON.parse(raw)); }
  terminate = vi.fn();
  push(message: object) { this.emit('message', Buffer.from(JSON.stringify(message)), false); }
  match(terminal: string) {
    this.push({ type: Frame.Status, pair_status: Frame.Matched, terminal_sid: terminal });
  }
  data(payload: object) { this.push({ type: Frame.Data, payload }); }
  identify() { this.data({ zcode_type: Frame.Identity, token: 'phone-fixture' }); }
}

const sid = 'device-1';
const employee = { org_id: 'org-a', id: 'employee' };
const directory = '/api/client/remote-devices/' + sid;
const pairings = '/api/client/remote-pairings/';
const running = new Set<Relay>();
function fixture(overrides: {
  verify?(): Promise<Response>;
  registerStatus?: number;
  pairingSid?: string;
  expired?: boolean;
} = {}) {
  const sockets: Socket[] = [];
  const connect = vi.fn((_url: URL, _options: ClientOptions) => {
    const socket = new Socket();
    sockets.push(socket);
    return socket as unknown as WebSocket;
  });
  const identity: VerifiedIdentity = {
    userId: employee.id, orgId: employee.org_id, name: 'Employee', token: 'desktop-fixture',
    expiresAt: Date.now() + (overrides.expired ? -1 : 100_000),
  };
  const owner = { current: identity as VerifiedIdentity | null };
  const controller = new AbortController();
  let polled = false;
  const http = vi.fn(async (url: string, init: RequestInit) => {
    if (url.endsWith('/api/auth/refresh')) {
      return overrides.verify?.() ?? Response.json({ user: employee });
    }
    if (url.includes(pairings + 'next?')) {
      if (!polled) {
        polled = true;
        return Response.json({ pairing: { id: 'pair-1', deviceSid: overrides.pairingSid ?? sid } });
      }
      return new Promise<Response>((_, reject) => init.signal?.addEventListener('abort', () => reject(), { once: true }));
    }
    return new Response(null, { status: init.method === 'PUT' ? overrides.registerStatus ?? 200 : 200 });
  });
  const status = vi.fn();
  const receive = vi.fn();
  const relay = startRelay({
    identity, currentIdentity: () => owner.current, deviceName: 'Desk', deviceMid: 'mid-1', appVersion: '1.0',
    onStatus: status, onPayload: receive, signal: controller.signal,
  }, { connect, fetch: http as unknown as typeof fetch });
  running.add(relay);
  const socket = sockets[0];
  const authorize = () => {
    socket.emit('open');
    socket.push({ type: Frame.Registered, device_sid: sid });
    socket.push({ type: Frame.Challenge, nonce: 'nonce-1' });
    socket.push({ type: Frame.Authorized, device_sid: sid, pair_status: Frame.Waiting });
  };
  return { sockets, socket, http, authorize, connect, status, receive, controller, owner, relay };
}

afterEach(async () => {
  await Promise.all([...running].map(r => r.stop()));
  running.clear();
  vi.useRealTimers();
});

describe('self-hosted UWork mobile relay', () => {
  test('registers and answers only through the deployment, gates both directions and unregisters once', async () => {
    const f = fixture();
    f.authorize();
    const { socket, relay, http } = f;
    const [url, options] = f.connect.mock.calls[0];
    expect(url.href).toBe(relayOrigin.replace('https:', 'wss:') + '/remote/ws?mid=mid-1');
    expect(options.headers).toEqual({ 'X-Device-ID': 'mid-1' });
    const [registration, auth, proof] = socket.outgoing;
    expect(registration).toMatchObject({ type: Frame.Register, device_mid: 'mid-1', meta: { name: 'Desk' } });
    expect(auth).toMatchObject({ type: Frame.Authenticate, device_sid: sid, role: Frame.Device });
    const hash = String(registration.pass_hash);
    expect(proof).toMatchObject({ type: Frame.Proof, device_sid: sid,
      proof: createHmac('sha256', hash).update('nonce-1|device|device-1').digest('base64url') });
    await vi.waitFor(() => expect(http.mock.calls.some(([path]) => path.endsWith('/answer'))).toBe(true));
    const [device, poll, answer] = http.mock.calls;
    expect(device[0]).toBe(relayOrigin + directory);
    expect(device[1]).toMatchObject({ method: 'PUT', redirect: 'error', credentials: 'omit',
      headers: { Authorization: 'Bearer desktop-fixture' } });
    expect(JSON.parse(String(device[1].body))).toEqual({ deviceMid: 'mid-1', name: 'Desk', platform: process.platform });
    expect(poll[0]).toBe(relayOrigin + pairings + 'next?deviceSid=device-1&wait=25');
    expect(answer[0]).toBe(relayOrigin + pairings + 'pair-1/answer');
    expect(JSON.parse(String(answer[1].body))).toEqual({ sid, hash });
    expect(relay.deviceSid).toBe(sid);
    expect(f.status).toHaveBeenLastCalledWith(MobileStatus.Waiting);
    const input = { zcode_type: 'bootstrap-request', requestId: 'request-1' };
    socket.match('phone-1');
    socket.identify();
    socket.data(input);
    expect(f.receive).not.toHaveBeenCalled();
    expect(relay.send(input)).toBe(false);
    await vi.waitFor(() => expect(f.status).toHaveBeenLastCalledWith(MobileStatus.Connected));
    expect(http).toHaveBeenCalledWith(relayOrigin + '/api/auth/refresh',
      expect.objectContaining({ method: 'POST', headers: expect.objectContaining({ Authorization: 'Bearer phone-fixture' }) }));
    socket.data(input);
    expect(f.receive).toHaveBeenCalledExactlyOnceWith(input);
    expect(relay.send(input)).toBe(true);
    expect(socket.outgoing.at(-1)).toMatchObject({ type: Frame.Data, payload: input });
    expect(relay.send({ oversize: 'x'.repeat(1024 * 1024) })).toBe(false);
    socket.match('phone-2');
    socket.data(input);
    expect(f.status).toHaveBeenLastCalledWith(MobileStatus.Verifying);
    expect(f.receive).toHaveBeenCalledTimes(1);
    expect(relay.send(input)).toBe(false);
    f.controller.abort();
    expect(socket.terminate).toHaveBeenCalledOnce();
    await relay.stop();
    expect(http.mock.calls.filter(([, init]) => init.method === 'DELETE').map(([address]) => address))
      .toEqual([relayOrigin + directory]);
    expect(f.status).toHaveBeenLastCalledWith(MobileStatus.Off, undefined);
  });

  test.each([{ ...employee, id: 'other' }, { ...employee, org_id: 'other' }])(
    'rejects a different account or organization despite successful HMAC pairing', async user => {
      const f = fixture({ verify: async () => Response.json({ user }) });
      f.authorize();
      f.socket.match('phone-1');
      f.socket.identify();
      await vi.waitFor(() => expect(f.status).toHaveBeenLastCalledWith(MobileStatus.Failed, MobileFailure.Identity));
      expect(f.relay.send({})).toBe(false);
      expect(f.socket.terminate).toHaveBeenCalledOnce();
    },
  );

  test('a stale verification cannot grant a new phone access, and logout revokes the live grant', async () => {
    const pending = Promise.withResolvers<Response>();
    const f = fixture({ verify: vi.fn().mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(Response.json({ user: employee })) });
    f.authorize();
    f.socket.match('phone-1');
    f.socket.identify();
    f.socket.match('phone-2');
    pending.resolve(Response.json({ user: employee }));
    await new Promise(resolve => setImmediate(resolve));
    expect(f.status).toHaveBeenLastCalledWith(MobileStatus.Verifying);
    expect(f.relay.send({})).toBe(false);
    f.socket.identify();
    await vi.waitFor(() => expect(f.status).toHaveBeenLastCalledWith(MobileStatus.Connected));
    f.owner.current = null;
    f.socket.data({ message: 'after logout' });
    expect(f.receive).not.toHaveBeenCalled();
    expect(f.status).toHaveBeenLastCalledWith(MobileStatus.Failed, MobileFailure.Session);
  });

  test('does not answer for a different device or accept a missing terminal ID', async () => {
    const f = fixture({ pairingSid: 'another-device' });
    f.authorize();
    await vi.waitFor(() => expect(f.http).toHaveBeenCalledTimes(2));
    expect(f.http.mock.calls.some(([url]) => url.endsWith('/answer'))).toBe(false);
    f.socket.match('');
    expect(f.status).toHaveBeenLastCalledWith(MobileStatus.Failed, MobileFailure.Identity);
  });

  test('refuses expired sessions and fails closed on directory rejection', async () => {
    const expired = fixture({ expired: true });
    expect(expired.connect).not.toHaveBeenCalled();
    const f = fixture({ registerStatus: 401 });
    f.authorize();
    await vi.waitFor(() => expect(f.status).toHaveBeenLastCalledWith(MobileStatus.Failed, MobileFailure.Session));
    expect(f.relay.send({})).toBe(false);
  });

  test('heartbeats, reconnects with the existing SID and ignores late frames from the old socket', async () => {
    vi.useFakeTimers();
    const f = fixture();
    f.authorize();
    await vi.advanceTimersByTimeAsync(12_000);
    expect(f.socket.outgoing.at(-1)).toMatchObject({ type: Frame.Query, device_sid: sid });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(f.status).toHaveBeenLastCalledWith(MobileStatus.Reconnecting);
    expect(f.sockets).toHaveLength(2);
    f.sockets[1].emit('open');
    expect(f.sockets[1].outgoing[0]).toMatchObject({ type: Frame.Authenticate, device_sid: sid });
    f.socket.match('stale');
    f.socket.identify();
    f.socket.data({ message: 'stale' });
    expect(f.receive).not.toHaveBeenCalled();
    await f.relay.stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(f.sockets).toHaveLength(2);
  });
});
