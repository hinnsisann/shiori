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
  /** Starts a workspace from these notes at the current view (WORK-02). */
  thinkHere(noteIds: string[]): Promise<void>;
  /** Moves a workspace and its references to the trash (undoable); notes stay. */
  deleteWorkspace(workspaceId: string): Promise<void>;
  /** Creates a concept from notes; with AI when available and chosen, otherwise empty for the user to write. */
  growConcept(noteIds: string[], useAi: boolean): Promise<void>;
}

export const OceanContext = createContext<OceanActions | null>(null);

export function useOcean(): OceanActions {
  const value = useContext(OceanContext);
  if (!value) throw new Error('OceanContext is missing');
  return value;
}
