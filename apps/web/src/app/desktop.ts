import Dexie from 'dexie';
import { Channel, invoke } from '@tauri-apps/api/core';
import { attachmentHashes, exportBackup, importBackup } from '@shiori/storage';
import type { ImportResult, Repo } from '@shiori/storage';
import { saveAll } from './leaving';
import { stamp } from './files';

/** Whether this page runs inside the PC app (apps/desktop) rather than in a browser. */
export const inDesktopApp = '__TAURI_INTERNALS__' in window;

/** Where a phone opens ShiOri; the PC app's own address means nothing to other devices. */
export const APP_URL = inDesktopApp ? 'https://hinnsisann.github.io/shiori/' : `${location.origin}${location.pathname}`;

// ---- model server -------------------------------------------------------------

let requests = 0;

/** `fetch` for the model server on this PC, which would turn away the app's own address. */
export async function fetchLocal(url: URL, init?: { method: 'POST'; headers: Record<string, string>; body: string; signal?: AbortSignal }): Promise<Response> {
  if (!inDesktopApp) return fetch(url, init);
  const signal = init?.signal;
  signal?.throwIfAborted();
  const id = ++requests;
  const cancel = () => void invoke('ai_cancel', { id });
  signal?.addEventListener('abort', cancel);
  try {
    const [status, body] = await invoke<[number, string]>('ai_request', { id, url: url.href, body: init?.body ?? null });
    return new Response(body, { status });
  } catch (error) {
    signal?.throwIfAborted();
    throw new Error(String(error));
  } finally {
    signal?.removeEventListener('abort', cancel);
  }
}

// ---- automatic backups ----------------------------------------------------------

/** While the window stays open, changes wait this long at most for a backup; closing it makes one too. */
const BACKUP_EVERY_MS = 10 * 60_000;
/** Tables that are only a cache, a log or this window's view; a change there is not worth a backup. */
const NOT_BACKED_UP = /\/(meta|jobs|vectors|profiles|candidates|creativeProfiles|creativeEvents|recallEvents|syncState|devices|blobChunks|layout)\//;

export interface BackupState {
  at: string | null;
  error: string | null;
}

const PENDING = 'autoBackupPending';
export const BACKUP_STATE = 'autoBackup';

/** Something was written since the last backup; also kept in the database, for a session that ends abruptly. */
let dirty = false;

function setDirty(repo: Repo, value: boolean): Promise<void> {
  dirty = value;
  return repo.setMeta(PENDING, value);
}

async function backUp(repo: Repo): Promise<void> {
  const previous = await repo.getMeta<BackupState>(BACKUP_STATE);
  try {
    // Cleared first: what is written while the backup is being made belongs to the next one.
    await setDirty(repo, false);
    const hashes = await attachmentHashes(repo);
    const there = new Set(await invoke<string[]>('backup_attachments'));
    for (const hash of hashes) {
      if (there.has(hash)) continue;
      const blob = await repo.getBlob(hash);
      if (blob) await invoke('backup_write_attachment', await blob.arrayBuffer(), { headers: { name: hash } });
    }
    const zip = await exportBackup(repo, { attachments: false });
    const name = `shiori-${stamp(true)}`;
    await invoke('backup_write_list', { name, hashes });
    await invoke('backup_write', zip, { headers: { name } });
    await repo.setMeta(BACKUP_STATE, { at: new Date().toISOString(), error: null } satisfies BackupState);
  } catch (error) {
    await setDirty(repo, true);
    await repo.setMeta(BACKUP_STATE, { at: previous?.at ?? null, error: error instanceof Error ? error.message : String(error) } satisfies BackupState);
    throw error;
  }
}

let running: Promise<void> | null = null;
/** One at a time; asking again while one runs waits for that one. */
export const backUpNow = (repo: Repo) => (running ??= backUp(repo).finally(() => (running = null)));

export interface StoredBackup {
  name: string;
  size: number;
}

export const listBackups = () => invoke<StoredBackup[]>('backup_list');
export const backupFolder = () => invoke<string>('backup_folder');
export const openBackupFolder = () => invoke<void>('open_backup_folder');

export async function restoreBackup(repo: Repo, name: string): Promise<ImportResult> {
  const zip = new Uint8Array(await invoke<ArrayBuffer>('backup_read', { name }));
  return importBackup(repo, zip, async (hash) => {
    const bytes = new Uint8Array(await invoke<ArrayBuffer>('backup_read_attachment', { hash }));
    return bytes.length ? bytes : null;
  });
}

/**
 * Keeps the backups going, and saves everything when the window is closed: the app then ends the
 * whole page (`unmount` lets open panels store what they hold) and only its tray icon stays.
 */
export async function runInDesktopApp(repo: Repo, unmount: () => void): Promise<void> {
  let timer: number | undefined;
  const schedule = () => {
    timer ??= window.setTimeout(() => {
      timer = undefined;
      void backUpNow(repo).catch(() => {});
    }, BACKUP_EVERY_MS);
  };
  dirty = !!(await repo.getMeta<boolean>(PENDING));
  if (dirty) schedule();
  Dexie.on('storagemutated', (parts) => {
    if (!Object.keys(parts).some((key) => key.startsWith(`idb://${repo.db.name}/`) && !NOT_BACKED_UP.test(key))) return;
    schedule();
    if (!dirty) void setDirty(repo, true);
  });

  const leave = new Channel<null>();
  leave.onmessage = async () => {
    await saveAll();
    unmount();
    // The panels' last writes were started just now; the backup reads after them.
    await new Promise((resolve) => setTimeout(resolve, 200));
    if (dirty) await backUpNow(repo).catch(() => {});
    await invoke('left');
  };
  await invoke('ready', { leave });
  void navigator.storage.persist();
}
