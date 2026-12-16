const assert = require('node:assert/strict');
const {test} = require('node:test');
const {planChecklistTransfer, readChecklistDate} = require('../domain/taskChecklistTransfer');

const sourceDate = '2026-12-16';
const targetDate = '2026-12-17';
const now = '2026-12-16T13:00:00.000Z';
const task = (payload) => ({dueDate: new Date(sourceDate), status: 'active', payload});
const transfer = (record, itemId, date = sourceDate) =>
  planChecklistTransfer(record, {sourceDate: date, targetDate, itemId, now});

test('one-off transfers edit the displayed occurrence checklist and retain legacy metadata', () => {
  const occurrence = {
    checklist: [{text: 'First'}, {text: 'Second', extra: 'keep'}],
    results: {metric: 0},
  };
  const existing = task({legacyField: 'keep', payload: {
    checklist: [{id: 'base', text: 'Base checklist'}],
    occurrences: {[sourceDate]: occurrence, [targetDate]: {comment: 'Keep other day'}},
  }});
  const result = transfer(existing, 'item-0');
  assert.equal(result.item.text, 'First');
  assert.equal(result.update.payload.legacyField, 'keep');
  const saved = result.update.payload.payload;
  assert.deepEqual(saved.checklist, existing.payload.payload.checklist);
  assert.deepEqual(saved.occurrences[targetDate], {comment: 'Keep other day'});
  assert.deepEqual(saved.occurrences[sourceDate].checklist, [{id: 'item-1', text: 'Second', extra: 'keep'}]);
  assert.deepEqual(saved.occurrences[sourceDate].results, {metric: 0});
  assert.equal(saved.occurrences[sourceDate].transferredItems[0].sourceDate, sourceDate);
  assert.equal(transfer(task(result.update.payload), 'item-1').item.text, 'Second');
});

test('recurring auto-completion requires saved results and applies only to the source date', () => {
  const results = {count: 0};
  const base = {
    taskKind: 'daily',
    resultFields: [{id: 'count', required: true}],
    checklist: [{id: 'keep', text: 'Completed', done: true}, {id: 'move', text: 'Transfer'}],
  };
  const incomplete = transfer(task(base), 'move');
  assert.equal(incomplete.update.payload.occurrences[sourceDate].status, undefined);
  const completed = transfer(task({...base, occurrences: {[sourceDate]: {results}}}), 'move');
  assert.equal(completed.update.payload.occurrences[sourceDate].status, 'completed');
  assert.equal(completed.update.payload.occurrences[sourceDate].completedAt, now);
  assert.equal(completed.update.status, undefined);
  assert.deepEqual(completed.update.payload.checklist, base.checklist);
});

test('invalid dates, cancelled occurrences, and completed items are rejected', () => {
  assert.equal(readChecklistDate('2026-02-29'), '');
  assert.equal(readChecklistDate('2028-02-29'), '2028-02-29');
  const base = {checklist: [{id: 'done', text: 'Completed', done: true}]};
  assert.throws(() => transfer(task(base), 'done'), {status: 409});
  assert.throws(() => transfer(task(base), 'done', targetDate), {status: 409});
  assert.throws(() => transfer(task({...base, taskKind: 'daily', occurrences: {
    [sourceDate]: {status: 'cancelled'},
  }}), 'done'), {status: 409});
  assert.throws(() => transfer(task({...base, taskKind: 'daily'}), 'done', ''), {status: 400});
});
