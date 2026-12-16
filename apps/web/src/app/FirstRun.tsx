import { useEffect, useState } from 'react';
import { describeStorageError, importBackup } from '@shiori/storage';
import type { ImportResult, Repo } from '@shiori/storage';
import { listBackups, restoreBackup } from './desktop';
import type { StoredBackup } from './desktop';

const STARTED = 'desktopStarted';

/** The PC app keeps its own data, so an empty one first asks what to bring in. */
export async function isFirstRun(repo: Repo): Promise<boolean> {
  return !(await repo.getMeta(STARTED)) && !(await repo.db.changes.count());
}

/** `shiori-20261216-213045` → `2026/12/16 21:30` */
const dateOf = (name: string) => name.replace(/^shiori-(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)\d\d$/, '$1/$2/$3 $4:$5');

export function FirstRun({ repo, onDone }: { repo: Repo; onDone(): void }) {
  const [backups, setBackups] = useState<StoredBackup[]>([]);
  const [chosen, setChosen] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => {
    void listBackups().then(
      (list) => {
        setBackups(list);
        setChosen(list[0]?.name ?? '');
      },
      (e) => setMessage(`自動バックアップを確認できませんでした（${String(e)}）`),
    );
  }, []);

  const start = async () => {
    await repo.setMeta(STARTED, true);
    onDone();
  };
  const bringIn = async (read: () => Promise<ImportResult>) => {
    setBusy(true);
    setMessage('読み込んでいます…');
    try {
      const result = await read();
      if (result.attachmentsMissing) window.alert(`添付${result.attachmentsMissing}件は見つかりませんでした。ほかの記憶はすべて読み込みました。`);
      await start();
    } catch (error) {
      setMessage(describeStorageError(error));
      setBusy(false);
    }
  };

  return (
    <div className="fatal">
      <h1>ShiOri へようこそ</h1>
      <p>記憶はこのPCの中に保存されます。ブラウザ版とは別の保存場所なので、使っていた記憶があれば最初に移してください。</p>
      {!!backups.length && (
        <section className="panel">
          <h2>このPCのバックアップから戻す</h2>
          <div className="row">
            <select value={chosen} disabled={busy} aria-label="戻すバックアップ" onChange={(e) => setChosen(e.target.value)}>
              {backups.map((b) => (
                <option key={b.name} value={b.name}>
                  {dateOf(b.name)}
                </option>
              ))}
            </select>
            <button type="button" className="primary" disabled={busy} onClick={() => void bringIn(() => restoreBackup(repo, chosen))}>
              戻す
            </button>
          </div>
        </section>
      )}
      <section className="panel">
        <h2>ブラウザ版の記憶を移す</h2>
        <p className="small">ブラウザの ShiOri で「設定」→「バックアップを保存」を押し、できたZIPをここで選んでください。付箋の位置・グループ・書きかけも移ります。</p>
        <label className="button">
          ZIPを選ぶ
          <input type="file" accept=".zip,application/zip" hidden disabled={busy} onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void bringIn(async () => importBackup(repo, new Uint8Array(await file.arrayBuffer())));
          }} />
        </label>
      </section>
      <section className="panel">
        <h2>新しく始める</h2>
        <button type="button" disabled={busy} onClick={() => void start()}>
          何も移さずに始める
        </button>
      </section>
      <p className="muted small">ウィンドウを×で閉じても、ShiOriは画面右下の通知領域（∧の中）に小さく残り、そこからすぐ開けます。完全に終わらせるときは、そのアイコンを右クリックして「終了」を選びます。</p>
      <p role="status" className="small">
        {message}
      </p>
    </div>
  );
}
