import { createContext, useContext } from 'react';
import type { UndoEntry } from './undo';
import type { World } from './useWorld';

/** What the panels may ask the world to do; every move here is one the user chose. */
export interface OceanActions {
  world: World;
  /** Moves the camera to an item and marks it briefly (search, links, recall). */
  jumpTo(itemId: string, options?: { focus?: boolean }): void;
  focus(itemId: string | null): void;
  connect(sourceNoteId: string, targetNoteId: string, reason?: string): Promise<void>;
  disconnect(relationId: string): Promise<void>;
  /** Enters linking mode from this item; the next memory clicked becomes the other end (13.2). */
  startLink(itemId: string): void;
  pushUndo(entry: UndoEntry): void;
  /** Starts a workshop from these notes (Rev.2.2 07.3); with none, from a thought written in it. */
  thinkHere(noteIds: string[], fromConceptId?: string): Promise<void>;
  /** Lays references to these notes in a workshop; returns how many were added (07.4). */
  addToWorkspace(workspaceId: string, noteIds: string[]): Promise<number>;
  /** Opens the place to write inside a workshop (07.1). */
  writeIn(workspaceId: string): void;
  /** Rev.2.3: shows the bench of a workshop (placing it once) and puts these notes on it as materials. */
  openBench(workspaceId: string, noteIds?: string[], show?: boolean): Promise<void>;
  /** Takes a concept back to a workshop to think it over (11). */
  rethink(conceptId: string): Promise<void>;
  /** Moves a workspace and its references to the trash (undoable); notes stay. */
  deleteWorkspace(workspaceId: string): Promise<void>;
  /** Creates a concept from notes; with AI when available and chosen, otherwise empty for the user to write. */
  growConcept(noteIds: string[], useAi: boolean, workspaceId?: string | null): Promise<void>;
}

export const OceanContext = createContext<OceanActions | null>(null);

export function useOcean(): OceanActions {
  const value = useContext(OceanContext);
  if (!value) throw new Error('OceanContext is missing');
  return value;
}
