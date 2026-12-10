import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowLeft, Download, GitBranch } from 'lucide-react';
import { CONCEPT_SECTIONS, CONCEPT_STATUSES, buildConceptFiles, combineMarkdown, formatDate, noteTitle, safeFileName, zipFiles } from '@shiori/core';
import type { Concept, ConceptStatus, ExportFile, Note } from '@shiori/core';
import { NotePicker } from '../app/components';
import { useAttachments, useNotes, useNotify, useRepo } from '../app/context';
import { downloadBlob } from '../app/files';

const statusLabel = (s: ConceptStatus) => CONCEPT_STATUSES.find(([k]) => k === s)![1];

export function ConceptList() {
  const repo = useRepo();
  const navigate = useNavigate();
  const concepts = useLiveQuery(() => repo.db.concepts.filter((c) => !c.deletedAt).toArray(), [repo]);
  const workspaces = useLiveQuery(() => repo.db.workspaces.toArray(), [repo]);
  const boardName = useMemo(() => new Map((workspaces ?? []).map((w) => [w.id, w.name])), [workspaces]);
  const sorted = [...(concepts ?? [])].sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
  return (
    <div className="page">
      <h1>構想</h1>
      <p className="muted small">メモや作業場から生まれた案を育て、開始用の資料として出力します。進捗率は付けません。</p>
      <button type="button" className="primary" onClick={() => void repo.createConcept({ name: '新しい構想' }).then((c) => navigate(`/concepts/${c.id}`))}>
        空の構想を作成
      </button>
      <table className="concept-table">
        <thead>
          <tr>
            <th>名前</th>
            <th>概要</th>
            <th>出典</th>
            <th>状態</th>
          </tr>
        </thead>
        <tbody>
          {sorted.map((c) => (
            <tr key={c.id}>
              <td>
                <Link to={`/concepts/${c.id}`}>{c.name}</Link>
                {c.parentConceptId && <span className="muted small">（分岐）</span>}
              </td>
              <td className="small">{c.summary || <span className="muted">未記入</span>}</td>
              <td className="small">
                メモ{c.sourceNoteIds.length}件{c.sourceWorkspaceId && <>・{boardName.get(c.sourceWorkspaceId) ?? '作業場'}</>}
              </td>
              <td>{statusLabel(c.status)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {concepts && !concepts.length && <p className="muted">構想はまだありません。メモの詳細・作業場・シナプスから「構想を作成」できます。</p>}
    </div>
  );
}

function ExportPanel({ concept }: { concept: Concept }) {
  const repo = useRepo();
  const notify = useNotify();
  const [files, setFiles] = useState<ExportFile[] | null>(null);
  const [current, setCurrent] = useState('README.md');

  const prepare = async () => {
    const db = repo.db;
    const notes = (await db.notes.bulkGet(concept.sourceNoteIds)).filter((n): n is Note => !!n && !n.deletedAt);
    const attachments = await db.attachments.where('noteId').anyOf(concept.sourceNoteIds).toArray();
    const byNote = new Map<string, typeof attachments>();
    for (const a of attachments) byNote.set(a.noteId!, [...(byNote.get(a.noteId!) ?? []), a]);
    const ids = new Set(concept.sourceNoteIds);
    const relations = (await db.relations.toArray()).filter((r) => r.status === 'active' && r.rating !== -1 && ids.has(r.sourceNoteId) && ids.has(r.targetNoteId));
    const workspace = concept.sourceWorkspaceId ? ((await db.workspaces.get(concept.sourceWorkspaceId)) ?? null) : null;
    const sources = workspace ? (await db.nodes.where('workspaceId').equals(workspace.id).toArray()).filter((n) => n.kind === 'source') : [];
    setFiles(buildConceptFiles({ concept, notes, attachmentsByNote: byNote, relations, workspace, sources, exportedAt: new Date() }));
    setCurrent('README.md');
  };

  const done = async () => {
    // Only a confirmed local download counts as an export (CON-04).
    await repo.put('concept', { ...(await repo.db.concepts.get(concept.id))!, lastExportedAt: new Date().toISOString() });
    notify('出力しました。内容を確認のうえ「開始済みにする」を選べます。');
  };

  const folder = safeFileName(concept.name, 'concept');
  return (
    <section className="section export">
      <h2>開始資料の出力</h2>
      <p className="muted small">ファイルはこの端末にダウンロードするだけです。外部への送信・エージェント実行・リポジトリ作成は行いません。</p>
      {!files ? (
        <button type="button" onClick={() => void prepare()}>
          出力内容を確認
        </button>
      ) : (
        <>
          <div className="export-preview">
            <ul role="tablist" aria-label="出力ファイル">
              {files.map((f) => (
                <li key={f.name}>
                  <button type="button" role="tab" aria-selected={current === f.name} className={current === f.name ? 'active' : ''} onClick={() => setCurrent(f.name)}>
                    {f.name}
                  </button>
                </li>
              ))}
            </ul>
            <pre tabIndex={0}>{files.find((f) => f.name === current)?.content}</pre>
          </div>
          <div className="row">
            <button
              type="button"
              className="primary"
              onClick={() => {
                downloadBlob(new Blob([zipFiles(files, folder) as BlobPart], { type: 'application/zip' }), `${folder}.zip`);
                void done();
              }}
            >
              <Download size={14} /> ZIPでダウンロード
            </button>
            <button
              type="button"
              onClick={() => {
                downloadBlob(new Blob([combineMarkdown(files)], { type: 'text/markdown' }), `${folder}.md`);
                void done();
              }}
            >
              Markdown（1ファイル）
            </button>
            <button type="button" onClick={() => void prepare()}>
              最新の内容で作り直す
            </button>
          </div>
        </>
      )}
    </section>
  );
}

function ConceptHistory({ concept }: { concept: Concept }) {
  const repo = useRepo();
  const history = useLiveQuery(() => repo.history(concept.id), [repo, concept.rev]);
  const versions = (history ?? []).filter((c) => c.record);
  return (
    <details className="section">
      <summary>改訂履歴（{versions.length}版）</summary>
      <ol className="history">
        {versions
          .slice()
          .reverse()
          .map((c) => (
            <li key={c.opId} className={c.rev === concept.rev ? 'current' : ''}>
              {formatDate(c.at)} <span className="muted small">{(c.record as Concept).name}</span>
              {c.rev !== concept.rev && (
                <button type="button" className="link" onClick={() => void repo.put('concept', { ...(c.record as Concept), id: concept.id, rev: concept.rev, lamport: concept.lamport, status: concept.status, lastExportedAt: concept.lastExportedAt })}>
                  この版の内容に戻す
                </button>
              )}
            </li>
          ))}
      </ol>
    </details>
  );
}

export function ConceptDetail() {
  const { id = '' } = useParams();
  const repo = useRepo();
  const notify = useNotify();
  const navigate = useNavigate();
  const concept = useLiveQuery(() => repo.db.concepts.get(id).then((c) => c ?? null), [repo, id]);
  const notes = useNotes();
  const { byNote } = useAttachments();
  const children = useLiveQuery(() => repo.db.concepts.filter((c) => c.parentConceptId === id && !c.deletedAt).toArray(), [repo, id]);
  const parent = useLiveQuery(() => (concept?.parentConceptId ? repo.db.concepts.get(concept.parentConceptId) : undefined), [repo, concept?.parentConceptId]);
  const workspace = useLiveQuery(() => (concept?.sourceWorkspaceId ? repo.db.workspaces.get(concept.sourceWorkspaceId) : undefined), [repo, concept?.sourceWorkspaceId]);
  const [hideEmpty, setHideEmpty] = useState(false);
  const [adding, setAdding] = useState(false);
  const byId = useMemo(() => new Map((notes ?? []).map((n) => [n.id, n])), [notes]);

  if (concept === undefined) return <p className="page muted">読み込み中…</p>;
  if (concept === null)
    return (
      <div className="page">
        <p>この構想は見つかりません。</p>
        <Link to="/concepts">構想の一覧へ</Link>
      </div>
    );

  const save = (patch: Partial<Concept>) => void repo.put('concept', { ...concept, ...patch });
  const setSection = (key: string, value: string) => (concept.sections[key as keyof Concept['sections']] ?? '') !== value && save({ sections: { ...concept.sections, [key]: value } });

  const branch = async () => {
    const child = await repo.createConcept({
      name: `${concept.name}（発展案）`,
      summary: concept.summary,
      sections: { ...concept.sections },
      sourceNoteIds: [...concept.sourceNoteIds],
      sourceWorkspaceId: concept.sourceWorkspaceId,
      parentConceptId: concept.id,
      status: 'growing',
    });
    notify('独立した発展案として分岐しました（元の構想はそのまま）');
    navigate(`/concepts/${child.id}`);
  };

  return (
    <article className="page concept-detail">
      <header className="detail-head">
        <Link to="/concepts" className="icon-button" aria-label="構想の一覧へ" title="構想の一覧へ">
          <ArrowLeft size={18} />
        </Link>
        <input className="title-input" key={`n${concept.rev}`} defaultValue={concept.name} aria-label="構想の名前" onBlur={(e) => e.target.value.trim() && e.target.value !== concept.name && save({ name: e.target.value.trim() })} />
        <div className="row">
          <label>
            <span className="visually-hidden">状態</span>
            <select value={concept.status} onChange={(e) => save({ status: e.target.value as ConceptStatus })} aria-label="状態">
              {CONCEPT_STATUSES.map(([key, label]) => (
                <option key={key} value={key} disabled={key === 'started' && !concept.lastExportedAt}>
                  {label}
                  {key === 'started' && !concept.lastExportedAt ? '（出力後に選択可）' : ''}
                </option>
              ))}
            </select>
          </label>
          <button type="button" onClick={() => void branch()}>
            <GitBranch size={14} /> 発展案として分岐
          </button>
        </div>
      </header>

      <div className="detail-grid">
        <div className="detail-main">
          <label className="field">
            <span className="field-label">概要</span>
            <textarea key={`s${concept.rev}`} defaultValue={concept.summary} rows={3} onBlur={(e) => e.target.value !== concept.summary && save({ summary: e.target.value })} />
          </label>
          <label className="check small">
            <input type="checkbox" checked={hideEmpty} onChange={(e) => setHideEmpty(e.target.checked)} /> 未記入の項目を隠す（分野によって不要な項目は空のままで構いません）
          </label>
          {CONCEPT_SECTIONS.filter(([key]) => !hideEmpty || concept.sections[key]?.trim()).map(([key, label]) => (
            <label key={key} className="field">
              <span className="field-label">{label}</span>
              <textarea key={`${key}${concept.rev}`} defaultValue={concept.sections[key] ?? ''} rows={3} onBlur={(e) => setSection(key, e.target.value)} />
            </label>
          ))}
          <ExportPanel concept={concept} />
          {concept.lastExportedAt && concept.status !== 'started' && (
            <p className="small">
              最終出力: {formatDate(concept.lastExportedAt)}{' '}
              <button type="button" onClick={() => window.confirm('この構想を「開始済み」にしますか？') && save({ status: 'started' })}>
                開始済みにする
              </button>
            </p>
          )}
          <ConceptHistory concept={concept} />
        </div>
        <aside className="detail-side">
          <section className="section">
            <h2>出典メモ（原文への参照）</h2>
            <ul className="plain">
              {concept.sourceNoteIds.map((nid) => {
                const n = byId.get(nid);
                return (
                  <li key={nid}>
                    {n ? <Link to={`/note/${nid}`}>{noteTitle(n, byNote.get(nid))}</Link> : <span className="muted small">（削除またはゴミ箱）</span>}{' '}
                    <button type="button" className="link small" onClick={() => save({ sourceNoteIds: concept.sourceNoteIds.filter((x) => x !== nid) })}>
                      外す
                    </button>
                  </li>
                );
              })}
            </ul>
            {adding ? (
              <NotePicker
                exclude={concept.sourceNoteIds}
                onPick={(n) => {
                  save({ sourceNoteIds: [...concept.sourceNoteIds, n.id] });
                  setAdding(false);
                }}
              />
            ) : (
              <button type="button" onClick={() => setAdding(true)}>
                出典メモを追加
              </button>
            )}
          </section>
          {workspace && (
            <p className="small">
              出典の作業場: <Link to={`/workspaces/${workspace.id}`}>{workspace.name}</Link>
            </p>
          )}
          {parent && (
            <p className="small">
              分岐元: <Link to={`/concepts/${parent.id}`}>{parent.name}</Link>
            </p>
          )}
          {!!children?.length && (
            <section className="section">
              <h2>発展案</h2>
              <ul className="plain">
                {children.map((c) => (
                  <li key={c.id}>
                    <Link to={`/concepts/${c.id}`}>{c.name}</Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <dl className="meta">
            <dt>作成</dt>
            <dd>{formatDate(concept.createdAt)}</dd>
            <dt>更新</dt>
            <dd>{formatDate(concept.updatedAt)}</dd>
          </dl>
        </aside>
      </div>
    </article>
  );
}
