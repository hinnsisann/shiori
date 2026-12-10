import { draftEntity } from '@shiori/storage';
import type { Repo } from '@shiori/storage';
import type { Workspace, WorkspaceNode } from '@shiori/core';

export const NOTE_CARD = { width: 240, height: 120 };

export async function createWorkspace(repo: Repo, name: string): Promise<Workspace> {
  const workspace = draftEntity<Workspace>({ name: name.trim() || '無題の作業場', lastOpenedAt: null, deletedAt: null });
  await repo.put('workspace', workspace);
  return workspace;
}

/**
 * Places note references (never copies of the text, WORK-04) to the right of
 * what is already in the workspace, skipping notes that are already there.
 * Offsets are relative to the workspace label; `top` keeps new cards below it.
 */
export async function addNotesToWorkspace(repo: Repo, workspaceId: string, noteIds: string[], top = 52): Promise<number> {
  const existing = await repo.db.nodes.where('workspaceId').equals(workspaceId).toArray();
  const present = new Set(existing.filter((n) => n.kind === 'note').map((n) => n.refId));
  const fresh = noteIds.filter((id) => !present.has(id));
  const startX = existing.length ? Math.max(...existing.map((n) => n.x + n.width)) + 80 : 0;
  const columns = Math.ceil(Math.sqrt(fresh.length));
  const nodes = fresh.map((refId, i) =>
    draftEntity<WorkspaceNode>({
      workspaceId,
      kind: 'note',
      refId,
      text: '',
      url: null,
      sourceType: null,
      x: startX + (i % columns) * (NOTE_CARD.width + 40),
      y: top + Math.floor(i / columns) * (NOTE_CARD.height + 40),
      ...NOTE_CARD,
    }),
  );
  await repo.write(nodes.map((record) => ({ type: 'node', record })));
  return nodes.length;
}

export async function conceptFromNotes(repo: Repo, noteIds: string[], name: string, workspaceId: string | null = null): Promise<string> {
  const concept = await repo.createConcept({ name: name || '新しい構想', sourceNoteIds: noteIds, sourceWorkspaceId: workspaceId });
  return concept.id;
}
