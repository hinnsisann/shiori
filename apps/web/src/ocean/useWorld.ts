import { useEffect, useMemo, useRef } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { SpatialGrid, placeMissing, workspaceAnchor, workspaceNodeRect } from '@shiori/core';
import type { AiCandidate, Attachment, Bookmark, Concept, NodeVariant, Note, Placement, Point, Rect, Relation, Workspace, WorkspaceEdge, WorkspaceNode } from '@shiori/core';
import { useNotify, useRepo } from '../app/context';

export type ItemKind = 'memory' | 'concept' | 'workspace' | 'card';

/** Anything drawn in the world, with its current world rectangle. */
export interface Item extends Rect {
  kind: ItemKind;
  targetId: string;
  variant: NodeVariant | 'card';
  workspaceId?: string;
}

export interface World {
  ready: boolean;
  notes: Map<string, Note>;
  attachments: Map<string, Attachment[]>;
  placements: Map<string, Placement>;
  relations: Relation[];
  concepts: Map<string, Concept>;
  workspaces: Map<string, Workspace>;
  cards: Map<string, WorkspaceNode>;
  edges: WorkspaceEdge[];
  bookmarks: Map<string, Bookmark>;
  candidates: AiCandidate[];
  items: Map<string, Item>;
  grid: SpatialGrid<Item>;
  /** Accepted and manual connections per note (SYN-H03: never called importance). */
  degree: Map<string, number>;
  home: Point | null;
}

export const itemId = (kind: ItemKind, id: string) => `${kind === 'card' ? 'node' : kind}:${id}`;

export function useWorld(): World {
  const repo = useRepo();
  const notify = useNotify();
  const notes = useLiveQuery(() => repo.db.notes.toArray(), [repo]);
  const attachmentList = useLiveQuery(() => repo.db.attachments.toArray(), [repo]);
  const placementList = useLiveQuery(() => repo.db.placements.toArray(), [repo]);
  const relationList = useLiveQuery(() => repo.db.relations.toArray(), [repo]);
  const conceptList = useLiveQuery(() => repo.db.concepts.toArray(), [repo]);
  const workspaceList = useLiveQuery(() => repo.db.workspaces.toArray(), [repo]);
  const cardList = useLiveQuery(() => repo.db.nodes.toArray(), [repo]);
  const edgeList = useLiveQuery(() => repo.db.edges.toArray(), [repo]);
  const bookmarkList = useLiveQuery(() => repo.db.bookmarks.toArray(), [repo]);
  const candidateList = useLiveQuery(() => repo.db.candidates.where('status').equals('candidate').toArray(), [repo]);
  const home = useLiveQuery(() => repo.getMeta<Point>('home'), [repo]);
  const ready = !!(notes && attachmentList && placementList && relationList && conceptList && workspaceList && cardList && edgeList && bookmarkList && candidateList);

  const base = useMemo(() => {
    const live = (notes ?? []).filter((n) => !n.deletedAt);
    const attachments = new Map<string, Attachment[]>();
    for (const a of attachmentList ?? []) if (a.noteId) attachments.set(a.noteId, [...(attachments.get(a.noteId) ?? []), a]);
    const cardsByWorkspace = new Map<string, WorkspaceNode[]>();
    for (const c of cardList ?? []) cardsByWorkspace.set(c.workspaceId, [...(cardsByWorkspace.get(c.workspaceId) ?? []), c]);
    return {
      live,
      notes: new Map(live.map((n) => [n.id, n])),
      attachments,
      relations: (relationList ?? []).filter((r) => r.status !== 'removed'),
      concepts: new Map((conceptList ?? []).filter((c) => !c.deletedAt).map((c) => [c.id, c])),
      workspaces: new Map((workspaceList ?? []).filter((w) => !w.deletedAt).map((w) => [w.id, w])),
      cardsByWorkspace,
    };
  }, [notes, attachmentList, relationList, conceptList, workspaceList, cardList]);

  // Gives a lasting position to anything that has none (migration, sync, phone). Existing ones never move.
  const placing = useRef(false);
  useEffect(() => {
    if (!ready || placing.current) return;
    const existing = placementList!;
    const added = placeMissing(
      existing,
      { notes: base.live, attachmentsByNote: base.attachments, relations: base.relations, concepts: [...base.concepts.values()], workspaces: [...base.workspaces.values()], nodesByWorkspace: base.cardsByWorkspace },
      new Date().toISOString(),
      existing.length ? (home ?? { x: 0, y: 0 }) : undefined,
    );
    if (!added.length) return;
    placing.current = true;
    // Only positions still missing are written: one placed by a user action meanwhile wins.
    void repo.db
      .transaction('rw', repo.db.placements, async () => {
        const present = await repo.db.placements.bulkGet(added.map((p) => p.id));
        await repo.db.placements.bulkAdd(added.filter((_, i) => !present[i]));
      })
      .catch((e: unknown) => notify(`配置を保存できませんでした（${e instanceof Error ? e.message : String(e)}）`, 'error'))
      .finally(() => (placing.current = false));
  }, [ready, base, placementList, home, repo, notify]);

  return useMemo(() => {
    const placements = new Map((placementList ?? []).map((p) => [p.id, p]));
    const items = new Map<string, Item>();
    for (const p of placements.values()) {
      if (p.targetType === 'memory' && !base.notes.has(p.targetId)) continue;
      if (p.targetType === 'concept' && !base.concepts.has(p.targetId)) continue;
      if (p.targetType === 'workspace' && !base.workspaces.has(p.targetId)) continue;
      items.set(p.id, { id: p.id, x: p.x, y: p.y, w: p.w, h: p.h, kind: p.targetType, targetId: p.targetId, variant: p.variant });
      if (p.targetType !== 'workspace') continue;
      for (const card of base.cardsByWorkspace.get(p.targetId) ?? []) {
        // A card that points at a trashed note is not drawn; the note is still in the trash.
        if (card.kind === 'note' && !base.notes.has(card.refId ?? '')) continue;
        items.set(itemId('card', card.id), { ...workspaceNodeRect(workspaceAnchor(p), card), kind: 'card', targetId: card.id, variant: 'card', workspaceId: p.targetId });
      }
    }
    const degree = new Map<string, number>();
    for (const r of base.relations) {
      degree.set(r.sourceNoteId, (degree.get(r.sourceNoteId) ?? 0) + 1);
      degree.set(r.targetNoteId, (degree.get(r.targetNoteId) ?? 0) + 1);
    }
    return {
      ready: ready && base.live.every((n) => placements.has(`memory:${n.id}`)),
      notes: base.notes,
      attachments: base.attachments,
      placements,
      relations: base.relations,
      concepts: base.concepts,
      workspaces: base.workspaces,
      cards: new Map((cardList ?? []).map((c) => [c.id, c])),
      edges: edgeList ?? [],
      bookmarks: new Map((bookmarkList ?? []).map((b) => [b.targetId, b])),
      candidates: candidateList ?? [],
      items,
      grid: new SpatialGrid(items.values()),
      degree,
      home: home ?? null,
    };
  }, [ready, base, placementList, cardList, edgeList, bookmarkList, candidateList, home]);
}
