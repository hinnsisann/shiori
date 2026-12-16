import { useSyncExternalStore } from 'react';
import { Peer, SyncSession } from '@shiori/sync';
import type { SyncStatus } from '@shiori/sync';
import type { Repo } from '@shiori/storage';
import { APP_URL } from './desktop';
import { forgetPairing, listen, myPublicKey, newQrChannel, pairChannel, pairings, publish, qrChannel, savePairing } from './relay';
import type { Channel, Envelope, Pairing } from './relay';

/** One sync connection for the whole app, so navigating never drops it. */
export interface SyncView {
  status: SyncStatus | 'idle' | 'preparing';
  detail: string;
  /** Code this device shows (offer on the initiating side, answer on the other). */
  myCode: string | null;
  role: 'offer' | 'answer' | null;
  verification: string | null;
  confirmed: boolean;
  peerName: string | null;
  /** The pairing QR this PC shows (a URL carrying a one-time channel), while waiting for a phone. */
  qr: string | null;
}

const IDLE: SyncView = { status: 'idle', detail: '', myCode: null, role: null, verification: null, confirmed: false, peerName: null, qr: null };

let view: SyncView = IDLE;
let peer: Peer | null = null;
let session: SyncSession | null = null;
let repoRef: Repo | null = null;
let expiry: ReturnType<typeof setTimeout> | undefined;
/** Bumped on every disconnect so callbacks from an abandoned connection are ignored. */
let generation = 0;
/** The device being paired through the relay; its details are kept once the pair is confirmed. */
let pending: Omit<Pairing, 'pairedAt'> | null = null;
let stopListening: (() => void) | null = null;
let findTimer: ReturnType<typeof setTimeout> | undefined;
/** The offer this device is waiting to have answered. */
let offerRef: string | null = null;
let stallTimer: ReturnType<typeof setTimeout> | undefined;
const STALL_MS = 20_000;

/** An attempt that has not opened a link in time is given up, so neither side waits forever. */
function watchStall(onStall: () => void) {
  const gen = generation;
  clearTimeout(stallTimer);
  stallTimer = setTimeout(() => {
    if (gen === generation && !session) onStall();
  }, STALL_MS);
}
const listeners = new Set<() => void>();

function set(patch: Partial<SyncView>) {
  view = { ...view, ...patch };
  listeners.forEach((l) => l());
}

export function useSyncView(): SyncView {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => view,
  );
}

async function deviceName(repo: Repo): Promise<string> {
  return (await repo.getMeta<string>('deviceName')) || (/iPhone|iPad|Android/.test(navigator.userAgent) ? 'スマートフォン' : 'PC');
}

function handlers(repo: Repo) {
  const gen = generation;
  return {
    onopen: (link: import('@shiori/sync').Link, code: string) => {
      if (gen !== generation) return;
      clearTimeout(expiry);
      void deviceName(repo).then((name) => {
        session = new SyncSession(repo, link, { deviceName: name });
        session.addEventListener('status', () => {
          set({ status: session!.status, detail: session!.detail, peerName: session!.peer?.name ?? null });
        });
        set({ verification: code, status: 'connecting', myCode: null, qr: null });
        void session.start().then(async () => {
          // Through the relay both offer and answer were sealed with a key only these two devices
          // had, so the link is already authenticated: no code needs comparing by eye.
          const p = pending;
          if (!p || !session) return;
          set({ confirmed: true, peerName: p.peerName });
          await session.confirm();
          await savePairing(repo, { ...p, pairedAt: new Date().toISOString() });
          stopListening?.();
          stopListening = null;
          void startReconnect();
        });
      });
    },
    onclose: (reason: string) => {
      if (gen !== generation) return;
      generation++;
      const wasActive = session && session.status !== 'closed';
      session?.close(reason);
      session = null;
      peer?.close();
      peer = null;
      clearTimeout(expiry);
      pending = null;
      set({ ...IDLE, status: wasActive ? 'retry' : 'idle', detail: wasActive ? `${reason} 未送信の変更はこの端末に残っています。再度接続すると続きから同期します。` : reason });
      // A paired phone asks again by itself after a drop.
      if (wasActive) setTimeout(() => void sayHello(), 5000);
    },
  };
}

function armExpiry() {
  clearTimeout(expiry);
  // Pairing codes are short-lived; an unused one stops being accepted (SYNC-03).
  expiry = setTimeout(() => {
    if (!session) disconnect('接続コードの有効期限が切れました。');
  }, 10 * 60 * 1000);
}

export function initSync(repo: Repo) {
  repoRef = repo;
}

export async function startOffer(): Promise<void> {
  const repo = repoRef!;
  disconnect();
  set({ ...IDLE, status: 'preparing', detail: '接続情報を準備しています', role: 'offer' });
  try {
    const settings = await repo.settings();
    const result = await Peer.offer(settings.useStun, handlers(repo));
    peer = result.peer;
    armExpiry();
    set({ status: 'idle', detail: 'iPhoneでこのコードを読み込み、表示された応答コードをこちらに入力してください。', myCode: result.code });
  } catch (error) {
    set({ ...IDLE, status: 'error', detail: (error as Error).message });
  }
}

export async function acceptAnswer(code: string): Promise<void> {
  if (!peer) throw new Error('先に「接続を開始」してください。');
  set({ status: 'connecting', detail: '接続しています' });
  try {
    await peer.accept(code);
  } catch (error) {
    set({ status: 'idle', detail: (error as Error).message });
    throw error;
  }
}

export async function answerOffer(code: string): Promise<void> {
  const repo = repoRef!;
  disconnect();
  set({ ...IDLE, status: 'preparing', detail: '応答コードを作成しています', role: 'answer' });
  try {
    const settings = await repo.settings();
    const result = await Peer.answer(code, settings.useStun, handlers(repo));
    peer = result.peer;
    armExpiry();
    set({ status: 'connecting', detail: 'この応答コードをPCに入力してください。接続されると照合コードが表示されます。', myCode: result.code });
  } catch (error) {
    set({ ...IDLE, status: 'error', detail: (error as Error).message });
  }
}

export async function confirmPeer(): Promise<void> {
  if (!session) return;
  set({ confirmed: true });
  await session.confirm();
}

export function disconnect(reason = ''): void {
  generation++;
  pending = null;
  stopListening?.();
  stopListening = null;
  clearTimeout(findTimer);
  clearTimeout(stallTimer);
  offerRef = null;
  session?.close(reason);
  session = null;
  peer?.close();
  peer = null;
  clearTimeout(expiry);
  set({ ...IDLE, detail: reason });
}

/* ---------- one-scan pairing and reconnection through the relay (SPEC_EASE 01) ---------- */

function pairUrl(secret: string): string {
  return `${APP_URL}#/pair?r=${secret}`;
}

async function me(repo: Repo) {
  return { from: repo.deviceId, name: await deviceName(repo), pub: await myPublicKey(repo) };
}

// A QR join in progress (stopListening set) also counts: a known device must not cut in on it.
const busy = () => !!peer || !!session || !!stopListening;

/** PC: shows one QR; the phone that reads it is connected and kept as a pair. */
export async function startQuickPair(): Promise<void> {
  const repo = repoRef!;
  disconnect();
  set({ ...IDLE, status: 'preparing', detail: '接続の準備をしています', role: 'offer' });
  try {
    const settings = await repo.settings();
    const { channel, secret } = await newQrChannel();
    const result = await Peer.offer(settings.useStun, handlers(repo));
    peer = result.peer;
    const gen = generation;
    const ref = (offerRef = crypto.randomUUID());
    stopListening = listen(channel, (e) => {
      if (gen !== generation || e.kind !== 'answer' || e.ref !== ref || e.from === repo.deviceId || !e.code || pending || !e.pub) return;
      pending = { peerId: e.from, peerName: e.name, peerPub: e.pub, host: true };
      set({ status: 'connecting', detail: `「${e.name}」と接続しています`, peerName: e.name });
      watchStall(() => fail('スマートフォンとつながりませんでした。同じWi-Fiにつながっているか確かめて、「もう一度」を押してください。'));
      peer?.accept(e.code).catch((err: Error) => fail(err.message));
    });
    await publish(channel, { kind: 'offer', ...(await me(repo)), code: result.code, ref, at: Date.now() });
    armExpiry();
    set({ status: 'idle', detail: 'スマートフォンの ShiOri で「PCと接続」を押し、このQRを読み取ってください。', qr: pairUrl(secret) });
  } catch (error) {
    fail((error as Error).message);
  }
}

/** Phone: reads the PC's QR and connects; nothing else to do. */
let joining: string | null = null;
export async function joinWithQr(text: string): Promise<void> {
  const repo = repoRef!;
  const secret = text.includes('r=') ? decodeURIComponent(text.slice(text.indexOf('r=') + 2)).split('&')[0] : text.trim();
  // The same QR read twice (a double tap, a repeated effect) must not tear down the first attempt.
  if (joining === secret && (busy() || pending || view.status === 'connecting')) return;
  disconnect();
  joining = secret;
  set({ ...IDLE, status: 'connecting', detail: 'PCを探しています', role: 'answer' });
  try {
    const channel = await qrChannel(secret);
    await answerOn(repo, channel, false);
    const gen = generation;
    findTimer = setTimeout(() => {
      if (gen === generation && !pending) fail('PCが見つかりませんでした。PCにQRが表示されたままか確認して、もう一度読み取ってください（QRは10分で失効します）。');
    }, 30_000);
  } catch (error) {
    fail((error as Error).message);
  }
}

/** Answers the first offer that arrives on a channel. */
async function answerOn(repo: Repo, channel: Channel, known: boolean, only?: string) {
  const gen = generation;
  const settings = await repo.settings();
  stopListening?.();
  stopListening = listen(channel, (e: Envelope) => {
    if (gen !== generation || e.kind !== 'offer' || e.from === repo.deviceId || !e.code || pending || (only && e.from !== only)) return;
    if (!known && !e.pub) return;
    pending = { peerId: e.from, peerName: e.name, peerPub: e.pub!, host: false };
    set({ status: 'connecting', detail: `「${e.name}」と接続しています`, peerName: e.name, role: 'answer' });
    watchStall(() => fail('PCとつながりませんでした。同じWi-Fiにつながっているか確かめて、もう一度読み取ってください。'));
    void (async () => {
      try {
        const result = await Peer.answer(e.code!, settings.useStun, handlers(repo));
        peer = result.peer;
        await publish(channel, { kind: 'answer', ...(await me(repo)), code: result.code, ref: e.ref, at: Date.now() });
      } catch (err) {
        fail((err as Error).message);
      }
    })();
  });
}

function fail(message: string) {
  disconnect();
  set({ status: 'error', detail: message });
}

/**
 * Paired devices find each other again on their own while both are open: the phone says hello
 * on the pair's private channel, the PC answers with an offer, and the phone completes it.
 */
let reconnecting: (() => void)[] = [];
export async function startReconnect(): Promise<void> {
  const repo = repoRef!;
  reconnecting.forEach((stop) => stop());
  reconnecting = [];
  for (const pairing of await pairings(repo)) {
    const channel = await pairChannel(repo, pairing.peerPub);
    let lastOffer = 0;
    const since = Date.now();
    reconnecting.push(
      listen(channel, (e) => {
        if (e.from !== pairing.peerId) return;
        // Offers and answers left on the relay by an earlier attempt are stale. A hello is repeated
        // every minute while the phone is open, so one older than that means the phone has gone.
        if ((e.kind === 'offer' || e.kind === 'answer') && e.at < since - 5000) return;
        if (e.kind === 'hello' && e.at < since - 70_000) return;
        // A revoke from before this pairing was made belongs to an earlier pairing of the same two devices.
        if (e.kind === 'revoke' && e.at > Date.parse(pairing.pairedAt)) {
          void forgetPairing(repo, pairing.peerId).then(() => {
            if (view.peerName === pairing.peerName) disconnect(`「${pairing.peerName}」との接続が解除されました。`);
            void startReconnect();
          });
          return;
        }
        // The answer to our own offer arrives while we are already "busy" with that offer.
        if (pairing.host && e.kind === 'answer' && e.code && e.ref && e.ref === offerRef && peer && !session && !pending) {
          pending = { peerId: pairing.peerId, peerName: pairing.peerName, peerPub: pairing.peerPub, host: true };
          set({ status: 'connecting', detail: `「${pairing.peerName}」と再接続しています`, peerName: pairing.peerName });
          peer.accept(e.code).catch((err: Error) => fail(err.message));
          return;
        }
        if (busy()) return;
        if (pairing.host && e.kind === 'hello' && Date.now() - lastOffer > 3000) {
          lastOffer = Date.now();
          void offerTo(repo, channel, pairing);
        }
        if (!pairing.host && e.kind === 'offer' && e.code) void answerKnown(repo, channel, pairing, e);
      }),
    );
    if (!pairing.host && !busy()) await publish(channel, { kind: 'hello', ...(await me(repo)), at: Date.now() }).catch(() => {});
  }
}

async function offerTo(repo: Repo, channel: Channel, pairing: Pairing) {
  const settings = await repo.settings();
  const result = await Peer.offer(settings.useStun, handlers(repo));
  // The answer arrives on the reconnection listener, which accepts it for this peer.
  peer = result.peer;
  const ref = (offerRef = crypto.randomUUID());
  set({ ...IDLE, status: 'connecting', detail: `「${pairing.peerName}」を待っています`, role: 'offer' });
  // Quietly back to waiting: the phone says hello again and a fresh offer follows.
  watchStall(() => disconnect());
  await publish(channel, { kind: 'offer', ...(await me(repo)), code: result.code, ref, at: Date.now() });
}

async function answerKnown(repo: Repo, channel: Channel, pairing: Pairing, e: Envelope) {
  pending = { peerId: pairing.peerId, peerName: pairing.peerName, peerPub: pairing.peerPub, host: false };
  set({ ...IDLE, status: 'connecting', detail: `「${pairing.peerName}」と再接続しています`, peerName: pairing.peerName, role: 'answer' });
  watchStall(() => {
    disconnect();
    void sayHello();
  });
  try {
    const settings = await repo.settings();
    const result = await Peer.answer(e.code!, settings.useStun, handlers(repo));
    peer = result.peer;
    await publish(channel, { kind: 'answer', ...(await me(repo)), code: result.code, ref: e.ref, at: Date.now() });
  } catch (err) {
    fail((err as Error).message);
  }
}

/** While open and not connected, the phone keeps asking now and then (the PC may open later). */
let helloTimer: ReturnType<typeof setInterval> | undefined;
export function keepAsking(): () => void {
  clearInterval(helloTimer);
  const ask = () => {
    if (document.visibilityState === 'visible') void sayHello();
  };
  helloTimer = setInterval(ask, 60_000);
  // Coming back to the app (a phone unlocked, a tab reopened) asks at once instead of waiting a minute.
  document.addEventListener('visibilitychange', ask);
  return () => {
    clearInterval(helloTimer);
    document.removeEventListener('visibilitychange', ask);
  };
}

/** Asks paired devices to connect again (the phone's side; also used after a drop). */
export async function sayHello(): Promise<void> {
  const repo = repoRef!;
  if (busy()) return;
  for (const pairing of await pairings(repo)) {
    if (pairing.host) continue;
    const channel = await pairChannel(repo, pairing.peerPub);
    await publish(channel, { kind: 'hello', ...(await me(repo)), at: Date.now() }).catch(() => {});
  }
}

/** Unpairs: the other device is told, both forget the shared channel, and the link closes. */
export async function unpair(peerId: string): Promise<void> {
  const repo = repoRef!;
  const pairing = (await pairings(repo)).find((p) => p.peerId === peerId);
  if (!pairing) return;
  // Hang up before telling the other side, so its closing the link is not read here as a drop to retry.
  await forgetPairing(repo, peerId);
  const done = `「${pairing.peerName}」との接続を解除しました。`;
  if (view.peerName === pairing.peerName) disconnect(done);
  else set({ detail: done });
  const channel = await pairChannel(repo, pairing.peerPub);
  const told = await publish(channel, { kind: 'revoke', ...(await me(repo)), at: Date.now() }).then(
    () => true,
    () => false,
  );
  if (!told) set({ detail: `「${pairing.peerName}」との接続を解除しました。相手に知らせられなかったため、相手の端末でも「接続を解除」を押してください。` });
  await startReconnect();
}
