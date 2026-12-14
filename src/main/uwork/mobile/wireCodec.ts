/**
 * Binary ChannelClient framing used by UWork_frontend's /remote/v4 page.
 * Interop reference: packages/rpc/src/{channels.shared,serialization}.ts @ 33cede2c.
 * Each message is a tagged header followed by one tagged argument/result.
 */
export const ChannelType = {
  Call: 100, Cancel: 101, Listen: 102, Unlisten: 103,
  Initialize: 200, Success: 201, Error: 202, Event: 204,
} as const;

const Tag = { Missing: 0, Text: 1, Bytes: 2, VSBuffer: 3, Array: 4, Json: 5, Int: 6 } as const;
const MAX_DEPTH = 32;
const MAX_NODES = 100_000;
const MAX_MESSAGE_BYTES = 16 * 1024 * 1024;
const utf8 = new TextDecoder('utf-8', { fatal: true });

function invalid(): never {
  throw new Error('Invalid remote RPC message');
}

export function decodeMessage(message: Buffer): { header: unknown[]; value: unknown } {
  if (message.length > MAX_MESSAGE_BYTES) invalid();
  let offset = 0;
  let remaining = MAX_NODES;
  function int32() {
    let n = 0;
    for (let shift = 0; shift < 32; shift += 7) {
      const byte = message.readUInt8(offset++);
      if (shift === 28 && byte > 15) invalid();
      n |= (byte & 127) << shift;
      if (byte < 128) return n;
    }
    return invalid();
  }
  function read(depth: number): unknown {
    if (depth > MAX_DEPTH || --remaining < 0) invalid();
    const tag = message.readUInt8(offset++);
    if (tag === Tag.Missing) return undefined;
    const n = int32();
    if (tag === Tag.Int) return n;
    if (n < 0 || n > message.length - offset) invalid();
    if (tag === Tag.Array) {
      if (n > remaining) invalid();
      return Array.from({ length: n }, () => read(depth + 1));
    }
    const bytes = message.subarray(offset, offset + n);
    offset += n;
    if (tag === Tag.Bytes || tag === Tag.VSBuffer) return bytes;
    if (tag === Tag.Text) return utf8.decode(bytes);
    if (tag === Tag.Json) return JSON.parse(utf8.decode(bytes));
    return invalid();
  }
  const header = read(0);
  const value = read(0);
  if (!Array.isArray(header) || offset !== message.length) invalid();
  return { header, value };
}

export function encodeMessage(header: unknown[], value?: unknown): Buffer {
  const parts: Buffer[] = [];
  let length = 0;
  let remaining = MAX_NODES;
  function append(data: Buffer) {
    length += data.length;
    if (length > MAX_MESSAGE_BYTES) invalid();
    parts.push(data);
  }
  function tagged(tag: number, n: number) {
    const prefix = [tag];
    let bits = n >>> 0;
    while (bits >= 128) {
      prefix.push(128 | (bits & 127));
      bits >>>= 7;
    }
    prefix.push(bits);
    append(Buffer.from(prefix));
  }
  function write(item: unknown, depth: number) {
    if (depth > MAX_DEPTH || --remaining < 0) invalid();
    if (item === undefined) {
      append(Buffer.from([Tag.Missing]));
    } else if (Array.isArray(item)) {
      tagged(Tag.Array, item.length);
      for (const element of item) write(element, depth + 1);
    } else if (typeof item === 'number' && (item | 0) === item) {
      tagged(Tag.Int, item);
    } else if (item instanceof Uint8Array) {
      tagged(Tag.Bytes, item.byteLength);
      append(Buffer.from(item));
    } else {
      const text = typeof item === 'string';
      const bytes = Buffer.from(text ? item : JSON.stringify(item));
      tagged(text ? Tag.Text : Tag.Json, bytes.length);
      append(bytes);
    }
  }
  write(header, 0);
  write(value, 0);
  return Buffer.concat(parts, length);
}
