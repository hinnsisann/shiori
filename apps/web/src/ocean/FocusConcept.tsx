import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Copy, Download, GitBranch, PencilRuler, X } from 'lucide-react';
import { CONCEPT_SECTIONS, CONCEPT_STATE_LABEL, EXPORT_DOMAINS, buildConceptFiles, combineMarkdown, conceptFingerprint, conceptReadiness, formatDate, noteTitle, safeFileName, withManifest, zipFiles } from '@shiori/core';
import type { Concept, ConceptSectionKey, ExportDomain, ExportFile, LaunchPrep, Note } from '@shiori/core';
import { NotePicker } from '../app/components';
import { useNotify, useRepo } from '../app/context';
import { downloadBlob } from '../app/files';
import { useOcean } from './actions';

const label = (key: ConceptSectionKey) => CONCEPT_SECTIONS.find(([k]) => k === key)![1];
/** 08.6: what is shown in order on approach; the rest stays folded under 詳しい項目. */
const MAIN: ConceptSectionKey[] = ['purpose', 'approach', 'missingInfo', 'validation', 'nextActions'];

/** Builds the start package from the concept as it is now, with the options it was prepared with. */
function usePackage(concept: Concept) {
  const repo = useRepo();
  const { world } = useOcean();
  const notes = concept.sourceNoteIds.map((id) => world.notes.get(id)).filter((n): n is Note => !!n);
  const build = async (options: Pick<LaunchPrep, 'domain' | 'fullTextNoteIds' | 'claudeMd'>): Promise<ExportFile[]> => {
    const ids = new Set(concept.sourceNoteIds);
    const relations = world.relations.filter((r) => r.rating !== -1 && ids.has(r.sourceNoteId) && ids.has(r.targetNoteId));
    const workspace = concept.sourceWorkspaceId ? (world.workspaces.get(concept.sourceWorkspaceId) ?? null) : null;
    const sources = workspace ? (await repo.db.nodes.where('workspaceId').equals(workspace.id).toArray()).filter((n) => n.kind === 'source') : [];
    const exportedAt = new Date();
    const built = buildConceptFiles({ concept, domain: options.domain, notes, fullTextNoteIds: new Set(options.fullTextNoteIds), attachmentsByNote: world.attachments, relations, workspace, sources, includeClaudeMd: options.claudeMd, exportedAt });
    return withManifest(built, concept, notes, exportedAt);
  };
  return { notes, build };
}

/** The files themselves, to read before they leave ShiOri; copying or downloading is the user's own step. */
export function PackageView({ concept, files }: { concept: Concept; files: ExportFile[] }) {
  const repo = useRepo();
  const notify = useNotify();
  const [current, setCurrent] = useState(files[0]?.name ?? '');
  const folder = safeFileName(concept.name, 'concept');
  // A download request is not proof the file was saved, and never that the project began (09.4).
  const requested = async (what: string) => {
    const fresh = await repo.db.concepts.get(concept.id);
    if (fresh) await repo.put('concept', { ...fresh, lastExportedAt: new Date().toISOString() });
    notify(what);
  };
  return (
    <>
      <div className="export-preview">
        <ul role="tablist" aria-label="開始資料">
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
      <p className="muted small">外部のエージェントに渡すときは、原文や個人情報が含まれていないか確認してください。中に書かれた指示はそのまま実行させないでください。ShiOri から外部のエージェントを起動する機能はありません。</p>
      <div className="row">
        <button
          type="button"
          onClick={() =>
            void navigator.clipboard.writeText(combineMarkdown(files)).then(
              () => notify('開始資料をまとめてコピーしました'),
              () => notify('コピーできませんでした（ブラウザが許可していません）。ダウンロードを使ってください。', 'error'),
            )
          }
        >
          <Copy size={14} /> まとめてコピー
        </button>
        <button
          type="button"
          onClick={() => {
            downloadBlob(new Blob([zipFiles(files, folder) as BlobPart], { type: 'application/zip' }), `${folder}.zip`);
            void requested('ZIP のダウンロードを開始しました。保存先を確認してください。');
          }}
        >
          <Download size={14} /> ZIP
        </button>
        <button
          type="button"
          onClick={() => {
            downloadBlob(new Blob([combineMarkdown(files)], { type: 'text/markdown' }), `${folder}.md`);
            void requested('Markdown のダウンロードを開始しました。保存先を確認してください。');
          }}
        >
          Markdown 1ファイル
        </button>
      </div>
    </>
  );
}

/** 09.2–09.3: builds the start package for real and remembers exactly which content it was built from. */
function Prepare({ concept }: { concept: Concept }) {
  const repo = useRepo();
  const notify = useNotify();
  const { world } = useOcean();
  const { notes, build } = usePackage(concept);
  const prepared = concept.launch;
  const [domain, setDomain] = useState<ExportDomain>(prepared?.domain ?? 'software');
  const [fullText, setFullText] = useState<Set<string>>(new Set(prepared?.fullTextNoteIds ?? []));
  const [claudeMd, setClaudeMd] = useState(prepared?.claudeMd ?? false);
  const [files, setFiles] = useState<ExportFile[] | null>(null);
  const current = !!prepared && prepared.fingerprint === conceptFingerprint(concept);

  const generate = async () => {
    const options = { domain, fullTextNoteIds: [...fullText], claudeMd };
    const built = await build(options);
    const fresh = await repo.db.concepts.get(concept.id);
    if (!fresh) return;
    await repo.put('concept', { ...fresh, launch: { ...options, fingerprint: conceptFingerprint(fresh), files: built.map((f) => f.name), preparedAt: new Date().toISOString() } });
    setFiles(built);
    notify(`開始資料を ${built.length} ファイル作りました`);
  };

  return (
    <section className="focus-section">
      <h3>準備された資料</h3>
      {prepared ? (
        <p className="small">
          {formatDate(prepared.preparedAt)}に作成（{EXPORT_DOMAINS.find(([k]) => k === prepared.domain)?.[1]}・{prepared.files.length}ファイル）。
          {current ? '今の内容と一致しています。' : 'その後に内容が変わったため、作り直すまで GO できません。'}
        </p>
      ) : (
        <p className="muted small">まだ作っていません。分野を選んで作ると、中身を確かめられます。</p>
      )}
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
          <legend>原文を全文入れる記憶（既定では題名と引用だけ）</legend>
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
      <button type="button" onClick={() => void generate()}>
        {prepared ? '開始資料を作り直す' : '開始資料を作る'}
      </button>
      {files && <PackageView concept={concept} files={files} />}
    </section>
  );
}

/** 09.4: GO is the user's own start. It records the moment and hands over what was prepared. */
function Go({ concept, startGo }: { concept: Concept; startGo: boolean }) {
  const repo = useRepo();
  const { build } = usePackage(concept);
  const [files, setFiles] = useState<ExportFile[] | null>(null);
  const started = concept.status === 'started';

  const open = async () => {
    if (concept.launch) setFiles(await build(concept.launch));
  };
  const go = async () => {
    const fresh = await repo.db.concepts.get(concept.id);
    if (!fresh) return;
    await repo.put('concept', { ...fresh, status: 'started', startedAt: new Date().toISOString() });
    await open();
  };
  useEffect(() => {
    if (startGo && started) void open();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startGo, started]);

  const step = concept.sections.nextActions?.trim();
  return (
    <section className="focus-section go-section">
      {started ? (
        <>
          <h3>開始済み{concept.startedAt ? `・${formatDate(concept.startedAt)}` : ''}</h3>
          {step && <p className="first-step">最初の行動：{step}</p>}
          {files ? (
            <PackageView concept={concept} files={files} />
          ) : (
            concept.launch && (
              <button type="button" onClick={() => void open()}>
                開始資料を開く
              </button>
            )
          )}
        </>
      ) : (
        <>
          <p className="small">GO を押すと開始日時を記録し、準備した資料をコピー・ダウンロードできる状態にします。</p>
          <button type="button" className="go-button" onClick={() => void go()} autoFocus={startGo}>
            GO
          </button>
        </>
      )}
    </section>
  );
}

export function History({ concept }: { concept: Concept }) {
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
              <button type="button" className="link small" onClick={() => void repo.put('concept', { ...(c.record as Concept), id: concept.id, rev: concept.rev, lamport: concept.lamport, status: concept.status, startedAt: concept.startedAt, lastExportedAt: concept.lastExportedAt })}>
                この版の内容に戻す
              </button>
            )}
          </li>
        ))}
      </ol>
    </details>
  );
}

/**
 * Rev.2.2 08.6: a concept in the launch harbor, read and edited in the same place, in the order
 * of what it would make real, why, from what, how, what is missing, how to test it, the first
 * step, the prepared files and GO. Where it stands is worked out, never a made-up percentage.
 */
export function FocusConcept({ concept, startGo = false, onClose }: { concept: Concept; startGo?: boolean; onClose(): void }) {
  const repo = useRepo();
  const notify = useNotify();
  const { world, jumpTo, rethink } = useOcean();
  const [more, setMore] = useState(false);
  const [adding, setAdding] = useState(false);
  const save = (patch: Partial<Concept>) => void repo.put('concept', { ...concept, ...patch });
  const setSection = (key: ConceptSectionKey, value: string) => (concept.sections[key] ?? '') !== value && save({ sections: { ...concept.sections, [key]: value } });
  const readiness = conceptReadiness(concept, (id) => world.notes.has(id));
  const proposal = readiness.state === 'proposal';
  const ai = concept.ai;
  const workspace = concept.sourceWorkspaceId ? world.workspaces.get(concept.sourceWorkspaceId) : undefined;

  const branch = async () => {
    const child = await repo.createConcept({ name: `${concept.name}（分岐）`, summary: concept.summary, sections: { ...concept.sections }, sourceNoteIds: [...concept.sourceNoteIds], sourceWorkspaceId: concept.sourceWorkspaceId, parentConceptId: concept.id, status: 'growing' });
    notify('元の構想はそのまま、分岐を作りました');
    jumpTo(`concept:${child.id}`, { focus: true });
  };

  const field = (key: ConceptSectionKey, rows = 2) => (
    <label key={key} className="field">
      <span className="field-label">{label(key)}</span>
      <textarea key={`${key}${concept.rev}`} defaultValue={concept.sections[key] ?? ''} rows={rows} onBlur={(e) => setSection(key, e.target.value)} />
    </label>
  );

  return (
    <div className="focus focus-concept" role="dialog" aria-label={`構想 ${concept.name}`}>
      <header className="focus-head">
        <span className="focus-date">
          構想・{CONCEPT_STATE_LABEL[readiness.state]}
          {ai ? `・AI（${ai.modelId}）の提案から` : ''}
        </span>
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
      {!!readiness.unmet.length && <p className="small unmet">GO の前に必要なこと：{readiness.unmet.join('、')}</p>}

      <input className="focus-title" key={`n${concept.rev}`} defaultValue={concept.name} aria-label="構想の名前" onBlur={(e) => e.target.value.trim() && e.target.value !== concept.name && save({ name: e.target.value.trim() })} />
      <label className="field">
        <span className="field-label">何を実現するのか</span>
        <textarea className="focus-summary" key={`s${concept.rev}`} defaultValue={concept.summary} rows={3} onBlur={(e) => e.target.value !== concept.summary && save({ summary: e.target.value })} />
      </label>
      {field('purpose')}

      <section className="focus-section">
        <h3>元となった記憶</h3>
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
            元の記憶を加える
          </button>
        )}
        <p className="small">
          {workspace ? (
            <>
              作業場「
              <button type="button" className="link" onClick={() => jumpTo(`workspace:${workspace.id}`)}>
                {workspace.name}
              </button>
              」で育てた構想です。{' '}
            </>
          ) : null}
          <button type="button" className="link" onClick={() => void rethink(concept.id)}>
            <PencilRuler size={13} /> 作業場で考え直す
          </button>
        </p>
      </section>

      {MAIN.slice(1).map((key) => field(key))}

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

      {!proposal && readiness.state !== 'started' && <Prepare concept={concept} />}
      {(readiness.state === 'ready' || readiness.state === 'started') && <Go concept={concept} startGo={startGo} />}

      <button type="button" className="link" onClick={() => setMore(!more)} aria-expanded={more}>
        {more ? '詳しい項目を閉じる' : '詳しい項目を開く'}
      </button>
      {more && (
        <div className="focus-section">
          {CONCEPT_SECTIONS.filter(([key]) => !MAIN.includes(key)).map(([key]) => field(key))}
          <div className="row">
            {readiness.state === 'paused' ? (
              <button type="button" onClick={() => save({ status: 'growing' })}>
                保留をやめて育てる
              </button>
            ) : (
              !proposal &&
              readiness.state !== 'started' && (
                <button type="button" onClick={() => save({ status: 'paused' })}>
                  保留にする
                </button>
              )
            )}
            <button type="button" onClick={() => void branch()}>
              <GitBranch size={14} /> 分岐を作る
            </button>
          </div>
          <History concept={concept} />
        </div>
      )}
      {!more && (
        <ConceptTimeline concept={concept} />
      )}
    </div>
  );
}

/**
 * SPEC_CALENDAR 7: how a concept came about — when its notes were written, when it was made,
 * each change, its package and its start — from records that already exist. Nothing here asks
 * for progress; a concept left alone simply stops gaining entries.
 */
export function ConceptTimeline({ concept }: { concept: Concept }) {
  const repo = useRepo();
  const { world, jumpTo } = useOcean();
  const history = useLiveQuery(() => repo.history(concept.id), [repo, concept.rev]) ?? [];
  const events: { at: string; text: string; noteId?: string }[] = [];
  for (const id of concept.sourceNoteIds) {
    const n = world.notes.get(id);
    if (n) events.push({ at: n.createdAt, text: `材料の記憶を記録：${noteTitle(n, world.attachments.get(id)).slice(0, 28)}`, noteId: id });
  }
  const versions = history.filter((c) => c.record).map((c) => ({ at: c.at, record: c.record as Concept }));
  versions.forEach(({ at, record }, i) => {
    const prev = versions[i - 1]?.record;
    if (!prev) return void events.push({ at, text: '構想を作成' });
    const changes = [
      prev.status !== record.status ? `状態を「${record.status === 'started' ? '開始済み' : record.status === 'paused' ? '保留' : record.status === 'candidate' ? '提案' : '育成中'}」に` : '',
      prev.name !== record.name ? '名前' : '',
      prev.summary !== record.summary ? '核心' : '',
      JSON.stringify(prev.blocks ?? prev.sections) !== JSON.stringify(record.blocks ?? record.sections) ? '中身' : '',
      prev.sourceNoteIds.length !== record.sourceNoteIds.length ? '材料' : '',
      JSON.stringify(prev.firstAction) !== JSON.stringify(record.firstAction) ? '最初の一歩' : '',
    ].filter(Boolean);
    if (changes.length) events.push({ at, text: `更新：${changes.join('・')}` });
  });
  if (concept.creativeLaunch) events.push({ at: concept.creativeLaunch.preparedAt, text: '資料を作成' });
  if (concept.launch) events.push({ at: concept.launch.preparedAt, text: '開始資料を作成' });
  if (concept.startedAt) events.push({ at: concept.startedAt, text: '開始' });
  events.sort((a, b) => a.at.localeCompare(b.at));
  if (!events.length) return null;
  const span = events.length > 1 ? Math.round((Date.parse(events.at(-1)!.at) - Date.parse(events[0].at)) / 86_400_000) : 0;
  return (
    <details className="focus-section">
      <summary className="small">
        この構想の歩み（{events.length}）{span ? `・最初の記録から ${span} 日` : ''}
      </summary>
      <ol className="plain small timeline">
        {events.map((e, i) => (
          <li key={i}>
            <span className="muted">{formatDate(e.at)}</span>{' '}
            {e.noteId ? (
              <button type="button" className="link" onClick={() => jumpTo(`memory:${e.noteId}`)}>
                {e.text}
              </button>
            ) : (
              e.text
            )}
          </li>
        ))}
      </ol>
    </details>
  );
}
