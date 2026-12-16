const express = require('express');
const router = express.Router();
const {prisma} = require('../services/prismaClient');
const { isOwnerAuth, requirePermission, PERMISSIONS } = require('../middleware/auth');
const { recordAuditLog } = require('../services/loggingService');
const { getHttpErrorResponse } = require('../utils/httpErrors');
const {executeIdempotentMutation, RECEIPT_KEY_PREFIX} = require('../services/idempotencyService');
const {runSerializableTransaction} = require('../services/serializableTransaction');
const {
  SENSITIVE_SETTINGS_KEYS,
  getStateWritePayload,
  isReservedStateKey,
  isSensitiveStateEntry,
  sanitizeAuditSnapshot,
  sanitizeEntries,
  sanitizePayload,
} = require('../domain/systemStateSecurity');

// ==================== System state settings ====================
router.get('/system-state', requirePermission(PERMISSIONS.USERS_MANAGE), async (req, res) => {
  try {
    const isOwner = isOwnerAuth(req.auth);
    const records = await prisma.systemState.findMany({
      where: {NOT: {key: {startsWith: RECEIPT_KEY_PREFIX}}},
      orderBy: {key: 'asc'},
    });
    const entries = Object.fromEntries(records.map(({key, payload}) => [key, payload]));
    res.json({success: true, data: sanitizeEntries(entries, isOwner)});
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
    res.json({ success: true, data: sanitized });
  } catch (err) {
    const response = getHttpErrorResponse(err);
    res.status(response.status).json({ success: false, error: response.message });
  }
});

router.put('/system-state/:key', requirePermission(PERMISSIONS.USERS_MANAGE), async (req, res) => {
  const key = String(req.params.key ?? '').trim();
  const payload = req.body?.payload ?? req.body ?? null;

  if (!key) {
    return res.status(400).json({ success: false, error: 'System state key is required' });
  }
  if (isReservedStateKey(key)) return res.status(403).json({success: false, error: 'Доступ к служебной записи запрещён'});
  const isOwner = isOwnerAuth(req.auth);
  if (!isOwner && isSensitiveStateEntry(key, payload)) {
    return res.status(403).json({success: false, error: 'Только владелец может изменять секретные настройки'});
  }

  try {
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'update-system-state-entry', async (tx) => {
      const before = await tx.systemState.findUnique({where: {key}});
      const next = getStateWritePayload(key, before?.payload, payload, isOwner);
      await tx.systemState.upsert({where: {key}, create: {key, payload: next}, update: {payload: next}});
      await recordAuditLog(tx, req, {
        action: 'update settings',
        after: sanitizeAuditSnapshot(key, next),
        before: sanitizeAuditSnapshot(key, before?.payload ?? null),
        entity: 'SystemState',
        entityId: key,
      });
      return payload;
    }, {runTransaction: runSerializableTransaction});
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({success: true, data: sanitizePayload(key, result, isOwner)});
  } catch (err) {
    const response = getHttpErrorResponse(err);
    res.status(response.status).json({success: false, error: response.message});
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

  try {
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'update-system-state-bulk', async (tx) => {
      const beforeRecords = await tx.systemState.findMany({where: {key: {in: Object.keys(entries)}}});
      const before = Object.fromEntries(beforeRecords.map((record) => [record.key, record.payload]));
      const next = Object.fromEntries(Object.entries(entries).map(([key, payload]) =>
        [key, getStateWritePayload(key, before[key], payload, isOwner)],
      ));
      for (const [key, payload] of Object.entries(next)) {
        await tx.systemState.upsert({where: {key}, create: {key, payload}, update: {payload}});
      }
      await recordAuditLog(tx, req, {
        action: 'update settings',
        after: sanitizeAuditSnapshot('bulk', next),
        before: sanitizeAuditSnapshot('bulk', before),
        entity: 'SystemState',
        entityId: 'bulk',
      });
      return entries;
    }, {runTransaction: runSerializableTransaction});
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({success: true, data: sanitizeEntries(result, isOwner)});
  } catch (err) {
    const response = getHttpErrorResponse(err);
    console.error('System state error:', err);
    res.status(response.status).json({ success: false, error: response.message });
  }
});

router.SENSITIVE_SETTINGS_KEYS = SENSITIVE_SETTINGS_KEYS;
router.isSensitiveStateEntry = isSensitiveStateEntry;
router.sanitizePayload = sanitizePayload;

module.exports = router;
