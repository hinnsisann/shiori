import { createContext, useContext } from 'react';
import type { UndoEntry } from './undo';

/** SPEC_STUDIO 1: three ways of looking at the same notes. */
export type View = 'space' | 'studio' | 'calendar';
import type { World } from './useWorld';

/** What the panels may ask the world to do; every move here is one the user chose. */
export interface OceanActions {
  world: World;
  /** Moves the camera to an item and marks it briefly (search, links, recall); a concept opens in the studio. */
  jumpTo(itemId: string, options?: { focus?: boolean }): void;
  focus(itemId: string | null): void;
  connect(sourceNoteId: string, targetNoteId: string, reason?: string): Promise<void>;
  disconnect(relationId: string): Promise<void>;
  /** Enters linking mode from this item; the next memory clicked becomes the other end (13.2). */
  startLink(itemId: string): void;
  pushUndo(entry: UndoEntry): void;
  /** Starts a workshop from these notes (Rev.2.2 07.3); with none, from a thought written in it. */
  thinkHere(noteIds: string[], fromConceptId?: string): Promise<string | void>;
  /** SPEC_STUDIO 4-2: a workshop with these notes on its bench, without leaving the current view; returns its id. */
  startCraft(noteIds: string[]): Promise<string | void>;
  /** SPEC_STUDIO 3-5 / 5: puts notes or a link on the current bench and shows it in the studio. */
  sendToStudio(materials: { noteIds?: string[]; relationId?: string }): Promise<void>;
  /** SPEC_CALENDAR 5: opens the calendar on the day a note was written, with that note open. */
  showInCalendar(noteId: string): void;
  /** Writes each text as a new note below this one, linked from it as a development (問いを広げる). */
  writeFrom(noteId: string, bodies: string[]): Promise<void>;
  /** Frames the table of a group, or its notes where they lie while it has none. */
  showGroup(groupId: string): void;
  /** Puts notes in the group of this name, made if there is none, and lays them on its table (undoable). */
  groupNotes(noteIds: string[], name: string): Promise<void>;
  /** Lays the notes of a group that are on no table yet on its own; with `tidy`, lines the whole table up again. */
  layTable(groupId: string, tidy?: boolean): Promise<void>;
  /** Takes a note out of a group and off its table (undoable). */
  leaveGroup(noteId: string, groupId: string): Promise<void>;
  /** Switches between the ways of looking at the same notes. */
  showView(view: View): void;
  /** Lays references to these notes in a workshop; returns how many were added (07.4). */
  addToWorkspace(workspaceId: string, noteIds: string[]): Promise<number>;
  /** Opens the place to write inside a workshop (07.1). */
  writeIn(workspaceId: string): void;
  /** Rev.2.3: puts these notes on the bench of a workshop as materials and opens it in the studio. */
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
