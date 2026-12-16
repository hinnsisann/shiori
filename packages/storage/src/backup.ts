import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import { ENTITY_TYPES, PLACEMENT_TARGETS, SCHEMA_VERSION, isCoord, sha256Hex } from '@shiori/core';
import type { Change, Draft, Placement, Settings } from '@shiori/core';
import { TABLE_OF } from './db';
import { StorageError, type Repo } from './repo';

/** Uncompressed size accepted on import; protects against zip bombs. */
export const MAX_IMPORT_BYTES = 1024 * 1024 * 1024;
const ENTRY = /^(manifest\.json|records\.json|attachments\/[0-9a-f]{64})$/;

interface Manifest {
  format: 'shiori-backup';
  schemaVersion: number;
  exportedAt: string;
  deviceId: string;
  counts: Record<string, number>;
  recordsSha256: string;
  attachments: { sha256: string; size: number }[];
}

/** The attachments a backup needs: those of notes, trashed ones included, and of unsaved writing. */
export async function attachmentHashes(repo: Repo): Promise<string[]> {
  const drafts = await repo.db.drafts.toArray();
  const wanted = new Set([...(await repo.db.attachments.toArray()).map((a) => a.sha256), ...drafts.flatMap((d) => d.files.map((f) => f.sha256))]);
  const stored = new Set(await repo.db.blobs.toCollection().primaryKeys());
  return [...wanted].filter((hash) => stored.has(hash));
}

/**
 * The change log is the source of truth; `records` is a readable snapshot of
 * the current state for people inspecting the file. Without `attachments` the file only lists them,
 * for a caller that keeps them beside it once instead of in every backup.
 */
export async function exportBackup(repo: Repo, { attachments: withAttachments = true } = {}): Promise<Uint8Array> {
  const db = repo.db;
  const changes = await db.changes.toArray();
  const records: Record<string, unknown[]> = {};
  const counts: Record<string, number> = { changes: changes.length };
  for (const type of ENTITY_TYPES) {
    const rows = await db.table(TABLE_OF[type]).toArray();
    records[TABLE_OF[type]] = rows;
    counts[TABLE_OF[type]] = rows.length;
  }
  // World positions are device-local and not synced, so the backup is their only copy elsewhere (SAFE-02).
  const placements = await db.placements.toArray();
  counts.placements = placements.length;
  // Rev.2.3: crafts, user recipes and forms exist only on this device.
  const local = { craftRuns: await db.craftRuns.toArray(), creativeRecipes: await db.creativeRecipes.toArray(), creativeForms: await db.creativeForms.toArray(), drafts: await db.drafts.toArray() };
  for (const [name, rows] of Object.entries(local)) counts[name] = rows.length;
  const recordsBytes = strToU8(JSON.stringify({ changes, records, placements, local, settings: await repo.getMeta('settings') }));
  const files: Zippable = { 'records.json': recordsBytes };
  const attachments: Manifest['attachments'] = [];
  for (const hash of await attachmentHashes(repo)) {
    const blob = (await repo.getBlob(hash))!;
    if (withAttachments) files[`attachments/${hash}`] = [new Uint8Array(await blob.arrayBuffer()), { level: 0 }];
    attachments.push({ sha256: hash, size: blob.size });
  }
  const manifest: Manifest = {
    format: 'shiori-backup',
    schemaVersion: SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    deviceId: repo.deviceId,
    counts,
    recordsSha256: await sha256Hex(recordsBytes),
    attachments,
  };
  files['manifest.json'] = strToU8(JSON.stringify(manifest, null, 2));
  return zipSync(files);
}

function isChange(value: unknown): value is Change {
  const c = value as Change;
  return (
    typeof c === 'object' &&
    c !== null &&
    typeof c.opId === 'string' &&
    ENTITY_TYPES.includes(c.entityType) &&
    typeof c.entityId === 'string' &&
    typeof c.rev === 'string' &&
    Array.isArray(c.parents) &&
    typeof c.lamport === 'number' &&
    (c.operation === 'put' || c.operation === 'delete') &&
    typeof c.originDeviceId === 'string' &&
    typeof c.sequence === 'number' &&
    (c.operation === 'delete' || (typeof c.record === 'object' && c.record !== null && c.record.id === c.entityId))
  );
}

export interface ImportResult {
  changes: number;
  applied: number;
  attachmentsAdded: number;
  /** Listed in the backup but found neither in it nor beside it. */
  attachmentsMissing: number;
  placementsAdded: number;
}

const TARGETS = new Set<string>(PLACEMENT_TARGETS);

function isPlacement(value: unknown): value is Placement {
  const p = value as Placement;
  return (
    typeof p === 'object' &&
    p !== null &&
    typeof p.targetId === 'string' &&
    TARGETS.has(p.targetType) &&
    p.id === `${p.targetType}:${p.targetId}` &&
    [p.x, p.y, p.w, p.h].every(isCoord) &&
    p.w > 0 &&
    p.h > 0 &&
    typeof p.variant === 'string' &&
    typeof p.userMoved === 'boolean'
  );
}

function isDraft(value: unknown): value is Draft {
  const d = value as Draft;
  return typeof d === 'object' && d !== null && typeof d.id === 'string' && typeof d.content === 'string' && Array.isArray(d.files) && d.files.every((f) => typeof f?.sha256 === 'string');
}

/**
 * Merges a backup into the current data. Validation happens before anything is written.
 * `readAttachment` finds the attachments of a backup written without them.
 */
export async function importBackup(repo: Repo, data: Uint8Array, readAttachment?: (hash: string) => Promise<Uint8Array | null>): Promise<ImportResult> {
  let total = 0;
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(data, {
      filter(file) {
        if (!ENTRY.test(file.name)) throw new StorageError(`バックアップに想定外のファイルがあります: ${file.name}`);
        total += file.originalSize;
        if (total > MAX_IMPORT_BYTES) throw new StorageError('展開後のサイズが上限を超えるため読み込みを中止しました。');
        return true;
      },
    });
  } catch (error) {
    if (error instanceof StorageError) throw error;
    throw new StorageError('ZIPとして読み込めませんでした。ファイルが壊れている可能性があります。');
  }
  if (!entries['manifest.json'] || !entries['records.json']) throw new StorageError('ShiOriのバックアップではありません。');
  const manifest = JSON.parse(strFromU8(entries['manifest.json'])) as Manifest;
  if (manifest.format !== 'shiori-backup') throw new StorageError('ShiOriのバックアップではありません。');
  if (manifest.schemaVersion > SCHEMA_VERSION) throw new StorageError('より新しい版のShiOriで作られたバックアップです。アプリを更新してください。');
  if ((await sha256Hex(entries['records.json'])) !== manifest.recordsSha256) throw new StorageError('records.json のハッシュが一致しません。');

  const parsed = JSON.parse(strFromU8(entries['records.json'])) as { changes: unknown[]; placements?: unknown[]; local?: Record<string, unknown[]>; settings?: Partial<Settings> };
  if (!Array.isArray(parsed.changes) || !parsed.changes.every(isChange)) throw new StorageError('変更履歴の形式が正しくありません。');
  const placements = parsed.placements ?? [];
  if (!Array.isArray(placements) || !placements.every(isPlacement)) throw new StorageError('配置データの形式が正しくありません。');
  const changes = parsed.changes as Change[];

  const blobs = new Map<string, Uint8Array>();
  for (const [name, bytes] of Object.entries(entries)) {
    if (!name.startsWith('attachments/')) continue;
    const hash = name.slice('attachments/'.length);
    if ((await sha256Hex(bytes)) !== hash) throw new StorageError(`添付 ${hash.slice(0, 8)}… のハッシュが一致しません。`);
    blobs.set(hash, bytes);
  }
  let attachmentsMissing = 0;
  for (const { sha256 } of manifest.attachments) {
    if (blobs.has(sha256) || (await repo.db.blobs.get(sha256))) continue;
    const bytes = await readAttachment?.(sha256);
    if (!bytes) attachmentsMissing++;
    else if ((await sha256Hex(bytes)) !== sha256) throw new StorageError(`添付 ${sha256.slice(0, 8)}… のハッシュが一致しません。`);
    else blobs.set(sha256, bytes);
  }

  const mimeOf = new Map<string, string>();
  for (const c of changes) {
    if (c.entityType !== 'attachment' || c.operation !== 'put' || !c.record || !('sha256' in c.record)) continue;
    mimeOf.set(c.record.sha256, c.record.mime);
  }
  const drafts = (parsed.local?.drafts ?? []).filter(isDraft);
  for (const f of drafts.flatMap((d) => d.files)) mimeOf.set(f.sha256, f.mime);

  let attachmentsAdded = 0;
  for (const [hash, bytes] of blobs) {
    if (await repo.db.blobs.get(hash)) continue;
    await repo.db.blobs.put({ hash, blob: new Blob([bytes as BlobPart], { type: mimeOf.get(hash) ?? '' }), size: bytes.byteLength });
    attachmentsAdded++;
  }

  // Positions already on this device win; the backup only fills in the missing ones. They come before
  // the notes: an open space gives every note it has no position for a new one at once.
  const placed = new Set(await repo.db.placements.toCollection().primaryKeys());
  const missing = placements.filter((p) => !placed.has(p.id));
  await repo.db.placements.bulkPut(missing);
  const applied = await repo.applyRemote(changes);
  // Records already here win, as with positions.
  for (const name of ['craftRuns', 'creativeRecipes', 'creativeForms'] as const) {
    const rows = parsed.local?.[name];
    if (!Array.isArray(rows)) continue;
    const table = repo.db.table<{ id: string }, string>(name);
    const have = new Set(await table.toCollection().primaryKeys());
    await table.bulkPut(rows.filter((r): r is { id: string } => !!r && typeof (r as { id?: unknown }).id === 'string' && !have.has((r as { id: string }).id)));
  }
  const open = new Set(await repo.db.drafts.toCollection().primaryKeys());
  await repo.db.drafts.bulkPut(drafts.filter((d) => !open.has(d.id)));
  if (parsed.settings && typeof parsed.settings === 'object' && !(await repo.getMeta('settings'))) await repo.setMeta('settings', parsed.settings);
  return { changes: changes.length, applied, attachmentsAdded, attachmentsMissing, placementsAdded: missing.length };
}
