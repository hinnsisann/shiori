import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { ThumbsDown, ThumbsUp, X } from 'lucide-react';
import { RELATION_TYPES, formatDate, noteSummary, noteTitle } from '@shiori/core';
import type { Note, Relation, RelationType } from '@shiori/core';
import { describeStorageError } from '@shiori/storage';
import { NotePicker } from '../app/components';
import { useAttachments, useCategories, useNotes, useNotify, useRepo } from '../app/context';
import { WorkspaceAdder } from '../app/WorkspaceAdder';
import { conceptFromNotes } from '../app/workspaceOps';
import { layoutNetwork } from './synapseLayout';

const TYPE_LABEL: Record<RelationType, string> = {
  related: '関連',
  similar: '類似',
  basis: '根底',
  complement: '補完',
  transfer: '転用',
  contrast: '対照',
  development: '発展',
  context: '文脈',
};

interface Transform {
  x: number;
  y: number;
  k: number;
}

function RelationRow({ relation, other, onSelect }: { relation: Relation; other: Note | undefined; onSelect(id: string): void }) {
  const repo = useRepo();
  const { byNote } = useAttachments();
  if (!other) return null;
  const rate = (value: -1 | 1) => void repo.rate(relation.id, relation.rating === value ? 0 : value);
  return (
    <li className={`relation-row ${relation.status === 'removed' ? 'removed' : ''}`}>
      <button type="button" className="link" onClick={() => onSelect(other.id)}>
        {noteTitle(other, byNote.get(other.id))}
      </button>
      <span className="muted small">
        {TYPE_LABEL[relation.type]} ・ {relation.origin === 'human' ? '手動' : relation.origin === 'demo' ? 'デモ' : 'AI'}
      </span>
      <textarea key={relation.rev} defaultValue={relation.reason} rows={2} placeholder="理由（任意）" aria-label="接続の理由" onBlur={(e) => e.target.value !== relation.reason && void repo.put('relation', { ...relation, reason: e.target.value })} />
      <div className="row small">
        <button type="button" className={`icon-button ${relation.rating === 1 ? 'active' : ''}`} aria-pressed={relation.rating === 1} onClick={() => rate(1)} title="高評価（もう一度押すと取消）" aria-label="高評価">
          <ThumbsUp size={14} />
        </button>
        <button type="button" className={`icon-button ${relation.rating === -1 ? 'active' : ''}`} aria-pressed={relation.rating === -1} onClick={() => rate(-1)} title="低評価（通常表示から外れます。取消可）" aria-label="低評価">
          <ThumbsDown size={14} />
        </button>
        {relation.status === 'active' ? (
          <button
            type="button"
            className="link"
            onClick={() => (relation.origin !== 'human' || window.confirm('この手動接続を切断しますか？（履歴は残り、あとで復元できます）')) && void repo.put('relation', { ...relation, status: 'removed' })}
          >
            切断
          </button>
        ) : (
          <button type="button" className="link" onClick={() => void repo.put('relation', { ...relation, status: 'active' })}>
            復元
          </button>
        )}
      </div>
    </li>
  );
}

export function Synapse() {
  const repo = useRepo();
  const notify = useNotify();
  const navigate = useNavigate();
  const notes = useNotes();
  const { byNote } = useAttachments();
  const categories = useCategories();
  const relations = useLiveQuery(() => repo.db.relations.toArray(), [repo]);
  const layout = useLiveQuery(() => repo.db.layout.toArray(), [repo]);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [transform, setTransform] = useState<Transform | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [hover, setHover] = useState<string | null>(null);
  const [showLow, setShowLow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [connect, setConnect] = useState({ reason: '', type: 'related' as RelationType });
  const drag = useRef<{ x: number; y: number; start: Transform; moved: boolean } | null>(null);

  const byId = useMemo(() => new Map((notes ?? []).map((n) => [n.id, n])), [notes]);
  const positions = useMemo(() => new Map((layout ?? []).map((p) => [p.noteId, { x: p.x, y: p.y }])), [layout]);
  const active = useMemo(() => (relations ?? []).filter((r) => r.status === 'active' && byId.has(r.sourceNoteId) && byId.has(r.targetNoteId)), [relations, byId]);
  const visibleLinks = useMemo(() => active.filter((r) => showLow || r.rating !== -1), [active, showLow]);
  const degree = useMemo(() => {
    const d = new Map<string, number>();
    for (const r of active) {
      if (r.rating === -1) continue;
      d.set(r.sourceNoteId, (d.get(r.sourceNoteId) ?? 0) + 1);
      d.set(r.targetNoteId, (d.get(r.targetNoteId) ?? 0) + 1);
    }
    return d;
  }, [active]);
  // 4.5px for an unconnected note, growing with connections up to 11px (UI_UX 09: 4–6 normal, 8–12 central).
  const radius = useCallback((id: string) => Math.min(11, 4.5 + Math.sqrt(degree.get(id) ?? 0) * 1.8), [degree]);

  const runLayout = useCallback(
    async (all: boolean) => {
      if (!notes) return;
      setBusy(true);
      await new Promise((r) => setTimeout(r, 20));
      const result = layoutNetwork(
        notes.map((n) => n.id),
        active.map((r) => [r.sourceNoteId, r.targetNoteId]),
        (id) => byId.get(id)?.categoryIds[0] ?? '',
        all ? new Map() : positions,
      );
      const changed = [...result].filter(([id]) => all || !positions.has(id)).map(([noteId, p]) => ({ noteId, x: p.x, y: p.y }));
      await repo.db.layout.bulkPut(changed);
      setBusy(false);
    },
    [notes, active, byId, positions, repo],
  );

  // Place only new notes; existing positions stay put.
  useEffect(() => {
    if (!notes || !layout || busy) return;
    if (notes.some((n) => !positions.has(n.id))) void runLayout(false);
  }, [notes, layout, positions, busy, runLayout]);

  useEffect(() => {
    const el = canvas.current!.parentElement!;
    const observer = new ResizeObserver(([e]) => setSize({ width: e.contentRect.width, height: e.contentRect.height }));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const fit = useCallback(() => {
    if (!positions.size || !size.width) return;
    const xs = [...positions.values()].map((p) => p.x);
    const ys = [...positions.values()].map((p) => p.y);
    const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const k = Math.min(3, Math.min(size.width / (maxX - minX + 80), size.height / (maxY - minY + 80)));
    setTransform({ k, x: size.width / 2 - ((minX + maxX) / 2) * k, y: size.height / 2 - ((minY + maxY) / 2) * k });
  }, [positions, size]);

  useEffect(() => {
    if (!transform && positions.size && size.width) fit();
  }, [transform, positions, size, fit]);

  // Draw
  useEffect(() => {
    const el = canvas.current;
    if (!el || !transform || !size.width) return;
    const ratio = window.devicePixelRatio || 1;
    el.width = size.width * ratio;
    el.height = size.height * ratio;
    const ctx = el.getContext('2d')!;
    const style = getComputedStyle(el);
    const color = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, size.width, size.height);
    ctx.translate(transform.x, transform.y);
    ctx.scale(transform.k, transform.k);
    const sel = new Set(selected);
    for (const r of visibleLinks) {
      const a = positions.get(r.sourceNoteId);
      const b = positions.get(r.targetNoteId);
      if (!a || !b) continue;
      const focus = sel.has(r.sourceNoteId) || sel.has(r.targetNoteId);
      ctx.strokeStyle = focus ? color('--accent', '#555') : color('--line-strong', '#aaa');
      ctx.globalAlpha = r.rating === -1 ? 0.35 : focus ? 0.9 : 0.55;
      ctx.lineWidth = (r.rating === 1 ? 1.6 : 0.9) / transform.k;
      ctx.setLineDash(r.origin === 'human' ? [] : [4 / transform.k, 3 / transform.k]);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
    const neutral = color('--node', '#8a8a80');
    for (const n of notes ?? []) {
      const p = positions.get(n.id);
      if (!p) continue;
      ctx.fillStyle = categories.get(n.categoryIds[0] ?? '')?.color ?? neutral;
      ctx.beginPath();
      ctx.arc(p.x, p.y, radius(n.id), 0, Math.PI * 2);
      ctx.fill();
      if (sel.has(n.id) || hover === n.id) {
        ctx.strokeStyle = color('--accent', '#333');
        ctx.lineWidth = 2 / transform.k;
        ctx.stroke();
      }
    }
    ctx.fillStyle = color('--fg', '#333');
    ctx.font = `${12 / transform.k}px system-ui, sans-serif`;
    const showAll = transform.k > 1.6;
    for (const n of notes ?? []) {
      if (!showAll && !sel.has(n.id) && hover !== n.id) continue;
      const p = positions.get(n.id);
      if (!p) continue;
      const sx = p.x * transform.k + transform.x;
      const sy = p.y * transform.k + transform.y;
      if (sx < -100 || sy < -20 || sx > size.width + 20 || sy > size.height + 20) continue;
      ctx.fillText(noteTitle(n, byNote.get(n.id)).slice(0, 24), p.x + radius(n.id) + 3 / transform.k, p.y + 4 / transform.k);
    }
  }, [transform, size, notes, positions, visibleLinks, selected, hover, categories, byNote, radius]);

  const hit = (clientX: number, clientY: number): string | null => {
    if (!transform) return null;
    const rect = canvas.current!.getBoundingClientRect();
    const wx = (clientX - rect.left - transform.x) / transform.k;
    const wy = (clientY - rect.top - transform.y) / transform.k;
    let best: string | null = null;
    let bestDistance = Infinity;
    for (const [id, p] of positions) {
      if (!byId.has(id)) continue;
      const d = Math.hypot(p.x - wx, p.y - wy);
      if (d < radius(id) + 4 / transform.k && d < bestDistance) {
        best = id;
        bestDistance = d;
      }
    }
    return best;
  };

  useEffect(() => {
    const el = canvas.current!;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const cx = e.clientX - rect.left;
      const cy = e.clientY - rect.top;
      setTransform((t) => {
        if (!t) return t;
        const k = Math.min(8, Math.max(0.05, t.k * Math.exp(-e.deltaY * 0.0015)));
        return { k, x: cx - ((cx - t.x) * k) / t.k, y: cy - ((cy - t.y) * k) / t.k };
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const focusOn = (id: string, add = false) => {
    setSelected((s) => (add ? [...s.filter((x) => x !== id), id] : [id]));
    const p = positions.get(id);
    if (p && transform) setTransform({ ...transform, x: size.width / 2 - p.x * transform.k, y: size.height / 2 - p.y * transform.k });
  };

  const selectedNotes = selected.map((id) => byId.get(id)).filter((n): n is Note => !!n);
  const single = selectedNotes.length === 1 ? selectedNotes[0] : null;
  const singleRelations = single ? (relations ?? []).filter((r) => r.sourceNoteId === single.id || r.targetNoteId === single.id) : [];

  return (
    <div className="synapse">
      <div className="synapse-canvas">
        <canvas
          ref={canvas}
          style={{ width: size.width, height: size.height }}
          aria-label="全メモのネットワーク。右のパネルからもメモを選べます"
          onPointerDown={(e) => {
            if (!transform) return;
            drag.current = { x: e.clientX, y: e.clientY, start: transform, moved: false };
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            const d = drag.current;
            if (d && e.buttons) {
              if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 3) d.moved = true;
              setTransform({ ...d.start, x: d.start.x + e.clientX - d.x, y: d.start.y + e.clientY - d.y });
            } else {
              setHover(hit(e.clientX, e.clientY));
            }
          }}
          onPointerUp={(e) => {
            const d = drag.current;
            drag.current = null;
            if (d?.moved) return;
            const id = hit(e.clientX, e.clientY);
            if (!id) return setSelected([]);
            setSelected((s) => (e.shiftKey || e.ctrlKey || e.metaKey ? (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]) : [id]));
          }}
          onDoubleClick={(e) => {
            const id = hit(e.clientX, e.clientY);
            if (id) navigate(`/note/${id}`);
          }}
        />
        <div className="synapse-tools row">
          <button type="button" onClick={fit}>
            全体
          </button>
          <button type="button" disabled={busy} onClick={() => window.confirm('すべての点を配置し直します。よろしいですか？') && void runLayout(true)}>
            再配置
          </button>
          <label className="check small">
            <input type="checkbox" checked={showLow} onChange={(e) => setShowLow(e.target.checked)} /> 低評価の接続も表示
          </label>
          {busy && <span className="muted small">配置を計算中…</span>}
        </div>
        <p className="synapse-legend muted small">
          点＝メモ（{notes?.length ?? 0}）・線＝接続（{visibleLinks.length}）・実線は手動、破線はデモ。点の大きさは接続数による暫定の目安です（AIの重要度ではありません）。Shift+クリックで複数選択、ダブルクリックで開く。
        </p>
      </div>

      <aside className="synapse-side">
        <h1>シナプス</h1>
        <p className="muted small">AIによる接続候補の生成はV1では未実装です。接続はすべて手動で作成・評価します。</p>
        <NotePicker label="メモを探して選択に追加" exclude={selected} onPick={(n) => focusOn(n.id, true)} />

        {!!selectedNotes.length && (
          <ul className="chips selection">
            {selectedNotes.map((n) => (
              <li key={n.id} className="chip on">
                {noteTitle(n, byNote.get(n.id))}
                <button type="button" className="icon-button" onClick={() => setSelected((s) => s.filter((x) => x !== n.id))} aria-label="選択から外す">
                  <X size={12} />
                </button>
              </li>
            ))}
          </ul>
        )}

        {single && (
          <section className="section">
            <h2>{noteTitle(single, byNote.get(single.id))}</h2>
            <p className="small">{noteSummary(single, byNote.get(single.id))}</p>
            <p className="muted small">{formatDate(single.createdAt)}</p>
            <button type="button" onClick={() => navigate(`/note/${single.id}`)}>
              詳細を開く
            </button>
            <h3>接続（{singleRelations.filter((r) => r.status === 'active').length}）</h3>
            <ul className="plain">
              {singleRelations.map((r) => (
                <RelationRow key={r.id} relation={r} other={byId.get(r.sourceNoteId === single.id ? r.targetNoteId : r.sourceNoteId)} onSelect={focusOn} />
              ))}
            </ul>
          </section>
        )}

        {selectedNotes.length === 2 && (
          <section className="section">
            <h2>2つのメモを接続</h2>
            <select value={connect.type} onChange={(e) => setConnect({ ...connect, type: e.target.value as RelationType })} aria-label="接続の種類">
              {RELATION_TYPES.map((t) => (
                <option key={t} value={t}>
                  {TYPE_LABEL[t]}
                </option>
              ))}
            </select>
            <textarea value={connect.reason} onChange={(e) => setConnect({ ...connect, reason: e.target.value })} rows={2} placeholder="理由（任意）" aria-label="接続の理由" />
            <button
              type="button"
              className="primary"
              onClick={() =>
                void repo
                  .connect(selectedNotes[0].id, selectedNotes[1].id, connect.reason, connect.type)
                  .then(() => {
                    notify('接続しました');
                    setConnect({ reason: '', type: 'related' });
                  })
                  .catch((e) => notify(describeStorageError(e), 'error'))
              }
            >
              接続する
            </button>
          </section>
        )}

        {!!selectedNotes.length && (
          <section className="section">
            <h2>選んだ{selectedNotes.length}件を使う</h2>
            <WorkspaceAdder noteIds={selected} />
            <button type="button" onClick={() => void conceptFromNotes(repo, selected, noteTitle(selectedNotes[0], byNote.get(selectedNotes[0].id))).then((id) => navigate(`/concepts/${id}`))}>
              構想を作成
            </button>
          </section>
        )}
        {!!visibleLinks.length && (
          // Text route to every connection for people who cannot use the canvas (UI_UX 09).
          <details className="section">
            <summary>接続の一覧（{visibleLinks.length}）</summary>
            <ul className="plain small">
              {visibleLinks.map((r) => (
                <li key={r.id}>
                  <button
                    type="button"
                    className="link"
                    onClick={() => {
                      focusOn(r.sourceNoteId);
                      setSelected([r.sourceNoteId, r.targetNoteId]);
                    }}
                  >
                    {noteTitle(byId.get(r.sourceNoteId)!, byNote.get(r.sourceNoteId))} — {noteTitle(byId.get(r.targetNoteId)!, byNote.get(r.targetNoteId))}
                  </button>{' '}
                  <span className="muted">{TYPE_LABEL[r.type]}{r.reason ? `：${r.reason}` : ''}</span>
                </li>
              ))}
            </ul>
          </details>
        )}
      </aside>
    </div>
  );
}
