const express = require('express');
const path = require('path');
const {prisma} = require('../services/prismaClient');
const {isOwnerAuth, requirePermission, PERMISSIONS} = require('../middleware/auth');
const {buildAuditLogWhere, parseAuditLogQuery} = require('../domain/auditLogQuery');
const {recordErrorEvent, redactSensitiveData} = require('../services/loggingService');
const {sanitizeAuditSnapshot} = require('../domain/systemStateSecurity');
const {normalizeClientErrorReport} = require('../domain/clientErrorReport');
const {clientErrorLimiter} = require('../middleware/rateLimiter');
const {getWorkerStatus} = require('../services/notificationWorker');
const {getBackupTopologyStatus} = require('../services/backupService');
const {getDataRetentionStatus} = require('../services/dataRetentionService');
const {checkDataIntegrity} = require('../services/dataIntegrityService');
const {getDataIntegrityWorkerStatus} = require('../services/dataIntegrityWorker');

const router = express.Router();

router.post('/client-errors', clientErrorLimiter, async (req, res, next) => {
  try {
    const report = normalizeClientErrorReport(req.body, req.auth);
    if (!report) {
      return res.status(422).json({error: 'message is required'});
    }

    await recordErrorEvent(prisma, report);

    return res.status(204).end();
  } catch (error) {
    return next(error);
  }
});

const auditMetadataSelect = {id: true, action: true, actorId: true, createdAt: true, entity: true, entityId: true};
const publicAuditId = (id) => (/^\d+$/.test(id ?? '') ? id : null);
const summarizeWorker = ({active, isRunning, lastError, lastRunAt}) => ({
  active, isRunning, lastError: lastError ? 'Ошибка обработки' : null, lastRunAt,
});

router.get('/audit-logs', requirePermission(PERMISSIONS.LOGS_VIEW), async (req, res, next) => {
  try {
    const isOwner = isOwnerAuth(req.auth);
    const filters = parseAuditLogQuery(req.query);
    const records = await prisma.auditLog.findMany({
      where: buildAuditLogWhere(filters, {includePrivateIdentifiers: isOwner}),
      orderBy: {id: 'desc'},
      take: filters.limit + 1,
      ...(isOwner ? {} : {select: auditMetadataSelect}),
    });
    const hasMore = records.length > filters.limit;
    const items = records.slice(0, filters.limit);
    const nextCursor = hasMore ? String(items.at(-1)?.id || '') : null;
    if (!isOwner) {
      return res.json({
        items: items.map((item) => ({
          ...item,
          actorId: publicAuditId(item.actorId),
          entityId: publicAuditId(item.entityId),
        })),
        nextCursor,
        detailsRestricted: true,
      });
    }

    const numericActorIds = [...new Set(items
      .map((item) => Number(item.actorId))
      .filter((id) => Number.isInteger(id) && id > 0))];
    const users = numericActorIds.length
      ? await prisma.user.findMany({
          where: {id: {in: numericActorIds}},
          select: {email: true, id: true, name: true},
        })
      : [];
    const usersById = new Map(users.map((user) => [String(user.id), user]));

    return res.json({
      items: items.map((item) => ({
        ...item,
        ...(item.entity === 'SystemState' ? {
          before: sanitizeAuditSnapshot(item.entityId, item.before),
          after: sanitizeAuditSnapshot(item.entityId, item.after),
        } : {}),
        actor: usersById.get(String(item.actorId)) || null,
      })),
      nextCursor,
    });
  } catch (error) {
    return next(error);
  }
});

router.get('/error-events/summary', requirePermission(PERMISSIONS.LOGS_VIEW), async (req, res, next) => {
  try {
    const isOwner = isOwnerAuth(req.auth);
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const [errorCount24h, warningCount24h, pendingDeliveries, retryingDeliveries, failedDeliveries24h, recent] = await Promise.all([
      prisma.errorEvent.count({where: {createdAt: {gte: since}, severity: 'error'}}),
      prisma.errorEvent.count({where: {createdAt: {gte: since}, severity: 'warning'}}),
      prisma.notificationDelivery.count({where: {status: 'pending'}}),
      prisma.notificationDelivery.count({where: {status: 'retrying'}}),
      prisma.notificationDelivery.count({where: {status: 'failed', updatedAt: {gte: since}}}),
      isOwner ? prisma.errorEvent.findMany({
        orderBy: {id: 'desc'},
        select: {context: true, createdAt: true, id: true, message: true, severity: true, source: true, stack: true},
        take: 12,
      }) : [],
    ]);

    const retention = getDataRetentionStatus();
    const worker = getWorkerStatus();
    res.json({
      detailsRestricted: !isOwner,
      counts: {errorCount24h, failedDeliveries24h, pendingDeliveries, retryingDeliveries, warningCount24h},
      recent: recent.map((event) => ({
        ...event,
        context: redactSensitiveData(event.context),
        stack: redactSensitiveData(event.stack),
      })),
      retention: isOwner ? retention : {
        ...summarizeWorker(retention),
        lastResult: retention.lastResult ? {totalDeleted: retention.lastResult.totalDeleted} : null,
      },
      worker: isOwner ? worker : summarizeWorker(worker),
    });
  } catch (error) {
    next(error);
  }
});

router.get('/backup/status', requirePermission(PERMISSIONS.LOGS_VIEW), (_req, res, next) => {
  try {
    const backupDir = path.resolve(__dirname, '..', process.env.BACKUP_DIR || 'backups');
    const staleAfterHours = Math.max(1, Number(process.env.BACKUP_STALE_AFTER_HOURS) || 30);
    const restoreDrillStaleAfterDays = Math.max(1, Number(process.env.RESTORE_DRILL_STALE_AFTER_DAYS) || 35);
    const status = getBackupTopologyStatus(backupDir, {
      mirrorDir: process.env.BACKUP_MIRROR_DIR,
      restoreDrillStaleAfterDays,
      staleAfterHours,
    });
    res.json({
      ...status,
      latest: status.latest ? {...status.latest, name: undefined} : null,
      daily: {...status.daily, latest: status.daily?.latest ? {...status.daily.latest, name: undefined} : null},
      mirror: status.mirror?.latest
        ? {...status.mirror, latest: {...status.mirror.latest, name: undefined}, daily: {...status.mirror.daily, latest: status.mirror.daily?.latest ? {...status.mirror.daily.latest, name: undefined} : null}}
        : status.mirror,
      restoreDrill: status.restoreDrill?.available
        ? {...status.restoreDrill, databaseName: undefined}
        : status.restoreDrill,
    });
  } catch (error) {
    next(error);
  }
});

router.get('/data-integrity/status', requirePermission(PERMISSIONS.LOGS_VIEW), async (req, res, next) => {
  try {
    const report = await checkDataIntegrity(prisma);
    const automation = getDataIntegrityWorkerStatus();
    if (isOwnerAuth(req.auth)) return res.json({...report, automation});
    const checks = Object.fromEntries(Object.entries(report.checks).map(([key, {count, severity}]) =>
      [key, {count, severity}],
    ));
    return res.json({...report, checks, automation: summarizeWorker(automation)});
  } catch (error) {
    next(error);
  }
});

module.exports = router;
