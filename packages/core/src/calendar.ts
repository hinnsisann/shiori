/**
 * Calendar (SPEC_CALENDAR): time as a way back to notes, not a planner. Everything here is
 * derived from each note's createdAt; nothing is stored and nothing has to be entered.
 */
import type { Note } from './types';

const formatters = new Map<string, Intl.DateTimeFormat>();

/**
 * The calendar day a note was written on, in the time zone it was written in, so a note made
 * at 23:30 in Tokyo stays on that day wherever it is read later. One note, one day.
 */
export function dayKey(iso: string, timeZone?: string): string {
  const zone = timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone;
  let f = formatters.get(zone);
  if (!f) {
    try {
      f = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' });
    } catch {
      f = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' });
    }
    formatters.set(zone, f);
  }
  return f.format(new Date(iso));
}

export const noteDay = (n: Pick<Note, 'createdAt' | 'createdTimeZone'>) => dayKey(n.createdAt, n.createdTimeZone);

/** Notes per day, each day's notes in the order they were written. */
export function groupByDay<T extends Pick<Note, 'createdAt' | 'createdTimeZone'>>(notes: T[]): Map<string, T[]> {
  const days = new Map<string, T[]>();
  for (const n of [...notes].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    const key = noteDay(n);
    days.set(key, [...(days.get(key) ?? []), n]);
  }
  return days;
}

/** 3-2: how much was written, as 0–3 marks; the exact count is given beside it in words. */
export const density = (count: number) => (count === 0 ? 0 : count === 1 ? 1 : count <= 3 ? 2 : 3);

/** The weeks of a month, Monday first, as day keys; days of other months are null. */
export function monthGrid(year: number, month: number): (string | null)[][] {
  const first = new Date(Date.UTC(year, month - 1, 1));
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const lead = (first.getUTCDay() + 6) % 7;
  const cells: (string | null)[] = [...Array(lead).fill(null)];
  for (let d = 1; d <= days; d++) cells.push(`${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
  while (cells.length % 7) cells.push(null);
  const weeks: (string | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

/**
 * 4-1: the notes written just before and just after one, by time alone — a few at first, more
 * on request. Time order says nothing about whether they are related.
 */
export function neighbours<T extends Pick<Note, 'id' | 'createdAt'>>(notes: T[], id: string, count: number): { before: T[]; after: T[] } {
  const sorted = [...notes].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const i = sorted.findIndex((n) => n.id === id);
  if (i < 0) return { before: [], after: [] };
  return { before: sorted.slice(Math.max(0, i - count), i), after: sorted.slice(i + 1, i + 1 + count) };
}

/** Days between two instants, whole and absolute. */
export const daysApart = (a: string, b: string) => Math.round(Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000);
