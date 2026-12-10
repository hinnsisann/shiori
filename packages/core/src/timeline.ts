import type { Note } from './types';

/**
 * SHELF-01: every calendar month gets the same width at a given zoom, and a
 * note belongs to the month it was created in. Placement depends only on
 * createdAt, so editing or viewing never moves a note.
 */
export interface MonthRange {
  startYear: number;
  startMonth: number;
  count: number;
}

export function compareNotes(a: Note, b: Note): number {
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function monthRange(notes: Note[], now: Date): MonthRange {
  let first = now;
  let last = now;
  for (const note of notes) {
    const d = new Date(note.createdAt);
    if (d < first) first = d;
    if (d > last) last = d;
  }
  const count = (last.getFullYear() - first.getFullYear()) * 12 + last.getMonth() - first.getMonth() + 1;
  return { startYear: first.getFullYear(), startMonth: first.getMonth(), count };
}

export function monthStart(range: MonthRange, index: number): Date {
  return new Date(range.startYear, range.startMonth + index, 1);
}

export function monthIndex(range: MonthRange, date: Date): number {
  return (date.getFullYear() - range.startYear) * 12 + date.getMonth() - range.startMonth;
}

export function timeX(range: MonthRange, monthWidth: number, date: Date): number {
  const index = monthIndex(range, date);
  const start = monthStart(range, index).getTime();
  const end = monthStart(range, index + 1).getTime();
  return (index + (date.getTime() - start) / (end - start)) * monthWidth;
}

export function xToDate(range: MonthRange, monthWidth: number, x: number): Date {
  const index = Math.floor(x / monthWidth);
  const start = monthStart(range, index).getTime();
  const end = monthStart(range, index + 1).getTime();
  return new Date(start + (x / monthWidth - index) * (end - start));
}

/** Periods longer than this are shown one calendar year per column (PC home spec 09). */
export const YEAR_COLUMNS_AFTER_MONTHS = 24;

/** Widens a range to whole calendar years, so that every year column spans the same 12 months. */
export function yearAligned(range: MonthRange): MonthRange {
  const endYear = range.startYear + Math.floor((range.startMonth + range.count - 1) / 12);
  return { startYear: range.startYear, startMonth: 0, count: (endYear - range.startYear + 1) * 12 };
}

export interface ShelfColumn {
  /** Month index where the column starts. */
  start: number;
  /** Months covered: 1, or 12 for a year column. */
  span: number;
  date: Date;
  notes: Note[];
}

/**
 * One column per month, or per year (span 12, on a yearAligned range). Every
 * period keeps its column even when empty, and columns never depend on how
 * many notes they hold. `sorted` must be ordered by compareNotes.
 */
export function shelfColumns(sorted: Note[], range: MonthRange, span: 1 | 12): ShelfColumn[] {
  const columns: ShelfColumn[] = [];
  for (let start = 0; start < range.count; start += span) columns.push({ start, span, date: monthStart(range, start), notes: [] });
  for (const note of sorted) columns[Math.floor(monthIndex(range, new Date(note.createdAt)) / span)]?.notes.push(note);
  return columns;
}

export interface PackedShelf {
  rows: Note[][];
  /** Notes that did not fit; the last slot is left for a marker leading to them. */
  hidden: Note[];
}

/** Places books left to right, top shelf first, in creation order. */
export function packShelf(notes: Note[], perRow: number, rows: number): PackedShelf {
  const capacity = perRow * rows;
  const shown = notes.length <= capacity ? notes.length : Math.max(0, capacity - 1);
  const packed: Note[][] = [];
  for (let i = 0; i < shown; i += perRow) packed.push(notes.slice(i, Math.min(i + perRow, shown)));
  return { rows: packed, hidden: notes.slice(shown) };
}

export function monthCounts(notes: Note[], range: MonthRange): number[] {
  const counts = new Array<number>(range.count).fill(0);
  for (const note of notes) {
    const i = monthIndex(range, new Date(note.createdAt));
    if (i >= 0 && i < range.count) counts[i]++;
  }
  return counts;
}
