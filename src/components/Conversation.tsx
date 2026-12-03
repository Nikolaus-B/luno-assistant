'use client';

import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import Luno from './Luno';
import Typewriter from './Typewriter';
import {
  reducer,
  initialState,
  STEPS,
  PROGRESS,
  validate,
  returnReaction,
  idleAfter,
  NUDGE_MS,
  SLEEP_MS,
  type Mood,
  type Answers,
  type StepId,
  type Idle,
} from '@/lib/flow';
import { luno } from '@/lib/luno';
import { loadSoundPref, setSound, soundAudible, sfx } from '@/lib/sound';

const SUMMARY_ROWS: { key: keyof Answers; label: string; step: StepId }[] = [
  { key: 'name', label: 'Name', step: 'name' },
  { key: 'need', label: 'Looking for', step: 'need' },
  { key: 'details', label: 'Details', step: 'details' },
  { key: 'email', label: 'Email', step: 'email' },
];

const NAME_KEY = 'luno:name'; // only in this visitor's browser
const MOTION_KEY = 'luno:motion';

/** Short field labels: the question itself is already announced by the live region. */
const FIELD_LABEL: Partial<Record<keyof Answers, string>> = { name: 'Your name', details: 'Details for Senya', email: 'Your email' };

const store = {
  get(k: string) {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set(k: string, v: string) {
    try {
      localStorage.setItem(k, v);
    } catch {}
  },
};

export default function Conversation() {
  const [state, dispatch] = useReducer(reducer, initialState);
  const step = STEPS[state.step];
  const [error, setError] = useState<{ text: string; n: number } | null>(null);
  const [showInput, setShowInput] = useState(false);
  const [skip, setSkip] = useState(0);
  const [skipped, setSkipped] = useState(false);
  const [value, setValue] = useState('');
  const [mood, setMoodState] = useState<Mood>('idle');
  const [sound, setSoundState] = useState(false);
  const [osRm, setOsRm] = useState(false);
  const [paused, setPaused] = useState(false);
  const rm = osRm || paused;
  const [echo, setEcho] = useState<{ text: string; id: number } | null>(null);
  const [idle, setIdle] = useState<Idle>('awake');
  const [wake, setWake] = useState(0);
  const [back, setBack] = useState(0); // bumped on each return to the tab: restarts idle timers
  const [busy, setBusy] = useState(false);
  const [tickled, setTickled] = useState(false);
  const [returning, setReturning] = useState<string | null>(null);

  const robotRef = useRef<HTMLDivElement>(null);
  const sayRef = useRef<HTMLDivElement>(null);
  const answerRef = useRef<HTMLDivElement>(null);
  const fieldRef = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  const later = (fn: () => void, ms: number) => {
    const id = setTimeout(() => {
      timers.current.delete(id);
      fn();
    }, ms);
    timers.current.add(id);
  };

  // The question stays on screen; errors are shown under it, not instead of it.
  const text =
    state.step === 'greet' && returning
      ? `Welcome back, ${returning}! Senya builds AI agents and automations; I answer while he's busy. Got a minute?`
      : state.editing && step.edit
        ? step.edit
        : step.say(state.answers);

  const mood$ = useCallback((m: Mood) => {
    luno.mood = m;
    setMoodState(m);
  }, []);

  // Preferences and returning visitor.
  useEffect(() => {
    setSoundState(loadSoundPref());
    setReturning(store.get(NAME_KEY));
    setPaused(store.get(MOTION_KEY) === 'paused');
    const mq = matchMedia('(prefers-reduced-motion: reduce)');
    const apply = () => setOsRm(mq.matches);
    apply();
    mq.addEventListener('change', apply);
    const t = timers.current;
    return () => {
      mq.removeEventListener('change', apply);
      t.forEach(clearTimeout);
    };
  }, []);

  // One switch for all motion: the 3D scene reads luno.reducedMotion, CSS reads data-motion.
  useEffect(() => {
    luno.paused = paused;
    luno.reducedMotion = rm;
    if (paused) document.documentElement.dataset.motion = 'paused';
    else delete document.documentElement.dataset.motion;
  }, [paused, rm]);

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

  // Coming back to the tab: a glance after a short absence, a full wake-up after a long one.
  useEffect(() => {
    let hiddenAt = 0;
    let lastReaction = 0;
    const onVis = () => {
      if (document.hidden) {
        hiddenAt = Date.now();
        return;
      }
      const away = hiddenAt ? Date.now() - hiddenAt : 0;
      setBack((b) => b + 1); // idle timers skip firing while hidden; start them again
      const r = returnReaction(away, Date.now() - lastReaction, luno.sleepy);
      if (r === 'none') return;
      lastReaction = Date.now();
      setTimeout(() => {
        if (r === 'wake') {
          setWake((w) => w + 1);
          luno.winkAt = Date.now();
        } else luno.glanceAt = Date.now();
      }, 300); // after the first throttled frames
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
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

  // A new line starts typing. With reduced motion the line appears at once, so no "speaking" state.
  useEffect(() => {
    if (!luno.reducedMotion && luno.mood !== 'happy' && luno.mood !== 'error') mood$('speaking');
  }, [text, mood$]);

  const onTyped = useCallback(() => {
    setShowInput(true);
    mood$(document.activeElement === fieldRef.current ? 'listening' : 'idle');
  }, [mood$]);

  // When the answer area appears: focus it (not on touch for text fields, to avoid popping the keyboard).
  useEffect(() => {
    if (!showInput) return;
    const fine = matchMedia('(pointer: fine)').matches;
    const box = answerRef.current;
    const target = fieldRef.current && fine ? fieldRef.current : (box?.querySelector<HTMLElement>('.primary') ?? box?.querySelector<HTMLElement>('button'));
    if (target && (fine || !fieldRef.current)) target.focus();
  }, [showInput, state.step]);

  // Idle: a gentle line at 20 s, a doze at 60 s. Never while the tab is hidden; any input wakes Luno.
  useEffect(() => {
    if (!showInput || state.step === 'done') return;
    const nudge = setTimeout(() => !document.hidden && setIdle((i) => idleAfter(i, 'nudge')), NUDGE_MS);
    const sleep = setTimeout(() => {
      if (document.hidden) return;
      setIdle('asleep');
      luno.sleepy = true;
    }, SLEEP_MS);
    const reset = () => setWake((w) => w + 1);
    window.addEventListener('keydown', reset, { once: true });
    window.addEventListener('pointerdown', reset, { once: true });
    return () => {
      clearTimeout(nudge);
      clearTimeout(sleep);
      window.removeEventListener('keydown', reset);
      window.removeEventListener('pointerdown', reset);
    };
  }, [showInput, state.step, value, wake, back]);

  // Waking up (or any reset) clears the idle state; the effect above restarts the timers.
  useEffect(() => {
    setIdle('awake');
    luno.sleepy = false;
  }, [wake, state.step]);

  // Enter / Escape skip the typing.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!showInput && (e.key === 'Enter' || e.key === 'Escape')) skipTyping();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showInput]);

  function skipTyping() {
    setSkip((s) => s + 1);
    setSkipped(true);
  }

  function submit(raw: string, label = raw) {
    if (busy) return;
    const err = validate(step.input, raw);
    if (err) {
      sfx.bonk();
      mood$('error');
      setError((e) => ({ text: err, n: (e?.n ?? 0) + 1 })); // new n re-announces a repeated error
      later(() => luno.mood === 'error' && mood$('listening'), 700);
      return;
    }
    sfx.select();
    setBusy(true);
    setError(null);
    // Keep focus somewhere sensible while the answer area is hidden.
    if (answerRef.current?.contains(document.activeElement)) sayRef.current?.focus({ preventScroll: true });
    setShowInput(false);
    mood$('thinking');
    if (label && step.input.kind !== 'summary' && raw !== 'restart') setEcho({ text: label, id: Date.now() });
    const wasEditing = state.editing;
    later(
      () => {
        if (step.field === 'name') store.set(NAME_KEY, raw.trim());
        dispatch(raw === 'restart' ? { type: 'restart' } : { type: 'answer', value: raw });
        setValue('');
        setBusy(false);
        sfx.pop();
        mood$('happy');
        if (step.field === 'name' && !wasEditing) luno.winkAt = Date.now(); // a wink right after learning the name
        later(() => luno.mood === 'happy' && mood$(luno.reducedMotion ? 'idle' : 'speaking'), 900);
      },
      rm ? 120 : 600,
    );
  }

  function edit(to: StepId) {
    if (answerRef.current?.contains(document.activeElement)) sayRef.current?.focus({ preventScroll: true });
    setShowInput(false);
    setEcho(null);
    setError(null);
    dispatch({ type: 'edit', step: to });
    setValue(to === 'need' ? '' : (state.answers[to as keyof Answers] ?? ''));
  }

  function toggleSound() {
    // A click on an "On" the visitor never heard (audio still locked) confirms it instead of turning it off.
    const on = !sound || !soundAudible();
    setSound(on); // pops once when turned on
    setSoundState(on);
  }

  function togglePause() {
    const p = !paused;
    store.set(MOTION_KEY, p ? 'paused' : 'on');
    setPaused(p); // Typewriter turns instant: a half-typed line completes at once
  }

  const input = step.input;
  const progress = PROGRESS.indexOf(state.step === 'done' ? 'summary' : state.step);
  const note = tickled
    ? 'Hey, that tickles! I’m dizzy now.'
    : idle === 'asleep'
      ? 'Senya fell asleep… me too. Zzz.'
      : idle === 'nudge'
        ? 'Take your time. I’m just orbiting.'
        : '';

  return (
    <div className="page">
      <header className="top">
        <div className="brand">
          <h1 className="brand-name">Luno</h1>
          <span className="brand-sub">Senya&apos;s AI assistant</span>
        </div>
        <div className="top-actions">
          {!osRm && (
            <button className="sound sound-icon" type="button" onClick={togglePause} aria-pressed={paused} title={paused ? 'Play animation' : 'Pause animation'}>
              <span className="sr-only">Pause animation</span>
              <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                {paused ? <path d="M8 5.5v13l10.5-6.5z" fill="currentColor" /> : <path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" fill="currentColor" />}
              </svg>
            </button>
          )}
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
        </div>
      </header>

      <main className="stage">
        <div className="robot" ref={robotRef}>
          <Luno mood={mood} />
        </div>

        <section className="chat" aria-label="Conversation with Luno">
          <div
            className="progress"
            role="img"
            aria-label={progress >= 0 ? `Step ${progress + 1} of ${PROGRESS.length}` : 'Intro'}
          >
            {PROGRESS.map((id, i) => (
              <span key={id} aria-hidden="true" data-on={i <= progress} data-current={i === progress} />
            ))}
          </div>

          <div className="echo" aria-hidden="true">
            {echo && (
              <span key={echo.id} className="echo-text">
                {echo.text}
              </span>
            )}
          </div>

          <div className="say" ref={sayRef} tabIndex={-1} role="group" aria-label="Luno" data-typing={!showInput} onClick={() => !showInput && skipTyping()}>
            <Typewriter key={`${state.step}:${text}`} text={text} instant={rm} skip={skip} onDone={onTyped} />
            {state.step === 'greet' && !skipped && !rm && (
              <span className="skip-hint" data-show={!showInput} aria-hidden="true">
                Tap to skip
              </span>
            )}
          </div>
          {/* Outside .say, which takes focus between steps: focusing it must not re-read the line. */}
          <p className="sr-only" aria-live="polite">{text}</p>

          <p className="note" id="answer-err" data-show={!!error} data-kind="error" aria-live="assertive">
            {error && <span key={error.n}>{error.text}</span>}
          </p>
          <p className="note" data-show={!error && !!note} aria-live="off">
            {!error && note}
          </p>

          <div className="answer" ref={answerRef} data-show={showInput} inert={!showInput}>
            {input.kind === 'chips' && (
              <div className="chips" role="group" aria-label="Answers">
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
                <label className="sr-only" htmlFor="answer">{FIELD_LABEL[input.field] ?? 'Your answer'}</label>
                {input.kind === 'textarea' ? (
                  <>
                    <textarea
                      id="answer"
                      ref={fieldRef}
                      rows={3}
                      maxLength={2000}
                      placeholder={input.placeholder}
                      value={value}
                      aria-invalid={!!error}
                      aria-describedby={error ? 'answer-err answer-hint' : 'answer-hint'}
                      onChange={(e) => {
                        setValue(e.target.value);
                        luno.keystrokes++;
                        lookAtCaret();
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                          e.preventDefault();
                          submit(value);
                        }
                      }}
                      onFocus={() => {
                        mood$('listening');
                        lookAtCaret();
                      }}
                      onBlur={() => luno.mood === 'listening' && mood$('idle')}
                    />
                    <span id="answer-hint" className="sr-only">Enter to send, Shift+Enter for a new line.</span>
                  </>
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
                    aria-invalid={!!error}
                    aria-describedby={error ? 'answer-err' : undefined}
                    onChange={(e) => {
                      setValue(e.target.value);
                      luno.keystrokes++;
                      lookAtCaret();
                    }}
                    onFocus={() => {
                      mood$('listening');
                      lookAtCaret();
                    }}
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
                      <dd>{state.answers[r.key] || <span className="muted">Skipped</span>}</dd>
                      <button type="button" className="ghost-btn" onClick={() => edit(r.step)} aria-label={`Change ${r.label}`}>
                        Change
                      </button>
                    </div>
                  ))}
                </dl>
                <button type="button" className="primary" onClick={() => submit('send')}>
                  Send to Senya &rarr;
                </button>
              </div>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
