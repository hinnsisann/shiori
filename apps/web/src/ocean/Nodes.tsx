import { memo, useEffect, useRef, useState } from 'react';
import { EXCERPT_CHARS, ZONE_HEAD, formatDate, noteTitle } from '@shiori/core';
import type { Attachment, BookmarkColor, Note, Workspace, WorkspaceNode } from '@shiori/core';
import { useRepo, useThumbUrl } from '../app/context';
import { previewKind } from '../app/files';
import { stickyText, textClass } from './sticky';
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
  const url = useThumbUrl(attachment.sha256);
  return url ? <img className="node-thumb" src={url} alt={attachment.name} decoding="async" draggable={false} /> : <span className="node-thumb" />;
}

/** The state classes of a node as one string, so an unchanged node is not drawn again while panning. */
export const stateClass = (f: { selected: boolean; recall: boolean; highlight: boolean }) => `${f.selected ? ' selected' : ''}${f.recall ? ' recall' : ''}${f.highlight ? ' highlight' : ''}`;

function box(item: Item) {
  return { left: item.x - item.w / 2, top: item.y - item.h / 2, width: item.w, height: item.h };
}

export const MemoryNode = memo(function MemoryNode({ item, note, files, state, mark }: { item: Item; note: Note; files: Attachment[]; state: string; mark?: BookmarkColor }) {
  const image = files.find((a) => previewKind(a.mime) === 'image');
  const audio = files.find((a) => previewKind(a.mime) === 'audio');
  const other = !image && !audio ? files[0] : undefined;
  const { heading, text } = stickyText(note, files);
  return (
    <div className={`node sticky node-${item.variant}${textClass(note)}${state}`} style={box(item)} data-item={item.id} data-mark={mark} role="button" tabIndex={-1} aria-label={`${noteTitle(note, files)}（${formatDate(note.createdAt, false)}）${mark ? '・栞' : ''}`}>
      {image && <Thumb attachment={image} />}
      {audio && <Waveform hash={audio.sha256} name={audio.name} />}
      {other && <div className="node-file">{other.name}</div>}
      {heading && <div className="node-heading">{heading}</div>}
      {text && <div className="node-text">{text}</div>}
      <div className="node-date">
        {formatDate(note.createdAt, false)}
        {note.demo && <span className="node-tag">デモ</span>}
      </div>
    </div>
  );
});

/**
 * Rev.2.2 03: the title band of a zone. Only the band answers to the pointer; the rest of
 * the zone is open ground, so dragging there moves the camera like anywhere else (03.1).
 */
export const ZoneHead = memo(function ZoneHead({ item, title, role, state }: { item: Item; title: string; role: string; state: string }) {
  return (
    <div className={`zone-head${state}`} style={{ left: item.x - item.w / 2, top: item.y - item.h / 2, width: item.w, height: ZONE_HEAD }} data-item={item.id} role="button" tabIndex={-1} aria-label={`${title}（${role}）`}>
      <div className="zone-title">{title}</div>
      <div className="zone-role">{role}</div>
    </div>
  );
});

/** A workspace from before Rev.2.2 for the moment until it is given its zone. */
export const WorkspaceLabel = memo(function WorkspaceLabel({ item, workspace, state }: { item: Item; workspace: Workspace; state: string }) {
  return (
    <div className={`node node-workspace${state}`} style={box(item)} data-item={item.id} role="button" tabIndex={-1} aria-label={`作業場 ${workspace.name}`}>
      {workspace.name}
    </div>
  );
});

const KIND_LABEL: Record<WorkspaceNode['kind'], string> = { note: '', text: '', question: '問い', source: '資料', file: 'ファイル' };

/** A card placed in a workspace: a reference to a note (↗), or free text written there. */
export const CardNode = memo(function CardNode({ item, card, note, files, state }: { item: Item; card: WorkspaceNode; note: Note | undefined; files: Attachment[]; state: string }) {
  if (card.kind === 'note' && note) {
    const text = note.body.trim();
    return (
      <div className={`node node-ref${item.focal ? ' focal' : ''}${state}`} style={box(item)} data-item={item.id} role="button" tabIndex={-1} aria-label={`${item.focal ? '中心の思考' : '参照'} ${noteTitle(note, files)}`}>
        <div className="node-date">
          <span aria-hidden="true">↗</span> {item.focal ? '中心の思考' : '参照'}・{formatDate(note.createdAt, false)}
        </div>
        {text ? <div className="node-text">{text.length > EXCERPT_CHARS ? `${text.slice(0, EXCERPT_CHARS)}…` : text}</div> : <span className="node-file">{noteTitle(note, files)}</span>}
      </div>
    );
  }
  return (
    <div className={`node node-card${state}`} style={box(item)} data-item={item.id} role="button" tabIndex={-1} aria-label={card.text || KIND_LABEL[card.kind]}>
      {KIND_LABEL[card.kind] && <div className="node-date">{KIND_LABEL[card.kind]}</div>}
      <div className="node-text">{card.text || card.url}</div>
    </div>
  );
});
