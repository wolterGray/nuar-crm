const express = require('express');
const router = express.Router();
const {prisma} = require('../services/prismaClient');
const { isOwnerAuth, requirePermission, PERMISSIONS } = require('../middleware/auth');
const { recordAuditLog } = require('../services/loggingService');
const { getHttpErrorResponse } = require('../utils/httpErrors');
const {executeIdempotentMutation} = require('../services/idempotencyService');


const SENSITIVE_SETTINGS_KEYS = [
  'telegramBotToken',
  'telegramChatId',
  'smsApiKey',
  'smsApiSecret',
  'smsSenderName',
  'gmailClientId',
  'gmailClientSecret',
  'gmailRefreshToken',
  'adminPassword',
  'adminEmail',
  'backupEncryptionKey',
  'backupKey',
];

const sanitizePayload = (key, payload, isOwner) => {
  if (isOwner) return payload;
  if (!payload || typeof payload !== 'object') return payload;

  if (key === 'settings') {
    const sanitized = { ...payload };
    for (const secretKey of SENSITIVE_SETTINGS_KEYS) {
      delete sanitized[secretKey];
    }
    return sanitized;
  }

  const lowerKey = String(key).toLowerCase();
  if (
    lowerKey.includes('secret') ||
    lowerKey.includes('token') ||
    lowerKey.includes('backup') ||
    lowerKey.includes('credential')
  ) {
    return null;
  }

  return payload;
};

const isSensitiveStateEntry = (key, payload) => {
  const lowerKey = String(key).toLowerCase();
  if (lowerKey.includes('secret') || lowerKey.includes('token') || lowerKey.includes('backup') || lowerKey.includes('credential')) {
    return true;
  }
  return String(key) === 'settings'
    && payload
    && typeof payload === 'object'
    && SENSITIVE_SETTINGS_KEYS.some((secretKey) => Object.prototype.hasOwnProperty.call(payload, secretKey));
};

// ==================== System state settings ====================
router.get('/system-state', requirePermission(PERMISSIONS.USERS_MANAGE), async (req, res) => {
  try {
    const isOwner = isOwnerAuth(req.auth);
    const records = await prisma.systemState.findMany({ orderBy: { key: 'asc' } });
    const result = {};
    for (const record of records) {
      const sanitized = sanitizePayload(record.key, record.payload, isOwner);
      if (sanitized !== null) {
        result[record.key] = sanitized;
      }
    }
    res.json({ success: true, data: result });
  } catch (err) {
    const response = getHttpErrorResponse(err);
    res.status(response.status).json({ success: false, error: response.message });
  }
});

router.get('/system-state/:key', requirePermission(PERMISSIONS.USERS_MANAGE), async (req, res) => {
  const key = String(req.params.key ?? '').trim();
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
  if (!isOwnerAuth(req.auth) && isSensitiveStateEntry(key, payload)) {
    return res.status(403).json({success: false, error: 'Только владелец может изменять секретные настройки'});
  }

  try {
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'update-system-state-entry', async (tx) => {
      const before = await tx.systemState.findUnique({where: {key}});
      const saved = await tx.systemState.upsert({where: {key}, create: {key, payload}, update: {payload}});
      await recordAuditLog(tx, req, {action: 'update settings', after: saved.payload, before: before?.payload ?? null, entity: 'SystemState', entityId: key});
      return saved.payload;
    });
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({success: true, data: result});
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
  if (!isOwnerAuth(req.auth) && Object.entries(entries).some(([key, payload]) => isSensitiveStateEntry(key, payload))) {
    return res.status(403).json({success: false, error: 'Только владелец может изменять секретные настройки'});
  }

  try {
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'update-system-state-bulk', async (tx) => {
      const beforeRecords = await tx.systemState.findMany({where: {key: {in: Object.keys(entries)}}});
      const before = Object.fromEntries(beforeRecords.map((record) => [record.key, record.payload]));
      for (const [key, payload] of Object.entries(entries)) {
        await tx.systemState.upsert({where: {key}, create: {key, payload}, update: {payload}});
      }
      await recordAuditLog(tx, req, {action: 'update settings', after: entries, before, entity: 'SystemState', entityId: 'bulk'});
      return entries;
    });
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({ success: true, data: result });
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
