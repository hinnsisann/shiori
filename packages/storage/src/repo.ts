import Dexie, { type Table } from 'dexie';
import {
  DEFAULT_SETTINGS,
  placementId,
  ENTITY_TYPES,
  SCHEMA_VERSION,
  currentTimeZone,
  sha256Hex,
  uuid,
} from '@shiori/core';
import type {
  AiCandidate,
  AnyEntity,
  Attachment,
  Bookmark,
  BookmarkColor,
  Change,
  Concept,
  DraftFile,
  EntityMap,
  EntityType,
  Feedback,
  Note,
  RecallEvent,
  Relation,
  RelationType,
  Settings,
  VersionVector,
} from '@shiori/core';
import { ShioriDB, TABLE_OF, type Tombstone } from './db';

/** Per-file limit for V1; IndexedDB quota differs per browser (see DECISIONS.md). */
export const MAX_ATTACHMENT_BYTES = 200 * 1024 * 1024;

export type WriteOp =
  | { type: EntityType; record: AnyEntity }
  | { type: EntityType; id: string; remove: true };

interface Head {
  rev: string;
  lamport: number;
  deleted: boolean;
}

const now = () => new Date().toISOString();

/** Builds a new entity; version fields are filled in by Repo.write. */
export function draftEntity<T extends AnyEntity>(fields: Omit<T, 'id' | 'schemaVersion' | 'createdAt' | 'updatedAt' | 'rev' | 'lamport'> & { id?: string; createdAt?: string }): T {
  const at = now();
  return { id: uuid(), createdAt: at, ...fields, schemaVersion: SCHEMA_VERSION, updatedAt: at, rev: '', lamport: 0 } as T;
}

function wins(a: { lamport: number; rev: string }, b: { lamport: number; rev: string }): boolean {
  return a.lamport !== b.lamport ? a.lamport > b.lamport : a.rev > b.rev;
}

export class StorageError extends Error {}

export function describeStorageError(error: unknown): string {
  const name = (error as { name?: string; inner?: { name?: string } })?.inner?.name ?? (error as { name?: string })?.name;
  if (name === 'QuotaExceededError') return 'ブラウザの保存容量が不足しています。不要な添付を整理するか、バックアップを取ってから容量を空けてください。';
  if (error instanceof StorageError) return error.message;
  return `保存に失敗しました（${error instanceof Error ? error.message : String(error)}）。入力内容は保持されています。`;
}

export class Repo extends EventTarget {
  private constructor(
    readonly db: ShioriDB,
    readonly deviceId: string,
  ) {
    super();
  }

  static async open(name = 'shiori'): Promise<Repo> {
    const db = new ShioriDB(name);
    await db.open();
    let deviceId = (await db.meta.get('deviceId'))?.value as string | undefined;
    if (!deviceId) {
      deviceId = uuid();
      await db.meta.put({ key: 'deviceId', value: deviceId });
    }
    return new Repo(db, deviceId);
  }

  private table<T extends EntityType>(type: T): Table<EntityMap[T], string> {
    return this.db.table(TABLE_OF[type]);
  }

  private entityTables(): Table[] {
    return ENTITY_TYPES.map((t) => this.db.table(TABLE_OF[t]));
  }

  private notify() {
    this.dispatchEvent(new Event('change'));
  }

  /**
   * The only path for local edits: every write appends to the change log in the
   * same transaction, so nothing is saved without being syncable and revisioned.
   */
  async write(ops: WriteOp[]): Promise<void> {
    if (!ops.length) return;
    const db = this.db;
    await db.transaction('rw', [...this.entityTables(), db.changes, db.tombstones, db.meta], async () => {
      let seq = ((await db.meta.get('seq'))?.value as number | undefined) ?? 0;
      const at = now();
      for (const op of ops) {
        const id = 'record' in op ? op.record.id : op.id;
        const table = this.table(op.type);
        const current = await table.get(id);
        const tomb = current ? undefined : await db.tombstones.get(id);
        const parentRev = current?.rev ?? tomb?.rev;
        const lamport = (current?.lamport ?? tomb?.lamport ?? 0) + 1;
        const rev = uuid();
        let record: AnyEntity | null = null;
        if ('record' in op) {
          // createdAt is immutable once written (NOTE-04, SHELF-04).
          record = { ...op.record, createdAt: current?.createdAt ?? op.record.createdAt, updatedAt: at, rev, lamport, schemaVersion: SCHEMA_VERSION };
          await table.put(record as never);
          if (tomb) await db.tombstones.delete(id);
        } else {
          if (!current) continue;
          await table.delete(id);
          await db.tombstones.put({ id, entityType: op.type, rev, lamport });
        }
        seq++;
        await db.changes.add({
          opId: uuid(),
          entityType: op.type,
          entityId: id,
          rev,
          parents: parentRev ? [parentRev] : [],
          lamport,
          operation: record ? 'put' : 'delete',
          record,
          originDeviceId: this.deviceId,
          sequence: seq,
          at,
        });
      }
      await db.meta.put({ key: 'seq', value: seq });
    });
    this.notify();
  }

  put(type: EntityType, record: AnyEntity) {
    return this.write([{ type, record }]);
  }

  remove(type: EntityType, id: string) {
    return this.write([{ type, id, remove: true }]);
  }

  async get<T extends EntityType>(type: T, id: string): Promise<EntityMap[T] | undefined> {
    return this.table(type).get(id);
  }

  // ---- sync / import -------------------------------------------------------

  async vector(): Promise<VersionVector> {
    const origins = (await this.db.changes.orderBy('originDeviceId').uniqueKeys()) as string[];
    const vector: VersionVector = {};
    for (const origin of origins) {
      const last = await this.db.changes.where('[originDeviceId+sequence]').between([origin, Dexie.minKey], [origin, Dexie.maxKey]).last();
      if (last) vector[origin] = last.sequence;
    }
    return vector;
  }

  /** Changes the requester lacks, ordered per origin so its vector stays contiguous. */
  async changesAfter(after: VersionVector): Promise<Change[]> {
    const out: Change[] = [];
    for (const [origin, seq] of Object.entries(after)) {
      out.push(...(await this.db.changes.where('[originDeviceId+sequence]').between([origin, seq + 1], [origin, Dexie.maxKey]).toArray()));
    }
    return out;
  }

  private async isAncestor(rev: string, of: string): Promise<boolean> {
    const queue = [of];
    const seen = new Set<string>();
    while (queue.length && seen.size < 1000) {
      const current = queue.shift()!;
      if (seen.has(current)) continue;
      seen.add(current);
      const change = await this.db.changes.where('rev').equals(current).first();
      if (!change) continue;
      if (change.parents.includes(rev)) return true;
      queue.push(...change.parents);
    }
    return false;
  }

  /**
   * Merges changes from another device or a backup (SYNC-06).
   * - known opIds are ignored (idempotent);
   * - a change built on the current head fast-forwards;
   * - concurrent versions resolve the same way on every device: a surviving edit
   *   beats a deletion, otherwise the higher (lamport, rev) wins. The losing
   *   version is kept in the change log and listed as a conflict, never dropped.
   * Every change comes after the one it was built on (its lamport is higher), so edits that
   * went back and forth between devices are not taken for concurrent ones.
   */
  async applyRemote(incoming: Change[]): Promise<number> {
    const changes = [...incoming].sort((a, b) => a.lamport - b.lamport);
    const db = this.db;
    let applied = 0;
    await db.transaction('rw', [...this.entityTables(), db.changes, db.tombstones, db.conflicts], async () => {
      for (const c of changes) {
        if (!ENTITY_TYPES.includes(c.entityType)) throw new StorageError(`不明なデータ種別: ${String(c.entityType)}`);
        if (await db.changes.get(c.opId)) continue;
        await db.changes.add(c);
        applied++;
        const table = this.table(c.entityType);
        const current = await table.get(c.entityId);
        const tomb = current ? undefined : await db.tombstones.get(c.entityId);
        const head: Head | null = current
          ? { rev: current.rev, lamport: current.lamport, deleted: false }
          : tomb
            ? { rev: tomb.rev, lamport: tomb.lamport, deleted: true }
            : null;

        let accept: boolean;
        let concurrent = false;
        if (!head || c.parents.includes(head.rev)) accept = true;
        else if (head.rev === c.rev || (await this.isAncestor(c.rev, head.rev))) accept = false;
        else {
          concurrent = true;
          const incomingDeletes = c.operation === 'delete';
          if (incomingDeletes !== head.deleted) accept = !incomingDeletes;
          else accept = wins(c, head);
        }

        if (concurrent) {
          await db.conflicts.put({
            id: uuid(),
            entityType: c.entityType,
            entityId: c.entityId,
            keptRev: accept ? c.rev : head!.rev,
            lostRev: accept ? head!.rev : c.rev,
            lostRecord: accept ? (current ?? null) : c.record,
            at: now(),
            resolved: false,
          });
        }
        if (!accept) continue;
        if (c.operation === 'put' && c.record) {
          await table.put(c.record as never);
          if (tomb) await db.tombstones.delete(c.entityId);
        } else {
          await table.delete(c.entityId);
          const tombstone: Tombstone = { id: c.entityId, entityType: c.entityType, rev: c.rev, lamport: c.lamport };
          await db.tombstones.put(tombstone);
        }
      }
    });
    if (applied) this.notify();
    return applied;
  }

  // ---- blobs ---------------------------------------------------------------

  async storeBlob(blob: Blob, name: string): Promise<DraftFile> {
    if (blob.size > MAX_ATTACHMENT_BYTES) {
      throw new StorageError(`「${name}」は大きすぎます（上限 ${MAX_ATTACHMENT_BYTES / 1024 / 1024} MB）。`);
    }
    const hash = await sha256Hex(blob);
    if (!(await this.db.blobs.get(hash))) await this.db.blobs.put({ hash, blob, size: blob.size });
    return { id: uuid(), name: name || 'file', mime: blob.type || 'application/octet-stream', size: blob.size, sha256: hash };
  }

  async getBlob(hash: string): Promise<Blob | undefined> {
    return (await this.db.blobs.get(hash))?.blob;
  }

  /** Deletes stored data that no attachment or draft refers to any more. */
  async dropUnusedBlobs(hashes: string[]) {
    const draft = await this.db.drafts.toArray();
    const inDraft = new Set(draft.flatMap((d) => d.files.map((f) => f.sha256)));
    for (const hash of new Set(hashes)) {
      if (inDraft.has(hash)) continue;
      if ((await this.db.attachments.where('sha256').equals(hash).count()) === 0) await this.db.blobs.delete(hash);
    }
  }

  // ---- notes ---------------------------------------------------------------

  async createNote(input: { body: string; files?: DraftFile[]; createdAt?: string; demo?: boolean; categoryIds?: string[] }): Promise<Note> {
    const files = input.files ?? [];
    if (!input.body.trim() && !files.length) throw new StorageError('空のメモは保存できません。本文か添付を入れてください。');
    const noteId = uuid();
    const createdAt = input.createdAt ?? now();
    const attachments = files.map((f) =>
      draftEntity<Attachment>({ id: f.id, noteId, name: f.name, mime: f.mime, size: f.size, sha256: f.sha256, createdAt }),
    );
    const note = draftEntity<Note>({
      id: noteId,
      createdAt,
      body: input.body,
      titleOverride: null,
      summaryOverride: null,
      categoryIds: input.categoryIds ?? [],
      attachmentIds: attachments.map((a) => a.id),
      createdTimeZone: currentTimeZone(),
      deletedAt: null,
      demo: input.demo ?? false,
    });
    await this.write([...attachments.map((record) => ({ type: 'attachment' as const, record })), { type: 'note', record: note }]);
    return (await this.db.notes.get(noteId))!;
  }

  async updateNote(id: string, patch: Partial<Pick<Note, 'body' | 'titleOverride' | 'summaryOverride' | 'categoryIds' | 'deletedAt' | 'textSize' | 'textBold'>>): Promise<void> {
    const note = await this.db.notes.get(id);
    if (!note) throw new StorageError('メモが見つかりません。');
    await this.put('note', { ...note, ...patch });
  }

  async addAttachments(noteId: string, files: DraftFile[]): Promise<void> {
    const note = await this.db.notes.get(noteId);
    if (!note) throw new StorageError('メモが見つかりません。');
    const attachments = files.map((f) => draftEntity<Attachment>({ id: f.id, noteId, name: f.name, mime: f.mime, size: f.size, sha256: f.sha256 }));
    await this.write([
      ...attachments.map((record) => ({ type: 'attachment' as const, record })),
      { type: 'note', record: { ...note, attachmentIds: [...note.attachmentIds, ...attachments.map((a) => a.id)] } },
    ]);
  }

  trashNote(id: string) {
    return this.updateNote(id, { deletedAt: now() });
  }

  restoreNote(id: string) {
    return this.updateNote(id, { deletedAt: null });
  }

  /** Permanent deletion: removes the note and everything that only points at it. */
  async purgeNote(id: string): Promise<void> {
    const db = this.db;
    const attachments = await db.attachments.where('noteId').equals(id).toArray();
    const relations = [...(await db.relations.where('sourceNoteId').equals(id).toArray()), ...(await db.relations.where('targetNoteId').equals(id).toArray())];
    const nodes = (await db.nodes.where('refId').equals(id).toArray()).filter((n) => n.kind === 'note');
    const edges = (
      await Promise.all(nodes.map(async (n) => [...(await db.edges.where('sourceNodeId').equals(n.id).toArray()), ...(await db.edges.where('targetNodeId').equals(n.id).toArray())]))
    ).flat();
    const bookmarks = await db.bookmarks.where('targetId').equals(id).toArray();
    const ops: WriteOp[] = [
      ...Array.from(new Set(edges.map((e) => e.id)), (edgeId) => ({ type: 'edge' as const, id: edgeId, remove: true as const })),
      ...nodes.map((n) => ({ type: 'node' as const, id: n.id, remove: true as const })),
      ...relations.map((r) => ({ type: 'relation' as const, id: r.id, remove: true as const })),
      ...bookmarks.map((b) => ({ type: 'bookmark' as const, id: b.id, remove: true as const })),
      ...attachments.map((a) => ({ type: 'attachment' as const, id: a.id, remove: true as const })),
      { type: 'note', id, remove: true },
    ];
    await this.write(ops);
    await db.layout.delete(id);
    // Local derived data goes with it; none of it is an original.
    await db.placements.delete(placementId('memory', id));
    await db.profiles.delete(id);
    await db.vectors.where('noteId').equals(id).delete();
    await db.jobs.where('noteId').equals(id).delete();
    await db.candidates.where('sourceId').equals(id).delete();
    await db.candidates.where('targetId').equals(id).delete();
    await this.dropUnusedBlobs(attachments.map((a) => a.sha256));
  }

  // ---- workspaces ------------------------------------------------------------

  /** Moves a workspace to the trash with its references; the notes they point at are untouched. */
  async trashWorkspace(id: string): Promise<void> {
    const workspace = await this.db.workspaces.get(id);
    if (workspace && !workspace.deletedAt) await this.put('workspace', { ...workspace, deletedAt: now() });
  }

  async restoreWorkspace(id: string): Promise<void> {
    const workspace = await this.db.workspaces.get(id);
    if (workspace?.deletedAt) await this.put('workspace', { ...workspace, deletedAt: null });
  }

  /** Permanent deletion of a workspace, its references and local links. Notes and global links stay. */
  async purgeWorkspace(id: string): Promise<void> {
    const nodes = await this.db.nodes.where('workspaceId').equals(id).toArray();
    const edges = await this.db.edges.where('workspaceId').equals(id).toArray();
    await this.write([
      ...edges.map((e) => ({ type: 'edge' as const, id: e.id, remove: true as const })),
      ...nodes.map((n) => ({ type: 'node' as const, id: n.id, remove: true as const })),
      { type: 'workspace', id, remove: true },
    ]);
    await this.db.placements.delete(placementId('workspace', id));
    const settings = await this.settings();
    if (settings.lastWorkspaceId === id) await this.updateSettings({ lastWorkspaceId: null });
  }

  /** Revision history (NoteRevision / ConceptRevision view over the change log). */
  async history(entityId: string): Promise<Change[]> {
    const list = await this.db.changes.where('entityId').equals(entityId).toArray();
    return list.sort((a, b) => a.lamport - b.lamport || (a.at < b.at ? -1 : 1));
  }

  // ---- bookmarks, relations, feedback --------------------------------------

  async toggleBookmark(targetType: Bookmark['targetType'], targetId: string): Promise<void> {
    const existing = await this.db.bookmarks.where('targetId').equals(targetId).first();
    if (existing) await this.remove('bookmark', existing.id);
    else await this.put('bookmark', draftEntity<Bookmark>({ targetType, targetId, revisitAt: null }));
  }

  /** Puts the 栞 in if there is none yet, in this colour. */
  async setBookmarkColor(targetId: string, color: BookmarkColor): Promise<void> {
    const existing = await this.db.bookmarks.where('targetId').equals(targetId).first();
    await this.put('bookmark', existing ? { ...existing, color } : draftEntity<Bookmark>({ targetType: 'note', targetId, revisitAt: null, color }));
  }

  async setRevisit(targetType: Bookmark['targetType'], targetId: string, revisitAt: string | null): Promise<void> {
    const existing = await this.db.bookmarks.where('targetId').equals(targetId).first();
    await this.put('bookmark', existing ? { ...existing, revisitAt } : draftEntity<Bookmark>({ targetType, targetId, revisitAt }));
  }

  async findRelation(a: string, b: string): Promise<Relation | undefined> {
    const forward = await this.db.relations.where('sourceNoteId').equals(a).filter((r) => r.targetNoteId === b && r.status === 'active').first();
    return forward ?? (await this.db.relations.where('sourceNoteId').equals(b).filter((r) => r.targetNoteId === a && r.status === 'active').first());
  }

  /** Manual connection. Reuses the existing link between the pair instead of duplicating it. */
  async connect(sourceNoteId: string, targetNoteId: string, reason: string, type: RelationType = 'unknown'): Promise<Relation> {
    if (sourceNoteId === targetNoteId) throw new StorageError('同じメモ同士は接続できません。');
    const existing = await this.findRelation(sourceNoteId, targetNoteId);
    if (existing) {
      if (reason && existing.reason !== reason) await this.put('relation', { ...existing, reason });
      return (await this.db.relations.get(existing.id))!;
    }
    const [a, b] = await Promise.all([this.db.notes.get(sourceNoteId), this.db.notes.get(targetNoteId)]);
    const relation = draftEntity<Relation>({
      sourceNoteId,
      targetNoteId,
      type,
      origin: 'human',
      evidence: '',
      reason,
      strength: 1,
      confidence: null,
      rating: 0,
      status: 'active',
      sourceRevisionIds: [a?.rev, b?.rev].filter((r): r is string => !!r),
    });
    await this.put('relation', relation);
    return relation;
  }

  /** Removes only the link; both notes stay as they are (SYN-H02). */
  /** Rev.2.1 12.7: the user's own words for why two notes belong together. */
  async setRelationReason(relationId: string, reason: string): Promise<void> {
    const relation = await this.db.relations.get(relationId);
    if (relation && relation.reason !== reason) await this.put('relation', { ...relation, reason });
  }

  async disconnect(relationId: string): Promise<void> {
    const relation = await this.db.relations.get(relationId);
    if (relation && relation.status !== 'removed') await this.put('relation', { ...relation, status: 'removed' });
  }

  /** Brings a removed link back (undo). */
  async reconnect(relationId: string): Promise<void> {
    const relation = await this.db.relations.get(relationId);
    if (relation && relation.status === 'removed') await this.put('relation', { ...relation, status: 'active' });
  }

  /**
   * Accepting an AI candidate (11.1 step 7). A candidate made from older text
   * is stale and must be analysed again first. An existing link between the
   * pair, especially a manual one, is kept as it is and not duplicated.
   */
  async acceptCandidate(candidateId: string): Promise<Relation> {
    const c = await this.db.candidates.get(candidateId);
    if (!c) throw new StorageError('候補が見つかりません。');
    const [a, b] = await Promise.all([this.db.notes.get(c.sourceId), this.db.notes.get(c.targetId)]);
    if (!a || !b || a.deletedAt || b.deletedAt) throw new StorageError('接続先のメモがありません。');
    if (a.rev !== c.sourceRevisionIds[0] || b.rev !== c.sourceRevisionIds[1]) {
      await this.db.candidates.update(c.id, { status: 'stale' });
      throw new StorageError('メモが編集されたため、この候補は古くなりました。再分析を待ってください。');
    }
    const existing = await this.findRelation(c.sourceId, c.targetId);
    const relation =
      existing ??
      draftEntity<Relation>({
        sourceNoteId: c.sourceId,
        targetNoteId: c.targetId,
        type: c.type,
        origin: 'ai',
        evidence: c.evidence.map((e) => e.quote).join(' / '),
        evidenceRefs: c.evidence,
        reason: c.reason,
        strength: 1,
        confidence: c.confidence,
        rating: c.rating,
        status: 'active',
        sourceRevisionIds: c.sourceRevisionIds,
        modelId: c.modelId,
      });
    if (!existing) await this.put('relation', relation);
    await this.db.candidates.update(c.id, { status: 'accepted', relationId: relation.id, decidedAt: now() });
    return relation;
  }

  async rejectCandidate(candidateId: string): Promise<void> {
    await this.db.candidates.update(candidateId, { status: 'rejected', decidedAt: now() });
  }

  /** Undoes an accept or reject. A link that was created by accepting is removed again; a pre-existing one is not. */
  async reopenCandidate(candidateId: string): Promise<void> {
    const c = await this.db.candidates.get(candidateId);
    if (!c) return;
    if (c.status === 'accepted' && c.relationId) {
      const relation = await this.db.relations.get(c.relationId);
      if (relation?.origin === 'ai') await this.disconnect(relation.id);
    }
    await this.db.candidates.update(c.id, { status: 'candidate', relationId: null, decidedAt: null });
  }

  async rateCandidate(candidateId: string, rating: AiCandidate['rating']): Promise<void> {
    await this.db.candidates.update(candidateId, { rating });
  }

  async rate(relationId: string, value: Feedback['value'], optionalReason = ''): Promise<void> {
    const relation = await this.db.relations.get(relationId);
    if (!relation) return;
    await this.write([
      { type: 'feedback', record: draftEntity<Feedback>({ relationId, value, optionalReason }) },
      { type: 'relation', record: { ...relation, rating: value } },
    ]);
  }

  // ---- concepts ------------------------------------------------------------

  async createConcept(fields: Partial<Concept> & Pick<Concept, 'name'>): Promise<Concept> {
    const concept = draftEntity<Concept>({
      summary: '',
      sourceNoteIds: [],
      sourceWorkspaceId: null,
      parentConceptId: null,
      sections: {},
      status: 'discovered',
      origin: 'human',
      lastExportedAt: null,
      deletedAt: null,
      ...fields,
    });
    await this.put('concept', concept);
    return concept;
  }

  // ---- local-only state ----------------------------------------------------

  async settings(): Promise<Settings> {
    const stored = (await this.db.meta.get('settings'))?.value as Partial<Settings> | undefined;
    return { ...DEFAULT_SETTINGS, ...stored };
  }

  async updateSettings(patch: Partial<Settings>): Promise<void> {
    await this.db.meta.put({ key: 'settings', value: { ...(await this.settings()), ...patch } });
  }

  async recordRecall(noteId: string, eventType: RecallEvent['eventType']): Promise<void> {
    await this.db.recallEvents.add({ id: uuid(), noteId, eventType, at: now() });
  }

  async getMeta<T>(key: string): Promise<T | undefined> {
    return (await this.db.meta.get(key))?.value as T | undefined;
  }

  async setMeta(key: string, value: unknown): Promise<void> {
    await this.db.meta.put({ key, value });
  }
}
