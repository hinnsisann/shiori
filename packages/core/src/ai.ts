import type { Note, Relation, RelationType } from './types';

/**
 * Boundary for a future AI engine (spec 01, 07, 08). V1 ships no implementation
 * and never presents anything as AI output. An engine plugged in here may only
 * propose: its results are stored with origin "ai", a confidence and evidence,
 * and become part of the synapse or a concept only through explicit user action.
 * Original notes are never modified by it.
 */
export interface RelationCandidate {
  sourceNoteId: string;
  targetNoteId: string;
  type: RelationType;
  reason: string;
  /** Where the suggestion comes from: quoted note text or a cited source with URL and access date. */
  evidence: string;
  /** 0..1. Low-confidence hypotheses must be shown as such, never as fact. */
  confidence: number;
}

export interface InsightEngine {
  suggestRelations(notes: Note[], existing: Relation[]): Promise<RelationCandidate[]>;
}
