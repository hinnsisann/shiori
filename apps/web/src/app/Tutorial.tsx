import { useEffect, useLayoutEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useRepo } from './context';

export interface TutorialStep {
  title: string;
  text: string;
  /** The real control this step points at; none for a step that only explains. */
  target?: string;
  /** The step moves on by itself once this happens (here: a note was saved). */
  until?: 'note';
}

/** SPEC_EASE 02, PC: seven short steps on the real screen. */
export const PC_STEPS: TutorialStep[] = [
  { title: 'ShiOri へようこそ', text: '思いついたことを記録し、つなげ、育てるための場所です。整理はしなくてかまいません。' },
  { title: 'メモを書く', text: '左下の「＋」を押して、何か一行書いてみてください。Ctrl+Enter か「残す」で保存されます。', target: '.new-memo', until: 'note' },
  { title: 'メモを探す', text: '左の「探す」で、書いたことを探せます。「カレンダー」からは、いつ書いたかでたどれます。', target: '.view-tabs [aria-label="探す"]' },
  { title: '思考空間', text: 'メモは付箋として空間に置かれ、つながりは線で見えます。線の形がつながりの種類、薄い点線は AI の候補です。ドラッグで動かし、ホイールで寄ったり引いたりできます。', target: '.view-tabs button:nth-child(1)' },
  { title: '構想スタジオ', text: '複数のメモを材料に、新しい構想や作品を育てます。AI がなくても使えます。', target: '.view-tabs button:nth-child(2)' },
  { title: 'スマートフォンと接続', text: 'このアイコンで QR を出し、スマートフォンの ShiOri で読み取るだけで同期します。', target: '.connect-icon' },
];

/** SPEC_EASE 02 / SPEC_REDESIGN 3.4, phone: writing first, then the places in the bottom bar. */
export const PHONE_STEPS: TutorialStep[] = [
  { title: 'ShiOri へようこそ', text: '思いついたことを、すぐに残す場所です。分類はいりません。' },
  { title: 'メモを書く', text: 'ここに書いて、下の「保存」を押してください。', target: '.m-text', until: 'note' },
  { title: '空間', text: '書いたメモは思考空間に置かれ、つながりが線で見えます。指で動かし、二本指で拡大縮小。長押ししてから動かすとメモの位置が変わります。', target: '.m-tabs a[href="#/space"]' },
  { title: '時間と構想', text: '「時間」ではいつ書いたかからたどり、「構想」では記憶を組み合わせて形にします。', target: '.m-tabs a[href="#/calendar"]' },
  { title: 'メモを探す', text: '「探す」で、残したメモを探して読めます。', target: '.m-tabs a[href="#/list"]' },
  { title: 'PCと接続', text: 'このアイコンから PC の QR を読み取ると、PC と同期します。', target: '[aria-label^="PCと接続"]' },
];

interface Progress {
  step: number;
  done: boolean;
}

/** Opens the guide again from the beginning (settings). */
export async function restartTutorial(repo: ReturnType<typeof useRepo>) {
  await repo.setMeta('tutorial', { step: 0, done: false } satisfies Progress);
}

/**
 * A guide laid over the real screen: the control in question is outlined and stays usable, and
 * a short note sits beside it. It can be skipped at any time, remembers where it was, and once
 * finished does not come back unless asked for.
 */
export function Tutorial({ steps }: { steps: TutorialStep[] }) {
  const repo = useRepo();
  const progress = useLiveQuery(() => repo.getMeta<Progress>('tutorial'), [repo]);
  const notes = useLiveQuery(() => repo.db.notes.count(), [repo]);
  const [startCount, setStartCount] = useState<number | null>(null);
  const [rect, setRect] = useState<DOMRect | null>(null);
  // Shown on first use only: someone who already has notes and never saw it is not interrupted.
  const fresh = progress === undefined && notes !== undefined && notes < 5;
  const state: Progress | null = progress ?? (fresh ? { step: 0, done: false } : null);
  const step = state && !state.done ? steps[Math.min(state.step, steps.length - 1)] : null;

  const go = (next: number) => void repo.setMeta('tutorial', { step: next, done: next >= steps.length } satisfies Progress);

  useEffect(() => {
    if (step?.until === 'note' && notes !== undefined) setStartCount((c) => c ?? notes);
    else setStartCount(null);
  }, [step, notes]);
  // 実際の操作と連動: saving a note finishes the "write" step.
  useEffect(() => {
    if (step?.until === 'note' && startCount !== null && notes !== undefined && notes > startCount) go(state!.step + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notes, startCount]);

  useLayoutEffect(() => {
    if (!step?.target) return setRect(null);
    const find = () => setRect(document.querySelector(step.target!)?.getBoundingClientRect() ?? null);
    find();
    const timer = setInterval(find, 500);
    window.addEventListener('resize', find);
    return () => {
      clearInterval(timer);
      window.removeEventListener('resize', find);
    };
  }, [step]);

  if (!step || !state) return null;
  const i = Math.min(state.step, steps.length - 1);
  const below = !rect || rect.top < window.innerHeight / 2;
  // A target that fills much of the screen (the phone's writing area) gets the note at the top,
  // so the note never covers the control the person needs next.
  const large = !!rect && rect.height > window.innerHeight * 0.4;
  const style: React.CSSProperties = large
    ? { left: 12, right: 12, top: 8, width: 'auto' }
    : rect
    ? { left: Math.max(12, Math.min(window.innerWidth - 332, rect.left + rect.width / 2 - 160)), ...(below ? { top: rect.bottom + 14 } : { bottom: window.innerHeight - rect.top + 14 }) }
    : { left: '50%', top: '30%', transform: 'translateX(-50%)' };
  return (
    <>
      {rect && <div className="tour-ring" aria-hidden="true" style={{ left: rect.left - 6, top: rect.top - 6, width: rect.width + 12, height: rect.height + 12 }} />}
      <div className="tour ui" role="dialog" aria-label={`使い方の案内 ${i + 1}/${steps.length}：${step.title}`} style={style}>
        <p className="tour-count muted small">
          {i + 1} / {steps.length}
        </p>
        <h3>{step.title}</h3>
        <p>{step.text}</p>
        {step.until === 'note' && <p className="muted small">書いて保存すると、自動で次に進みます。</p>}
        <div className="row">
          {i > 0 && (
            <button type="button" onClick={() => go(i - 1)}>
              戻る
            </button>
          )}
          <button type="button" className="primary" onClick={() => go(i + 1)}>
            {i + 1 === steps.length ? '終わる' : '次へ'}
          </button>
          <button type="button" className="link small" onClick={() => go(steps.length)}>
            スキップ
          </button>
          {i > 0 && (
            <button type="button" className="link small" onClick={() => go(0)}>
              最初から
            </button>
          )}
        </div>
      </div>
    </>
  );
}
