// Tiny synthesized UI sounds via Web Audio. No audio files.
let ctx: AudioContext | null = null;
let enabled = false;

const KEY = 'luno:sound';

/** Restores the saved choice. Browsers only allow audio after a user gesture, so "on" is armed
 * here and the audio context starts on the visitor's first click or key press. */
export function loadSoundPref(): boolean {
  let on = false;
  try {
    on = localStorage.getItem(KEY) === 'on';
  } catch {}
  enabled = on;
  if (on) {
    const unlock = () => {
      if (!enabled) return;
      ctx ??= new AudioContext();
      void ctx.resume();
    };
    window.addEventListener('pointerdown', unlock, { once: true, capture: true });
    window.addEventListener('keydown', unlock, { once: true, capture: true });
  }
  return on;
}

export function setSound(on: boolean) {
  enabled = on;
  try {
    localStorage.setItem(KEY, on ? 'on' : 'off');
  } catch {}
  // Must be created/resumed inside a user gesture (the toggle click).
  if (on) {
    ctx ??= new AudioContext();
    void ctx.resume();
  }
}

function blip(from: number, to: number, dur: number, gain: number, type: OscillatorType = 'sine') {
  if (!enabled || !ctx || ctx.state !== 'running') return;
  const t = ctx.currentTime;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(from, t);
  o.frequency.exponentialRampToValueAtTime(to, t + dur);
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(ctx.destination);
  o.start(t);
  o.stop(t + dur + 0.02);
}

export const sfx = {
  tick: () => blip(1900 + Math.random() * 300, 1500, 0.025, 0.018, 'triangle'),
  pop: () => blip(520, 980, 0.12, 0.06),
  bonk: () => blip(220, 110, 0.16, 0.07, 'triangle'),
  select: () => blip(760, 900, 0.06, 0.035),
  tink: () => blip(2400, 3100, 0.09, 0.03),
  boop: () => blip(330, 520, 0.14, 0.07),
  whoosh: () => blip(900, 240, 0.35, 0.035, 'triangle'),
};
