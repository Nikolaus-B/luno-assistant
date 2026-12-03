import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reducer, initialState, validate, returnReaction, idleAfter, STEPS, type State, type Action } from './flow.ts';

const run = (actions: Action[], s: State = initialState) => actions.reduce(reducer, s);

test('happy path reaches summary with trimmed answers', () => {
  const s = run([
    { type: 'answer', value: 'go' },
    { type: 'answer', value: '  Ana ' },
    { type: 'answer', value: 'Automate a workflow' },
    { type: 'answer', value: 'Sort my inbox' },
    { type: 'answer', value: 'ana@example.com' },
  ]);
  assert.equal(s.step, 'summary');
  assert.deepEqual(s.answers, { name: 'Ana', need: 'Automate a workflow', details: 'Sort my inbox', email: 'ana@example.com' });
});

test('"Who is Senya" detours through about', () => {
  assert.equal(run([{ type: 'answer', value: 'who' }]).step, 'about');
  assert.equal(run([{ type: 'answer', value: 'who' }, { type: 'answer', value: 'go' }]).step, 'name');
});

test('editing from summary returns to summary', () => {
  const at: State = { step: 'summary', answers: { name: 'Ana', need: 'Automate a workflow', email: 'a@b.co' }, editing: false };
  const s = run([{ type: 'edit', step: 'name' }, { type: 'answer', value: 'Bo' }], at);
  assert.equal(s.step, 'summary');
  assert.equal(s.answers.name, 'Bo');
});

test('done restarts', () => {
  const s = run([{ type: 'answer', value: 'restart' }], { step: 'done', answers: { name: 'x' }, editing: false });
  assert.deepEqual(s, initialState);
});

test('validation', () => {
  assert.ok(validate(STEPS.name.input, '  '));
  assert.equal(validate(STEPS.name.input, 'Ana'), null);
  assert.equal(validate(STEPS.details.input, ''), null);
  assert.ok(validate(STEPS.email.input, 'nope'));
  assert.ok(validate(STEPS.email.input, 'a@b.c'));
  assert.equal(validate(STEPS.email.input, 'a@b.co'), null);
});

test('return reaction: glance, wake, cooldown', () => {
  const min = 60e3;
  assert.equal(returnReaction(30_000, Infinity, false), 'none');
  assert.equal(returnReaction(30_000, Infinity, true), 'none', 'short absences never react');
  assert.equal(returnReaction(3 * min, Infinity, false), 'glance');
  assert.equal(returnReaction(3 * min, Infinity, true), 'wake', 'asleep: wake up');
  assert.equal(returnReaction(31 * min, Infinity, false), 'wake');
  assert.equal(returnReaction(31 * min, 5 * min, false), 'none', 'cooldown');
});

test('idle: a nudge never interrupts sleep', () => {
  assert.equal(idleAfter('awake', 'nudge'), 'nudge');
  assert.equal(idleAfter('asleep', 'nudge'), 'asleep');
  assert.equal(idleAfter('nudge', 'asleep'), 'asleep');
});
