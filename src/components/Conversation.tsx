'use client';

import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import Luno from './Luno';
import Typewriter from './Typewriter';
import { reducer, initialState, STEPS, PROGRESS, validate, type Mood, type Answers, type StepId } from '@/lib/flow';
import { luno } from '@/lib/luno';
import { loadSoundPref, setSound, sfx } from '@/lib/sound';

const SUMMARY_ROWS: { key: keyof Answers; label: string; step: StepId }[] = [
  { key: 'name', label: 'Name', step: 'name' },
  { key: 'need', label: 'Looking for', step: 'need' },
  { key: 'details', label: 'Details', step: 'details' },
  { key: 'email', label: 'Email', step: 'email' },
];

const NUDGE_MS = 20000;

export default function Conversation() {
  const [state, dispatch] = useReducer(reducer, initialState);
  const step = STEPS[state.step];
  const [override, setOverride] = useState<string | null>(null); // error line
  const [showInput, setShowInput] = useState(false);
  const [skip, setSkip] = useState(0);
  const [value, setValue] = useState('');
  const [mood, setMoodState] = useState<Mood>('idle');
  const [sound, setSoundState] = useState(false);
  const [rm, setRm] = useState(false);
  const [echo, setEcho] = useState<{ text: string; id: number } | null>(null);
  const [nudge, setNudge] = useState(false);
  const [busy, setBusy] = useState(false);
  const [tickled, setTickled] = useState(false);

  const robotRef = useRef<HTMLDivElement>(null);
  const answerRef = useRef<HTMLDivElement>(null);
  const fieldRef = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const later = (fn: () => void, ms: number) => timers.current.push(setTimeout(fn, ms));

  const text = override ?? step.say(state.answers);

  const mood$ = useCallback((m: Mood) => {
    luno.mood = m;
    setMoodState(m);
  }, []);

  // Preferences.
  useEffect(() => {
    setSoundState(loadSoundPref());
    const mq = matchMedia('(prefers-reduced-motion: reduce)');
    const apply = () => {
      luno.reducedMotion = mq.matches;
      setRm(mq.matches);
    };
    apply();
    mq.addEventListener('change', apply);
    const t = timers.current;
    return () => {
      mq.removeEventListener('change', apply);
      t.forEach(clearTimeout);
    };
  }, []);

  // Too many pokes: a short in-character line.
  useEffect(() => {
    let t: ReturnType<typeof setTimeout>;
    luno.onTickled = () => {
      setTickled(true);
      clearTimeout(t);
      t = setTimeout(() => setTickled(false), 2600);
    };
    return () => {
      luno.onTickled = undefined;
      clearTimeout(t);
    };
  }, []);

  // Luno looks at the pointer (relative to its own centre).
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (document.activeElement === fieldRef.current) return;
      lookAt(e.clientX, e.clientY);
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    return () => window.removeEventListener('pointermove', onMove);
  }, []);

  function lookAt(x: number, y: number) {
    const r = robotRef.current?.getBoundingClientRect();
    if (!r) return;
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const clamp = (v: number) => Math.max(-1, Math.min(1, v));
    luno.look.x = clamp((x - cx) / (innerWidth * 0.5));
    luno.look.y = clamp((y - cy) / (innerHeight * 0.5));
  }

  function lookAtCaret() {
    const el = fieldRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    // shortcut: caret x estimated from text length; good enough for a glance, not pixel-exact.
    const x = Math.min(r.left + 18 + el.value.length * 8.5, r.right - 18);
    lookAt(x, r.top + r.height / 2);
  }

  // New line starts typing.
  useEffect(() => {
    setNudge(false);
    if (luno.mood !== 'happy' && luno.mood !== 'error') mood$('speaking');
  }, [text, mood$]);

  const onTyped = useCallback(() => {
    setShowInput(true);
    mood$(document.activeElement === fieldRef.current ? 'listening' : 'idle');
  }, [mood$]);

  // When the answer area appears: focus it (not on touch for text fields, to avoid popping the keyboard).
  useEffect(() => {
    if (!showInput) return;
    const fine = matchMedia('(pointer: fine)').matches;
    const target = fieldRef.current && fine ? fieldRef.current : answerRef.current?.querySelector<HTMLElement>('.primary, button');
    if (target && (fine || !fieldRef.current)) target.focus({ preventScroll: true });
  }, [showInput, state.step]);

  // Gentle nudge after a long pause.
  useEffect(() => {
    if (!showInput || state.step === 'done') return;
    const t = setTimeout(() => {
      setNudge(true);
      luno.sleepy = true;
    }, NUDGE_MS);
    const reset = () => {
      clearTimeout(t);
      setNudge(false);
      luno.sleepy = false;
    };
    window.addEventListener('keydown', reset, { once: true });
    window.addEventListener('pointerdown', reset, { once: true });
    return () => {
      clearTimeout(t);
      luno.sleepy = false;
      window.removeEventListener('keydown', reset);
      window.removeEventListener('pointerdown', reset);
    };
  }, [showInput, state.step, value]);

  // Enter / Escape skip the typing.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!showInput && (e.key === 'Enter' || e.key === 'Escape')) setSkip((s) => s + 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showInput]);

  function submit(raw: string, label = raw) {
    if (busy) return;
    const err = validate(step.input, raw);
    if (err) {
      sfx.bonk();
      mood$('error');
      setOverride(err);
      later(() => luno.mood === 'error' && mood$('listening'), 700);
      return;
    }
    sfx.select();
    setBusy(true);
    setShowInput(false);
    setOverride(null);
    mood$('thinking');
    if (label && step.input.kind !== 'summary' && raw !== 'restart') setEcho({ text: label, id: Date.now() });
    later(
      () => {
        dispatch(raw === 'restart' ? { type: 'restart' } : { type: 'answer', value: raw });
        setValue('');
        setBusy(false);
        sfx.pop();
        mood$('happy');
        // A wink right after learning the visitor's name.
        if (step.input.kind === 'text' && !state.editing) luno.winkAt = Date.now();
        later(() => luno.mood === 'happy' && mood$('speaking'), 900);
      },
      rm ? 120 : 600,
    );
  }

  function edit(to: StepId) {
    setShowInput(false);
    setEcho(null);
    dispatch({ type: 'edit', step: to });
    const prev = to === 'need' ? '' : state.answers[to as keyof Answers] ?? '';
    setValue(prev);
  }

  function toggleSound() {
    const on = !sound;
    setSound(on);
    setSoundState(on);
    if (on) sfx.pop();
  }

  const input = step.input;
  const progress = PROGRESS.indexOf(state.step === 'done' ? 'summary' : state.step);

  return (
    <div className="page">
      <header className="top">
        <div className="brand">
          <span className="brand-name">Luno</span>
          <span className="brand-sub">Senya&apos;s assistant</span>
        </div>
        <button className="sound" type="button" onClick={toggleSound} aria-pressed={sound}>
          <span className="sr-only">Sound</span>
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
            <path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor" />
            {sound ? (
              <path d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" stroke="currentColor" strokeWidth="1.8" fill="none" strokeLinecap="round" />
            ) : (
              <path d="M16.5 9.5l5 5m0-5l-5 5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
            )}
          </svg>
          <span className="sound-label" aria-hidden="true">{sound ? 'On' : 'Off'}</span>
        </button>
      </header>

      <main className="stage">
        <div className="robot" ref={robotRef}>
          <Luno mood={mood} />
        </div>

        <section className="chat" aria-label="Conversation with Luno">
          <ol className="progress" aria-label={progress >= 0 ? `Step ${progress + 1} of ${PROGRESS.length}` : 'Intro'}>
            {PROGRESS.map((id, i) => (
              <li key={id} data-on={i <= progress} data-current={i === progress} />
            ))}
          </ol>

          <div className="echo" aria-hidden="true">
            {echo && (
              <span key={echo.id} className="echo-text">
                {echo.text}
              </span>
            )}
          </div>

          <div className="say" onClick={() => setSkip((s) => s + 1)}>
            <Typewriter key={`${state.step}:${text}`} text={text} instant={rm} skip={skip} onDone={onTyped} />
            <p className="sr-only" aria-live="polite">{text}</p>
          </div>

          <p className="nudge" data-show={nudge || tickled} aria-live="polite">
            {tickled ? 'Hey, that tickles! I\u2019m dizzy now.' : nudge ? 'Zzz\u2026 oh! Still there? No rush.' : ''}
          </p>

          <div className="answer" ref={answerRef} data-show={showInput} inert={!showInput}>
            {input.kind === 'chips' && (
              <div className="chips" role="group" aria-label="Choose an answer">
                {input.options.map((o) => (
                  <button
                    key={o.value}
                    type="button"
                    className="chip"
                    onClick={() => submit(o.value, o.label)}
                    onPointerEnter={(e) => {
                      if (luno.mood === 'idle') mood$('listening');
                      const r = e.currentTarget.getBoundingClientRect();
                      lookAt(r.left + r.width / 2, r.top + r.height / 2);
                    }}
                    onPointerLeave={() => luno.mood === 'listening' && mood$('idle')}
                  >
                    {o.label}
                  </button>
                ))}
              </div>
            )}

            {(input.kind === 'text' || input.kind === 'email' || input.kind === 'textarea') && (
              <form
                className="field"
                noValidate
                onSubmit={(e) => {
                  e.preventDefault();
                  submit(value);
                }}
              >
                <label className="sr-only" htmlFor="answer">{text}</label>
                {input.kind === 'textarea' ? (
                  <textarea
                    id="answer"
                    ref={fieldRef}
                    rows={3}
                    maxLength={2000}
                    placeholder={input.placeholder}
                    value={value}
                    onChange={(e) => {
                      setValue(e.target.value);
                      luno.keystrokes++;
                      lookAtCaret();
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        submit(value);
                      }
                    }}
                    onFocus={() => { mood$('listening'); lookAtCaret(); }}
                    onBlur={() => luno.mood === 'listening' && mood$('idle')}
                  />
                ) : (
                  <input
                    id="answer"
                    ref={fieldRef}
                    type={input.kind === 'email' ? 'email' : 'text'}
                    inputMode={input.kind === 'email' ? 'email' : 'text'}
                    autoComplete={input.kind === 'email' ? 'email' : 'given-name'}
                    enterKeyHint="send"
                    maxLength={input.kind === 'email' ? 254 : 80}
                    placeholder={input.placeholder}
                    value={value}
                    onChange={(e) => {
                      setValue(e.target.value);
                      luno.keystrokes++;
                      lookAtCaret();
                    }}
                    onFocus={() => { mood$('listening'); lookAtCaret(); }}
                    onBlur={() => luno.mood === 'listening' && mood$('idle')}
                  />
                )}
                <div className="field-actions">
                  {input.optional && (
                    <button type="button" className="ghost-btn" onClick={() => submit('', 'Skipped')}>
                      Skip
                    </button>
                  )}
                  <button type="submit" className="send" aria-label="Send answer">
                    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                      <path d="M5 12h13M13 6l6 6-6 6" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </button>
                </div>
              </form>
            )}

            {input.kind === 'summary' && (
              <div className="summary">
                <dl>
                  {SUMMARY_ROWS.map((r) => (
                    <div className="row" key={r.key}>
                      <dt>{r.label}</dt>
                      <dd>{state.answers[r.key] || <span className="muted">—</span>}</dd>
                      <button type="button" className="ghost-btn" onClick={() => edit(r.step)} aria-label={`Change ${r.label}`}>
                        Change
                      </button>
                    </div>
                  ))}
                </dl>
                <button type="button" className="primary" onClick={() => submit('send')}>
                  Send to Senya
                </button>
              </div>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
