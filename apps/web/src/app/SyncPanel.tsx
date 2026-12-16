import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { formatDate } from '@shiori/core';
import { STATUS_LABEL } from '@shiori/sync';
import { useNotify, useRepo, useSettings } from './context';
import { acceptAnswer, answerOffer, confirmPeer, disconnect, startOffer, useSyncView } from './syncManager';
import { APP_URL } from './desktop';

function pairUrl(code: string): string {
  return `${APP_URL}#/pair?o=${code}`;
}

export function QrImage({ value, label }: { value: string; label: string }) {
  const [src, setSrc] = useState<string | null>(null);
  const [tooLarge, setTooLarge] = useState(false);
  useEffect(() => {
    // The QR libraries load only when a code is shown or the camera is opened.
    import('qrcode')
      .then((QRCode) => QRCode.toDataURL(value, { errorCorrectionLevel: 'L', margin: 2, width: 360 }))
      .then((url) => {
        setSrc(url);
        setTooLarge(false);
      })
      .catch(() => setTooLarge(true));
  }, [value]);
  if (tooLarge) return <p className="muted small">コードが長すぎてQRにできません。下のテキストを使ってください。</p>;
  return src ? <img className="qr" src={src} alt={label} width={300} height={300} /> : null;
}

/** Largest frame side handed to jsQR: phone cameras deliver 1920px frames, which are slow to scan. */
const SCAN_PX = 800;

/**
 * Camera QR reader (jsQR), so a phone or a PC webcam can read the other screen.
 * pick returns the usable part of a QR's text, or null for a QR that is not the one wanted.
 */
export function QrScanner({ pick, onCode, onClose }: { pick(text: string): string | null; onCode(code: string): void; onClose(): void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState('');
  const [hint, setHint] = useState('カメラを準備しています…');
  const handlers = useRef({ pick, onCode });
  handlers.current = { pick, onCode };
  useEffect(() => {
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setInterval> | undefined;
    // Closing (or React re-running the effect) while the camera is still starting must not leave a
    // second start fighting the first over the same video element.
    let closed = false;
    const canvas = document.createElement('canvas');
    (async () => {
      try {
        const [s, { default: jsQR }] = await Promise.all([navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false }), import('jsqr')]);
        if (closed) return s.getTracks().forEach((t) => t.stop());
        stream = s;
        const v = video.current!;
        v.srcObject = stream;
        await v.play();
        if (closed) return;
        setHint('QRコードを枠の中に写してください。読み取ると自動で進みます。');
        timer = setInterval(() => {
          if (!v.videoWidth) return;
          const scale = Math.min(1, SCAN_PX / Math.max(v.videoWidth, v.videoHeight));
          canvas.width = Math.round(v.videoWidth * scale);
          canvas.height = Math.round(v.videoHeight * scale);
          const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
          ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
          const found = jsQR(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
          if (!found?.data) return;
          const code = handlers.current.pick(found.data);
          if (!code) {
            setHint('別のQRコードを読み取りました。ShiOri の画面に出ている QR を写してください。');
            return;
          }
          clearInterval(timer);
          setHint('読み取りました');
          handlers.current.onCode(code);
        }, 250);
      } catch {
        if (!closed) setError('カメラを利用できません（権限が拒否されたか、対応していません）。');
      }
    })();
    return () => {
      closed = true;
      clearInterval(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);
  return (
    <div className="scanner">
      {error ? (
        <p className="error-text">{error}</p>
      ) : (
        <>
          <video ref={video} playsInline muted />
          <p className="small" role="status">{hint}</p>
        </>
      )}
      <button type="button" onClick={onClose}>
        カメラを閉じる
      </button>
    </div>
  );
}

/** The manual flow's codes: SO1. followed by the signal, possibly inside a URL. */
const pickSignal = (text: string) => (text.includes('SO1.') ? decodeURIComponent(text.slice(text.indexOf('SO1.'))) : null);

/** The old exchange of codes by hand, kept for when the relay cannot be reached. */
export function SyncPanel({ initialOffer }: { initialOffer?: string }) {
  const repo = useRepo();
  const notify = useNotify();
  const settings = useSettings();
  const sync = useSyncView();
  const [input, setInput] = useState(initialOffer ?? '');
  const [scanning, setScanning] = useState(false);
  const devices = useLiveQuery(() => repo.db.devices.toArray(), [repo]);
  const name = useLiveQuery(() => repo.getMeta<string>('deviceName'), [repo]);

  const readCode = async (code: string) => {
    setScanning(false);
    setInput(code);
    try {
      if (sync.role === 'offer' && sync.myCode) await acceptAnswer(code);
      else await answerOffer(code);
    } catch (error) {
      notify((error as Error).message, 'error');
    }
  };

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      notify('コピーしました');
    } catch {
      notify('コピーできませんでした。テキストを選択してコピーしてください。', 'error');
    }
  };

  const connected = sync.verification && sync.status !== 'idle';
  const waitingForAnswer = sync.role === 'offer' && sync.myCode;

  return (
    <details className="panel" open={!!initialOffer}>
      <summary id="sync-heading">うまくつながらないとき：コードを手で受け渡して接続する</summary>
      <p className="muted small">
        メモはこの端末のブラウザ内に保存され、クラウドには送りません。両方の端末でShiOriを開いたまま、同じネットワーク上で直接（WebRTC）転送します。
      </p>
      <p className="sync-status">
        状態: <strong>{sync.status === 'preparing' ? '準備中' : STATUS_LABEL[sync.status]}</strong>
        {sync.peerName && <> — 相手: {sync.peerName}</>}
        {sync.detail && <span className="muted"> {sync.detail}</span>}
        {(sync.status === 'idle' || sync.status === 'closed') && !sync.detail && <span className="muted"> メモはこの端末に保存されています。</span>}
      </p>
      {!connected && !sync.myCode && (
        // The real number of steps; a single QR scan does not complete pairing (UI_UX 13).
        <ol className="small sync-steps">
          <li>PCで「接続を開始」を押し、接続コード（QR）を表示する</li>
          <li>iPhoneでQRを読み取るかコードを貼り付け、応答コードを作る</li>
          <li>応答コードをPCへ渡す（カメラで読み取る、またはコピーして貼り付け）</li>
          <li>両方の画面の照合コードが同じことを確かめ、両方で「一致している」を押す</li>
        </ol>
      )}

      {connected && (
        <div className="verify">
          <p>両方の端末に同じ照合コードが表示されていることを確認してください。</p>
          <p className="verify-code" aria-label="照合コード">
            {sync.verification}
          </p>
          {!sync.confirmed ? (
            <div className="row">
              <button type="button" className="primary" onClick={() => void confirmPeer()}>
                一致している
              </button>
              <button type="button" onClick={() => disconnect('照合コードが一致しないため切断しました。')}>
                一致しない（切断）
              </button>
            </div>
          ) : (
            <p className="muted small">{sync.status === 'verifying' ? '相手端末での確認を待っています。' : '確認済み。接続中は保存した内容が自動で送られます。'}</p>
          )}
        </div>
      )}

      {!connected && (
        <>
          <div className="row">
            <button type="button" className="primary" onClick={() => void startOffer()}>
              接続を開始（コードを表示）
            </button>
            {(sync.myCode || sync.status === 'retry') && (
              <button type="button" onClick={() => disconnect()}>
                取り消す
              </button>
            )}
          </div>

          {sync.myCode && (
            <div className="code-box">
              <p className="small">{sync.role === 'offer' ? '① このQRをiPhoneのカメラで読み取るか、コードを相手端末に入力します。' : '② この応答コードをPCで読み取るか、入力します。'}</p>
              <QrImage value={sync.role === 'offer' ? pairUrl(sync.myCode) : sync.myCode} label={sync.role === 'offer' ? '接続コードのQR' : '応答コードのQR'} />
              <textarea readOnly value={sync.myCode} rows={3} aria-label="コード" onFocus={(e) => e.currentTarget.select()} />
              <button type="button" onClick={() => void copy(sync.myCode!)}>
                コードをコピー
              </button>
              <p className="muted small">コードは接続用の秘密情報です。公開の場所に貼らないでください（10分で失効）。</p>
            </div>
          )}

          {(!sync.myCode || waitingForAnswer) && (
            <div className="code-input">
              <label className="field">
                <span className="field-label">{waitingForAnswer ? '相手の応答コード' : '相手の接続コード'}</span>
                <textarea value={input} onChange={(e) => setInput(e.target.value)} rows={3} placeholder="SO1. で始まるコード" />
              </label>
              <div className="row">
                <button type="button" className="primary" disabled={!input.trim()} onClick={() => void readCode(input)}>
                  {waitingForAnswer ? '接続する' : '応答コードを作成'}
                </button>
                <button type="button" onClick={() => setScanning((s) => !s)}>
                  カメラで読み取る
                </button>
              </div>
              {scanning && <QrScanner pick={pickSignal} onCode={(code) => void readCode(code)} onClose={() => setScanning(false)} />}
            </div>
          )}
        </>
      )}
      {connected && (
        <button type="button" onClick={() => disconnect('切断しました。')}>
          切断
        </button>
      )}

      <details className="sync-settings">
        <summary>同期の設定と接続履歴</summary>
        <label className="field">
          <span className="field-label">この端末の名前</span>
          <input defaultValue={name ?? ''} placeholder="例: 書斎のPC" onBlur={(e) => void repo.setMeta('deviceName', e.target.value.trim())} />
        </label>
        <label className="check">
          <input type="checkbox" checked={settings.useStun} onChange={(e) => void repo.updateSettings({ useStun: e.target.checked })} />
          STUNサーバー（stun.l.google.com）を使う
        </label>
        <p className="muted small">
          通常は同じLAN内で直接接続できるため不要です。接続できない場合のみ有効にしてください。有効にすると端末のIPアドレスがSTUNサーバーに知られます（メモ内容は送られません）。
        </p>
        <h3>接続したことのある端末</h3>
        <ul className="plain">
          {(devices ?? []).map((d) => (
            <li key={d.id}>
              {d.name} <span className="muted small">最終同期: {d.lastSyncAt ? formatDate(d.lastSyncAt) : 'なし'}</span>
            </li>
          ))}
          {!devices?.length && <li className="muted small">まだありません</li>}
        </ul>
      </details>
    </details>
  );
}
