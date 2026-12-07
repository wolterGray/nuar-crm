const test = require('node:test');
const assert = require('node:assert/strict');

const employeePayoutsRouter = require('../routes/employeePayouts');

const {parsePayoutVersions} = employeePayoutsRouter._private;

test('parsePayoutVersions accepts unique payout versions', () => {
  const parsed = parsePayoutVersions([
    {id: 3, updatedAt: '2026-12-07T12:00:00.000Z'},
    {id: 5, updatedAt: '2026-12-07T12:01:00.000Z'},
  ]);

  assert.deepEqual(parsed.map(({id}) => id), [3, 5]);
  assert.equal(parsed[0].updatedAt.toISOString(), '2026-12-07T12:00:00.000Z');
});

test('parsePayoutVersions rejects missing versions and duplicate ids', () => {
  assert.throws(
    () => parsePayoutVersions([{id: 3}]),
    /valid id and updatedAt/,
  );
  assert.throws(
    () => parsePayoutVersions([
      {id: 3, updatedAt: '2026-12-07T12:00:00.000Z'},
      {id: 3, updatedAt: '2026-12-07T12:01:00.000Z'},
    ]),
    /duplicate ids/,
  );
});
