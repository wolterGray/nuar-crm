const express = require('express');
const router = express.Router();
const {prisma} = require('../services/prismaClient');
const { requirePermission, hasPermission, PERMISSIONS } = require('../middleware/auth');
const { maskEmail, maskPhoneNumber } = require('../constants/permissions');
const {
  clientSelect,
  cleanOptionalString,
  getRouteId,
  withStoredId,
} = require('../utils/crudHelpers');

const {getScopedClientIds} = require('../utils/employeeScope');
const {executeIdempotentMutation} = require('../services/idempotencyService');
const {recordAuditLog} = require('../services/loggingService');
const {runSerializableTransaction} = require('../services/serializableTransaction');
const {assertRecordVersion, deleteWithVersion, getRequestVersion, parseRecordVersion, updateWithVersion} = require('../domain/optimisticConcurrency');
const {getHttpErrorResponse} = require('../utils/httpErrors');

const contactFields = ['phone', 'email', 'instagram', 'telegram'];

const buildClientData = (body) => ({
  name: String(body?.name ?? '').trim(),
  messageName: cleanOptionalString(body?.messageName),
  phone: cleanOptionalString(body?.phone),
  email: cleanOptionalString(body?.email),
  birthday: cleanOptionalString(body?.birthday),
  instagram: cleanOptionalString(body?.instagram),
  telegram: cleanOptionalString(body?.telegram),
  source: cleanOptionalString(body?.source),
  messageLanguage: cleanOptionalString(body?.messageLanguage),
  preference: cleanOptionalString(body?.preference),
  status: cleanOptionalString(body?.status),
  tags: cleanOptionalString(body?.tags),
  note: cleanOptionalString(body?.note),
});

const buildCommunicationLogData = (payload) => ({
  clientId: payload?.clientId ? Number(payload.clientId) : null,
  clientName: cleanOptionalString(payload?.clientName),
  channel: cleanOptionalString(payload?.channel),
  templateName: cleanOptionalString(payload?.templateName),
  body: cleanOptionalString(payload?.body),
  createdAt: payload?.createdAt ? new Date(payload.createdAt) : undefined,
  payload,
});

const sanitizeClientRecord = (client, canViewContacts) => {
  if (!client) return client;
  if (canViewContacts) return client;

  return {
    ...client,
    phone: maskPhoneNumber(client.phone),
    email: maskEmail(client.email),
    instagram: client.instagram ? '***' : null,
    telegram: client.telegram ? '***' : null,
  };
};

const canAccessClient = async (req, clientId, db = prisma) => {
  if (hasPermission(req.auth, PERMISSIONS.CALENDAR_VIEW_ALL)) return true;
  if (!clientId) return false;
  const clientIds = await getScopedClientIds(db, req.auth);
  return clientIds.includes(Number(clientId));
};

const assertClientAccess = async (req, id, db = prisma) => {
  if (!(await canAccessClient(req, id, db))) {
    throw Object.assign(new Error('Доступ к клиенту запрещён'), {status: 403});
  }
};

// ==================== Client ====================
router.get('/clients', requirePermission(PERMISSIONS.CLIENTS_VIEW), async (req, res) => {
  try {
    const canViewAll = hasPermission(req.auth, PERMISSIONS.CALENDAR_VIEW_ALL);
    let where = {};
    if (!canViewAll) {
      const clientIds = await getScopedClientIds(prisma, req.auth);
      where = {id: {in: clientIds}};
    }

    const clients = await prisma.client.findMany({
      where,
      select: clientSelect,
      orderBy: { name: 'asc' },
    });

    const canViewContacts = hasPermission(req.auth, PERMISSIONS.CLIENTS_VIEW_CONTACTS);
    res.json({
      success: true,
      data: clients.map((c) => sanitizeClientRecord(c, canViewContacts)),
    });
  } catch (err) {
    console.error('Error fetching clients:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

router.post('/clients', requirePermission(PERMISSIONS.CLIENTS_MANAGE), async (req, res) => {
  const data = buildClientData(req.body);
  if (!data.name) {
    return res.status(400).json({ success: false, error: 'Client name is required' });
  }

  try {
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'create-client', async (tx) => {
      const saved = await tx.client.create({data, select: clientSelect});
      await recordAuditLog(tx, req, {
        action: 'create client',
        after: saved,
        before: null,
        entity: 'Client',
        entityId: saved.id,
      });
      return saved;
    });
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({success: true, data: sanitizeClientRecord(result, hasPermission(req.auth, PERMISSIONS.CLIENTS_VIEW_CONTACTS))});
  } catch (err) {
    const status = Number(err?.status) || 500;
    res.status(status).json({success: false, error: err.message || 'Failed to create client'});
  }
});

router.get('/clients/:id', requirePermission(PERMISSIONS.CLIENTS_VIEW), async (req, res) => {
  const id = Number(req.params.id);
  try {
    const canViewAll = hasPermission(req.auth, PERMISSIONS.CALENDAR_VIEW_ALL);
    if (!canViewAll && !req.auth?.employeeId) {
      return res.status(403).json({
        success: false,
        error: 'Доступ к карточке клиента закрыт: пользователь не привязан к сотруднику',
      });
    }

    const client = await prisma.client.findUnique({
      where: { id },
      select: {
        ...clientSelect,
      },
    });
    if (!client) {
      return res.status(404).json({ success: false, error: 'Client not found' });
    }

    if (!canViewAll) {
      if (!(await canAccessClient(req, id))) {
        return res.status(403).json({ success: false, error: 'Доступ к клиенту запрещён: нет общих визитов' });
      }
    }

    const canViewContacts = hasPermission(req.auth, PERMISSIONS.CLIENTS_VIEW_CONTACTS);
    res.json({
      success: true,
      data: sanitizeClientRecord(client, canViewContacts),
    });
  } catch (err) {
    console.error('Error fetching client by id:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

router.put('/clients/:id', requirePermission(PERMISSIONS.CLIENTS_MANAGE), async (req, res) => {
  const id = getRouteId(req, res);
  if (id === null) return;
  const body = req.body ?? {};
  const data = Object.fromEntries(
    Object.entries(buildClientData(body)).filter(([field]) => Object.hasOwn(body, field)),
  );
  const canViewContacts = hasPermission(req.auth, PERMISSIONS.CLIENTS_VIEW_CONTACTS);
  if (!canViewContacts && contactFields.some((field) => Object.hasOwn(data, field))) {
    return res.status(403).json({success: false, error: 'Доступ к изменению контактов запрещён'});
  }
  if (data.name === '' || !Object.keys(data).length) {
    return res.status(400).json({success: false, error: 'Client changes are invalid'});
  }

  try {
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'update-client', async (tx) => {
      await assertClientAccess(req, id, tx);
      const before = await tx.client.findUnique({where: {id}});
      if (!before) throw Object.assign(new Error('Client not found'), {status: 404});
      assertRecordVersion(before, parseRecordVersion(body.expectedUpdatedAt ?? body.updatedAt));
      const updated = await updateWithVersion(tx.client, {
        data: {...data, updatedAt: new Date(Math.max(Date.now(), before.updatedAt.getTime() + 1))},
        id,
        payload: {expectedUpdatedAt: before.updatedAt},
      });
      await recordAuditLog(tx, req, {
        action: 'update client',
        after: updated,
        before,
        entity: 'Client',
        entityId: id,
      });
      return updated;
    }, {runTransaction: runSerializableTransaction});
    if (replayed) {
      await assertClientAccess(req, id);
      res.set('Idempotency-Replayed', 'true');
    }
    res.json({success: true, data: sanitizeClientRecord(result, canViewContacts)});
  } catch (err) {
    const response = getHttpErrorResponse(err);
    res.status(response.status).json({success: false, error: response.message});
  }
});

router.delete('/clients/:id', requirePermission(PERMISSIONS.CLIENTS_DELETE), async (req, res) => {
  const id = getRouteId(req, res);
  if (id === null) return;
  try {
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'delete-client', async (tx) => {
      await assertClientAccess(req, id, tx);
      const expectedUpdatedAt = getRequestVersion(req);
      const record = await deleteWithVersion(tx.client, {expectedUpdatedAt, id});
      await recordAuditLog(tx, req, {
        action: 'delete/archive client',
        after: null,
        before: record,
        entity: 'Client',
        entityId: id,
      });
      return record;
    }, {runTransaction: runSerializableTransaction});
    if (replayed) res.set('Idempotency-Replayed', 'true');
    const data = hasPermission(req.auth, PERMISSIONS.CALENDAR_VIEW_ALL)
      ? sanitizeClientRecord(result, hasPermission(req.auth, PERMISSIONS.CLIENTS_VIEW_CONTACTS))
      : {id};
    res.json({success: true, data});
  } catch (err) {
    const response = getHttpErrorResponse(err);
    res.status(response.status).json({success: false, error: response.message});
  }
});

// ==================== Communication Log ====================
const sanitizeCommunicationLog = (log, canViewContacts) => {
  const base = withStoredId(log);
  if (canViewContacts || !base) return base;
  const p = base.payload && typeof base.payload === 'object' ? base.payload : {};
  return {
    ...base,
    recipient: maskPhoneNumber(maskEmail(base.recipient)),
    payload: {
      ...p,
      recipient: maskPhoneNumber(maskEmail(p.recipient)),
    },
  };
};

router.post('/communication-log', requirePermission(PERMISSIONS.CLIENTS_MANAGE), async (req, res) => {
  const data = buildCommunicationLogData(req.body ?? {});
  if (!data.clientName && !data.body) {
    return res.status(400).json({ success: false, error: 'Communication log entry is empty' });
  }
  if (data.clientId && !(await canAccessClient(req, data.clientId))) {
    return res.status(403).json({success: false, error: 'Доступ к клиенту запрещён'});
  }

  try {
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'create-communication-log', async (tx) => {
      const saved = await tx.communicationLog.create({data});
      await recordAuditLog(tx, req, {action: 'create communication log', after: saved, entity: 'CommunicationLog', entityId: saved.id});
      return withStoredId(saved);
    });
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({success: true, data: result});
  } catch (err) {
    const response = getHttpErrorResponse(err);
    res.status(response.status).json({success: false, error: response.message});
  }
});

router.get('/communication-log/:id', requirePermission(PERMISSIONS.CLIENTS_VIEW), async (req, res) => {
  const id = Number(req.params.id);
  const canViewContacts = hasPermission(req.auth, PERMISSIONS.CLIENTS_VIEW_CONTACTS);
  try {
    const record = await prisma.communicationLog.findUnique({ where: { id } });
    if (!record) return res.status(404).json({ success: false, error: 'Communication log not found' });
    if (record.clientId && !(await canAccessClient(req, record.clientId))) return res.status(403).json({success: false, error: 'Доступ к клиенту запрещён'});
    res.json({ success: true, data: sanitizeCommunicationLog(record, canViewContacts) });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.put('/communication-log/:id', requirePermission(PERMISSIONS.CLIENTS_MANAGE), async (req, res) => {
  const id = Number(req.params.id);
  const existing = await prisma.communicationLog.findUnique({where: {id}});
  if (!existing) return res.status(404).json({success: false, error: 'Communication log not found'});
  if (existing.clientId && !(await canAccessClient(req, existing.clientId))) return res.status(403).json({success: false, error: 'Доступ к клиенту запрещён'});
  const data = buildCommunicationLogData({ ...(req.body ?? {}), id });
  if (data.clientId && !(await canAccessClient(req, data.clientId))) return res.status(403).json({success: false, error: 'Доступ к клиенту запрещён'});
  try {
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'update-communication-log', async (tx) => {
      const saved = await updateWithVersion(tx.communicationLog, {data, id, payload: req.body});
      await recordAuditLog(tx, req, {action: 'update communication log', after: saved, before: existing, entity: 'CommunicationLog', entityId: id});
      return withStoredId(saved);
    });
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({success: true, data: result});
  } catch (err) {
    const response = getHttpErrorResponse(err);
    res.status(response.status).json({success: false, error: response.message});
  }
});

router.delete('/communication-log/:id', requirePermission(PERMISSIONS.CLIENTS_DELETE), async (req, res) => {
  const id = getRouteId(req, res);
  if (id === null) return;
  try {
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'delete-communication-log', async (tx) => {
      const existing = await tx.communicationLog.findUnique({where: {id}});
      if (!existing) throw Object.assign(new Error('Communication log not found'), {status: 404});
      if (existing.clientId && !(await canAccessClient(req, existing.clientId, tx))) {
        throw Object.assign(new Error('Доступ к клиенту запрещён'), {status: 403});
      }
      assertRecordVersion(existing, getRequestVersion(req));
      const deleted = await deleteWithVersion(tx.communicationLog, {id, expectedUpdatedAt: existing.updatedAt});
      await recordAuditLog(tx, req, {action: 'delete communication log', before: deleted, entity: 'CommunicationLog', entityId: id});
      return withStoredId(deleted);
    });
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({success: true, data: result});
  } catch (err) {
    const response = getHttpErrorResponse(err);
    res.status(response.status).json({success: false, error: response.message});
  }
});

router.get('/communication-log', requirePermission(PERMISSIONS.CLIENTS_VIEW), async (req, res) => {
  const canViewContacts = hasPermission(req.auth, PERMISSIONS.CLIENTS_VIEW_CONTACTS);
  try {
    const employeeId = Number(req.auth?.employeeId) || null;
    const canViewAll = hasPermission(req.auth, PERMISSIONS.CALENDAR_VIEW_ALL);
    const records = await prisma.communicationLog.findMany({
      where: canViewAll
        ? {}
        : employeeId
          ? {client: {visits: {some: {employeeId}}}}
          : {id: -1},
      orderBy: { createdAt: 'desc' },
    });
    res.json({ success: true, data: records.map((r) => sanitizeCommunicationLog(r, canViewContacts)) });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
