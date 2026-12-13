import { useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { RELATION_LABELS, RELATION_TYPES, daysApart, formatDate, noteTitle, relationKind } from '@shiori/core';
import type { AiCandidate, Relation, RelationKind } from '@shiori/core';
import { useNotify, useRepo } from '../app/context';
import { useOcean } from '../ocean/actions';
import { FocusNote } from '../ocean/FocusNote';
import { synapseLayout } from './synapseLayout';

type Chosen = { kind: 'node'; ids: string[] } | { kind: 'relation'; id: string } | { kind: 'candidate'; id: string } | null;

/** 3-2: the kind of a link is told by the shape of its line, never by colour alone. */
const LINE: Record<RelationKind, { dash: number[]; width: number }> = {
  similarity: { dash: [], width: 1 },
  principle: { dash: [], width: 2.4 },
  complement: { dash: [7, 4], width: 1.2 },
  analogy: { dash: [10, 3, 2, 3], width: 1.2 },
  contrast: { dash: [2, 3], width: 1.4 },
  evolution: { dash: [], width: 1.2 },
  context: { dash: [4, 2, 1, 2], width: 1 },
  unknown: { dash: [], width: 0.8 },
};
const CANDIDATE_DASH = [3, 4];
const INK = '#222222';
const SUB = '#737373';
const FAINT = '#b5b5b5';

/** Model self-assessments are not probabilities, so they are told as words (2.0 11.3). */
const confidenceWord = (v: number | null | undefined) => (v == null ? '記録なし' : v >= 0.75 ? '高め' : v >= 0.5 ? '中くらい' : '低め');

/**
 * SPEC_STUDIO 3: every note as a point, placed by its links rather than by hand. Links show
 * their kind by line shape; AI proposals stay grey dotted until the person accepts them.
 */
export function SynapseView() {
  const repo = useRepo();
  const notify = useNotify();
  const { world, jumpTo, thinkHere, connect, disconnect, sendToStudio } = useOcean();
  const canvas = useRef<HTMLCanvasElement>(null);
  const view = useRef({ x: 0, y: 0, k: 1, fitted: false });
  const [size, setSize] = useState({ w: 800, h: 600 });
  const [pick, setPick] = useState<Chosen>(null);
  const [linking, setLinking] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [tick, setTick] = useState(0);
  const candidates = world.candidates.filter((c) => c.status === 'candidate' && world.notes.has(c.sourceId) && world.notes.has(c.targetId));
  const relations = world.relations.filter((r) => world.notes.has(r.sourceNoteId) && world.notes.has(r.targetNoteId));

  const signature = [...world.notes.keys()].join('|') + '#' + relations.map((r) => r.id).join('|') + '#' + candidates.map((c) => c.id).join('|');
  const previous = useRef<Map<string, { x: number; y: number }>>(new Map());
  const layout = useMemo(() => {
    const next = synapseLayout(
      [...world.notes.keys()],
      [...relations.map((r) => [r.sourceNoteId, r.targetNoteId, 1] as [string, string, number]), ...candidates.map((c) => [c.sourceId, c.targetId, 0.3] as [string, string, number])],
      previous.current,
    );
    previous.current = next;
    return next;
  },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [signature],
  );
  // 3-2: the notes most linked are drawn larger and always named.
  const hubs = useMemo(() => new Set([...layout.entries()].filter(([, p]) => p.degree >= 3).sort((a, b) => b[1].degree - a[1].degree).slice(0, 8).map(([id]) => id)), [layout]);

  useEffect(() => {
    const el = canvas.current?.parentElement;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Fits the whole graph once; afterwards the person's pan and zoom are kept.
  useEffect(() => {
    if (view.current.fitted || !layout.size) return;
    const xs = [...layout.values()].map((p) => p.x);
    const ys = [...layout.values()].map((p) => p.y);
    const w = Math.max(...xs) - Math.min(...xs) + 120;
    const h = Math.max(...ys) - Math.min(...ys) + 120;
    const k = Math.min(2, Math.max(0.2, Math.min(size.w / w, size.h / h)));
    view.current = { x: size.w / 2 - ((Math.max(...xs) + Math.min(...xs)) / 2) * k, y: size.h / 2 - ((Math.max(...ys) + Math.min(...ys)) / 2) * k, k, fitted: true };
    setTick((t) => t + 1);
  }, [layout, size]);

  const screen = (id: string) => {
    const p = layout.get(id);
    return p ? { x: view.current.x + p.x * view.current.k, y: view.current.y + p.y * view.current.k } : null;
  };
  const radius = (id: string) => {
    const d = layout.get(id)?.degree ?? 0;
    return (3 + Math.sqrt(d) * 2.4 + (hubs.has(id) ? 2 : 0)) * Math.min(1.6, Math.max(0.7, view.current.k));
  };
  const selectedIds = pick?.kind === 'node' ? pick.ids : [];

  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = size.w * dpr;
    c.height = size.h * dpr;
    c.style.width = `${size.w}px`;
    c.style.height = `${size.h}px`;
    const ctx = c.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size.w, size.h);
    const edge = (a: string, b: string, style: { dash: number[]; width: number }, color: string, arrow: boolean, active: boolean) => {
      const p = screen(a);
      const q = screen(b);
      if (!p || !q) return;
      ctx.strokeStyle = active ? INK : color;
      ctx.lineWidth = style.width * (active ? 1.6 : 1);
      ctx.setLineDash(style.dash);
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(q.x, q.y);
      ctx.stroke();
      ctx.setLineDash([]);
      if (arrow) {
        const angle = Math.atan2(q.y - p.y, q.x - p.x);
        const r = radius(b) + 3;
        const tip = { x: q.x - Math.cos(angle) * r, y: q.y - Math.sin(angle) * r };
        ctx.beginPath();
        ctx.moveTo(tip.x, tip.y);
        ctx.lineTo(tip.x - Math.cos(angle - 0.4) * 8, tip.y - Math.sin(angle - 0.4) * 8);
        ctx.lineTo(tip.x - Math.cos(angle + 0.4) * 8, tip.y - Math.sin(angle + 0.4) * 8);
        ctx.closePath();
        ctx.fillStyle = active ? INK : color;
        ctx.fill();
      }
    };
    for (const cand of candidates) edge(cand.sourceId, cand.targetId, { dash: CANDIDATE_DASH, width: 1 }, FAINT, false, pick?.kind === 'candidate' && pick.id === cand.id);
    for (const r of relations) {
      const kind = relationKind(r.type);
      const near = selectedIds.includes(r.sourceNoteId) || selectedIds.includes(r.targetNoteId);
      edge(r.sourceNoteId, r.targetNoteId, LINE[kind], kind === 'unknown' ? FAINT : SUB, kind === 'evolution', near || (pick?.kind === 'relation' && pick.id === r.id));
    }
    ctx.textBaseline = 'middle';
    for (const [id] of layout) {
      const p = screen(id);
      if (!p || p.x < -40 || p.y < -40 || p.x > size.w + 40 || p.y > size.h + 40) continue;
      const r = radius(id);
      const chosen = selectedIds.includes(id) || linking === id;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fillStyle = (layout.get(id)?.degree ?? 0) === 0 ? '#ffffff' : chosen ? INK : '#555555';
      ctx.fill();
      ctx.lineWidth = chosen ? 2 : 1;
      ctx.strokeStyle = INK;
      ctx.stroke();
      const named = chosen || hubs.has(id) || view.current.k >= 1.3;
      if (named) {
        const note = world.notes.get(id);
        if (!note) continue;
        ctx.font = `${hubs.has(id) || chosen ? '600 ' : ''}13px system-ui, sans-serif`;
        ctx.fillStyle = INK;
        ctx.fillText(noteTitle(note, world.attachments.get(id)).slice(0, 22), p.x + r + 5, p.y);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout, size, tick, pick, linking, world]);

  const hitNode = (x: number, y: number) => {
    let best: string | null = null;
    let bestD = Infinity;
    for (const [id] of layout) {
      const p = screen(id)!;
      const d = Math.hypot(p.x - x, p.y - y);
      if (d <= Math.max(10, radius(id) + 4) && d < bestD) {
        best = id;
        bestD = d;
      }
    }
    return best;
  };
  const hitEdge = (x: number, y: number): Chosen => {
    const near = (a: string, b: string) => {
      const p = screen(a)!;
      const q = screen(b)!;
      const len2 = (q.x - p.x) ** 2 + (q.y - p.y) ** 2 || 1;
      const t = Math.max(0, Math.min(1, ((x - p.x) * (q.x - p.x) + (y - p.y) * (q.y - p.y)) / len2));
      return Math.hypot(p.x + t * (q.x - p.x) - x, p.y + t * (q.y - p.y) - y) <= 6;
    };
    const r = relations.find((x) => near(x.sourceNoteId, x.targetNoteId));
    if (r) return { kind: 'relation', id: r.id };
    const c = candidates.find((x) => near(x.sourceId, x.targetId));
    return c ? { kind: 'candidate', id: c.id } : null;
  };

  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    drag.current = { x: e.clientX, y: e.clientY, moved: false };
    (e.target as Element).setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 4) return;
    d.moved = true;
    view.current.x += e.clientX - d.x;
    view.current.y += e.clientY - d.y;
    d.x = e.clientX;
    d.y = e.clientY;
    setTick((t) => t + 1);
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d || d.moved) return;
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const node = hitNode(x, y);
    if (node && linking) {
      if (node !== linking) void connect(linking, node);
      setLinking(null);
      setPick({ kind: 'node', ids: [node] });
      return;
    }
    if (node) {
      setEditing(null);
      setPick(e.shiftKey && pick?.kind === 'node' ? { kind: 'node', ids: pick.ids.includes(node) ? pick.ids.filter((x) => x !== node) : [...pick.ids, node] } : { kind: 'node', ids: [node] });
      return;
    }
    setEditing(null);
    setPick(hitEdge(x, y));
  };
  const onWheel = (e: React.WheelEvent) => {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const k = Math.min(4, Math.max(0.15, view.current.k * Math.exp(-e.deltaY * 0.0015)));
    view.current.x = x - ((x - view.current.x) * k) / view.current.k;
    view.current.y = y - ((y - view.current.y) * k) / view.current.k;
    view.current.k = k;
    setTick((t) => t + 1);
  };
  const centre = (id: string) => {
    const p = layout.get(id);
    if (!p) return;
    view.current.k = Math.max(view.current.k, 1.3);
    view.current.x = size.w / 2 - p.x * view.current.k;
    view.current.y = size.h / 2 - p.y * view.current.k;
    setPick({ kind: 'node', ids: [id] });
    setTick((t) => t + 1);
  };

  const title = (id: string) => {
    const n = world.notes.get(id);
    return n ? noteTitle(n, world.attachments.get(id)) : '（ゴミ箱または削除）';
  };
  const hits = query.trim() ? [...world.notes.values()].filter((n) => n.body.includes(query.trim()) || (n.titleOverride ?? '').includes(query.trim())).slice(0, 8) : [];
  const relation = pick?.kind === 'relation' ? relations.find((r) => r.id === pick.id) : undefined;
  const candidate = pick?.kind === 'candidate' ? candidates.find((c) => c.id === pick.id) : undefined;

  return (
    <section className="view-pane synapse" aria-label="シナプス">
      <header className="view-head">
        <h2>シナプス</h2>
        <p className="muted small">記憶どうしの関係を、関係の近さで並べた見え方です。線の形が関係の種類、灰色の点線は AI の候補（未承認）。位置はあなたの思考空間とは別で、どちらも動きません。</p>
        <div className="syn-search">
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="記憶を探して中心に" aria-label="シナプスで記憶を探す" />
          {!!hits.length && (
            <ul className="plain syn-hits">
              {hits.map((n) => (
                <li key={n.id}>
                  <button type="button" className="link" onClick={() => (centre(n.id), setQuery(''))}>
                    {title(n.id)}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </header>
      <div className="syn-stage">
        <canvas ref={canvas} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onWheel={onWheel} role="img" aria-label={`記憶 ${world.notes.size} 件・接続 ${relations.length} 本・AI 候補 ${candidates.length} 本`} />
        {!relations.length && !candidates.length && (
          <p className="syn-empty muted">まだ接続がありません。点を選んで「ほかの記憶とつなげる」か、設定でローカル AI を有効にすると、根拠つきの候補がここに届きます。</p>
        )}
        {linking && (
          <div className="link-hint" role="status">
            「{title(linking).slice(0, 16)}」とつなげる先の点をクリック
            <button type="button" onClick={() => setLinking(null)}>
              やめる
            </button>
          </div>
        )}
        <Legend />
        <AccessibleList relations={relations} candidates={candidates} title={title} onPick={setPick} />
      </div>

      {pick?.kind === 'node' && pick.ids.length === 1 && (
        <aside className="syn-panel" aria-label={`記憶 ${title(pick.ids[0])}`}>
          {editing === pick.ids[0] && world.notes.get(editing) ? (
            <FocusNote key={editing} note={world.notes.get(editing)!} onClose={() => setEditing(null)} />
          ) : (
            <NodePanel id={pick.ids[0]} title={title} relations={relations} candidates={candidates} onPick={setPick} onEdit={() => setEditing(pick.ids[0])} onLink={() => setLinking(pick.ids[0])} onClose={() => setPick(null)} />
          )}
        </aside>
      )}
      {pick?.kind === 'node' && pick.ids.length > 1 && (
        <div className="syn-bar" role="toolbar" aria-label="選んだ記憶">
          <span>{pick.ids.length}件を選択</span>
          <button type="button" onClick={() => void thinkHere(pick.ids)}>
            思考空間に並べる（作業場に参照を置く）
          </button>
          <button type="button" onClick={() => void sendToStudio({ noteIds: pick.ids })}>
            構想スタジオで使う
          </button>
          <button type="button" className="link" onClick={() => setPick(null)}>
            選択を解除
          </button>
        </div>
      )}
      {(relation || candidate) && (
        <aside className="syn-panel" aria-label="接続">
          <EdgePanel
            relation={relation}
            candidate={candidate}
            title={title}
            onNode={(id) => setPick({ kind: 'node', ids: [id] })}
            onClose={() => setPick(null)}
            onAccept={async (c) => {
              await repo.acceptCandidate(c.id);
              notify('承認しました。接続として残ります。');
              setPick(null);
            }}
            onReject={async (c) => {
              await repo.rejectCandidate(c.id);
              notify('この候補は表示しません。');
              setPick(null);
            }}
            onType={(r, type) => void repo.put('relation', { ...r, type })}
            onReason={(r, reason) => void repo.setRelationReason(r.id, reason)}
            onRemove={(r) => void disconnect(r.id).then(() => setPick(null))}
            onStudio={(r) => void sendToStudio({ relationId: r.id })}
            onSpace={(id) => jumpTo(`memory:${id}`)}
          />
        </aside>
      )}
    </section>
  );
}

function Legend() {
  const [open, setOpen] = useState(false);
  return (
    <div className="syn-legend">
      <button type="button" className="link small" onClick={() => setOpen(!open)} aria-expanded={open}>
        線の形の意味
      </button>
      {open && (
        <ul className="plain small">
          {(['similarity', 'principle', 'complement', 'analogy', 'contrast', 'evolution', 'context', 'unknown'] as RelationKind[]).map((k) => (
            <li key={k}>
              <svg width="48" height="10" aria-hidden="true">
                <line x1="2" y1="5" x2="46" y2="5" stroke="#555" strokeWidth={LINE[k].width} strokeDasharray={LINE[k].dash.join(' ')} />
                {k === 'evolution' && <path d="M46 5 L40 2 L40 8 Z" fill="#555" />}
              </svg>{' '}
              {RELATION_LABELS[k]}
            </li>
          ))}
          <li>
            <svg width="48" height="10" aria-hidden="true">
              <line x1="2" y1="5" x2="46" y2="5" stroke={FAINT} strokeWidth="1" strokeDasharray={CANDIDATE_DASH.join(' ')} />
            </svg>{' '}
            AI の候補（未承認）
          </li>
          <li>白い点：まだどこともつながっていない記憶</li>
        </ul>
      )}
    </div>
  );
}

/** What the canvas shows, as a list a keyboard and a screen reader can reach. */
function AccessibleList({ relations, candidates, title, onPick }: { relations: Relation[]; candidates: AiCandidate[]; title(id: string): string; onPick(p: Chosen): void }) {
  return (
    <details className="syn-list">
      <summary className="small">接続を一覧で見る（{relations.length + candidates.length}）</summary>
      <ul className="plain small">
        {relations.map((r) => (
          <li key={r.id}>
            <button type="button" className="link" onClick={() => onPick({ kind: 'relation', id: r.id })}>
              {title(r.sourceNoteId).slice(0, 16)} — {title(r.targetNoteId).slice(0, 16)}（{RELATION_LABELS[relationKind(r.type)]}）
            </button>
          </li>
        ))}
        {candidates.map((c) => (
          <li key={c.id}>
            <button type="button" className="link" onClick={() => onPick({ kind: 'candidate', id: c.id })}>
              候補：{title(c.sourceId).slice(0, 16)} — {title(c.targetId).slice(0, 16)}
            </button>
          </li>
        ))}
      </ul>
    </details>
  );
}

function NodePanel({ id, title, relations, candidates, onPick, onEdit, onLink, onClose }: { id: string; title(id: string): string; relations: Relation[]; candidates: AiCandidate[]; onPick(p: Chosen): void; onEdit(): void; onLink(): void; onClose(): void }) {
  const { world, jumpTo, sendToStudio, showInCalendar } = useOcean();
  const note = world.notes.get(id);
  if (!note) return null;
  // SPEC_CALENDAR 6: written at about the same time is not the same as related; shown apart.
  const linked = new Set(relations.flatMap((r) => (r.sourceNoteId === id ? [r.targetNoteId] : r.targetNoteId === id ? [r.sourceNoteId] : [])));
  const sameTime = [...world.notes.values()].filter((n) => n.id !== id && !linked.has(n.id) && daysApart(n.createdAt, note.createdAt) <= 3).sort((a, b) => daysApart(a.createdAt, note.createdAt) - daysApart(b.createdAt, note.createdAt)).slice(0, 5);
  const mine = relations.filter((r) => r.sourceNoteId === id || r.targetNoteId === id);
  const proposed = candidates.filter((c) => c.sourceId === id || c.targetId === id);
  return (
    <div className="syn-card">
      <header className="focus-head">
        <span className="focus-date">{formatDate(note.createdAt)}</span>
        <button type="button" className="icon-button" onClick={onClose} aria-label="閉じる">
          <X size={16} />
        </button>
      </header>
      <h3>{title(id)}</h3>
      <p className="small muted">
        作成 {formatDate(note.createdAt)}
        {note.updatedAt !== note.createdAt ? `・最終更新 ${formatDate(note.updatedAt)}` : ''}{' '}
        <button type="button" className="link small" onClick={() => showInCalendar(id)}>
          カレンダーで見る
        </button>
      </p>
      <p className="syn-excerpt">{note.body.slice(0, 160)}</p>
      <div className="row">
        <button type="button" className="primary" onClick={onEdit}>
          開いて編集
        </button>
        <button type="button" onClick={() => jumpTo(`memory:${id}`)}>
          思考空間で見る
        </button>
        <button type="button" onClick={() => void sendToStudio({ noteIds: [id] })}>
          構想スタジオで使う
        </button>
        <button type="button" onClick={onLink}>
          ほかの記憶とつなげる
        </button>
      </div>
      <h4 className="small">つながり（{mine.length}）{proposed.length ? `・AI の候補 ${proposed.length}` : ''}</h4>
      <ul className="plain small">
        {mine.map((r) => {
          const other = r.sourceNoteId === id ? r.targetNoteId : r.sourceNoteId;
          return (
            <li key={r.id}>
              <button type="button" className="link" onClick={() => onPick({ kind: 'relation', id: r.id })}>
                {RELATION_LABELS[relationKind(r.type)]}：{title(other).slice(0, 24)}
              </button>
              <span className="muted">
                {' '}
                {relationKind(r.type) === 'evolution' ? `${daysApart(note.createdAt, world.notes.get(other)?.createdAt ?? note.createdAt)}日かけて発展` : `書いた日の差 ${daysApart(note.createdAt, world.notes.get(other)?.createdAt ?? note.createdAt)}日`}
              </span>
            </li>
          );
        })}
        {proposed.map((c) => {
          const other = c.sourceId === id ? c.targetId : c.sourceId;
          return (
            <li key={c.id}>
              <button type="button" className="link" onClick={() => onPick({ kind: 'candidate', id: c.id })}>
                候補・{RELATION_LABELS[c.type]}：{title(other).slice(0, 24)}
              </button>
            </li>
          );
        })}
        {!mine.length && !proposed.length && <li className="muted">まだどこともつながっていません。それでもかまいません。</li>}
      </ul>
      {!!sameTime.length && (
        <>
          <h4 className="small">同じ時期（前後 3 日）に書いた記憶 — 内容のつながりとは別</h4>
          <ul className="plain small">
            {sameTime.map((n) => (
              <li key={n.id}>
                <span className="muted">{formatDate(n.createdAt, false)}</span>{' '}
                <button type="button" className="link" onClick={() => onPick({ kind: 'node', ids: [n.id] })}>
                  {title(n.id).slice(0, 26)}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function EdgePanel(props: {
  relation?: Relation;
  candidate?: AiCandidate;
  title(id: string): string;
  onNode(id: string): void;
  onClose(): void;
  onAccept(c: AiCandidate): Promise<void>;
  onReject(c: AiCandidate): Promise<void>;
  onType(r: Relation, type: RelationKind): void;
  onReason(r: Relation, reason: string): void;
  onRemove(r: Relation): void;
  onStudio(r: Relation): void;
  onSpace(id: string): void;
}) {
  const { relation: r, candidate: c, title } = props;
  const a = r?.sourceNoteId ?? c!.sourceId;
  const b = r?.targetNoteId ?? c!.targetId;
  const kind = r ? relationKind(r.type) : c!.type;
  const quotes = r?.evidenceRefs?.length ? r.evidenceRefs : (c?.evidence ?? []);
  const origin = c ? `AI（${c.modelId}）の推測・まだ承認していません` : r!.origin === 'ai' ? 'AI の提案をあなたが承認したもの' : 'あなたが作った接続';
  return (
    <div className="syn-card">
      <header className="focus-head">
        <span className="focus-date">{origin}</span>
        <button type="button" className="icon-button" onClick={props.onClose} aria-label="閉じる">
          <X size={16} />
        </button>
      </header>
      <p>
        <button type="button" className="link" onClick={() => props.onNode(a)}>
          {title(a).slice(0, 30)}
        </button>
        {kind === 'evolution' ? ' → ' : ' — '}
        <button type="button" className="link" onClick={() => props.onNode(b)}>
          {title(b).slice(0, 30)}
        </button>
      </p>
      <label className="field">
        <span className="field-label">接続の種類</span>
        {r ? (
          <select value={kind} onChange={(e) => props.onType(r, e.target.value as RelationKind)}>
            {RELATION_TYPES.map((t) => (
              <option key={t} value={t}>
                {RELATION_LABELS[t]}
              </option>
            ))}
          </select>
        ) : (
          <span>{RELATION_LABELS[kind]}</span>
        )}
      </label>
      <label className="field">
        <span className="field-label">つながる理由{c ? '（AI の推測）' : ''}</span>
        {r ? <textarea key={r.rev} defaultValue={r.reason} rows={3} placeholder="なぜつながるのか（任意）" onBlur={(e) => e.target.value !== r.reason && props.onReason(r, e.target.value)} /> : <p>{c!.reason}</p>}
      </label>
      {c?.sharedStructure && <p className="small">共通する構造：{c.sharedStructure}</p>}
      {c?.possibleUse && <p className="small">使い道の例：{c.possibleUse}</p>}
      {c && !!c.limitations.length && <p className="small muted">限界：{c.limitations.join(' / ')}</p>}
      {!!quotes.length && (
        <ul className="plain small">
          {quotes.map((q, k) => (
            <li key={k}>
              <button type="button" className="link" onClick={() => props.onSpace(q.noteId)}>
                「{q.quote}」
              </button>
            </li>
          ))}
        </ul>
      )}
      {r && !quotes.length && r.evidence && <p className="small muted">根拠：{r.evidence}</p>}
      {(c || r?.origin === 'ai') && <p className="small muted">AI の自己評価：{confidenceWord(c ? c.validity : r!.confidence)}（目安で、確率ではありません）</p>}
      <div className="row">
        {c && (
          <>
            <button type="button" className="primary" onClick={() => void props.onAccept(c)}>
              承認する
            </button>
            <button type="button" onClick={() => void props.onReject(c)}>
              拒否する
            </button>
          </>
        )}
        {r && (
          <>
            <button type="button" onClick={() => props.onStudio(r)}>
              構想スタジオで使う
            </button>
            <button type="button" onClick={() => props.onRemove(r)}>
              接続を解除
            </button>
          </>
        )}
      </div>
    </div>
  );
}
