import { describe, expect, it } from 'vitest';
import { Repo, draftEntity } from './repo';
import { PLACEMENT_TARGETS } from '@shiori/core';
import type { Workspace, WorkspaceEdge, WorkspaceNode } from '@shiori/core';
import { attachmentHashes, exportBackup, importBackup } from './backup';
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

describe('migration to version 2 (T01)', () => {
  it('opens a version 1 database without touching any existing row and adds the new tables', async () => {
    const Dexie = (await import('dexie')).default;
    const name = `legacy-${Math.random()}`;
    // The exact V1 schema, as shipped before Thought Ocean.
    const v1 = new Dexie(name);
    v1.version(1).stores({
      notes: 'id, createdAt, updatedAt, deletedAt',
      attachments: 'id, noteId, sha256',
      categories: 'id',
      workspaces: 'id, lastOpenedAt',
      nodes: 'id, workspaceId, refId',
      edges: 'id, workspaceId, sourceNodeId, targetNodeId, relationId',
      relations: 'id, sourceNoteId, targetNoteId',
      feedback: 'id, relationId',
      concepts: 'id, updatedAt',
      bookmarks: 'id, targetId',
      changes: 'opId, rev, entityId, originDeviceId, [originDeviceId+sequence]',
      tombstones: 'id',
      conflicts: 'id, entityId, resolved',
      blobs: 'hash',
      blobChunks: '[hash+index], hash',
      recallEvents: 'id, noteId, at',
      drafts: 'id',
      devices: 'id',
      syncState: 'peerId',
      layout: 'noteId',
      meta: 'key',
    });
    await v1.open();
    const note = { id: 'n1', body: '旧版の原文', createdAt: '2025-01-01T00:00:00Z', rev: 'r1', lamport: 1 };
    const relation = { id: 'rel', sourceNoteId: 'n1', targetNoteId: 'n2', type: 'related', status: 'active', origin: 'human' };
    await v1.table('notes').put(note);
    await v1.table('relations').put(relation);
    await v1.table('drafts').put({ id: 'main', content: '書きかけ', files: [], updatedAt: 'x' });
    v1.close();

    const repo = await Repo.open(name);
    // Rev.2.3 adds version 3; it too only adds tables, so a version 1 database opens untouched.
    expect(repo.db.verno).toBe(3);
    expect(await repo.db.notes.get('n1')).toEqual(note);
    expect(await repo.db.relations.get('rel')).toEqual(relation);
    expect((await repo.db.drafts.get('main'))!.content).toBe('書きかけ');
    expect(await repo.db.placements.count()).toBe(0);
    expect(await repo.db.craftRuns.count()).toBe(0);
    expect(await repo.db.creativeRecipes.count()).toBe(0);
    repo.db.close();

    // Opening again is a no-op: nothing duplicated, nothing lost.
    const again = await Repo.open(name);
    expect(await again.db.notes.count()).toBe(1);
  });
});

describe('placements in backups', () => {
  it('restores missing positions but never overwrites positions on this device', async () => {
    const a = await openRepo();
    const note = await a.createNote({ body: '位置' });
    const placement = { id: `memory:${note.id}`, targetType: 'memory' as const, targetId: note.id, x: 10, y: 20, w: 200, h: 52, variant: 'text' as const, userMoved: true, updatedAt: 'x' };
    await a.db.placements.put(placement);
    const zip = await exportBackup(a);

    const b = await openRepo();
    expect((await importBackup(b, zip)).placementsAdded).toBe(1);
    expect(await b.db.placements.get(placement.id)).toEqual(placement);

    await b.db.placements.put({ ...placement, x: 999 });
    expect((await importBackup(b, zip)).placementsAdded).toBe(0);
    expect((await b.db.placements.get(placement.id))!.x).toBe(999);
  });
  it('carries crafts, own recipes and forms, keeping what this device already has (Rev.2.3)', async () => {
    const a = await openRepo();
    const recipe = { id: 'custom-r', version: 2, name: '感情を風景へ', description: '感情を場所に写す', example: '', avoid: '', transformation: '', constraints: [], outputForms: [], origin: 'human' as const, archivedAt: null };
    await a.db.creativeRecipes.put(recipe);
    await a.db.creativeForms.put({ id: 'custom-f', version: 1, name: '短歌', fields: [{ key: 'f1', label: '主題', hint: '' }], templates: [{ filename: 'TANKA.md', blockKeys: ['f1'] }], previewKey: 'f1', minimalStart: '一首', goLabel: '詠む' });
    await a.db.craftRuns.put({ id: 'run', workspaceId: 'w', trigger: 'manual', input: { ingredients: [], recipe, form: null, intent: '', lockedBlocks: [] }, inputHash: 'h', directions: [], status: 'succeeded', proposals: [], modelId: null, promptVersion: 'craft-1', createdAt: 'x', completedAt: 'x' });
    const zip = await exportBackup(a);
    const b = await openRepo();
    await b.db.creativeRecipes.put({ ...recipe, version: 5 });
    await importBackup(b, zip);
    expect(await b.db.craftRuns.get('run')).toBeTruthy();
    expect((await b.db.creativeForms.get('custom-f'))!.goLabel).toBe('詠む');
    expect((await b.db.creativeRecipes.get('custom-r'))!.version).toBe(5);
  });
});

describe('AI candidates (T20)', () => {
  async function setup() {
    const repo = await openRepo();
    const a = await repo.createNote({ body: 'センサから状態を推定する' });
    const b = await repo.createNote({ body: 'メモから思考の背景を推定する' });
    const candidate = {
      id: 'c1',
      pairKey: 'k',
      sourceId: a.id,
      targetId: b.id,
      type: 'analogy' as const,
      reason: '推定の構造が同じ',
      sharedStructure: null,
      possibleUse: null,
      limitations: [],
      evidence: [{ noteId: a.id, revisionId: a.rev, start: 0, end: 4, quote: 'センサから' }],
      validity: 0.8,
      usefulness: 0.7,
      novelty: 0.6,
      confidence: 0.6,
      exploratory: false,
      sourceRevisionIds: [a.rev, b.rev],
      modelId: 'test-model',
      promptVersion: 'p',
      status: 'candidate' as const,
      rating: 0 as const,
      relationId: null,
      createdAt: 'x',
      decidedAt: null,
    };
    await repo.db.candidates.put(candidate);
    return { repo, a, b, candidate };
  }

  it('accepting creates one AI relation with evidence; undo removes only that relation', async () => {
    const { repo, a, b } = await setup();
    const relation = await repo.acceptCandidate('c1');
    expect(relation).toMatchObject({ origin: 'ai', type: 'analogy', status: 'active', modelId: 'test-model' });
    expect((await repo.db.notes.get(a.id))!.body).toBe('センサから状態を推定する');
    await repo.reopenCandidate('c1');
    expect((await repo.db.relations.get(relation.id))!.status).toBe('removed');
    expect((await repo.db.candidates.get('c1'))!.status).toBe('candidate');
    expect(await repo.db.notes.get(b.id)).toBeTruthy();
  });

  it('keeps an existing manual link instead of duplicating or replacing it', async () => {
    const { repo, a, b } = await setup();
    const manual = await repo.connect(a.id, b.id, '自分で結んだ');
    const accepted = await repo.acceptCandidate('c1');
    expect(accepted.id).toBe(manual.id);
    expect(await repo.db.relations.count()).toBe(1);
    await repo.reopenCandidate('c1');
    expect((await repo.db.relations.get(manual.id))!.status).toBe('active');
  });

  it('refuses a candidate made from an older revision', async () => {
    const { repo, a } = await setup();
    await repo.updateNote(a.id, { body: '書き換えた' });
    await expect(repo.acceptCandidate('c1')).rejects.toThrow('古く');
    expect((await repo.db.candidates.get('c1'))!.status).toBe('stale');
    expect(await repo.db.relations.count()).toBe(0);
  });
});

describe('workspace deletion (T16)', () => {
  it('trashes and restores a workspace, and a permanent delete keeps notes and global links', async () => {
    const repo = await openRepo();
    const a = await repo.createNote({ body: 'a' });
    const b = await repo.createNote({ body: 'b' });
    const link = await repo.connect(a.id, b.id, '');
    const ws = draftEntity<Workspace>({ name: '検証', lastOpenedAt: null, deletedAt: null });
    await repo.put('workspace', ws);
    const card = (id: string) => draftEntity<WorkspaceNode>({ workspaceId: ws.id, kind: 'note', refId: id, text: '', url: null, sourceType: null, x: 0, y: 0, width: 240, height: 120 });
    const [ca, cb] = [card(a.id), card(b.id)];
    const edge = draftEntity<WorkspaceEdge>({ workspaceId: ws.id, sourceNodeId: ca.id, targetNodeId: cb.id, relationId: null, reason: '', origin: 'human' });
    await repo.write([
      { type: 'node', record: ca },
      { type: 'node', record: cb },
      { type: 'edge', record: edge },
    ]);
    await repo.db.placements.put({ id: `workspace:${ws.id}`, targetType: 'workspace', targetId: ws.id, variant: 'workspace', x: 0, y: 0, w: 200, h: 28, userMoved: false, updatedAt: '' });
    await repo.updateSettings({ lastWorkspaceId: ws.id });

    await repo.trashWorkspace(ws.id);
    expect((await repo.db.workspaces.get(ws.id))!.deletedAt).not.toBeNull();
    await repo.restoreWorkspace(ws.id);
    expect((await repo.db.workspaces.get(ws.id))!.deletedAt).toBeNull();
    expect(await repo.db.nodes.where('workspaceId').equals(ws.id).count()).toBe(2);

    await repo.purgeWorkspace(ws.id);
    expect(await repo.db.workspaces.get(ws.id)).toBeUndefined();
    expect(await repo.db.nodes.where('workspaceId').equals(ws.id).count()).toBe(0);
    expect(await repo.db.edges.get(edge.id)).toBeUndefined();
    expect(await repo.db.placements.get(`workspace:${ws.id}`)).toBeUndefined();
    expect(await repo.db.tombstones.get(ws.id)).toBeDefined();
    expect((await repo.settings()).lastWorkspaceId).toBeNull();
    // The notes and the link between them are not the workspace's to delete.
    expect((await repo.db.notes.get(a.id))!.deletedAt).toBeNull();
    expect((await repo.db.notes.get(b.id))!.deletedAt).toBeNull();
    expect((await repo.db.relations.get(link.id))!.status).toBe('active');
  });
});

describe('how a note looks', () => {
  it('stores and syncs the text size and the colour of its 栞, leaving the words alone', async () => {
    const a = await openRepo();
    const b = await openRepo();
    const note = await a.createNote({ body: '本文' });
    await a.updateNote(note.id, { textSize: 'large', textBold: true });
    await a.setBookmarkColor(note.id, 'shu');
    await a.setBookmarkColor(note.id, 'fuji');
    await pull(a, b);
    expect(await b.db.notes.get(note.id)).toMatchObject({ body: '本文', textSize: 'large', textBold: true });
    const marks = (await b.db.bookmarks.toArray()).filter((m) => m.targetId === note.id);
    expect(marks.map((m) => m.color)).toEqual(['fuji']);
  });
});

describe('restoring into an empty space', () => {
  it('has every position in place before the notes appear, so none is laid out anew', async () => {
    const from = await openRepo();
    const note = await from.createNote({ body: '置いた場所' });
    await from.db.placements.put({ id: `memory:${note.id}`, targetType: 'memory', targetId: note.id, x: 1234, y: -5, w: 200, h: 100, variant: 'text', userMoved: true, updatedAt: note.createdAt });
    const to = await openRepo();
    const add = to.applyRemote.bind(to);
    let before: number | undefined;
    to.applyRemote = async (changes) => {
      before = (await to.db.placements.get(`memory:${note.id}`))?.x;
      return add(changes);
    };
    await importBackup(to, await exportBackup(from));
    expect(before).toBe(1234);
  });

  it('accepts everything that can have a position, a bench included', async () => {
    const from = await openRepo();
    const at = { x: 10, y: 20, w: 300, h: 200, variant: 'bench' as const, userMoved: true, updatedAt: '2026-01-01T00:00:00.000Z' };
    await from.db.placements.bulkPut(PLACEMENT_TARGETS.map((targetType) => ({ ...at, id: `${targetType}:a`, targetType, targetId: 'a' })));
    const to = await openRepo();
    expect((await importBackup(to, await exportBackup(from))).placementsAdded).toBe(PLACEMENT_TARGETS.length);
  });

  it('reports no conflict for edits that two devices made one after the other', async () => {
    const a = await openRepo();
    const b = await openRepo();
    const note = await a.createNote({ body: 'A1' });
    for (let i = 0; i < 2; i++) {
      await pull(a, b);
      await b.updateNote(note.id, { body: `B${i}` });
      await pull(b, a);
      await a.updateNote(note.id, { body: `A${i}` });
    }
    expect(await a.db.conflicts.count()).toBe(0);
    const c = await openRepo();
    await importBackup(c, await exportBackup(a));
    expect((await c.get('note', note.id))!.body).toBe('A1');
    expect(await c.db.conflicts.count()).toBe(0);
  });

  it('brings back unsaved writing and settings, keeping what is already there', async () => {
    const from = await openRepo();
    const file = await from.storeBlob(new Blob(['x'], { type: 'text/plain' }), 'x.txt');
    await from.db.drafts.put({ id: 'main', content: '書きかけ', files: [file], updatedAt: '2026-01-01T00:00:00.000Z' });
    await from.updateSettings({ recallCount: 1 });
    const zip = await exportBackup(from);
    const to = await openRepo();
    await importBackup(to, zip);
    expect((await to.db.drafts.get('main'))!.content).toBe('書きかけ');
    expect((await to.settings()).recallCount).toBe(1);
    expect(await to.getBlob(file.sha256)).toBeDefined();
    const busy = await openRepo();
    await busy.db.drafts.put({ id: 'main', content: 'こちら', files: [], updatedAt: '2026-01-01T00:00:00.000Z' });
    await busy.updateSettings({ recallCount: 2 });
    await importBackup(busy, zip);
    expect((await busy.db.drafts.get('main'))!.content).toBe('こちら');
    expect((await busy.settings()).recallCount).toBe(2);
  });

  it('takes attachments kept beside the backup, and refuses damaged or missing ones', async () => {
    const from = await openRepo();
    const file = await from.storeBlob(new Blob(['photo'], { type: 'image/png' }), 'p.png');
    await from.createNote({ body: '', files: [file] });
    expect(await attachmentHashes(from)).toEqual([file.sha256]);
    const zip = await exportBackup(from, { attachments: false });
    const to = await openRepo();
    const result = await importBackup(to, zip, async () => strToU8('photo'));
    expect(result).toMatchObject({ attachmentsAdded: 1, attachmentsMissing: 0 });
    expect((await to.getBlob(file.sha256))!.type).toBe('image/png');
    await expect(importBackup(await openRepo(), zip, async () => strToU8('broken'))).rejects.toThrow('ハッシュ');
    expect((await importBackup(await openRepo(), zip, async () => null)).attachmentsMissing).toBe(1);
  });
});
