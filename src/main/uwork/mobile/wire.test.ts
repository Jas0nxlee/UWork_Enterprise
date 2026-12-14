import { crc32 } from 'node:zlib';

import { afterEach, describe, expect, test, vi } from 'vitest';

import { createMobileWire, MobilePayload, type MobileWire, type MobileWireHost } from './wire';
import { ChannelType, decodeMessage, encodeMessage } from './wireCodec';
import { FrameKind } from './wireFrames';

const id = { bridgeSessionId: 'bridge-1', bridgeGeneration: 1, recoveryId: 'recovery-1' };
const open = { ...id, zcode_type: MobilePayload.Open, requestId: 'open', workspaceKey: '/a' };
const call = [ChannelType.Call, 0, 'project', 'readTree'];
const wires: MobileWire[] = [];
function setup(overrides: Partial<MobileWireHost> = {}) {
  const out: Record<string, unknown>[] = [];
  const host: MobileWireHost = {
    deviceSid: 'paired-desktop',
    send(packet) { out.push(packet); },
    workspaces: () => [
      { workspacePath: '/a', label: 'A', projectId: 'project-a' },
      { workspacePath: '/b', label: 'B', projectId: 'project-b' },
    ],
    taskWorkspace: task => task === 'second-task' ? '/b' : undefined,
    call: vi.fn(() => ({ tasks: [] })),
    ...overrides,
  };
  const wire = createMobileWire(host);
  wires.push(wire);
  return { wire, host, out };
}

afterEach(() => {
  for (const wire of wires.splice(0)) wire.dispose();
  vi.useRealTimers();
});

function packet(message: Buffer, seq = 1) {
  return {
    ...id, zcode_type: FrameKind.Data, seq, messageSeq: seq,
    fragmentIndex: 0, fragmentCount: 1, messageBytes: message.length,
    checksum: { algorithm: 'crc32', value: crc32(message).toString(16).padStart(8, '0') },
    dataBase64: message.toString('base64'),
  };
}
const message = (data: Record<string, unknown>) => decodeMessage(Buffer.from(data.dataBase64 as string, 'base64'));

describe('UWork phone wire', () => {
  test('answers bootstrap and directory requests with local targets only', () => {
    const { wire, out } = setup();
    expect(out[0]).toMatchObject({ zcode_type: MobilePayload.RequestView });
    wire.receive({ zcode_type: MobilePayload.Bootstrap, requestId: 'boot' });
    expect(out[1]).toMatchObject({ requestId: 'boot', success: true, result: {
      windowControlSessionId: 'paired-desktop', mobileTaskViewEpoch: out[0].epoch,
      initialViewState: { activeWorkspaceKey: '/a' },
      workspaces: [{ workspacePath: '/a', kind: 'local' }, { workspacePath: '/b', kind: 'local' }],
    } });
    wire.receive({ ...open, workspaceKey: '/b', taskId: 'second-task' });
    wire.receive({ zcode_type: MobilePayload.List, requestId: 'list' });
    expect(out.at(-1)).toMatchObject({ requestId: 'list', result: { activeWorkspaceKey: '/b', activeTaskId: 'second-task' } });
    wire.updateWorkspaces();
    expect(out.at(-1)?.zcode_type).toBe(MobilePayload.Updated);
  });

  test('opens local projects and tasks using the trusted catalog, not a caller supplied path', () => {
    const { wire, host, out } = setup();
    for (const patch of [
      { workspaceKey: '/outside' }, { taskId: 'second-task' }, { taskId: 'unknown' },
      { project: { projectId: 'project-a', hostId: 'remote' } },
      { project: { projectId: 'unknown' } }, { project: { projectId: null as null }, taskId: 'second-task' },
    ]) {
      wire.receive({ ...open, ...patch });
      expect(out.at(-1)?.zcode_type).toBe(MobilePayload.Failed);
    }
    wire.receive({ ...open, project: { projectId: 'project-b', hostId: 'local' } });
    expect(out.at(-2)).toMatchObject({ zcode_type: MobilePayload.Ready, ...id, bridge: { ...id, workspacePath: '/b' } });
    wire.receive(packet(encodeMessage(call, [])));
    expect(host.call).toHaveBeenCalledWith('/b', 'project', 'readTree', [], expect.any(AbortSignal));
    wire.receive({ ...open, bridgeGeneration: 2, taskHostId: 'local', taskId: 'second-task' });
    expect(out.at(-2)).toMatchObject({ bridge: { initialTaskId: 'second-task', workspacePath: '/b' } });
    wire.receive(open);
    expect(out.at(-1)?.zcode_type).toBe(MobilePayload.Failed);
  });

  test('implements ChannelClient initialization, raw frames and cumulative ACK without duplicate execution', async () => {
    const { host, wire, out } = setup();
    wire.receive(open);
    // Literal UWork_frontend ChannelServer Initialize and ChannelClient call packets.
    expect(out[2]).toMatchObject({ zcode_type: FrameKind.Data, messageSeq: 1, dataBase64: 'BAEGyAEA' });
    wire.receive({ ...id, zcode_type: FrameKind.Ack, ackMessageSeq: 1 });
    const bytes = Buffer.from('040406640600010770726f6a656374010872656164547265650400', 'hex');
    const first = { ...packet(bytes), dataBase64: bytes.subarray(0, 8).toString('base64'), fragmentCount: 2 };
    const last = { ...first, seq: 2, dataBase64: bytes.subarray(8).toString('base64'), fragmentIndex: 1 };
    wire.receive(first);
    wire.receive(first);
    wire.receive({ ...last, recoveryId: 'other' });
    expect(host.call).not.toHaveBeenCalled();
    wire.receive(last);
    await Promise.resolve();
    expect(host.call).toHaveBeenCalledTimes(1);
    expect(out[3]).toEqual({ ...id, zcode_type: FrameKind.Ack, ackMessageSeq: 1 });
    expect(message(out[4])).toEqual({ header: [ChannelType.Success, 0], value: { tasks: [] } });
    wire.receive(last);
    expect(host.call).toHaveBeenCalledTimes(1);
    expect(out.at(-1)).toEqual(out[3]);
    wire.receive({ ...open, requestId: 'retry' });
    expect(out.at(-1)).toEqual(out[4]);
  });

  test('waits for the ready announcement before releasing RPC frames, even on a busy relay', () => {
    vi.useFakeTimers();
    const sent: unknown[] = [];
    let blocked = true;
    const { host, wire } = setup({ send(payload) {
      if (blocked) return false;
      sent.push(payload.zcode_type);
    } });
    wire.receive(open);
    wire.receive(packet(encodeMessage(call)));
    expect(host.call).not.toHaveBeenCalled();
    blocked = false;
    vi.advanceTimersByTime(100);
    expect(sent).toEqual([MobilePayload.Ready, FrameKind.Data]);
    blocked = true;
    wire.receive(packet(encodeMessage(call)));
    blocked = false;
    vi.advanceTimersByTime(100);
    expect(sent.at(-1)).toBe(FrameKind.Ack);
    expect(host.call).toHaveBeenCalledOnce();
  });

  test('cancels in-flight requests and unsubscribes on navigation; late results cannot escape', async () => {
    let emit!: (value: unknown) => void;
    let signal!: AbortSignal;
    let resolve!: (value: unknown) => void;
    const unsubscribe = vi.fn();
    const { wire, out } = setup({
      listen: (_p, _c, _n, _a, callback) => { emit = callback; return unsubscribe; },
      call: (_p, _c, _n, _a, abort) => {
        signal = abort;
        return new Promise(done => { resolve = done; });
      },
    });
    wire.receive(open);
    wire.receive(packet(encodeMessage([ChannelType.Listen, 1, 'zcode-task', 'onDynamicTaskEvent'], { taskId: 't' })));
    emit('测试');
    expect(message(out.at(-1)!)).toEqual({ header: [ChannelType.Event, 1], value: '测试' });
    wire.receive(packet(encodeMessage(call), 2));
    wire.receive({ ...open, bridgeGeneration: 2, workspaceKey: '/b' });
    expect(signal.aborted).toBe(true);
    expect(unsubscribe).toHaveBeenCalledOnce();
    const count = out.length;
    emit('stale');
    resolve('stale');
    await Promise.resolve();
    expect(out).toHaveLength(count);
  });

  test('rejects native writes and conceals internal exception details', async () => {
    const { wire, out } = setup({ call: () => { throw new Error('secret'); } });
    wire.receive({ zcode_type: MobilePayload.Platform, method: 'saveMcpToUserDirectory', requestId: 'native' });
    expect(out.at(-1)).toMatchObject({ success: false });
    wire.receive(open);
    wire.receive(packet(encodeMessage(call, [])));
    await Promise.resolve();
    const reply = message(out.at(-1)!);
    expect(reply.header).toEqual([ChannelType.Error, 0]);
    expect(JSON.stringify(reply.value)).not.toContain('secret');
  });

  test.each([
    { seq: 2 }, { messageSeq: 2 }, { dataBase64: '====' }, { messageBytes: 20_000_000 },
    { checksum: { algorithm: 'crc32', value: '00000000' } },
  ])('fails closed on damaged or oversized frames (%j)', patch => {
    const { wire, host, out } = setup();
    wire.receive(open);
    const good = packet(encodeMessage(call));
    wire.receive({ ...good, ...patch });
    expect(out.at(-1)?.zcode_type).toBe(MobilePayload.Degraded);
    wire.receive(good);
    expect(host.call).not.toHaveBeenCalled();
  });

  test('ignores retries after shutdown and times out a partial frame', () => {
    vi.useFakeTimers();
    const { wire, out } = setup();
    wire.receive(open);
    wire.receive({ ...packet(encodeMessage(call)), fragmentCount: 2 });
    vi.advanceTimersByTime(30_001);
    expect(out.at(-1)?.zcode_type).toBe(MobilePayload.Degraded);
    wire.dispose();
    const count = out.length;
    wire.receive(open);
    wire.updateWorkspaces();
    vi.advanceTimersByTime(60_000);
    expect(out).toHaveLength(count);
  });
});
