// Conversation script and state machine. Pure: no React, no DOM, so it can be unit-tested.

export type Mood = 'idle' | 'speaking' | 'listening' | 'thinking' | 'happy' | 'error';

export type Answers = { name?: string; need?: string; details?: string; email?: string };

export type Input =
  | { kind: 'chips'; options: { label: string; value: string }[] }
  | { kind: 'text' | 'email' | 'textarea'; field: keyof Answers; placeholder: string; optional?: boolean }
  | { kind: 'summary' };

export type StepId = 'greet' | 'about' | 'name' | 'need' | 'details' | 'email' | 'summary' | 'done';

type Step = {
  say: (a: Answers) => string;
  /** Line used when the visitor comes back from the summary to change this answer. */
  edit?: string;
  input: Input;
  next: (value: string) => StepId;
  /** Answer key this step writes, if any. */
  field?: keyof Answers;
};

export const NEEDS = [
  { label: 'Automate a workflow', value: 'Automate a workflow' },
  { label: 'Build an AI agent', value: 'Build an AI agent' },
  { label: 'Not sure yet', value: 'Not sure yet' },
  { label: 'Just saying hi', value: 'Just saying hi' },
];

export const STEPS: Record<StepId, Step> = {
  greet: {
    say: () => "Hi, I'm Luno. Senya builds AI agents and automations; I answer while he's busy. Got a minute?",
    input: { kind: 'chips', options: [{ label: "Let's go", value: 'go' }, { label: "Who's Senya?", value: 'who' }] },
    next: (v) => (v === 'who' ? 'about' : 'name'),
  },
  about: {
    say: () =>
      'Senya designs AI agents that handle the boring parts: inboxes, leads, reports, support. I orbit him and echo his answers. Shall we?',
    input: { kind: 'chips', options: [{ label: "Let's talk project", value: 'go' }] },
    next: () => 'name',
  },
  name: {
    say: () => 'First things first: what should I call you?',
    edit: 'Sure, what should I call you instead?',
    input: { kind: 'text', field: 'name', placeholder: 'Your name' },
    field: 'name',
    next: () => 'need',
  },
  need: {
    say: (a) => `Nice to meet you, ${a.name}. What are we making?`,
    edit: 'Changed your mind? What are we making?',
    input: { kind: 'chips', options: NEEDS },
    field: 'need',
    next: () => 'details',
  },
  details: {
    say: (a) =>
      a.need === 'Just saying hi'
        ? 'Hi back! Anything you want me to pass on?'
        : a.need === 'Not sure yet'
          ? "No problem, that's what Senya's for. What's the messiest part of your week?"
          : "Nice. What eats your team's time right now?",
    edit: 'Let me get that right. What should I tell Senya?',
    input: { kind: 'textarea', field: 'details', placeholder: 'e.g. we copy leads from email into a CRM by hand', optional: true },
    field: 'details',
    next: () => 'email',
  },
  email: {
    say: () => "Where can Senya reach you? Email's best.",
    edit: "Fixed in a sec. What's the right email?",
    input: { kind: 'email', field: 'email', placeholder: 'you@example.com' },
    field: 'email',
    next: () => 'summary',
  },
  summary: {
    say: (a) => `Here's what I'll echo to Senya, ${a.name}. Look right?`,
    input: { kind: 'summary' },
    next: () => 'done',
  },
  done: {
    say: () => "Got it! This is a preview, so nothing is sent yet. Thanks for stopping by.",
    input: { kind: 'chips', options: [{ label: 'Start over', value: 'restart' }] },
    next: () => 'greet',
  },
};

/** Steps shown in the progress dots. */
export const PROGRESS: StepId[] = ['name', 'need', 'details', 'email', 'summary'];

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Returns an in-character error line, or null when the value is fine. */
export function validate(input: Input, value: string): string | null {
  if (input.kind === 'chips' || input.kind === 'summary') return null;
  const v = value.trim();
  if (!v) return input.optional ? null : input.kind === 'email' ? 'No email, no echo. Where should Senya reply?' : "I'll need something to call you. A nickname works.";
  if (input.kind === 'text' && v.length > 60) return "That's a long one. Something shorter, maybe?";
  if (input.kind === 'email' && !EMAIL.test(v)) return "Hmm, that email won't reach orbit. Check for a typo?";
  if (v.length > 2000) return "That's a whole novel. Can you trim it a little?";
  return null;
}

export const NUDGE_MS = 20_000; // "take your time"
export const SLEEP_MS = 60_000; // Luno dozes off
export const GLANCE_AFTER_MS = 2 * 60e3; // away this long: a glance when the visitor returns
export const WAKE_AFTER_MS = 30 * 60e3; // away this long (or asleep): a full wake-up with a wink
export const REACT_COOLDOWN_MS = 10 * 60e3; // at most one return reaction per 10 minutes

/** What Luno does when the tab becomes visible again. */
export function returnReaction(awayMs: number, sinceLastReactionMs: number, sleepy: boolean): 'none' | 'glance' | 'wake' {
  if (awayMs < GLANCE_AFTER_MS || sinceLastReactionMs < REACT_COOLDOWN_MS) return 'none';
  return awayMs >= WAKE_AFTER_MS || sleepy ? 'wake' : 'glance';
}

export type Idle = 'awake' | 'nudge' | 'asleep';
/** Idle timers fire nudge → asleep; a nudge timer restarted on tab return must never wake a sleeping Luno. */
export const idleAfter = (now: Idle, fired: 'nudge' | 'asleep'): Idle => (fired === 'asleep' ? 'asleep' : now === 'awake' ? 'nudge' : now);

export type State = { step: StepId; answers: Answers; editing: boolean };

export type Action =
  | { type: 'answer'; value: string }
  | { type: 'edit'; step: StepId }
  | { type: 'restart' };

export const initialState: State = { step: 'greet', answers: {}, editing: false };

export function reducer(state: State, action: Action): State {
  if (action.type === 'restart') return initialState;
  if (action.type === 'edit') return { ...state, step: action.step, editing: true };
  const step = STEPS[state.step];
  const answers = step.field ? { ...state.answers, [step.field]: action.value.trim() } : state.answers;
  const next = step.next(action.value);
  if (next === 'greet') return initialState;
  // While editing from the summary, any answer goes straight back to it.
  if (state.editing && step.field) return { step: 'summary', answers, editing: false };
  return { step: next, answers, editing: false };
}
