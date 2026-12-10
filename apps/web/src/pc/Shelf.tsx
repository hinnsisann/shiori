import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { Maximize2, Minus, PenLine, Plus, X } from 'lucide-react';
import { buildStacks, compareNotes, formatDate, levelFor, monthIndex, monthRange, monthStart, notePositions, noteSummary, noteTitle } from '@shiori/core';
import type { Attachment, Category, Note, RecallPick } from '@shiori/core';
import { useAttachments, useBlobUrl, useCategories, useCompose, useNotes, useRepo, useSettings } from '../app/context';
import { previewKind } from '../app/files';
import { dismissRecall, excludeFromRecall, useRecallPicks } from '../app/recall';

/**
 * SHELF-01..05. Horizontal time axis, past on the left. Every month has the same
 * width; notes sit where their creation time falls and never move on edit.
 * Only the visible part is rendered.
 */
const ROW_PX = { dots: 18, titles: 30, cards: 156 } as const;
const SLOT_PX = { dots: 18, titles: 176, cards: 236 } as const;
const MAX_MONTH_PX = 60_000;
const EDGE_PX = 48;
/** Month width used when jumping to one note: inside the titles level, so the note is readable. */
const FOCUS_MONTH_PX = 600;

interface View {
  w: number;
  x: number;
  /** Showing the whole period: stays that way when notes extend the range. */
  fit?: boolean;
}

/** Survives navigation inside one app session; a new launch starts at the full overview (SHELF-02). */
let sessionView: View | null = null;

function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const el = ref.current!;
    const observer = new ResizeObserver(([entry]) => setSize({ width: entry.contentRect.width, height: entry.contentRect.height }));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, size] as const;
}

function colorOf(note: Note, categories: Map<string, Category>): string | undefined {
  return categories.get(note.categoryIds[0] ?? '')?.color;
}

function Thumb({ attachments }: { attachments: Attachment[] | undefined }) {
  const image = attachments?.find((a) => previewKind(a.mime) === 'image');
  const url = useBlobUrl(image?.sha256);
  return url ? <img className="card-thumb" src={url} alt="" loading="lazy" /> : null;
}

function RecallPanel({ picks, notes, byNote, open, onToggle }: { picks: RecallPick[]; notes: Map<string, Note>; byNote: Map<string, Attachment[]>; open: boolean; onToggle(): void }) {
  const repo = useRepo();
  const navigate = useNavigate();
  const visible = picks.filter((p) => notes.has(p.noteId));
  if (!visible.length) return null;
  return (
    <div className={`recall-panel ${open ? 'open' : ''}`}>
      <button type="button" className="recall-toggle" onClick={onToggle} aria-expanded={open}>
        再会 {visible.length}
      </button>
      {open && (
        <ul>
          {visible.map((p) => {
            const note = notes.get(p.noteId)!;
            return (
              <li key={p.noteId}>
                <button type="button" className="recall-open" onClick={() => navigate(`/note/${note.id}`)}>
                  <strong>{noteTitle(note, byNote.get(note.id))}</strong>
                  <span className="small">{noteSummary(note, byNote.get(note.id))}</span>
                  <span className="muted small">
                    {formatDate(note.createdAt, false)} ・ {p.reason}
                  </span>
                </button>
                <div className="row small">
                  <button type="button" className="link" onClick={() => void dismissRecall(repo, note.id)}>
                    今回は隠す
                  </button>
                  <button type="button" className="link" onClick={() => void excludeFromRecall(repo, note.id)}>
                    今後は再提示しない
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export function Shelf() {
  const navigate = useNavigate();
  const compose = useCompose();
  const [params] = useSearchParams();
  const focusId = params.get('note');
  const notes = useNotes();
  const { byNote } = useAttachments();
  const categories = useCategories();
  const settings = useSettings();
  const picks = useRecallPicks();
  const [ref, size] = useSize<HTMLDivElement>();
  const [view, setView] = useState<View | null>(sessionView);
  const [expanded, setExpanded] = useState<{ left: number; notes: Note[] } | null>(null);
  const [recallOpen, setRecallOpen] = useState(settings.recallMode === 'gentle');
  const drag = useRef<{ x: number; startX: number; moved: boolean } | null>(null);

  useEffect(() => setRecallOpen(settings.recallMode === 'gentle'), [settings.recallMode]);

  const sorted = useMemo(() => (notes ? [...notes].sort(compareNotes) : []), [notes]);
  const range = useMemo(() => monthRange(sorted, new Date()), [sorted]);
  const positions = useMemo(() => notePositions(sorted, range), [sorted, range]);
  const byId = useMemo(() => new Map(sorted.map((n) => [n.id, n])), [sorted]);
  const recallReason = useMemo(() => new Map(picks.map((p) => [p.noteId, p.reason])), [picks]);

  const fitW = size.width ? size.width / range.count : 1;
  const clamp = useCallback(
    (v: View): View => {
      const w = Math.min(MAX_MONTH_PX, Math.max(fitW, v.w));
      const max = Math.max(0, range.count * w - size.width);
      return { w, x: Math.min(max + EDGE_PX, Math.max(-EDGE_PX, v.x)) };
    },
    [fitW, range.count, size.width],
  );

  useEffect(() => {
    if (!size.width) return;
    setView((v) => (v && !v.fit ? clamp(v) : { w: fitW, x: 0, fit: true }));
  }, [size.width, fitW, clamp]);

  useEffect(() => {
    sessionView = view;
  }, [view]);

  // Arriving from a note or search result: move to that note's period and mark it (UI_UX 04).
  useEffect(() => {
    if (!focusId || !size.width) return;
    const i = sorted.findIndex((n) => n.id === focusId);
    if (i < 0) return;
    setView(clamp({ w: FOCUS_MONTH_PX, x: positions[i] * FOCUS_MONTH_PX - size.width / 2 }));
    setExpanded(null);
  }, [focusId, sorted, positions, size.width, clamp]);

  const zoomAt = useCallback(
    (factor: number, cx = size.width / 2) =>
      setView((v) => {
        if (!v) return v;
        const next = clamp({ w: v.w * factor, x: 0 });
        return clamp({ w: next.w, x: ((v.x + cx) * next.w) / v.w - cx });
      }),
    [clamp, size.width],
  );

  const showMonths = useCallback(
    (first: number, months: number) => {
      const w = size.width / months;
      setView(clamp({ w, x: first * w }));
      setExpanded(null);
    },
    [clamp, size.width],
  );

  const fitAll = () => {
    setView({ w: fitW, x: 0, fit: true });
    setExpanded(null);
  };

  // Non-passive wheel listener: plain wheel scrolls through time, Ctrl+wheel / pinch zooms at the cursor.
  useEffect(() => {
    const el = ref.current!;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      setExpanded(null);
      if (e.ctrlKey || e.metaKey) {
        zoomAt(Math.exp(-e.deltaY * 0.002), e.clientX - el.getBoundingClientRect().left);
      } else {
        const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
        setView((v) => (v ? clamp({ ...v, x: v.x + delta }) : v));
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [ref, zoomAt, clamp]);

  const w = view?.w ?? fitW;
  const x = view?.x ?? 0;
  const level = levelFor(w);
  const bodyHeight = Math.max(0, size.height - 36);

  const stacks = useMemo(() => (level === 'overview' ? [] : buildStacks(sorted, positions, w, SLOT_PX[level])), [sorted, positions, w, level]);
  const counts = useMemo(() => {
    const perMonth = Array.from({ length: range.count }, () => new Map<string, number>());
    for (const note of sorted) {
      const i = monthIndex(range, new Date(note.createdAt));
      const key = note.categoryIds[0] ?? '';
      perMonth[i]?.set(key, (perMonth[i].get(key) ?? 0) + 1);
    }
    return perMonth;
  }, [sorted, range]);
  const totals = useMemo(() => counts.map((m) => [...m.values()].reduce((a, b) => a + b, 0)), [counts]);
  const maxCount = Math.max(1, ...totals);
  const recallMonths = useMemo(() => new Set(picks.map((p) => byId.get(p.noteId)).filter(Boolean).map((n) => monthIndex(range, new Date(n!.createdAt)))), [picks, byId, range]);

  const firstMonth = Math.max(0, Math.floor(x / w));
  const lastMonth = Math.min(range.count - 1, Math.ceil((x + size.width) / w));
  const visibleMonths: number[] = [];
  for (let i = firstMonth; i <= lastMonth; i++) visibleMonths.push(i);

  const visibleStacks = useMemo(() => {
    if (level === 'overview') return [];
    const slot = SLOT_PX[level];
    let lo = 0;
    let hi = stacks.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (stacks[mid].x + slot < x - 200) lo = mid + 1;
      else hi = mid;
    }
    const out = [];
    for (let i = lo; i < stacks.length && stacks[i].x <= x + size.width + 200; i++) out.push(stacks[i]);
    return out;
  }, [stacks, level, x, size.width]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.target !== e.currentTarget) return;
    const step = size.width * 0.2;
    if (e.key === 'ArrowRight') setView((v) => v && clamp({ ...v, x: v.x + step }));
    else if (e.key === 'ArrowLeft') setView((v) => v && clamp({ ...v, x: v.x - step }));
    else if (e.key === '+' || e.key === '=') zoomAt(1.5);
    else if (e.key === '-') zoomAt(1 / 1.5);
    else if (e.key === '0') fitAll();
    else if (e.key === 'Home') setView((v) => v && clamp({ ...v, x: 0 }));
    else if (e.key === 'End') setView((v) => v && clamp({ ...v, x: Infinity }));
    else return;
    e.preventDefault();
  };

  const yearLabelEvery = Math.max(1, Math.ceil(40 / (w * 12)));
  const now = new Date();
  const currentMonth = monthIndex(range, now);

  // Category and resurfacing are also stated in words, not only by colour (UI_UX 02).
  const label = (n: Note) => {
    const category = categories.get(n.categoryIds[0] ?? '')?.name;
    return `${noteTitle(n, byNote.get(n.id))}（${formatDate(n.createdAt)}${category ? `・${category}` : ''}）${recallReason.has(n.id) ? ` — 再会: ${recallReason.get(n.id)}` : ''}`;
  };

  const renderItem = (n: Note, top: number) => {
    const recall = (recallReason.has(n.id) ? ' recall' : '') + (n.id === focusId ? ' focus' : '');
    const color = colorOf(n, categories);
    const common = { title: label(n), 'aria-label': label(n), onClick: () => navigate(`/note/${n.id}`) };
    if (level === 'dots') return <button key={n.id} type="button" {...common} className={`shelf-dot${recall}`} style={{ top, background: color }} />;
    if (level === 'titles')
      return (
        <button key={n.id} type="button" {...common} className={`shelf-chip${recall}`} style={{ top, borderLeftColor: color }}>
          {noteTitle(n, byNote.get(n.id))}
        </button>
      );
    return (
      <button key={n.id} type="button" {...common} className={`shelf-card${recall}`} style={{ top, borderTopColor: color }}>
        <Thumb attachments={byNote.get(n.id)} />
        <span className="card-title">
          {noteTitle(n, byNote.get(n.id))}
          {n.demo && <span className="badge">デモ</span>}
        </span>
        <span className="card-summary">{noteSummary(n, byNote.get(n.id))}</span>
        <span className="card-date">{formatDate(n.createdAt)}</span>
      </button>
    );
  };

  return (
    <div className="shelf">
      <header className="shelf-toolbar">
        <h1 className="shelf-title">本棚</h1>
        <button type="button" className="primary" onClick={compose} title="新しいメモ（N）">
          <PenLine size={15} /> 新しいメモ
        </button>
        <div className="row">
          <button type="button" className="icon-button" onClick={() => zoomAt(1 / 1.6)} aria-label="縮小（-）" title="縮小（-）">
            <Minus size={18} />
          </button>
          <button type="button" className="icon-button" onClick={() => zoomAt(1.6)} aria-label="拡大（+）" title="拡大（+）">
            <Plus size={18} />
          </button>
          <button type="button" onClick={fitAll} title="全期間を表示（0）">
            <Maximize2 size={14} /> 全体
          </button>
          <label className="month-jump">
            <span className="visually-hidden">年月へ移動</span>
            <input
              type="month"
              min={`${range.startYear}-${String(range.startMonth + 1).padStart(2, '0')}`}
              onChange={(e) => {
                if (!e.target.value) return;
                const [y, m] = e.target.value.split('-').map(Number);
                showMonths(monthIndex(range, new Date(y, m - 1, 1)) - 1, 3);
              }}
            />
          </label>
          <button type="button" onClick={() => showMonths(currentMonth - 2, 3)}>
            今月
          </button>
        </div>
        <span className="muted small">
          {sorted.length}件 ・ {range.startYear}年{range.startMonth + 1}月〜 ・ ホイールで移動、Ctrl+ホイールで拡大
        </span>
        <RecallPanel picks={picks} notes={byId} byNote={byNote} open={recallOpen} onToggle={() => setRecallOpen((o) => !o)} />
      </header>

      <div
        ref={ref}
        className={`shelf-view level-${level}`}
        tabIndex={0}
        aria-label="時間軸。左右キーで移動、+と-で拡大縮小、0で全体"
        onKeyDown={onKeyDown}
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest('button')) return;
          drag.current = { x: e.clientX, startX: x, moved: false };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          if (Math.abs(e.clientX - d.x) > 3) d.moved = true;
          setView((v) => v && clamp({ ...v, x: d.startX - (e.clientX - d.x) }));
        }}
        onPointerUp={() => (drag.current = null)}
      >
        <div className="shelf-ruler" aria-hidden="true">
          {visibleMonths.map((i) => {
            const date = monthStart(range, i);
            const isYear = date.getMonth() === 0 || i === 0;
            const showYear = isYear && date.getFullYear() % yearLabelEvery === 0;
            const showMonth = w >= 34;
            if (!showYear && !showMonth) return null;
            return (
              <span key={i} className={`ruler-mark ${isYear ? 'year' : ''} ${i === currentMonth ? 'now' : ''}`} style={{ left: i * w - x }}>
                {showYear ? `${date.getFullYear()}年` : ''}
                {showMonth && (w >= 60 || !showYear) ? `${date.getMonth() + 1}月` : ''}
              </span>
            );
          })}
        </div>

        <div className="shelf-body" style={{ height: bodyHeight }}>
          {visibleMonths.map((i) => (
            <div key={i} className={`month-band ${i % 2 ? 'odd' : ''} ${totals[i] ? '' : 'empty'}`} style={{ left: i * w - x, width: w }} />
          ))}

          {level === 'overview' &&
            visibleMonths.map((i) => {
              if (!totals[i]) return null;
              // 8px per note while everything fits; otherwise scale to the busiest month.
              const available = bodyHeight - 40;
              const h = maxCount * 8 <= available ? totals[i] * 8 : Math.max(3, (totals[i] / maxCount) * available);
              const barWidth = Math.max(2, Math.min(w - 2, 22));
              let offset = 0;
              const date = monthStart(range, i);
              return (
                <button
                  key={i}
                  type="button"
                  className={`density ${recallMonths.has(i) ? 'recall' : ''}`}
                  style={{ left: i * w - x + (w - barWidth) / 2, width: barWidth, height: h, bottom: 8 }}
                  title={`${date.getFullYear()}年${date.getMonth() + 1}月：${totals[i]}件${recallMonths.has(i) ? '（再会するメモあり）' : ''}`}
                  aria-label={`${date.getFullYear()}年${date.getMonth() + 1}月、${totals[i]}件。拡大する`}
                  onClick={() => showMonths(i - 1, 3)}
                >
                  {[...counts[i].entries()].map(([cat, count]) => {
                    const segment = (count / totals[i]) * h;
                    const el = <span key={cat} style={{ bottom: offset, height: segment, background: categories.get(cat)?.color }} />;
                    offset += segment;
                    return el;
                  })}
                </button>
              );
            })}

          {level !== 'overview' &&
            visibleStacks.map((stack) => {
              const row = ROW_PX[level];
              const maxRows = Math.max(1, Math.floor((bodyHeight - 16) / row));
              const overflow = stack.notes.length > maxRows;
              const shown = overflow ? stack.notes.slice(0, maxRows - 1) : stack.notes;
              const hidden = stack.notes.length - shown.length;
              const hiddenRecall = overflow && stack.notes.slice(maxRows - 1).some((n) => recallReason.has(n.id));
              return (
                <div key={stack.slot} className="stack" style={{ left: stack.x - x, width: SLOT_PX[level] }}>
                  {shown.map((n, i) => renderItem(n, 8 + i * row))}
                  {overflow && (
                    <button
                      type="button"
                      className={`stack-more ${hiddenRecall ? 'recall' : ''}`}
                      style={{ top: 8 + (maxRows - 1) * row }}
                      onClick={() => setExpanded({ left: stack.x - x, notes: stack.notes })}
                      aria-label={`ほか${hidden}件を一覧で表示`}
                    >
                      +{hidden}
                    </button>
                  )}
                </div>
              );
            })}

          {expanded && (
            <div className="stack-popover" style={{ left: Math.min(Math.max(8, expanded.left), size.width - 320) }} role="dialog" aria-label="この時期のメモ">
              <header>
                <span className="small">{expanded.notes.length}件</span>
                <button type="button" className="icon-button" onClick={() => setExpanded(null)} aria-label="閉じる" autoFocus>
                  <X size={16} />
                </button>
              </header>
              <ul onKeyDown={(e) => e.key === 'Escape' && setExpanded(null)}>
                {expanded.notes.map((n) => (
                  <li key={n.id}>
                    <button type="button" className={recallReason.has(n.id) ? 'recall' : ''} onClick={() => navigate(`/note/${n.id}`)}>
                      <span>{noteTitle(n, byNote.get(n.id))}</span>
                      <span className="muted small">{formatDate(n.createdAt)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {notes && !notes.length && (
            <div className="shelf-empty">
              <button type="button" onClick={compose}>
                最初の記憶を記録する
              </button>
            </div>
          )}
        </div>
      </div>

      <Navigator totals={totals} maxCount={maxCount} view={{ w, x }} width={size.width} recallMonths={recallMonths} onJump={(center) => setView((v) => v && clamp({ ...v, x: center * range.count * v.w - size.width / 2 }))} />
    </div>
  );
}

/** Bottom overview of the whole period with the visible window marked; click or drag to move. */
function Navigator({ totals, maxCount, view, width, recallMonths, onJump }: { totals: number[]; maxCount: number; view: View; width: number; recallMonths: Set<number>; onJump(fraction: number): void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const el = canvas.current;
    if (!el || !width) return;
    const ratio = window.devicePixelRatio || 1;
    el.width = width * ratio;
    el.height = 32 * ratio;
    const ctx = el.getContext('2d')!;
    ctx.scale(ratio, ratio);
    const style = getComputedStyle(el);
    ctx.globalAlpha = 0.55;
    ctx.fillStyle = style.getPropertyValue('--muted').trim() || '#888';
    const step = width / totals.length;
    totals.forEach((count, i) => {
      if (!count) return;
      const h = Math.max(2, (count / maxCount) * 26);
      ctx.fillRect(i * step, 30 - h, Math.max(1, step - 0.5), h);
    });
    ctx.globalAlpha = 1;
    ctx.fillStyle = style.getPropertyValue('--highlight').trim() || '#c9a85a';
    for (const i of recallMonths) ctx.fillRect(i * step + step / 2 - 1.5, 0, 3, 3);
  }, [totals, maxCount, width, recallMonths]);
  const total = totals.length * view.w;
  const left = (view.x / total) * width;
  const span = (width / total) * width;
  const jump = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    onJump((e.clientX - rect.left) / rect.width);
  };
  return (
    <div
      className="navigator"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        jump(e);
      }}
      onPointerMove={(e) => e.buttons === 1 && jump(e)}
      aria-hidden="true"
    >
      <canvas ref={canvas} style={{ width, height: 32 }} />
      <div className="navigator-window" style={{ left, width: Math.max(4, span) }} />
    </div>
  );
}
