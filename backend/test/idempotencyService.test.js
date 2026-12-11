const assert = require('node:assert/strict');
const test = require('node:test');

const {
  buildReceiptKey,
  executeIdempotentMutation,
  getIdempotencyKey,
} = require('../services/idempotencyService');

test('validates idempotency keys', () => {
  assert.equal(getIdempotencyKey({ headers: {} }), null);
  assert.equal(getIdempotencyKey({ headers: { 'idempotency-key': 'sale-123456' } }), 'sale-123456');
  assert.throws(
    () => getIdempotencyKey({ headers: { 'idempotency-key': 'bad key' } }),
    /Invalid Idempotency-Key/,
  );
});

test('receipt keys are scoped by actor and operation', () => {
  const first = buildReceiptKey({ actorId: '1', key: 'same-key', operation: 'sale' });
  assert.notEqual(first, buildReceiptKey({ actorId: '2', key: 'same-key', operation: 'sale' }));
  assert.notEqual(first, buildReceiptKey({ actorId: '1', key: 'same-key', operation: 'payment' }));
});

test('replays a stored mutation response without running the mutation', async () => {
  const receipt = {
    payload: { response: { id: 42 } },
  };
  let mutationCalls = 0;
  const tx = {
    systemState: {
      findUnique: async () => receipt,
    },
  };
  const prisma = {
    $transaction: async (callback) => callback(tx),
  };

  const outcome = await executeIdempotentMutation(
    prisma,
    { auth: { id: '7' }, headers: { 'idempotency-key': 'payment-123' } },
    'payment',
    async () => {
      mutationCalls += 1;
      return { id: 99 };
    },
  );

  assert.deepEqual(outcome, { replayed: true, result: { id: 42 } });
  assert.equal(mutationCalls, 0);
});

test('stores a new mutation response in the same transaction', async () => {
  const calls = [];
  const tx = {
    systemState: {
      create: async (args) => calls.push(['create', args]),
      findUnique: async () => null,
      update: async (args) => calls.push(['update', args]),
    },
  };
  const prisma = {
    $transaction: async (callback) => callback(tx),
  };

  const outcome = await executeIdempotentMutation(
    prisma,
    { auth: { id: '7' }, headers: { 'idempotency-key': 'package-123' } },
    'package',
    async (transaction) => {
      assert.equal(transaction, tx);
      return { id: 11 };
    },
  );

  assert.deepEqual(outcome, { replayed: false, result: { id: 11 } });
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1][1].data.payload.response, { id: 11 });
});

test('binds a receipt to the request body, target and reviewed version', async () => {
  let receipt = null;
  const systemState = {
    create: async () => {},
    findUnique: async () => receipt,
    update: async ({data}) => { receipt = data; },
  };
  const prisma = {$transaction: async (callback) => callback({systemState})};
  const request = {
    auth: {id: '7'},
    params: {id: '42'},
    headers: {'idempotency-key': 'payment-123', 'x-expected-updated-at': 'v1'},
    body: {visit: {amount: 100, status: 'completed'}},
  };
  const mutate = async () => ({id: 42});
  await executeIdempotentMutation(prisma, request, 'payment', mutate);
  const replay = await executeIdempotentMutation(prisma, {
    ...request,
    body: {visit: {status: 'completed', amount: 100}},
  }, 'payment', mutate);
  assert.deepEqual(replay, {replayed: true, result: {id: 42}});

  const isMismatch = {code: 'IDEMPOTENCY_REQUEST_MISMATCH', status: 409};
  const variants = [
    {body: {visit: {amount: 200, status: 'completed'}}},
    {params: {id: '43'}},
    {headers: {...request.headers, 'x-expected-updated-at': 'v2'}},
  ];
  for (const variant of variants) {
    await assert.rejects(
      executeIdempotentMutation(prisma, {...request, ...variant}, 'payment', mutate),
      isMismatch,
    );
  }

  const concurrentPrisma = {
    systemState,
    $transaction: async () => { throw Object.assign(new Error(), {code: 'P2002'}); },
  };
  await assert.rejects(
    executeIdempotentMutation(concurrentPrisma, {...request, ...variants[0]}, 'payment', mutate),
    isMismatch,
  );
});

test('uses a custom transaction runner for serializable mutations', async () => {
  let runnerCalls = 0;
  const tx = {
    systemState: {
      create: async () => {},
      findUnique: async () => null,
      update: async () => {},
    },
  };
  const prisma = {};
  const result = await executeIdempotentMutation(
    prisma,
    {auth: {id: '7'}, headers: {'idempotency-key': 'calendar-create-123'}},
    'create-calendar-entry',
    async () => ({id: 42}),
    {
      runTransaction: async (callback) => {
        runnerCalls += 1;
        return callback(tx);
      },
    },
  );

  assert.equal(runnerCalls, 1);
  assert.equal(result.replayed, false);
  assert.deepEqual(result.result, {id: 42});
});
