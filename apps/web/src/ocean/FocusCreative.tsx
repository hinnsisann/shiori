import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { GitBranch, PencilRuler, X } from 'lucide-react';
import { BUILTIN_FORMS, CONCEPT_STATE_LABEL, GENERATORS, DIRECTIONS, buildCreativeFiles, conceptReadiness, creativeFingerprint, formById, formatDate, noteTitle, uuid, verifyPackage, withCreativeManifest } from '@shiori/core';
import type { Concept, CreativeBlock, CreativeFile, CreativeForm, Note, OpenQuestion } from '@shiori/core';
import { NotePicker } from '../app/components';
import { useNotify, useRepo, useSettings } from '../app/context';
import { aiBlocked, transformConcept } from '../ai/creative';
import { useOcean } from './actions';
import { ConceptTimeline, History, PackageView } from './FocusConcept';

const COMMON_FILES = ['SOURCE_MEMORIES.md', 'NEXT_STEPS.md', 'OPEN_QUESTIONS.md'];

/**
 * Rev.2.3 10.3 / 12: a creative concept in the harbor. The form decides which blocks lead, but
 * only blocks with content are shown; more are added by choice. Ready means the chosen first
 * act can start — a name or an ending may stay open.
 */
export function FocusCreative({ concept, startGo = false, onClose }: { concept: Concept; startGo?: boolean; onClose(): void }) {
  const repo = useRepo();
  const notify = useNotify();
  const { world, jumpTo, rethink } = useOcean();
  const customForms = useLiveQuery(() => repo.db.creativeForms.toArray(), [repo]) ?? [];
  const forms: CreativeForm[] = [...BUILTIN_FORMS, ...customForms];
  const form = formById(forms, concept.form) ?? formById(forms, 'free')!;
  const readiness = conceptReadiness(concept, (id) => world.notes.has(id));
  const proposal = readiness.state === 'proposal';
  const started = readiness.state === 'started';
  const blocks = concept.blocks ?? [];
  const questions = concept.openQuestions ?? [];
  const creative = concept.creative;
  const [adding, setAdding] = useState(false);
  const [files, setFiles] = useState<CreativeFile[] | null>(null);
  const [fullText, setFullText] = useState<Set<string>>(new Set(concept.creativeLaunch?.fullTextNoteIds ?? []));
  const [note, setNote] = useState('');
  const [transforming, setTransforming] = useState(false);
  const settings = useSettings();

  useEffect(() => {
    void repo.db.creativeEvents.put({ id: uuid(), noteId: null, kind: 'opened', key: concept.id, at: new Date().toISOString() });
  }, [repo, concept.id]);

  const save = async (patch: Partial<Concept>) => {
    const fresh = await repo.db.concepts.get(concept.id);
    if (fresh) await repo.put('concept', { ...fresh, ...patch });
  };
  const setBlocks = (next: CreativeBlock[]) => void save({ blocks: next });
  const setQuestions = (next: OpenQuestion[]) => void save({ openQuestions: next });

  /** Builds the files from the concept as stored now, and reads them back against the manifest. */
  const build = async (c: Concept, ids: Set<string>) => {
    const notes = c.sourceNoteIds.map((id) => world.notes.get(id)).filter((n): n is Note => !!n);
    const options = { fullTextNoteIds: ids, now: new Date(), recipe: null };
    const { files: all } = await withCreativeManifest(buildCreativeFiles(c, form, notes, options), c, form, options);
    const problems = await verifyPackage(all);
    if (problems.length) throw new Error(`資料の検証に失敗しました：${problems.join('、')}`);
    return all;
  };

  const prepare = async () => {
    const fresh = await repo.db.concepts.get(concept.id);
    if (!fresh) return;
    try {
      const all = await build(fresh, fullText);
      await repo.put('concept', { ...fresh, creativeLaunch: { fingerprint: creativeFingerprint(fresh), files: all.map((f) => f.name), fullTextNoteIds: [...fullText], preparedAt: new Date().toISOString() } });
      setFiles(all);
      notify(`資料を ${all.length} ファイル作り、中身が一覧と一致することを確かめました`);
    } catch (e) {
      notify(e instanceof Error ? e.message : String(e), 'error');
    }
  };

  /** 12.2: the start is the person's own act; the files are handed over, nothing is launched. */
  const go = async () => {
    const fresh = await repo.db.concepts.get(concept.id);
    if (!fresh) return;
    try {
      const all = await build(fresh, new Set(fresh.creativeLaunch?.fullTextNoteIds ?? []));
      await repo.put('concept', { ...fresh, status: 'started', startedAt: new Date().toISOString() });
      await repo.db.creativeEvents.put({ id: uuid(), noteId: null, kind: 'started', key: fresh.id, at: new Date().toISOString() });
      setFiles(all);
    } catch (e) {
      notify(`${e instanceof Error ? e.message : String(e)}（開始は記録していません）`, 'error');
    }
  };
  useEffect(() => {
    if (startGo && started && !files) void build(concept, new Set(concept.creativeLaunch?.fullTextNoteIds ?? [])).then(setFiles);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startGo, started]);

  const branch = async (formId = concept.form) => {
    const child = await repo.createConcept({
      name: `${concept.name}（分岐）`,
      summary: concept.summary,
      sourceNoteIds: [...concept.sourceNoteIds],
      sourceWorkspaceId: concept.sourceWorkspaceId,
      parentConceptId: concept.id,
      status: 'growing',
      form: formId,
      blocks: blocks.map((b) => ({ ...b, id: uuid() })),
      firstAction: concept.firstAction ?? null,
      openQuestions: questions,
      creative: creative ? { ...creative, forkedFromRevisionId: concept.rev } : { runId: null, proposalId: null, direction: null, recipe: null, ingredientUses: [], rationale: '', novelty: '', evidence: [], limitations: [], modelId: null, forkedFromRevisionId: concept.rev },
    });
    notify('元の構想はそのまま、分岐を作りました');
    jumpTo(`concept:${child.id}`, { focus: true });
  };

  const missing = form.fields.filter((f) => !blocks.some((b) => b.key === f.key));
  const fileChoices = [...new Set([...form.templates.map((t) => t.filename), ...COMMON_FILES])];
  const required = concept.firstAction?.requiredFiles ?? [];
  const direction = DIRECTIONS.find(([k]) => k === creative?.direction)?.[1];

  return (
    <div className="focus focus-concept" role="dialog" aria-label={`${form.name} ${concept.name}`}>
      <header className="focus-head">
        <span className="focus-date">
          {form.name}・{CONCEPT_STATE_LABEL[readiness.state]}
          {concept.origin === 'ai' ? `・AI からの提案（${creative?.modelId ?? 'AI'}）` : ''}
        </span>
        <span className="focus-tools">
          <button type="button" className="icon-button" onClick={onClose} aria-label="閉じる（Esc）" title="閉じる（Esc）">
            <X size={18} />
          </button>
        </span>
      </header>
      {proposal && (
        <>
          <p className="small muted">まだ採用していません。書き換えた内容は履歴に残り、元の提案にも戻せます。</p>
          <div className="row">
            <button type="button" className="primary" onClick={() => void save({ status: 'growing' }).then(() => repo.db.creativeEvents.put({ id: uuid(), noteId: null, kind: 'accepted', key: concept.id, at: new Date().toISOString() }))}>
              この発想を育てる
            </button>
            <button type="button" onClick={() => void save({ status: 'paused' })}>
              保留
            </button>
            <button type="button" onClick={() => void save({ deletedAt: new Date().toISOString() }).then(onClose)}>
              採用しない
            </button>
          </div>
        </>
      )}
      {!!readiness.unmet.length && <p className="small unmet">始める前に：{readiness.unmet.join('、')}</p>}

      <input className="focus-title" key={`n${concept.rev}`} defaultValue={concept.name} aria-label="名前（未定でもかまいません）" onBlur={(e) => e.target.value.trim() && e.target.value !== concept.name && void save({ name: e.target.value.trim() })} />
      <label className="field">
        <span className="field-label">核心</span>
        <textarea key={`s${concept.rev}`} defaultValue={concept.summary} rows={2} onBlur={(e) => e.target.value !== concept.summary && void save({ summary: e.target.value })} />
      </label>

      {blocks.map((b, k) => (
        <div key={b.id} className={`block${b.locked ? ' locked' : ''}`}>
          <div className="row small">
            <strong>{b.label}</strong>
            <span className="muted">{{ source: '原文にある内容', inference: '解釈', creative: '創作', human: '本人' }[b.origin]}</span>
            <label className="check">
              <input type="checkbox" checked={b.locked} onChange={(e) => setBlocks(blocks.map((x) => (x.id === b.id ? { ...x, locked: e.target.checked } : x)))} /> 残す
            </label>
            {k > 0 && (
              <button type="button" className="link small" onClick={() => setBlocks([...blocks.slice(0, k - 1), b, blocks[k - 1], ...blocks.slice(k + 1)])}>
                上へ
              </button>
            )}
            <button type="button" className="link small" onClick={() => setBlocks(blocks.filter((x) => x.id !== b.id))}>
              外す
            </button>
          </div>
          <textarea key={`${b.id}${concept.rev}`} defaultValue={b.text} rows={Math.min(10, Math.max(2, Math.ceil(b.text.length / 40)))} aria-label={b.label} onBlur={(e) => e.target.value !== b.text && setBlocks(blocks.map((x) => (x.id === b.id ? { ...x, text: e.target.value, origin: 'human' } : x)))} />
        </div>
      ))}
      <select
        value=""
        aria-label="要素を追加"
        onChange={(e) => {
          const field = form.fields.find((f) => f.key === e.target.value);
          const label = field?.label ?? (e.target.value ? (window.prompt('要素の名前') || '').trim() : '');
          if (label) setBlocks([...blocks, { id: uuid(), key: field?.key ?? `free-${uuid().slice(0, 8)}`, label, text: '', origin: 'human', locked: false, from: null }]);
        }}
      >
        <option value="">＋ 要素を追加</option>
        {missing.map((f) => (
          <option key={f.key} value={f.key}>
            {f.label}
          </option>
        ))}
        <option value="__free">自由な要素…</option>
      </select>

      <section className="focus-section">
        <h3>最初の一歩</h3>
        <input key={`a${concept.rev}`} defaultValue={concept.firstAction?.text ?? ''} placeholder={`例：${form.minimalStart}`} aria-label="最初の一歩" onBlur={(e) => void save({ firstAction: e.target.value.trim() ? { text: e.target.value.trim(), requiredFiles: required } : null })} />
        <p className="small">この一歩に必要な資料（なければ文章だけで始められます）：</p>
        <div className="row small">
          {fileChoices.map((name) => (
            <label key={name} className="check">
              <input type="checkbox" checked={required.includes(name)} disabled={!concept.firstAction} onChange={(e) => void save({ firstAction: { text: concept.firstAction!.text, requiredFiles: e.target.checked ? [...required, name] : required.filter((x) => x !== name) } })} /> {name}
            </label>
          ))}
        </div>
      </section>

      <section className="focus-section">
        <h3>未確定のこと</h3>
        <ul className="plain small">
          {questions.map((q, k) => (
            <li key={k}>
              {q.text}{' '}
              <label className="check">
                <input type="checkbox" checked={q.blocking} onChange={(e) => setQuestions(questions.map((x, i) => (i === k ? { ...x, blocking: e.target.checked } : x)))} /> 始める前に決める
              </label>{' '}
              <button type="button" className="link small" onClick={() => setQuestions(questions.filter((_, i) => i !== k))}>
                解決した
              </button>
            </li>
          ))}
        </ul>
        <input
          placeholder="未確定のことを加える（Enter）"
          aria-label="未確定のことを加える"
          onKeyDown={(e) => {
            const v = e.currentTarget.value.trim();
            if (e.key === 'Enter' && !e.nativeEvent.isComposing && v) {
              setQuestions([...questions, { text: v, blocking: false, reason: '' }]);
              e.currentTarget.value = '';
            }
          }}
        />
      </section>

      <section className="focus-section">
        <h3>元となった記憶</h3>
        <ul className="plain small">
          {concept.sourceNoteIds.map((id) => {
            const n = world.notes.get(id);
            return (
              <li key={id}>
                {n ? (
                  <button type="button" className="link" onClick={() => jumpTo(`memory:${id}`)}>
                    {noteTitle(n, world.attachments.get(id))}
                  </button>
                ) : (
                  <span className="muted">（ゴミ箱または削除）</span>
                )}
                {' '}
                <button type="button" className="link small" onClick={() => void save({ sourceNoteIds: concept.sourceNoteIds.filter((x) => x !== id) })}>
                  外す
                </button>
              </li>
            );
          })}
        </ul>
        {adding ? (
          <NotePicker exclude={concept.sourceNoteIds} onPick={(n) => void save({ sourceNoteIds: [...concept.sourceNoteIds, n.id] }).then(() => setAdding(false))} />
        ) : (
          <button type="button" className="link small" onClick={() => setAdding(true)}>
            記憶を関連付ける
          </button>
        )}
        {creative && (
          <div className="small muted">
            {creative.recipe && <p>組み合わせ方：{creative.recipe.name}（版 {creative.recipe.version}）{direction ? `・方向：${direction}` : ''}</p>}
            {creative.rationale && <p>組み合わせた理由：{creative.rationale}</p>}
            {creative.ingredientUses.map((u, k) => (
              <p key={k}>
                役割：{u.role}
                {u.explanation ? ` — ${u.explanation}` : ''}
              </p>
            ))}
            {creative.evidence.map((e, k) => (
              <p key={k}>
                <button type="button" className="link small" onClick={() => jumpTo(`memory:${e.noteId}`, { focus: false })}>
                  「{e.quote}」
                </button>
              </p>
            ))}
            {!!creative.limitations.length && <p>注意：{creative.limitations.join(' / ')}</p>}
          </div>
        )}
        <p className="small">
          <button type="button" className="link" onClick={() => void rethink(concept.id)}>
            <PencilRuler size={13} /> 作業場で考え直す・別の案を育てる
          </button>
        </p>
      </section>

      {!proposal && (
        <section className="focus-section">
          <h3>準備された資料</h3>
          <p className="small muted">
            作れるもの：{GENERATORS.filter((g) => g.available).map((g) => g.name).join('・')}。作れないもの：
            {GENERATORS.filter((g) => !g.available).map((g) => `${g.name}（${g.reason}）`).join('・')}
          </p>
          {concept.creativeLaunch ? (
            <p className="small">
              {formatDate(concept.creativeLaunch.preparedAt)}に作成（{concept.creativeLaunch.files.length}ファイル）。
              {concept.creativeLaunch.fingerprint === creativeFingerprint(concept) ? '今の内容と一致しています。' : 'その後に内容が変わりました（旧版）。必要なら作り直してください。'}
            </p>
          ) : (
            <p className="muted small">まだ作っていません。{form.notGenerated ?? ''}</p>
          )}
          {!!concept.sourceNoteIds.length && (
            <fieldset className="small plain-fieldset">
              <legend>原文を全文入れる記憶（既定では入れません。添付は入れません）</legend>
              {concept.sourceNoteIds.map((id) => world.notes.get(id)).filter((n): n is Note => !!n).map((n) => (
                <label key={n.id} className="check">
                  <input type="checkbox" checked={fullText.has(n.id)} onChange={(e) => setFullText(new Set(e.target.checked ? [...fullText, n.id] : [...fullText].filter((x) => x !== n.id)))} /> {noteTitle(n, world.attachments.get(n.id))}
                </label>
              ))}
            </fieldset>
          )}
          {!started && (
            <button type="button" onClick={() => void prepare()}>
              {concept.creativeLaunch ? '資料を作り直す' : '資料を作る'}
            </button>
          )}
        </section>
      )}

      {readiness.state === 'ready' && (
        <section className="focus-section go-section">
          <p className="small">押すと開始日時を記録し、資料をコピー・ダウンロードできるようにします。外部のアプリは起動しません。</p>
          <button type="button" className="go-button" onClick={() => void go()} autoFocus={startGo}>
            {form.goLabel}
          </button>
        </section>
      )}
      {started && (
        <section className="focus-section go-section">
          <h3>開始済み{concept.startedAt ? `・${formatDate(concept.startedAt)}` : ''}</h3>
          {concept.firstAction && <p className="first-step">最初の一歩：{concept.firstAction.text}</p>}
          {!files && (
            <button type="button" onClick={() => void build(concept, new Set(concept.creativeLaunch?.fullTextNoteIds ?? [])).then(setFiles)}>
              資料を開く
            </button>
          )}
          <label className="field">
            <span className="field-label">進めながら気づいたこと（記憶として残し、この構想に関連付けます）</span>
            <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          <button
            type="button"
            disabled={!note.trim()}
            onClick={() =>
              void repo.createNote({ body: note.trim() }).then(async (n) => {
                await save({ sourceNoteIds: [...concept.sourceNoteIds, n.id] });
                setNote('');
                notify('記憶として残し、この構想に関連付けました');
              })
            }
          >
            記憶として残す
          </button>
        </section>
      )}
      {files && <PackageView concept={concept} files={files} />}

      <section className="focus-section">
        <div className="row">
          <button type="button" onClick={() => void branch()}>
            <GitBranch size={14} /> 分岐を作る
          </button>
          <select
            value=""
            aria-label="AI で別の形式にする"
            disabled={!!aiBlocked(settings.ai) || transforming}
            title={aiBlocked(settings.ai) ?? undefined}
            onChange={(e) => {
              const target = e.target.value;
              if (!target) return;
              setTransforming(true);
              notify('AI が別の形式に作り直しています（数分かかります）。元の構想は変わりません。');
              transformConcept(repo, settings.ai, concept, target)
                .then((made) => made && notify(`「${made.name}」を提案として置きました`))
                .catch((err: unknown) => notify(err instanceof Error ? err.message : String(err), 'error'))
                .finally(() => setTransforming(false));
            }}
          >
            <option value="">{transforming ? 'AI が作り直し中…' : 'AI で別の形式にする…'}</option>
            {forms
              .filter((f) => f.id !== form.id && !f.archivedAt)
              .map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
          </select>
          <select value="" aria-label="形式を変えて分岐" onChange={(e) => e.target.value && void branch(e.target.value)}>
            <option value="">形式を変えて分岐…</option>
            {forms
              .filter((f) => f.id !== form.id && !f.archivedAt)
              .map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
          </select>
          {readiness.state === 'paused' ? (
            <button type="button" onClick={() => void save({ status: 'growing' })}>
              保留をやめる
            </button>
          ) : (
            !proposal &&
            !started && (
              <button type="button" onClick={() => void save({ status: 'paused' })}>
                保留にする
              </button>
            )
          )}
        </div>
        <ConceptTimeline concept={concept} />
        <History concept={concept} />
      </section>
    </div>
  );
}
