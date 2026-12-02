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
  input: Input;
  next: (value: string) => StepId;
  /** Answer key this step writes, if any. */
  field?: keyof Answers;
};

export const NEEDS = [
  { label: 'AI agent system', value: 'AI agent system' },
  { label: 'Automation', value: 'Automation' },
  { label: 'Content help', value: 'Content help' },
  { label: 'Just saying hi', value: 'Just saying hi' },
];

export const STEPS: Record<StepId, Step> = {
  greet: {
    say: () => "Hi, I'm Luno. Senya's busy building things, so I answer for him. Got a minute?",
    input: { kind: 'chips', options: [{ label: "Let's go", value: 'go' }, { label: "Who's Senya?", value: 'who' }] },
    next: (v) => (v === 'who' ? 'about' : 'name'),
  },
  about: {
    say: () => 'Senya builds AI agents and automations. I orbit him and echo his answers. So, shall we?',
    input: { kind: 'chips', options: [{ label: "Let's go", value: 'go' }] },
    next: () => 'name',
  },
  name: {
    say: () => 'Great. What should I call you?',
    input: { kind: 'text', field: 'name', placeholder: 'Your name' },
    field: 'name',
    next: () => 'need',
  },
  need: {
    say: (a) => `Nice to meet you, ${a.name}. What brings you here?`,
    input: { kind: 'chips', options: NEEDS },
    field: 'need',
    next: () => 'details',
  },
  details: {
    say: (a) =>
      a.need === 'Just saying hi'
        ? 'Hi back! Anything you want me to pass on?'
        : `${a.need}, nice. Tell me a bit more: what should it do for you?`,
    input: { kind: 'textarea', field: 'details', placeholder: 'A few words are enough', optional: true },
    field: 'details',
    next: () => 'email',
  },
  email: {
    say: () => 'Where can Senya reach you?',
    input: { kind: 'email', field: 'email', placeholder: 'you@example.com' },
    field: 'email',
    next: () => 'summary',
  },
  summary: {
    say: (a) => `Here's what I'll pass on, ${a.name}. Anything to change?`,
    input: { kind: 'summary' },
    next: () => 'done',
  },
  done: {
    say: () => "Got it. Sending isn't wired up yet: this is a preview. Thanks for stopping by!",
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
  if (!v) return input.optional ? null : input.kind === 'email' ? 'I need an email to reach you.' : "I didn't catch that. Try again?";
  if (input.kind === 'text' && v.length > 60) return "That's a long one. Something shorter?";
  if (input.kind === 'email' && !EMAIL.test(v)) return "Hmm, that doesn't look like an email.";
  if (v.length > 2000) return 'Please keep it under 2000 characters.';
  return null;
}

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
