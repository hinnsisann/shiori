import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { Bookmark, CalendarDays, Ellipsis, Group, Lightbulb, Smartphone, Maximize, Minus, PencilRuler, Plus, Search, Settings, Trash2, Waypoints, X } from 'lucide-react';
import {
  TABLE_GAP,
  addIngredient,
  arrangeOnTable,
  noteDay,
  placeBench,
  uuid,
  MIN_ZOOM,
  WORKSHOP_SIZE,
  ZONE_HEAD,
  ZONE_PAD,
  bookmarkColor,
  boundsOf,
  growZone,
  inZone,
  newWorkshopSpot,
  spotInZone,
  workshopLayout,
  workspaceAnchor,
  workspaceNodeRect,
  findFreeSpot,
  formatDate,
  fitCamera,
  isCamera,
  noteSummary,
  noteTitle,
  noteVariant,
  panBy,
  rectBounds,
  relatedAnchor,
  SpatialGrid,
  tableRect,
  toScreen,
  toWorld,
  untangle,
  viewBounds,
  wheelPixels,
  wheelZoomFactor,
} from '@shiori/core';
import type { Camera, Category, NodeVariant, Note, Placement, PlacementTarget, Point, Rect, Workspace, WorkspaceEdge, WorkspaceNode } from '@shiori/core';
import { describeStorageError, draftEntity } from '@shiori/storage';
import { Logo } from '../app/components';
import { inDemoSpace } from '../app/demo';
import { useNotify, useRepo, useSettings } from '../app/context';
import { chooseRecall, dismissEncounter, excludeFromRecall, markInView, markShown, noteFollowUp, setEncounters, takeEncounter, useEncounters } from '../app/recall';
import type { Encounter } from '../app/recall';
import { NOTE_CARD } from '../app/workspaceOps';
import { draftConcept, startAiRunner } from '../ai/engine';
import { recoverRuns, startDiscovery } from '../ai/creative';
import { useSyncView } from '../app/syncManager';
import { PC_STEPS, Tutorial } from '../app/Tutorial';
import { OceanContext } from './actions';
import type { OceanActions, View } from './actions';
import { BenchCard } from './BenchCard';
import { BookmarksPanel } from './Bookmarks';
import { Minimap } from './Minimap';
import { CameraStore } from './cameraStore';
import { Composer } from './Composer';
import { drawWorld, hitFar, initialLod, isZone, nextLod, zoneRole } from './draw';
import type { Lod } from './draw';
import { FocusNote } from './FocusNote';
import { FocusWorkspace } from './FocusWorkspace';
import { CardNode, MemoryNode, WorkspaceLabel, ZoneHead, stateClass } from './Nodes';
import { craftOf } from './CraftBench';
import { measureSticky } from './sticky';
import type { StudioTarget } from '../views/StudioView';
import type { CalendarTarget } from '../views/CalendarView';
import { GroupInput, GroupsPanel } from './Groups';
import { CatalogPanel, ConnectSheet, SearchPanel, SettingsPanel, TrashSheet, ViewsPanel, WorkspacesPanel } from './Overlays';
import type { Panel } from './Overlays';
import { UndoStack } from './undo';
import { NO_FILES, useWorld } from './useWorld';
import type { Item, World } from './useWorld';

// Loaded when first opened, so opening ShiOri reads less (SPEC_REDESIGN 3.5).
const StudioView = lazy(() => import('../views/StudioView').then((m) => ({ default: m.StudioView })));
const CalendarView = lazy(() => import('../views/CalendarView').then((m) => ({ default: m.CalendarView })));

/**
 * DOM nodes exist only for what is on screen plus a margin (WORLD-03). The set is chosen with the
 * wide margin and kept until the view comes near its edge, so moving rarely has to change it.
 */
const DOM_MARGIN_PX = 320;
const DOM_KEEP_PX = 40;
const DRAG_PX = 4;
const TOUCH_DRAG_PX = 8;
/** A finger has to rest this long on a card before the card moves; a quick swipe over cards pans instead. */
const LONG_PRESS_MS = 450;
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
/** Rev.2.2 05.3: room kept around a zone brought into view, clear of the top and bottom controls. */
const ZONE_MARGIN_PX = { x: 48, y: 72 };
/** Least width left for a zone beside its panel before the panel is allowed to cover it instead. */
const ZONE_MIN_VIEW_PX = 560;

/**
 * Where the capture field sits and how its notes are placed (Rev.2.1 07.2):
 * explicit — the user picked the spot (double-click); near — written while a thought was open;
 * free — ShiOri decides, near related notes or else in the current view.
 */
interface ComposerAt {
  at: Point;
  mode: 'explicit' | 'near' | 'free';
  nearId?: string;
  /** Written inside a workshop (Rev.2.2 07.3): the note lives in the ocean and a reference is laid there. */
  workspaceId?: string;
  /** Written on the table of this group. */
  groupId?: string;
  autoFocus: boolean;
}

/** Room the capture field takes on screen, kept free of memories when it opens. */
const COMPOSER_PX = { w: 540, h: 190 };

type Gesture =
  | { kind: 'pan'; pointer: number; x: number; y: number; moved: boolean; blank: boolean; touch: boolean }
  | { kind: 'node'; pointer: number; x: number; y: number; item: Item; ids: Set<string>; moved: boolean; touch: boolean; shift: boolean; at: number }
  | { kind: 'band'; pointer: number; x0: number; y0: number; x1: number; y1: number }
  | { kind: 'pinch'; dist: number; mid: Point; z: number };

const isTextTarget = (t: EventTarget | null) => t instanceof Element && !!t.closest('input, textarea, select, [contenteditable="true"]');
const isUiTarget = (t: EventTarget | null) => t instanceof Element && !!t.closest('.ui');

/** The note behind a memory or a reference card; links are always between notes. */
const noteOfItem = (world: World, it: Item) => (it.kind === 'memory' ? it.targetId : it.kind === 'card' ? world.cards.get(it.targetId)?.refId : undefined);

/** What is being carried. `world` is a copy for drawing, in which only the carried items change. */
interface Drag {
  ids: Set<string>;
  dx: number;
  dy: number;
  from: World;
  world: World;
  /** The note under the pointer and the places it can be dropped on; none when a place itself is carried. */
  lead: string | null;
  zones: Item[];
  /** Their elements, moved directly: React draws them again only once the new place is stored. */
  elements: HTMLElement[];
  dropped: boolean;
}

/** Where a note let go on a table comes to lie: right there, or in the next free place when it would cover another. */
function spotOnTable(others: Rect[], note: Rect): Point {
  if (!new SpatialGrid<Rect>(others).collides(rectBounds(note))) return { x: note.x, y: note.y };
  const corner = { x: Math.min(...others.map((o) => o.x - o.w / 2)), y: Math.min(...others.map((o) => o.y - o.h / 2)) };
  const [{ x, y }] = arrangeOnTable(others, [note], corner);
  return { x, y };
}

function dragSet(world: World, item: Item, selected: ReadonlySet<string>): Set<string> {
  const base = selected.has(item.id) ? [...selected] : [item.id];
  const ids = new Set(base);
  for (const id of base) {
    const it = world.items.get(id);
    if (it?.kind === 'workspace') for (const other of world.items.values()) if ((other.kind === 'card' || other.kind === 'bench') && other.workspaceId === it.targetId) ids.add(other.id);
    if (it?.kind === 'table') for (const p of world.tables.get(it.targetId) ?? []) ids.add(p.id);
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
  ['記憶の外をダブルクリック', '開いている記憶を閉じる（Esc でも）'],
  ['Ctrl+K', '探す'],
  ['W', '作業場へ（右上のボタンでも）'],
  ['記憶を作業場へドラッグ', '作業場に参照を置く（記憶は元の場所のまま）'],
  ['Home', '最後に記録した辺りへ　0 で全体　Esc で前の視点'],
  ['＋／−／矢印', '拡大・縮小・移動'],
  ['記憶を開いて「つなげる」', '検索してつなげる。「空間でつなげる」なら次にクリックした記憶とつながる'],
  ['Ctrl+Z／Ctrl+Shift+Z', '移動・接続・参照の取り消し／やり直し'],
  ['Esc', 'メニュー → 接続 → 開いた記憶 → 前の視点 の順に戻る'],
];

/**
 * On the phone the same world is used (SPEC_REDESIGN 3.4): the bottom bar picks the view, and the
 * PC-only chrome (rail, logo, minimap, connect) is left out by the compact class.
 */
export interface PhoneShell {
  view: View;
  onView(view: View): void;
}

export function Ocean({ phone }: { phone?: PhoneShell } = {}) {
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
  const [grouping, setGrouping] = useState(false);

  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  // Everything the canvas needs, read inside animation frames without re-rendering React.
  const live = useRef({ world, lod, selected, focusId, encounters, highlight, linkFrom });
  const [view, setView] = useState<View>(phone?.view ?? 'space');
  const phoneView = phone?.view;
  const onPhoneView = useRef(phone?.onView);
  onPhoneView.current = phone?.onView;
  useEffect(() => {
    if (phoneView) setView(phoneView);
  }, [phoneView]);
  // A move inside the world (opening a note from the calendar, say) changes the phone's tab too.
  // Only a change of view reports; the bar's own change comes back equal and is ignored.
  useEffect(() => {
    if (view !== phoneView) onPhoneView.current?.(view);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view]);
  const syncView = useSyncView();
  const viewRef = useRef(view);
  viewRef.current = view;
  const [studio, setStudio] = useState<StudioTarget>(null);
  const [calendar, setCalendar] = useState<CalendarTarget>(null);
  const gesture = useRef<Gesture | null>(null);
  const pointers = useRef(new Map<number, Point>());
  const drag = useRef<Drag | null>(null);
  const dragFrame = useRef(0);
  const connectPointer = useRef<{ from: Item; p: Point } | null>(null);
  const space = useRef(false);
  const lodRef = useRef<Lod>(2);
  const domKey = useRef('');
  const domArea = useRef<{ grid: World['grid']; bounds: ReturnType<typeof viewBounds> } | null>(null);

  live.current = { world, lod, selected, focusId, encounters, highlight, linkFrom };
  const encountered = new Set(encounters.map((e) => e.noteId));

  const labelFor = useCallback(
    (it: Item) => {
      const w = live.current.world;
      if (it.kind === 'memory') {
        const n = w.notes.get(it.targetId);
        return n ? noteTitle(n, w.attachments.get(it.targetId)) : '';
      }
      if (it.kind === 'workspace') return w.workspaces.get(it.targetId)?.name ?? '';
      if (it.kind === 'table') return w.groups.get(it.targetId)?.name ?? '';
      const card = w.cards.get(it.targetId);
      const n = card?.refId ? w.notes.get(card.refId) : undefined;
      return n ? noteTitle(n, w.attachments.get(n.id)) : (card?.text ?? '');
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
    const w = drag.current?.world ?? s.world;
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
    const d = drag.current;
    const lead = d?.lead && !d.dropped ? w.items.get(d.lead) : undefined;
    drawWorld(ctx, {
      dropOn: (lead && d!.zones.find((z) => inZone(z, lead))?.id) ?? null,
      world: w,
      cam,
      size,
      lod: s.lod,
      visible,
      selected: s.selected,
      focusId: s.focusId,
      labelFor,
      recall,
      connectFrom: c?.from ?? null,
      pointer: c?.p ?? null,
      band: gesture.current?.kind === 'band' ? { x0: gesture.current.x0, y0: gesture.current.y0, x1: gesture.current.x1, y1: gesture.current.y1 } : null,
    });
  }, [store, labelFor]);

  /** Keeps a screen-space panel next to its world anchor, inside the window. */
  const anchorPanel = useCallback(
    (el: HTMLDivElement | null, rect: Item | null) => {
      if (!el || !rect) return;
      // A zone fills the view, so its panel keeps to the right edge instead of covering the middle.
      if (isZone(rect)) {
        el.style.transform = `translate(${Math.round(store.size.width - el.offsetWidth - 12)}px, 56px)`;
        return;
      }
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
    const area = domArea.current;
    const need = viewBounds(cam, size, DOM_KEEP_PX);
    const covered = next === 2 && area?.grid === w.grid && area.bounds.minX <= need.minX && area.bounds.minY <= need.minY && area.bounds.maxX >= need.maxX && area.bounds.maxY >= need.maxY;
    if (!covered) {
      let ids: string[] = [];
      domArea.current = null;
      if (next === 2) {
        try {
          const bounds = viewBounds(cam, size, DOM_MARGIN_PX);
          ids = w.grid
            .query(bounds)
            .map((it) => it.id)
            .sort();
          domArea.current = { grid: w.grid, bounds };
        } catch {
          ids = [];
        }
      }
      const key = ids.join('|');
      if (key !== domKey.current) {
        domKey.current = key;
        setDomIds(ids);
      }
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
  }, [sync, world, selected, focusId, highlight, lod]);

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
      timer = window.setTimeout(() => {
        const cam = store.cam;
        void repo.setMeta('camera', cam);
        // 07.8: where the user was inside a workshop, to come back to it as it was left.
        const here = [...live.current.world.items.values()].find((it) => it.kind === 'workspace' && isZone(it) && inZone(it, { x: cam.cx, y: cam.cy }));
        if (here && cam.z >= 0.25) {
          void repo.setMeta(`workspaceCamera:${here.targetId}`, cam);
          if (settingsRef.current.lastWorkspaceId !== here.targetId) void repo.updateSettings({ lastWorkspaceId: here.targetId });
        }
      }, 600);
    });
    return () => {
      off();
      clearTimeout(timer);
    };
  }, [cameraReady, store, repo]);

  // Local AI runs only while this tab is open and only when the user turned it on (AI-02).
  useEffect(() => startAiRunner(repo, settings.ai), [repo, settings.ai]);
  useEffect(() => void recoverRuns(repo), [repo]);

  // Rev.2.3 08.1: discovery only when allowed; nothing new is shown while typing, converting or moving.
  const composing = useRef(false);
  useEffect(() => {
    const on = () => (composing.current = true);
    const off = () => (composing.current = false);
    window.addEventListener('compositionstart', on, true);
    window.addEventListener('compositionend', off, true);
    return () => {
      window.removeEventListener('compositionstart', on, true);
      window.removeEventListener('compositionend', off, true);
    };
  }, []);
  const { creativeMode, discoveryPace, excludedNoteIds } = settings;
  useEffect(
    () =>
      startDiscovery(
        repo,
        { ...settings, creativeMode, discoveryPace, excludedNoteIds },
        () => composing.current || isTextTarget(document.activeElement) || store.moving || !!gesture.current,
        (o) => o.kind === 'proposed' && notify(`AI からの提案：${o.message}`),
      ),
    // Only what discovery depends on restarts it; other settings change often.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [repo, settings.ai, creativeMode, discoveryPace, excludedNoteIds, store, notify],
  );

  // "shown" is recorded once an offer has really been on screen for a second (11.7).
  useEffect(() => {
    if (!encounters.length || lod !== 2) return;
    const timer = window.setTimeout(() => encounters.forEach((e) => void markShown(repo, e.noteId)), SHOWN_AFTER_MS);
    return () => clearTimeout(timer);
  }, [encounters, lod, repo]);

  // 08.5: the last thought the user opened, to come back to it later.
  useEffect(() => {
    const it = focusId ? world.items.get(focusId) : undefined;
    if (it?.kind === 'memory') void repo.setMeta('lastFocus', focusId);
  }, [focusId, world.items, repo]);

  useEffect(() => {
    if (!highlight) return;
    const timer = window.setTimeout(() => setHighlight(null), HIGHLIGHT_MS);
    return () => clearTimeout(timer);
  }, [highlight]);

  // ---- actions ---------------------------------------------------------------

  const place = useCallback(
    async (targetType: PlacementTarget, targetId: string, variant: NodeVariant, size: { w: number; h: number; fitFor?: string }, anchor: Point, grid: SpatialGrid<Rect> = live.current.world.grid) => {
      const id = `${targetType}:${targetId}`;
      const spot = findFreeSpot(grid, anchor, size, id);
      const placement: Placement = { id, targetType, targetId, variant, ...size, ...spot, userMoved: false, updatedAt: new Date().toISOString() };
      await repo.db.placements.put(placement);
      return placement;
    },
    [repo],
  );

  const openStudio = useCallback((target: StudioTarget) => {
    setStudio(target);
    setView('studio');
  }, []);

  /** Only on request: positions are the person's own, so overlaps left by a grown note stay until then. */
  const clearOverlaps = async () => {
    const w = live.current.world;
    const items = [...w.items.values()];
    // A table keeps its own order; the notes around it make room.
    const onTables = new Set([...w.tables.values()].flat().map((p) => p.id));
    const moves = untangle(items.filter((it) => it.kind === 'memory' && !onTables.has(it.id)), items.filter((it) => isZone(it)));
    if (!moves.length) return notify('重なっている付箋はありません');
    const before = moves.map((m) => w.placements.get(m.id)!);
    const after = moves.map((m, i) => ({ ...before[i], x: m.x, y: m.y, updatedAt: new Date().toISOString() }));
    const write = (list: Placement[]) => repo.db.placements.bulkPut(list).then(() => undefined);
    await write(after);
    undo.push({ label: '重なりをほどく', undo: () => write(before), redo: () => write(after) });
    notify(`${moves.length}枚の付箋を近くの空いた所へ動かしました（Ctrl+Zで戻せます）`);
  };

  const viewCenter = useCallback(() => ({ x: store.cam.cx, y: store.cam.cy }), [store]);

  /** The ground under the open writing field. */
  const composerRect = useCallback((): Rect[] => {
    const box = composerBox.current?.getBoundingClientRect();
    if (!box) return [];
    const a = toWorld(store.cam, store.size, box.left, box.top);
    const b = toWorld(store.cam, store.size, box.right, box.bottom);
    return [{ id: 'composer', x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, w: b.x - a.x, h: b.y - a.y }];
  }, [store]);

  /** Rev.2.2 05.3: the whole zone in view, leaving the right side free when its panel opens beside it. */
  const fitZone = useCallback(
    (zone: Rect, withPanel = false) => {
      const { width, height } = store.size;
      // On a narrow window the panel simply lies over the right part of the zone.
      const side = withPanel && width - PANEL_PX - PANEL_GAP_PX >= ZONE_MIN_VIEW_PX ? PANEL_PX + PANEL_GAP_PX : 0;
      const fit = Math.min((width - side - ZONE_MARGIN_PX.x * 2) / zone.w, (height - ZONE_MARGIN_PX.y * 2) / zone.h);
      const z = Math.min(FOCUS_MAX_ZOOM, Math.max(store.minZoom, fit));
      store.remember(live.current.focusId);
      store.animateTo({ cx: zone.x + side / 2 / z, cy: zone.y, z });
    },
    [store],
  );

  /** One undoable step that changes where notes lie and which groups they are in. */
  const regroup = useCallback(
    async (label: string, after: Placement[], groups: Map<string, string[]>, created?: Category) => {
      const before = (await repo.db.placements.bulkGet(after.map((p) => p.id))).filter((p): p is Placement => !!p);
      const old = new Map((await repo.db.notes.bulkGet([...groups.keys()])).flatMap((n) => (n ? [[n.id, n.categoryIds] as const] : [])));
      const write = async (placements: Placement[], categories: Map<string, string[]>) => {
        // Read again each time, so undoing never brings back an older text.
        const notes = await repo.db.notes.bulkGet([...categories.keys()]);
        await repo.write(notes.flatMap((n) => (n ? [{ type: 'note' as const, record: { ...n, categoryIds: categories.get(n.id)! } }] : [])));
        // The time tells the fitting of sizes (useWorld) that this is newer than what it is working on.
        const updatedAt = new Date().toISOString();
        await repo.db.placements.bulkPut(placements.map((p) => ({ ...p, updatedAt })));
      };
      const redo = async () => {
        if (created) await repo.put('category', created);
        await write(after, groups);
      };
      await redo();
      undo.push({
        label,
        undo: async () => {
          await write(before, old);
          if (created) await repo.write([{ type: 'category', id: created.id, remove: true }]);
        },
        redo,
      });
    },
    [repo, undo],
  );

  /**
   * New places for notes coming to a table. What lies there stays; the table as a whole moves only
   * when it would otherwise grow over something else. The first notes start a table in view.
   */
  const planTable = useCallback(
    (groupId: string, coming: Placement[], tidy = false): Placement[] => {
      const w = live.current.world;
      const on = w.tables.get(groupId) ?? [];
      const own = new Set([`table:${groupId}`, ...on.map((p) => p.id), ...coming.map((p) => p.id)]);
      const written = (p: Placement) => w.notes.get(p.targetId)?.createdAt ?? '';
      const added = [...(tidy ? on : []), ...coming.filter((p) => !on.some((o) => o.id === p.id))].sort((a, b) => (written(a) < written(b) ? -1 : 1));
      if (!added.length) return [];
      const staying = tidy ? [] : on;
      const corner = on.length ? { x: Math.min(...on.map((p) => p.x - p.w / 2)), y: Math.min(...on.map((p) => p.y - p.h / 2)) } : viewCenter();
      const places = new Map(arrangeOnTable(staying, added, corner).map((r) => [r.id, r]));
      const all = [...staying, ...added.map((p) => ({ ...p, x: places.get(p.id)!.x, y: places.get(p.id)!.y }))];
      const rect = tableRect(all)!;
      const around = new SpatialGrid<Rect>([...(on.length ? [] : composerRect()), ...[...w.items.values()].filter((it) => !own.has(it.id))]);
      const spot = on.length && !around.collides(rectBounds(rect)) ? rect : findFreeSpot(around, on.length ? rect : viewCenter(), rect, groupId, TABLE_GAP);
      return all.map((p) => ({ ...p, x: p.x + spot.x - rect.x, y: p.y + spot.y - rect.y, tableOf: groupId, userMoved: true }));
    },
    [viewCenter, composerRect],
  );

  const groupPlaced = useCallback(
    async (coming: Placement[], group: Category, created: boolean) => {
      const notes = await repo.db.notes.bulkGet(coming.map((p) => p.targetId));
      const groups = new Map<string, string[]>(notes.flatMap((n) => (n && !n.categoryIds.includes(group.id) ? [[n.id, [...n.categoryIds, group.id]] as const] : [])));
      const after = planTable(group.id, coming);
      if (!after.length && !groups.size) return notify(`すでにグループ「${group.name}」のテーブルにあります`);
      await regroup('グループにまとめる', after, groups, created ? group : undefined);
      notify(`グループ「${group.name}」のテーブルに${coming.length}件を並べました（Ctrl+Zで戻せます）`, 'info', { label: '見る', run: () => showTable.current(group.id) });
    },
    [repo, planTable, regroup, notify],
  );
  const showTable = useRef<(groupId: string) => void>(() => {});

  /** Notes of the group that lie on no table; those on another group's table stay there. */
  const loose = useCallback((groupId: string) => {
    const w = live.current.world;
    const placed = new Set([...w.tables.values()].flat().map((p) => p.id));
    return [...w.notes.values()].flatMap((n) => {
      const p = n.categoryIds.includes(groupId) && !placed.has(`memory:${n.id}`) ? w.placements.get(`memory:${n.id}`) : undefined;
      return p ? [p] : [];
    });
  }, []);

  const groupNotes = useCallback(
    async (noteIds: string[], name: string) => {
      const w = live.current.world;
      const known = [...w.groups.values()].find((g) => g.name === name);
      const group = known ?? draftEntity<Category>({ name, color: '' });
      const chosen = noteIds.flatMap((id) => w.placements.get(`memory:${id}`) ?? []);
      // A group from before it had a table gets it now, with everything that belongs on it.
      const rest = known ? loose(group.id).filter((p) => !noteIds.includes(p.targetId)) : [];
      await groupPlaced([...chosen, ...rest], group, !known);
    },
    [groupPlaced, loose],
  );

  const layTable = useCallback(
    async (groupId: string, tidy = false) => {
      const after = planTable(groupId, tidy ? [] : loose(groupId), tidy);
      if (!after.length) return;
      await regroup(tidy ? 'テーブルを並べ直す' : 'テーブルにまとめる', after, new Map());
      setView('space');
      setFocusId(null);
      fitZone({ id: groupId, ...tableRect(after)! });
    },
    [planTable, loose, regroup, fitZone],
  );

  const leaveGroup = useCallback(
    async (noteId: string, groupId: string) => {
      const w = live.current.world;
      const note = w.notes.get(noteId);
      if (!note) return;
      const p = w.tables.get(groupId)?.find((o) => o.targetId === noteId);
      const after: Placement[] = [];
      if (p) {
        // Beside the table it was on, so it is not taken for one of its notes any more.
        const around = new SpatialGrid<Rect>([...w.items.values()].filter((it) => it.id !== p.id));
        after.push({ ...p, ...findFreeSpot(around, p, p, p.id), tableOf: undefined });
      }
      await regroup('グループから外す', after, new Map([[noteId, note.categoryIds.filter((id) => id !== groupId)]]));
      notify(`グループ「${w.groups.get(groupId)?.name ?? ''}」から外しました（記憶は残ります。Ctrl+Zで戻せます）`);
    },
    [regroup, notify],
  );

  /** New notes go below the one they grew from, each in its own free spot; nothing already there moves. */
  const writeFrom = useCallback(
    async (sourceId: string, bodies: string[]) => {
      const w = live.current.world;
      const source = w.items.get(`memory:${sourceId}`);
      const below = source ? { x: source.x, y: source.y + source.h / 2 } : viewCenter();
      // One grid for the whole batch, so the new notes keep clear of each other before the world catches up.
      const grid = new SpatialGrid<Rect>(w.items.values());
      for (const body of bodies) {
        const note = await repo.createNote({ body });
        const variant = noteVariant(note, []);
        const size = measureSticky(note, NO_FILES);
        grid.insert(await place('memory', note.id, variant, size, { x: below.x, y: below.y + size.h / 2 + 24 }, grid));
        await repo.connect(sourceId, note.id, '', 'evolution');
      }
      notify(`${bodies.length}つの問いを残し、元の記憶から「発展」でつなげました`);
    },
    [repo, place, viewCenter, notify],
  );

  const jumpTo = useCallback(
    (id: string, options: { focus?: boolean; highlight?: boolean } = {}) => {
      const it = live.current.world.items.get(id);
      if (!it) {
        notify('その記憶はこの空間にありません（ゴミ箱かもしれません）', 'error');
        return;
      }
      const focus = options.focus !== false;
      if (isZone(it)) {
        fitZone(it, focus && it.kind === 'workspace');
        setSelected(new Set([id]));
        if (focus && it.kind === 'workspace') setFocusId(id);
        return;
      }
      // 09.4: close enough to read, never so close that the text becomes huge.
      const z = Math.min(FOCUS_MAX_ZOOM, Math.max(store.cam.z, 1));
      // With a panel about to open, the thought and its panel are centred together, side by side.
      const width = store.size.width;
      const pair = it.w * z + PANEL_GAP_PX + Math.min(PANEL_PX, width - 24);
      const shift = focus && pair <= width - 24 ? (pair / 2 - (it.w * z) / 2) / z : 0;
      store.remember(live.current.focusId);
      // A note taller than the screen is shown from its first line, not from its middle.
      const room = (store.size.height - ZONE_MARGIN_PX.y * 2) / z;
      store.animateTo({ cx: it.x + shift, cy: it.h > room ? it.y - it.h / 2 + room / 2 : it.y, z });
      if (options.highlight !== false) setHighlight(id);
      setSelected(new Set([id]));
      if (focus) setFocusId(id);
    },
    [store, notify, fitZone],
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

  /**
   * Rev.2.2 07.4: lays references to notes in a workshop, never the notes themselves. An empty
   * workshop gets the first one in its middle; later ones take the next free cell, or `at` when
   * that spot is free. The zone grows when full and says so when it cannot.
   */
  const addToWorkspace = useCallback(
    async (workspaceId: string, noteIds: string[], at?: Point): Promise<number> => {
      const w = live.current.world;
      const start = w.placements.get(`workspace:${workspaceId}`);
      if (!start || start.variant !== 'workshop') return 0;
      let zone: Placement = start;
      const cards = [...w.cards.values()].filter((c) => c.workspaceId === workspaceId);
      const present = new Set(cards.filter((c) => c.kind === 'note').map((c) => c.refId));
      const fresh = noteIds.filter((id) => !present.has(id));
      const anchor = workspaceAnchor(zone);
      const size = { w: NOTE_CARD.width, h: NOTE_CARD.height };
      const taken: Rect[] = cards.map((c) => workspaceNodeRect(anchor, c));
      const bench = w.placements.get(`bench:${workspaceId}`);
      if (bench) taken.push(bench);
      const content = { w: zone.w - ZONE_PAD * 2, h: zone.h - ZONE_HEAD - ZONE_PAD };
      const firstLayout = cards.length ? null : workshopLayout(fresh.length, NOTE_CARD, content);
      const grid = new SpatialGrid<Rect>(w.items.values());
      const own = (id: string) => w.items.get(id)?.workspaceId === workspaceId;
      const nodes: WorkspaceNode[] = [];
      let blocked = 0;
      for (const [i, refId] of fresh.entries()) {
        let spot: Point | null = firstLayout ? { x: anchor.x + firstLayout[i].x + size.w / 2, y: anchor.y + firstLayout[i].y + size.h / 2 } : null;
        if (!spot && at && i === 0 && inZone(zone, at) && !new SpatialGrid(taken).collides(rectBounds({ ...at, ...size }, 24))) spot = at;
        if (!spot) spot = spotInZone(zone, taken, size);
        if (!spot) {
          const grown = growZone(zone, grid, size, own);
          if (grown) {
            zone = { ...grown, updatedAt: new Date().toISOString() };
            spot = spotInZone(zone, taken, size);
          }
        }
        if (!spot) {
          blocked++;
          continue;
        }
        taken.push({ id: refId, ...spot, ...size });
        nodes.push(draftEntity<WorkspaceNode>({ workspaceId, kind: 'note', refId, text: '', url: null, sourceType: null, x: spot.x - size.w / 2 - anchor.x, y: spot.y - size.h / 2 - anchor.y, ...NOTE_CARD }));
      }
      // Cards laid below the first layout's rows need the zone to reach them.
      const bottom = Math.max(...taken.map((r) => r.y + r.h / 2), 0) + ZONE_PAD;
      if (bottom > zone.y + zone.h / 2) {
        const grown = growZone(zone, grid, { w: 0, h: bottom - (zone.y + zone.h / 2) }, own);
        if (grown) zone = { ...grown, updatedAt: new Date().toISOString() };
      }
      if (zone !== start) await repo.db.placements.put(zone);
      await repo.write(nodes.map((record) => ({ type: 'node' as const, record })));
      const workspace = w.workspaces.get(workspaceId);
      if (workspace && !workspace.focalNoteId && nodes[0]?.refId) await repo.put('workspace', { ...workspace, focalNoteId: nodes[0].refId });
      if (blocked) notify(`この作業場は周りが空いていないため広げられず、${blocked}件は置けませんでした。近くに新しい作業場を作ることもできます。`, 'error');
      return nodes.length;
    },
    [repo, notify],
  );

  /**
   * Rev.2.3 02 / 04.1: puts the given notes on the bench as materials and opens it in the studio.
   * The bench also gets its place in the workshop once, where there is room for it.
   */
  const openBench = useCallback(
    async (workspaceId: string, noteIds: string[] = [], show = true) => {
      const w = live.current.world;
      const zone = await repo.db.placements.get(`workspace:${workspaceId}`);
      if (zone?.variant === 'workshop' && !(await repo.db.placements.get(`bench:${workspaceId}`))) {
        const anchor = workspaceAnchor(zone);
        const taken = [...w.cards.values()].filter((c) => c.workspaceId === workspaceId).map((c) => workspaceNodeRect(anchor, c));
        const placed = placeBench(zone, taken, new SpatialGrid<Rect>(w.items.values()), workspaceId, new Date().toISOString());
        if (placed) await repo.db.placements.bulkPut(placed.zone === zone ? [placed.bench] : [placed.zone, placed.bench]);
      }
      const ws = await repo.db.workspaces.get(workspaceId);
      if (ws && noteIds.length) {
        const craft = craftOf(ws);
        let ingredients = craft.ingredients;
        const at = new Date().toISOString();
        for (const id of noteIds) {
          const n = await repo.db.notes.get(id);
          if (n && !n.deletedAt) ingredients = addIngredient(ingredients, { id: uuid(), source: { kind: 'memory', id, revisionId: n.rev }, roles: [], roleConfirmedByHuman: false, addedBy: 'human', createdAt: at });
        }
        await repo.put('workspace', { ...ws, craft: { ...craft, ingredients } });
      }
      if (show) openStudio({ kind: 'bench', workspaceId });
    },
    [repo, openStudio],
  );

  /**
   * Rev.2.2 07.2–07.3: a workshop of its own, next to the last one, with the first note in its
   * middle. No name or setting is asked for; the name comes from that note and can be changed.
   */
  const thinkHere = useCallback(
    async (noteIds: string[], fromConceptId?: string): Promise<string> => {
      const w = live.current.world;
      const focal = noteIds[0] ? w.notes.get(noteIds[0]) : undefined;
      const now = new Date().toISOString();
      const workspace = draftEntity<Workspace>({ name: focal ? noteTitle(focal, w.attachments.get(focal.id)).slice(0, 40) : '新しい作業場', focalNoteId: focal?.id ?? null, lastOpenedAt: now, deletedAt: null });
      const area = { w: WORKSHOP_SIZE.w - ZONE_PAD * 2, h: WORKSHOP_SIZE.h - ZONE_HEAD - ZONE_PAD };
      const offsets = workshopLayout(noteIds.length, NOTE_CARD, area);
      const size = { w: WORKSHOP_SIZE.w, h: Math.max(WORKSHOP_SIZE.h, Math.max(0, ...offsets.map((o) => o.y + NOTE_CARD.height)) + ZONE_HEAD + ZONE_PAD) };
      const id = `workspace:${workspace.id}`;
      const last = settings.lastWorkspaceId ? w.items.get(`workspace:${settings.lastWorkspaceId}`) : undefined;
      const near = last && isZone(last) ? last : ([...w.items.values()].filter((it) => it.kind === 'workspace' && isZone(it)).at(-1) ?? null);
      const zone: Placement = { id, targetType: 'workspace', targetId: workspace.id, variant: 'workshop', ...size, ...newWorkshopSpot(w.grid, size, id, near, w.home ?? viewCenter()), userMoved: false, updatedAt: now };
      await repo.db.placements.put(zone);
      await repo.put('workspace', workspace);
      await repo.write(noteIds.map((refId, i) => ({ type: 'node' as const, record: draftEntity<WorkspaceNode>({ workspaceId: workspace.id, kind: 'note', refId, text: '', url: null, sourceType: null, ...offsets[i], ...NOTE_CARD }) })));
      if (fromConceptId) {
        const concept = await repo.db.concepts.get(fromConceptId);
        if (concept) await repo.put('concept', { ...concept, sourceWorkspaceId: workspace.id });
      }
      await repo.updateSettings({ lastWorkspaceId: workspace.id });
      setSelected(new Set([id]));
      if (noteIds.length) {
        await openBench(workspace.id, noteIds);
        notify('作業場を用意し、選んだ記憶を作業台の材料にしました（記憶は元の場所のまま）。');
        return workspace.id;
      } else {
        // 07.3-4: started from a new thought — the place to write opens in the middle of the workshop.
        fitZone(zone);
        setFocusId(null);
        setComposer({ at: { x: zone.x, y: zone.y + ZONE_HEAD / 2 }, mode: 'explicit', workspaceId: workspace.id, autoFocus: true });
      }
      return workspace.id;
    },
    [repo, notify, viewCenter, fitZone, settings.lastWorkspaceId, openBench],
  );

  /** 11: a concept goes back to a workshop to be thought over — its own, or a new one from its sources. */
  const rethink = useCallback(
    async (conceptId: string) => {
      const w = live.current.world;
      const concept = w.concepts.get(conceptId);
      if (!concept) return;
      if (concept.sourceWorkspaceId && w.workspaces.has(concept.sourceWorkspaceId)) jumpTo(`workspace:${concept.sourceWorkspaceId}`);
      else await thinkHere(concept.sourceNoteIds.filter((id) => w.notes.has(id)), concept.id);
    },
    [jumpTo, thinkHere],
  );

  const growConcept = useCallback(
    async (noteIds: string[], useAi: boolean, workspaceId: string | null = null) => {
      let concept;
      if (useAi) {
        notify('ローカルAIが構想の案を作っています…');
        const draft = await draftConcept(repo, settings.ai, noteIds);
        concept = await repo.createConcept({
          name: draft.name,
          summary: draft.summary,
          sections: draft.sections,
          sourceNoteIds: noteIds,
          sourceWorkspaceId: workspaceId,
          status: 'candidate',
          origin: 'ai',
          ai: { grounded: draft.grounded, speculative: draft.speculative, unverified: draft.unverified, evidence: draft.evidence, modelId: settings.ai.llmModel, generatedAt: new Date().toISOString() },
        });
      } else {
        concept = await repo.createConcept({ name: '新しい構想', sourceNoteIds: noteIds, sourceWorkspaceId: workspaceId, status: 'growing' });
      }
      openStudio({ kind: 'concept', id: concept.id });
    },
    [repo, settings.ai, notify, openStudio],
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
    // 07.6: two things in the same workshop get a link of that workshop only, until the user carries it over.
    if (from.kind === 'card' && target.kind === 'card' && from.workspaceId === target.workspaceId && from.id !== target.id) {
      const edge = draftEntity<WorkspaceEdge>({ workspaceId: from.workspaceId!, sourceNodeId: from.targetId, targetNodeId: target.targetId, relationId: null, reason: '', origin: 'human' });
      void repo.put('edge', edge).then(() => {
        undo.push({ label: '作業場の中の接続', undo: () => repo.write([{ type: 'edge', id: edge.id, remove: true }]), redo: () => repo.put('edge', edge) });
        notify('この作業場の中だけでつなげました。全体に反映するには作業場の欄から選べます（Ctrl+Zで取り消し）');
      });
      return;
    }
    if (a && b && a !== b) void connect(a, b);
    else if (a !== b) notify('つなげられるのは記憶どうしです');
  };

  /** SPEC_STUDIO 3-5 / 4-3: materials go on the bench of the workshop in use, or of a new one; notes are never copied. */
  const sendToStudio = useCallback(
    async ({ noteIds = [], relationId }: { noteIds?: string[]; relationId?: string }) => {
      const w = live.current.world;
      const relation = relationId ? w.relations.find((r) => r.id === relationId) : undefined;
      let workspaceId = settings.lastWorkspaceId && w.workspaces.has(settings.lastWorkspaceId) ? settings.lastWorkspaceId : null;
      const fresh = !workspaceId;
      if (!workspaceId) workspaceId = await thinkHere(noteIds.length ? noteIds : relation ? [relation.sourceNoteId, relation.targetNoteId] : []);
      else await openBench(workspaceId, noteIds, false);
      if (relation) {
        const ws = await repo.db.workspaces.get(workspaceId);
        if (ws) {
          const craft = craftOf(ws);
          const ingredients = addIngredient(craft.ingredients, { id: uuid(), source: { kind: 'relation', id: relation.id, revisionId: relation.rev }, roles: [], roleConfirmedByHuman: false, addedBy: 'human', createdAt: new Date().toISOString() });
          await repo.put('workspace', { ...ws, craft: { ...craft, ingredients } });
        }
      }
      openStudio({ kind: 'bench', workspaceId });
      // A new workshop already said so when it was made.
      if (!fresh) notify('構想スタジオの作業台に材料として加えました（元の記憶はそのまま）');
    },
    [repo, notify, settings.lastWorkspaceId, thinkHere, openBench, openStudio],
  );

  const actions: OceanActions = useMemo(
    () => ({
      world,
      // Going to a note always means seeing it where it lies, in the thought space.
      jumpTo: (id, options) => {
        if (id.startsWith('concept:')) return openStudio({ kind: 'concept', id: id.slice('concept:'.length) });
        // Coming from another view to look at a place: a note left open there would cover it.
        if (viewRef.current !== 'space' && options?.focus === false) setFocusId(null);
        setView('space');
        jumpTo(id, options);
      },
      focus: setFocusId,
      connect,
      disconnect,
      startLink,
      deleteWorkspace,
      pushUndo: (entry) => undo.push(entry),
      thinkHere: (ids, conceptId) => (setView('space'), thinkHere(ids, conceptId).catch((e) => notify(describeStorageError(e), 'error'))),
      startCraft: (ids) => thinkHere(ids).catch((e) => notify(describeStorageError(e), 'error')),
      sendToStudio: (m) => sendToStudio(m).catch((e) => notify(describeStorageError(e), 'error')),
      showView: setView,
      writeFrom: (id, bodies) => writeFrom(id, bodies).catch((e) => notify(describeStorageError(e), 'error')),
      showGroup: (groupId) => {
        const w = live.current.world;
        const table = w.items.get(`table:${groupId}`);
        if (table) {
          setView('space');
          setFocusId(null);
          return jumpTo(table.id, { focus: false });
        }
        const items = [...w.notes.values()].filter((n) => n.categoryIds.includes(groupId)).flatMap((n) => w.items.get(`memory:${n.id}`) ?? []);
        if (!items.length) return notify('このグループの記憶は空間にありません');
        setView('space');
        setFocusId(null);
        setSelected(new Set(items.map((it) => it.id)));
        // The person asked to see them together, so the camera frames them; none of them moves.
        store.remember(live.current.focusId);
        store.animateTo(fitCamera(boundsOf(items), store.size));
      },
      groupNotes: (ids, name) => groupNotes(ids, name).catch((e) => notify(describeStorageError(e), 'error')),
      layTable: (groupId, tidy) => layTable(groupId, tidy).catch((e) => notify(describeStorageError(e), 'error')),
      leaveGroup: (noteId, groupId) => leaveGroup(noteId, groupId).catch((e) => notify(describeStorageError(e), 'error')),
      showInCalendar: (noteId) => {
        const note = live.current.world.notes.get(noteId);
        if (!note) return;
        setCalendar({ day: noteDay(note), noteId });
        setView('calendar');
      },
      addToWorkspace: (id, ids) => addToWorkspace(id, ids).catch((e) => (notify(describeStorageError(e), 'error'), 0)),
      writeIn: (workspaceId) => {
        const zone = live.current.world.items.get(`workspace:${workspaceId}`);
        if (!zone) return;
        setFocusId(null);
        fitZone(zone);
        setComposer({ at: { x: zone.x, y: zone.y + ZONE_HEAD / 2 }, mode: 'explicit', workspaceId, autoFocus: true });
      },
      rethink: (id) => (setView('space'), rethink(id)).catch((e) => notify(describeStorageError(e), 'error')),
      openBench: (id, ids, show) => openBench(id, ids, show).catch((e) => notify(describeStorageError(e), 'error')),
      growConcept: (ids, ai, workspaceId) => growConcept(ids, ai, workspaceId).catch((e) => notify(e instanceof Error ? e.message : String(e), 'error')),
    }),
    [world, jumpTo, connect, disconnect, startLink, deleteWorkspace, undo, thinkHere, addToWorkspace, rethink, fitZone, growConcept, notify, openBench, sendToStudio, openStudio, groupNotes, layTable, leaveGroup, store, writeFrom],
  );
  showTable.current = actions.showGroup;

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
      const grid = new SpatialGrid<Rect>([...s.world.items.values(), ...composerRect()]);
      for (const e of kept) grid.insert({ id: `enc:${e.noteId}`, x: e.x, y: e.y, w: e.w, h: e.h });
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
    [repo, store, composerRect, settings.recallCount],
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
      const size = measureSticky(note, files);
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
      // Written in a workshop: the note itself stays in the ocean, the workshop gets a reference where it was written.
      if (from.workspaceId) {
        await addToWorkspace(from.workspaceId, [note.id], from.at);
        notify('作業場に置きました。記憶そのものは作業場の外の空間にあります。');
        return;
      }
      // Written on a table: the note belongs to that group from the start.
      const group = from.groupId && w.groups.get(from.groupId);
      if (group) {
        // The writing field stays open where it is, so the note goes into the next free place beside it.
        const on = [...(w.tables.get(group.id) ?? []), ...composerRect()];
        await regroup('グループに入れる', [{ ...p, ...spotOnTable(on, { ...p, ...from.at }), tableOf: group.id }], new Map([[note.id, [...note.categoryIds, group.id]]]));
        return;
      }
      setHighlight(p.id);
      const s = toScreen(store.cam, store.size, p.x, p.y);
      const inView = s.x > 0 && s.y > 0 && s.x < store.size.width && s.y < store.size.height;
      const where = nearText ? `「${nearText}」の近くに置きました` : '空いている場所に置きました';
      // Written from another view, the note still lives in the space; Home only means something there.
      if (viewRef.current !== 'space') notify(`思考空間の${where}`);
      else if (!inView) notify(`${where}（Home でそこへ移動できます）`);
      // 11.5: right after recording is one of the moments a past note may come back.
      window.setTimeout(() => void presentRecall(note), 600);
    },
    [repo, place, store, notify, viewCenter, presentRecall, addToWorkspace, regroup, composerRect],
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
      // A note let go on a table joins that group; one carried off its table leaves it, unless the whole table went along.
      const tables = [...w.items.values()].filter((it) => it.kind === 'table');
      const groups = new Map<string, string[]>();
      const joined = new Set<string>();
      const left = new Set<string>();
      const targets: Placement[] = [];
      for (const p of placements) {
        const to: Placement = { ...p, x: p.x + dx, y: p.y + dy, userMoved: true, updatedAt: at };
        targets.push(to);
        const note = p.targetType === 'memory' ? w.notes.get(p.targetId) : undefined;
        if (!note) continue;
        const home = tables.find((t) => w.tables.get(t.targetId)!.some((o) => o.id === p.id));
        if (home && w.tables.get(home.targetId)!.every((o) => ids.has(o.id))) continue;
        const over = tables.find((t) => !ids.has(t.id) && inZone(t, to));
        if (over === home) continue;
        const kept = note.categoryIds.filter((id) => id !== home?.targetId);
        if (home) left.add(home.targetId);
        to.tableOf = over?.targetId;
        groups.set(note.id, over && !kept.includes(over.targetId) ? [...kept, over.targetId] : kept);
        if (!over) continue;
        joined.add(over.targetId);
        const others = [...w.tables.get(over.targetId)!, ...targets.filter((o) => o !== to && o.tableOf === over.targetId)];
        Object.assign(to, spotOnTable(others, to));
      }
      if (groups.size) {
        await regroup('移動', targets, groups);
        const names = (set: Set<string>) => [...set].map((id) => `「${w.groups.get(id)?.name ?? ''}」`).join('');
        notify(`${[joined.size && `グループ${names(joined)}に入れました`, left.size && `グループ${names(left)}から出しました`].filter(Boolean).join('。')}（Ctrl+Zで戻せます）`);
        if (!cards.length) return;
      }
      // Undo writes the original positions back; redo writes the moved ones again.
      const apply = async (moved: boolean) => {
        if (!groups.size) await repo.db.placements.bulkPut(moved ? targets : placements);
        for (const c of cards) {
          const fresh = await repo.db.nodes.get(c.id);
          if (fresh) await repo.put('node', { ...fresh, x: c.x + (moved ? dx : 0), y: c.y + (moved ? dy : 0) });
        }
      };
      await apply(true);
      undo.push({ label: '移動', undo: () => apply(false), redo: () => apply(true) });
    },
    [repo, undo, regroup, notify],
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

  const liftCards = (ids: Set<string>, on: boolean) => {
    for (const id of ids) layer.current?.querySelector<HTMLElement>(`[data-item="${CSS.escape(id)}"]`)?.classList.toggle('lifted', on);
  };

  /**
   * Whether each of the last two presses landed on open ground. A double click is reported on this
   * box, which holds the pointer, so its own target cannot tell; and the first click on a note
   * already moves the camera away from under the second.
   */
  const downs = useRef<[boolean, boolean]>([false, false]);

  const onPointerDown = (e: React.PointerEvent) => {
    const p = local(e);
    downs.current = [downs.current[1], !isUiTarget(e.target) && !itemAt(e.target, p.x, p.y)];
    if (isUiTarget(e.target)) return;
    store.stop();
    pointers.current.set(e.pointerId, p);
    try {
      root.current!.setPointerCapture(e.pointerId);
    } catch {
      // A pointer that is already gone (or a synthetic one) cannot be captured; the gesture still works without it.
    }
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      gesture.current = { kind: 'pinch', dist: Math.hypot(a.x - b.x, a.y - b.y), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, z: store.cam.z };
      endDrag();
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
      const g = { kind: 'node' as const, pointer: e.pointerId, x: p.x, y: p.y, item: it, ids: dragSet(live.current.world, it, live.current.selected), moved: false, touch, shift: e.shiftKey, at: performance.now() };
      gesture.current = g;
      // The card shows it has been picked up, so the person knows the next move will carry it.
      if (touch) window.setTimeout(() => gesture.current === g && !g.moved && liftCards(g.ids, true), LONG_PRESS_MS);
      return;
    }
    if (e.shiftKey) {
      gesture.current = { kind: 'band', pointer: e.pointerId, x0: p.x, y0: p.y, x1: p.x, y1: p.y };
      return;
    }
    gesture.current = { kind: 'pan', pointer: e.pointerId, x: p.x, y: p.y, moved: false, blank: true, touch };
  };

  const endDrag = useCallback(() => {
    cancelAnimationFrame(dragFrame.current);
    dragFrame.current = 0;
    for (const el of drag.current?.elements ?? []) {
      el.style.translate = '';
      el.classList.remove('dragging');
    }
    drag.current = null;
  }, []);

  /** A mouse reports several positions per frame; the space is drawn once for all of them. */
  const moveDrag = (item: Item, ids: Set<string>, dx: number, dy: number) => {
    if (!drag.current || drag.current.dropped) {
      endDrag();
      const from = live.current.world;
      const elements = [...ids].flatMap((id) => layer.current?.querySelector<HTMLElement>(`[data-item="${CSS.escape(id)}"]`) ?? []);
      for (const el of elements) el.classList.add('dragging');
      drag.current = { ids, dx, dy, from, world: { ...from, items: new Map(from.items) }, lead: item.kind === 'memory' ? item.id : null, zones: [...from.items.values()].filter((it) => isZone(it) && !ids.has(it.id)), elements, dropped: false };
    }
    drag.current.dx = dx;
    drag.current.dy = dy;
    dragFrame.current ||= requestAnimationFrame(() => {
      dragFrame.current = 0;
      const d = drag.current;
      if (!d) return;
      for (const id of d.ids) {
        const it = d.from.items.get(id);
        if (it) d.world.items.set(id, { ...it, x: it.x + d.dx, y: it.y + d.dy });
      }
      for (const el of d.elements) el.style.translate = `${d.dx}px ${d.dy}px`;
      draw();
    });
  };

  // What was dropped stays where it was let go until its new place has come back from storage, so it never jumps back first.
  useLayoutEffect(() => {
    const d = drag.current;
    if (d?.dropped && [...d.ids].some((id) => world.items.get(id)?.x !== d.from.items.get(id)?.x || world.items.get(id)?.y !== d.from.items.get(id)?.y)) endDrag();
  }, [world, endDrag]);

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
      // On a touch screen, positions change only after a long press (SPEC_REDESIGN 3.4, PLACE-03).
      if (!g.moved && g.touch && performance.now() - g.at < LONG_PRESS_MS) {
        gesture.current = { kind: 'pan', pointer: g.pointer, x: g.x, y: g.y, moved: true, blank: false, touch: true };
        store.set(panBy(store.cam, p.x - g.x, p.y - g.y));
        return;
      }
      g.moved = true;
      // Positions change only by this explicit drag (PLACE-03).
      moveDrag(g.item, g.ids, (p.x - g.x) / store.cam.z, (p.y - g.y) / store.cam.z);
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
      // A drop that is still being stored belongs to an earlier press.
      const moved = g.moved ? drag.current : null;
      liftCards(g.ids, false);
      const dropped = g.item.kind === 'memory' && moved && moved.ids.size === 1 ? { x: g.item.x + moved.dx, y: g.item.y + moved.dy } : null;
      const workshop = dropped ? [...live.current.world.items.values()].find((it) => it.kind === 'workspace' && isZone(it) && inZone(it, dropped)) : undefined;
      if (g.moved && moved && workshop && dropped && e.type === 'pointerup') {
        // 07.4 / 04.3: dropping a memory on a workshop lays a reference there; the memory stays where it was.
        endDrag();
        void addToWorkspace(workshop.targetId, [g.item.targetId], dropped).then((n) => notify(n ? '作業場に参照を置きました（記憶は元の場所のまま）' : 'この記憶はすでに作業場にあります'));
      } else if (g.moved && moved && (moved.dx || moved.dy) && e.type === 'pointerup') {
        moved.dropped = true;
        void commitMove(moved.ids, moved.dx, moved.dy).catch((err) => {
          if (drag.current === moved) endDrag();
          notify(describeStorageError(err), 'error');
        });
      } else if (g.moved) endDrag();
      else if (!g.moved && e.type === 'pointerup') {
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
        if (isZone(it) || it.kind === 'bench') return false;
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

  /** Rev.2.2 06.2: back to the workshop last worked in, as it was left; else all workshops at once. */
  const goWorkshops = useCallback(() => {
    const w = live.current.world;
    const last = settings.lastWorkspaceId ? w.items.get(`workspace:${settings.lastWorkspaceId}`) : undefined;
    if (last && isZone(last)) {
      void repo.getMeta<Camera>(`workspaceCamera:${last.targetId}`).then((cam) => {
        if (cam && isCamera(cam) && inZone(last, { x: cam.cx, y: cam.cy })) {
          store.remember(live.current.focusId);
          store.animateTo(cam);
        } else fitZone(last);
      });
      return;
    }
    const zones = [...w.items.values()].filter((it) => it.kind === 'workspace' && isZone(it));
    if (!zones.length) return notify('まだ作業場がありません。記憶を選んで「ここから考える」から始められます。');
    store.remember(live.current.focusId);
    store.animateTo(fitCamera(boundsOf(zones), store.size));
  }, [settings.lastWorkspaceId, repo, store, fitZone, notify]);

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
    // On the phone the route belongs to the bottom bar; settings there are a page of their own.
    if (!phone && location.pathname !== '/') navigate('/', { replace: true });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // The space's shortcuts belong to the space; the other views have their own controls.
      if (e.isComposing || e.defaultPrevented || viewRef.current !== 'space') return;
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
      } else if (key.toLowerCase() === 'w') goWorkshops();
      else if (key === 'Enter' && live.current.selected.size === 1) {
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
  }, [escape, undo, notify, store, goHome, fitAll, openComposer, goWorkshops]);

  // Keeps the composer pinned to the spot it was opened at.
  const pinComposer = useCallback(() => {
    const el = composerBox.current;
    if (!el || !composer) return;
    const p = toScreen(store.cam, store.size, composer.at.x, composer.at.y);
    let left = p.x - el.offsetWidth / 2;
    let top = p.y - el.offsetHeight / 2;
    // While in use it stays reachable on screen; left idle and empty it lies in the world like anything else.
    const inUse = el.contains(document.activeElement) || !!el.querySelector('textarea')?.value;
    if (inUse) {
      left = Math.max(12, Math.min(store.size.width - el.offsetWidth - 12, left));
      top = Math.max(56, Math.min(store.size.height - el.offsetHeight - 72, top));
    }
    el.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
  }, [composer, store]);
  useEffect(() => {
    pinComposer();
    return store.subscribe(pinComposer);
  }, [pinComposer, store]);

  // ---- render ----------------------------------------------------------------------

  const stateOf = (id: string, noteId?: string) => stateClass({ selected: selected.has(id) || focusId === id, recall: !!noteId && encountered.has(noteId), highlight: highlight === id });

  const nodes =
    lod === 2 && cameraReady
      ? domIds.map((id) => {
          const it = world.items.get(id);
          if (!it) return null;
          if (it.kind === 'memory') {
            const note = world.notes.get(it.targetId);
            if (!note) return null;
            const bookmark = world.bookmarks.get(note.id);
            return <MemoryNode key={id} item={it} note={note} files={world.attachments.get(note.id) ?? NO_FILES} state={stateOf(id, note.id)} mark={bookmark && bookmarkColor(bookmark)[0]} />;
          }
          if (it.kind === 'bench') {
            const ws = world.workspaces.get(it.targetId);
            return ws ? <BenchCard key={id} item={it} workspace={ws} /> : null;
          }
          if (it.kind === 'workspace') {
            const ws = world.workspaces.get(it.targetId);
            if (!ws) return null;
            return isZone(it) ? <ZoneHead key={id} item={it} title={ws.name} role={zoneRole(it, world)} state={stateOf(id)} /> : <WorkspaceLabel key={id} item={it} workspace={ws} state={stateOf(id)} />;
          }
          if (it.kind === 'table') return <ZoneHead key={id} item={it} title={world.groups.get(it.targetId)?.name ?? ''} role={zoneRole(it, world)} state={stateOf(id)} />;
          const card = world.cards.get(it.targetId);
          if (!card) return null;
          const note = card.refId ? world.notes.get(card.refId) : undefined;
          return <CardNode key={id} item={it} card={card} note={note} files={(note && world.attachments.get(note.id)) ?? NO_FILES} state={stateOf(id, note?.id)} />;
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
          <FocusNote key={note.id} note={note} itemId={focusItem.id} onClose={() => setFocusId(null)} />
        </>
      );
  }

  // A deleted note leaves the world but stays selected, so undo brings it back selected; the bar counts only what is there.
  // A selected table stands for the notes on it, so a whole group can be taken to a workshop or a concept.
  const picked = new Set([...selected].flatMap((id) => world.tables.get(id.replace(/^table:/, ''))?.map((p) => p.id) ?? (world.items.has(id) ? [id] : [])));
  const present = picked.size;
  const single = selected.size === 1 ? world.items.get([...selected][0]) : undefined;
  const selectedNotes = [...picked].map((id) => world.items.get(id)).filter((it): it is Item => it?.kind === 'memory').map((it) => it.targetId);

  // A capture field left open belongs to the view it was opened in; its draft is kept either way.
  const switchView = (v: View) => {
    setComposer(null);
    setView(v);
  };

  return (
    <OceanContext.Provider value={actions}>
      <div
        ref={root}
        className={`ocean lod-${lod}${linkFrom ? ' connecting' : ''}${focusId ? ' focusing' : ''}${phone ? ' compact' : ''}`}
        // Hidden behind another view, the space takes no input and is not read out.
        inert={view !== 'space'}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endGesture}
        onPointerCancel={endGesture}
        onDoubleClick={(e) => {
          if (isUiTarget(e.target) || !downs.current.every(Boolean)) return;
          // With a note open, the ground around it is the way out of it.
          if (focusId) return setFocusId(null);
          const p = local(e);
          const at = toWorld(store.cam, store.size, p.x, p.y);
          const workshop = [...live.current.world.items.values()].find((it) => it.kind === 'workspace' && isZone(it) && inZone(it, at));
          const table = [...live.current.world.items.values()].find((it) => it.kind === 'table' && inZone(it, at));
          setComposer({ at, mode: 'explicit', workspaceId: workshop?.targetId, groupId: table?.targetId, autoFocus: true });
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
          <button type="button" className="tool-button" onClick={goWorkshops} title="作業場へ移動（W）">
            <PencilRuler size={18} aria-hidden="true" />
            <span>作業場</span>
          </button>
          {/* The PC has it in the rail, which the phone does not show. */}
          {phone && (
            <button type="button" className="tool-button" onClick={() => setPanel(panel === 'bookmarks' ? null : 'bookmarks')}>
              <span>栞</span>
            </button>
          )}
          <button type="button" className={`tool-button${panel === 'groups' ? ' chosen' : ''}`} onClick={() => setPanel(panel === 'groups' ? null : 'groups')} title="自分で決めたグループをまとめて見る">
            <Group size={18} aria-hidden="true" />
            <span>グループ</span>
          </button>
          <button type="button" className="tool-button" onClick={() => fitAll(true)} title="全体を見る（0）">
            <Maximize size={18} aria-hidden="true" />
            <span>全体</span>
          </button>
          <button type="button" className="tool-button connect-icon" onClick={() => setPanel('connect')} title="スマートフォンと接続" aria-label="スマートフォンと接続">
            <Smartphone size={18} aria-hidden="true" />
            <span>スマホ</span>
            <span className={`sync-dot sync-${syncView.status}`} aria-hidden="true" />
          </button>
          <span className="menu-anchor">
            <button type="button" className="tool-button" onClick={() => setPanel(panel === 'menu' ? null : 'menu')} aria-expanded={panel === 'menu'} aria-haspopup="menu" aria-label="その他">
              <Ellipsis size={18} aria-hidden="true" />
              <span>その他</span>
            </button>
            {panel === 'menu' && (
              <div className="menu right" role="menu">
                <button type="button" role="menuitem" onClick={() => setPanel('catalog')}>
                  目録（すべての記憶）
                </button>
                <button type="button" role="menuitem" onClick={() => setPanel('workspaces')}>
                  作業場
                </button>
                <button type="button" role="menuitem" onClick={() => (setPanel(null), void clearOverlaps().catch((e) => notify(describeStorageError(e), 'error')))} title="重なっている付箋だけを、近くの空いた所へ動かします（Ctrl+Zで戻せます）">
                  付箋の重なりをほどく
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

        {!!present && !focusId && (
          <div className="selection-bar ui" role="toolbar" aria-label="選択した記憶">
            <span className="small">{present}件を選択</span>
            {single && noteOfItem(world, single) && (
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
                  {selectedNotes.length === 1 ? 'ここから考える' : '作業場で考える'}
                </button>
                {!!world.workspaces.size && (
                  <select
                    value=""
                    aria-label="既存の作業場に参照を置く"
                    onChange={(e) =>
                      e.target.value &&
                      void addToWorkspace(e.target.value, selectedNotes).then((n) => {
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
                <button type="button" aria-expanded={grouping} onClick={() => setGrouping(!grouping)}>
                  グループにまとめる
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
            {grouping && !!selectedNotes.length && (
              <GroupInput noteIds={selectedNotes} onDone={() => setGrouping(false)} />
            )}
          </div>
        )}

        <div className="ocean-bottom ui">
          <button type="button" className="new-memo" onClick={openComposer} data-tip="記録（N／ダブルクリック）" aria-label="記録">
            <Plus size={22} />
          </button>
          <div className="ocean-corner">
          <Minimap world={world} store={store} />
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
        </div>

        {linkFrom && (
          <div className="link-hint ui" role="status">
            つなげる先の記憶をクリックしてください
            <button type="button" onClick={cancelLink}>
              やめる（Esc）
            </button>
          </div>
        )}
        {focusPanel && view === 'space' && (
          <div ref={focusBox} className="focus-box ui">
            {focusPanel}
          </div>
        )}
        {view === 'space' && composer && (!focusId || composer.mode === 'near' || composer.workspaceId) && (
          <div ref={composerBox} className="composer-box ui">
            <Composer key={`${composer.at.x},${composer.at.y}`} autoFocus={composer.autoFocus} onLoaded={pinComposer} onSaved={(note) => void saved(note, composer).catch((e) => notify(describeStorageError(e), 'error'))} onClose={() => setComposer(null)} />
          </div>
        )}
        {panel === 'groups' && (
          <div className="ui">
            <GroupsPanel onClose={closePanel} />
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
        {!cameraReady && <p className="ocean-loading">読み込み中…</p>}
      </div>
      <nav className="view-tabs ui" aria-label="見え方">
        {(
          [
            ['space', '思考空間', Waypoints, '記憶を自由に置く'],
            ['studio', '構想スタジオ', Lightbulb, '記憶から形を作る'],
            ['calendar', 'カレンダー', CalendarDays, 'いつ書いたかから記憶をたどる'],
          ] as const
        ).map(([v, name, Icon, hint]) => (
          <button key={v} type="button" className={view === v ? 'chosen' : ''} aria-current={view === v ? 'page' : undefined} onClick={() => switchView(v)} title={hint}>
            <Icon size={18} aria-hidden="true" />
            <span>{name}</span>
          </button>
        ))}
        <span className="view-tabs-gap" aria-hidden="true" />
        <button type="button" className={panel === 'search' ? 'chosen' : ''} onClick={() => setPanel(panel === 'search' ? null : 'search')} title="記憶を探す（Ctrl+K）" aria-label="探す">
          <Search size={18} aria-hidden="true" />
          <span>探す</span>
        </button>
        <button type="button" className={panel === 'bookmarks' ? 'chosen' : ''} onClick={() => setPanel(panel === 'bookmarks' ? null : 'bookmarks')} title="栞を挟んだ記憶の一覧">
          <Bookmark size={18} aria-hidden="true" />
          <span>栞</span>
        </button>
        <button type="button" className={panel === 'trash' ? 'chosen' : ''} onClick={() => setPanel(panel === 'trash' ? null : 'trash')} title="削除した記憶を見る・戻す">
          <Trash2 size={18} aria-hidden="true" />
          <span>ゴミ箱</span>
        </button>
        <button type="button" className={panel === 'settings' ? 'chosen' : ''} onClick={() => setPanel(panel === 'settings' ? null : 'settings')} title="設定・同期・バックアップ">
          <Settings size={18} aria-hidden="true" />
          <span>設定</span>
        </button>
      </nav>
      {/* Opened from any view, so they sit above the views rather than inside the space. */}
      {(panel === 'search' || panel === 'settings' || panel === 'connect' || panel === 'trash' || panel === 'bookmarks') && (
        <div className="ui top-sheet">
          {panel === 'search' && <SearchPanel onClose={closePanel} />}
          {panel === 'settings' && <SettingsPanel onClose={closePanel} />}
          {panel === 'connect' && <ConnectSheet onClose={closePanel} />}
          {panel === 'trash' && <TrashSheet onClose={closePanel} />}
          {panel === 'bookmarks' && <BookmarksPanel onClose={closePanel} />}
        </div>
      )}
      {view !== 'space' && (
        // The other views cover the space, so the name and the way to write come along on top of them.
        <>
          <h1 className="ocean-logo view-logo ui">
            <button type="button" onClick={() => switchView('space')} title="思考空間に戻る">
              <Logo size={26} /> ShiOri
            </button>
          </h1>
          <button type="button" className="new-memo view-new-memo ui" onClick={openComposer} data-tip="記録" aria-label="記録">
            <Plus size={22} />
          </button>
          {composer && (
            <div className="view-composer ui">
              <Composer autoFocus onSaved={(note) => void saved(note, composer).catch((e) => notify(describeStorageError(e), 'error'))} onClose={() => setComposer(null)} />
            </div>
          )}
        </>
      )}
      <Suspense fallback={null}>
        {view === 'studio' && <StudioView target={studio} onOpen={setStudio} />}
        {view === 'calendar' && <CalendarView target={calendar} onTarget={setCalendar} />}
      </Suspense>
      {!phone && <Tutorial steps={PC_STEPS} />}
    </OceanContext.Provider>
  );
}
