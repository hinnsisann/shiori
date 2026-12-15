import { noteTitle, noteVariant, stickyWidth } from '@shiori/core';
import type { Attachment, Note } from '@shiori/core';
import { previewKind } from '../app/files';

/** A first line longer than this is a paragraph rather than a heading. */
const HEADING_CHARS = 40;

/** What a sticky note shows: the whole text, with its first line or chosen name as the heading. */
export function stickyText(note: Note, files: Attachment[]): { heading: string; text: string } {
  const body = note.body.trim();
  const override = note.titleOverride?.trim();
  if (override) return { heading: override, text: body };
  if (!body) return { heading: noteTitle(note, files), text: '' };
  const end = body.indexOf('\n');
  const first = end < 0 ? body : body.slice(0, end);
  if (first.length > HEADING_CHARS) return { heading: '', text: body };
  return { heading: first.trim(), text: end < 0 ? '' : body.slice(end).trim() };
}

export const textClass = (note: Pick<Note, 'textSize' | 'textBold'>) => `${note.textSize && note.textSize !== 'normal' ? ` text-${note.textSize}` : ''}${note.textBold ? ' text-bold' : ''}`;

/** Changes whenever what the sticky shows may have changed, so its size is measured again. Raise the leading number when the sticky's own layout or type changes. */
export const fitKey = (note: Note, files: Attachment[]) => `1:${note.rev}:${files.length}`;

let probe: HTMLDivElement | null = null;

/**
 * The size at which a note shows all of its text, taken from the browser's own line breaking:
 * an estimate from the number of characters either cuts the last lines or leaves a gap.
 * The elements and classes match `MemoryNode`.
 */
export function measureSticky(note: Note, files: Attachment[]): { w: number; h: number; fitFor: string } {
  if (!probe) {
    probe = document.createElement('div');
    probe.setAttribute('aria-hidden', 'true');
    document.body.append(probe);
  }
  const w = stickyWidth(noteVariant(note, files), note.body, note.textSize);
  probe.className = `node sticky sticky-probe${textClass(note)}`;
  probe.style.width = `${w}px`;
  const part = (className: string, text = '') => {
    const el = document.createElement('div');
    el.className = className;
    el.textContent = text;
    return el;
  };
  const kinds = files.map((a) => previewKind(a.mime));
  const { heading, text } = stickyText(note, files);
  const parts: HTMLElement[] = [];
  if (kinds.includes('image')) parts.push(part('node-thumb'));
  if (kinds.includes('audio')) parts.push(part('node-wave'));
  if (files.length && !kinds.includes('image') && !kinds.includes('audio')) parts.push(part('node-file', files[0].name));
  if (heading) parts.push(part('node-heading', heading));
  if (text) parts.push(part('node-text', text));
  parts.push(part('node-date', '2026/12/31'));
  probe.replaceChildren(...parts);
  return { w, h: Math.ceil(probe.getBoundingClientRect().height), fitFor: fitKey(note, files) };
}
