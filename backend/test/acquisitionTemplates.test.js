const assert = require('node:assert/strict');
const {test} = require('node:test');
const {findAcquisitionTask, planAcquisitionSync} = require('../domain/acquisitionTemplates');

const day = '2026-12-17';
const now = '2026-12-17T14:00:00.000Z';
const legacy = {id: 1, title: '01. Привлечение новых клиентов', type: 'task', payload: {}};
const plan = (records) => planAcquisitionSync(records, day, now);

test('the sync does not install templates into a plan without an upgrade trigger', () => {
  const personal = {...legacy, type: 'note'};
  const result = plan([personal]);
  assert.deepEqual(result.creates, []);
  assert.equal(result.updates.size, 0);
});

test('the upgrade keeps existing configuration, history, and edited results', () => {
  const archived = {
    id: 2,
    type: 'task',
    title: 'My title',
    payload: {legacyFlag: true, payload: {
      templateKey: 'acquisition-meta-control',
      areaId: 'my-area',
      areaLabel: 'My direction',
      templateArchived: true,
      repeat: {enabled: false},
      instructions: '',
      checklist: [{id: 'acquisition-meta-control-1', text: 'Personal action', done: true}],
      resultFields: [{id: 'leads', label: 'My leads field', required: false}],
      occurrences: {[day]: {status: 'completed', results: {leads: 0}}},
    }},
  };
  const result = plan([legacy, archived]);
  const updated = result.updates.get(archived.id);
  assert.equal(updated.legacyFlag, true);
  assert.equal(updated.payload.templateVersion, 4);
  for (const key of ['areaId', 'areaLabel', 'templateArchived', 'repeat', 'instructions', 'occurrences']) {
    assert.deepEqual(updated.payload[key], archived.payload.payload[key]);
  }
  assert.deepEqual(updated.payload.resultFields[0], archived.payload.payload.resultFields[0]);
  assert.deepEqual(updated.payload.checklist[0], archived.payload.payload.checklist[0]);
  assert.equal(new Set(updated.payload.checklist.map((item) => item.id)).size, updated.payload.checklist.length);
  assert.equal(result.creates.length, 12);
  assert.equal(result.updates.get(legacy.id).hiddenFromPlan, true);
});

test('legacy aliases are reused and an already updated plan does not recreate deleted templates', () => {
  const alias = {id: 2, title: 'Контроль каналов привлечения', type: 'task', payload: {areaId: 'custom'}};
  assert.equal(findAcquisitionTask([alias], 'acquisition-channel-control'), alias);
  const result = plan([legacy, alias]);
  const existing = [{...legacy, payload: result.updates.get(legacy.id)}, {...alias, payload: result.updates.get(alias.id)}];
  assert.equal(existing[1].payload.templateKey, 'acquisition-channel-control');
  assert.equal(existing[1].payload.areaId, 'custom');
  const rerun = plan(existing);
  assert.deepEqual(rerun.creates, []);
  assert.equal(rerun.updates.size, 0);
});
