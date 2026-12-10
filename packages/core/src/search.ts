import { normalize } from './text';
import type { Attachment, Category, Note } from './types';

export interface SearchFilters {
  /** Local dates, YYYY-MM-DD, inclusive. */
  from?: string;
  to?: string;
  categoryId?: string;
  bookmarkedOnly?: boolean;
  /** Notes with an attachment whose MIME type starts with this, e.g. 'image/' (FIND-02). */
  attachmentPrefix?: string;
  connectedOnly?: boolean;
}

export interface SearchContext {
  attachmentsByNote: Map<string, Attachment[]>;
  categories: Map<string, Category>;
  bookmarked: Set<string>;
  /** Notes with at least one link; needed for connectedOnly. */
  connected?: Set<string>;
}

export interface Snippet {
  before: string;
  match: string;
  after: string;
}

export interface SearchHit {
  note: Note;
  snippet: Snippet | null;
}

export function parseTerms(query: string): string[] {
  return normalize(query).split(/\s+/).filter(Boolean);
}

function localDate(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Normalizes per code point and remembers where each normalized character came
 * from, so a match in normalized text can be shown in the original text.
 */
function normalizeWithMap(text: string): { text: string; origin: number[] } {
  let out = '';
  const origin: number[] = [];
  let index = 0;
  for (const ch of text) {
    const n = normalize(ch);
    out += n;
    for (let i = 0; i < n.length; i++) origin.push(index);
    index += ch.length;
  }
  origin.push(index);
  return { text: out, origin };
}

export function makeSnippet(body: string, terms: string[], radius = 40): Snippet | null {
  const mapped = normalizeWithMap(body);
  for (const term of terms) {
    const at = mapped.text.indexOf(term);
    if (at < 0) continue;
    const start = mapped.origin[at];
    const end = mapped.origin[at + term.length];
    const from = Math.max(0, start - radius);
    const to = Math.min(body.length, end + radius);
    return {
      before: (from > 0 ? '…' : '') + body.slice(from, start).replace(/\s+/g, ' '),
      match: body.slice(start, end),
      after: body.slice(end, to).replace(/\s+/g, ' ') + (to < body.length ? '…' : ''),
    };
  }
  return null;
}

/**
 * Linear scan over a per-revision cache of normalized text. Kept deliberately
 * simple: substring AND search is what V1 promises (NOTE-05).
 */
export class SearchIndex {
  private cache = new Map<string, { rev: string; text: string }>();

  private haystack(note: Note, attachments: Attachment[]): string {
    const cached = this.cache.get(note.id);
    if (cached?.rev === note.rev) return cached.text;
    const text = normalize(
      [note.titleOverride ?? '', note.summaryOverride ?? '', note.body, ...attachments.map((a) => a.name)].join('\n'),
    );
    this.cache.set(note.id, { rev: note.rev, text });
    return text;
  }

  search(notes: Note[], ctx: SearchContext, query: string, filters: SearchFilters = {}, limit = 300): SearchHit[] {
    const terms = parseTerms(query);
    const hits: SearchHit[] = [];
    for (const note of notes) {
      if (note.deletedAt) continue;
      if (filters.categoryId && !note.categoryIds.includes(filters.categoryId)) continue;
      if (filters.bookmarkedOnly && !ctx.bookmarked.has(note.id)) continue;
      if (filters.connectedOnly && !ctx.connected?.has(note.id)) continue;
      if (filters.attachmentPrefix && !(ctx.attachmentsByNote.get(note.id) ?? []).some((a) => a.mime.startsWith(filters.attachmentPrefix!))) continue;
      if (filters.from || filters.to) {
        const day = localDate(note.createdAt);
        if (filters.from && day < filters.from) continue;
        if (filters.to && day > filters.to) continue;
      }
      if (terms.length) {
        const hay = this.haystack(note, ctx.attachmentsByNote.get(note.id) ?? []);
        const categoryNames = note.categoryIds.map((id) => normalize(ctx.categories.get(id)?.name ?? '')).join('\n');
        if (!terms.every((t) => hay.includes(t) || categoryNames.includes(t))) continue;
      }
      hits.push({ note, snippet: null });
    }
    hits.sort((a, b) => (a.note.createdAt < b.note.createdAt ? 1 : a.note.createdAt > b.note.createdAt ? -1 : a.note.id < b.note.id ? 1 : -1));
    const limited = hits.slice(0, limit);
    if (terms.length) for (const hit of limited) hit.snippet = makeSnippet(hit.note.body, terms);
    return limited;
  }
}
