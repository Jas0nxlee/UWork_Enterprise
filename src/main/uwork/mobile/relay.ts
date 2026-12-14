import { createHash, createHmac, randomBytes } from 'node:crypto';

import { type ClientOptions, WebSocket } from 'ws';

import { MobileFailure, MobileStatus } from '../../../shared/uwork/mobile';
import type { VerifiedIdentity } from '../protocol';
import { relayOrigin, startDirectory, verifyPhone } from './relayDirectory';

// UWork_frontend 33cede2c: self-hosted HMAC device protocol. A relay match
// establishes transport only. Each terminal must also prove employee identity.
export const RelayFrame = {
  Register: 'device_register_init',
  Registered: 'device_register_ack',
  Authenticate: 'auth_init',
  Challenge: 'auth_challenge',
  Proof: 'auth_response',
  Authorized: 'auth_ack',
  Query: 'pair_status_query',
  Status: 'pair_status_ack',
  Waiting: 'waiting',
  Matched: 'matched',
  Device: 'device',
  Data: 'data',
  Identity: 'enterprise-identity',
  AppError: 'app-error',
  IdentityRequired: 'enterprise-identity-required',
  IdentityRejected: 'enterprise-identity-rejected',
  Error: 'error',
  InvalidDevice: 'AUTH_FAILED',
  InvalidRequest: 'WRONG_PARAM',
} as const;

const maxBytes = 1024 * 1024;
const validSid = (id: unknown): id is string => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,512}$/.test(id);
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

export interface RelayOptions {
  identity: VerifiedIdentity;
  currentIdentity?(): VerifiedIdentity | null;
  deviceMid: string;
  deviceName: string;
  appVersion?: string;
  signal: AbortSignal;
  onStatus(status: MobileStatus, detail?: string): void;
  onPayload(payload: unknown): void;
}

interface RelayPorts {
  fetch: typeof fetch;
  connect(url: URL, options: ClientOptions): WebSocket;
}

export interface Relay {
  readonly deviceSid: string;
  stop(): Promise<void>;
  send(payload: unknown): boolean;
}

export function startRelay(options: RelayOptions, ports: RelayPorts = {
  fetch, connect: (url, config) => new WebSocket(url, config),
}): Relay {
  const { deviceMid, identity } = options;
  const meta = { name: options.deviceName, version: options.appVersion || process.versions.electron || process.version, platform: process.platform };
  const url = new URL('/remote/ws', relayOrigin);
  url.protocol = 'wss:';
  url.searchParams.set('mid', deviceMid);
  const passHash = createHash('sha256').update(randomBytes(24).toString('base64url')).digest('base64');
  let deviceSid = '';
  let directory: ReturnType<typeof startDirectory> | undefined;
  let socket: WebSocket | undefined;
  let terminal: AbortController | undefined;
  let terminalSid = '';
  let checked = false;
  let registered = false;
  let failures = 0;
  let resetDevice = false;
  let stopped: Promise<void> | undefined;
  let watchdog: ReturnType<typeof setTimeout>;
  let heartbeat: ReturnType<typeof setTimeout>;
  let admission: ReturnType<typeof setTimeout>;
  let retry: ReturnType<typeof setTimeout>;
  let expiry: ReturnType<typeof setTimeout>;

  function revokeTerminal() {
    clearTimeout(admission);
    terminal?.abort();
    terminal = undefined;
    terminalSid = '';
    checked = false;
  }

  function disconnect() {
    clearTimeout(watchdog);
    clearTimeout(heartbeat);
    revokeTerminal();
    registered = false;
    directory?.cancel();
    const old = socket;
    socket = undefined;
    old?.terminate();
  }

  function finish(reason?: MobileFailure): Promise<void> {
    if (stopped) return stopped;
    options.signal.removeEventListener('abort', stop);
    clearTimeout(expiry);
    clearTimeout(retry);
    disconnect();
    stopped = directory?.unregister() ?? Promise.resolve();
    deviceSid = '';
    options.onStatus(reason ? MobileStatus.Failed : MobileStatus.Off, reason);
    return stopped;
  }

  function stop() { return finish(); }
  function active(): boolean {
    if (stopped || options.signal.aborted) return false;
    const current = options.currentIdentity ? options.currentIdentity() : identity;
    if (identity.expiresAt > Date.now() && current && current.expiresAt > Date.now() &&
        current.orgId === identity.orgId && current.userId === identity.userId && current.token === identity.token) {
      return true;
    }
    void finish(MobileFailure.Session);
    return false;
  }

  function checkExpiry() {
    if (active()) expiry = setTimeout(checkExpiry, Math.min(identity.expiresAt - Date.now(), 2_147_483_647));
  }

  function write(message: object): boolean {
    if (!active() || socket?.readyState !== WebSocket.OPEN || socket.bufferedAmount > 4 * maxBytes) return false;
    try {
      const raw = JSON.stringify(message);
      if (Buffer.byteLength(raw) > maxBytes) return false;
      socket.send(raw);
      return true;
    } catch { return false; }
  }

  const data = (payload: unknown) => write({ type: RelayFrame.Data, payload, client_ts: Math.floor(Date.now() / 1000) });
  const send = (payload: unknown) => checked && registered && data(payload);

  function reconnect() {
    if (!active()) return;
    disconnect();
    options.onStatus(MobileStatus.Reconnecting);
    if (active()) retry = setTimeout(connect, Math.min(1_000 * 2 ** failures++, 30_000) + Math.random() * 500);
  }

  function beat() {
    if (!write({ type: RelayFrame.Query, device_sid: deviceSid, client_ts: Date.now() })) return reconnect();
    heartbeat = setTimeout(beat, 8_000 + Math.random() * 4_000);
  }

  function rejectPhone(reason: string) {
    data({ zcode_type: RelayFrame.AppError, reason, error: reason });
    void finish(MobileFailure.Identity);
  }

  function match(message: Record<string, unknown>) {
    clearTimeout(watchdog);
    watchdog = setTimeout(reconnect, 30_000);
    if (message.pair_status === RelayFrame.Waiting) {
      if (terminal) {
        revokeTerminal();
        options.onStatus(registered ? MobileStatus.Waiting : MobileStatus.Connecting);
      }
      return;
    }
    if (message.pair_status !== RelayFrame.Matched || !validSid(message.terminal_sid)) {
      return rejectPhone(RelayFrame.IdentityRequired);
    }
    if (terminalSid === message.terminal_sid) return;
    revokeTerminal();
    terminal = new AbortController();
    terminalSid = message.terminal_sid;
    admission = setTimeout(() => rejectPhone(RelayFrame.IdentityRequired), 12_000);
    options.onStatus(MobileStatus.Verifying);
  }

  async function receive(payload: unknown) {
    if (!terminal || !isRecord(payload)) return;
    if (payload.zcode_type !== RelayFrame.Identity) {
      if (checked && registered) options.onPayload(payload);
      return;
    }
    if (checked) return;
    const token = payload.token;
    if (typeof token !== 'string' || !token.trim() || token.length > 16384) {
      return rejectPhone(RelayFrame.IdentityRejected);
    }
    // Replacement, reconnect, another identity frame, or logout cancels an
    // in-flight lookup. Late responses cannot grant or revoke a newer session.
    terminal.abort();
    terminal = new AbortController();
    const { signal } = terminal;
    const allowed = await verifyPhone(identity, token, signal, ports.fetch).catch(() => false);
    if (signal.aborted || !active()) return;
    clearTimeout(admission);
    if (!allowed) return rejectPhone(RelayFrame.IdentityRejected);
    checked = true;
    if (registered) options.onStatus(MobileStatus.Connected);
  }

  function connect() {
    if (!active()) return;
    const authenticate = () => write({
      type: RelayFrame.Authenticate, role: RelayFrame.Device, device_sid: deviceSid, meta, client_ts: Date.now(),
    });
    let expected: string = deviceSid ? RelayFrame.Challenge : RelayFrame.Registered;
    const socketRef = ports.connect(url, {
      headers: { 'X-Device-ID': deviceMid }, handshakeTimeout: 10_000, followRedirects: false,
      maxPayload: maxBytes, perMessageDeflate: true,
    });
    socket = socketRef;
    const current = () => socket === socketRef && active();
    watchdog = setTimeout(reconnect, 15_000);
    socketRef.on('open', () => {
      if (!current()) return;
      if (deviceSid) authenticate();
      else write({
        type: RelayFrame.Register, device_mid: deviceMid, pass_hash: passHash, meta, client_ts: Date.now(),
      });
    });
    socketRef.on('close', () => { if (current()) reconnect(); });
    socketRef.on('error', () => { if (current()) reconnect(); });
    socketRef.on('message', (bytes, binary) => {
      if (!current()) return;
      if (binary) return;
      let message: unknown;
      try { message = JSON.parse(bytes.toString()); } catch { return; }
      if (!isRecord(message)) return;
      if (message.type === RelayFrame.Error) {
        if (message.code === RelayFrame.InvalidRequest) return void finish(MobileFailure.Relay);
        if (message.code === RelayFrame.InvalidDevice) {
          if (!deviceSid || resetDevice) return void finish(MobileFailure.Relay);
          resetDevice = true;
          directory?.cancel();
          void directory?.unregister();
          directory = undefined;
          deviceSid = '';
        }
        return reconnect();
      }
      if (message.type === RelayFrame.Data && expected === RelayFrame.Status) {
        void receive(message.payload).catch(() => { if (current()) void finish(MobileFailure.Relay); });
        return;
      }
      if (message.type !== expected) return;
      switch (message.type) {
        case RelayFrame.Registered:
          if (!validSid(message.device_sid)) return void finish(MobileFailure.Relay);
          deviceSid = message.device_sid;
          expected = RelayFrame.Challenge;
          authenticate();
          break;
        case RelayFrame.Challenge: {
          if (typeof message.nonce !== 'string' || !message.nonce || message.nonce.length > 1024) {
            return void finish(MobileFailure.Relay);
          }
          const proof = createHmac('sha256', passHash)
            .update(`${message.nonce}|${RelayFrame.Device}|${deviceSid}`).digest('base64url');
          expected = RelayFrame.Authorized;
          write({ type: RelayFrame.Proof, device_sid: deviceSid, proof, client_ts: Date.now() });
          break;
        }
        case RelayFrame.Authorized:
          if (message.device_sid !== deviceSid) return void finish(MobileFailure.Relay);
          expected = RelayFrame.Status;
          directory = startDirectory({
            deviceSid, deviceMid, deviceName: meta.name, passHash, token: identity.token, fetchImpl: ports.fetch,
            active: current,
            onReady: () => {
              registered = true;
              failures = 0;
              if (checked) options.onStatus(MobileStatus.Connected);
              else if (!terminal) options.onStatus(MobileStatus.Waiting);
            },
            onFailure: detail => { void finish(detail); },
          });
          heartbeat = setTimeout(beat, 8_000 + Math.random() * 4_000);
          match(message);
          break;
        case RelayFrame.Status:
          match(message);
          break;
      }
    });
  }

  if (options.signal.aborted) void stop();
  else if (active()) {
    options.signal.addEventListener('abort', stop, { once: true });
    options.onStatus(MobileStatus.Connecting);
    checkExpiry();
    connect();
  }
  return { get deviceSid() { return deviceSid; }, send, stop };
}
