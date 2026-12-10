import { describe, expect, it } from 'vitest';
import { Repo } from './repo';
import { exportBackup, importBackup } from './backup';
import { strToU8, zipSync } from 'fflate';

let n = 0;
const openRepo = () => Repo.open(`test-${++n}-${Math.random()}`);

/** Copies every change one way, as sync would. */
async function pull(from: Repo, to: Repo) {
  const mine = await to.vector();
  const theirs = await from.vector();
  const after: Record<string, number> = {};
  for (const origin of Object.keys(theirs)) if ((theirs[origin] ?? 0) > (mine[origin] ?? 0)) after[origin] = mine[origin] ?? 0;
  return to.applyRemote(await from.changesAfter(after));
}

describe('Repo notes', () => {
  it('rejects empty notes but accepts attachment-only notes', async () => {
    const repo = await openRepo();
    await expect(repo.createNote({ body: '   ' })).rejects.toThrow();
    const file = await repo.storeBlob(new Blob(['hello'], { type: 'text/plain' }), 'a.txt');
    const note = await repo.createNote({ body: '', files: [file] });
    expect(note.attachmentIds).toHaveLength(1);
    expect(await (await repo.getBlob(file.sha256))!.text()).toBe('hello');
  });

  it('keeps createdAt immutable and records every revision', async () => {
    const repo = await openRepo();
    const note = await repo.createNote({ body: 'v1' });
    await repo.updateNote(note.id, { body: 'v2' });
    await repo.put('note', { ...(await repo.get('note', note.id))!, createdAt: '1999-01-01T00:00:00Z', body: 'v3' });
    const current = (await repo.get('note', note.id))!;
    expect(current.createdAt).toBe(note.createdAt);
    expect(current.body).toBe('v3');
    const history = await repo.history(note.id);
    expect(history.map((c) => (c.record as { body: string }).body)).toEqual(['v1', 'v2', 'v3']);
    expect(history[1].parents).toEqual([history[0].rev]);
  });

  it('moves to the trash first and purges explicitly, removing orphan blobs', async () => {
    const repo = await openRepo();
    const file = await repo.storeBlob(new Blob(['x']), 'x.bin');
    const note = await repo.createNote({ body: 'bye', files: [file] });
    await repo.trashNote(note.id);
    expect((await repo.get('note', note.id))!.deletedAt).not.toBeNull();
    await repo.restoreNote(note.id);
    await repo.purgeNote(note.id);
    expect(await repo.get('note', note.id)).toBeUndefined();
    expect(await repo.getBlob(file.sha256)).toBeUndefined();
  });

  it('does not duplicate manual relations', async () => {
    const repo = await openRepo();
    const a = await repo.createNote({ body: 'a' });
    const b = await repo.createNote({ body: 'b' });
    const r1 = await repo.connect(a.id, b.id, '理由');
    const r2 = await repo.connect(b.id, a.id, '');
    expect(r2.id).toBe(r1.id);
    await repo.rate(r1.id, -1);
    expect((await repo.get('relation', r1.id))!.rating).toBe(-1);
    expect(await repo.db.feedback.count()).toBe(1);
  });
});

describe('Repo merge', () => {
  it('is idempotent and preserves createdAt across devices', async () => {
    const a = await openRepo();
    const b = await openRepo();
    const note = await a.createNote({ body: 'from a', createdAt: '2024-05-05T05:05:05.000Z' });
    expect(await pull(a, b)).toBe(1);
    expect(await pull(a, b)).toBe(0);
    expect(await b.applyRemote(await a.changesAfter({ [a.deviceId]: 0 }))).toBe(0);
    expect((await b.get('note', note.id))!.createdAt).toBe('2024-05-05T05:05:05.000Z');
    expect(await b.db.notes.count()).toBe(1);
  });

  it('fast-forwards edits and converges on concurrent edits without losing either', async () => {
    const a = await openRepo();
    const b = await openRepo();
    const note = await a.createNote({ body: 'base' });
    await pull(a, b);
    await a.updateNote(note.id, { body: 'edit on a' });
    await b.updateNote(note.id, { body: 'edit on b' });
    await b.updateNote(note.id, { body: 'edit on b again' });
    await pull(a, b);
    await pull(b, a);
    const bodyA = (await a.get('note', note.id))!.body;
    const bodyB = (await b.get('note', note.id))!.body;
    expect(bodyA).toBe(bodyB);
    expect(bodyA).toBe('edit on b again');
    const lost = [...(await a.db.conflicts.toArray()), ...(await b.db.conflicts.toArray())];
    expect(lost.some((c) => (c.lostRecord as { body?: string } | null)?.body === 'edit on a')).toBe(true);
    // afterwards a plain edit fast-forwards everywhere
    await a.updateNote(note.id, { body: 'resolved' });
    await pull(a, b);
    expect((await b.get('note', note.id))!.body).toBe('resolved');
  });

  it('keeps an edit that is concurrent with a permanent deletion', async () => {
    const a = await openRepo();
    const b = await openRepo();
    const note = await a.createNote({ body: 'base' });
    await pull(a, b);
    await a.purgeNote(note.id);
    await b.updateNote(note.id, { body: 'still needed' });
    await pull(a, b);
    await pull(b, a);
    expect((await a.get('note', note.id))?.body).toBe('still needed');
    expect((await b.get('note', note.id))?.body).toBe('still needed');
  });

  it('applies a deletion that follows the current version', async () => {
    const a = await openRepo();
    const b = await openRepo();
    const note = await a.createNote({ body: 'base' });
    await pull(a, b);
    await a.purgeNote(note.id);
    await pull(a, b);
    expect(await b.get('note', note.id)).toBeUndefined();
  });
});

describe('backup', () => {
  it('round-trips notes, history and attachments and merges without duplicates', async () => {
    const a = await openRepo();
    const file = await a.storeBlob(new Blob(['画像の代わり'], { type: 'image/png' }), '写真.png');
    const note = await a.createNote({ body: '原文', files: [file] });
    await a.updateNote(note.id, { body: '原文（改）' });
    const zip = await exportBackup(a);

    const b = await openRepo();
    const result = await importBackup(b, zip);
    expect(result.applied).toBe(3);
    expect((await b.get('note', note.id))!.body).toBe('原文（改）');
    expect(await b.history(note.id)).toHaveLength(2);
    expect(await (await b.getBlob(file.sha256))!.text()).toBe('画像の代わり');
    const again = await importBackup(b, zip);
    expect(again.applied).toBe(0);
    expect(await b.db.notes.count()).toBe(1);
  });

  it('rejects path traversal and tampered data without touching existing data', async () => {
    const repo = await openRepo();
    await repo.createNote({ body: 'keep me' });
    const evil = zipSync({ '../evil.txt': strToU8('x'), 'manifest.json': strToU8('{}') });
    await expect(importBackup(repo, evil)).rejects.toThrow('想定外');
    await expect(importBackup(repo, strToU8('not a zip'))).rejects.toThrow();
    const good = await exportBackup(repo);
    const other = await openRepo();
    const { unzipSync } = await import('fflate');
    const files = unzipSync(good);
    files['records.json'] = strToU8('{"changes":[]}');
    await expect(importBackup(other, zipSync(files))).rejects.toThrow('ハッシュ');
    expect(await repo.db.notes.count()).toBe(1);
  });
});
