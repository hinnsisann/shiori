import { sha256Hex } from '@shiori/core';
import type { Change, VersionVector } from '@shiori/core';
import type { Repo } from '@shiori/storage';
import type { Link } from './link';

/**
 * SYNC-04 protocol, symmetric on both devices:
 *   HELLO → (users compare the short code) CONFIRM → MANIFEST
 *   → REQUEST → RECORD… → COMMIT → BLOB_REQUEST → BLOB_CHUNK… → ACK
 * Nothing is exchanged before both sides confirm. Received changes are applied
 * in one transaction only after every needed attachment has been verified.
 */
export const PROTOCOL_VERSION = 1;
export const CHUNK_BYTES = 32 * 1024;
const RECORDS_PER_BATCH = 200;

export type SyncStatus = 'connecting' | 'verifying' | 'syncing' | 'synced' | 'retry' | 'error' | 'closed';

export const STATUS_LABEL: Record<SyncStatus | 'idle', string> = {
  idle: '未接続',
  connecting: '接続中',
  verifying: '照合待ち',
  syncing: '同期中',
  synced: '同期済み',
  retry: '再試行待ち',
  error: 'エラー',
  closed: '未接続',
};

export interface SessionOptions {
  deviceName: string;
  chunkBytes?: number;
  timeoutMs?: number;
}

interface Pull {
  staged: Change[];
  blobs: string[];
  mime: Map<string, string>;
}

type Message = Record<string, unknown> & { t: string };

function covers(theirs: VersionVector, mine: VersionVector): boolean {
  return Object.entries(mine).every(([origin, seq]) => (theirs[origin] ?? 0) >= seq);
}

export class SyncSession extends EventTarget {
  status: SyncStatus = 'connecting';
  detail = '';
  peer: { id: string; name: string } | null = null;
  received = 0;

  private localConfirmed = false;
  private remoteConfirmed = false;
  private confirmSent = false;
  private theirVector: VersionVector | null = null;
  private pull: Pull | null = null;
  private recheck = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private manifestTimer: ReturnType<typeof setTimeout> | undefined;
  private attempts = 0;
  private queue: Promise<void> = Promise.resolve();
  private closed = false;
  private readonly chunkBytes: number;
  private readonly timeoutMs: number;

  constructor(
    private repo: Repo,
    private link: Link,
    private options: SessionOptions,
  ) {
    super();
    this.chunkBytes = options.chunkBytes ?? CHUNK_BYTES;
    this.timeoutMs = options.timeoutMs ?? 20_000;
    // Messages are handled one at a time so chunk writes and batch completion never interleave.
    link.onmessage = (header, payload) => {
      this.queue = this.queue.then(() => this.handle(header as Message, payload)).catch((error) => this.fail(error));
    };
    link.onerror = (error) => this.fail(error);
    repo.addEventListener('change', this.onLocalChange);
  }

  get verified(): boolean {
    return this.localConfirmed && this.remoteConfirmed;
  }

  start(): Promise<void> {
    return this.send({ t: 'HELLO', protocolVersion: PROTOCOL_VERSION, deviceId: this.repo.deviceId, deviceName: this.options.deviceName });
  }

  /** Called after the user saw the same short code on both devices. */
  async confirm(): Promise<void> {
    // Data from the peer is accepted as soon as we have decided to trust it, but our own MANIFEST
    // waits until our CONFIRM is on the wire, so the peer never sees data before our CONFIRM —
    // both sides confirming at the same moment (automatic pairing) cannot be refused.
    this.localConfirmed = true;
    await this.send({ t: 'CONFIRM' });
    this.confirmSent = true;
    await this.maybeBegin();
  }

  close(detail = ''): void {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.timer);
    clearTimeout(this.manifestTimer);
    this.repo.removeEventListener('change', this.onLocalChange);
    this.setStatus('closed', detail);
  }

  private setStatus(status: SyncStatus, detail = '') {
    if (this.closed && status !== 'closed') return;
    this.status = status;
    this.detail = detail;
    this.dispatchEvent(new Event('status'));
  }

  private send(message: Message, payload: Uint8Array | null = null) {
    if (this.closed) return Promise.resolve();
    return this.link.send(message, payload);
  }

  private fail(error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    this.pull = null;
    clearTimeout(this.timer);
    this.setStatus('error', message);
    void this.send({ t: 'ERROR', message }).catch(() => {});
  }

  private onLocalChange = () => {
    if (!this.verified || this.closed) return;
    clearTimeout(this.manifestTimer);
    this.manifestTimer = setTimeout(() => void this.sendManifest().catch((e) => this.fail(e)), 300);
  };

  private async sendManifest() {
    await this.send({ t: 'MANIFEST', vector: await this.repo.vector() });
  }

  private async maybeBegin() {
    if (!this.verified || !this.confirmSent) return;
    this.setStatus('syncing');
    await this.sendManifest();
  }

  private arm() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.onTimeout(), this.timeoutMs);
  }

  private async onTimeout() {
    if (!this.pull || this.closed) return;
    this.pull = null;
    this.attempts++;
    if (this.attempts > 3) {
      this.setStatus('error', '相手からの応答がありません。接続をやり直してください。未送信の変更はこの端末に残っています。');
      return;
    }
    this.setStatus('retry', `応答待ちが続いたため再要求します（${this.attempts}回目）`);
    await this.startPull();
  }

  private async handle(m: Message, payload: Uint8Array | null) {
    if (this.closed) return;
    if (this.pull) {
      this.attempts = 0;
      this.arm();
    }
    switch (m.t) {
      case 'HELLO': {
        if (m.protocolVersion !== PROTOCOL_VERSION) throw new Error(`同期プロトコルの版が異なります（相手: ${String(m.protocolVersion)}）。両方のアプリを更新してください。`);
        if (m.deviceId === this.repo.deviceId) throw new Error('同じ端末・同じブラウザ同士は接続できません。');
        this.peer = { id: String(m.deviceId), name: String(m.deviceName ?? '名称未設定') };
        const known = await this.repo.db.devices.get(this.peer.id);
        await this.repo.db.devices.put({ id: this.peer.id, name: this.peer.name, lastSyncAt: known?.lastSyncAt ?? null });
        this.setStatus('verifying');
        return;
      }
      case 'CONFIRM':
        this.remoteConfirmed = true;
        await this.maybeBegin();
        return;
      case 'ERROR':
        this.pull = null;
        this.setStatus('error', `相手端末: ${String(m.message)}`);
        return;
    }
    // Refuse every data message from a peer the user has not confirmed (SYNC-03).
    if (!this.verified) throw new Error('照合が完了していない相手からのデータを拒否しました。');
    switch (m.t) {
      case 'MANIFEST':
        this.theirVector = m.vector as VersionVector;
        if (this.pull) this.recheck = true;
        else await this.startPull();
        return;
      case 'REQUEST':
        await this.serveRecords(m.after as VersionVector);
        return;
      case 'RECORD':
        if (!this.pull) return;
        this.pull.staged.push(...(m.changes as Change[]));
        this.setStatus('syncing', `${this.pull.staged.length}件の変更を受信`);
        return;
      case 'COMMIT':
        await this.finishRecords(Number(m.count));
        return;
      case 'BLOB_REQUEST':
        await this.serveBlob(String(m.hash), Number(m.from));
        return;
      case 'BLOB_CHUNK':
        await this.receiveChunk(m, payload);
        return;
      case 'BLOB_MISSING': {
        // The sender no longer has this data (purged there); the record still arrives.
        const pull = this.pull;
        if (pull && pull.blobs[0] === m.hash) {
          pull.blobs.shift();
          await this.nextBlob();
        }
        return;
      }
      case 'ACK':
        await this.repo.db.syncState.put({ peerId: this.peer!.id, acknowledged: m.vector as VersionVector, updatedAt: new Date().toISOString() });
        this.theirVector = m.vector as VersionVector;
        await this.refreshStatus();
        return;
      default:
        throw new Error(`不明なメッセージ: ${m.t}`);
    }
  }

  private async refreshStatus() {
    if (this.pull) return;
    const mine = await this.repo.vector();
    if (this.theirVector && covers(this.theirVector, mine) && covers(mine, this.theirVector)) {
      const at = new Date().toISOString();
      await this.repo.db.devices.update(this.peer!.id, { lastSyncAt: at });
      this.setStatus('synced', `最終同期 ${new Date(at).toLocaleTimeString()}`);
    } else {
      this.setStatus('syncing', '相手端末の受信を待っています');
    }
  }

  private async startPull() {
    const theirs = this.theirVector;
    if (!theirs) return;
    const mine = await this.repo.vector();
    const after: VersionVector = {};
    for (const [origin, seq] of Object.entries(theirs)) if (seq > (mine[origin] ?? 0)) after[origin] = mine[origin] ?? 0;
    if (!Object.keys(after).length) {
      await this.refreshStatus();
      return;
    }
    this.pull = { staged: [], blobs: [], mime: new Map() };
    this.setStatus('syncing', '変更を要求しています');
    this.arm();
    await this.send({ t: 'REQUEST', after });
  }

  private async serveRecords(after: VersionVector) {
    const changes = await this.repo.changesAfter(after);
    for (let i = 0; i < changes.length; i += RECORDS_PER_BATCH) {
      await this.send({ t: 'RECORD', changes: changes.slice(i, i + RECORDS_PER_BATCH) });
    }
    await this.send({ t: 'COMMIT', count: changes.length });
  }

  private async finishRecords(count: number) {
    const pull = this.pull;
    if (!pull) return;
    if (pull.staged.length !== count) throw new Error(`受信件数が一致しません（${pull.staged.length}/${count}）。`);
    // Only attachments that still exist after this batch need their data.
    const finalAttachment = new Map<string, Change>();
    for (const c of pull.staged) if (c.entityType === 'attachment') finalAttachment.set(c.entityId, c);
    let bytes = 0;
    for (const c of finalAttachment.values()) {
      if (c.operation !== 'put' || !c.record || !('sha256' in c.record)) continue;
      const { sha256, mime, size } = c.record;
      if (pull.mime.has(sha256) || (await this.repo.db.blobs.get(sha256))) continue;
      pull.mime.set(sha256, mime);
      pull.blobs.push(sha256);
      bytes += size;
    }
    if (bytes && typeof navigator !== 'undefined' && navigator.storage?.estimate) {
      const { quota = Infinity, usage = 0 } = await navigator.storage.estimate();
      if (quota - usage < bytes * 1.1) throw new Error('この端末の保存容量が不足しているため受信を中止しました。');
    }
    await this.nextBlob();
  }

  private async nextBlob() {
    const pull = this.pull;
    if (!pull) return;
    const hash = pull.blobs[0];
    if (!hash) {
      this.received += await this.repo.applyRemote(pull.staged);
      this.pull = null;
      clearTimeout(this.timer);
      await this.send({ t: 'ACK', vector: await this.repo.vector() });
      if (this.recheck) {
        this.recheck = false;
        await this.startPull();
      } else {
        await this.refreshStatus();
      }
      return;
    }
    const have = (await this.repo.db.blobChunks.where('hash').equals(hash).primaryKeys()).map((key) => key[1]).sort((a, b) => a - b);
    let from = 0;
    while (have[from] === from) from++;
    this.setStatus('syncing', `添付を受信中（残り${pull.blobs.length}件）`);
    await this.send({ t: 'BLOB_REQUEST', hash, from });
  }

  private async serveBlob(hash: string, from: number) {
    const blob = await this.repo.getBlob(hash);
    if (!blob) {
      await this.send({ t: 'BLOB_MISSING', hash });
      return;
    }
    const total = Math.max(1, Math.ceil(blob.size / this.chunkBytes));
    for (let index = from; index < total && !this.closed; index++) {
      const bytes = new Uint8Array(await blob.slice(index * this.chunkBytes, (index + 1) * this.chunkBytes).arrayBuffer());
      await this.send({ t: 'BLOB_CHUNK', hash, index, total, size: blob.size }, bytes);
    }
  }

  private async receiveChunk(m: Message, payload: Uint8Array | null) {
    const pull = this.pull;
    const hash = String(m.hash);
    if (!pull || pull.blobs[0] !== hash) return;
    const index = Number(m.index);
    const total = Number(m.total);
    await this.repo.db.blobChunks.put({ hash, index, data: payload ?? new Uint8Array() });
    if (index !== total - 1) return;

    const chunks = await this.repo.db.blobChunks.where('hash').equals(hash).sortBy('index');
    const valid = chunks.length === total && chunks.every((c, i) => c.index === i);
    const blob = new Blob(chunks.map((c) => c.data as BlobPart), { type: pull.mime.get(hash) ?? '' });
    if (!valid || blob.size !== Number(m.size) || (await sha256Hex(blob)) !== hash) {
      await this.repo.db.blobChunks.where('hash').equals(hash).delete();
      throw new Error('添付の検証に失敗したため破棄しました。再接続すると再送されます。');
    }
    await this.repo.db.transaction('rw', this.repo.db.blobs, this.repo.db.blobChunks, async () => {
      await this.repo.db.blobs.put({ hash, blob, size: blob.size });
      await this.repo.db.blobChunks.where('hash').equals(hash).delete();
    });
    pull.blobs.shift();
    await this.nextBlob();
  }
}
