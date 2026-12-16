const assert = require('node:assert/strict');
const {test} = require('node:test');
const {clearTaskMainDates, getMainTaskDates, getTaskAssigneeId} = require('../domain/taskMainAssignment');

test('main task dates include live recurring overrides and the legacy task date', () => {
  const task = {
    type: 'task',
    dueDate: new Date('2026-12-16T00:00:00.000Z'),
    payload: {
      assigneeId: ' 12 ',
      isMain: true,
      occurrences: {
        '2026-12-17': {isMain: true},
        '2026-12-18': {isMain: true, status: 'cancelled'},
      },
    },
  };
  assert.deepEqual(getMainTaskDates(task), ['2026-12-16', '2026-12-17']);
  assert.equal(getTaskAssigneeId(task), '12');
  assert.deepEqual(getMainTaskDates({...task, type: 'note'}), []);
  assert.deepEqual(getMainTaskDates({...task, payload: {...task.payload, templateArchived: true}}), []);
});

test('demoting a day clears both flags and preserves other dates and legacy payload data', () => {
  const task = {
    type: 'task',
    payload: {legacyField: 'keep', payload: {
      isMain: true,
      mainDate: '2026-12-16',
      occurrences: {
        '2026-12-16': {isMain: true, comment: 'keep'},
        '2026-12-17': {isMain: true, checklist: [{id: 'item'}]},
      },
    }},
  };
  const payload = clearTaskMainDates(task, new Set(['2026-12-16']));
  assert.deepEqual(payload, {legacyField: 'keep', payload: {
    isMain: false,
    mainDate: '2026-12-16',
    occurrences: {
      '2026-12-16': {isMain: false, comment: 'keep'},
      '2026-12-17': {isMain: true, checklist: [{id: 'item'}]},
    },
  }});
  assert.deepEqual(getMainTaskDates({...task, payload}), ['2026-12-17']);
});
