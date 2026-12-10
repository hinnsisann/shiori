import { strToU8, zipSync } from 'fflate';
import { formatDate, noteTitle } from './text';
import { CONCEPT_SECTIONS, CONCEPT_STATUSES } from './types';
import type { Attachment, Concept, ConceptSectionKey, Note, Relation, Workspace, WorkspaceNode } from './types';

export interface ConceptExportInput {
  concept: Concept;
  notes: Note[];
  attachmentsByNote: Map<string, Attachment[]>;
  relations: Relation[];
  workspace: Workspace | null;
  /** Manually added source cards (URL / paper / news) from the source workspace. */
  sources: WorkspaceNode[];
  exportedAt: Date;
}

export interface ExportFile {
  name: string;
  content: string;
}

const EMPTY = '（未記入）';
const label = (key: ConceptSectionKey) => CONCEPT_SECTIONS.find(([k]) => k === key)![1];

function section(concept: Concept, key: ConceptSectionKey, level = 2): string {
  const text = concept.sections[key]?.trim();
  return `${'#'.repeat(level)} ${label(key)}\n\n${text || EMPTY}\n`;
}

/**
 * CON-03: only what the user wrote and the original notes are exported.
 * Missing sections are marked as unwritten instead of being filled in.
 */
export function buildConceptFiles(input: ConceptExportInput): ExportFile[] {
  const { concept, notes, attachmentsByNote, relations, workspace, sources, exportedAt } = input;
  const status = CONCEPT_STATUSES.find(([k]) => k === concept.status)![1];
  const stamp = formatDate(exportedAt.toISOString());
  const title = (n: Note) => noteTitle(n, attachmentsByNote.get(n.id));
  const sourceLines = sources.map((s) => `- ${s.text || '（題名なし）'}${s.url ? ` — ${s.url}` : ''}（${s.sourceType ?? 'other'}、手動追加）`);

  const readme = `# ${concept.name}

${concept.summary.trim() || EMPTY}

- 状態: ${status}
- 出力日時: ${stamp}
- 出典メモ: ${notes.length}件${workspace ? `\n- 出典作業場: ${workspace.name}` : ''}

この資料はShiOriで人間が編集した構想から出力しました。AIによる分析・調査結果は含みません。

## ファイル

- PROJECT_BRIEF.md — 目的・背景・課題・利用者・提供価値
- REQUIREMENTS.md — 要件・実現方法・制約
- IDEAS.md — 出典となった原文メモ
- SOURCES.md — 出典と参考資料
- OPEN_QUESTIONS.md — 未確定事項とリスク
- NEXT_STEPS.md — 最小実現案と次の行動
- AGENTS.md — 作業を引き継ぐエージェント・協力者向けの注意
- memory-context.json — 上記の機械可読版
`;

  const brief = `# ${concept.name} — 概要\n\n${(['purpose', 'background', 'problem', 'audience', 'value'] as const).map((k) => section(concept, k)).join('\n')}`;
  const requirements = `# ${concept.name} — 要件\n\n${(['requirements', 'approach', 'constraints'] as const).map((k) => section(concept, k)).join('\n')}`;

  const ideas = `# ${concept.name} — 出典メモ（原文）\n\n${
    notes.length
      ? notes
          .map((n) => {
            const files = attachmentsByNote.get(n.id) ?? [];
            return `## ${title(n)}\n\n作成: ${formatDate(n.createdAt)}（${n.createdTimeZone}）${n.demo ? '　※デモデータ' : ''}\n\n${n.body.trim() || '（本文なし）'}\n${
              files.length ? `\n添付: ${files.map((f) => f.name).join('、')}\n` : ''
            }`;
          })
          .join('\n')
      : EMPTY + '\n'
  }`;

  const sourcesMd = `# ${concept.name} — 出典

## 出典メモ

${notes.map((n) => `- ${title(n)}（${formatDate(n.createdAt, false)}、id: ${n.id}）`).join('\n') || EMPTY}

## 手動で追加された外部資料

${sourceLines.join('\n') || EMPTY}

${section(concept, 'references')}`;

  const open = `# ${concept.name} — 未確定事項\n\n${section(concept, 'openQuestions')}\n${section(concept, 'risks')}`;
  const next = `# ${concept.name} — 次の一歩\n\n${section(concept, 'mvp')}\n${section(concept, 'nextActions')}`;

  const agents = `# AGENTS.md

この資料を読んで作業する人・エージェントへ:

- PROJECT_BRIEF.md と REQUIREMENTS.md を一次情報として扱ってください。
- 「${EMPTY}」の項目は決まっていません。推測で埋めず、OPEN_QUESTIONS.md に従って確認してください。
- IDEAS.md の原文は発想の記録であり、確定した仕様ではありません。
- SOURCES.md に無い論文・資料・データを実在するものとして引用しないでください。
- この資料はShiOriからの出力で、外部への送信・実行は行われていません。
`;

  const context = {
    format: 'shiori-concept-context',
    version: 1,
    exportedAt: exportedAt.toISOString(),
    concept: {
      id: concept.id,
      name: concept.name,
      summary: concept.summary,
      status: concept.status,
      parentConceptId: concept.parentConceptId,
      sections: concept.sections,
    },
    workspace: workspace ? { id: workspace.id, name: workspace.name } : null,
    notes: notes.map((n) => ({
      id: n.id,
      title: title(n),
      body: n.body,
      createdAt: n.createdAt,
      createdTimeZone: n.createdTimeZone,
      demo: n.demo,
      attachments: (attachmentsByNote.get(n.id) ?? []).map((a) => ({ name: a.name, mime: a.mime, size: a.size, sha256: a.sha256 })),
    })),
    relations: relations.map((r) => ({
      sourceNoteId: r.sourceNoteId,
      targetNoteId: r.targetNoteId,
      type: r.type,
      origin: r.origin,
      reason: r.reason,
    })),
    sources: sources.map((s) => ({ title: s.text, url: s.url, sourceType: s.sourceType, addedBy: 'human' })),
  };

  return [
    { name: 'README.md', content: readme },
    { name: 'PROJECT_BRIEF.md', content: brief },
    { name: 'REQUIREMENTS.md', content: requirements },
    { name: 'IDEAS.md', content: ideas },
    { name: 'SOURCES.md', content: sourcesMd },
    { name: 'OPEN_QUESTIONS.md', content: open },
    { name: 'NEXT_STEPS.md', content: next },
    { name: 'AGENTS.md', content: agents },
    { name: 'memory-context.json', content: JSON.stringify(context, null, 2) + '\n' },
  ];
}

export function zipFiles(files: ExportFile[], folder: string): Uint8Array {
  return zipSync(Object.fromEntries(files.map((f) => [`${folder}/${f.name}`, strToU8(f.content)])));
}

export function combineMarkdown(files: ExportFile[]): string {
  return files.map((f) => `<!-- ${f.name} -->\n\n${f.name.endsWith('.json') ? '```json\n' + f.content + '```\n' : f.content}`).join('\n---\n\n');
}
