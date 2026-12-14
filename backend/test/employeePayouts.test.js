const test = require('node:test');
const assert = require('node:assert/strict');

const employeePayoutsRouter = require('../routes/employeePayouts');

const {parseRecordVersions} = employeePayoutsRouter._private;

test('parseRecordVersions accepts unique payout versions', () => {
  const parsed = parseRecordVersions([
    {id: 3, updatedAt: '2026-12-07T12:00:00.000Z'},
    {id: 5, updatedAt: '2026-12-07T12:01:00.000Z'},
  ], 'payouts');

  assert.deepEqual(parsed.map(({id}) => id), [3, 5]);
  assert.equal(parsed[0].updatedAt.toISOString(), '2026-12-07T12:00:00.000Z');
});

test('parseRecordVersions rejects missing versions and duplicate ids', () => {
  assert.throws(
    () => parseRecordVersions([{id: 3}], 'earnings'),
    /valid id and updatedAt/,
  );
  assert.throws(
    () => parseRecordVersions([
      {id: 3, updatedAt: '2026-12-07T12:00:00.000Z'},
      {id: 3, updatedAt: '2026-12-07T12:01:00.000Z'},
    ], 'payouts'),
    /duplicate ids/,
  );
});
