import { useContext, useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { formatBytes, formatDate, noteTitle } from '@shiori/core';
import type { LayoutMode, RecallMode } from '@shiori/core';
import { describeStorageError, exportBackup, importBackup } from '@shiori/storage';
import { useAllNotes, useNotify, useRepo, useSettings } from './context';
import { addDemoData, inDemoSpace, removeDemoData, switchSpace } from './demo';
import { BACKUP_STATE, backUpNow, backupFolder, inDesktopApp, openBackupFolder, setWriteKey, writeKey } from './desktop';
import type { BackupState, WriteKey } from './desktop';
import { downloadBlob, stamp } from './files';
import { AiSection } from '../ai/AiSection';
import { OceanContext } from '../ocean/actions';
import { SyncPanel } from './SyncPanel';
import { ConnectPanel } from './ConnectPanel';
import { restartTutorial } from './Tutorial';
import { TrashSection } from './Trash';
import { requestPersistence } from './useDraft';


/** `Ctrl+Alt+KeyN` → `Ctrl+Alt+N` */
const keyLabel = (key: string) => key.replace(/(Key|Digit)(?=.$)/, '');

function WriteKeySection() {
  const [current, setCurrent] = useState<WriteKey | null>(null);
  const [refused, setRefused] = useState('');
  const [asking, setAsking] = useState(false);
  useEffect(() => void writeKey().then(setCurrent), []);

  const choose = (e: React.KeyboardEvent) => {
    if (!asking || ['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    setAsking(false);
    setRefused('');
    if (e.key === 'Escape') return;
    const key = [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.code].filter(Boolean).join('+');
    void setWriteKey(key).then(setCurrent, (error) => setRefused(String(error)));
  };

  return (
    <section className="panel">
      <h2>どこからでも書く</h2>
      <p className="small">
        ほかのアプリを使っているときも、<strong>{current ? keyLabel(current.key) : '…'}</strong> を押すと書くための小さな窓が出ます。ShiOru が通知領域にいる間だけ使えます。通知領域のアイコンを右クリックして「Windowsの起動時に常駐する」をオンにすると、いつでも使えます。
      </p>
      {current?.error && <p className="small error-text">今は使えません。{current.error}</p>}
      {refused && <p className="small error-text">{refused}</p>}
      <button type="button" onClick={() => setAsking(true)} onBlur={() => setAsking(false)} onKeyDown={choose}>
        {asking ? '使いたいキーを押してください（Escでやめる）' : 'キーを変える'}
      </button>
    </section>
  );
}

/** The PC app writes these by itself: while open, and each time the window is closed. */
function AutoBackup() {
  const repo = useRepo();
  const notify = useNotify();
  const state = useLiveQuery(() => repo.getMeta<BackupState>(BACKUP_STATE), [repo]);
  const [folder, setFolder] = useState('');
  useEffect(() => void backupFolder().then(setFolder), []);
  const report = (error: unknown) => notify(describeStorageError(error), 'error');
  return (
    <>
      <p className="small">
        自動バックアップ: {state?.at ? formatDate(state.at) : 'まだありません'}
        <br />
        <span className="muted">変更があると、ウィンドウを閉じたときと10分ごとに {folder} へ保存します。アプリを削除しても残ります。</span>
      </p>
      {state?.error && <p className="small error-text">前回の自動バックアップに失敗しました（{state.error}）。空き容量とフォルダを確認してください。</p>}
      <div className="row">
        <button type="button" onClick={() => void backUpNow(repo).then(() => notify('バックアップしました'), report)}>
          今すぐ自動バックアップ
        </button>
        <button type="button" onClick={() => void openBackupFolder().catch(report)}>
          フォルダを開く
        </button>
      </div>
    </>
  );
}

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
      notify(`読み込みました：変更 ${result.changes}件中 ${result.applied}件を統合、添付 ${result.attachmentsAdded}件を追加（重複は除外）${result.attachmentsMissing ? `。添付${result.attachmentsMissing}件はファイルに入っていませんでした` : ''}`);
    } catch (error) {
      notify(describeStorageError(error), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel">
      <h2>バックアップ</h2>
      {inDesktopApp && !inDemoSpace() && <AutoBackup />}
      <p className="muted small">
        {inDesktopApp ? 'PCの故障に備えて、ときどきZIPを別の場所（USBメモリなど）にも保存してください。' : 'ブラウザのデータ消去や端末の故障に備えて、定期的にZIPで保存してください。'}読み込みは既存のデータと統合し、上書きはしません。
      </p>
      <p className="small">{inDesktopApp ? 'ZIPの保存' : '最終バックアップ'}: {lastBackup ? formatDate(lastBackup) : 'まだありません'}</p>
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
          使用量 {formatBytes(info.usage)} / 推定上限 {info.quota ? formatBytes(info.quota) : '不明'}{!inDesktopApp && `・永続化: ${info.persisted ? '許可済み' : '未許可'}`}
        </p>
      ) : (
        <p className="muted small">確認中…</p>
      )}
      {!inDesktopApp && <p className="muted small">永続化はブラウザが自動消去しにくくする仕組みですが、保証ではありません。バックアップを併用してください。</p>}
      {!inDesktopApp && info && !info.persisted && (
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
      {inDesktopApp && <WriteKeySection />}
      {!compact && <AiSection />}
      <BackupSection />
      <DisplaySection />
      <StorageSection />
      <ConflictSection />
      <TrashSection />
      {!compact && <DemoSection />}
      <section className="panel">
        <h2>このバージョンについて</h2>
        <p className="small">ShiOru 2.1（Thought Ocean）。AIはこのPCのローカルモデルだけを使い、結果は根拠付きの候補として保存され、承認したものだけがつながりになります。実線は手動または承認済み、点線は未判断のAI候補です。テレメトリーは送信しません。</p>
      </section>
    </div>
  );
}
