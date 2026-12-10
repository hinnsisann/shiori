import type { Attachment, Note } from './types';

export const uuid = (): string => crypto.randomUUID();

export function normalize(text: string): string {
  return text.normalize('NFKC').toLowerCase();
}

function firstLine(text: string): string {
  return text.trim().split('\n', 1)[0].trim();
}

function clip(text: string, max: number): string {
  const chars = Array.from(text);
  return chars.length > max ? chars.slice(0, max).join('') + '…' : text;
}

/** NOTE-02: manual title, else the start of the original text, else the first file name. */
export function noteTitle(note: Note, attachments: Attachment[] = []): string {
  if (note.titleOverride?.trim()) return note.titleOverride.trim();
  const line = firstLine(note.body);
  if (line) return clip(line, 40);
  if (attachments.length) return attachments[0].name;
  return '（無題）';
}

/** NOTE-02: a short excerpt of the original text. Never an AI summary. */
export function noteSummary(note: Note, attachments: Attachment[] = []): string {
  if (note.summaryOverride?.trim()) return note.summaryOverride.trim();
  const flat = note.body.replace(/\s+/g, ' ').trim();
  if (flat) return clip(flat, 120);
  return attachments.map((a) => `${a.name}（${a.mime || '不明な形式'}）`).join('、');
}

const URL_PATTERN = /https?:\/\/[^\s<>"'）」』】]+/g;

export type TextPart = { kind: 'text'; text: string } | { kind: 'url'; text: string };

/** Splits text so only http(s) URLs become links; everything else stays plain text. */
export function splitUrls(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let last = 0;
  for (const match of text.matchAll(URL_PATTERN)) {
    const index = match.index ?? 0;
    if (index > last) parts.push({ kind: 'text', text: text.slice(last, index) });
    parts.push({ kind: 'url', text: match[0] });
    last = index + match[0].length;
  }
  if (last < text.length) parts.push({ kind: 'text', text: text.slice(last) });
  return parts;
}

/** Rejects javascript:, data: and every other scheme that is not plain web. */
export function isSafeUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

/** File name safe for downloads and ZIP entries on every OS. */
export function safeFileName(name: string, fallback = 'file'): string {
  const cleaned = name
    .normalize('NFKC')
    // eslint-disable-next-line no-control-regex -- control characters are exactly what must be removed
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, 120);
  return cleaned || fallback;
}

export async function sha256Hex(data: Blob | ArrayBuffer | Uint8Array): Promise<string> {
  let buffer: ArrayBuffer | Uint8Array;
  if (data instanceof Blob) buffer = await data.arrayBuffer();
  else buffer = data;
  const digest = await crypto.subtle.digest('SHA-256', buffer as BufferSource);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export function currentTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
}

export function formatDate(iso: string, withTime = true): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  const date = `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())}`;
  return withTime ? `${date} ${pad(d.getHours())}:${pad(d.getMinutes())}` : date;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

/** Creation order, then id: independent of edits, so nothing reorders itself. */
export function compareNotes(a: Note, b: Note): number {
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}
