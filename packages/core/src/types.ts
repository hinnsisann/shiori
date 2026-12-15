import type { ExportDomain } from './conceptExport';
import type { CraftState, CreativeBlock, CreativeDirection, CreativeMode, FirstAction, IngredientUse, OpenQuestion } from './creative';
import type { AiSettings } from './ai';

export const SCHEMA_VERSION = 1;

/** UTC ISO 8601 */
export type Iso = string;

/**
 * Fields shared by every synced entity.
 * `rev` identifies this version; `lamport` is the logical edit depth used to order
 * concurrent versions deterministically on every device (never the device clock).
 */
export interface Versioned {
  id: string;
  schemaVersion: number;
  createdAt: Iso;
  updatedAt: Iso;
  rev: string;
  lamport: number;
}

export type TextSize = 'normal' | 'large' | 'xlarge';

export interface Note extends Versioned {
  body: string;
  /** How the person chose to have this note's text shown; absent means normal. */
  textSize?: TextSize;
  textBold?: boolean;
  titleOverride: string | null;
  summaryOverride: string | null;
  categoryIds: string[];
  attachmentIds: string[];
  createdTimeZone: string;
  /** Set when moved to the trash. Permanent deletion is a tombstone change. */
  deletedAt: Iso | null;
  /** Sample data must always be labelled as such in the UI. */
  demo: boolean;
}

export interface Attachment extends Versioned {
  /** Owning note, or null for a file placed directly on a workspace. */
  noteId: string | null;
  name: string;
  mime: string;
  size: number;
  sha256: string;
}

export interface Category extends Versioned {
  name: string;
  color: string;
}

export interface Workspace extends Versioned {
  name: string;
  /** Rev.2.2 07.5: the note the workshop was started from, laid in its middle. */
  focalNoteId?: string | null;
  /** Rev.2.3 04: the bench of this workshop (materials, recipe, form, intent). */
  craft?: CraftState | null;
  lastOpenedAt: Iso | null;
  deletedAt: Iso | null;
}

export type WorkspaceNodeKind = 'note' | 'text' | 'question' | 'source' | 'file';
export type SourceType = 'web' | 'paper' | 'news' | 'other';

export interface WorkspaceNode extends Versioned {
  workspaceId: string;
  kind: WorkspaceNodeKind;
  /** Note id for `note`, attachment id for `file`. */
  refId: string | null;
  text: string;
  url: string | null;
  sourceType: SourceType | null;
  x: number;
  y: number;
  width: number;
  height: number;
}

export type Origin = 'human' | 'ai' | 'demo';

export interface WorkspaceEdge extends Versioned {
  workspaceId: string;
  sourceNodeId: string;
  targetNodeId: string;
  /** Set once the user promotes this local link to the global synapse. */
  relationId: string | null;
  reason: string;
  origin: Origin;
}

/** Relation types of spec 2.0 (11.2). 'unknown' is a manual link not yet classified. */
export const RELATION_TYPES = ['unknown', 'similarity', 'principle', 'complement', 'analogy', 'contrast', 'evolution', 'context'] as const;
export type RelationKind = (typeof RELATION_TYPES)[number];
/** Values written by V1, still present in synced data; read through relationKind(). */
export type LegacyRelationType = 'related' | 'similar' | 'basis' | 'transfer' | 'development';
export type RelationType = RelationKind | LegacyRelationType;

const LEGACY_KIND: Record<LegacyRelationType, RelationKind> = { related: 'unknown', similar: 'similarity', basis: 'principle', transfer: 'analogy', development: 'evolution' };
export const relationKind = (type: RelationType): RelationKind => (type in LEGACY_KIND ? LEGACY_KIND[type as LegacyRelationType] : (type as RelationKind));

export const RELATION_LABELS: Record<RelationKind, string> = {
  unknown: '未分類',
  similarity: '内容が近い',
  principle: '共通の原理',
  complement: '課題と解決',
  analogy: '構造の転用',
  contrast: '対比・矛盾',
  evolution: '発展',
  context: '同じ出来事',
};

/** A quoted span of a specific revision of a note (11.2). */
export interface Evidence {
  noteId: string;
  revisionId: string;
  start: number;
  end: number;
  quote: string;
}

export interface Relation extends Versioned {
  sourceNoteId: string;
  targetNoteId: string;
  type: RelationType;
  origin: Origin;
  evidence: string;
  reason: string;
  strength: number;
  confidence: number | null;
  /** Latest user rating; the full history lives in Feedback. */
  rating: -1 | 0 | 1;
  status: 'active' | 'removed';
  sourceRevisionIds: string[];
  /** Verified quotes, for relations accepted from an AI candidate. */
  evidenceRefs?: Evidence[];
  modelId?: string | null;
}

export interface Feedback extends Versioned {
  relationId: string;
  value: -1 | 0 | 1;
  optionalReason: string;
}

export const CONCEPT_SECTIONS = [
  ['purpose', '目的（なぜ実現するのか）'],
  ['background', '背景'],
  ['problem', '解決しようとする課題'],
  ['rationale', '組み合わせた理由'],
  ['audience', '想定利用者'],
  ['value', '期待される価値'],
  ['requirements', '要件'],
  ['approach', '実現方法の仮説'],
  ['constraints', '制約'],
  ['risks', 'リスク'],
  ['missingInfo', '開始に不足している情報'],
  ['openQuestions', '未解決事項'],
  ['hypotheses', '仮説'],
  ['mvp', '最小実現案'],
  ['validation', '最小限の検証方法'],
  ['nextActions', '最初の一歩'],
  ['references', '参考資料'],
] as const;
export type ConceptSectionKey = (typeof CONCEPT_SECTIONS)[number][0];

export const CONCEPT_STATUSES = [
  ['candidate', '提案'],
  ['discovered', '発見'],
  ['growing', '育成中'],
  ['ready', '開始準備完了'],
  ['started', '開始済み'],
  ['paused', '保留'],
  ['archived', '保管'],
] as const;
export type ConceptStatus = (typeof CONCEPT_STATUSES)[number][0];

export interface Concept extends Versioned {
  name: string;
  summary: string;
  sourceNoteIds: string[];
  sourceWorkspaceId: string | null;
  parentConceptId: string | null;
  sections: Partial<Record<ConceptSectionKey, string>>;
  status: ConceptStatus;
  origin: Origin;
  lastExportedAt: Iso | null;
  deletedAt: Iso | null;
  /** Kept apart from the user's text when an AI proposed the concept (INC-04). */
  ai?: ConceptAiNotes;
  /** Rev.2.2 09.2: the start package as last prepared; it counts only while the concept still matches it. */
  launch?: LaunchPrep | null;
  /** Rev.2.2 09.4: when the user pressed GO. A download alone never sets it. */
  startedAt?: Iso | null;
  /** Rev.2.3: the creative form; a concept without it is a Rev.2.2 concept and keeps its sections. */
  form?: string;
  blocks?: CreativeBlock[];
  firstAction?: FirstAction | null;
  openQuestions?: OpenQuestion[];
  /** How the proposal was made, kept apart from the person's own text. */
  creative?: CreativeOrigin | null;
  /** The creative start package as last prepared (12.1). */
  creativeLaunch?: CreativeLaunch | null;
}

export interface CreativeOrigin {
  runId: string | null;
  proposalId: string | null;
  direction: CreativeDirection | null;
  recipe: { id: string; version: number; name: string } | null;
  ingredientUses: IngredientUse[];
  rationale: string;
  novelty: string;
  evidence: Evidence[];
  limitations: string[];
  modelId: string | null;
  /** The revision of the concept this one branched from (04.5, 10.3). */
  forkedFromRevisionId?: string | null;
}

export interface CreativeLaunch {
  fingerprint: string;
  files: string[];
  fullTextNoteIds: string[];
  preparedAt: Iso;
}

export interface LaunchPrep {
  /** `conceptFingerprint` of the content the files were built from. */
  fingerprint: string;
  domain: ExportDomain;
  files: string[];
  fullTextNoteIds: string[];
  claudeMd: boolean;
  preparedAt: Iso;
}

export interface ConceptAiNotes {
  /** Ideas that follow from the quoted notes. */
  grounded: string[];
  /** The model's own guesses and new proposals. */
  speculative: string[];
  /** What nobody has checked yet. */
  unverified: string[];
  evidence: Evidence[];
  modelId: string;
  generatedAt: Iso;
}

/** Colours of a 栞, always shown with their names. The first is used when none was chosen. */
export const BOOKMARK_COLORS = [
  ['ai', '藍', '#1d4f7c'],
  ['shu', '朱', '#c8412b'],
  ['yamabuki', '山吹', '#d99a00'],
  ['wakakusa', '若草', '#4f8a2f'],
  ['fuji', '藤', '#7d5ba6'],
] as const;
export type BookmarkColor = (typeof BOOKMARK_COLORS)[number][0];
export const bookmarkColor = (b: Pick<Bookmark, 'color'>) => BOOKMARK_COLORS.find(([key]) => key === b.color) ?? BOOKMARK_COLORS[0];

export interface Bookmark extends Versioned {
  /** Absent on bookmarks made before colours existed. */
  color?: BookmarkColor;
  targetType: 'note' | 'workspace';
  targetId: string;
  revisitAt: Iso | null;
}

export interface EntityMap {
  note: Note;
  attachment: Attachment;
  category: Category;
  workspace: Workspace;
  node: WorkspaceNode;
  edge: WorkspaceEdge;
  relation: Relation;
  feedback: Feedback;
  concept: Concept;
  bookmark: Bookmark;
}
export type EntityType = keyof EntityMap;
export type AnyEntity = EntityMap[EntityType];

export const ENTITY_TYPES: EntityType[] = [
  'category',
  'attachment',
  'note',
  'workspace',
  'node',
  'edge',
  'relation',
  'feedback',
  'concept',
  'bookmark',
];

/**
 * One entry of the append-only change log. It is both the sync unit and the
 * revision history (NoteRevision / ConceptRevision are views over it).
 */
export interface Change {
  opId: string;
  entityType: EntityType;
  entityId: string;
  rev: string;
  parents: string[];
  lamport: number;
  operation: 'put' | 'delete';
  record: AnyEntity | null;
  originDeviceId: string;
  sequence: number;
  at: Iso;
}

/** Highest contiguous sequence received from each origin device. */
export type VersionVector = Record<string, number>;

/** Local only: a version that lost a concurrent edit, kept so nothing is lost. */
export interface Conflict {
  id: string;
  entityType: EntityType;
  entityId: string;
  keptRev: string;
  lostRev: string;
  lostRecord: AnyEntity | null;
  at: Iso;
  resolved: boolean;
}

/** Local only. Shown and opened are recorded separately (RECALL-04). */
export interface RecallEvent {
  id: string;
  noteId: string;
  /**
   * Rev.2.1 11.7, kept apart: selected (chosen, maybe never seen), shown (on screen for a moment),
   * inView (the user came to the original), opened, appended (wrote in it afterwards),
   * connected (linked it afterwards), dismissed, excluded. Being shown is never taken as being remembered.
   */
  eventType: 'selected' | 'shown' | 'inView' | 'opened' | 'appended' | 'connected' | 'dismissed' | 'excluded';
  at: Iso;
}

export interface DraftFile {
  id: string;
  name: string;
  mime: string;
  size: number;
  sha256: string;
}

export interface Draft {
  id: string;
  content: string;
  files: DraftFile[];
  updatedAt: Iso;
}

export interface Device {
  id: string;
  name: string;
  lastSyncAt: Iso | null;
}

export type RecallMode = 'quiet' | 'gentle';
export type Theme = 'yohaku' | 'wakaba' | 'tomoshibi' | 'shiori';
export type LayoutMode = 'auto' | 'pc' | 'mobile';

export interface Settings {
  theme: Theme;
  recallMode: RecallMode;
  recallCount: number;
  recallIntervalDays: number;
  excludedNoteIds: string[];
  lastWorkspaceId: string | null;
  layoutMode: LayoutMode;
  useStun: boolean;
  ai: AiSettings;
  /** Shows every connection at once instead of only those around the selection (SYN-H03). */
  showAllLinks: boolean;
  /** Rev.2.3 09.3: what the AI may do on its own. Discovery needs it to be 'discovery'. */
  creativeMode?: CreativeMode;
  /** Rev.2.3 08.4: how often discovery runs when allowed. */
  discoveryPace?: 'low' | 'standard' | 'manual';
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'yohaku',
  recallMode: 'quiet',
  recallCount: 3,
  recallIntervalDays: 7,
  excludedNoteIds: [],
  lastWorkspaceId: null,
  layoutMode: 'auto',
  useStun: false,
  ai: { enabled: false, endpoint: 'http://localhost:11434', llmModel: '', embedModel: '' },
  showAllLinks: false,
};
