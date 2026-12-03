'use client';

import { useEffect, useRef, useState } from 'react';
import { sfx } from '@/lib/sound';

type Props = { text: string; instant: boolean; skip: number; onDone: () => void };

// The full line is always rendered; unrevealed letters are just invisible, so the
// block has its final height from the first frame (no layout shift while typing).
export default function Typewriter({ text, instant, skip, onDone }: Props) {
  const [n, setN] = useState(instant ? text.length : 0);
  const done = useRef(onDone);
  done.current = onDone;
  const skipAt = useRef(skip);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const finished = useRef(false);
  useEffect(() => {
    if (finished.current) return; // e.g. animation un-paused after the line was shown: don't retype
    if (instant) {
      finished.current = true;
      setN(text.length);
      done.current();
      return;
    }
    setN(0);
    let i = 0;
    const step = () => {
      i++;
      setN(i);
      if (/\S/.test(text[i - 1])) sfx.tick(); // rate-limited inside
      if (i >= text.length) {
        finished.current = true;
        return done.current();
      }
      const ch = text[i - 1];
      timer.current = setTimeout(step, /[.?!]/.test(ch) ? 120 : /[,:;]/.test(ch) ? 60 : 14 + Math.random() * 8);
    };
    timer.current = setTimeout(step, 260);
    return () => clearTimeout(timer.current);
  }, [text, instant]);

  // Skip request (click / Enter / Esc) shows the rest at once.
  useEffect(() => {
    if (skip === skipAt.current) return;
    skipAt.current = skip;
    if (n < text.length) {
      clearTimeout(timer.current);
      finished.current = true;
      setN(text.length);
      done.current();
    }
  }, [skip, n, text.length]);

  return (
    <p className="line" aria-hidden="true">
      <span>{text.slice(0, n)}</span>
      <span className="ghost">{text.slice(n)}</span>
    </p>
  );
}
