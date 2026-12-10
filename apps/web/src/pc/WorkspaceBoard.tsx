import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  Background,
  BackgroundVariant,
  ConnectionMode,
  Controls,
  Handle,
  NodeResizer,
  Position,
  ReactFlow,
  ReactFlowProvider,
  applyEdgeChanges,
  applyNodeChanges,
  useReactFlow,
  type Connection,
  type Edge,
  type Node,
  type NodeProps,
  type Viewport,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { ArrowLeft, ExternalLink, Redo2, Undo2 } from 'lucide-react';
import { isSafeUrl, noteSummary, noteTitle } from '@shiori/core';
import type { Attachment, Note, SourceType, WorkspaceEdge, WorkspaceNode } from '@shiori/core';
import { describeStorageError, draftEntity } from '@shiori/storage';
import { AttachmentView, NotePicker } from '../app/components';
import { useAttachments, useBlobUrl, useNotes, useNotify, useRepo } from '../app/context';
import { previewKind } from '../app/files';
import { NOTE_CARD, conceptFromNotes } from '../app/workspaceOps';

type CardNode = Node<{ record: WorkspaceNode }, 'card'>;
type Rec = WorkspaceNode | WorkspaceEdge;
/** One undoable step: every record it touched, before and after. */
interface Snap {
  type: 'node' | 'edge';
  id: string;
  before: Rec | null;
  after: Rec | null;
}

interface BoardApi {
  notes: Map<string, Note>;
  byNote: Map<string, Attachment[]>;
  attachments: Map<string, Attachment>;
  setText(record: WorkspaceNode, text: string): void;
  resize(record: WorkspaceNode, box: { x: number; y: number; width: number; height: number }): void;
  open(noteId: string): void;
}
const BoardContext = createContext<BoardApi | null>(null);

const SOURCE_LABEL: Record<SourceType, string> = { web: 'Web', paper: '論文', news: 'ニュース', other: '資料' };

function NoteThumb({ attachments }: { attachments: Attachment[] | undefined }) {
  const image = attachments?.find((a) => previewKind(a.mime) === 'image');
  const url = useBlobUrl(image?.sha256);
  return url ? <img src={url} alt="" className="card-thumb" draggable={false} /> : null;
}

function Card({ data, selected }: NodeProps<CardNode>) {
  const api = useContext(BoardContext)!;
  const r = data.record;
  let content;
  if (r.kind === 'note') {
    const note = r.refId ? api.notes.get(r.refId) : undefined;
    const files = r.refId ? api.byNote.get(r.refId) : undefined;
    content = note ? (
      <>
        <NoteThumb attachments={files} />
        <strong className="card-title">
          {noteTitle(note, files)}
          {note.demo && <span className="badge">デモ</span>}
        </strong>
        <span className="card-summary">{noteSummary(note, files)}</span>
        <button type="button" className="link nodrag card-open" onClick={() => api.open(note.id)}>
          開く
        </button>
      </>
    ) : (
      <span className="muted small">元のメモはゴミ箱にあるか、削除されています。</span>
    );
  } else if (r.kind === 'text' || r.kind === 'question') {
    content = (
      <>
        {r.kind === 'question' && <span className="card-kind">疑問</span>}
        <textarea
          className="nodrag nowheel card-text"
          defaultValue={r.text}
          placeholder={r.kind === 'question' ? '問いを書く' : '自由に書く'}
          aria-label={r.kind === 'question' ? '疑問' : '自由記述'}
          onBlur={(e) => e.target.value !== r.text && api.setText(r, e.target.value)}
        />
      </>
    );
  } else if (r.kind === 'source') {
    content = (
      <>
        <span className="card-kind">{SOURCE_LABEL[r.sourceType ?? 'other']}・手動追加</span>
        <strong className="card-title">{r.text || '（題名なし）'}</strong>
        {r.url && isSafeUrl(r.url) && (
          <a className="nodrag small card-url" href={r.url} target="_blank" rel="noopener noreferrer nofollow">
            {r.url} <ExternalLink size={12} />
          </a>
        )}
      </>
    );
  } else {
    const attachment = r.refId ? api.attachments.get(r.refId) : undefined;
    content = attachment ? <AttachmentView attachment={attachment} compact /> : <span className="muted small">ファイルが見つかりません</span>;
  }
  return (
    <div className={`board-card card-${r.kind} ${selected ? 'selected' : ''}`}>
      <NodeResizer isVisible={selected} minWidth={140} minHeight={56} onResizeEnd={(_, box) => api.resize(r, box)} />
      <Handle type="target" position={Position.Left} />
      {content}
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

const nodeTypes = { card: Card };

interface SavedView {
  viewport: Viewport;
  selected: string[];
}

function Board({ workspaceId, saved }: { workspaceId: string; saved: SavedView | null }) {
  const repo = useRepo();
  const notify = useNotify();
  const navigate = useNavigate();
  const flow = useReactFlow();
  const wrapper = useRef<HTMLDivElement>(null);
  const workspace = useLiveQuery(() => repo.db.workspaces.get(workspaceId).then((w) => (w && !w.deletedAt ? w : null)), [repo, workspaceId]);
  const dbNodes = useLiveQuery(() => repo.db.nodes.where('workspaceId').equals(workspaceId).toArray(), [repo, workspaceId]);
  const dbEdges = useLiveQuery(() => repo.db.edges.where('workspaceId').equals(workspaceId).toArray(), [repo, workspaceId]);
  const notesList = useNotes();
  const { byNote, byId: attachments } = useAttachments();
  const notes = useMemo(() => new Map((notesList ?? []).map((n) => [n.id, n])), [notesList]);
  const [nodes, setNodes] = useState<CardNode[]>([]);
  const [edges, setEdges] = useState<Edge[]>([]);
  const [tool, setTool] = useState<'note' | 'source' | 'list' | null>(null);
  const [source, setSource] = useState({ type: 'web' as SourceType, title: '', url: '' });
  const undo = useRef<Snap[][]>([]);
  const redo = useRef<Snap[][]>([]);
  const [, setStackVersion] = useState(0);
  const initialSelection = useRef(new Set(saved?.selected ?? []));

  const nodeMap = useMemo(() => new Map((dbNodes ?? []).map((n) => [n.id, n])), [dbNodes]);
  const edgeMap = useMemo(() => new Map((dbEdges ?? []).map((e) => [e.id, e])), [dbEdges]);

  useEffect(() => {
    if (!dbNodes) return;
    setNodes((prev) => {
      const selected = new Set(prev.filter((n) => n.selected).map((n) => n.id));
      const first = !prev.length && initialSelection.current.size;
      return dbNodes.map((r) => ({
        id: r.id,
        type: 'card',
        position: { x: r.x, y: r.y },
        width: r.width,
        height: r.height,
        data: { record: r },
        selected: first ? initialSelection.current.has(r.id) : selected.has(r.id),
      }));
    });
  }, [dbNodes]);

  useEffect(() => {
    if (!dbEdges) return;
    setEdges((prev) => {
      const selected = new Set(prev.filter((e) => e.selected).map((e) => e.id));
      return dbEdges.map((r) => ({
        id: r.id,
        source: r.sourceNodeId,
        target: r.targetNodeId,
        selected: selected.has(r.id),
        className: r.relationId ? 'edge-promoted' : '',
        data: { record: r },
      }));
    });
  }, [dbEdges]);

  useEffect(() => {
    if (workspace === null) {
      // The board is gone (deleted elsewhere): fall back to the board list (WORK-01).
      void repo.updateSettings({ lastWorkspaceId: null });
      navigate('/workspaces', { replace: true });
    }
  }, [workspace, repo, navigate]);

  useEffect(() => {
    void repo.updateSettings({ lastWorkspaceId: workspaceId });
    void repo.db.workspaces.get(workspaceId).then((w) => {
      if (w && !w.deletedAt) return repo.put('workspace', { ...w, lastOpenedAt: new Date().toISOString() });
    });
  }, [repo, workspaceId]);

  const write = useCallback(
    (snaps: Snap[], side: 'before' | 'after') =>
      repo.write(snaps.map((s) => (s[side] ? { type: s.type, record: s[side]! } : { type: s.type, id: s.id, remove: true as const }))),
    [repo],
  );

  const commit = useCallback(
    async (snaps: Snap[]) => {
      if (!snaps.length) return;
      try {
        await write(snaps, 'after');
        undo.current.push(snaps);
        if (undo.current.length > 100) undo.current.shift();
        redo.current = [];
        setStackVersion((v) => v + 1);
      } catch (error) {
        notify(describeStorageError(error), 'error');
      }
    },
    [write, notify],
  );

  const step = useCallback(
    async (direction: 'undo' | 'redo') => {
      const from = direction === 'undo' ? undo.current : redo.current;
      const to = direction === 'undo' ? redo.current : undo.current;
      const snaps = from.pop();
      if (!snaps) return;
      await write(snaps, direction === 'undo' ? 'before' : 'after');
      to.push(snaps);
      setStackVersion((v) => v + 1);
    },
    [write],
  );

  const nodeSnap = (record: WorkspaceNode, after: WorkspaceNode | null): Snap => ({ type: 'node', id: record.id, before: nodeMap.get(record.id) ?? null, after });

  const api: BoardApi = {
    notes,
    byNote,
    attachments,
    setText: (record, text) => void commit([nodeSnap(record, { ...record, text })]),
    resize: (record, box) => void commit([nodeSnap(record, { ...record, x: box.x, y: box.y, width: Math.round(box.width), height: Math.round(box.height) })]),
    open: (noteId) => navigate(`/note/${noteId}`),
  };

  const center = () => {
    const rect = wrapper.current!.getBoundingClientRect();
    const p = flow.screenToFlowPosition({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
    return { x: p.x - 110 + (Math.random() - 0.5) * 40, y: p.y - 50 + (Math.random() - 0.5) * 40 };
  };

  const addNode = (fields: Partial<WorkspaceNode> & Pick<WorkspaceNode, 'kind'>, at = center()) => {
    const record = draftEntity<WorkspaceNode>({ workspaceId, refId: null, text: '', url: null, sourceType: null, width: 220, height: 110, ...at, ...fields });
    return commit([{ type: 'node', id: record.id, before: null, after: record }]);
  };

  const connectNodes = (sourceId: string, targetId: string) => {
    if (sourceId === targetId) return;
    const exists = [...edgeMap.values()].some((e) => (e.sourceNodeId === sourceId && e.targetNodeId === targetId) || (e.sourceNodeId === targetId && e.targetNodeId === sourceId));
    if (exists) return notify('すでに接続されています');
    const record = draftEntity<WorkspaceEdge>({ workspaceId, sourceNodeId: sourceId, targetNodeId: targetId, relationId: null, reason: '', origin: 'human' });
    return commit([{ type: 'edge', id: record.id, before: null, after: record }]);
  };

  const removeItems = (nodeIds: string[], edgeIds: string[]) => {
    const ids = new Set(nodeIds);
    const allEdges = new Set(edgeIds);
    for (const e of edgeMap.values()) if (ids.has(e.sourceNodeId) || ids.has(e.targetNodeId)) allEdges.add(e.id);
    // Only the cards leave the board; the notes themselves stay on the shelf (WORK-03).
    void commit([
      ...[...allEdges].filter((id) => edgeMap.has(id)).map((id): Snap => ({ type: 'edge', id, before: edgeMap.get(id)!, after: null })),
      ...nodeIds.filter((id) => nodeMap.has(id)).map((id): Snap => ({ type: 'node', id, before: nodeMap.get(id)!, after: null })),
    ]);
  };

  // The reason is shown on a line only while it is selected (WORK-03).
  const shownEdges = useMemo(() => edges.map((e) => (e.selected && edgeMap.get(e.id)?.reason ? { ...e, label: edgeMap.get(e.id)!.reason } : e)), [edges, edgeMap]);
  const selectedNodes = nodes.filter((n) => n.selected);
  const selectedEdges = edges.filter((e) => e.selected);
  const selectedEdge = selectedEdges.length === 1 ? edgeMap.get(selectedEdges[0].id) : undefined;

  const moveSelected = (dx: number, dy: number) => {
    void commit(selectedNodes.map((n) => nodeSnap(n.data.record, { ...nodeMap.get(n.id)!, x: n.position.x + dx, y: n.position.y + dy })));
  };

  const saveView = useRef<ReturnType<typeof setTimeout>>(undefined);
  const persistView = (patch: Partial<SavedView>) => {
    clearTimeout(saveView.current);
    saveView.current = setTimeout(async () => {
      const current = (await repo.getMeta<SavedView>(`view:${workspaceId}`)) ?? { viewport: { x: 0, y: 0, zoom: 1 }, selected: [] };
      await repo.setMeta(`view:${workspaceId}`, { ...current, ...patch });
    }, 300);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const target = e.target as HTMLElement;
    // Checkboxes in the card list pass the keys through so a selection made there can be moved.
    if (target.closest('textarea, select, [contenteditable], input:not([type=checkbox])')) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      void step(e.shiftKey ? 'redo' : 'undo');
    } else if (mod && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      void step('redo');
    } else if (selectedNodes.length && e.key.startsWith('Arrow')) {
      if (e.defaultPrevented) {
        // React Flow already moved the focused selection; save where it ended up.
        clearTimeout(keyMove.current);
        keyMove.current = setTimeout(() => {
          const moved = latestNodes.current.filter((n) => n.selected && nodeMap.has(n.id));
          void commit(moved.map((n) => nodeSnap(n.data.record, { ...nodeMap.get(n.id)!, x: n.position.x, y: n.position.y })));
        }, 350);
        return;
      }
      e.preventDefault();
      const d = e.shiftKey ? 50 : 10;
      moveSelected(e.key === 'ArrowLeft' ? -d : e.key === 'ArrowRight' ? d : 0, e.key === 'ArrowUp' ? -d : e.key === 'ArrowDown' ? d : 0);
    }
  };

  const latestNodes = useRef(nodes);
  latestNodes.current = nodes;
  const keyMove = useRef<ReturnType<typeof setTimeout>>(undefined);
  // Clicking the canvas does not move focus into the board, so listen on the window.
  const keyHandler = useRef(onKeyDown);
  keyHandler.current = onKeyDown;
  useEffect(() => {
    const listener = (e: KeyboardEvent) => keyHandler.current(e);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);

  const dropFiles = async (files: File[], at: { x: number; y: number }) => {
    try {
      for (const [i, file] of files.entries()) {
        const stored = await repo.storeBlob(file, file.name);
        const attachment = draftEntity<Attachment>({ id: stored.id, noteId: null, name: stored.name, mime: stored.mime, size: stored.size, sha256: stored.sha256 });
        await repo.put('attachment', attachment);
        await addNode({ kind: 'file', refId: attachment.id, width: 220, height: previewKind(stored.mime) === 'image' ? 200 : 90 }, { x: at.x + i * 30, y: at.y + i * 30 });
      }
    } catch (error) {
      notify(describeStorageError(error), 'error');
    }
  };

  const promote = async (edge: WorkspaceEdge) => {
    const a = nodeMap.get(edge.sourceNodeId);
    const b = nodeMap.get(edge.targetNodeId);
    if (a?.kind !== 'note' || b?.kind !== 'note' || !a.refId || !b.refId) return notify('シナプスへ反映できるのはメモ同士の接続だけです', 'error');
    try {
      const relation = await repo.connect(a.refId, b.refId, edge.reason);
      await repo.put('edge', { ...edge, relationId: relation.id });
      notify('全体シナプスへ反映しました');
    } catch (error) {
      notify(describeStorageError(error), 'error');
    }
  };

  const toShelf = async (record: WorkspaceNode) => {
    if (!record.text.trim()) return notify('空の記述は本棚に移せません', 'error');
    const note = await repo.createNote({ body: record.text });
    await commit([nodeSnap(record, { ...record, kind: 'note', refId: note.id, text: '', width: NOTE_CARD.width, height: NOTE_CARD.height })]);
    notify('本棚に独立したメモとして保存しました');
  };

  const cardLabel = (record: WorkspaceNode) => {
    if (record.kind === 'note') {
      const note = record.refId ? notes.get(record.refId) : undefined;
      return note ? `メモ: ${noteTitle(note, byNote.get(note.id))}` : 'メモ（見つかりません）';
    }
    if (record.kind === 'file') return `ファイル: ${attachments.get(record.refId ?? '')?.name ?? '不明'}`;
    const kind = record.kind === 'question' ? '疑問' : record.kind === 'source' ? '資料' : '自由記述';
    return `${kind}: ${record.text.trim() || '（空）'}`;
  };
  const select = (id: string, on: boolean) => setNodes((ns) => ns.map((n) => (n.id === id ? { ...n, selected: on } : n)));

  if (!workspace) return <p className="page muted">読み込み中…</p>;
  const single = selectedNodes.length === 1 ? nodeMap.get(selectedNodes[0].id) : undefined;
  const noteIds = [...nodeMap.values()].filter((n) => n.kind === 'note' && n.refId && notes.has(n.refId)).map((n) => n.refId!);

  return (
    <BoardContext.Provider value={api}>
      <div className="board board-enter">
        <header className="board-head">
          <Link to="/workspaces" className="icon-button" aria-label="作業場の一覧へ" title="作業場の一覧へ" onClick={() => void repo.updateSettings({ lastWorkspaceId: null })}>
            <ArrowLeft size={18} />
          </Link>
          <input className="board-name" defaultValue={workspace.name} key={workspace.rev} aria-label="作業場の名前" onBlur={(e) => e.target.value.trim() && e.target.value !== workspace.name && void repo.put('workspace', { ...workspace, name: e.target.value.trim() })} />
          <div className="row tools" role="toolbar" aria-label="作業場の道具">
            <button type="button" onClick={() => void addNode({ kind: 'text' })}>自由記述</button>
            <button type="button" onClick={() => void addNode({ kind: 'question' })}>疑問</button>
            <button type="button" onClick={() => setTool(tool === 'note' ? null : 'note')} aria-expanded={tool === 'note'}>メモ</button>
            <button type="button" onClick={() => setTool(tool === 'source' ? null : 'source')} aria-expanded={tool === 'source'}>資料</button>
            <button type="button" onClick={() => setTool(tool === 'list' ? null : 'list')} aria-expanded={tool === 'list'} title="カードを一覧から選ぶ（キーボード操作用）">
              一覧
            </button>
            <label className="button">
              ファイル
              <input type="file" multiple hidden onChange={(e) => void dropFiles(Array.from(e.target.files ?? []), center()).finally(() => (e.target.value = ''))} />
            </label>
            <span className="sep" />
            <button type="button" disabled={selectedNodes.length !== 2} onClick={() => void connectNodes(selectedNodes[0].id, selectedNodes[1].id)} title="選択した2枚を線で結ぶ">
              接続
            </button>
            <button type="button" disabled={!selectedNodes.length && !selectedEdges.length} onClick={() => removeItems(selectedNodes.map((n) => n.id), selectedEdges.map((e) => e.id))} title="ボードから外す（元のメモは残ります）">
              ボードから外す
            </button>
            <button type="button" className="icon-button" disabled={!undo.current.length} onClick={() => void step('undo')} aria-label="元に戻す（Ctrl+Z）" title="元に戻す（Ctrl+Z）">
              <Undo2 size={16} />
            </button>
            <button type="button" className="icon-button" disabled={!redo.current.length} onClick={() => void step('redo')} aria-label="やり直す（Ctrl+Y）" title="やり直す（Ctrl+Y）">
              <Redo2 size={16} />
            </button>
            <span className="sep" />
            <button type="button" disabled={!noteIds.length} onClick={() => void conceptFromNotes(repo, noteIds, workspace.name, workspaceId).then((id) => navigate(`/concepts/${id}`))}>
              構想を作成
            </button>
          </div>
        </header>

        {tool === 'note' && (
          <div className="board-tool">
            <NotePicker
              exclude={noteIds}
              label="ボードに置くメモを検索"
              onPick={(note) => {
                void addNode({ kind: 'note', refId: note.id, ...NOTE_CARD });
                setTool(null);
              }}
            />
          </div>
        )}
        {tool === 'list' && (
          // Keyboard and screen-reader route to the canvas (UI_UX 08): select here, then connect, remove or move with the arrow keys.
          <fieldset className="board-tool board-list">
            <legend className="small">カード{nodes.length}枚。選んでから「接続」「ボードから外す」、または矢印キーで移動（Shiftで大きく）。</legend>
            <ul className="plain">
              {nodes.map((n) => (
                <li key={n.id}>
                  <label className="check">
                    <input type="checkbox" checked={!!n.selected} onChange={(e) => select(n.id, e.target.checked)} />
                    {cardLabel(n.data.record)}
                  </label>
                </li>
              ))}
            </ul>
            {!nodes.length && <p className="muted small">カードはまだありません。</p>}
          </fieldset>
        )}
        {tool === 'source' && (
          <form
            className="board-tool source-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (source.url && !isSafeUrl(source.url)) return notify('URLは http:// または https:// で始まるものだけ登録できます', 'error');
              void addNode({ kind: 'source', sourceType: source.type, text: source.title.trim(), url: source.url.trim() || null, height: 100 });
              setSource({ type: 'web', title: '', url: '' });
              setTool(null);
            }}
          >
            <select value={source.type} onChange={(e) => setSource({ ...source, type: e.target.value as SourceType })} aria-label="資料の種類">
              <option value="web">Web</option>
              <option value="paper">論文</option>
              <option value="news">ニュース</option>
              <option value="other">その他</option>
            </select>
            <input value={source.title} onChange={(e) => setSource({ ...source, title: e.target.value })} placeholder="題名・出典（実在する資料のみ）" aria-label="題名" required />
            <input value={source.url} onChange={(e) => setSource({ ...source, url: e.target.value })} placeholder="https://（任意。内容は取得しません）" aria-label="URL" />
            <button type="submit" className="primary">置く</button>
          </form>
        )}

        <div
          className="board-canvas"
          ref={wrapper}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            if (e.dataTransfer.files.length) void dropFiles(Array.from(e.dataTransfer.files), flow.screenToFlowPosition({ x: e.clientX, y: e.clientY }));
          }}
        >
          <ReactFlow<CardNode>
            nodes={nodes}
            edges={shownEdges}
            nodeTypes={nodeTypes}
            defaultViewport={saved?.viewport ?? { x: 40, y: 40, zoom: 1 }}
            fitView={!saved && (dbNodes?.length ?? 0) > 0}
            minZoom={0.1}
            maxZoom={3}
            connectionMode={ConnectionMode.Loose}
            deleteKeyCode={['Delete', 'Backspace']}
            multiSelectionKeyCode={['Shift', 'Meta', 'Control']}
            onNodesChange={(changes) => setNodes((n) => applyNodeChanges(changes, n))}
            onEdgesChange={(changes) => setEdges((e) => applyEdgeChanges(changes, e))}
            onNodeDragStop={(_, __, dragged) => void commit(dragged.map((n) => nodeSnap(n.data.record, { ...nodeMap.get(n.id)!, x: n.position.x, y: n.position.y })))}
            onConnect={(c: Connection) => void connectNodes(c.source, c.target)}
            onDelete={({ nodes: ns, edges: es }) => removeItems(ns.map((n) => n.id), es.map((e) => e.id))}
            onMoveEnd={(_, viewport) => persistView({ viewport })}
            onSelectionChange={({ nodes: ns }) => persistView({ selected: ns.map((n) => n.id) })}
            proOptions={{ hideAttribution: true }}
          >
            <Background variant={BackgroundVariant.Dots} gap={24} size={1} />
            <Controls showInteractive={false} />
          </ReactFlow>
          {!dbNodes?.length && (
            <p className="board-empty muted">
              上の道具でカードを置くか、ファイルをここへドロップしてください。カードの右端の点から別のカードへドラッグすると線で結べます。
            </p>
          )}
        </div>

        {(selectedEdge || single?.kind === 'text' || single?.kind === 'question') && (
          <aside className="board-side">
            {selectedEdge && (
              <>
                <h2>接続</h2>
                <label className="field">
                  <span className="field-label">理由（任意）</span>
                  <textarea key={selectedEdge.rev} defaultValue={selectedEdge.reason} rows={3} onBlur={(e) => e.target.value !== selectedEdge.reason && void commit([{ type: 'edge', id: selectedEdge.id, before: selectedEdge, after: { ...selectedEdge, reason: e.target.value } }])} />
                </label>
                {selectedEdge.relationId ? (
                  <p className="muted small">全体シナプスに反映済み</p>
                ) : (
                  <button type="button" onClick={() => void promote(selectedEdge)}>
                    全体シナプスへ反映
                  </button>
                )}
                <button type="button" onClick={() => removeItems([], [selectedEdge.id])}>
                  線を外す
                </button>
              </>
            )}
            {single && (single.kind === 'text' || single.kind === 'question') && (
              <>
                <h2>{single.kind === 'question' ? '疑問' : '自由記述'}</h2>
                <button type="button" onClick={() => void toShelf(single)}>
                  本棚に独立したメモとして保存
                </button>
              </>
            )}
          </aside>
        )}
      </div>
    </BoardContext.Provider>
  );
}

export function WorkspaceBoard() {
  const { id = '' } = useParams();
  const repo = useRepo();
  const [saved, setSaved] = useState<SavedView | null | undefined>(undefined);
  useEffect(() => {
    setSaved(undefined);
    void repo.getMeta<SavedView>(`view:${id}`).then((v) => setSaved(v ?? null));
  }, [repo, id]);
  if (saved === undefined) return null;
  return (
    <ReactFlowProvider key={id}>
      <Board workspaceId={id} saved={saved} />
    </ReactFlowProvider>
  );
}
