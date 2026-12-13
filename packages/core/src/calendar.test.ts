import { describe, expect, it } from 'vitest';
import { dayKey, density, groupByDay, monthGrid, neighbours } from './index';

const n = (id: string, createdAt: string, createdTimeZone = 'Asia/Tokyo') => ({ id, createdAt, createdTimeZone });

describe('calendar', () => {
  it('counts a note on the day it was written where it was written, once', () => {
    // 23:30 in Tokyo on 10 December is 14:30 UTC the same day; 00:30 Tokyo on the 11th is still the 10th in UTC.
    expect(dayKey('2026-12-10T14:30:00.000Z', 'Asia/Tokyo')).toBe('2026-12-10');
    expect(dayKey('2026-12-10T15:30:00.000Z', 'Asia/Tokyo')).toBe('2026-12-11');
    expect(dayKey('2026-12-10T15:30:00.000Z', 'Not/AZone')).toMatch(/^2026-12-1[01]$/);
    const days = groupByDay([n('b', '2026-12-10T15:30:00.000Z'), n('a', '2026-12-10T01:00:00.000Z'), n('c', '2026-12-10T02:00:00.000Z')]);
    expect([...days.keys()]).toEqual(['2026-12-10', '2026-12-11']);
    expect(days.get('2026-12-10')!.map((x) => x.id)).toEqual(['a', 'c']);
    expect([...days.values()].flat()).toHaveLength(3);
  });

  it('lays out a month from Monday, and grades how much was written', () => {
    const weeks = monthGrid(2026, 12);
    // 1 December 2026 is a Tuesday.
    expect(weeks[0].slice(0, 2)).toEqual([null, '2026-12-01']);
    expect(weeks.flat().filter(Boolean)).toHaveLength(31);
    expect([0, 1, 2, 3, 9].map(density)).toEqual([0, 1, 2, 2, 3]);
  });

  it('gives a few notes before and after one, in time order', () => {
    const notes = ['01', '02', '03', '04', '05'].map((d) => n(d, `2026-12-${d}T00:00:00.000Z`));
    expect(neighbours(notes, '03', 1)).toEqual({ before: [notes[1]], after: [notes[3]] });
    expect(neighbours(notes, '01', 2).before).toEqual([]);
  });
});
