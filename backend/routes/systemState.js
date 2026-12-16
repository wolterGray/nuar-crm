const express = require('express');
const router = express.Router();
const {Prisma} = require('@prisma/client');
const {prisma} = require('../services/prismaClient');
const { isOwnerAuth, requirePermission, PERMISSIONS } = require('../middleware/auth');
const { recordAuditLog } = require('../services/loggingService');
const { getHttpErrorResponse } = require('../utils/httpErrors');
const {executeIdempotentMutation, RECEIPT_KEY_PREFIX} = require('../services/idempotencyService');
const {runSerializableTransaction} = require('../services/serializableTransaction');
const {assertUpsertRecordVersion} = require('../domain/optimisticConcurrency');
const {
  SENSITIVE_SETTINGS_KEYS,
  getStateWritePayload,
  isReservedStateKey,
  isSensitiveStateEntry,
  sanitizeAuditSnapshot,
  sanitizeEntries,
  sanitizePayload,
} = require('../domain/systemStateSecurity');

const getStateVersions = (records) => Object.fromEntries(
  records.map(({key, updatedAt}) => [key, updatedAt]),
);

const writeSystemState = async (tx, req, entries, expectedVersions, isOwner, key = null) => {
  const keys = Object.keys(entries);
  const before = await tx.systemState.findMany({where: {key: {in: keys}}});
  const byKey = new Map(before.map((record) => [record.key, record]));
  for (const entryKey of keys) {
    try {
      assertUpsertRecordVersion(byKey.get(entryKey), expectedVersions?.[entryKey]);
    } catch (error) {
      if (error.code === 'STALE_WRITE') error.conflictKey = entryKey;
      throw error;
    }
  }

  const next = Object.fromEntries(Object.entries(entries).map(([entryKey, payload]) =>
    [entryKey, getStateWritePayload(entryKey, byKey.get(entryKey)?.payload, payload, isOwner)],
  ));
  const saved = [];
  for (const [entryKey, payload] of Object.entries(next)) {
    const previous = byKey.get(entryKey);
    const updatedAt = new Date(Math.max(Date.now(), (previous?.updatedAt.getTime() ?? 0) + 1));
    const data = {payload: payload === null ? Prisma.JsonNull : payload, updatedAt};
    saved.push(await tx.systemState.upsert({
      where: {key: entryKey},
      create: {key: entryKey, ...data},
      update: data,
    }));
  }

  await recordAuditLog(tx, req, {
    action: 'update settings',
    after: key ? sanitizeAuditSnapshot(key, next[key]) : sanitizeAuditSnapshot('bulk', next),
    before: key
      ? sanitizeAuditSnapshot(key, byKey.get(key)?.payload ?? null)
      : sanitizeAuditSnapshot('bulk', Object.fromEntries(before.map(({key: entryKey, payload}) => [entryKey, payload]))),
    entity: 'SystemState',
    entityId: key ?? 'bulk',
  });
  const data = key ? entries[key] : entries;
  return expectedVersions === undefined ? data : {data, versions: getStateVersions(saved)};
};

const sendStateWriteError = (res, error) => {
  const response = getHttpErrorResponse(error);
  if (response.status >= 500) console.error('System state error:', error);
  return res.status(response.status).json({
    success: false,
    error: response.message,
    ...(error.conflictKey ? {conflictKey: error.conflictKey} : {}),
  });
};

// ==================== System state settings ====================
router.get('/system-state', requirePermission(PERMISSIONS.USERS_MANAGE), async (req, res) => {
  try {
    const isOwner = isOwnerAuth(req.auth);
    const records = await prisma.systemState.findMany({
      where: {NOT: {key: {startsWith: RECEIPT_KEY_PREFIX}}},
      orderBy: {key: 'asc'},
    });
    const entries = Object.fromEntries(records.map(({key, payload}) => [key, payload]));
    const data = sanitizeEntries(entries, isOwner);
    const versions = getStateVersions(records.filter(({key}) => isOwner || Object.hasOwn(data, key)));
    res.json({success: true, data, versions});
  } catch (err) {
    const response = getHttpErrorResponse(err);
    res.status(response.status).json({ success: false, error: response.message });
  }
});

router.get('/system-state/:key', requirePermission(PERMISSIONS.USERS_MANAGE), async (req, res) => {
  const key = String(req.params.key ?? '').trim();
  if (isReservedStateKey(key)) return res.status(403).json({success: false, error: 'Доступ к служебной записи запрещён'});
  try {
    const isOwner = isOwnerAuth(req.auth);
    const record = await prisma.systemState.findUnique({ where: { key } });
    if (!record) {
      return res.json({ success: true, data: null });
    }
    const sanitized = sanitizePayload(key, record.payload, isOwner);
    if (sanitized === null && !isOwner) {
      return res.status(403).json({ success: false, error: 'Доступ к системным настройкам запрещён' });
    }
    res.json({ success: true, data: sanitized, version: record.updatedAt });
  } catch (err) {
    const response = getHttpErrorResponse(err);
    res.status(response.status).json({ success: false, error: response.message });
  }
});

router.put('/system-state/:key', requirePermission(PERMISSIONS.USERS_MANAGE), async (req, res) => {
  const key = String(req.params.key ?? '').trim();
  const versioned = Object.hasOwn(req.body ?? {}, 'expectedUpdatedAt');
  if (versioned && !Object.hasOwn(req.body, 'payload')) {
    return res.status(400).json({success: false, error: 'System state payload is required'});
  }
  const payload = versioned ? req.body.payload : (req.body?.payload ?? req.body ?? null);

  if (!key) {
    return res.status(400).json({ success: false, error: 'System state key is required' });
  }
  if (isReservedStateKey(key)) return res.status(403).json({success: false, error: 'Доступ к служебной записи запрещён'});
  const isOwner = isOwnerAuth(req.auth);
  if (!isOwner && isSensitiveStateEntry(key, payload)) {
    return res.status(403).json({success: false, error: 'Только владелец может изменять секретные настройки'});
  }

  const expectedVersions = versioned ? {[key]: req.body.expectedUpdatedAt} : undefined;
  try {
    const operation = versioned ? 'update-versioned-system-state-entry' : 'update-system-state-entry';
    const {replayed, result} = await executeIdempotentMutation(prisma, req, operation,
      (tx) => writeSystemState(tx, req, {[key]: payload}, expectedVersions, isOwner, key),
      {runTransaction: runSerializableTransaction},
    );
    if (replayed) res.set('Idempotency-Replayed', 'true');
    const data = sanitizePayload(key, versioned ? result.data : result, isOwner);
    res.json({success: true, data, ...(versioned ? {version: result.versions[key]} : {})});
  } catch (error) {
    return sendStateWriteError(res, error);
  }
});

router.put('/system-state', requirePermission(PERMISSIONS.USERS_MANAGE), async (req, res) => {
  const entries = req.body?.entries ?? req.body ?? {};
  if (!entries || typeof entries !== 'object' || Array.isArray(entries)) {
    return res.status(400).json({ success: false, error: 'System state entries object is required' });
  }
  if (Object.keys(entries).some(isReservedStateKey)) {
    return res.status(403).json({success: false, error: 'Доступ к служебной записи запрещён'});
  }
  const isOwner = isOwnerAuth(req.auth);
  if (!isOwner && Object.entries(entries).some(([key, payload]) => isSensitiveStateEntry(key, payload))) {
    return res.status(403).json({success: false, error: 'Только владелец может изменять секретные настройки'});
  }

  const expectedVersions = req.body?.entries ? req.body.expectedVersions : undefined;
  const versioned = expectedVersions !== undefined;
  if (versioned && (
    !expectedVersions || typeof expectedVersions !== 'object' || Array.isArray(expectedVersions) ||
    Object.keys(entries).some((key) => !Object.hasOwn(expectedVersions, key))
  )) {
    return res.status(400).json({success: false, error: 'Укажите версию каждого изменяемого раздела'});
  }

  try {
    const operation = versioned ? 'update-versioned-system-state-bulk' : 'update-system-state-bulk';
    const {replayed, result} = await executeIdempotentMutation(prisma, req, operation,
      (tx) => writeSystemState(tx, req, entries, expectedVersions, isOwner),
      {runTransaction: runSerializableTransaction},
    );
    if (replayed) res.set('Idempotency-Replayed', 'true');
    const data = sanitizeEntries(versioned ? result.data : result, isOwner);
    res.json({success: true, data, ...(versioned ? {versions: result.versions} : {})});
  } catch (error) {
    return sendStateWriteError(res, error);
  }
});

router.SENSITIVE_SETTINGS_KEYS = SENSITIVE_SETTINGS_KEYS;
router.isSensitiveStateEntry = isSensitiveStateEntry;
router.sanitizePayload = sanitizePayload;

module.exports = router;
