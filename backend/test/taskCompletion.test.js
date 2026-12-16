const assert = require('node:assert/strict');
const {test} = require('node:test');
const {assertTaskCompletionResults} = require('../domain/taskCompletion');

const day = '2026-12-16';
const tomorrow = '2026-12-17';
const requiredField = {id: 'total', label: 'Итого', required: true};
const task = (payload = {}, status = 'active') => ({
  dueDate: new Date(day),
  status,
  payload: {resultFields: [requiredField], ...payload},
});

test('requires a result on both root and occurrence completions and accepts zero', () => {
  assert.throws(() => assertTaskCompletionResults(task(), task({}, 'completed')), {status: 422});
  assert.doesNotThrow(() => assertTaskCompletionResults(task(), task({results: {total: 0}}, 'completed')));
  const date = {taskKind: 'daily', occurrences: {[day]: {status: 'completed'}}};
  assert.throws(() => assertTaskCompletionResults(task(), task(date)), /Итого/);
  const completed = task({...date, occurrences: {[day]: {status: 'completed', results: {total: 0}}}});
  assert.doesNotThrow(() => assertTaskCompletionResults(task(), completed));
  assert.throws(() => assertTaskCompletionResults(completed, task(date)), {status: 422});
});

test('allows edits to historical completed data and preserves moved completed occurrences', () => {
  const historical = task({taskKind: 'daily', occurrences: {[day]: {status: 'completed'}}});
  assert.doesNotThrow(() => assertTaskCompletionResults(historical, {...historical, title: 'Edited title'}));
  const moved = task({taskKind: 'daily', occurrences: {
    [day]: {status: 'cancelled', movedTo: tomorrow},
    [tomorrow]: {status: 'completed', movedFrom: day},
  }});
  assert.doesNotThrow(() => assertTaskCompletionResults(historical, moved));
  assert.throws(() => assertTaskCompletionResults(task({taskKind: 'daily'}), moved), {status: 422});
});

test('uses the explicit reopened occurrence status ahead of a completed base task', () => {
  const previous = task({}, 'completed');
  const reopened = task({occurrences: {[day]: {status: 'active'}}}, 'completed');
  assert.doesNotThrow(() => assertTaskCompletionResults(previous, reopened));
  assert.throws(() => assertTaskCompletionResults(reopened, previous), {status: 422});
});
