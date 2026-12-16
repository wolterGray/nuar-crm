const crypto = require('crypto');

const IDEMPOTENCY_HEADER = 'idempotency-key';
const RECEIPT_KEY_PREFIX = 'idempotency:';
const MAX_KEY_LENGTH = 128;
const VALID_KEY = /^[A-Za-z0-9._:-]+$/;

const toJsonValue = (value) => JSON.parse(JSON.stringify(value));

const getActorId = (req) =>
  String(req?.auth?.id || req?.auth?.sub || req?.auth?.email || 'anonymous');

const getIdempotencyKey = (req) => {
  const value = String(req?.headers?.[IDEMPOTENCY_HEADER] || '').trim();
  if (!value) return null;
  if (value.length < 8 || value.length > MAX_KEY_LENGTH || !VALID_KEY.test(value)) {
    const error = new Error('Invalid Idempotency-Key header');
    error.status = 400;
    throw error;
  }
  return value;
};

const buildReceiptKey = ({ actorId, key, operation }) => {
  const digest = crypto
    .createHash('sha256')
    .update(`${operation}\n${actorId}\n${key}`)
    .digest('hex');
  return `${RECEIPT_KEY_PREFIX}${digest}`;
};

const findMutationReceipt = (database, req, operation, key) =>
  database.systemState.findUnique({
    where: {key: buildReceiptKey({actorId: getActorId(req), key, operation})},
  });

const getRequestFingerprint = (req) => {
  const request = {
    body: req?.body,
    params: req?.params,
    query: req?.query,
    expectedUpdatedAt: req?.headers?.['x-expected-updated-at'],
    expectedVisitUpdatedAt: req?.headers?.['x-expected-visit-updated-at'],
  };
  const orderedJson = JSON.stringify(request, (_key, value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, value[key]]));
  });
  return crypto.createHash('sha256').update(orderedJson).digest('hex');
};

const replayReceipt = (receipt, fingerprint) => {
  const payload = receipt.payload;
  // Receipts written before request fingerprints still support retries.
  if (payload?.fingerprint && payload.fingerprint !== fingerprint) {
    const error = new Error('Этот ключ повтора уже использован для другого запроса');
    error.status = 409;
    error.code = 'IDEMPOTENCY_REQUEST_MISMATCH';
    throw error;
  }
  return {replayed: true, result: payload?.response};
};

async function executeIdempotentMutation(prisma, req, operation, mutation, options = {}) {
  const key = getIdempotencyKey(req);
  const runTransaction = typeof options.runTransaction === 'function'
    ? options.runTransaction
    : (callback) => prisma.$transaction(callback);
  if (!key) {
    return {
      replayed: false,
      result: await runTransaction((tx) => mutation(tx)),
    };
  }

  const receiptKey = buildReceiptKey({
    actorId: getActorId(req),
    key,
    operation,
  });
  const fingerprint = getRequestFingerprint(req);

  try {
    const outcome = await runTransaction(async (tx) => {
      const existing = await tx.systemState.findUnique({ where: { key: receiptKey } });
      if (existing) return replayReceipt(existing, fingerprint);

      await tx.systemState.create({
        data: {
          key: receiptKey,
          payload: { operation },
        },
      });

      const mutationResult = await mutation(tx);
      const response = toJsonValue(mutationResult);
      await tx.systemState.update({
        where: { key: receiptKey },
        data: {
          payload: {
            fingerprint,
            operation,
            response,
          },
        },
      });
      return { replayed: false, result: response };
    });

    return outcome;
  } catch (error) {
    if (error?.code !== 'P2002') throw error;

    const receipt = await prisma.systemState.findUnique({ where: { key: receiptKey } });
    if (!receipt?.payload || !Object.prototype.hasOwnProperty.call(receipt.payload, 'response')) {
      throw error;
    }
    return replayReceipt(receipt, fingerprint);
  }
}

module.exports = {
  RECEIPT_KEY_PREFIX,
  buildReceiptKey,
  executeIdempotentMutation,
  findMutationReceipt,
  getIdempotencyKey,
};
