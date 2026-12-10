import { useSyncExternalStore } from 'react';
import { Peer, SyncSession } from '@shiori/sync';
import type { SyncStatus } from '@shiori/sync';
import type { Repo } from '@shiori/storage';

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
}

const IDLE: SyncView = { status: 'idle', detail: '', myCode: null, role: null, verification: null, confirmed: false, peerName: null };

let view: SyncView = IDLE;
let peer: Peer | null = null;
let session: SyncSession | null = null;
let repoRef: Repo | null = null;
let expiry: ReturnType<typeof setTimeout> | undefined;
/** Bumped on every disconnect so callbacks from an abandoned connection are ignored. */
let generation = 0;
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
        set({ verification: code, status: 'connecting', myCode: null });
        void session.start();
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
      set({ ...IDLE, status: wasActive ? 'retry' : 'idle', detail: wasActive ? `${reason} 未送信の変更はこの端末に残っています。再度接続すると続きから同期します。` : reason });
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
  session?.close(reason);
  session = null;
  peer?.close();
  peer = null;
  clearTimeout(expiry);
  set({ ...IDLE, detail: reason });
}
