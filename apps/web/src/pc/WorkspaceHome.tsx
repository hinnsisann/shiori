import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { formatDate } from '@shiori/core';
import type { WorkspaceEdge, WorkspaceNode } from '@shiori/core';
import { useNotify, useRepo } from '../app/context';
import { createWorkspace } from '../app/workspaceOps';

const PREVIEW = { width: 280, height: 168, pad: 10 };

/** Scaled-down drawing of the board's actual layout (WORK-01). */
function Preview({ nodes, edges }: { nodes: WorkspaceNode[]; edges: WorkspaceEdge[] }) {
  if (!nodes.length) {
    return (
      <svg viewBox={`0 0 ${PREVIEW.width} ${PREVIEW.height}`} className="board-preview" aria-hidden="true">
        <text x="50%" y="50%" textAnchor="middle" className="preview-empty">
          空のボード
        </text>
      </svg>
    );
  }
  const minX = Math.min(...nodes.map((n) => n.x));
  const minY = Math.min(...nodes.map((n) => n.y));
  const maxX = Math.max(...nodes.map((n) => n.x + n.width));
  const maxY = Math.max(...nodes.map((n) => n.y + n.height));
  const scale = Math.min((PREVIEW.width - PREVIEW.pad * 2) / (maxX - minX || 1), (PREVIEW.height - PREVIEW.pad * 2) / (maxY - minY || 1), 0.5);
  const px = (x: number) => PREVIEW.pad + (x - minX) * scale;
  const py = (y: number) => PREVIEW.pad + (y - minY) * scale;
  const byId = new Map(nodes.map((n) => [n.id, n]));
  return (
    <svg viewBox={`0 0 ${PREVIEW.width} ${PREVIEW.height}`} className="board-preview" aria-hidden="true">
      {edges.map((e) => {
        const a = byId.get(e.sourceNodeId);
        const b = byId.get(e.targetNodeId);
        if (!a || !b) return null;
        return <line key={e.id} x1={px(a.x + a.width)} y1={py(a.y + a.height / 2)} x2={px(b.x)} y2={py(b.y + b.height / 2)} className="preview-edge" />;
      })}
      {nodes.map((n) => (
        <rect key={n.id} x={px(n.x)} y={py(n.y)} width={Math.max(2, n.width * scale)} height={Math.max(2, n.height * scale)} className={`preview-node preview-${n.kind}`} />
      ))}
    </svg>
  );
}

export function WorkspaceHome() {
  const repo = useRepo();
  const notify = useNotify();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [entering, setEntering] = useState<string | null>(null);
  const all = useLiveQuery(() => repo.db.workspaces.toArray(), [repo]);
  const boards = all?.filter((w) => !w.deletedAt);
  const deleted = all?.filter((w) => w.deletedAt) ?? [];
  const nodes = useLiveQuery(() => repo.db.nodes.toArray(), [repo]);
  const edges = useLiveQuery(() => repo.db.edges.toArray(), [repo]);
  const grouped = useMemo(() => {
    const map = new Map<string, { nodes: WorkspaceNode[]; edges: WorkspaceEdge[] }>();
    const get = (id: string) => map.get(id) ?? map.set(id, { nodes: [], edges: [] }).get(id)!;
    for (const n of nodes ?? []) get(n.workspaceId).nodes.push(n);
    for (const e of edges ?? []) get(e.workspaceId).edges.push(e);
    return map;
  }, [nodes, edges]);
  const sorted = [...(boards ?? [])].sort((a, b) => ((b.lastOpenedAt ?? b.createdAt) > (a.lastOpenedAt ?? a.createdAt) ? 1 : -1));

  const open = (id: string) => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return navigate(`/workspaces/${id}`);
    setEntering(id);
    setTimeout(() => navigate(`/workspaces/${id}`), 180);
  };

  return (
    <div className="page workspace-home">
      <h1>作業場</h1>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          void createWorkspace(repo, name).then((w) => {
            setName('');
            open(w.id);
          });
        }}
      >
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="新しい作業場の名前" aria-label="新しい作業場の名前" />
        <button type="submit" className="primary">
          作成
        </button>
      </form>
      <ul className="board-grid">
        {sorted.map((b) => {
          const g = grouped.get(b.id) ?? { nodes: [], edges: [] };
          return (
            <li key={b.id} className={entering === b.id ? 'entering' : ''}>
              <button type="button" className="board-tile" onClick={() => open(b.id)}>
                <Preview nodes={g.nodes} edges={g.edges} />
                <strong>{b.name}</strong>
                <span className="muted small">
                  カード{g.nodes.length}・線{g.edges.length}・{b.lastOpenedAt ? `最終 ${formatDate(b.lastOpenedAt)}` : '未使用'}
                </span>
              </button>
              <button
                type="button"
                className="link small"
                onClick={() => {
                  if (!window.confirm(`作業場「${b.name}」を削除しますか？（ボード上のメモ自体は本棚に残ります）`)) return;
                  void repo.put('workspace', { ...b, deletedAt: new Date().toISOString() }).then(() => notify('作業場を削除しました（下の「削除した作業場」から戻せます）'));
                }}
              >
                削除
              </button>
            </li>
          );
        })}
      </ul>
      {boards && !boards.length && <p className="muted">作業場はまだありません。名前を入れて作成するか、メモの詳細から「作業場に追加」できます。</p>}
      {!!deleted.length && (
        <details className="deleted-boards">
          <summary className="small">削除した作業場（{deleted.length}）</summary>
          <ul className="plain">
            {deleted.map((b) => (
              <li key={b.id}>
                {b.name}{' '}
                <button type="button" className="link small" onClick={() => void repo.put('workspace', { ...b, deletedAt: null }).then(() => notify(`「${b.name}」を戻しました`))}>
                  戻す
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
