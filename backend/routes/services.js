const express = require('express');
const router = express.Router();
const {prisma} = require('../services/prismaClient');
const { requirePermission, hasPermission, PERMISSIONS } = require('../middleware/auth');
const {resolveScopedEmployee, serviceIsAssignedToEmployee} = require('../utils/employeeScope');
const {recordAuditLog} = require('../services/loggingService');
const {executeIdempotentMutation} = require('../services/idempotencyService');
const {
  deleteWithVersion,
  getRequestVersion,
  updateWithVersion,
} = require('../domain/optimisticConcurrency');
const {
  respond,
  cleanOptionalString,
  getRouteId,
  withStoredId,
} = require('../utils/crudHelpers');


const firstServiceVariant = (variants) => {
  if (!Array.isArray(variants)) {
    return null;
  }

  return (
    variants.find(
      (variant) =>
        Number(variant?.duration) > 0 || Number(variant?.price) > 0,
    ) ?? null
  );
};

const buildServiceData = (payload) => {
  const variants = Array.isArray(payload?.variants) ? payload.variants : [];
  const firstVariant = firstServiceVariant(variants);

  return {
    name: String(payload?.name ?? '').trim(),
    category: cleanOptionalString(payload?.category),
    description: cleanOptionalString(payload?.description),
    color: cleanOptionalString(payload?.color),
    variants,
    status: cleanOptionalString(payload?.status),
    bookingSettings: payload?.bookingSettings ?? null,
    buffers: {
      afterEnabled: payload?.siteBookingBufferAfterEnabled === true,
      afterMinutes: Math.max(0, Number(payload?.siteBookingBufferAfterMinutes) || 0),
      beforeEnabled: payload?.siteBookingBufferBeforeEnabled === true,
      beforeMinutes: Math.max(0, Number(payload?.siteBookingBufferBeforeMinutes) || 0),
    },
    siteVisible:
      typeof payload?.siteVisible === 'boolean'
        ? payload.siteVisible
        : typeof payload?.siteBookingEnabled === 'boolean'
          ? payload.siteBookingEnabled
          : null,
    price: firstVariant ? Number(firstVariant.price) || null : null,
    durationMin: firstVariant ? Number(firstVariant.duration) || null : null,
    sortOrder:
      payload?.sortOrder !== undefined && payload?.sortOrder !== null
        ? Number(payload.sortOrder) || 0
        : null,
    payload,
  };
};

const buildPackageData = (payload) => ({
  name: String(payload?.name ?? '').trim(),
  service: cleanOptionalString(payload?.service),
  visitsCount:
    payload?.visitsCount !== undefined && payload?.visitsCount !== null
      ? Number(payload.visitsCount) || 0
      : null,
  price:
    payload?.price !== undefined && payload?.price !== null
      ? Number(payload.price) || 0
      : null,
  validityDays:
    payload?.validityDays !== undefined && payload?.validityDays !== null
      ? Number(payload.validityDays) || 0
      : null,
  status: cleanOptionalString(payload?.status),
  active: payload?.active !== false,
  payload,
});

// ==================== Service ====================
router.post('/services', requirePermission(PERMISSIONS.CATALOG_MANAGE), async (req, res) => {
  const data = buildServiceData(req.body ?? {});
  if (!data.name) {
    return res.status(400).json({ success: false, error: 'Service name is required' });
  }

  try {
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'create-service', async (tx) => {
      const saved = withStoredId(await tx.service.create({data}));
      await recordAuditLog(tx, req, {
        action: 'create service',
        after: saved,
        before: null,
        entity: 'Service',
        entityId: saved.id,
      });
      return saved;
    });
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({success: true, data: result});
  } catch (err) {
    const status = Number(err?.status) || 500;
    res.status(status).json({success: false, error: err.message || 'Failed to create service'});
  }
});

router.patch('/services/reorder', requirePermission(PERMISSIONS.CATALOG_MANAGE), async (req, res) => {
  const ids = Array.isArray(req.body?.ids)
    ? req.body.ids.map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0)
    : [];

  if (ids.length === 0 || new Set(ids).size !== ids.length) {
    return res.status(400).json({ success: false, error: 'Service ids are required' });
  }

  try {
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'reorder-services', async (tx) => {
      const before = await tx.service.findMany({where: {id: {in: ids}}});
      if (before.length !== ids.length) {
        const error = new Error('Service not found');
        error.status = 404;
        throw error;
      }
      for (const [index, id] of ids.entries()) {
        await tx.service.update({where: {id}, data: {sortOrder: index}});
      }
      const records = await tx.service.findMany({
        orderBy: [{sortOrder: 'asc'}, {name: 'asc'}, {id: 'asc'}],
      });
      await recordAuditLog(tx, req, {
        action: 'reorder services',
        after: ids,
        before: before.sort((a, b) => a.sortOrder - b.sortOrder).map((service) => service.id),
        entity: 'Service',
        entityId: null,
      });
      return records.map(withStoredId);
    });
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({success: true, data: result});
  } catch (err) {
    console.error('Service reorder error:', err);
    res.status(Number(err?.status) || 500).json({ success: false, error: err.message || 'Failed to reorder services' });
  }
});

router.patch('/services/categories', requirePermission(PERMISSIONS.CATALOG_MANAGE), async (req, res) => {
  const updates = Array.isArray(req.body?.updates) ? req.body.updates : [];
  if (updates.length === 0 || updates.length > 200) {
    return res.status(400).json({success: false, error: 'Service category updates are required'});
  }

  const ids = updates.map((item) => Number(item?.id));
  if (
    ids.some((id) => !Number.isInteger(id) || id <= 0) ||
    new Set(ids).size !== ids.length
  ) {
    return res.status(400).json({success: false, error: 'Service category update ids are invalid'});
  }

  try {
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'update-service-categories', async (tx) => {
      const saved = [];
      for (const item of updates) {
        const id = Number(item.id);
        const before = await tx.service.findUnique({where: {id}});
        if (!before) {
          const error = new Error('Service not found');
          error.status = 404;
          throw error;
        }

        const data = buildServiceData({...item, id});
        if (!data.name) {
          const error = new Error('Service name is required');
          error.status = 400;
          throw error;
        }

        const service = await updateWithVersion(tx.service, {
          data,
          id,
          payload: item,
        });
        await recordAuditLog(tx, req, {
          action: 'update service category',
          after: withStoredId(service),
          before: withStoredId(before),
          entity: 'Service',
          entityId: id,
        });
        saved.push(withStoredId(service));
      }
      return saved;
    });

    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({success: true, data: result});
  } catch (err) {
    const status = Number(err?.status) || 500;
    res.status(status).json({success: false, error: err.message || 'Failed to update service categories'});
  }
});

router.get('/services/:id', requirePermission(PERMISSIONS.CATALOG_VIEW), async (req, res) => {
  const id = Number(req.params.id);
  try {
    const service = await prisma.service.findUnique({where: {id}});
    if (!service) return res.status(404).json({success: false, error: 'Service not found'});
    if (!hasPermission(req.auth, PERMISSIONS.CALENDAR_VIEW_ALL)) {
      const employee = await resolveScopedEmployee(prisma, req.auth);
      if (!employee || !serviceIsAssignedToEmployee(service, employee)) {
        return res.status(403).json({success: false, error: 'Услуга не назначена этому сотруднику'});
      }
    }
    return res.json({success: true, data: withStoredId(service)});
  } catch (err) {
    return res.status(500).json({success: false, error: err.message});
  }
});

router.put('/services/:id', requirePermission(PERMISSIONS.CATALOG_MANAGE), async (req, res) => {
  const id = Number(req.params.id);
  const data = buildServiceData({ ...(req.body ?? {}), id });
  if (!data.name) {
    return res.status(400).json({ success: false, error: 'Service name is required' });
  }

  try {
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'update-service', async (tx) => {
      const before = await tx.service.findUnique({where: {id}});
      if (!before) {
        const error = new Error('Service not found');
        error.status = 404;
        throw error;
      }
      const saved = withStoredId(await updateWithVersion(tx.service, {data, id, payload: req.body}));
      await recordAuditLog(tx, req, {action: 'update service', after: saved, before: withStoredId(before), entity: 'Service', entityId: id});
      return saved;
    });
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({success: true, data: result});
  } catch (err) {
    res.status(Number(err?.status) || 500).json({success: false, error: err.message || 'Failed to update service'});
  }
});

router.delete('/services/:id', requirePermission(PERMISSIONS.CATALOG_MANAGE), async (req, res) => {
  const id = getRouteId(req, res);
  if (id === null) return;
  try {
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'delete-service', async (tx) => {
      const deleted = withStoredId(await deleteWithVersion(tx.service, {expectedUpdatedAt: getRequestVersion(req), id}));
      await recordAuditLog(tx, req, {action: 'delete service', after: null, before: deleted, entity: 'Service', entityId: id});
      return deleted;
    });
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({success: true, data: result});
  } catch (err) {
    res.status(Number(err?.status) || 500).json({success: false, error: err.message || 'Failed to delete service'});
  }
});

router.get('/services', requirePermission(PERMISSIONS.CATALOG_VIEW), async (req, res) => {
  try {
    const records = await prisma.service.findMany({
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }, { id: 'asc' }],
    });
    if (hasPermission(req.auth, PERMISSIONS.CALENDAR_VIEW_ALL)) {
      return res.json({success: true, data: records.map(withStoredId)});
    }
    const employee = await resolveScopedEmployee(prisma, req.auth);
    const visible = employee ? records.filter((service) => serviceIsAssignedToEmployee(service, employee)) : [];
    return res.json({success: true, data: visible.map(withStoredId)});
  } catch (err) {
    console.error('Service list error:', err);
    return res.status(500).json({success: false, error: err.message});
  }
});

// ==================== Package ====================
router.post('/packages', requirePermission(PERMISSIONS.CATALOG_MANAGE), async (req, res) => {
  const data = buildPackageData(req.body ?? {});
  if (!data.name) {
    return res.status(400).json({ success: false, error: 'Package name is required' });
  }

  try {
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'create-package-template', async (tx) => {
      const saved = withStoredId(await tx.package.create({data}));
      await recordAuditLog(tx, req, {
        action: 'create package',
        after: saved,
        before: null,
        entity: 'Package',
        entityId: saved.id,
      });
      return saved;
    });
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({success: true, data: result});
  } catch (err) {
    const status = Number(err?.status) || 500;
    res.status(status).json({success: false, error: err.message || 'Failed to create package'});
  }
});

router.get('/packages/:id', requirePermission(PERMISSIONS.CATALOG_VIEW), (req, res) => {
  const id = Number(req.params.id);
  respond(res, prisma.package.findUnique({ where: { id } }).then(withStoredId));
});

router.put('/packages/:id', requirePermission(PERMISSIONS.CATALOG_MANAGE), async (req, res) => {
  const id = Number(req.params.id);
  const data = buildPackageData({ ...(req.body ?? {}), id });
  if (!data.name) {
    return res.status(400).json({ success: false, error: 'Package name is required' });
  }

  try {
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'update-package-template', async (tx) => {
      const before = await tx.package.findUnique({where: {id}});
      if (!before) {
        const error = new Error('Package not found');
        error.status = 404;
        throw error;
      }
      const saved = withStoredId(await updateWithVersion(tx.package, {data, id, payload: req.body}));
      await recordAuditLog(tx, req, {action: 'update package', after: saved, before: withStoredId(before), entity: 'Package', entityId: id});
      return saved;
    });
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({success: true, data: result});
  } catch (err) {
    res.status(Number(err?.status) || 500).json({success: false, error: err.message || 'Failed to update package'});
  }
});

router.delete('/packages/:id', requirePermission(PERMISSIONS.CATALOG_MANAGE), async (req, res) => {
  const id = getRouteId(req, res);
  if (id === null) return;
  try {
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'delete-package-template', async (tx) => {
      const deleted = withStoredId(await deleteWithVersion(tx.package, {expectedUpdatedAt: getRequestVersion(req), id}));
      await recordAuditLog(tx, req, {action: 'delete package', after: null, before: deleted, entity: 'Package', entityId: id});
      return deleted;
    });
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({success: true, data: result});
  } catch (err) {
    res.status(Number(err?.status) || 500).json({success: false, error: err.message || 'Failed to delete package'});
  }
});

router.get('/packages', requirePermission(PERMISSIONS.CATALOG_VIEW), (req, res) => {
  respond(res, prisma.package.findMany({ orderBy: { name: 'asc' } }).then((records) => records.map(withStoredId)));
});

module.exports = router;
