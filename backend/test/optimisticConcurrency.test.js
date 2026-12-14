const assert = require('node:assert/strict');
const test = require('node:test');

const {
  assertUpsertRecordVersion,
  deleteWithVersion,
  getExpectedUpdatedAt,
  updateWithVersion,
} = require('../domain/optimisticConcurrency');

test('upserts distinguish an absent record from an unversioned legacy request', () => {
  const updatedAt = '2026-12-14T10:00:00.000Z';
  const record = {updatedAt};

  assert.doesNotThrow(() => assertUpsertRecordVersion(null, null));
  assert.doesNotThrow(() => assertUpsertRecordVersion(record, undefined));
  assert.doesNotThrow(() => assertUpsertRecordVersion(record, updatedAt));
  assert.throws(() => assertUpsertRecordVersion(record, null), {code: 'STALE_WRITE'});
  assert.throws(() => assertUpsertRecordVersion(null, updatedAt), {code: 'STALE_WRITE'});
  assert.throws(() => assertUpsertRecordVersion(record, ''), {status: 400});
});

test('reads a valid expected record version', () => {
  const value = getExpectedUpdatedAt({ updatedAt: '2026-11-02T10:00:00.000Z' });
  assert.equal(value.toISOString(), '2026-11-02T10:00:00.000Z');
  assert.equal(getExpectedUpdatedAt({ updatedAt: 'invalid' }), null);
});

test('updates a versioned record only when updatedAt still matches', async () => {
  const calls = [];
  const model = {
    findUnique: async ({ where }) => ({ id: where.id, name: 'saved' }),
    updateMany: async (args) => {
      calls.push(args);
      return { count: 1 };
    },
  };
  const result = await updateWithVersion(model, {
    data: { name: 'saved' },
    id: 4,
    payload: { updatedAt: '2026-11-02T10:00:00.000Z' },
  });
  assert.equal(result.id, 4);
  assert.equal(calls[0].where.updatedAt.toISOString(), '2026-11-02T10:00:00.000Z');
});

test('rejects a stale update with HTTP 409 semantics', async () => {
  const model = { updateMany: async () => ({ count: 0 }) };
  await assert.rejects(
    updateWithVersion(model, {
      data: {},
      id: 4,
      payload: { expectedUpdatedAt: '2026-11-02T10:00:00.000Z' },
    }),
    (error) => error.status === 409 && error.code === 'STALE_WRITE',
  );
});

test('keeps backward compatibility when a client sends no version', async () => {
  const model = { update: async ({ where }) => ({ id: where.id }) };
  assert.deepEqual(await updateWithVersion(model, { data: {}, id: 7, payload: {} }), { id: 7 });
});

test('rejects a malformed version instead of performing an unversioned update', async () => {
  const model = {update: async () => assert.fail('must not update')};
  await assert.rejects(
    updateWithVersion(model, {data: {}, id: 7, payload: {expectedUpdatedAt: 'bad version'}}),
    {status: 400},
  );
});

test('deletes only the version that the user reviewed', async () => {
  let condition = null;
  const updatedAt = new Date('2026-11-02T10:00:00.000Z');
  const model = {
    deleteMany: async ({where}) => {
      condition = where;
      return {count: 1};
    },
    findUnique: async () => ({ id: 9, updatedAt }),
  };

  const deleted = await deleteWithVersion(model, {
    expectedUpdatedAt: updatedAt,
    id: 9,
  });
  assert.equal(deleted.id, 9);
  assert.deepEqual(condition, {id: 9, updatedAt});
});

test('refuses deletion when the version changes between reading and deleting', async () => {
  const updatedAt = new Date('2026-11-02T10:00:00.000Z');
  const model = {
    findUnique: async () => ({id: 9, updatedAt}),
    deleteMany: async () => ({count: 0}),
  };
  await assert.rejects(
    deleteWithVersion(model, {expectedUpdatedAt: updatedAt, id: 9}),
    {code: 'STALE_WRITE', status: 409},
  );
});

test('refuses to delete a record changed after confirmation', async () => {
  const model = {
    findUnique: async () => ({
      id: 9,
      updatedAt: new Date('2026-11-02T10:01:00.000Z'),
    }),
  };

  await assert.rejects(
    deleteWithVersion(model, {
      expectedUpdatedAt: new Date('2026-11-02T10:00:00.000Z'),
      id: 9,
    }),
    (error) => error.status === 409,
  );
});
