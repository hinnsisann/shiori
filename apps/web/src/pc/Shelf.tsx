import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { Maximize2, Minus, PenLine, Plus, X } from 'lucide-react';
import { YEAR_COLUMNS_AFTER_MONTHS, compareNotes, formatDate, monthIndex, monthRange, monthStart, noteSummary, noteTitle, packShelf, shelfColumns, yearAligned } from '@shiori/core';
import type { Attachment, Category, MonthRange, Note, RecallPick, ShelfColumn } from '@shiori/core';
import { useAttachments, useBlobUrl, useBookmarks, useCategories, useCompose, useNotes, useRepo, useSettings } from '../app/context';
import { previewKind } from '../app/files';
import { dismissRecall, excludeFromRecall, useRecallPicks } from '../app/recall';

/**
 * PC home: every note is a book on a shelf, in the column of the month (or,
 * for long periods, the year) it was created. Columns have a fixed width per
 * period whatever they hold, the past is on the left, and nothing moves on
 * edit or resurfacing. Zooming in changes what a book shows, not where it is.
 */
type Level = 'spines' | 'titled' | 'covers';

/** Month widths (px) where books start to carry a vertical title, then a face-out cover. */
const TITLED_FROM = 300;
const COVERS_FROM = 760;
/** Below this month width, long periods switch to one column per year. */
const YEAR_MODE_BELOW = 36;
const MAX_MONTH_PX = 3000;
const FOCUS_MONTH_PX = 420;
const EDGE_PX = 48;
const PAD = 12;
const LABEL_PX = 30;
const FOOT_PX = 26;
const BOARD_GAP = 16;
const ANIMATE_MS = 280;

interface View {
  w: number;
  x: number;
  /** Showing the whole period: stays that way when notes extend the range. */
  fit?: boolean;
}

interface Geometry {
  bw: number;
  /** Preferred book height; shortened when the shelves are closer together. */
  bh: number;
  /** Smallest height still worth drawing, which decides how many shelves fit. */
  minBh: number;
  gap: number;
}

/** Survives navigation inside one app session; a new launch starts at the full overview. */
let sessionView: View | null = null;

function geometry(level: Level, columnWidth: number): Geometry {
  if (level === 'covers') return { bw: 156, bh: 118, minBh: 118, gap: 12 };
  if (level === 'titled') return { bw: 26, bh: 170, minBh: 124, gap: 4 };
  const bw = Math.max(3, Math.min(16, Math.round(columnWidth / 13)));
  return { bw, bh: Math.min(64, Math.round(bw * 4.2)), minBh: Math.max(12, Math.round(bw * 2.2)), gap: bw >= 8 ? 3 : 1 };
}

/** Stable per note, so a book keeps its colour and height across reloads and devices. */
function hashOf(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return h >>> 0;
}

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

function topCategory(notes: Note[], categories: Map<string, Category>): string | undefined {
  const counts = new Map<string, number>();
  for (const n of notes) for (const id of n.categoryIds) counts.set(id, (counts.get(id) ?? 0) + 1);
  let best: string | undefined;
  for (const [id, count] of counts) if (!best || count > counts.get(best)!) best = id;
  return best ? categories.get(best)?.name : undefined;
}

function CoverThumb({ attachments }: { attachments: Attachment[] | undefined }) {
  const image = attachments?.find((a) => previewKind(a.mime) === 'image');
  const url = useBlobUrl(image?.sha256);
  return url ? <img className="cover-thumb" src={url} alt="" loading="lazy" /> : null;
}

/** Resurfacing mode B: a small preview beside the highlighted books. Closing it keeps the highlight. */
function RecallPanel({ picks, notes, byNote }: { picks: RecallPick[]; notes: Map<string, Note>; byNote: Map<string, Attachment[]> }) {
  const repo = useRepo();
  const navigate = useNavigate();
  const [open, setOpen] = useState(true);
  const visible = picks.filter((p) => notes.has(p.noteId));
  if (!visible.length || !open) return null;
  return (
    <aside className="recall-panel" aria-label="再会したメモ">
      <header>
        <span>再会 {visible.length}</span>
        <button type="button" className="icon-button" onClick={() => setOpen(false)} aria-label="今回は閉じる">
          <X size={14} />
        </button>
      </header>
      <ul>
        {visible.map((p) => {
          const note = notes.get(p.noteId)!;
          return (
            <li key={p.noteId}>
              <button type="button" className="recall-open" onClick={() => navigate(`/note/${note.id}`)}>
                <strong className="small">{noteTitle(note, byNote.get(note.id))}</strong>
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
    </aside>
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
  const bookmarks = useBookmarks();
  const settings = useSettings();
  const picks = useRecallPicks();
  const [ref, size] = useSize<HTMLDivElement>();
  const [view, setView] = useState<View | null>(sessionView);
  const [expanded, setExpanded] = useState<{ left: number; title: string; notes: Note[] } | null>(null);
  const drag = useRef<{ x: number; startX: number } | null>(null);
  const animation = useRef(0);

  const sorted = useMemo(() => (notes ? [...notes].sort(compareNotes) : []), [notes]);
  const baseRange = useMemo(() => monthRange(sorted, new Date()), [sorted]);
  const longRange = baseRange.count > YEAR_COLUMNS_AFTER_MONTHS;
  const range = useMemo(() => (longRange ? yearAligned(baseRange) : baseRange), [baseRange, longRange]);
  const monthColumns = useMemo(() => shelfColumns(sorted, range, 1), [sorted, range]);
  const yearColumns = useMemo(() => (longRange ? shelfColumns(sorted, range, 12) : []), [sorted, range, longRange]);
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

  /** Moves the camera smoothly so a zoom reads as approaching the same space. */
  const animateTo = useCallback(
    (target: View) => {
      cancelAnimationFrame(animation.current);
      const from = sessionView;
      if (!from || !size.width || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return setView(target);
      const half = size.width / 2;
      const fromCenter = (from.x + half) / from.w;
      const toCenter = (target.x + half) / target.w;
      const started = performance.now();
      const step = (now: number) => {
        const t = Math.min(1, (now - started) / ANIMATE_MS);
        const e = 1 - (1 - t) ** 3;
        // Width interpolates geometrically so zooming feels even at every scale.
        const w = from.w * (target.w / from.w) ** e;
        setView(t < 1 ? { w, x: (fromCenter + (toCenter - fromCenter) * e) * w - half } : target);
        if (t < 1) animation.current = requestAnimationFrame(step);
      };
      animation.current = requestAnimationFrame(step);
    },
    [size.width],
  );
  useEffect(() => () => cancelAnimationFrame(animation.current), []);

  const zoomAt = useCallback(
    (factor: number, cx = size.width / 2, smooth = false) => {
      const v = sessionView;
      if (!v) return;
      const next = clamp({ w: v.w * factor, x: 0 });
      const target = clamp({ w: next.w, x: ((v.x + cx) * next.w) / v.w - cx });
      if (smooth) animateTo(target);
      else setView(target);
    },
    [clamp, size.width, animateTo],
  );

  const showMonths = useCallback(
    (first: number, months: number) => {
      const w = size.width / months;
      animateTo(clamp({ w, x: first * w }));
      setExpanded(null);
    },
    [clamp, size.width, animateTo],
  );

  const fitAll = () => {
    animateTo({ w: fitW, x: 0, fit: true });
    setExpanded(null);
  };

  // Arriving from a note or a search result: move to that note's month and mark it.
  const focusNote = focusId ? byId.get(focusId) : undefined;
  useEffect(() => {
    if (!focusNote || !size.width) return;
    const month = monthIndex(range, new Date(focusNote.createdAt));
    animateTo(clamp({ w: FOCUS_MONTH_PX, x: (month + 0.5) * FOCUS_MONTH_PX - size.width / 2 }));
    setExpanded(null);
    // Run when the target or the viewport changes, not on every edit of the data.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusNote?.id, size.width]);

  // Non-passive wheel listener: plain wheel scrolls through time, Ctrl+wheel / pinch zooms at the cursor.
  useEffect(() => {
    const el = ref.current!;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      cancelAnimationFrame(animation.current);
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
  const yearMode = longRange && w < YEAR_MODE_BELOW;
  const level: Level = yearMode || w < TITLED_FROM ? 'spines' : w < COVERS_FROM ? 'titled' : 'covers';
  const columns = yearMode ? yearColumns : monthColumns;
  const columnWidth = (yearMode ? 12 : 1) * w;
  const visible = columns.filter((c) => c.start * w + columnWidth > x && c.start * w < x + size.width);
  const g = geometry(level, columnWidth);
  const perRow = Math.max(1, Math.floor((columnWidth - PAD * 2 + g.gap) / (g.bw + g.gap)));
  // Shelves are spread evenly over the height; books shrink toward minBh before a column overflows.
  const available = Math.max(0, size.height - LABEL_PX - FOOT_PX);
  const maxRows = Math.max(1, Math.floor(available / (g.minBh + BOARD_GAP)));
  const neededRows = Math.max(0, ...visible.map((c) => Math.ceil(c.notes.length / perRow)));
  const rows = Math.min(maxRows, Math.max(4, neededRows));
  const rowH = available / rows;
  const bh = Math.max(g.minBh, Math.min(g.bh, Math.floor(rowH - BOARD_GAP - 6)));

  // A year or less is binned by quarter month so the navigator shows the real distribution, not a few blocks.
  const binsPerMonth = range.count <= 12 ? 4 : 1;
  const totals = useMemo(() => {
    const bins = new Array<number>(range.count * binsPerMonth).fill(0);
    for (const c of monthColumns) {
      const start = c.date.getTime();
      const length = monthStart(range, c.start + 1).getTime() - start;
      for (const n of c.notes) bins[c.start * binsPerMonth + Math.min(binsPerMonth - 1, Math.floor(((new Date(n.createdAt).getTime() - start) / length) * binsPerMonth))]++;
    }
    return bins;
  }, [monthColumns, range, binsPerMonth]);
  const currentMonth = monthIndex(range, new Date());

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.target !== e.currentTarget) return;
    const step = size.width * 0.2;
    if (e.key === 'ArrowRight') setView((v) => v && clamp({ ...v, x: v.x + step }));
    else if (e.key === 'ArrowLeft') setView((v) => v && clamp({ ...v, x: v.x - step }));
    else if (e.key === '+' || e.key === '=') zoomAt(1.5, undefined, true);
    else if (e.key === '-') zoomAt(1 / 1.5, undefined, true);
    else if (e.key === '0') fitAll();
    else if (e.key === 'Home') setView((v) => v && clamp({ ...v, x: 0 }));
    else if (e.key === 'End') setView((v) => v && clamp({ ...v, x: Infinity }));
    else return;
    e.preventDefault();
  };

  // Category, bookmark and resurfacing are stated in words too, not only by colour or marks.
  const label = (n: Note) => {
    const category = categories.get(n.categoryIds[0] ?? '')?.name;
    const extra = [category, bookmarks.has(n.id) ? '栞' : '', recallReason.has(n.id) ? `再会: ${recallReason.get(n.id)}` : ''].filter(Boolean).join('・');
    return `${noteTitle(n, byNote.get(n.id))}（${formatDate(n.createdAt)}${extra ? `・${extra}` : ''}）`;
  };

  const columnTitle = (c: ShelfColumn) => {
    const y = c.date.getFullYear();
    if (c.span === 12) return `${y}年`;
    return c.date.getMonth() === 0 || c.start === 0 ? `${y}年${c.date.getMonth() + 1}月` : `${c.date.getMonth() + 1}月`;
  };

  const period = visible.length ? [visible[0].date.getFullYear(), visible[visible.length - 1].date.getFullYear()] : null;

  const renderBook = (n: Note, left: number, top: number) => {
    const h = hashOf(n.id);
    const color = `var(--book-${(h % 6) + 1})`;
    const classes = `book ${level === 'covers' ? 'cover' : 'spine'}${recallReason.has(n.id) ? ' recall' : ''}${n.id === focusId ? ' focus' : ''}`;
    const common = { type: 'button' as const, className: classes, title: label(n), 'aria-label': label(n), onClick: () => navigate(`/note/${n.id}`) };
    const ribbon = bookmarks.has(n.id) && <span className="book-ribbon" aria-hidden="true" />;
    if (level === 'covers') {
      const files = byNote.get(n.id);
      return (
        <button key={n.id} {...common} style={{ left, top, width: g.bw, height: bh, ['--book' as string]: color }}>
          {ribbon}
          <CoverThumb attachments={files} />
          <span className="cover-title">{noteTitle(n, files)}</span>
          <span className="cover-rule" />
          <span className="cover-summary">{noteSummary(n, files)}</span>
          <span className="cover-date">
            {formatDate(n.createdAt, false)}
            {n.demo ? '・デモ' : ''}
          </span>
        </button>
      );
    }
    // A small, fixed height difference per note keeps a row looking like real spines.
    const height = Math.round(bh * (1 - (Math.floor(h / 6) % 4) * 0.05));
    return (
      <button key={n.id} {...common} style={{ left, top: top + bh - height, width: g.bw, height, background: color }}>
        {ribbon}
        {level === 'titled' && <span className="book-spine-title">{noteTitle(n, byNote.get(n.id))}</span>}
        {g.bw >= 8 && <span className="book-mark" />}
      </button>
    );
  };

  const renderColumn = (c: ShelfColumn) => {
    const left = c.start * w - x;
    const { rows: packed, hidden } = packShelf(c.notes, perRow, rows);
    const slotX = (j: number) => PAD + j * (g.bw + g.gap);
    // Books stand on the board at the bottom of each shelf.
    const rowTop = (r: number) => LABEL_PX + (r + 1) * rowH - BOARD_GAP / 2 - bh;
    const shown = c.notes.length - hidden.length;
    const category = columnWidth >= 80 ? topCategory(c.notes, categories) : undefined;
    // A column cut off on the left keeps its label readable at the view's edge.
    const inset = Math.min(Math.max(0, -left), Math.max(0, columnWidth - 90));
    const isNow = c.span === 1 ? c.start === currentMonth : c.date.getFullYear() === new Date().getFullYear();
    return (
      <div key={`${c.span}-${c.start}`} className={`shelf-column ${c.start === 0 ? 'first' : ''}`} style={{ left, width: columnWidth }}>
        <button
          type="button"
          className={`column-label ${isNow ? 'now' : ''}`}
          style={{ marginLeft: inset }}
          onClick={() => (c.span === 12 ? showMonths(c.start, 12) : showMonths(Math.max(0, c.start - 1), 3))}
          aria-label={`${columnTitle(c)}、${c.notes.length}件。近づく`}
        >
          {columnTitle(c)}
        </button>
        {Array.from({ length: rows }, (_, r) => (
          <span key={r} className="shelf-board" style={{ left: PAD / 2, right: PAD / 2, top: rowTop(r) + bh + 1 }} />
        ))}
        {packed.map((row, r) => row.map((n, j) => renderBook(n, slotX(j), rowTop(r))))}
        {!!hidden.length && (
          <button
            type="button"
            className="book more"
            style={{ left: slotX(shown % perRow), top: rowTop(Math.floor(shown / perRow)), width: g.bw, height: bh }}
            title={`ほか${hidden.length}件`}
            aria-label={`${columnTitle(c)}のほか${hidden.length}件を表示`}
            onClick={() => (c.span === 12 ? showMonths(c.start, 12) : setExpanded({ left: Math.max(0, left), title: columnTitle(c), notes: c.notes }))}
          >
            {g.bw >= 18 ? `+${hidden.length}` : ''}
          </button>
        )}
        {category && (
          <span className="column-foot" style={{ marginLeft: inset }}>
            {category}
          </span>
        )}
      </div>
    );
  };

  return (
    <div className="shelf">
      <header className="shelf-head">
        <div className="shelf-brand">
          <h1>ShiOri.</h1>
          <p className="shelf-period">{period && (period[0] === period[1] ? `${period[0]}年` : `${period[0]}年〜${period[1]}年`)}</p>
        </div>
        <div className="shelf-controls">
          <button type="button" className="icon-button" onClick={compose} aria-label="新しいメモ（N）" title="新しいメモ（N）">
            <PenLine size={17} strokeWidth={1.7} />
          </button>
          <span className="sep" aria-hidden="true" />
          <button type="button" className="icon-button" onClick={fitAll} aria-label="全体俯瞰（0）" title="全体俯瞰（0）">
            <Maximize2 size={15} strokeWidth={1.7} />
          </button>
          <button type="button" className="icon-button" onClick={() => zoomAt(1 / 1.6, undefined, true)} aria-label="縮小（-）" title="縮小（-）">
            <Minus size={17} strokeWidth={1.7} />
          </button>
          <button type="button" className="icon-button" onClick={() => zoomAt(1.6, undefined, true)} aria-label="拡大（+）" title="拡大（+）">
            <Plus size={17} strokeWidth={1.7} />
          </button>
        </div>
      </header>

      <div
        ref={ref}
        className={`shelf-view level-${level}`}
        tabIndex={0}
        aria-label="時間軸の本棚。左右キーで移動、+と-で拡大縮小、0で全体"
        onKeyDown={onKeyDown}
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest('button, .recall-panel, .stack-popover')) return;
          cancelAnimationFrame(animation.current);
          drag.current = { x: e.clientX, startX: x };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (d) setView((v) => v && clamp({ ...v, x: d.startX - (e.clientX - d.x) }));
        }}
        onPointerUp={() => (drag.current = null)}
      >
        {visible.map(renderColumn)}

        {expanded && (
          <div className="stack-popover" style={{ left: Math.min(expanded.left, size.width - 320) }} role="dialog" aria-label={`${expanded.title}のメモ`}>
            <header>
              <span className="small">
                {expanded.title}・{expanded.notes.length}件
              </span>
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

        {settings.recallMode === 'gentle' && <RecallPanel picks={picks} notes={byId} byNote={byNote} />}

        {notes && !notes.length && (
          <div className="shelf-empty">
            <button type="button" onClick={compose}>
              最初の記憶を記録する
            </button>
          </div>
        )}
      </div>

      <div>
        <p className="shelf-axis" aria-hidden="true">
          <span>過去</span>
          <span>› 現在</span>
        </p>
        <Navigator
          totals={totals}
          binsPerMonth={binsPerMonth}
          view={{ w, x }}
          width={size.width}
          range={range}
          onJump={(fraction) => setView((v) => v && clamp({ ...v, x: fraction * range.count * v.w - size.width / 2 }))}
          onFit={fitAll}
        />
      </div>
    </div>
  );
}

/** Real note counts per month; months in view are drawn darker. Click or drag to move. */
function Navigator({ totals, binsPerMonth, view, width, range, onJump, onFit }: { totals: number[]; binsPerMonth: number; view: View; width: number; range: MonthRange; onJump(fraction: number): void; onFit(): void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const first = (view.x / view.w) * binsPerMonth;
  const last = ((view.x + width) / view.w) * binsPerMonth;
  useEffect(() => {
    const el = canvas.current;
    if (!el || !width) return;
    const ratio = window.devicePixelRatio || 1;
    el.width = width * ratio;
    el.height = 40 * ratio;
    const ctx = el.getContext('2d')!;
    ctx.scale(ratio, ratio);
    const style = getComputedStyle(el);
    const active = style.getPropertyValue('--sage').trim() || '#789475';
    const inactive = style.getPropertyValue('--inactive').trim() || '#ced2c8';
    const max = Math.max(1, ...totals);
    const step = width / totals.length;
    const barWidth = Math.max(1, Math.min(step * 0.7, 40));
    totals.forEach((count, i) => {
      if (!count) return;
      const h = Math.max(2, (count / max) * 38);
      ctx.fillStyle = i + 1 > first && i < last ? active : inactive;
      ctx.fillRect(i * step + (step - barWidth) / 2, 40 - h, barWidth, h);
    });
  }, [totals, width, first, last]);
  const stamp = (index: number) => {
    const d = monthStart(range, index);
    return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}`;
  };
  const jump = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    onJump((e.clientX - rect.left) / rect.width);
  };
  return (
    <div className="navigator">
      <div
        className="navigator-bars"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          jump(e);
        }}
        onPointerMove={(e) => e.buttons === 1 && jump(e)}
        aria-hidden="true"
      >
        <canvas ref={canvas} style={{ width, height: 40 }} />
      </div>
      <div className="navigator-foot">
        <span>{stamp(0)}</span>
        <span className="end">{stamp(range.count - 1)}</span>
        <button type="button" onClick={onFit}>
          全体俯瞰
        </button>
      </div>
    </div>
  );
}
