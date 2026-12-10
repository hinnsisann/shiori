import { memo, useEffect, useRef, useState } from 'react';
import { EXCERPT_CHARS, formatDate, noteTitle } from '@shiori/core';
import type { Attachment, Concept, Note, Workspace, WorkspaceNode } from '@shiori/core';
import { useBlobUrl, useRepo } from '../app/context';
import { previewKind } from '../app/files';
import type { Item } from './useWorld';

/** Peaks decoded once per file; real audio only, never a drawn imitation (UI-05). */
const peaksCache = new Map<string, number[] | null>();

function Waveform({ hash, name }: { hash: string; name: string }) {
  const repo = useRepo();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [peaks, setPeaks] = useState(() => peaksCache.get(hash));
  useEffect(() => {
    if (peaks !== undefined) return;
    let cancelled = false;
    void (async () => {
      try {
        const blob = await repo.getBlob(hash);
        if (!blob) throw new Error('missing');
        const context = new OfflineAudioContext(1, 1, 44100);
        const audio = await context.decodeAudioData(await blob.arrayBuffer());
        const data = audio.getChannelData(0);
        const bins = 64;
        const size = Math.max(1, Math.floor(data.length / bins));
        const result = Array.from({ length: bins }, (_, i) => {
          let max = 0;
          for (let j = i * size; j < Math.min(data.length, (i + 1) * size); j++) max = Math.max(max, Math.abs(data[j]));
          return max;
        });
        peaksCache.set(hash, result);
        if (!cancelled) setPeaks(result);
      } catch {
        peaksCache.set(hash, null);
        if (!cancelled) setPeaks(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [repo, hash, peaks]);
  useEffect(() => {
    const el = canvas.current;
    if (!el || !peaks) return;
    const ctx = el.getContext('2d')!;
    const max = Math.max(...peaks, 1e-6);
    ctx.clearRect(0, 0, el.width, el.height);
    ctx.fillStyle = '#444444';
    peaks.forEach((p, i) => {
      const h = Math.max(1, (p / max) * el.height);
      ctx.fillRect(i * 3, (el.height - h) / 2, 2, h);
    });
  }, [peaks]);
  return peaks ? <canvas ref={canvas} className="node-wave" width={192} height={36} aria-label={`${name} の波形`} /> : <span className="node-file">♪ {name}</span>;
}

function Thumb({ attachment }: { attachment: Attachment }) {
  const url = useBlobUrl(attachment.sha256);
  return url ? <img className="node-thumb" src={url} alt={attachment.name} loading="lazy" draggable={false} /> : <span className="node-thumb" />;
}

export interface NodeFlags {
  selected: boolean;
  recall: boolean;
  highlight: boolean;
  bookmarked: boolean;
}

const cls = (base: string, f: NodeFlags) => `${base}${f.selected ? ' selected' : ''}${f.recall ? ' recall' : ''}${f.highlight ? ' highlight' : ''}`;

function box(item: Item) {
  return { left: item.x - item.w / 2, top: item.y - item.h / 2, width: item.w, height: item.h };
}

export const MemoryNode = memo(function MemoryNode({ item, note, files, flags }: { item: Item; note: Note; files: Attachment[]; flags: NodeFlags }) {
  const image = files.find((a) => previewKind(a.mime) === 'image');
  const audio = files.find((a) => previewKind(a.mime) === 'audio');
  const other = !image && !audio ? files[0] : undefined;
  const text = note.body.trim();
  const title = noteTitle(note, files);
  // A title the user set is shown above the text; one derived from the text is not repeated (NOTE-03).
  const heading = note.titleOverride ? title : null;
  return (
    <div className={cls(`node node-${item.variant}`, flags)} style={box(item)} data-item={item.id} role="button" tabIndex={-1} aria-label={`${title}（${formatDate(note.createdAt, false)}）`}>
      <div className="node-date">
        {formatDate(note.createdAt, false)}
        {note.demo && <span className="node-tag">デモ</span>}
        {flags.bookmarked && <span className="node-mark" aria-label="栞">栞</span>}
      </div>
      {image && <Thumb attachment={image} />}
      {audio && <Waveform hash={audio.sha256} name={audio.name} />}
      {other && <span className="node-file">{other.name}</span>}
      {heading && <div className="node-heading">{heading}</div>}
      {text && <div className="node-text">{text.length > EXCERPT_CHARS ? `${text.slice(0, EXCERPT_CHARS)}…` : text}</div>}
    </div>
  );
});

export const ConceptNode = memo(function ConceptNode({ item, concept, flags }: { item: Item; concept: Concept; flags: NodeFlags }) {
  const step = concept.sections.nextActions?.split('\n')[0];
  return (
    <div className={cls(`node node-concept${concept.status === 'candidate' ? ' proposal' : ''}`, flags)} style={box(item)} data-item={item.id} role="button" tabIndex={-1} aria-label={`構想 ${concept.name}`}>
      <div className="node-date">{concept.status === 'candidate' ? '提案（未採用）' : '構想'}</div>
      <div className="node-heading">{concept.name}</div>
      {concept.summary && <div className="node-text">{concept.summary}</div>}
      {step && <div className="node-step">最初の一歩：{step}</div>}
    </div>
  );
});

export const WorkspaceLabel = memo(function WorkspaceLabel({ item, workspace, flags }: { item: Item; workspace: Workspace; flags: NodeFlags }) {
  return (
    <div className={cls('node node-workspace', flags)} style={box(item)} data-item={item.id} role="button" tabIndex={-1} aria-label={`作業場 ${workspace.name}`}>
      {workspace.name}
    </div>
  );
});

const KIND_LABEL: Record<WorkspaceNode['kind'], string> = { note: '', text: '', question: '問い', source: '資料', file: 'ファイル' };

/** A card placed in a workspace: a reference to a note (↗), or free text written there. */
export const CardNode = memo(function CardNode({ item, card, note, files, flags }: { item: Item; card: WorkspaceNode; note: Note | undefined; files: Attachment[]; flags: NodeFlags }) {
  if (card.kind === 'note' && note) {
    const text = note.body.trim();
    return (
      <div className={cls('node node-ref', flags)} style={box(item)} data-item={item.id} role="button" tabIndex={-1} aria-label={`参照 ${noteTitle(note, files)}`}>
        <div className="node-date">
          <span aria-hidden="true">↗</span> 参照・{formatDate(note.createdAt, false)}
        </div>
        {text ? <div className="node-text">{text.length > EXCERPT_CHARS ? `${text.slice(0, EXCERPT_CHARS)}…` : text}</div> : <span className="node-file">{noteTitle(note, files)}</span>}
      </div>
    );
  }
  return (
    <div className={cls('node node-card', flags)} style={box(item)} data-item={item.id} role="button" tabIndex={-1} aria-label={card.text || KIND_LABEL[card.kind]}>
      {KIND_LABEL[card.kind] && <div className="node-date">{KIND_LABEL[card.kind]}</div>}
      <div className="node-text">{card.text || card.url}</div>
    </div>
  );
});
