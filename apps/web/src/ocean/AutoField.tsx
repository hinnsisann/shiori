import { useEffect, useRef, useState } from 'react';

const SAVE_MS = 400;

/**
 * A field that stores what is typed after a short pause, on leaving it and when it is taken off
 * the screen, so closing a panel with a key never loses the last words.
 */
export function AutoField({ value, onSave, rows, ...rest }: { value: string; onSave(text: string): void; rows?: number; className?: string; placeholder?: string; 'aria-label': string; autoFocus?: boolean }) {
  const [text, setText] = useState(value);
  const latest = useRef(value);
  const stored = useRef(value);
  const timer = useRef(0);
  const save = useRef(onSave);
  save.current = onSave;

  const flush = useRef(() => {
    clearTimeout(timer.current);
    if (latest.current === stored.current) return;
    stored.current = latest.current;
    save.current(latest.current);
  }).current;
  useEffect(() => flush, [flush]);

  // A change from elsewhere is shown unless something here is still waiting to be stored.
  useEffect(() => {
    if (latest.current !== stored.current || value === stored.current) return;
    latest.current = stored.current = value;
    setText(value);
  }, [value]);

  const props = {
    ...rest,
    value: text,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      latest.current = e.target.value;
      setText(e.target.value);
      clearTimeout(timer.current);
      timer.current = window.setTimeout(flush, SAVE_MS);
    },
    onBlur: flush,
  };
  return rows ? <textarea rows={rows} {...props} /> : <input {...props} />;
}
