import Dexie, { type Table } from 'dexie';
import type {
  AiCandidate,
  AiJob,
  CraftRun,
  CreativeForm,
  CreativeProfile,
  CreativeRecipe,
  NoteProfile,
  NoteVector,
  Placement,
  Attachment,
  Bookmark,
  Category,
  Change,
  Concept,
  Conflict,
  Device,
  Draft,
  EntityType,
  Feedback,
  Note,
  RecallEvent,
  Relation,
  Workspace,
  WorkspaceEdge,
  WorkspaceNode,
} from '@shiori/core';

export interface BlobRecord {
  hash: string;
  blob: Blob;
  size: number;
}

/** Partially received attachment data; only promoted to `blobs` after the hash is verified. */
export interface BlobChunk {
  hash: string;
  index: number;
  data: Uint8Array;
}

export interface Tombstone {
  id: string;
  entityType: EntityType;
  rev: string;
  lamport: number;
}

export interface MetaRecord {
  key: string;
  value: unknown;
}

export interface LayoutPoint {
  noteId: string;
  x: number;
  y: number;
}

/** Rev.2.3 08.5: explored, used, presented, opened, accepted, refused — kept apart from recall events. */
export interface CreativeEvent {
  id: string;
  noteId: string | null;
  kind: 'explored' | 'used' | 'presented' | 'opened' | 'accepted' | 'refused-set' | 'started';
  /** A set key, run id or concept id the event belongs to. */
  key: string | null;
  at: string;
}

export interface SyncState {
  peerId: string;
  acknowledged: Record<string, number>;
  updatedAt: string;
}

export class ShioriDB extends Dexie {
  notes!: Table<Note, string>;
  attachments!: Table<Attachment, string>;
  categories!: Table<Category, string>;
  workspaces!: Table<Workspace, string>;
  nodes!: Table<WorkspaceNode, string>;
  edges!: Table<WorkspaceEdge, string>;
  relations!: Table<Relation, string>;
  feedback!: Table<Feedback, string>;
  concepts!: Table<Concept, string>;
  bookmarks!: Table<Bookmark, string>;
  changes!: Table<Change, string>;
  tombstones!: Table<Tombstone, string>;
  conflicts!: Table<Conflict, string>;
  blobs!: Table<BlobRecord, string>;
  blobChunks!: Table<BlobChunk, [string, number]>;
  recallEvents!: Table<RecallEvent, string>;
  drafts!: Table<Draft, string>;
  devices!: Table<Device, string>;
  syncState!: Table<SyncState, string>;
  layout!: Table<LayoutPoint, string>;
  meta!: Table<MetaRecord, string>;
  /** Device-local world positions (PLACE-01); never synced, included in backups. */
  placements!: Table<Placement, string>;
  /** Local AI results: regenerable, not synced (spec 16). Accepted ones become Relations. */
  candidates!: Table<AiCandidate, string>;
  profiles!: Table<NoteProfile, string>;
  vectors!: Table<NoteVector, string>;
  jobs!: Table<AiJob, string>;
  /** Rev.2.3, device-local and in backups: crafts and their proposals, user recipes and forms. */
  craftRuns!: Table<CraftRun, string>;
  creativeRecipes!: Table<CreativeRecipe, string>;
  creativeForms!: Table<CreativeForm, string>;
  /** Regenerable from the notes, like `profiles`; not backed up. */
  creativeProfiles!: Table<CreativeProfile, string>;
  creativeEvents!: Table<CreativeEvent, string>;

  constructor(name: string) {
    // By default Chromium reports a save before it is on the disk, so a power cut could take the last ones.
    super(name, { chromeTransactionDurability: 'strict' });
    this.version(1).stores({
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
    // Version 2 (Thought Ocean) only adds tables; no existing row is rewritten (MIGRATION.md).
    this.version(2).stores({
      placements: 'id, targetType, targetId',
      candidates: 'id, pairKey, sourceId, targetId, status',
      profiles: 'noteId',
      vectors: 'id, noteId, [kind+modelId]',
      jobs: 'id, &key, status, nextRunAt, noteId',
    });
    // Version 3 (Rev.2.3) again only adds tables.
    this.version(3).stores({
      craftRuns: 'id, workspaceId, status, createdAt',
      creativeRecipes: 'id',
      creativeForms: 'id',
      creativeProfiles: 'noteId',
      creativeEvents: 'id, noteId, kind, key, at',
    });
  }
}

export const TABLE_OF: Record<EntityType, keyof ShioriDB & string> = {
  note: 'notes',
  attachment: 'attachments',
  category: 'categories',
  workspace: 'workspaces',
  node: 'nodes',
  edge: 'edges',
  relation: 'relations',
  feedback: 'feedback',
  concept: 'concepts',
  bookmark: 'bookmarks',
};
