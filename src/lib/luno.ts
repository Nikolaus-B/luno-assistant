import type { Mood } from './flow';

// Shared mutable state read by the 3D scene every frame. A plain object, not React state,
// so typing and pointer moves never re-render the canvas.
export const luno = {
  mood: 'idle' as Mood,
  /** Where Luno looks, -1..1 on each axis (screen space, y down). */
  look: { x: 0, y: 0 },
  /** Bumped on each typed character, so eyes can flick toward the caret. */
  keystrokes: 0,
  reducedMotion: false,
  /** Bump to make Luno wink once. */
  winkAt: 0,
  /** True after a long pause: sleepy eyes, slow hover, dim lights. */
  sleepy: false,
  /** Set by the conversation: called when Luno gets poked too many times. */
  onTickled: undefined as (() => void) | undefined,
};

export function setMood(m: Mood) {
  luno.mood = m;
}
