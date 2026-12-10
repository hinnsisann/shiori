import { useState, useSyncExternalStore } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { isLoopback } from '@shiori/core';
import { useNotify, useRepo, useSettings } from '../app/context';
import { aiStatus, listLocalModels } from './engine';

const STATE_LABEL = { off: '停止中', idle: '待機中（未分析の記憶はありません）', working: '分析中', blocked: '停止（設定の確認が必要）', error: '一時的なエラー（自動で再試行します）' };

/**
 * AI-01..03: local-only by default. Note text is sent to a model server on
 * this PC (localhost) only, and nothing is sent anywhere else. External
 * providers are not offered in this build, so the external budget stays 0.
 */
export function AiSection() {
  const repo = useRepo();
  const notify = useNotify();
  const settings = useSettings();
  const ai = settings.ai;
  const status = useSyncExternalStore(aiStatus.subscribe, aiStatus.get);
  const [endpoint, setEndpoint] = useState(ai.endpoint);
  const [models, setModels] = useState<string[] | null>(null);
  const [probe, setProbe] = useState('');
  const counts = useLiveQuery(
    async () => ({
      profiles: await repo.db.profiles.count(),
      candidates: await repo.db.candidates.where('status').equals('candidate').count(),
      failed: await repo.db.jobs.where('status').anyOf('failed', 'blocked').count(),
    }),
    [repo],
  );
  const update = (patch: Partial<typeof ai>) => void repo.updateSettings({ ai: { ...ai, ...patch } });

  const look = async () => {
    if (!isLoopback(endpoint)) {
      setProbe('このPC（localhost / 127.0.0.1）のアドレスだけ使えます。');
      return;
    }
    setProbe('確認中…');
    try {
      const list = await listLocalModels(endpoint);
      setModels(list);
      setProbe(list.length ? `${list.length}個のモデルが見つかりました。` : 'モデルがありません。Ollamaでモデルを取得してください。');
      if (endpoint !== ai.endpoint) update({ endpoint });
    } catch {
      setModels(null);
      setProbe('接続できません。Ollamaが起動しているか、このページのアドレスからの接続が許可されているか（OLLAMA_ORIGINS）を確認してください。');
    }
  };

  const options = (current: string) => [...new Set([...(models ?? []), ...(current ? [current] : [])])];

  return (
    <section className="panel">
      <h2>AI（ローカル）</h2>
      <p className="small">
        このPCで動くモデル（Ollama）だけを使います。記憶の本文はこのPCの外へ送られません。外部AIへの送信・課金はこの版にはありません（外部送信の予算は0）。AIの結果は候補として別に保存され、あなたが「つなげる」「採用」を選ぶまで確定しません。
      </p>
      <label className="check">
        <input type="checkbox" checked={ai.enabled} onChange={(e) => update({ enabled: e.target.checked })} /> ローカルAIを使う
      </label>
      <div className="grid-2">
        <label className="field">
          <span className="field-label">接続先（このPCのみ）</span>
          <span className="row">
            <input value={endpoint} onChange={(e) => setEndpoint(e.target.value)} onBlur={() => isLoopback(endpoint) && endpoint !== ai.endpoint && update({ endpoint })} spellCheck={false} />
            <button type="button" onClick={() => void look()}>
              モデルを確認
            </button>
          </span>
        </label>
        <label className="field">
          <span className="field-label">分析・判定のモデル</span>
          <select value={ai.llmModel} onChange={(e) => update({ llmModel: e.target.value })}>
            <option value="">未設定</option>
            {options(ai.llmModel).map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="field-label">埋め込みモデル（意味検索・候補探索。任意）</span>
          <select value={ai.embedModel} onChange={(e) => update({ embedModel: e.target.value })}>
            <option value="">使わない（語句の重なりで候補を探す）</option>
            {options(ai.embedModel).map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </label>
      </div>
      {probe && <p className="small">{probe}</p>}
      <p className="small" aria-live="polite">
        状態：{ai.enabled ? STATE_LABEL[status.state] : '使わない'}
        {ai.enabled && status.queued ? `・待ち${status.queued}件` : ''}
        {status.message ? `・${status.message}` : ''}
      </p>
      {counts && (
        <p className="muted small">
          分析済み {counts.profiles}件・未判断の候補 {counts.candidates}件{counts.failed ? `・失敗 ${counts.failed}件` : ''}
        </p>
      )}
      <div className="row small">
        {!!counts?.failed && (
          <button type="button" onClick={() => void repo.db.jobs.where('status').anyOf('failed', 'blocked').modify({ status: 'queued', attempts: 0, nextRunAt: new Date().toISOString() }).then(() => notify('失敗した分析をもう一度試します'))}>
            失敗した分析を再試行
          </button>
        )}
        <button
          type="button"
          onClick={() =>
            window.confirm('AIの分析結果（要約・ベクトル・未判断の候補）を消しますか？承認済みのつながりと記憶本体は残ります。') &&
            void repo.db
              .transaction('rw', [repo.db.profiles, repo.db.vectors, repo.db.jobs, repo.db.candidates], async () => {
                await repo.db.profiles.clear();
                await repo.db.vectors.clear();
                await repo.db.jobs.clear();
                await repo.db.candidates.where('status').equals('candidate').delete();
              })
              .then(() => notify('AIの分析結果を消しました'))
          }
        >
          分析結果を消す
        </button>
      </div>
    </section>
  );
}
