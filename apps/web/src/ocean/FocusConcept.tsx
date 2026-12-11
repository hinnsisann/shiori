import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Download, GitBranch, X } from 'lucide-react';
import { CONCEPT_SECTIONS, CONCEPT_STATUSES, EXPORT_DOMAINS, buildConceptFiles, combineMarkdown, formatDate, missingForLaunch, noteTitle, safeFileName, withManifest, zipFiles } from '@shiori/core';
import type { Concept, ConceptStatus, ExportDomain, ExportFile, Note } from '@shiori/core';
import { NotePicker } from '../app/components';
import { useNotify, useRepo } from '../app/context';
import { downloadBlob } from '../app/files';
import { useOcean } from './actions';

/** LAUNCH-02: two steps — look at what will be written, then the user starts the download. */
function LaunchPad({ concept }: { concept: Concept }) {
  const repo = useRepo();
  const notify = useNotify();
  const { world } = useOcean();
  const [domain, setDomain] = useState<ExportDomain>('software');
  const [fullText, setFullText] = useState<Set<string>>(new Set());
  const [claudeMd, setClaudeMd] = useState(false);
  const [files, setFiles] = useState<ExportFile[] | null>(null);
  const [current, setCurrent] = useState('');
  const missing = missingForLaunch(concept);
  const notes = concept.sourceNoteIds.map((id) => world.notes.get(id)).filter((n): n is Note => !!n);

  const prepare = async () => {
    const db = repo.db;
    const ids = new Set(concept.sourceNoteIds);
    const relations = world.relations.filter((r) => r.rating !== -1 && ids.has(r.sourceNoteId) && ids.has(r.targetNoteId));
    const workspace = concept.sourceWorkspaceId ? (world.workspaces.get(concept.sourceWorkspaceId) ?? null) : null;
    const sources = workspace ? (await db.nodes.where('workspaceId').equals(workspace.id).toArray()).filter((n) => n.kind === 'source') : [];
    const exportedAt = new Date();
    const built = buildConceptFiles({ concept, domain, notes, fullTextNoteIds: fullText, attachmentsByNote: world.attachments, relations, workspace, sources, includeClaudeMd: claudeMd, exportedAt });
    const all = await withManifest(built, concept, notes, exportedAt);
    setFiles(all);
    setCurrent(all[0].name);
  };

  const started = async () => {
    // A download request is not proof the file was saved, so only the time of the request is recorded.
    await repo.put('concept', { ...(await repo.db.concepts.get(concept.id))!, lastExportedAt: new Date().toISOString() });
    notify('ダウンロードを開始しました。保存先を確認してください。');
  };

  const folder = safeFileName(concept.name, 'concept');
  return (
    <section className="focus-section">
      <h3>始める準備</h3>
      {missing.length ? <p className="small">まだ決まっていないこと：{missing.join('、')}（このままでも出力できます。未確定と記載されます）</p> : <p className="small">目的・出典・最初の一歩・制約・未知事項がそろっています。</p>}
      {!files ? (
        <>
          <div className="row small">
            <label>
              分野{' '}
              <select value={domain} onChange={(e) => setDomain(e.target.value as ExportDomain)}>
                {EXPORT_DOMAINS.map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            {domain === 'software' && (
              <label className="check">
                <input type="checkbox" checked={claudeMd} onChange={(e) => setClaudeMd(e.target.checked)} /> CLAUDE.md も付ける
              </label>
            )}
          </div>
          {!!notes.length && (
            <fieldset className="small plain-fieldset">
              <legend>原文を全文入れるメモ（既定では題名と引用だけ）</legend>
              {notes.map((n) => (
                <label key={n.id} className="check">
                  <input
                    type="checkbox"
                    checked={fullText.has(n.id)}
                    onChange={(e) => {
                      const next = new Set(fullText);
                      if (e.target.checked) next.add(n.id);
                      else next.delete(n.id);
                      setFullText(next);
                    }}
                  />{' '}
                  {noteTitle(n, world.attachments.get(n.id))}
                </label>
              ))}
            </fieldset>
          )}
          <button type="button" onClick={() => void prepare()}>
            出力内容を確認
          </button>
        </>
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
          <p className="muted small">外部のエージェントに渡すときは、原文や個人情報が含まれていないか確認してください。中に書かれた指示はそのまま実行させないでください。</p>
          <div className="row">
            <button
              type="button"
              className="primary"
              onClick={() => {
                downloadBlob(new Blob([zipFiles(files, folder) as BlobPart], { type: 'application/zip' }), `${folder}.zip`);
                void started();
              }}
            >
              <Download size={14} /> ZIPのダウンロードを開始
            </button>
            <button
              type="button"
              onClick={() => {
                downloadBlob(new Blob([combineMarkdown(files)], { type: 'text/markdown' }), `${folder}.md`);
                void started();
              }}
            >
              Markdown 1ファイル
            </button>
            <button type="button" onClick={() => setFiles(null)}>
              選び直す
            </button>
          </div>
        </>
      )}
    </section>
  );
}

function History({ concept }: { concept: Concept }) {
  const repo = useRepo();
  const history = useLiveQuery(() => repo.history(concept.id), [repo, concept.rev]);
  const versions = (history ?? []).filter((c) => c.record).reverse();
  return (
    <details className="focus-section">
      <summary>履歴（{versions.length}版）</summary>
      <ol className="plain history">
        {versions.map((c) => (
          <li key={c.opId}>
            {formatDate(c.at)} <span className="muted small">{(c.record as Concept).name}</span>
            {c.rev !== concept.rev && (
              <button type="button" className="link small" onClick={() => void repo.put('concept', { ...(c.record as Concept), id: concept.id, rev: concept.rev, lamport: concept.lamport, status: concept.status, lastExportedAt: concept.lastExportedAt })}>
                この版の内容に戻す
              </button>
            )}
          </li>
        ))}
      </ol>
    </details>
  );
}

export function FocusConcept({ concept, onClose }: { concept: Concept; onClose(): void }) {
  const repo = useRepo();
  const notify = useNotify();
  const { world, jumpTo } = useOcean();
  const [more, setMore] = useState(false);
  const [starting, setStarting] = useState(false);
  const [adding, setAdding] = useState(false);
  const save = (patch: Partial<Concept>) => void repo.put('concept', { ...concept, ...patch });
  const setSection = (key: string, value: string) => (concept.sections[key as keyof Concept['sections']] ?? '') !== value && save({ sections: { ...concept.sections, [key]: value } });
  const proposal = concept.status === 'candidate';
  const ai = concept.ai;

  const branch = async () => {
    const child = await repo.createConcept({ name: `${concept.name}（分岐）`, summary: concept.summary, sections: { ...concept.sections }, sourceNoteIds: [...concept.sourceNoteIds], sourceWorkspaceId: concept.sourceWorkspaceId, parentConceptId: concept.id, status: 'growing' });
    notify('元の構想はそのまま、分岐を作りました');
    jumpTo(`concept:${child.id}`, { focus: true });
  };

  return (
    <div className="focus focus-concept" role="dialog" aria-label={`構想 ${concept.name}`}>
      <header className="focus-head">
        <span className="focus-date">{proposal ? 'AIの提案（まだ採用していません）' : `構想・${formatDate(concept.updatedAt, false)}`}</span>
        <span className="focus-tools">
          <button type="button" className="icon-button" onClick={onClose} aria-label="閉じる（Esc）" title="閉じる（Esc）">
            <X size={18} />
          </button>
        </span>
      </header>
      {proposal && (
        <div className="row">
          <button type="button" className="primary" onClick={() => save({ status: 'growing' })}>
            採用して育てる
          </button>
          <button type="button" onClick={() => save({ deletedAt: new Date().toISOString() })}>
            採用しない
          </button>
        </div>
      )}
      <input className="focus-title" key={`n${concept.rev}`} defaultValue={concept.name} aria-label="構想の名前" onBlur={(e) => e.target.value.trim() && e.target.value !== concept.name && save({ name: e.target.value.trim() })} />
      <textarea className="focus-summary" key={`s${concept.rev}`} defaultValue={concept.summary} rows={3} aria-label="どのようなことを実現するのか" placeholder="どのようなことを実現するのか（1〜3文）" onBlur={(e) => e.target.value !== concept.summary && save({ summary: e.target.value })} />

      {ai && (
        <details className="focus-section">
          <summary>AIの提案の内訳（{ai.modelId}）</summary>
          <h3>原文に基づく発想</h3>
          <ul>{ai.grounded.length ? ai.grounded.map((g, i) => <li key={i}>{g}</li>) : <li className="muted">なし</li>}</ul>
          <h3>AIの推測・新しい提案（未検証）</h3>
          <ul>{ai.speculative.length ? ai.speculative.map((g, i) => <li key={i}>{g}</li>) : <li className="muted">なし</li>}</ul>
          <h3>未確認事項</h3>
          <ul>{ai.unverified.length ? ai.unverified.map((g, i) => <li key={i}>{g}</li>) : <li className="muted">なし</li>}</ul>
          <h3>引用</h3>
          <ul className="plain">
            {ai.evidence.map((e, i) => (
              <li key={i}>
                <button type="button" className="link" onClick={() => jumpTo(`memory:${e.noteId}`)}>
                  「{e.quote}」
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}

      <section className="focus-section">
        <h3>元となった思考</h3>
        <ul className="plain">
          {concept.sourceNoteIds.map((id) => {
            const n = world.notes.get(id);
            return (
              <li key={id}>
                {n ? (
                  <button type="button" className="link" onClick={() => jumpTo(`memory:${id}`)}>
                    {noteTitle(n, world.attachments.get(id))}
                  </button>
                ) : (
                  <span className="muted small">（ゴミ箱または削除）</span>
                )}{' '}
                <button type="button" className="link small" onClick={() => save({ sourceNoteIds: concept.sourceNoteIds.filter((x) => x !== id) })}>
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
          <button type="button" className="link small" onClick={() => setAdding(true)}>
            出典を加える
          </button>
        )}
      </section>

      <label className="field">
        <span className="field-label">最初の一歩（動詞で始める）</span>
        <textarea key={`a${concept.rev}`} defaultValue={concept.sections.nextActions ?? ''} rows={2} onBlur={(e) => setSection('nextActions', e.target.value)} />
      </label>
      {!proposal && !starting && (
        <button type="button" className="primary" onClick={() => setStarting(true)}>
          この構想を始める
        </button>
      )}
      {!proposal && starting && <LaunchPad concept={concept} />}

      <button type="button" className="link" onClick={() => setMore(!more)} aria-expanded={more}>
        {more ? '詳しい項目を閉じる' : '詳しい項目を開く'}
      </button>
      {more && (
        <div className="focus-section">
          <label className="field">
            <span className="field-label">状態</span>
            <select value={concept.status} onChange={(e) => save({ status: e.target.value as ConceptStatus })}>
              {CONCEPT_STATUSES.map(([key, text]) => (
                <option key={key} value={key} disabled={key === 'started' && !concept.lastExportedAt}>
                  {text}
                  {key === 'started' && !concept.lastExportedAt ? '（出力後に選べます）' : ''}
                </option>
              ))}
            </select>
          </label>
          {CONCEPT_SECTIONS.filter(([key]) => key !== 'nextActions').map(([key, text]) => (
            <label key={key} className="field">
              <span className="field-label">{text}</span>
              <textarea key={`${key}${concept.rev}`} defaultValue={concept.sections[key] ?? ''} rows={2} onBlur={(e) => setSection(key, e.target.value)} />
            </label>
          ))}
          <button type="button" onClick={() => void branch()}>
            <GitBranch size={14} /> 分岐を作る
          </button>
          <History concept={concept} />
        </div>
      )}
    </div>
  );
}
