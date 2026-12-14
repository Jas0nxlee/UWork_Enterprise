import { crc32 } from 'node:zlib';

import { z } from 'zod';

// UWork_frontend packages/shared/src/web-remote-control-rpc-transport.ts @ 33cede2c.
// The relay adds JSON and timestamps. Leave room for both even with longest IDs.
const MAX_FRAME = 1024 * 1024;
const FRAGMENT = 512 * 1024;
const REPLAY_LIMIT = 8 * MAX_FRAME;
const ASSEMBLY_MS = 30_000;
const ACK_MS = 45_000;
export const FrameKind = { Data: 'rpc-frame', Ack: 'rpc-frame-ack' } as const;
const id = z.string().min(1).max(256).regex(/^[\w.~-]+$/);
export const bridgeId = z.object({
  bridgeSessionId: id,
  bridgeGeneration: z.number().int().nonnegative().optional(),
  recoveryId: id.optional(),
});
export type BridgeId = z.infer<typeof bridgeId>;
const sequence = z.number().int().positive();
const frame = bridgeId.extend({
  zcode_type: z.literal(FrameKind.Data),
  seq: sequence,
  messageSeq: sequence,
  fragmentIndex: z.number().int().min(0).max(63),
  fragmentCount: sequence.max(64),
  messageBytes: sequence.max(16 * MAX_FRAME),
  checksum: z.object({ algorithm: z.literal('crc32'), value: z.string().regex(/^[a-f0-9]{8}$/) }).strict(),
  dataBase64: z.string().min(4).max(MAX_FRAME),
}).strict();
const ack = bridgeId.extend({
  zcode_type: z.literal(FrameKind.Ack), ackMessageSeq: sequence,
}).strict();
type Frame = z.infer<typeof frame>;
type Send = (payload: Record<string, unknown>) => boolean | void;

function frameBytes(frame: Frame) {
  return Buffer.byteLength(JSON.stringify({
    type: 'data', payload: frame, client_ts: Number.MAX_SAFE_INTEGER, server_ts: Number.MAX_SAFE_INTEGER,
  }));
}

function digest(data: Buffer) {
  return crc32(data).toString(16).padStart(8, '0');
}

function requireFrame(ok: boolean) {
  if (!ok) throw new Error('Invalid remote frame');
}

export function matchesBridge(identity: BridgeId, payload: Record<string, unknown>) {
  return identity.bridgeSessionId === payload.bridgeSessionId
    && identity.bridgeGeneration === payload.bridgeGeneration && identity.recoveryId === payload.recoveryId;
}

/** A single acknowledged duplex RPC connection, scoped to one mobile bridge generation. */
export function createFrames(identity: BridgeId, send: Send, fault: () => void) {
  let outboundSeq = 0;
  let outboundMessage = 0;
  let buffered = 0;
  const pending = new Map<number, { frames: Frame[]; bytes: number; deadline: number; next: number }>();
  let retry: NodeJS.Timeout | undefined;
  let pendingAck = 0;
  let highestSent = 0;
  let flushing = false;
  let disposed = false;
  let ackTimeout: NodeJS.Timeout | undefined;
  let incomingSeq = 0;
  let incomingMessage = 0;
  let parts: Buffer[] = [];
  let assembled = 0;
  let first: Frame | undefined;
  let assemblyTimeout: NodeJS.Timeout | undefined;
  const recent = new Map<number, string>();

  function scheduleAckTimeout() {
    clearTimeout(ackTimeout);
    const oldest = pending.values().next().value;
    if (oldest) ackTimeout = setTimeout(fault, Math.max(0, oldest.deadline - Date.now()));
  }

  function flush() {
    if (flushing || disposed) return;
    flushing = true;
    clearTimeout(retry);
    try {
      if (pendingAck) {
        if (send({ ...identity, zcode_type: FrameKind.Ack, ackMessageSeq: pendingAck }) === false) {
          retry = setTimeout(flush, 100);
          return;
        }
        pendingAck = 0;
      }
      for (const batch of pending.values()) {
        while (batch.next < batch.frames.length && !disposed) {
          const piece = batch.frames[batch.next];
          if (batch.next + 1 === batch.frames.length) highestSent = Math.max(highestSent, piece.messageSeq);
          if (send(piece) === false) {
            retry = setTimeout(flush, 100);
            return;
          }
          batch.next++;
        }
      }
    } catch { fault(); }
    finally { flushing = false; }
  }

  function acknowledge() {
    pendingAck = incomingMessage;
    flush();
  }

  return {
    sendMessage(message: Buffer) {
      const fragmentCount = Math.ceil(message.length / FRAGMENT);
      const checksum = { algorithm: 'crc32', value: digest(message) } as const;
      const messageSeq = ++outboundMessage;
      const frames: Frame[] = [];
      let bytes = 0;
      for (let i = 0; i < fragmentCount; i++) {
        const dataBase64 = message.toString('base64', i * FRAGMENT, (i + 1) * FRAGMENT);
        const piece = {
          ...identity, zcode_type: FrameKind.Data, seq: ++outboundSeq, messageSeq,
          fragmentIndex: i, fragmentCount, messageBytes: message.length, checksum, dataBase64,
        };
        bytes += frameBytes(piece);
        if (buffered + bytes > REPLAY_LIMIT) return fault();
        frames.push(piece);
      }
      pending.set(messageSeq, { frames, bytes, deadline: Date.now() + ACK_MS, next: 0 });
      buffered += bytes;
      if (pending.size === 1) scheduleAckTimeout();
      flush();
    },
    replay() {
      for (const batch of pending.values()) batch.next = 0;
      flush();
    },
    receive(payload: Record<string, unknown>): Buffer | undefined {
      if (!matchesBridge(identity, payload)) return;
      if (payload.zcode_type === FrameKind.Ack) {
        const { ackMessageSeq } = ack.parse(payload);
        requireFrame(ackMessageSeq <= highestSent);
        for (const [seq, batch] of pending) {
          if (seq > ackMessageSeq) break;
          buffered -= batch.bytes;
          pending.delete(seq);
        }
        scheduleAckTimeout();
        return;
      }
      const piece = frame.parse(payload);
      requireFrame(frameBytes(piece) <= MAX_FRAME);
      const data = Buffer.from(piece.dataBase64, 'base64');
      requireFrame(data.length > 0 && data.toString('base64') === piece.dataBase64);
      const fingerprint = [piece.messageSeq, piece.fragmentIndex, piece.fragmentCount, piece.messageBytes,
        piece.checksum.value, data.length, digest(data)].join('/');
      if (piece.seq <= incomingSeq) {
        requireFrame(!recent.has(piece.seq) || recent.get(piece.seq) === fingerprint);
        acknowledge();
        return;
      }
      requireFrame(piece.seq === incomingSeq + 1 && piece.messageSeq === incomingMessage + 1
        && piece.fragmentIndex === parts.length && piece.fragmentIndex < piece.fragmentCount);
      if (!first) {
        first = piece;
        assemblyTimeout = setTimeout(fault, ASSEMBLY_MS);
      }
      assembled += data.length;
      requireFrame(piece.messageBytes === first.messageBytes && assembled <= first.messageBytes
        && piece.fragmentCount === first.fragmentCount && piece.checksum.value === first.checksum.value);
      recent.set(++incomingSeq, fingerprint);
      recent.delete(incomingSeq - 128);
      parts.push(data);
      if (parts.length < first.fragmentCount) return;
      clearTimeout(assemblyTimeout);
      requireFrame(assembled === first.messageBytes);
      const message = Buffer.concat(parts, assembled);
      requireFrame(digest(message) === first.checksum.value);
      parts = [];
      first = undefined;
      assembled = 0;
      incomingMessage++;
      acknowledge();
      return message;
    },
    dispose() {
      disposed = true;
      clearTimeout(retry);
      clearTimeout(ackTimeout);
      clearTimeout(assemblyTimeout);
      pending.clear();
      recent.clear();
      first = undefined;
      parts = [];
    },
  };
}
