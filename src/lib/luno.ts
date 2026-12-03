import type { Mood } from './flow';

// Shared mutable state read by the 3D scene every frame. A plain object, not React state,
// so typing and pointer moves never re-render the canvas.
export const luno = {
  mood: 'idle' as Mood,
  /** Where Luno looks, -1..1 on each axis (screen space, y down). */
  look: { x: 0, y: 0 },
  /** Bumped on each typed character, so eyes can flick toward the caret. */
  keystrokes: 0,
  /** True with the OS setting or while the visitor paused animation; the scene reads only this. */
  reducedMotion: false,
  /** The visitor's own "Pause animation" choice (folded into reducedMotion). */
  paused: false,
  /** Bump to make Luno wink once. */
  winkAt: 0,
  /** Bump for a quick "oh, you're back" glance. */
  glanceAt: 0,
  /** performance.now() when the 3D appeared and the entrance started (0 = not yet). */
  introAt: 0,
  /** True after a long pause: sleepy eyes, slow hover, dim lights. */
  sleepy: false,
  /** Set by the conversation: called when Luno gets poked too many times. */
  onTickled: undefined as (() => void) | undefined,
};
