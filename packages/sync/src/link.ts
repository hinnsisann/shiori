/**
 * Message framing over a reliable, ordered byte channel (an RTCDataChannel in
 * the app, an in-memory pipe in tests). Messages larger than the channel's
 * maxMessageSize are split into fragments, and sending waits while the
 * channel's buffer is full (SYNC-05 flow control).
 */
export interface RawChannel {
  send(data: Uint8Array): void;
  /** Resolves once the outgoing buffer has room again. */
  drained(): Promise<void>;
  onmessage: ((data: Uint8Array) => void) | null;
}

export type MessageHandler = (header: Record<string, unknown>, payload: Uint8Array | null) => void;

/** Largest message we are willing to reassemble. */
export const MAX_MESSAGE_BYTES = 64 * 1024 * 1024;

const WHOLE = 0;
const FRAGMENT = 1;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function encodeMessage(header: object, payload: Uint8Array | null): Uint8Array {
  const json = encoder.encode(JSON.stringify(header));
  const out = new Uint8Array(4 + json.length + (payload?.length ?? 0));
  new DataView(out.buffer).setUint32(0, json.length);
  out.set(json, 4);
  if (payload) out.set(payload, 4 + json.length);
  return out;
}

function decodeMessage(bytes: Uint8Array): { header: Record<string, unknown>; payload: Uint8Array | null } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const length = view.getUint32(0);
  const header = JSON.parse(decoder.decode(bytes.subarray(4, 4 + length))) as Record<string, unknown>;
  const rest = bytes.subarray(4 + length);
  return { header, payload: rest.length ? rest.slice() : null };
}

export class Link {
  private nextId = 1;
  private partial = new Map<number, { parts: Uint8Array[]; received: number; bytes: number }>();
  private listener: MessageHandler | null = null;
  /** Messages decoded before the session attached its handler; delivered in order once it does. */
  private early: [Record<string, unknown>, Uint8Array | null][] = [];
  onerror: ((error: Error) => void) | null = null;

  constructor(
    private channel: RawChannel,
    private maxFrameBytes: number,
  ) {
    channel.onmessage = (data) => {
      try {
        this.receive(data);
      } catch (error) {
        this.onerror?.(error instanceof Error ? error : new Error(String(error)));
      }
    };
  }

  async send(header: object, payload: Uint8Array | null = null): Promise<void> {
    const message = encodeMessage(header, payload);
    const room = this.maxFrameBytes - 1;
    if (message.length <= room) {
      await this.channel.drained();
      const frame = new Uint8Array(message.length + 1);
      frame[0] = WHOLE;
      frame.set(message, 1);
      this.channel.send(frame);
      return;
    }
    const partBytes = room - 12;
    const id = this.nextId++;
    const count = Math.ceil(message.length / partBytes);
    for (let index = 0; index < count; index++) {
      const slice = message.subarray(index * partBytes, (index + 1) * partBytes);
      const frame = new Uint8Array(13 + slice.length);
      const view = new DataView(frame.buffer);
      frame[0] = FRAGMENT;
      view.setUint32(1, id);
      view.setUint32(5, index);
      view.setUint32(9, count);
      frame.set(slice, 13);
      await this.channel.drained();
      this.channel.send(frame);
    }
  }

  private receive(frame: Uint8Array) {
    if (frame[0] === WHOLE) {
      this.deliver(frame.subarray(1));
      return;
    }
    if (frame[0] !== FRAGMENT) throw new Error('不明なフレーム形式です。');
    const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
    const id = view.getUint32(1);
    const index = view.getUint32(5);
    const count = view.getUint32(9);
    const entry = this.partial.get(id) ?? { parts: new Array<Uint8Array>(count), received: 0, bytes: 0 };
    if (!entry.parts[index]) {
      entry.parts[index] = frame.slice(13);
      entry.received++;
      entry.bytes += frame.length - 13;
    }
    if (entry.bytes > MAX_MESSAGE_BYTES) {
      this.partial.delete(id);
      throw new Error('受信したメッセージが大きすぎます。');
    }
    this.partial.set(id, entry);
    if (entry.received < count) return;
    this.partial.delete(id);
    const whole = new Uint8Array(entry.bytes);
    let offset = 0;
    for (const part of entry.parts) {
      whole.set(part, offset);
      offset += part.length;
    }
    this.deliver(whole);
  }

  get onmessage(): MessageHandler | null {
    return this.listener;
  }

  set onmessage(handler: MessageHandler | null) {
    this.listener = handler;
    while (this.listener && this.early.length) this.listener(...this.early.shift()!);
  }

  private deliver(bytes: Uint8Array) {
    const { header, payload } = decodeMessage(bytes);
    if (this.listener) this.listener(header, payload);
    else this.early.push([header, payload]);
  }
}

/** Two connected in-memory channels, for tests and local experiments. */
export function memoryPipe(): [RawChannel, RawChannel] {
  const make = (): RawChannel => ({ send: () => {}, drained: () => Promise.resolve(), onmessage: null });
  const a = make();
  const b = make();
  const wire = (from: RawChannel, to: RawChannel) => {
    from.send = (data) => {
      const copy = data.slice();
      setTimeout(() => to.onmessage?.(copy), 0);
    };
  };
  wire(a, b);
  wire(b, a);
  return [a, b];
}
