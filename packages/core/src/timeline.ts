import type { Note } from './types';

/**
 * SHELF-01: every calendar month gets the same width at a given zoom; a note's
 * horizontal position inside its month is proportional to its time within it.
 * Positions depend only on createdAt, so editing or viewing never moves a note.
 */
export interface MonthRange {
  startYear: number;
  startMonth: number;
  count: number;
}

export type ZoomLevel = 'overview' | 'dots' | 'titles' | 'cards';

export function levelFor(monthWidth: number): ZoomLevel {
  if (monthWidth < 16) return 'overview';
  if (monthWidth < 260) return 'dots';
  if (monthWidth < 900) return 'titles';
  return 'cards';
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

/** Position of each note in month units (month index + fraction); multiply by the month width for pixels. */
export function notePositions(sorted: Note[], range: MonthRange): Float64Array {
  return Float64Array.from(sorted, (note) => timeX(range, 1, new Date(note.createdAt)));
}

export interface Stack {
  slot: number;
  x: number;
  notes: Note[];
}

/**
 * Groups notes that fall into the same horizontal slot so dense periods stack
 * vertically (SHELF-03). `sorted` must be ordered by compareNotes.
 */
export function buildStacks(sorted: Note[], positions: Float64Array, monthWidth: number, slotWidth: number): Stack[] {
  const stacks: Stack[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const slot = Math.floor((positions[i] * monthWidth) / slotWidth);
    const top = stacks[stacks.length - 1];
    if (top?.slot === slot) top.notes.push(sorted[i]);
    else stacks.push({ slot, x: slot * slotWidth, notes: [sorted[i]] });
  }
  return stacks;
}

export function monthCounts(notes: Note[], range: MonthRange): number[] {
  const counts = new Array<number>(range.count).fill(0);
  for (const note of notes) {
    const i = monthIndex(range, new Date(note.createdAt));
    if (i >= 0 && i < range.count) counts[i]++;
  }
  return counts;
}
