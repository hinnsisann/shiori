import { memo, useEffect, useRef, useState } from 'react';
import { BUILTIN_FORMS, CONCEPT_STATE_LABEL, EXCERPT_CHARS, ZONE_HEAD, formatDate, noteTitle } from '@shiori/core';
import type { Attachment, Concept, Note, Readiness, Workspace, WorkspaceNode } from '@shiori/core';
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
  // SPEC_STUDIO 2-2: a sticky note — its title, then the start of the rest, then when it was
  // written. A title taken from the first line is not repeated in the text below it.
  const rest = note.titleOverride ? text : text.split('\n').slice(1).join('\n').trim() || (title === text ? '' : text);
  return (
    <div className={cls(`node sticky node-${item.variant}`, flags)} style={box(item)} data-item={item.id} role="button" tabIndex={-1} aria-label={`${title}（${formatDate(note.createdAt, false)}）`}>
      {image && <Thumb attachment={image} />}
      {audio && <Waveform hash={audio.sha256} name={audio.name} />}
      {other && <span className="node-file">{other.name}</span>}
      <div className="node-heading">{title}</div>
      {rest && <div className="node-text">{rest.length > EXCERPT_CHARS ? `${rest.slice(0, EXCERPT_CHARS)}…` : rest}</div>}
      <div className="node-date">
        {formatDate(note.createdAt, false)}
        {note.demo && <span className="node-tag">デモ</span>}
        {flags.bookmarked && <span className="node-mark" aria-label="栞">栞</span>}
      </div>
    </div>
  );
});

/** Rev.2.2 08.5: name, one line of what it is, where it stands, and GO only when it really is ready. */
export interface CreativeActions {
  /** Short titles of the notes the seed came from. */
  sources: string[];
  onAccept(): void;
  onOther(): void;
}

export function ConceptNode({ item, concept, readiness, flags, onGo, creative }: { item: Item; concept: Concept; readiness: Readiness; flags: NodeFlags; onGo(): void; creative?: CreativeActions }) {
  const form = concept.form ? BUILTIN_FORMS.find((f) => f.id === concept.form) : undefined;
  if (concept.form) return <CreativeNode item={item} concept={concept} readiness={readiness} flags={flags} onGo={onGo} formName={form?.name ?? '自分の形式'} creative={creative} />;
  const step = concept.sections.nextActions?.split('\n')[0];
  const proposal = readiness.state === 'proposal';
  return (
    <div className={cls(`node node-concept${proposal ? ' proposal' : ''}`, flags)} style={box(item)} data-item={item.id} role="button" tabIndex={-1} aria-label={`構想 ${concept.name}（${CONCEPT_STATE_LABEL[readiness.state]}）`}>
      <div className="node-date">{CONCEPT_STATE_LABEL[readiness.state]}</div>
      <div className="node-heading">{concept.name}</div>
      {concept.summary && <div className="node-text">{concept.summary.split('\n')[0]}</div>}
      {step && <div className="node-step">最初の一歩：{step}</div>}
      {readiness.state === 'ready' && (
        <button type="button" className="go-button ui" onClick={onGo} title="開始資料を確かめて、この構想を始める">
          GO
        </button>
      )}
    </div>
  );
}

/**
 * Rev.2.3 03.2: a creative seed in the harbor shows its own kind of preview — a character's core,
 * a story's opening, a manga's panels — as text, and says so; nothing that was not made is shown.
 */
function CreativeNode({ item, concept, readiness, flags, onGo, formName, creative }: { item: Item; concept: Concept; readiness: Readiness; flags: NodeFlags; onGo(): void; formName: string; creative?: CreativeActions }) {
  const form = BUILTIN_FORMS.find((f) => f.id === concept.form);
  const preview = (concept.blocks ?? []).find((b) => b.key === form?.previewKey && b.text.trim()) ?? (concept.blocks ?? []).find((b) => b.text.trim());
  const proposal = readiness.state === 'proposal';
  return (
    <div className={cls(`node node-concept node-creative${proposal ? ' proposal' : ''}`, flags)} style={box(item)} data-item={item.id} role="button" tabIndex={-1} aria-label={`${formName} ${concept.name}（${CONCEPT_STATE_LABEL[readiness.state]}）`}>
      <div className="node-date">
        {formName}・{proposal ? (concept.origin === 'ai' ? 'AI からの提案' : '未採用の案') : CONCEPT_STATE_LABEL[readiness.state]}
      </div>
      <div className="node-heading">{concept.name}</div>
      {concept.summary && <div className="node-text">{concept.summary.split('\n')[0]}</div>}
      {preview && (
        <div className="node-preview">
          <span className="node-preview-label">{preview.label}（文章）</span>
          {preview.text.split('\n')[0].slice(0, 80)}
        </div>
      )}
      {!!creative?.sources.length && <div className="node-sources">使用した記憶：{creative.sources.slice(0, 3).join(' / ')}{creative.sources.length > 3 ? ` ほか${creative.sources.length - 3}件` : ''}</div>}
      {proposal && concept.creative?.rationale && <div className="node-sources">{concept.creative.rationale.split(/(?<=。)/)[0].slice(0, 70)}</div>}
      {concept.firstAction && !proposal && <div className="node-step">最初の一歩：{concept.firstAction.text}</div>}
      {proposal && creative && (
        <div className="node-actions">
          <button type="button" className="ui" onClick={creative.onOther}>
            別の方向性
          </button>
          <button type="button" className="ui primary" onClick={creative.onAccept}>
            この発想を育てる
          </button>
        </div>
      )}
      {readiness.state === 'ready' && (
        <button type="button" className="go-button ui" onClick={onGo} title="準備した資料を確かめて始める">
          {form?.goLabel ?? '始める'}
        </button>
      )}
    </div>
  );
}

/**
 * Rev.2.2 03: the title band of a zone. Only the band answers to the pointer; the rest of
 * the zone is open ground, so dragging there moves the camera like anywhere else (03.1).
 */
export const ZoneHead = memo(function ZoneHead({ item, title, role, flags }: { item: Item; title: string; role: string; flags: NodeFlags }) {
  return (
    <div className={cls('zone-head', flags)} style={{ left: item.x - item.w / 2, top: item.y - item.h / 2, width: item.w, height: ZONE_HEAD }} data-item={item.id} role="button" tabIndex={-1} aria-label={`${title}（${role}）`}>
      <div className="zone-title">{title}</div>
      <div className="zone-role">{role}</div>
    </div>
  );
});

/** A workspace from before Rev.2.2 for the moment until it is given its zone. */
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
      <div className={cls(`node node-ref${item.focal ? ' focal' : ''}`, flags)} style={box(item)} data-item={item.id} role="button" tabIndex={-1} aria-label={`${item.focal ? '中心の思考' : '参照'} ${noteTitle(note, files)}`}>
        <div className="node-date">
          <span aria-hidden="true">↗</span> {item.focal ? '中心の思考' : '参照'}・{formatDate(note.createdAt, false)}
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
