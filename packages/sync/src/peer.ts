import { Link, type RawChannel } from './link';
import { decodeSignal, encodeSignal, verificationCode } from './signal';

/**
 * Manual WebRTC pairing without a signaling server (SYNC-02).
 * STUN is off by default: on one LAN, host candidates are enough, and a STUN
 * server is an outside party that learns the device's address.
 */
const STUN_SERVERS: RTCIceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }];
const ICE_WAIT_MS = 5000;
const HIGH_WATER = 1024 * 1024;
const LOW_WATER = 256 * 1024;
/** Safari and Chromium interoperate reliably below this message size. */
const MAX_FRAME = 64 * 1024;

export interface PeerHandlers {
  onopen(link: Link, code: string): void;
  onclose(reason: string): void;
}

function waitForIce(pc: RTCPeerConnection): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      pc.removeEventListener('icegatheringstatechange', check);
      resolve();
    };
    const check = () => pc.iceGatheringState === 'complete' && done();
    const timer = setTimeout(done, ICE_WAIT_MS);
    pc.addEventListener('icegatheringstatechange', check);
  });
}

/**
 * Wraps the channel as soon as it exists. The other side may start talking the moment the
 * channel opens, while this side is still computing the verification code, so frames that
 * arrive before anyone listens are held and handed over in order.
 */
function rawChannel(channel: RTCDataChannel): RawChannel {
  channel.binaryType = 'arraybuffer';
  channel.bufferedAmountLowThreshold = LOW_WATER;
  const early: Uint8Array[] = [];
  let listener: RawChannel['onmessage'] = null;
  const raw: RawChannel = {
    send: (data) => channel.send(data as Uint8Array<ArrayBuffer>),
    drained: () =>
      channel.bufferedAmount <= HIGH_WATER
        ? Promise.resolve()
        : new Promise((resolve) => channel.addEventListener('bufferedamountlow', () => resolve(), { once: true })),
    get onmessage() {
      return listener;
    },
    set onmessage(handler) {
      listener = handler;
      while (listener && early.length) listener(early.shift()!);
    },
  };
  channel.onmessage = (event) => {
    const data = new Uint8Array(event.data as ArrayBuffer);
    if (listener) listener(data);
    else early.push(data);
  };
  return raw;
}

export class Peer {
  readonly pc: RTCPeerConnection;
  private offerSdp = '';
  private answerSdp = '';
  private opened = false;

  private constructor(
    useStun: boolean,
    private handlers: PeerHandlers,
  ) {
    this.pc = new RTCPeerConnection({ iceServers: useStun ? STUN_SERVERS : [] });
    this.pc.addEventListener('connectionstatechange', () => {
      const state = this.pc.connectionState;
      if (state === 'failed') this.handlers.onclose('接続に失敗しました。同じネットワークか確認してください（端末間通信を禁止したWi-Fiでは接続できません）。');
      if (state === 'closed' || (state === 'disconnected' && this.opened)) this.handlers.onclose('接続が切れました。');
    });
  }

  private attach(channel: RTCDataChannel) {
    const raw = rawChannel(channel);
    channel.addEventListener('open', () => {
      this.opened = true;
      const maxSize = this.pc.sctp?.maxMessageSize || MAX_FRAME;
      void verificationCode(this.offerSdp, this.answerSdp).then(
        (code) => this.handlers.onopen(new Link(raw, Math.min(maxSize, MAX_FRAME)), code),
        (error: Error) => this.handlers.onclose(error.message),
      );
    });
    channel.addEventListener('close', () => this.handlers.onclose('接続が閉じられました。'));
  }

  /** PC side: creates the offer code to show as QR / text. */
  static async offer(useStun: boolean, handlers: PeerHandlers): Promise<{ peer: Peer; code: string }> {
    const peer = new Peer(useStun, handlers);
    peer.attach(peer.pc.createDataChannel('shiori-sync', { ordered: true }));
    await peer.pc.setLocalDescription(await peer.pc.createOffer());
    await waitForIce(peer.pc);
    peer.offerSdp = peer.pc.localDescription!.sdp;
    return { peer, code: encodeSignal({ type: 'offer', sdp: peer.offerSdp, at: Date.now() }) };
  }

  /** Phone side: reads the offer and creates the answer code to send back. */
  static async answer(offerCode: string, useStun: boolean, handlers: PeerHandlers): Promise<{ peer: Peer; code: string }> {
    const signal = decodeSignal(offerCode);
    if (signal.type !== 'offer') throw new Error('これは応答コードです。PCで「接続を開始」して表示された接続コードを読み込んでください。');
    const peer = new Peer(useStun, handlers);
    peer.offerSdp = signal.sdp;
    peer.pc.addEventListener('datachannel', (event) => peer.attach(event.channel));
    await peer.pc.setRemoteDescription({ type: 'offer', sdp: signal.sdp });
    await peer.pc.setLocalDescription(await peer.pc.createAnswer());
    await waitForIce(peer.pc);
    peer.answerSdp = peer.pc.localDescription!.sdp;
    return { peer, code: encodeSignal({ type: 'answer', sdp: peer.answerSdp, at: Date.now() }) };
  }

  /** PC side: completes the connection with the phone's answer code. */
  async accept(answerCode: string): Promise<void> {
    const signal = decodeSignal(answerCode);
    if (signal.type !== 'answer') throw new Error('これは接続コードです。iPhoneに表示された応答コードを読み込んでください。');
    this.answerSdp = signal.sdp;
    await this.pc.setRemoteDescription({ type: 'answer', sdp: signal.sdp });
  }

  close() {
    this.pc.close();
  }
}
