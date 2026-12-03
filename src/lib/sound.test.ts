import { test } from 'node:test';
import assert from 'node:assert/strict';

// A fake browser: audio only starts inside a gesture, like the real autoplay policy.
let inGesture = false;
let last: FakeAudioContext | null = null;
const log = { created: 0, oscillators: 0, silent: 0 };
class FakeParam {
  setValueAtTime() {}
  exponentialRampToValueAtTime() {}
}
class FakeAudioContext {
  state: 'suspended' | 'running' = 'suspended';
  currentTime = 0;
  destination = {};
  constructor() {
    log.created++;
    last = this;
    if (inGesture) this.state = 'running';
  }
  resumes = 0;
  resume() {
    this.resumes++;
    if (inGesture) this.state = 'running';
    return Promise.resolve();
  }
  createOscillator() {
    return { type: '', frequency: new FakeParam(), connect: (n: unknown) => n, start: () => log.oscillators++, stop() {} };
  }
  createGain() {
    return { gain: new FakeParam(), connect: (n: unknown) => n };
  }
  createBuffer() {
    return {};
  }
  createBufferSource() {
    return { buffer: null, connect() {}, start: () => log.silent++ };
  }
}

const storage = new Map<string, string>();
const doc = Object.assign(new EventTarget(), { hidden: false });
Object.assign(globalThis, {
  window: new EventTarget(),
  document: doc,
  localStorage: { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => storage.set(k, v) },
});

const gesture = (type = 'pointerdown') => {
  inGesture = true;
  (globalThis as unknown as { window: EventTarget }).window.dispatchEvent(new Event(type));
  inGesture = false;
};
const flush = () => new Promise((r) => setTimeout(r, 0));
// Each module instance gets its own window, so listeners of earlier instances don't interfere.
const fresh = async (tag: string) => ((globalThis as Record<string, unknown>).window = new EventTarget(), import(`./sound.ts?${tag}`) as Promise<typeof import('./sound.ts')>);

test('no Web Audio: nothing throws', async () => {
  storage.set('luno:sound', 'on');
  const s = await fresh('none');
  assert.equal(s.loadSoundPref(), true);
  gesture();
  s.sfx.tick();
  s.sfx.pop();
  s.setSound(false);
  s.setSound(true);
});

test('saved "on": silent until the first gesture, then ticks play', async () => {
  (globalThis as Record<string, unknown>).AudioContext = FakeAudioContext;
  storage.set('luno:sound', 'on');
  const s = await fresh('saved');
  assert.equal(s.loadSoundPref(), true);
  s.sfx.tick();
  assert.equal(log.created, 0, 'no context before a gesture');
  gesture('keydown');
  assert.equal(log.created, 1);
  assert.equal(log.silent, 1, 'silent buffer unlocks iOS');
  const before = log.oscillators;
  s.sfx.tick();
  assert.equal(log.oscillators, before + 1);
  s.sfx.tick(); // too soon: rate-limited, not a buzz
  assert.equal(log.oscillators, before + 1);
  await new Promise((r) => setTimeout(r, s.TICK_GAP_MS + 5));
  s.sfx.tick();
  assert.equal(log.oscillators, before + 2);
});

test('suspended context: skipped (not queued), resumed on tab return and by the next gesture', async () => {
  storage.set('luno:sound', 'on');
  const s = await fresh('suspend');
  s.loadSoundPref();
  gesture();
  const c = last!;
  c.state = 'suspended'; // the OS took audio away
  const n = log.oscillators;
  s.sfx.pop();
  assert.equal(log.oscillators, n, 'nothing scheduled on a suspended context');
  const r0 = c.resumes;
  doc.dispatchEvent(new Event('visibilitychange'));
  assert.equal(c.resumes, r0 + 1, 'tab return tries to resume');
  gesture('touchend');
  assert.equal(c.state, 'running');
  s.sfx.pop();
  assert.equal(log.oscillators, n + 1);
});

test('toggle: off silences everything, on (in a click) pops once', async () => {
  storage.delete('luno:sound');
  const s = await fresh('toggle');
  assert.equal(s.loadSoundPref(), false);
  gesture();
  const n0 = log.oscillators;
  s.sfx.pop();
  assert.equal(log.oscillators, n0, 'off by default');
  inGesture = true;
  s.setSound(true);
  inGesture = false;
  await flush();
  assert.equal(log.oscillators, n0 + 1, 'exactly one confirmation pop');
  assert.equal(storage.get('luno:sound'), 'on');
  s.setSound(false);
  s.sfx.pop();
  s.sfx.tick();
  assert.equal(log.oscillators, n0 + 1);
  assert.equal(storage.get('luno:sound'), 'off');
  inGesture = true;
  s.setSound(true);
  inGesture = false;
  await flush();
  assert.equal(log.oscillators, n0 + 2, 'on again works, still one pop');
});

test('hidden tab: no sounds; context resumed on return', async () => {
  storage.set('luno:sound', 'on');
  const s = await fresh('hidden');
  s.loadSoundPref();
  gesture();
  const n = log.oscillators;
  doc.hidden = true;
  s.sfx.pop();
  assert.equal(log.oscillators, n);
  doc.hidden = false;
  s.sfx.pop();
  assert.equal(log.oscillators, n + 1);
});

test('a saved "On" is not audible until a sound really plays (so the pill confirms instead of turning off)', async () => {
  storage.set('luno:sound', 'on');
  const s = await fresh('audible');
  s.loadSoundPref();
  assert.equal(s.soundAudible(), false, 'locked: not audible');
  gesture(); // the pointerdown of a click on the pill unlocks first
  assert.equal(s.soundAudible(), false, 'unlocked but nothing heard yet');
  // Conversation: on = !sound || !soundAudible() → stays on and confirms with a pop.
  inGesture = true;
  s.setSound(true);
  inGesture = false;
  await flush();
  assert.equal(s.soundAudible(), true, 'after the pop the next click really turns it off');
  last!.state = 'suspended';
  assert.equal(s.soundAudible(), false, 'suspended again: not audible');
  gesture();
  assert.equal(s.soundAudible(), false, 'resumed, but nothing heard since');
});
