import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { STATUS_LABEL } from '@shiori/sync';
import { formatDate } from '@shiori/core';
import { useRepo } from './context';
import { QrImage, QrScanner } from './SyncPanel';
import { disconnect, joinWithQr, startQuickPair, unpair, useSyncView } from './syncManager';
import type { Pairing } from './relay';

const isPhone = () => /iPhone|iPad|Android/.test(navigator.userAgent);

/**
 * SPEC_EASE 01: connecting a phone and a PC with one QR. The PC shows it, the phone reads it,
 * and that is all; paired devices reconnect by themselves afterwards. No codes or terms shown.
 */
export function ConnectPanel({ phone = isPhone(), startWith }: { phone?: boolean; startWith?: string }) {
  const repo = useRepo();
  const sync = useSyncView();
  const [scanning, setScanning] = useState(false);
  const paired = useLiveQuery(() => repo.getMeta<Pairing[]>('pairings'), [repo]) ?? [];

  // A QR read by the phone's own camera app opens ShiOri with the pairing in the address.
  useEffect(() => {
    if (startWith) void joinWithQr(startWith);
  }, [startWith]);

  const state =
    sync.status === 'synced'
      ? '同期しました'
      : sync.status === 'syncing'
        ? '同期しています…'
        : sync.status === 'connecting' || sync.status === 'verifying' || sync.status === 'preparing'
          ? '接続しています…'
          : sync.status === 'error'
            ? 'うまく接続できませんでした'
            : sync.status === 'retry'
              ? '接続が切れました'
              : sync.qr
                ? 'スマートフォンからの読み取りを待っています'
                : scanning
                  ? 'QRを読み取っています'
                  : paired.length
                    ? '接続していません（相手の ShiOri が開くと自動でつながります）'
                    : '未接続';
  const connected = sync.status === 'synced' || sync.status === 'syncing';
  const failed = sync.status === 'error' || sync.status === 'retry';

  return (
    <section className="connect" aria-labelledby="connect-heading">
      <h2 id="connect-heading">{phone ? 'PCと接続' : 'スマートフォンと接続'}</h2>
      <p className="connect-state" role="status">
        <strong>{state}</strong>
        {sync.peerName && (connected || sync.status === 'connecting') && <> — {sync.peerName}</>}
      </p>
      {sync.detail && !connected && <p className="muted small">{sync.detail}</p>}

      {!phone && !connected && !sync.qr && sync.status !== 'connecting' && (
        <button type="button" className="primary connect-main" onClick={() => void startQuickPair()}>
          {failed ? 'もう一度' : 'QRを表示する'}
        </button>
      )}
      {!phone && sync.qr && (
        <div className="connect-qr">
          <QrImage value={sync.qr} label="接続用のQR" />
          <p className="muted small">スマートフォンの ShiOri で「PCと接続」を押して読み取ってください。このQRは10分で使えなくなります。</p>
          <button type="button" className="link small" onClick={() => disconnect()}>
            やめる
          </button>
        </div>
      )}

      {phone && !connected && sync.status !== 'connecting' && !scanning && (
        <button type="button" className="primary connect-main" onClick={() => setScanning(true)}>
          {failed ? 'もう一度読み取る' : 'QRを読み取る'}
        </button>
      )}
      {phone && scanning && (
        <QrScanner
          pick={(text) => (/[?&]r=shiori-[\w-]+\.[\w-]+/.test(text) ? text : null)}
          onCode={(code) => {
            setScanning(false);
            void joinWithQr(code);
          }}
          onClose={() => setScanning(false)}
        />
      )}

      {(connected || sync.status === 'connecting') && (
        <button type="button" className="link small" onClick={() => disconnect('切断しました。')}>
          いまの接続を切る
        </button>
      )}

      {!!paired.length && (
        <div className="connect-paired">
          <h3 className="small">接続したことのある端末（開いていれば自動でつながります）</h3>
          <ul className="plain">
            {paired.map((p) => (
              <li key={p.peerId}>
                {p.peerName} <span className="muted small">{formatDate(p.pairedAt, false)}から</span>{' '}
                <button type="button" className="link small" onClick={() => void unpair(p.peerId)}>
                  接続を解除
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="muted small">メモの中身は端末どうしで直接、暗号化して送ります。つなぐときの情報だけ、暗号化したうえで中継サービス（ntfy.sh）を通ります。状態：{STATUS_LABEL[sync.status === 'preparing' ? 'connecting' : sync.status]}</p>
    </section>
  );
}
