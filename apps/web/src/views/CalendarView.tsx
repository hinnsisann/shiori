import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { density, formatDate, groupByDay, monthGrid, noteDay, noteTitle } from '@shiori/core';
import type { Note } from '@shiori/core';
import { useNotify, useSettings } from '../app/context';
import { aiBlocked } from '../ai/creative';
import { periodThemes, type PeriodTheme } from '../ai/period';
import { useOcean } from '../ocean/actions';
import { FocusNote } from '../ocean/FocusNote';

export type CalendarTarget = { day: string; noteId?: string } | null;
type Mode = 'day' | 'month' | 'year' | 'all';

const WEEKDAYS = ['月', '火', '水', '木', '金', '土', '日'];
const pad = (n: number) => String(n).padStart(2, '0');
const todayKey = () => noteDay({ createdAt: new Date().toISOString(), createdTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone });
const shiftDay = (day: string, by: number) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + by);
  return d.toISOString().slice(0, 10);
};
const LIST_STEP = 30;

/**
 * SPEC_CALENDAR: time as a way back to notes. Days, months and years show only how much was
 * written; choosing one lists those notes, and a note opens as itself for reading and editing.
 * Nothing is entered here, and nothing about the past is filled in.
 */
export function CalendarView({ target, onTarget }: { target: CalendarTarget; onTarget(t: CalendarTarget): void }) {
  const notify = useNotify();
  const settings = useSettings();
  const { world, jumpTo } = useOcean();
  const [mode, setMode] = useState<Mode>('month');
  const [cursor, setCursor] = useState(target?.day ?? todayKey());
  const [period, setPeriod] = useState<{ from: string; to: string; label: string } | null>(target ? { from: target.day, to: target.day, label: target.day } : null);
  const [open, setOpen] = useState<string | null>(target?.noteId ?? null);
  const [shown, setShown] = useState(LIST_STEP);
  const [themes, setThemes] = useState<{ key: string; themes: PeriodTheme[]; read: number } | null>(null);
  const [asking, setAsking] = useState(false);
  const days = useMemo(() => groupByDay([...world.notes.values()]), [world.notes]);
  const today = todayKey();
  const [year, month] = cursor.split('-').map(Number);

  // A request from elsewhere ("this note's day") is taken once at opening, then the view is the person's.
  useEffect(() => {
    if (target) onTarget(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const count = (from: string, to: string) => [...days.entries()].filter(([d]) => d >= from && d <= to).reduce((s, [, ns]) => s + ns.length, 0);
  const choose = (from: string, to: string, label: string) => {
    setPeriod({ from, to, label });
    setOpen(null);
    setShown(LIST_STEP);
  };
  const listed = period ? [...days.entries()].filter(([d]) => d >= period.from && d <= period.to) : [];
  const listedNotes = listed.flatMap(([, ns]) => ns);
  const step = (by: number) => {
    if (mode === 'day') {
      const d = shiftDay(cursor, by);
      setCursor(d);
      choose(d, d, d);
    } else if (mode === 'month') {
      const d = new Date(Date.UTC(year, month - 1 + by, 1));
      setCursor(`${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-01`);
    } else if (mode === 'year') setCursor(`${year + by}-${pad(month)}-01`);
  };
  const ask = async () => {
    if (!period) return;
    setAsking(true);
    try {
      const result = await periodThemes(settings.ai, listedNotes);
      setThemes({ key: `${period.from}~${period.to}`, ...result });
      if (!result.themes.length) notify('根拠を示せるまとまりは見つかりませんでした');
    } catch (e) {
      notify(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setAsking(false);
    }
  };
  const openNote = open ? world.notes.get(open) : undefined;
  const heading = mode === 'day' ? cursor : mode === 'month' ? `${year}年${month}月` : mode === 'year' ? `${year}年` : 'すべての記録';
  const blocked = aiBlocked(settings.ai);

  return (
    <section className="view-pane calendar" aria-label="カレンダー">
      <header className="view-head">
        <h2>カレンダー</h2>
        <p className="muted small">いつ何を書いたかから記憶をたどる場所です。予定は書き込みません。記録した日時は自動で並びます。</p>
      </header>
      <div className="cal-bar">
        <div className="choices" role="radiogroup" aria-label="時間の単位">
          {(
            [
              ['day', '日'],
              ['month', '月'],
              ['year', '年'],
              ['all', '全期間'],
            ] as const
          ).map(([m, name]) => (
            <button key={m} type="button" role="radio" aria-checked={mode === m} className={mode === m ? 'chosen' : ''} onClick={() => (setMode(m), m === 'day' && choose(cursor, cursor, cursor))}>
              {name}
            </button>
          ))}
        </div>
        {mode !== 'all' && (
          <>
            <button type="button" className="icon-button" onClick={() => step(-1)} aria-label="前へ">
              <ChevronLeft size={16} />
            </button>
            <strong className="cal-heading">{heading}</strong>
            <button type="button" className="icon-button" onClick={() => step(1)} aria-label="次へ">
              <ChevronRight size={16} />
            </button>
            <button type="button" className="link small" onClick={() => (setCursor(today), choose(today, today, today))}>
              今日
            </button>
          </>
        )}
        {mode === 'month' && (
          <button type="button" className="link small" onClick={() => choose(`${year}-${pad(month)}-01`, `${year}-${pad(month)}-31`, heading)}>
            この月の記録をすべて（{count(`${year}-${pad(month)}-01`, `${year}-${pad(month)}-31`)}）
          </button>
        )}
        {mode === 'year' && (
          <button type="button" className="link small" onClick={() => choose(`${year}-01-01`, `${year}-12-31`, heading)}>
            この年の記録をすべて（{count(`${year}-01-01`, `${year}-12-31`)}）
          </button>
        )}
      </div>

      <div className="cal-body">
        <div className="cal-main">
          {mode === 'month' && <Month year={year} month={month} days={days} today={today} selected={period?.from === period?.to ? period?.from : undefined} onDay={(d) => choose(d, d, d)} />}
          {mode === 'day' && <p className="muted small">右に、この日の記録が書いた順に並びます。</p>}
          {mode === 'year' && (
            <div className="cal-year">
              {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                <div key={m} className="cal-mini">
                  <button type="button" className="link" onClick={() => (setMode('month'), setCursor(`${year}-${pad(m)}-01`))}>
                    {m}月
                  </button>
                  <span className="muted small"> {count(`${year}-${pad(m)}-01`, `${year}-${pad(m)}-31`)}件</span>
                  <Month year={year} month={m} days={days} today={today} compact onDay={(d) => (setMode('month'), setCursor(d), choose(d, d, d))} />
                </div>
              ))}
            </div>
          )}
          {mode === 'all' && <AllTime days={days} onMonth={(y, m) => (setMode('month'), setCursor(`${y}-${pad(m)}-01`))} />}
        </div>

        <aside className="cal-side" aria-label="選んだ期間の記録">
          {openNote ? (
            <div>
              <div className="row">
                <button type="button" className="link small" onClick={() => setOpen(null)}>
                  ← 一覧へ
                </button>
                <button type="button" className="small" onClick={() => jumpTo(`memory:${openNote.id}`)}>
                  思考空間で見る
                </button>
              </div>
              <FocusNote key={openNote.id} note={openNote} onClose={() => setOpen(null)} />
            </div>
          ) : period ? (
            <>
              <h3>
                {period.label}（{listedNotes.length}件）
              </h3>
              {!listedNotes.length && <p className="muted small">この期間には記録がありません。</p>}
              {listed.length > 1 && listedNotes.length > 1 && (
                <div className="cal-ai">
                  <button type="button" className="small" disabled={!!blocked || asking} title={blocked ?? undefined} onClick={() => void ask()}>
                    {asking ? 'AI が読んでいます…' : 'この期間のまとまりを AI に聞く'}
                  </button>
                  {themes?.key === `${period.from}~${period.to}` && (
                    <div className="cal-themes">
                      <p className="muted small">AI の見立て（推測です）。新しい順に {themes.read} 件を読みました。根拠の記憶を確かめてください。</p>
                      {themes.themes.map((t, i) => (
                        <div key={i} className="cal-theme">
                          <strong>{t.label}</strong>
                          {t.explanation && <p className="small">{t.explanation}</p>}
                          <ul className="plain small">
                            {t.notes.map((n, k) => (
                              <li key={k}>
                                <button type="button" className="link" onClick={() => setOpen(n.id)}>
                                  「{n.quote}」
                                </button>
                              </li>
                            ))}
                          </ul>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
              <ol className="plain cal-list">
                {listedNotes.slice(0, shown).map((n) => (
                  <NoteRow key={n.id} note={n} showDay={period.from !== period.to} onOpen={() => setOpen(n.id)} />
                ))}
              </ol>
              {listedNotes.length > shown && (
                <button type="button" className="link small" onClick={() => setShown(shown + LIST_STEP)}>
                  さらに表示（残り {listedNotes.length - shown} 件）
                </button>
              )}
            </>
          ) : (
            <p className="muted small">日付や月を選ぶと、その時期に書いた記憶がここに並びます。</p>
          )}
        </aside>
      </div>
    </section>
  );
}

function NoteRow({ note, showDay, onOpen }: { note: Note; showDay: boolean; onOpen(): void }) {
  const { world } = useOcean();
  const files = world.attachments.get(note.id) ?? [];
  const title = noteTitle(note, files);
  const rest = note.body.split('\n').slice(1).join(' ').trim();
  return (
    <li>
      <button type="button" className="cal-note" onClick={onOpen}>
        <span className="cal-time">{showDay ? formatDate(note.createdAt) : formatDate(note.createdAt).slice(11)}</span>
        <strong>{title}</strong>
        {rest && <span className="studio-line">{rest.slice(0, 60)}</span>}
        <span className="studio-meta">{[files.length ? `添付 ${files.length}` : '', world.bookmarks.has(note.id) ? '栞' : '', note.demo ? 'デモ' : ''].filter(Boolean).join('・')}</span>
      </button>
    </li>
  );
}

function Month({ year, month, days, today, selected, compact, onDay }: { year: number; month: number; days: Map<string, Note[]>; today: string; selected?: string; compact?: boolean; onDay(day: string): void }) {
  return (
    <table className={`cal-month${compact ? ' compact' : ''}`}>
      {!compact && (
        <thead>
          <tr>
            {WEEKDAYS.map((w) => (
              <th key={w} scope="col">
                {w}
              </th>
            ))}
          </tr>
        </thead>
      )}
      <tbody>
        {monthGrid(year, month).map((week, i) => (
          <tr key={i}>
            {week.map((day, k) => {
              if (!day) return <td key={k} />;
              const n = days.get(day)?.length ?? 0;
              const marks = density(n);
              return (
                <td key={k}>
                  <button
                    type="button"
                    className={`cal-day${day === selected ? ' selected' : ''}${day === today ? ' today' : ''}`}
                    onClick={() => onDay(day)}
                    aria-label={`${day}${day === today ? '（今日）' : ''}：記録 ${n} 件`}
                    aria-pressed={day === selected}
                  >
                    {!compact && <span className="cal-date">{Number(day.slice(8))}</span>}
                    <span className={`cal-marks m${marks}`} aria-hidden="true">
                      {Array.from({ length: marks }, (_, j) => (
                        <i key={j} />
                      ))}
                    </span>
                    {!compact && n > 0 && <span className="cal-count">{n}</span>}
                  </button>
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** 4-3: every year at a glance, a month's amount as a bar of its own length. */
function AllTime({ days, onMonth }: { days: Map<string, Note[]>; onMonth(y: number, m: number): void }) {
  const months = new Map<string, number>();
  for (const [d, ns] of days) months.set(d.slice(0, 7), (months.get(d.slice(0, 7)) ?? 0) + ns.length);
  const years = [...new Set([...months.keys()].map((k) => Number(k.slice(0, 4))))].sort();
  const most = Math.max(1, ...months.values());
  if (!years.length) return <p className="muted small">まだ記録がありません。</p>;
  return (
    <table className="cal-all">
      <tbody>
        {years.map((y) => (
          <tr key={y}>
            <th scope="row">{y}</th>
            {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => {
              const n = months.get(`${y}-${pad(m)}`) ?? 0;
              return (
                <td key={m}>
                  <button type="button" className="cal-bar-cell" onClick={() => onMonth(y, m)} aria-label={`${y}年${m}月：記録 ${n} 件`} disabled={!n}>
                    <span style={{ height: `${Math.round((n / most) * 100)}%` }} />
                    <em>{m}</em>
                  </button>
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
