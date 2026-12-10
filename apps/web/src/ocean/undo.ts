/**
 * World-level undo for moves, links and references (PLACE-06, WORK-05).
 * Text editing keeps the browser's own undo; note revisions keep the history.
 */
export interface UndoEntry {
  label: string;
  undo(): Promise<void>;
  redo(): Promise<void>;
}

const LIMIT = 50;

export class UndoStack {
  private done: UndoEntry[] = [];
  private undone: UndoEntry[] = [];

  push(entry: UndoEntry) {
    this.done.push(entry);
    if (this.done.length > LIMIT) this.done.shift();
    this.undone = [];
  }

  async undo(): Promise<string | null> {
    const entry = this.done.pop();
    if (!entry) return null;
    await entry.undo();
    this.undone.push(entry);
    return entry.label;
  }

  async redo(): Promise<string | null> {
    const entry = this.undone.pop();
    if (!entry) return null;
    await entry.redo();
    this.done.push(entry);
    return entry.label;
  }
}
