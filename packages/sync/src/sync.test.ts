import { describe, expect, it } from 'vitest';
import { Repo } from '@shiori/storage';
import { Link, memoryPipe } from './link';
import { SyncSession } from './session';
import { decodeSignal, encodeSignal, verificationCode } from './signal';

let n = 0;
const openRepo = () => Repo.open(`sync-${++n}-${Math.random()}`);

async function waitFor(check: () => boolean | Promise<boolean>, ms = 4000) {
  const start = Date.now();
  while (!(await check())) {
    if (Date.now() - start > ms) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 10));
  }
}

function connect(a: Repo, b: Repo, opts: { frame?: number; chunk?: number } = {}) {
  const [ra, rb] = memoryPipe();
  const sa = new SyncSession(a, new Link(ra, opts.frame ?? 1024), { deviceName: 'PC', chunkBytes: opts.chunk ?? 100 });
  const sb = new SyncSession(b, new Link(rb, opts.frame ?? 1024), { deviceName: 'iPhone', chunkBytes: opts.chunk ?? 100 });
  return { sa, sb };
}

async function pair(a: Repo, b: Repo, opts?: { frame?: number; chunk?: number }) {
  const { sa, sb } = connect(a, b, opts);
  await sa.start();
  await sb.start();
  await waitFor(() => sa.status === 'verifying' && sb.status === 'verifying');
  await sa.confirm();
  await sb.confirm();
  return { sa, sb };
}

const synced = (...s: SyncSession[]) => waitFor(() => s.every((x) => x.status === 'synced'));

describe('sync session', () => {
  it('keeps messages that arrive before the session listens', async () => {
    const [ra, rb] = memoryPipe();
    const a = new Link(ra, 1024);
    const b = new Link(rb, 1024);
    await a.send({ t: 'first' });
    await a.send({ t: 'second' });
    await new Promise((r) => setTimeout(r, 20));
    const got: unknown[] = [];
    b.onmessage = (header) => got.push(header.t);
    expect(got).toEqual(['first', 'second']);
  });

  it('syncs when both sides confirm at the same moment (automatic pairing)', async () => {
    const a = await openRepo();
    const b = await openRepo();
    await a.createNote({ body: 'PC のメモ' });
    await b.createNote({ body: 'スマホのメモ' });
    const { sa, sb } = connect(a, b);
    // Both start and confirm without waiting for each other, as the relay pairing does.
    await Promise.all([sa.start().then(() => sa.confirm()), sb.start().then(() => sb.confirm())]);
    await synced(sa, sb);
    expect(await a.db.notes.count()).toBe(2);
    expect(await b.db.notes.count()).toBe(2);
  });

  it('refuses data before both users confirm the code', async () => {
    const a = await openRepo();
    const b = await openRepo();
    await a.createNote({ body: 'secret' });
    const { sa, sb } = connect(a, b);
    await sa.start();
    await sb.start();
    await waitFor(() => sb.status === 'verifying');
    await sa.confirm(); // only one side confirmed
    await new Promise((r) => setTimeout(r, 100));
    expect(await b.db.notes.count()).toBe(0);
    sa.close();
    sb.close();
  });

  it('transfers notes and attachments both ways with matching hashes, without duplicates', async () => {
    const pc = await openRepo();
    const phone = await openRepo();
    const bytes = new Uint8Array(1234).map((_, i) => i % 251);
    const file = await phone.storeBlob(new Blob([bytes], { type: 'image/jpeg' }), 'photo.jpg');
    const fromPhone = await phone.createNote({ body: 'iPhoneの思いつき', files: [file] });
    const fromPc = await pc.createNote({ body: 'PCのメモ'.repeat(500) }); // larger than one frame
    const { sa, sb } = await pair(pc, phone);
    await synced(sa, sb);
    const received = (await pc.get('note', fromPhone.id))!;
    expect(received.body).toBe('iPhoneの思いつき');
    expect(received.createdAt).toBe(fromPhone.createdAt);
    const blob = await pc.getBlob(file.sha256);
    expect(new Uint8Array(await blob!.arrayBuffer())).toEqual(bytes);
    expect((await phone.get('note', fromPc.id))!.body).toBe(fromPc.body);
    expect(await pc.db.blobChunks.count()).toBe(0);

    // live: a save while connected is sent automatically
    const live = await phone.createNote({ body: '接続中に保存' });
    await waitFor(async () => !!(await pc.get('note', live.id)));
    await synced(sa, sb);
    sa.close();
    sb.close();

    // reconnecting resends nothing new and creates no duplicates
    const again = await pair(pc, phone);
    await synced(again.sa, again.sb);
    expect(await pc.db.notes.count()).toBe(3);
    expect(await phone.db.notes.count()).toBe(3);
    again.sa.close();
    again.sb.close();
  });

  it('keeps changes made while disconnected and delivers them on the next connection', async () => {
    const pc = await openRepo();
    const phone = await openRepo();
    const first = await pair(pc, phone);
    await synced(first.sa, first.sb);
    first.sa.close();
    first.sb.close();
    const offline = await phone.createNote({ body: '切断中の記録' });
    const second = await pair(pc, phone);
    await synced(second.sa, second.sb);
    expect((await pc.get('note', offline.id))!.body).toBe('切断中の記録');
    second.sa.close();
    second.sb.close();
  });

  it('resumes an attachment from the chunks already received', async () => {
    const pc = await openRepo();
    const phone = await openRepo();
    const bytes = new Uint8Array(1000).map((_, i) => (i * 7) % 256);
    const file = await phone.storeBlob(new Blob([bytes]), 'audio.m4a');
    await phone.createNote({ body: '', files: [file] });
    // pretend an earlier session already stored the first 3 chunks
    for (let index = 0; index < 3; index++) await pc.db.blobChunks.put({ hash: file.sha256, index, data: bytes.slice(index * 100, (index + 1) * 100) });
    const { sa, sb } = await pair(pc, phone);
    await synced(sa, sb);
    expect(new Uint8Array(await (await pc.getBlob(file.sha256))!.arrayBuffer())).toEqual(bytes);
    sa.close();
    sb.close();
  });

  it('rejects a corrupted attachment instead of reporting success', async () => {
    const pc = await openRepo();
    const phone = await openRepo();
    const file = await phone.storeBlob(new Blob([new Uint8Array(300).fill(1)]), 'x.bin');
    await phone.createNote({ body: 'with file', files: [file] });
    // corrupt the sender's stored data under the same hash
    await phone.db.blobs.put({ hash: file.sha256, blob: new Blob([new Uint8Array(300).fill(2)]), size: 300 });
    const { sa, sb } = await pair(pc, phone);
    await waitFor(() => sa.status === 'error');
    expect(await pc.db.notes.count()).toBe(0);
    expect(await pc.getBlob(file.sha256)).toBeUndefined();
    sa.close();
    sb.close();
  });

  it('syncs deletions as tombstones', async () => {
    const pc = await openRepo();
    const phone = await openRepo();
    const note = await pc.createNote({ body: 'to delete' });
    const { sa, sb } = await pair(pc, phone);
    await synced(sa, sb);
    await pc.purgeNote(note.id);
    await waitFor(async () => !(await phone.get('note', note.id)));
    sa.close();
    sb.close();
  });
});

describe('pairing codes', () => {
  const sdp = (fp: string) => `v=0\r\na=fingerprint:sha-256 ${fp}\r\n`;

  it('round-trips and expires', () => {
    const code = encodeSignal({ type: 'offer', sdp: sdp('AA:BB'), at: 1000 });
    expect(decodeSignal(code, 2000).sdp).toBe(sdp('AA:BB'));
    expect(() => decodeSignal(code, 1000 + 11 * 60 * 1000)).toThrow('有効期限');
    expect(() => decodeSignal('hello')).toThrow();
  });

  it('derives the same short code on both sides', async () => {
    const one = await verificationCode(sdp('AA:BB'), sdp('CC:DD'));
    expect(one).toMatch(/^\d{3} \d{3}$/);
    expect(await verificationCode(sdp('AA:BB'), sdp('CC:DD'))).toBe(one);
    expect(await verificationCode(sdp('AA:BB'), sdp('CC:EE'))).not.toBe(one);
  });
});
