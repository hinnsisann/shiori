import { useContext, useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { formatBytes, formatDate, noteTitle } from '@shiori/core';
import type { LayoutMode, RecallMode } from '@shiori/core';
import { describeStorageError, draftEntity, exportBackup, importBackup } from '@shiori/storage';
import type { Category } from '@shiori/core';
import { useAllNotes, useAttachments, useCategories, useNotify, useRepo, useSettings } from './context';
import { addDemoData, inDemoSpace, removeDemoData, switchSpace } from './demo';
import { downloadBlob, stamp } from './files';
import { AiSection } from '../ai/AiSection';
import { OceanContext } from '../ocean/actions';
import { SyncPanel } from './SyncPanel';
import { ConnectPanel } from './ConnectPanel';
import { restartTutorial } from './Tutorial';
import { requestPersistence } from './useDraft';

export const CATEGORY_COLORS = ['#7d8f69', '#6f8592', '#9a7b6f', '#7f7493', '#6e8f86', '#a08c5b', '#8c6f7a', '#857f74'];

function BackupSection() {
  const repo = useRepo();
  const notify = useNotify();
  const [busy, setBusy] = useState(false);
  const lastBackup = useLiveQuery(() => repo.getMeta<string>('lastBackupAt'), [repo]);

  const exportNow = async () => {
    setBusy(true);
    try {
      const zip = await exportBackup(repo);
      downloadBlob(new Blob([zip as BlobPart], { type: 'application/zip' }), `shiori-backup-${stamp()}.zip`);
      await repo.setMeta('lastBackupAt', new Date().toISOString());
    } catch (error) {
      notify(describeStorageError(error), 'error');
    } finally {
      setBusy(false);
    }
  };

  const importFile = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      const result = await importBackup(repo, new Uint8Array(await file.arrayBuffer()));
      notify(`読み込みました：変更 ${result.changes}件中 ${result.applied}件を統合、添付 ${result.attachmentsAdded}件を追加（重複は除外）`);
    } catch (error) {
      notify(describeStorageError(error), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel">
      <h2>バックアップ</h2>
      <p className="muted small">
        ブラウザのデータ消去や端末の故障に備えて、定期的にZIPで保存してください。読み込みは既存のデータと統合し、上書きはしません。
      </p>
      <p className="small">最終バックアップ: {lastBackup ? formatDate(lastBackup) : 'まだありません'}</p>
      <div className="row">
        <button type="button" className="primary" disabled={busy} onClick={() => void exportNow()}>
          バックアップを保存
        </button>
        <label className="button">
          バックアップを読み込む
          <input type="file" accept=".zip,application/zip" hidden disabled={busy} onChange={(e) => void importFile(e.target.files?.[0]).finally(() => (e.target.value = ''))} />
        </label>
      </div>
    </section>
  );
}

function StorageSection() {
  const notify = useNotify();
  const [info, setInfo] = useState<{ usage: number; quota: number; persisted: boolean } | null>(null);
  const refresh = async () => {
    const estimate = await navigator.storage?.estimate?.();
    const persisted = (await navigator.storage?.persisted?.()) ?? false;
    setInfo({ usage: estimate?.usage ?? 0, quota: estimate?.quota ?? 0, persisted });
  };
  useEffect(() => {
    void refresh();
  }, []);
  return (
    <section className="panel">
      <h2>保存容量</h2>
      {info ? (
        <p className="small">
          使用量 {formatBytes(info.usage)} / 推定上限 {info.quota ? formatBytes(info.quota) : '不明'}・永続化: {info.persisted ? '許可済み' : '未許可'}
        </p>
      ) : (
        <p className="muted small">確認中…</p>
      )}
      <p className="muted small">永続化はブラウザが自動消去しにくくする仕組みですが、保証ではありません。バックアップを併用してください。</p>
      {info && !info.persisted && (
        <button
          type="button"
          onClick={() =>
            void requestPersistence().then((ok) => {
              notify(ok ? '永続化が許可されました' : 'ブラウザが永続化を許可しませんでした', ok ? 'info' : 'error');
              void refresh();
            })
          }
        >
          永続化を要求
        </button>
      )}
    </section>
  );
}

function DisplaySection() {
  const repo = useRepo();
  const settings = useSettings();
  return (
    <section className="panel">
      <h2>表示と再発見</h2>
      <div className="grid-2">
        <label className="field">
          <span className="field-label">画面</span>
          <select value={settings.layoutMode} onChange={(e) => void repo.updateSettings({ layoutMode: e.target.value as LayoutMode })}>
            <option value="auto">自動（画面幅で切替）</option>
            <option value="pc">PC表示</option>
            <option value="mobile">モバイル表示</option>
          </select>
        </label>
        <label className="field">
          <span className="field-label">再発見の出し方</span>
          <select value={settings.recallMode} onChange={(e) => void repo.updateSettings({ recallMode: e.target.value as RecallMode })}>
            <option value="quiet">A：表示名だけを空間に置く</option>
            <option value="gentle">B：抜粋を添えて空間に置く</option>
          </select>
        </label>
        <label className="field">
          <span className="field-label">一度に空間へ出す過去の記憶（最大）</span>
          <select value={settings.recallCount} onChange={(e) => void repo.updateSettings({ recallCount: Number(e.target.value) })}>
            {[0, 1, 2, 3].map((n) => (
              <option key={n} value={n}>
                {n === 0 ? '再提示しない' : `${n}件`}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="field-label">同じメモを再提示する間隔（日）</span>
          <input type="number" min={1} max={365} value={settings.recallIntervalDays} onChange={(e) => void repo.updateSettings({ recallIntervalDays: Math.max(1, Number(e.target.value) || 7) })} />
        </label>
      </div>
      <p className="muted small">通知・強制表示・復習ノルマはありません。再提示は次回の起動から反映されます。</p>
      {settings.excludedNoteIds.length > 0 && (
        <p className="small">
          再提示しないメモ: {settings.excludedNoteIds.length}件{' '}
          <button type="button" className="link" onClick={() => void repo.updateSettings({ excludedNoteIds: [] })}>
            すべて対象に戻す
          </button>
        </p>
      )}
    </section>
  );
}

function CategorySection() {
  const repo = useRepo();
  const categories = useCategories();
  const [name, setName] = useState('');
  const add = async () => {
    if (!name.trim()) return;
    await repo.put('category', draftEntity<Category>({ name: name.trim(), color: CATEGORY_COLORS[categories.size % CATEGORY_COLORS.length] }));
    setName('');
  };
  return (
    <section className="panel">
      <h2>カテゴリ</h2>
      <p className="muted small">分類は任意です。色だけでなく名前でも区別できます。</p>
      <ul className="plain category-list">
        {[...categories.values()].map((c) => (
          <li key={c.id}>
            <span className="swatch" style={{ background: c.color }} aria-hidden="true" />
            <input defaultValue={c.name} aria-label="カテゴリ名" onBlur={(e) => e.target.value.trim() && e.target.value !== c.name && void repo.put('category', { ...c, name: e.target.value.trim() })} />
            <select value={c.color} aria-label="色" onChange={(e) => void repo.put('category', { ...c, color: e.target.value })}>
              {CATEGORY_COLORS.map((color, i) => (
                <option key={color} value={color}>
                  色{i + 1}
                </option>
              ))}
            </select>
          </li>
        ))}
      </ul>
      <div className="row">
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="新しいカテゴリ" onKeyDown={(e) => e.key === 'Enter' && void add()} />
        <button type="button" onClick={() => void add()}>
          追加
        </button>
      </div>
    </section>
  );
}

/** Deleted workspaces: restore, or remove for good. The notes they referred to are never touched. */
export function TrashedWorkspaces() {
  const repo = useRepo();
  const notify = useNotify();
  const trashed = useLiveQuery(() => repo.db.workspaces.filter((w) => !!w.deletedAt).toArray(), [repo]);
  if (!trashed?.length) return null;
  const purge = async (id: string, name: string) => {
    if (!window.confirm(`作業場「${name}」を完全に削除します。置いてあった参照と作業場内の線も消え、元に戻せません。元の記憶は残ります。よろしいですか？`)) return;
    await repo.purgeWorkspace(id);
    notify('作業場を完全に削除しました（元の記憶は残っています）');
  };
  return (
    <ul className="plain">
      {trashed.map((w) => (
        <li key={w.id} className="trash-item">
          <span>作業場：{w.name}</span>
          <span className="muted small">削除: {formatDate(w.deletedAt!)}</span>
          <button type="button" onClick={() => void repo.restoreWorkspace(w.id).then(() => notify('作業場を元に戻しました'))}>
            元に戻す
          </button>
          <button type="button" className="danger" onClick={() => void purge(w.id, w.name)}>
            完全に削除
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Deleted notes and workspaces: restore, or remove for good. Also opened on its own as the trash. */
export function TrashSection({ heading = true }: { heading?: boolean }) {
  const repo = useRepo();
  const notify = useNotify();
  const notes = useAllNotes();
  const { byNote } = useAttachments();
  const trashed = (notes ?? []).filter((n) => n.deletedAt).sort((a, b) => (a.deletedAt! < b.deletedAt! ? 1 : -1));
  const purge = async (id: string, title: string) => {
    if (!window.confirm(`「${title}」を完全に削除します。添付と履歴を含め、元に戻せません。よろしいですか？`)) return;
    await repo.purgeNote(id);
    notify('完全に削除しました');
  };
  return (
    <section className="panel" id="trash">
      {heading && <h2>ゴミ箱</h2>}
      {!trashed.length && <p className="muted small">削除した記憶はありません。</p>}
      <ul className="plain">
        {trashed.map((n) => (
          <li key={n.id} className="trash-item">
            <span>{noteTitle(n, byNote.get(n.id))}</span>
            <span className="muted small">削除: {formatDate(n.deletedAt!)}</span>
            <button type="button" onClick={() => void repo.restoreNote(n.id)}>
              元に戻す
            </button>
            <button type="button" className="danger" onClick={() => void purge(n.id, noteTitle(n, byNote.get(n.id)))}>
              完全に削除
            </button>
          </li>
        ))}
      </ul>
      <TrashedWorkspaces />
    </section>
  );
}

function ConflictLink({ id }: { id: string }) {
  const ocean = useContext(OceanContext);
  const notes = useAllNotes();
  const note = notes?.find((n) => n.id === id);
  const title = note ? noteTitle(note) : 'メモ';
  // On the PC the note opens where it lies in the world; on the phone, as a page.
  return ocean ? (
    <button type="button" className="link" onClick={() => ocean.jumpTo(`memory:${id}`)}>
      {title}を開いて確認
    </button>
  ) : (
    <Link to={`/note/${id}`}>{title}を開いて確認</Link>
  );
}

function ConflictSection() {
  const repo = useRepo();
  const conflicts = useLiveQuery(() => repo.db.conflicts.filter((c) => !c.resolved && c.entityType === 'note').toArray(), [repo]);
  if (!conflicts?.length) return null;
  return (
    <section className="panel">
      <h2>同期の競合</h2>
      <p className="small">別の端末と同時に編集されたメモがあります。どちらの版も保存されています。</p>
      <ul className="plain">
        {[...new Set(conflicts.map((c) => c.entityId))].map((id) => (
          <li key={id}>
            <ConflictLink id={id} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function DemoSection() {
  const repo = useRepo();
  const notify = useNotify();
  const count = useLiveQuery(() => repo.db.notes.filter((n) => n.demo).count(), [repo]);
  return (
    <section className="panel">
      <h2>デモ空間</h2>
      <p className="muted small">発表・動作確認用の匿名サンプルは、あなたの記憶とは別のデータベースに置かれます。サンプルはすべて「デモ」と表示され、実在の研究や記録ではありません。</p>
      <div className="row">
        {inDemoSpace() ? (
          <>
            <strong className="small">いまデモ空間を表示しています。</strong>
            <button type="button" className="primary" onClick={() => switchSpace(false)}>
              自分の記憶に戻る
            </button>
            <button type="button" onClick={() => void addDemoData(repo).then((n) => notify(`デモのメモを${n}件追加しました`))}>
              サンプルを追加
            </button>
          </>
        ) : (
          <button type="button" onClick={() => switchSpace(true)}>
            デモ空間を開く
          </button>
        )}
        {!!count && (
          <button type="button" className="danger" onClick={() => window.confirm(`デモデータ${count}件を完全に削除しますか？`) && void removeDemoData(repo).then((n) => notify(`デモデータ${n}件を削除しました`))}>
            {inDemoSpace() ? 'サンプルを削除' : 'この空間のデモデータを削除'}（{count}件）
          </button>
        )}
      </div>
    </section>
  );
}

/** onClose: how the surrounding sheet closes (PC); without it the phone goes back to writing. */
export function SettingsPage({ compact = false, onClose }: { compact?: boolean; onClose?: () => void }) {
  const navigate = useNavigate();
  const repo = useRepo();
  const [params] = useSearchParams();
  const offer = params.get('o') ?? undefined;
  const [relay] = useState(params.get('r') ?? undefined);
  useEffect(() => {
    // The pairing code is a secret: keep it out of the address bar and history.
    if (offer || relay) history.replaceState(null, '', `${location.pathname}#/settings`);
  }, [offer, relay]);
  return (
    <div className="settings">
      <h1>設定・同期</h1>
      <button type="button" className="link small" onClick={() =>
          void restartTutorial(repo).then(() => {
            // The guide points at the main screen, so settings must get out of its way.
            if (onClose) onClose();
            else void navigate('/');
          })
        }>
        使い方の案内をもう一度見る
      </button>
      <ConnectPanel startWith={relay} />
      <SyncPanel initialOffer={offer} />
      {!compact && <AiSection />}
      <BackupSection />
      <DisplaySection />
      <StorageSection />
      {!compact && <CategorySection />}
      <ConflictSection />
      <TrashSection />
      {!compact && <DemoSection />}
      <section className="panel">
        <h2>このバージョンについて</h2>
        <p className="small">ShiOri 2.0（Thought Ocean）。AIはこのPCのローカルモデルだけを使い、結果は根拠付きの候補として保存され、承認したものだけがつながりになります。実線は手動または承認済み、点線は未判断のAI候補です。テレメトリーは送信しません。</p>
      </section>
    </div>
  );
}
