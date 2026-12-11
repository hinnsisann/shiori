import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { Ellipsis, Maximize, Minus, Plus, Search, X } from 'lucide-react';
import {
  MIN_ZOOM,
  boundsOf,
  findFreeSpot,
  formatDate,
  fitCamera,
  isCamera,
  nodeSize,
  noteSummary,
  noteTitle,
  noteVariant,
  panBy,
  rectBounds,
  relatedAnchor,
  SpatialGrid,
  toScreen,
  toWorld,
  viewBounds,
  wheelPixels,
  wheelZoomFactor,
  WORKSPACE_LABEL,
} from '@shiori/core';
import type { Camera, NodeVariant, Note, Placement, PlacementTarget, Point, Rect, Workspace, WorkspaceNode } from '@shiori/core';
import { describeStorageError, draftEntity } from '@shiori/storage';
import { Logo } from '../app/components';
import { inDemoSpace } from '../app/demo';
import { useNotify, useRepo, useSettings } from '../app/context';
import { chooseRecall, dismissEncounter, excludeFromRecall, markInView, markShown, noteFollowUp, setEncounters, takeEncounter, useEncounters } from '../app/recall';
import type { Encounter } from '../app/recall';
import { NOTE_CARD, addNotesToWorkspace } from '../app/workspaceOps';
import { draftConcept, startAiRunner } from '../ai/engine';
import { OceanContext } from './actions';
import type { OceanActions } from './actions';
import { CameraStore } from './cameraStore';
import { Composer } from './Composer';
import { drawWorld, hitFar, initialLod, nextLod } from './draw';
import type { Lod } from './draw';
import { FocusConcept } from './FocusConcept';
import { FocusNote } from './FocusNote';
import { FocusWorkspace } from './FocusWorkspace';
import { CardNode, ConceptNode, MemoryNode, WorkspaceLabel } from './Nodes';
import type { NodeFlags } from './Nodes';
import { CatalogPanel, SearchPanel, SettingsPanel, ViewsPanel, WorkspacesPanel } from './Overlays';
import type { Panel } from './Overlays';
import { UndoStack } from './undo';
import { useWorld } from './useWorld';
import type { Item, World } from './useWorld';

/** DOM nodes exist only for what is on screen plus this margin (WORLD-03). */
const DOM_MARGIN_PX = 150;
const DRAG_PX = 4;
const TOUCH_DRAG_PX = 8;
const HIGHLIGHT_MS = 2400;
const SHOWN_AFTER_MS = 1000;
/** Rev.2.1 11.6: at most this many past notes lie in the view at once. */
const ENCOUNTER_MAX = 3;
/** On-screen size of one temporary reference. */
const ENCOUNTER_PX = { w: 250, h: 118 };
/** A pause in exploring: the view has rested this long after moving, and the last offer is old enough. */
const EXPLORE_PAUSE_MS = 3000;
const EXPLORE_OFFER_EVERY_MS = 4 * 60_000;
const ARROW_PAN_PX = 80;
const FOCUS_MAX_ZOOM = 1.5;
/** Width of the focus panel (styles.css .focus) and its distance from the thought. */
const PANEL_PX = 560;
const PANEL_GAP_PX = 16;

/**
 * Where the capture field sits and how its notes are placed (Rev.2.1 07.2):
 * explicit — the user picked the spot (double-click); near — written while a thought was open;
 * free — ShiOri decides, near related notes or else in the current view.
 */
interface ComposerAt {
  at: Point;
  mode: 'explicit' | 'near' | 'free';
  nearId?: string;
  autoFocus: boolean;
}

/** Room the capture field takes on screen, kept free of memories when it opens. */
const COMPOSER_PX = { w: 540, h: 190 };

type Gesture =
  | { kind: 'pan'; pointer: number; x: number; y: number; moved: boolean; blank: boolean; touch: boolean }
  | { kind: 'node'; pointer: number; x: number; y: number; item: Item; ids: Set<string>; moved: boolean; touch: boolean; shift: boolean }
  | { kind: 'band'; pointer: number; x0: number; y0: number; x1: number; y1: number }
  | { kind: 'pinch'; dist: number; mid: Point; z: number };

const isTextTarget = (t: EventTarget | null) => t instanceof Element && !!t.closest('input, textarea, select, [contenteditable="true"]');
const isUiTarget = (t: EventTarget | null) => t instanceof Element && !!t.closest('.ui');

/** The note behind a memory or a reference card; links are always between notes. */
const noteOfItem = (world: World, it: Item) => (it.kind === 'memory' ? it.targetId : it.kind === 'card' ? world.cards.get(it.targetId)?.refId : undefined);

/** Moves an item and, for a workspace, the cards stored relative to it. */
function withOffset(world: World, ids: Set<string>, dx: number, dy: number): World {
  const items = new Map(world.items);
  for (const id of ids) {
    const it = world.items.get(id);
    if (it) items.set(id, { ...it, x: it.x + dx, y: it.y + dy });
  }
  return { ...world, items };
}

function dragSet(world: World, item: Item, selected: ReadonlySet<string>): Set<string> {
  const base = selected.has(item.id) ? [...selected] : [item.id];
  const ids = new Set(base);
  for (const id of base) {
    const it = world.items.get(id);
    if (it?.kind !== 'workspace') continue;
    for (const other of world.items.values()) if (other.kind === 'card' && other.workspaceId === it.targetId) ids.add(other.id);
  }
  return ids;
}

/**
 * Rev.2.1 11.2: a past note met again, lying in a free spot of the view. It is a
 * reference to the original, which stays where it is; no frame, only a dashed edge.
 */
function EncounterNode({ encounter, world, excerpt, onOpen, onLater, onNever }: { encounter: Encounter; world: World; excerpt: boolean; onOpen(): void; onLater(): void; onNever(): void }) {
  const note = world.notes.get(encounter.noteId);
  if (!note) return null;
  const files = world.attachments.get(note.id);
  return (
    <aside className="encounter ui" aria-label={`再会：${noteTitle(note, files)}`} style={{ left: encounter.x - encounter.w / 2, top: encounter.y - encounter.h / 2, width: encounter.w }}>
      <p className="encounter-reason">
        {encounter.reason}・{formatDate(note.createdAt)}
      </p>
      <button type="button" className="encounter-text" onClick={onOpen}>
        {excerpt ? noteSummary(note, files) : noteTitle(note, files)}
      </button>
      <div className="encounter-actions">
        <button type="button" className="link" onClick={onOpen}>
          開く
        </button>
        <button type="button" className="link" onClick={onLater}>
          今はいい
        </button>
        <button type="button" className="link" onClick={onNever} title="今後は再会の候補にしません（設定から戻せます）">
          もう出さない
        </button>
      </div>
    </aside>
  );
}

const HELP: [string, string][] = [
  ['ドラッグ（何もない所）／Space+ドラッグ／中ボタン', '移動'],
  ['ホイール', '移動　Ctrl+ホイール／ピンチで拡大縮小'],
  ['クリック', '開く　Shift+クリックで複数選択、Shift+ドラッグで範囲選択'],
  ['＋／N', '新しい記憶（置き場所は ShiOri が決めます）　何もない所のダブルクリックならその場所に'],
  ['Ctrl+K', '探す'],
  ['Home', '最後に記録した辺りへ　0 で全体　Esc で前の視点'],
  ['＋／−／矢印', '拡大・縮小・移動'],
  ['記憶を開いて「つなげる」', '検索してつなげる。「空間でつなげる」なら次にクリックした記憶とつながる'],
  ['Ctrl+Z／Ctrl+Shift+Z', '移動・接続・参照の取り消し／やり直し'],
  ['Esc', 'メニュー → 接続 → 開いた記憶 → 前の視点 の順に戻る'],
];

export function Ocean() {
  const repo = useRepo();
  const notify = useNotify();
  const settings = useSettings();
  const world = useWorld();
  const location = useLocation();
  const navigate = useNavigate();
  const encounters = useEncounters();

  const store = useMemo(() => new CameraStore(), []);
  const undo = useMemo(() => new UndoStack(), []);
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const focusBox = useRef<HTMLDivElement>(null);
  const composerBox = useRef<HTMLDivElement>(null);
  const zoomLabel = useRef<HTMLButtonElement>(null);

  const [lod, setLod] = useState<Lod>(2);
  const [domIds, setDomIds] = useState<string[]>([]);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [focusId, setFocusId] = useState<string | null>(null);
  const [panel, setPanel] = useState<Panel>(location.pathname.startsWith('/settings') || location.pathname.startsWith('/pair') ? 'settings' : null);
  const [composer, setComposer] = useState<ComposerAt | null>(null);
  const [highlight, setHighlight] = useState<string | null>(null);
  // SYN-H 13.2: linking is a mode the user starts on purpose; the next click on a memory completes it.
  const [linkFrom, setLinkFrom] = useState<Item | null>(null);
  const [band, setBand] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [cameraReady, setCameraReady] = useState(false);

  // Everything the canvas needs, read inside animation frames without re-rendering React.
  const live = useRef({ world, lod, selected, focusId, encounters, highlight, showAllLinks: settings.showAllLinks, linkFrom });
  const gesture = useRef<Gesture | null>(null);
  const pointers = useRef(new Map<number, Point>());
  const drag = useRef<{ ids: Set<string>; dx: number; dy: number } | null>(null);
  const connectPointer = useRef<{ from: Item; p: Point } | null>(null);
  const space = useRef(false);
  const lodRef = useRef<Lod>(2);
  const domKey = useRef('');

  live.current = { world, lod, selected, focusId, encounters, highlight, showAllLinks: settings.showAllLinks, linkFrom };
  const encountered = new Set(encounters.map((e) => e.noteId));

  const labelFor = useCallback(
    (it: Item) => {
      const w = live.current.world;
      if (it.kind === 'memory') {
        const n = w.notes.get(it.targetId);
        return n ? noteTitle(n, w.attachments.get(it.targetId)) : '';
      }
      if (it.kind === 'concept') return w.concepts.get(it.targetId)?.name ?? '';
      if (it.kind === 'workspace') return w.workspaces.get(it.targetId)?.name ?? '';
      return '';
    },
    [],
  );

  const draw = useCallback(() => {
    const el = canvas.current;
    if (!el) return;
    const { cam, size } = store;
    const dpr = window.devicePixelRatio || 1;
    if (el.width !== Math.round(size.width * dpr) || el.height !== Math.round(size.height * dpr)) {
      el.width = Math.round(size.width * dpr);
      el.height = Math.round(size.height * dpr);
    }
    const ctx = el.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const s = live.current;
    const w = drag.current ? withOffset(s.world, drag.current.ids, drag.current.dx, drag.current.dy) : s.world;
    let visible: Item[] = [];
    try {
      visible = w.grid.query(viewBounds(cam, size, 20));
      if (drag.current) visible = visible.map((it) => w.items.get(it.id) ?? it);
    } catch {
      visible = [...w.items.values()];
    }
    // Originals of the notes on offer get the thin outline where they lie.
    const recall = new Set(s.encounters.map((e) => `memory:${e.noteId}`));
    if (s.highlight) recall.add(s.highlight);
    const c = connectPointer.current;
    drawWorld(ctx, {
      world: w,
      cam,
      size,
      lod: s.lod,
      visible,
      selected: s.selected,
      focusId: s.focusId,
      labelFor,
      recall,
      showAllLinks: s.showAllLinks,
      connectFrom: c?.from ?? null,
      pointer: c?.p ?? null,
      band: gesture.current?.kind === 'band' ? { x0: gesture.current.x0, y0: gesture.current.y0, x1: gesture.current.x1, y1: gesture.current.y1 } : null,
    });
  }, [store, labelFor]);

  /** Keeps a screen-space panel next to its world anchor, inside the window. */
  const anchorPanel = useCallback(
    (el: HTMLDivElement | null, rect: { x: number; y: number; w: number; h: number } | null) => {
      if (!el || !rect) return;
      const { cam, size } = store;
      const a = toScreen(cam, size, rect.x - rect.w / 2, rect.y - rect.h / 2);
      const b = toScreen(cam, size, rect.x + rect.w / 2, rect.y + rect.h / 2);
      const pw = el.offsetWidth;
      const ph = el.offsetHeight;
      const gap = 16;
      let left = b.x + gap;
      if (left + pw > size.width - 12) left = a.x - gap - pw;
      if (left < 12) left = Math.max(12, Math.min(size.width - pw - 12, (size.width - pw) / 2));
      const top = Math.max(56, Math.min(size.height - ph - 72, a.y));
      el.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
    },
    [store],
  );

  const sync = useCallback(() => {
    const { cam, size } = store;
    if (layer.current) layer.current.style.transform = `translate(${size.width / 2 - cam.cx * cam.z}px, ${size.height / 2 - cam.cy * cam.z}px) scale(${cam.z})`;
    if (zoomLabel.current) zoomLabel.current.textContent = `${Math.round(cam.z * 100)}%`;
    const next = nextLod(lodRef.current, cam.z);
    if (next !== lodRef.current) {
      lodRef.current = next;
      setLod(next);
    }
    const w = live.current.world;
    let ids: string[] = [];
    if (next === 2) {
      try {
        ids = w.grid
          .query(viewBounds(cam, size, DOM_MARGIN_PX))
          .map((it) => it.id)
          .sort();
      } catch {
        ids = [];
      }
    }
    const key = ids.join('|');
    if (key !== domKey.current) {
      domKey.current = key;
      setDomIds(ids);
    }
    // 11.7 "came into view": the original of an offer is at least half on screen.
    for (const e of live.current.encounters) {
      const it = w.items.get(`memory:${e.noteId}`);
      if (!it || cam.z < 0.65) continue;
      const a = toScreen(cam, size, it.x - it.w / 2, it.y - it.h / 2);
      const b = toScreen(cam, size, it.x + it.w / 2, it.y + it.h / 2);
      const ix = Math.max(0, Math.min(b.x, size.width) - Math.max(a.x, 0));
      const iy = Math.max(0, Math.min(b.y, size.height) - Math.max(a.y, 0));
      if ((ix * iy) / Math.max(1, (b.x - a.x) * (b.y - a.y)) >= 0.5) void markInView(repo, e.noteId);
    }
    const s = live.current;
    anchorPanel(focusBox.current, s.focusId ? (w.items.get(s.focusId) ?? null) : null);
    draw();
  }, [store, draw, anchorPanel, repo]);

  useEffect(() => store.subscribe(sync), [store, sync]);
  // State changes that the canvas or the anchored panels depend on.
  useEffect(() => {
    sync();
  }, [sync, world, selected, focusId, highlight, settings.showAllLinks, lod]);

  useEffect(() => {
    const el = root.current!;
    const observer = new ResizeObserver(() => store.resize({ width: el.clientWidth, height: el.clientHeight }));
    observer.observe(el);
    store.resize({ width: el.clientWidth, height: el.clientHeight });
    return () => observer.disconnect();
  }, [store]);

  const fitAll = useCallback(
    (animate: boolean) => {
      const bounds = boundsOf(live.current.world.items.values());
      const cam = fitCamera(bounds, store.size);
      store.minZoom = Math.min(MIN_ZOOM, cam.z);
      if (animate) {
        store.remember(live.current.focusId);
        store.animateTo(cam);
      } else store.set(cam);
    },
    [store],
  );

  // Restores the last view (WORLD-02); a first launch shows everything.
  useEffect(() => {
    if (cameraReady || !world.ready) return;
    void repo.getMeta<Camera>('camera').then((saved) => {
      const bounds = boundsOf(world.items.values());
      store.minZoom = Math.min(MIN_ZOOM, fitCamera(bounds, store.size).z);
      if (saved && isCamera(saved)) store.set(saved);
      else fitAll(false);
      lodRef.current = initialLod(store.cam.z);
      setLod(lodRef.current);
      setCameraReady(true);
      // 05.1/05.2: the place to write is already there on every launch; focused only on the first one.
      const z = store.cam.z;
      const at = world.notes.size ? findFreeSpot(world.grid, { x: store.cam.cx, y: store.cam.cy }, { w: COMPOSER_PX.w / z, h: COMPOSER_PX.h / z }, 'composer', 24 / z) : { x: store.cam.cx, y: store.cam.cy };
      setComposer({ at, mode: 'free', autoFocus: !world.notes.size });
    });
  }, [cameraReady, world.ready, world.items, world.notes.size, world.grid, repo, store, fitAll]);

  useEffect(() => {
    if (!cameraReady) return;
    let timer = 0;
    const off = store.subscribe(() => {
      clearTimeout(timer);
      timer = window.setTimeout(() => void repo.setMeta('camera', store.cam), 600);
    });
    return () => {
      off();
      clearTimeout(timer);
    };
  }, [cameraReady, store, repo]);

  // Local AI runs only while this tab is open and only when the user turned it on (AI-02).
  useEffect(() => startAiRunner(repo, settings.ai), [repo, settings.ai]);

  // "shown" is recorded once an offer has really been on screen for a second (11.7).
  useEffect(() => {
    if (!encounters.length || lod !== 2) return;
    const timer = window.setTimeout(() => encounters.forEach((e) => void markShown(repo, e.noteId)), SHOWN_AFTER_MS);
    return () => clearTimeout(timer);
  }, [encounters, lod, repo]);

  // 08.5: the last thought the user opened, to come back to it later.
  useEffect(() => {
    const it = focusId ? world.items.get(focusId) : undefined;
    if (it && (it.kind === 'memory' || it.kind === 'concept')) void repo.setMeta('lastFocus', focusId);
  }, [focusId, world.items, repo]);

  useEffect(() => {
    if (!highlight) return;
    const timer = window.setTimeout(() => setHighlight(null), HIGHLIGHT_MS);
    return () => clearTimeout(timer);
  }, [highlight]);

  // ---- actions ---------------------------------------------------------------

  const place = useCallback(
    async (targetType: PlacementTarget, targetId: string, variant: NodeVariant, size: { w: number; h: number }, anchor: Point, grid: SpatialGrid<Rect> = live.current.world.grid) => {
      const id = `${targetType}:${targetId}`;
      const spot = findFreeSpot(grid, anchor, size, id);
      const placement: Placement = { id, targetType, targetId, variant, ...size, ...spot, userMoved: false, updatedAt: new Date().toISOString() };
      await repo.db.placements.put(placement);
      return placement;
    },
    [repo],
  );

  const viewCenter = useCallback(() => ({ x: store.cam.cx, y: store.cam.cy }), [store]);

  const jumpTo = useCallback(
    (id: string, options: { focus?: boolean; highlight?: boolean } = {}) => {
      const it = live.current.world.items.get(id);
      if (!it) {
        notify('その記憶はこの空間にありません（ゴミ箱かもしれません）', 'error');
        return;
      }
      const focus = options.focus !== false;
      // 09.4: close enough to read, never so close that the text becomes huge.
      const z = Math.min(FOCUS_MAX_ZOOM, Math.max(store.cam.z, 1));
      // With a panel about to open, the thought and its panel are centred together, side by side.
      const width = store.size.width;
      const pair = it.w * z + PANEL_GAP_PX + Math.min(PANEL_PX, width - 24);
      const shift = focus && pair <= width - 24 ? (pair / 2 - (it.w * z) / 2) / z : 0;
      store.remember(live.current.focusId);
      store.animateTo({ cx: it.x + shift, cy: it.y, z });
      if (options.highlight !== false) setHighlight(id);
      setSelected(new Set([id]));
      if (focus) setFocusId(id);
    },
    [store, notify],
  );

  const connect = useCallback(
    async (a: string, b: string, reason = '') => {
      try {
        const relation = await repo.connect(a, b, reason);
        void noteFollowUp(repo, a, 'connected');
        void noteFollowUp(repo, b, 'connected');
        undo.push({ label: '接続', undo: () => repo.disconnect(relation.id), redo: () => repo.reconnect(relation.id) });
        notify('つなげました（Ctrl+Zで取り消し）');
      } catch (e) {
        notify(describeStorageError(e), 'error');
      }
    },
    [repo, undo, notify],
  );

  const disconnect = useCallback(
    async (relationId: string) => {
      await repo.disconnect(relationId);
      undo.push({ label: '接続の解除', undo: () => repo.reconnect(relationId), redo: () => repo.disconnect(relationId) });
      notify('つながりを解除しました（記憶はそのまま。Ctrl+Zで戻せます）');
    },
    [repo, undo, notify],
  );

  const deleteWorkspace = useCallback(
    async (workspaceId: string) => {
      const name = live.current.world.workspaces.get(workspaceId)?.name ?? '';
      try {
        await repo.trashWorkspace(workspaceId);
      } catch (e) {
        notify(describeStorageError(e), 'error');
        return;
      }
      undo.push({ label: '作業場の削除', undo: () => repo.restoreWorkspace(workspaceId), redo: () => repo.trashWorkspace(workspaceId) });
      setFocusId((id) => (id === `workspace:${workspaceId}` ? null : id));
      setSelected(new Set());
      notify(`作業場「${name}」をゴミ箱へ移しました。元の記憶は残っています（Ctrl+Zで戻せます）`);
    },
    [repo, undo, notify],
  );

  const thinkHere = useCallback(
    async (noteIds: string[]) => {
      const name = window.prompt('作業場の名前', '無題の作業場');
      if (name === null) return;
      const workspace = draftEntity<Workspace>({ name: name.trim() || '無題の作業場', lastOpenedAt: new Date().toISOString(), deletedAt: null });
      // The place is reserved first, at the current view, so it never lands on top of memories.
      const columns = Math.max(1, Math.ceil(Math.sqrt(noteIds.length)));
      const rows = Math.ceil(noteIds.length / columns);
      const extent = { w: Math.max(WORKSPACE_LABEL.w, columns * (NOTE_CARD.width + 40)), h: WORKSPACE_LABEL.h + 24 + rows * (NOTE_CARD.height + 40) };
      const spot = findFreeSpot(live.current.world.grid, viewCenter(), extent, `workspace:${workspace.id}`);
      const anchor = { x: spot.x - extent.w / 2, y: spot.y - extent.h / 2 };
      await repo.db.placements.put({ id: `workspace:${workspace.id}`, targetType: 'workspace', targetId: workspace.id, variant: 'workspace', ...WORKSPACE_LABEL, x: anchor.x + WORKSPACE_LABEL.w / 2, y: anchor.y + WORKSPACE_LABEL.h / 2, userMoved: false, updatedAt: new Date().toISOString() });
      await repo.put('workspace', workspace);
      await addNotesToWorkspace(repo, workspace.id, noteIds, WORKSPACE_LABEL.h + 24);
      await repo.updateSettings({ lastWorkspaceId: workspace.id });
      notify('作業場を作りました。置いたのは元の記憶への参照です。');
      store.remember(live.current.focusId);
      store.animateTo({ cx: spot.x, cy: spot.y, z: Math.max(store.cam.z, 0.8) });
      setFocusId(null);
    },
    [repo, notify, store, viewCenter],
  );

  const growConcept = useCallback(
    async (noteIds: string[], useAi: boolean) => {
      const w = live.current.world;
      const sources = noteIds.map((id) => w.items.get(`memory:${id}`)).filter((it): it is Item => !!it);
      const anchor = sources.length ? { x: sources.reduce((s, it) => s + it.x, 0) / sources.length, y: sources.reduce((s, it) => s + it.y, 0) / sources.length + 160 } : viewCenter();
      let concept;
      if (useAi) {
        notify('ローカルAIが構想の案を作っています…');
        const draft = await draftConcept(repo, settings.ai, noteIds);
        concept = await repo.createConcept({
          name: draft.name,
          summary: draft.summary,
          sections: draft.sections,
          sourceNoteIds: noteIds,
          status: 'candidate',
          origin: 'ai',
          ai: { grounded: draft.grounded, speculative: draft.speculative, unverified: draft.unverified, evidence: draft.evidence, modelId: settings.ai.llmModel, generatedAt: new Date().toISOString() },
        });
      } else {
        concept = await repo.createConcept({ name: '新しい構想', sourceNoteIds: noteIds, status: 'growing' });
      }
      const p = await place('concept', concept.id, 'concept', nodeSize('concept', concept.summary), anchor);
      store.remember(live.current.focusId);
      store.animateTo({ cx: p.x, cy: p.y, z: Math.max(store.cam.z, 1) });
      setSelected(new Set([p.id]));
      setFocusId(p.id);
    },
    [repo, settings.ai, place, store, notify, viewCenter],
  );

  const cancelLink = useCallback(() => {
    setLinkFrom(null);
    connectPointer.current = null;
    draw();
  }, [draw]);

  const startLink = useCallback(
    (id: string) => {
      const it = live.current.world.items.get(id);
      if (!it || !noteOfItem(live.current.world, it)) return;
      setFocusId(null);
      setSelected(new Set([id]));
      setLinkFrom(it);
    },
    [],
  );

  const finishLink = (from: Item, target: Item) => {
    const w = live.current.world;
    const a = noteOfItem(w, from);
    const b = noteOfItem(w, target);
    cancelLink();
    if (a && b && a !== b) void connect(a, b);
    else if (a !== b) notify('つなげられるのは記憶どうしです');
  };

  const actions: OceanActions = useMemo(
    () => ({
      world,
      jumpTo,
      focus: setFocusId,
      connect,
      disconnect,
      startLink,
      deleteWorkspace,
      pushUndo: (entry) => undo.push(entry),
      thinkHere: (ids) => thinkHere(ids).catch((e) => notify(describeStorageError(e), 'error')),
      growConcept: (ids, ai) => growConcept(ids, ai).catch((e) => notify(e instanceof Error ? e.message : String(e), 'error')),
    }),
    [world, jumpTo, connect, disconnect, startLink, deleteWorkspace, undo, thinkHere, growConcept, notify],
  );

  const lastOffer = useRef(0);
  /**
   * Rev.2.1 11.5–11.6: lays up to three past notes in free spots of the view. Never while
   * something is being written, linked, opened or moved, never over a memory or the capture
   * field; with no room the offer simply waits for a later moment.
   */
  const presentRecall = useCallback(
    async (context: Note | null, replace = false) => {
      const s = live.current;
      const active = document.activeElement;
      const typing = active instanceof HTMLInputElement || active instanceof HTMLSelectElement || (active instanceof HTMLTextAreaElement && !!active.value);
      if (settings.recallCount <= 0 || lodRef.current !== 2 || s.focusId || s.linkFrom || gesture.current || store.moving || typing) return;
      const view = viewBounds(store.cam, store.size, 0);
      const inView = (e: Encounter) => e.x > view.minX && e.x < view.maxX && e.y > view.minY && e.y < view.maxY;
      const kept = replace ? [] : s.encounters.filter(inView);
      const room = Math.min(ENCOUNTER_MAX, settings.recallCount) - kept.length;
      if (room <= 0) return;
      const { cam, size } = store;
      const z = cam.z;
      const grid = new SpatialGrid<Rect>(s.world.items.values());
      for (const e of kept) grid.insert({ id: `enc:${e.noteId}`, x: e.x, y: e.y, w: e.w, h: e.h });
      const box = composerBox.current?.getBoundingClientRect();
      if (box) {
        const a = toWorld(cam, size, box.left, box.top);
        const b = toWorld(cam, size, box.right, box.bottom);
        grid.insert({ id: 'composer', x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, w: b.x - a.x, h: b.y - a.y });
      }
      // Room is found first, inside the window and clear of the controls; notes are chosen only for the room there is.
      const min = toWorld(cam, size, 16, 64);
      const max = toWorld(cam, size, size.width - 16, size.height - 84);
      const dims = { w: ENCOUNTER_PX.w / z, h: ENCOUNTER_PX.h / z };
      const spots: Point[] = [];
      for (let i = 0; i < room; i++) {
        const spot = findFreeSpot(grid, { x: cam.cx, y: cam.cy }, dims, `enc:${i}`, 24 / z);
        if (spot.x - dims.w / 2 < min.x || spot.x + dims.w / 2 > max.x || spot.y - dims.h / 2 < min.y || spot.y + dims.h / 2 > max.y) break;
        grid.insert({ id: `enc:${i}`, ...spot, ...dims });
        spots.push(spot);
      }
      if (!spots.length) return;
      const onScreen = new Set(s.world.grid.query(view).flatMap((it) => (it.kind === 'memory' ? [it.targetId] : [])));
      const picks = await chooseRecall(repo, { context, skip: onScreen, count: spots.length });
      // The view may have moved while choosing; the offer waits for another moment then.
      if (store.cam !== cam) return;
      const placed: Encounter[] = picks.map((p, i) => ({ ...p, ...spots[i], ...dims }));
      if (!placed.length) return;
      lastOffer.current = Date.now();
      setEncounters([...kept, ...placed]);
    },
    [repo, store, settings.recallCount],
  );

  // 11.5: other moments a past note may come back — after launch, after closing a thought,
  // and at a pause while exploring. Each attempt is skipped when the user is busy.
  useEffect(() => {
    if (!cameraReady) return;
    const timer = window.setTimeout(() => {
      void repo.getMeta<string>('lastFocus').then((id) => {
        const it = id ? live.current.world.items.get(id) : undefined;
        void presentRecall(it?.kind === 'memory' ? (live.current.world.notes.get(it.targetId) ?? null) : null);
      });
    }, 1200);
    return () => clearTimeout(timer);
    // Once per launch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cameraReady]);

  const previousFocus = useRef<string | null>(null);
  useEffect(() => {
    const closed = previousFocus.current;
    previousFocus.current = focusId;
    if (!closed || focusId) return;
    const it = live.current.world.items.get(closed);
    const note = it?.kind === 'memory' ? (live.current.world.notes.get(it.targetId) ?? null) : null;
    const timer = window.setTimeout(() => void presentRecall(note), 500);
    return () => clearTimeout(timer);
  }, [focusId, presentRecall]);

  useEffect(() => {
    if (!cameraReady) return;
    let timer = 0;
    const off = store.subscribe(() => {
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (Date.now() - lastOffer.current >= EXPLORE_OFFER_EVERY_MS) void presentRecall(null);
      }, EXPLORE_PAUSE_MS);
    });
    return () => {
      off();
      clearTimeout(timer);
    };
  }, [cameraReady, store, presentRecall]);

  /**
   * Rev.2.1 07.2: the user never picks a place. Explicit spot → near the open thought →
   * near related notes → the current view. The capture field stays open for the next thought.
   */
  const saved = useCallback(
    async (note: Note, from: ComposerAt) => {
      const w = live.current.world;
      const files = await repo.db.attachments.where('noteId').equals(note.id).toArray();
      const variant = noteVariant(note, files);
      const size = nodeSize(variant, note.body);
      let anchor: Point = viewCenter();
      let nearText = '';
      const near = from.mode === 'near' && from.nearId ? w.items.get(from.nearId) : undefined;
      if (from.mode === 'explicit') anchor = from.at;
      else if (near) anchor = { x: near.x, y: near.y + near.h / 2 + size.h / 2 };
      else {
        const others = [...w.items.values()].filter((it) => it.kind === 'memory' && it.targetId !== note.id).map((it) => ({ id: it.targetId, x: it.x, y: it.y, text: w.notes.get(it.targetId)?.body ?? '' }));
        const related = relatedAnchor(note.body, others);
        if (related) {
          anchor = related.anchor;
          const first = w.notes.get(related.nearIds[0]);
          nearText = first ? noteTitle(first, w.attachments.get(first.id)) : '';
        }
      }
      // The open capture field counts as occupied, so the new note never lands under it.
      const grid = new SpatialGrid<Rect>(w.items.values());
      const box = composerBox.current;
      if (box) grid.insert({ id: 'composer', x: from.at.x, y: from.at.y, w: box.offsetWidth / store.cam.z, h: box.offsetHeight / store.cam.z });
      const p = await place('memory', note.id, variant, size, anchor, grid);
      await repo.setMeta('home', { x: p.x, y: p.y });
      setHighlight(p.id);
      const s = toScreen(store.cam, store.size, p.x, p.y);
      const inView = s.x > 0 && s.y > 0 && s.x < store.size.width && s.y < store.size.height;
      if (!inView) notify(nearText ? `「${nearText}」の近くに置きました（Home でそこへ移動できます）` : '空いている場所に置きました（Home でそこへ移動できます）');
      // 11.5: right after recording is one of the moments a past note may come back.
      window.setTimeout(() => void presentRecall(note), 600);
    },
    [repo, place, store, notify, viewCenter, presentRecall],
  );

  /** A free spot in the current view for the capture field. */
  const composerSpot = useCallback((): Point => {
    const z = store.cam.z;
    return findFreeSpot(live.current.world.grid, viewCenter(), { w: COMPOSER_PX.w / z, h: COMPOSER_PX.h / z }, 'composer', 24 / z);
  }, [store, viewCenter]);

  const commitMove = useCallback(
    async (ids: Set<string>, dx: number, dy: number) => {
      const w = live.current.world;
      const at = new Date().toISOString();
      const placements: Placement[] = [];
      const cards: WorkspaceNode[] = [];
      for (const id of ids) {
        const it = w.items.get(id);
        if (!it) continue;
        if (it.kind === 'card') {
          // Cards follow their workspace on their own; only cards moved by themselves change.
          if (ids.has(`workspace:${it.workspaceId}`)) continue;
          const card = w.cards.get(it.targetId);
          if (card) cards.push(card);
        } else {
          const p = w.placements.get(id);
          if (p) placements.push(p);
        }
      }
      // Undo writes the original positions back; redo writes the moved ones again.
      const apply = async (moved: boolean) => {
        const ox = moved ? dx : 0;
        const oy = moved ? dy : 0;
        await repo.db.placements.bulkPut(placements.map((p) => ({ ...p, x: p.x + ox, y: p.y + oy, userMoved: moved || p.userMoved, updatedAt: at })));
        for (const c of cards) {
          const fresh = await repo.db.nodes.get(c.id);
          if (fresh) await repo.put('node', { ...fresh, x: c.x + ox, y: c.y + oy });
        }
      };
      await apply(true);
      undo.push({ label: '移動', undo: () => apply(false), redo: () => apply(true) });
    },
    [repo, undo],
  );

  // ---- pointer state machine (6.1) ------------------------------------------------

  const itemAt = useCallback(
    (target: EventTarget | null, sx: number, sy: number): Item | null => {
      const w = live.current.world;
      const el = target instanceof Element ? target.closest<HTMLElement>('[data-item]') : null;
      if (el) return w.items.get(el.dataset.item!) ?? null;
      if (lodRef.current === 2) return null;
      let visible: Item[];
      try {
        visible = w.grid.query(viewBounds(store.cam, store.size, 20));
      } catch {
        visible = [...w.items.values()];
      }
      return hitFar({ world: w, cam: store.cam, size: store.size, lod: lodRef.current, visible }, sx, sy)[0] ?? null;
    },
    [store],
  );

  const local = (e: { clientX: number; clientY: number }) => {
    const r = root.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (isUiTarget(e.target)) return;
    store.stop();
    const p = local(e);
    pointers.current.set(e.pointerId, p);
    try {
      root.current!.setPointerCapture(e.pointerId);
    } catch {
      // A pointer that is already gone (or a synthetic one) cannot be captured; the gesture still works without it.
    }
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      gesture.current = { kind: 'pinch', dist: Math.hypot(a.x - b.x, a.y - b.y), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, z: store.cam.z };
      drag.current = null;
      return;
    }
    const touch = e.pointerType !== 'mouse';
    if (e.button === 1 || space.current) {
      e.preventDefault();
      gesture.current = { kind: 'pan', pointer: e.pointerId, x: p.x, y: p.y, moved: false, blank: false, touch };
      return;
    }
    if (e.button !== 0) return;
    const it = itemAt(e.target, p.x, p.y);
    const linking = live.current.linkFrom;
    if (linking && it) {
      finishLink(linking, it);
      return;
    }
    if (it) {
      gesture.current = { kind: 'node', pointer: e.pointerId, x: p.x, y: p.y, item: it, ids: dragSet(live.current.world, it, live.current.selected), moved: false, touch, shift: e.shiftKey };
      return;
    }
    if (e.shiftKey) {
      gesture.current = { kind: 'band', pointer: e.pointerId, x0: p.x, y0: p.y, x1: p.x, y1: p.y };
      return;
    }
    gesture.current = { kind: 'pan', pointer: e.pointerId, x: p.x, y: p.y, moved: false, blank: true, touch };
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const linking = live.current.linkFrom;
    if (linking) {
      connectPointer.current = { from: linking, p: local(e) };
      draw();
    }
    const g = gesture.current;
    if (!pointers.current.has(e.pointerId) || !g) return;
    const p = local(e);
    const prev = pointers.current.get(e.pointerId)!;
    pointers.current.set(e.pointerId, p);
    if (g.kind === 'pinch') {
      if (pointers.current.size < 2) return;
      const [a, b] = [...pointers.current.values()];
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      store.set(panBy(store.cam, mid.x - g.mid.x, mid.y - g.mid.y));
      g.mid = mid;
      store.zoomAt(mid.x, mid.y, (g.z * Math.hypot(a.x - b.x, a.y - b.y)) / g.dist);
      return;
    }
    if (g.pointer !== e.pointerId) return;
    if (g.kind === 'pan') {
      if (!g.moved && Math.hypot(p.x - g.x, p.y - g.y) < (g.touch ? TOUCH_DRAG_PX : DRAG_PX)) return;
      g.moved = true;
      store.set(panBy(store.cam, p.x - prev.x, p.y - prev.y));
    } else if (g.kind === 'node') {
      if (!g.moved && Math.hypot(p.x - g.x, p.y - g.y) < (g.touch ? TOUCH_DRAG_PX : DRAG_PX)) return;
      g.moved = true;
      // Positions change only by this explicit drag (PLACE-03).
      drag.current = { ids: g.ids, dx: (p.x - g.x) / store.cam.z, dy: (p.y - g.y) / store.cam.z };
      for (const id of g.ids) {
        const el = layer.current?.querySelector<HTMLElement>(`[data-item="${CSS.escape(id)}"]`);
        if (el) el.style.translate = `${drag.current.dx}px ${drag.current.dy}px`;
      }
      draw();
    } else if (g.kind === 'band') {
      g.x1 = p.x;
      g.y1 = p.y;
      setBand({ x0: g.x0, y0: g.y0, x1: g.x1, y1: g.y1 });
      draw();
    }
  };

  const endGesture = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    const g = gesture.current;
    if (!g) return;
    if (g.kind === 'pinch') {
      if (pointers.current.size < 2) gesture.current = null;
      return;
    }
    if (g.pointer !== e.pointerId) return;
    gesture.current = null;
    if (g.kind === 'pan') {
      if (!g.moved && g.blank && e.type === 'pointerup') {
        // A click on empty space lets go of the selection; the open note stays until Esc or ×.
        setSelected(new Set());
      }
    } else if (g.kind === 'node') {
      const moved = drag.current;
      drag.current = null;
      for (const id of g.ids) {
        const el = layer.current?.querySelector<HTMLElement>(`[data-item="${CSS.escape(id)}"]`);
        if (el) el.style.translate = '';
      }
      if (g.moved && moved && e.type === 'pointerup') {
        void commitMove(moved.ids, moved.dx, moved.dy).catch((err) => notify(describeStorageError(err), 'error'));
      } else if (!g.moved && e.type === 'pointerup') {
        const id = g.item.id;
        if (g.shift) {
          const next = new Set(live.current.selected);
          if (next.has(id)) next.delete(id);
          else next.add(id);
          setSelected(next);
        } else {
          jumpTo(id, { highlight: false });
          if (g.item.kind === 'memory' && encountered.has(g.item.targetId)) takeEncounter(g.item.targetId);
          if (g.item.kind === 'workspace') void repo.updateSettings({ lastWorkspaceId: g.item.targetId });
        }
      }
      draw();
    } else if (g.kind === 'band') {
      setBand(null);
      const a = toWorld(store.cam, store.size, Math.min(g.x0, g.x1), Math.min(g.y0, g.y1));
      const b = toWorld(store.cam, store.size, Math.max(g.x0, g.x1), Math.max(g.y0, g.y1));
      const found = live.current.world.grid.query({ minX: a.x, minY: a.y, maxX: b.x, maxY: b.y }).filter((it) => {
        const r = rectBounds(it);
        return r.minX >= a.x && r.maxX <= b.x && r.minY >= a.y && r.maxY <= b.y;
      });
      setSelected(new Set([...live.current.selected, ...found.map((it) => it.id)]));
    }
  };

  // Wheel needs a non-passive listener to keep the page itself from zooming.
  useEffect(() => {
    const el = root.current!;
    const onWheel = (e: WheelEvent) => {
      if (isUiTarget(e.target)) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const dy = wheelPixels(e.deltaY, e.deltaMode, store.size.height);
      if (e.ctrlKey || e.metaKey) store.zoomAt(e.clientX - r.left, e.clientY - r.top, store.cam.z * wheelZoomFactor(dy));
      else {
        store.stop();
        const dx = wheelPixels(e.deltaX, e.deltaMode, store.size.width);
        store.set(panBy(store.cam, -(e.shiftKey && !dx ? dy : dx), -(e.shiftKey && !dx ? 0 : dy)));
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [store]);

  const goHome = useCallback(() => {
    const home = live.current.world.home;
    if (!home) return fitAll(true);
    store.remember(live.current.focusId);
    store.animateTo({ cx: home.x, cy: home.y, z: 1 });
  }, [store, fitAll]);

  const openComposer = useCallback(() => {
    const id = live.current.focusId;
    const it = id ? live.current.world.items.get(id) : null;
    setComposer(it && id ? { at: { x: it.x, y: it.y + it.h / 2 + 80 }, mode: 'near', nearId: id, autoFocus: true } : { at: composerSpot(), mode: 'free', autoFocus: true });
  }, [composerSpot]);

  // ---- keyboard (6.1) ------------------------------------------------------------

  const escape = useCallback(() => {
    if (panel) return closePanel();
    if (composer) return setComposer(null);
    if (live.current.linkFrom) return cancelLink();
    if (live.current.focusId) return setFocusId(null);
    if (live.current.selected.size) return setSelected(new Set());
    const entry = store.back();
    if (entry?.focusId) setFocusId(entry.focusId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panel, composer, store, draw]);

  const closePanel = () => {
    setPanel(null);
    if (location.pathname !== '/') navigate('/', { replace: true });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.defaultPrevented) return;
      const key = e.key;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && key.toLowerCase() === 'k') {
        e.preventDefault();
        setPanel('search');
        return;
      }
      if (key === 'Escape') {
        if (isTextTarget(e.target)) (e.target as HTMLElement).blur();
        escape();
        return;
      }
      if (isTextTarget(e.target)) return;
      if (mod && key.toLowerCase() === 'z') {
        e.preventDefault();
        void (e.shiftKey ? undo.redo() : undo.undo())
          .then((label) => notify(label ? `${e.shiftKey ? 'やり直し' : '取り消し'}：${label}` : e.shiftKey ? 'やり直せる操作はありません' : '取り消せる操作はありません'))
          .catch((err) => notify(describeStorageError(err), 'error'));
        return;
      }
      if (mod && key.toLowerCase() === 'y') {
        e.preventDefault();
        void undo.redo().then((label) => label && notify(`やり直し：${label}`));
        return;
      }
      if (mod || e.altKey) return;
      const { width, height } = store.size;
      if (key === ' ') {
        e.preventDefault();
        space.current = true;
      } else if (key === 'Home') {
        e.preventDefault();
        goHome();
      } else if (key === '0') fitAll(true);
      else if (key === '+' || key === '=') store.zoomAt(width / 2, height / 2, store.cam.z * 1.25);
      else if (key === '-' || key === '_') store.zoomAt(width / 2, height / 2, store.cam.z / 1.25);
      else if (key.startsWith('Arrow')) {
        e.preventDefault();
        const step = ARROW_PAN_PX;
        store.stop();
        store.set(panBy(store.cam, key === 'ArrowLeft' ? step : key === 'ArrowRight' ? -step : 0, key === 'ArrowUp' ? step : key === 'ArrowDown' ? -step : 0));
      } else if (key.toLowerCase() === 'n') {
        e.preventDefault();
        openComposer();
      } else if (key === 'Enter' && live.current.selected.size === 1) {
        const id = [...live.current.selected][0];
        const it = live.current.world.items.get(id);
        if (it) setFocusId(id);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === ' ') space.current = false;
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [escape, undo, notify, store, goHome, fitAll, openComposer]);

  // Keeps the composer pinned to the spot it was opened at.
  useEffect(() => {
    if (!composer) return;
    const pin = () => {
      const el = composerBox.current;
      if (!el) return;
      const p = toScreen(store.cam, store.size, composer.at.x, composer.at.y);
      const left = Math.max(12, Math.min(store.size.width - el.offsetWidth - 12, p.x - el.offsetWidth / 2));
      const top = Math.max(56, Math.min(store.size.height - el.offsetHeight - 72, p.y - el.offsetHeight / 2));
      el.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
    };
    pin();
    return store.subscribe(pin);
  }, [composer, store]);

  // ---- render ----------------------------------------------------------------------

  const flags = (id: string, noteId?: string): NodeFlags => ({
    selected: selected.has(id) || focusId === id,
    recall: !!noteId && encountered.has(noteId),
    highlight: highlight === id,
    bookmarked: !!noteId && world.bookmarks.has(noteId),
  });

  const nodes =
    lod === 2 && cameraReady
      ? domIds.map((id) => {
          const it = world.items.get(id);
          if (!it) return null;
          if (it.kind === 'memory') {
            const note = world.notes.get(it.targetId);
            return note ? <MemoryNode key={id} item={it} note={note} files={world.attachments.get(note.id) ?? []} flags={flags(id, note.id)} /> : null;
          }
          if (it.kind === 'concept') {
            const concept = world.concepts.get(it.targetId);
            return concept ? <ConceptNode key={id} item={it} concept={concept} flags={flags(id)} /> : null;
          }
          if (it.kind === 'workspace') {
            const ws = world.workspaces.get(it.targetId);
            return ws ? <WorkspaceLabel key={id} item={it} workspace={ws} flags={flags(id)} /> : null;
          }
          const card = world.cards.get(it.targetId);
          if (!card) return null;
          const note = card.refId ? world.notes.get(card.refId) : undefined;
          return <CardNode key={id} item={it} card={card} note={note} files={note ? (world.attachments.get(note.id) ?? []) : []} flags={flags(id, note?.id)} />;
        })
      : null;


  const focusItem = focusId ? world.items.get(focusId) : undefined;
  let focusPanel: React.ReactNode = null;
  if (focusItem?.kind === 'memory') {
    const note = world.notes.get(focusItem.targetId);
    if (note) focusPanel = <FocusNote key={note.id} note={note} onClose={() => setFocusId(null)} />;
  } else if (focusItem?.kind === 'workspace') {
    const workspace = world.workspaces.get(focusItem.targetId);
    if (workspace) focusPanel = <FocusWorkspace key={workspace.id} workspace={workspace} onClose={() => setFocusId(null)} />;
  } else if (focusItem?.kind === 'concept') {
    const concept = world.concepts.get(focusItem.targetId);
    if (concept) focusPanel = <FocusConcept key={concept.id} concept={concept} onClose={() => setFocusId(null)} />;
  } else if (focusItem?.kind === 'card') {
    const card = world.cards.get(focusItem.targetId);
    const note = card?.refId ? world.notes.get(card.refId) : undefined;
    if (card && note)
      focusPanel = (
        <>
          <div className="ref-bar">
            作業場の参照です。
            <button type="button" className="link" onClick={() => jumpTo(`memory:${note.id}`)}>
              元の記憶の場所へ
            </button>
            <button
              type="button"
              className="link"
              onClick={() =>
                void repo.write([{ type: 'node', id: card.id, remove: true }]).then(() => {
                  undo.push({ label: '参照の除去', undo: () => repo.put('node', card), redo: () => repo.write([{ type: 'node', id: card.id, remove: true }]) });
                  setFocusId(null);
                  notify('作業場から参照を外しました（元の記憶は残ります。Ctrl+Zで戻せます）');
                })
              }
            >
              参照を外す
            </button>
          </div>
          <FocusNote key={note.id} note={note} onClose={() => setFocusId(null)} />
        </>
      );
  }

  const selectedNotes = [...selected].map((id) => world.items.get(id)).filter((it): it is Item => it?.kind === 'memory').map((it) => it.targetId);

  return (
    <OceanContext.Provider value={actions}>
      <div
        ref={root}
        className={`ocean lod-${lod}${linkFrom ? ' connecting' : ''}${focusId ? ' focusing' : ''}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endGesture}
        onPointerCancel={endGesture}
        onDoubleClick={(e) => {
          if (isUiTarget(e.target) || itemAt(e.target, local(e).x, local(e).y)) return;
          const p = local(e);
          setComposer({ at: toWorld(store.cam, store.size, p.x, p.y), mode: 'explicit', autoFocus: true });
        }}
        onContextMenu={(e) => gesture.current && e.preventDefault()}
        // Focusing a field near the edge makes the browser scroll this clipped box; the world only moves with the camera.
        onScroll={(e) => {
          e.currentTarget.scrollTop = 0;
          e.currentTarget.scrollLeft = 0;
        }}
      >
        <canvas ref={canvas} className="ocean-canvas" aria-hidden="true" />
        <div ref={layer} className="ocean-layer">
          {nodes}
          {lod === 2 &&
            encounters.map((e) => (
              <EncounterNode
                key={e.noteId}
                encounter={e}
                world={world}
                excerpt={settings.recallMode === 'gentle'}
                onOpen={() => {
                  takeEncounter(e.noteId);
                  jumpTo(`memory:${e.noteId}`);
                }}
                onLater={() => void dismissEncounter(repo, e.noteId)}
                onNever={() => void excludeFromRecall(repo, e.noteId).then(() => notify('今後は再会の候補にしません（設定から戻せます）'))}
              />
            ))}
        </div>
        {band && <div className="band" style={{ left: Math.min(band.x0, band.x1), top: Math.min(band.y0, band.y1), width: Math.abs(band.x1 - band.x0), height: Math.abs(band.y1 - band.y0) }} />}

        <h1 className="ocean-logo ui">
          <button type="button" onClick={goHome} title="最後に記録した辺りへ（Home）">
            <Logo size={26} /> ShiOri
          </button>
          {inDemoSpace() && (
            <button type="button" className="demo-badge" onClick={() => setPanel('settings')} title="デモ空間を表示中。設定から自分の記憶に戻れます">
              デモ空間
            </button>
          )}
        </h1>
        <div className="ocean-top ui">
          <button type="button" className="icon-button" onClick={() => setPanel('search')} title="探す（Ctrl+K）" aria-label="探す">
            <Search size={18} />
          </button>
          <button type="button" className="icon-button" onClick={() => fitAll(true)} title="全体を見る（0）" aria-label="全体を見る">
            <Maximize size={18} />
          </button>
          <span className="menu-anchor">
            <button type="button" className="icon-button" onClick={() => setPanel(panel === 'menu' ? null : 'menu')} aria-expanded={panel === 'menu'} aria-haspopup="menu" title="メニュー" aria-label="メニュー">
              <Ellipsis size={18} />
            </button>
            {panel === 'menu' && (
              <div className="menu right" role="menu">
                <button type="button" role="menuitem" onClick={() => setPanel('catalog')}>
                  目録（すべての記憶）
                </button>
                <button type="button" role="menuitem" onClick={() => setPanel('workspaces')}>
                  作業場
                </button>
                <button type="button" role="menuitem" onClick={() => setPanel('views')}>
                  保存した視点
                </button>
                <button type="button" role="menuitem" disabled={!store.history.length} onClick={() => (setPanel(null), escape())}>
                  前の視点に戻る
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setPanel(null);
                    window.setTimeout(() => void presentRecall(null, true), 0);
                  }}
                >
                  過去の記憶に会う
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setPanel(null);
                    void repo.getMeta<string>('lastFocus').then((id) => (id && live.current.world.items.has(id) ? jumpTo(id) : notify('まだ開いた記憶がありません')));
                  }}
                >
                  最後に考えていた記憶へ
                </button>
                <button type="button" role="menuitemcheckbox" aria-checked={settings.showAllLinks} onClick={() => void repo.updateSettings({ showAllLinks: !settings.showAllLinks }).then(() => setPanel(null))}>
                  {settings.showAllLinks ? '✓ ' : ''}すべてのつながりを表示
                </button>
                <button type="button" role="menuitem" onClick={() => setPanel('settings')}>
                  設定
                </button>
                <details className="help">
                  <summary>操作</summary>
                  <dl>
                    {HELP.map(([k, v]) => (
                      <div key={k}>
                        <dt>{k}</dt>
                        <dd>{v}</dd>
                      </div>
                    ))}
                  </dl>
                </details>
              </div>
            )}
          </span>
        </div>

        {!!selected.size && !focusId && (
          <div className="selection-bar ui" role="toolbar" aria-label="選択した記憶">
            <span className="small">{selected.size}件を選択</span>
            {selected.size === 1 && selectedNotes.length === 1 && (
              <button type="button" onClick={() => startLink([...selected][0])}>
                ここからつなげる
              </button>
            )}
            {selectedNotes.length === 2 && (
              <button type="button" onClick={() => void connect(selectedNotes[0], selectedNotes[1])}>
                つなげる
              </button>
            )}
            {!!selectedNotes.length && (
              <>
                <button type="button" onClick={() => void actions.thinkHere(selectedNotes)}>
                  作業場を作る
                </button>
                {!!world.workspaces.size && (
                  <select
                    value=""
                    aria-label="既存の作業場に参照を置く"
                    onChange={(e) =>
                      e.target.value &&
                      void addNotesToWorkspace(repo, e.target.value, selectedNotes).then((n) => {
                        notify(n ? `${n}件の参照を置きました（元の記憶は動きません）` : 'すでに置かれています');
                        jumpTo(`workspace:${e.target.value}`, { focus: false });
                      })
                    }
                  >
                    <option value="">作業場に置く…</option>
                    {[...world.workspaces.values()].map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name}
                      </option>
                    ))}
                  </select>
                )}
                <button type="button" onClick={() => void actions.growConcept(selectedNotes, false)}>
                  構想にする
                </button>
                {settings.ai.enabled && settings.ai.llmModel && (
                  <button type="button" onClick={() => void actions.growConcept(selectedNotes, true)}>
                    AIと構想を育てる
                  </button>
                )}
              </>
            )}
            <button type="button" className="icon-button" onClick={() => setSelected(new Set())} aria-label="選択を解除">
              <X size={16} />
            </button>
          </div>
        )}

        <div className="ocean-bottom ui">
          <button type="button" className="new-memo" onClick={openComposer} title="新しい記憶（N／ダブルクリック）" aria-label="新しい記憶">
            <Plus size={22} />
          </button>
          <div className="zoom" role="group" aria-label="拡大縮小">
            <button type="button" className="icon-button" onClick={() => store.zoomAt(store.size.width / 2, store.size.height / 2, store.cam.z / 1.25)} aria-label="縮小（−）">
              <Minus size={16} />
            </button>
            <button type="button" ref={zoomLabel} className="zoom-label" onClick={() => store.zoomAt(store.size.width / 2, store.size.height / 2, 1)} title="100%にする">
              100%
            </button>
            <button type="button" className="icon-button" onClick={() => store.zoomAt(store.size.width / 2, store.size.height / 2, store.cam.z * 1.25)} aria-label="拡大（＋）">
              <Plus size={16} />
            </button>
          </div>
        </div>

        {linkFrom && (
          <div className="link-hint ui" role="status">
            つなげる先の記憶をクリックしてください
            <button type="button" onClick={cancelLink}>
              やめる（Esc）
            </button>
          </div>
        )}
        {focusPanel && (
          <div ref={focusBox} className="focus-box ui">
            {focusPanel}
          </div>
        )}
        {composer && (!focusId || composer.mode === 'near') && (
          <div ref={composerBox} className="composer-box ui">
            <Composer key={`${composer.at.x},${composer.at.y}`} autoFocus={composer.autoFocus} onSaved={(note) => void saved(note, composer).catch((e) => notify(describeStorageError(e), 'error'))} onClose={() => setComposer(null)} />
          </div>
        )}
        {panel === 'search' && (
          <div className="ui">
            <SearchPanel onClose={closePanel} />
          </div>
        )}
        {panel === 'catalog' && (
          <div className="ui">
            <CatalogPanel onClose={closePanel} />
          </div>
        )}
        {panel === 'workspaces' && (
          <div className="ui">
            <WorkspacesPanel onClose={closePanel} onCreate={() => (closePanel(), void actions.thinkHere([]))} />
          </div>
        )}
        {panel === 'views' && (
          <div className="ui">
            <ViewsPanel
              onClose={closePanel}
              current={() => store.cam}
              onGo={(cam) => {
                store.remember(live.current.focusId);
                store.animateTo(cam);
              }}
            />
          </div>
        )}
        {panel === 'settings' && (
          <div className="ui">
            <SettingsPanel onClose={closePanel} />
          </div>
        )}
        {!cameraReady && <p className="ocean-loading">読み込み中…</p>}
      </div>
    </OceanContext.Provider>
  );
}
