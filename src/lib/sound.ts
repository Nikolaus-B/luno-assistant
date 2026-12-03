// Tiny synthesized UI sounds via Web Audio. No audio files.
//
// Browsers keep audio locked until a user gesture, so a saved "on" is only armed at load: the
// context is created and resumed inside the visitor's first real gesture (and again after the
// OS or the browser suspends it). Lines typed before that gesture are silent by design.
let ctx: AudioContext | null = null;
let enabled = false;
let listening = false;
let lastTick = -Infinity;
/** A sound actually played since audio was last (re)unlocked: only then is "On" audible. */
let heard = false;

const KEY = 'luno:sound';
// Not every gesture grants activation (touch pointerdown, Escape don't), so listen to all and keep listening.
const GESTURES = ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown'] as const;

function audio(): AudioContext | null {
  if (ctx) return ctx;
  const AC = globalThis.AudioContext ?? (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return null;
  try {
    ctx = new AC();
  } catch {
    return null;
  }
  return ctx;
}

/** Inside a gesture: create/resume the context; a silent buffer completes the unlock on iOS Safari. */
function unlock() {
  if (!enabled) return;
  const isNew = !ctx;
  const c = audio();
  if (!c || (!isNew && c.state === 'running')) return;
  heard = false;
  try {
    const src = c.createBufferSource();
    src.buffer = c.createBuffer(1, 1, 22050);
    src.connect(c.destination);
    src.start(0);
  } catch {}
  c.resume().catch(() => {});
}

function listen() {
  if (listening || typeof window === 'undefined') return;
  listening = true;
  for (const g of GESTURES) window.addEventListener(g, unlock, { capture: true, passive: true });
  // Contexts get suspended in background tabs (iOS, battery savers); try again on return.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && enabled && ctx && ctx.state !== 'running') ctx.resume().catch(() => {});
  });
}

/** Restores the saved choice and arms the unlock. */
export function loadSoundPref(): boolean {
  let on = false;
  try {
    on = localStorage.getItem(KEY) === 'on';
  } catch {}
  enabled = on;
  listen();
  return on;
}

/** True once a sound has really played on a running context. A saved "On" stays false until then. */
export function soundAudible(): boolean {
  return enabled && heard && ctx?.state === 'running';
}

/** Call from the toggle's click handler (a user gesture). Turning on confirms with a pop. */
export function setSound(on: boolean) {
  enabled = on;
  try {
    localStorage.setItem(KEY, on ? 'on' : 'off');
  } catch {}
  listen();
  if (!on) return;
  unlock();
  const c = ctx;
  if (c?.state === 'running') sfx.pop();
  else c?.resume().then(() => sfx.pop(), () => {});
}

function blip(from: number, to: number, dur: number, gain: number, type: OscillatorType = 'sine') {
  // Skip (never queue) while locked or suspended, so nothing piles up and plays late.
  if (!enabled || !ctx || ctx.state !== 'running' || (typeof document !== 'undefined' && document.hidden)) return;
  try {
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(from, t);
    o.frequency.exponentialRampToValueAtTime(to, t + dur);
    // 3 ms attack: no click at the start, still crisp.
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(ctx.destination);
    o.start(t);
    heard = true;
    o.stop(t + dur + 0.02);
  } catch {}
}

/** Minimum gap between typing ticks: about 12 a second reads as a rhythm, faster turns into a buzz. */
export const TICK_GAP_MS = 80;

export const sfx = {
  /** Call for every typed letter; it rate-limits itself. */
  tick: () => {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (now - lastTick < TICK_GAP_MS) return;
    if (!enabled || !ctx || ctx.state !== 'running') return;
    lastTick = now;
    blip(1250 + Math.random() * 180, 900, 0.022, 0.035, 'sine');
  },
  pop: () => blip(520, 980, 0.12, 0.06),
  bonk: () => blip(220, 110, 0.16, 0.07, 'triangle'),
  select: () => blip(760, 900, 0.06, 0.035),
  tink: () => blip(2400, 3100, 0.09, 0.03),
  boop: () => blip(330, 520, 0.14, 0.07),
  whoosh: () => blip(900, 240, 0.35, 0.035, 'triangle'),
};
