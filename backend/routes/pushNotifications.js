const express = require('express');
const {prisma} = require('../services/prismaClient');
const {requirePermission} = require('../middleware/auth');
const {PERMISSIONS} = require('../constants/permissions');
const {recordAuditLog, recordErrorEvent} = require('../services/loggingService');
const {executeIdempotentMutation} = require('../services/idempotencyService');
const {getWorkerStatus, runWorkerCycle} = require('../services/notificationWorker');
const {
  getVapidConfiguration,
  isWebPushConfigured,
  sendPushToUser,
} = require('../services/webPushService');

const router = express.Router();
const testRequestTimes = new Map();
const TEST_RATE_LIMIT_MS = 30 * 1000;
const PREFERENCE_FIELDS = [
  'pushNewVisits',
  'pushVisitCancelled',
  'pushVisitRescheduled',
  'pushImportantTasks',
  'pushOverdueTasks',
];

const cleanString = (value) => String(value ?? '').trim();

const resolveAuthenticatedUser = async (req) => {
  const rawId = req.auth?.sub || req.auth?.id;
  const numericId = Number(rawId);
  const email = cleanString(req.auth?.email).toLowerCase();
  const user = Number.isInteger(numericId) && numericId > 0
    ? await prisma.user.findUnique({where: {id: numericId}})
    : email
      ? await prisma.user.findUnique({where: {email}})
      : null;

  if (!user || !user.isActive) {
    const error = new Error('Push requires an active database user');
    error.status = 409;
    throw error;
  }
  return user;
};

const parseSubscription = (body = {}) => {
  const subscription = body.subscription && typeof body.subscription === 'object'
    ? body.subscription
    : body;
  const endpoint = cleanString(subscription.endpoint);
  const p256dh = cleanString(subscription.keys?.p256dh || subscription.p256dh);
  const auth = cleanString(subscription.keys?.auth || subscription.auth);
  if (!endpoint || !p256dh || !auth) {
    const error = new Error('Invalid Push subscription');
    error.status = 422;
    throw error;
  }
  return {auth, endpoint, p256dh};
};

const handleError = async (req, res, error, source) => {
  const status = Number(error?.status) || 500;
  if (status >= 500) {
    await recordErrorEvent(prisma, {
      context: {path: req.originalUrl, userId: req.auth?.sub || req.auth?.id || null},
      error,
      message: error.message,
      source,
    }).catch(() => {});
  }
  res.status(status).json({success: false, error: error.message || 'Push request failed'});
};

router.get('/push/config', async (req, res) => {
  try {
    await resolveAuthenticatedUser(req);
    const config = getVapidConfiguration();
    res.json({
      success: true,
      data: {configured: isWebPushConfigured(), publicKey: config.publicKey || null},
    });
  } catch (error) {
    await handleError(req, res, error, 'push.config');
  }
});

router.get('/push/preferences', async (req, res) => {
  try {
    const user = await resolveAuthenticatedUser(req);
    const preferences = await prisma.user.findUnique({select: Object.fromEntries(PREFERENCE_FIELDS.map((field) => [field, true])), where: {id: user.id}});
    res.json({success: true, data: preferences});
  } catch (error) {
    await handleError(req, res, error, 'push.preferences.read');
  }
});

router.put('/push/preferences', async (req, res) => {
  try {
    const user = await resolveAuthenticatedUser(req);
    const data = {};
    for (const field of PREFERENCE_FIELDS) {
      if (Object.prototype.hasOwnProperty.call(req.body || {}, field)) {
        if (typeof req.body[field] !== 'boolean') {
          const error = new Error(`${field} must be boolean`);
          error.status = 422;
          throw error;
        }
        data[field] = req.body[field];
      }
    }
    const select = Object.fromEntries(PREFERENCE_FIELDS.map((field) => [field, true]));
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'update-push-preferences', async (tx) => {
      const before = await tx.user.findUnique({select, where: {id: user.id}});
      const preferences = await tx.user.update({data, select, where: {id: user.id}});
      await recordAuditLog(tx, req, {action: 'update push preferences', after: preferences, before, entity: 'User', entityId: user.id});
      return preferences;
    });
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({success: true, data: result});
  } catch (error) {
    await handleError(req, res, error, 'push.preferences.update');
  }
});

router.post('/push/subscription/status', async (req, res) => {
  try {
    const user = await resolveAuthenticatedUser(req);
    const endpoint = cleanString(req.body?.endpoint);
    const subscription = endpoint
      ? await prisma.pushSubscription.findFirst({where: {endpoint, isActive: true, userId: user.id}})
      : null;
    res.json({success: true, data: {active: Boolean(subscription), subscriptionId: subscription?.id || null}});
  } catch (error) {
    await handleError(req, res, error, 'push.status');
  }
});

router.post('/push/subscriptions', async (req, res) => {
  try {
    const user = await resolveAuthenticatedUser(req);
    const input = parseSubscription(req.body);
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'register-push-subscription', async (tx) => {
      const existing = await tx.pushSubscription.findUnique({select: {userId: true}, where: {endpoint: input.endpoint}});
      if (existing && existing.userId !== user.id) {
        const error = new Error('Push subscription belongs to another user');
        error.status = 409;
        throw error;
      }
      const metadata = {deviceName: cleanString(req.body?.deviceName) || null, platform: cleanString(req.body?.platform) || null, userAgent: cleanString(req.headers['user-agent']) || null};
      const subscription = await tx.pushSubscription.upsert({
        create: {...input, ...metadata, userId: user.id},
        update: {auth: input.auth, ...metadata, failureCount: 0, isActive: true, lastError: null, lastErrorAt: null, p256dh: input.p256dh, userId: user.id},
        where: {endpoint: input.endpoint},
      });
      const response = {active: true, subscriptionId: subscription.id};
      await recordAuditLog(tx, req, {action: 'register push subscription', after: {id: subscription.id, platform: subscription.platform, userId: user.id}, before: null, entity: 'PushSubscription', entityId: subscription.id});
      return response;
    });
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({success: true, data: result});
  } catch (error) {
    await handleError(req, res, error, 'push.subscribe');
  }
});

router.delete('/push/subscriptions', async (req, res) => {
  try {
    const user = await resolveAuthenticatedUser(req);
    const endpoint = cleanString(req.body?.endpoint);
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'disable-push-subscription', async (tx) => {
      const existing = endpoint ? await tx.pushSubscription.findFirst({where: {endpoint, userId: user.id}}) : null;
      if (existing) {
        await tx.pushSubscription.update({data: {isActive: false, lastUsedAt: new Date()}, where: {id: existing.id}});
        await recordAuditLog(tx, req, {action: 'disable push subscription', after: {active: false}, before: {active: existing.isActive, id: existing.id}, entity: 'PushSubscription', entityId: existing.id});
      }
      return {active: false};
    });
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({success: true, data: result});
  } catch (error) {
    await handleError(req, res, error, 'push.unsubscribe');
  }
});

router.post('/push/test', async (req, res) => {
  try {
    const user = await resolveAuthenticatedUser(req);
    const now = Date.now();
    const lastRequestAt = testRequestTimes.get(user.id) || 0;
    if (now - lastRequestAt < TEST_RATE_LIMIT_MS) {
      return res.status(429).json({success: false, error: 'Подождите 30 секунд перед повторным тестом'});
    }
    testRequestTimes.set(user.id, now);
    const result = await sendPushToUser(prisma, user.id, {
      body: 'Тестовое уведомление успешно доставлено!',
      tag: `nuar-test-${now}`,
      title: 'Nuarr CRM 🖤',
      ttl: 300,
      type: 'web-push-test',
      url: '/',
    });
    const success = result.sent > 0;
    const status = result.total === 0 ? 409 : success ? 200 : 502;
    res.status(status).json({
      success,
      data: result,
      error: result.total === 0
        ? 'Нет активных Push-подписок'
        : success
          ? undefined
          : 'Тестовое уведомление не доставлено',
    });
  } catch (error) {
    await handleError(req, res, error, 'push.test');
  }
});

router.get('/push/diagnostics', requirePermission(PERMISSIONS.USERS_MANAGE), async (req, res) => {
  try {
    const vapidConfig = getVapidConfiguration();
    const configured = isWebPushConfigured();
    const now = new Date();
    const oneDayAgo = new Date(Date.now() - 24 * 3600 * 1000);

    const [
      activeSubscriptions,
      inactiveSubscriptions,
      pendingDeliveries,
      retryingDeliveries,
      sentDeliveries24h,
      failedDeliveries24h,
      recentDeliveries,
      staffUsers,
    ] = await Promise.all([
      prisma.pushSubscription.count({where: {isActive: true}}),
      prisma.pushSubscription.count({where: {isActive: false}}),
      prisma.notificationDelivery.count({where: {channel: 'web_push', status: 'pending'}}),
      prisma.notificationDelivery.count({where: {channel: 'web_push', status: 'retrying'}}),
      prisma.notificationDelivery.count({where: {channel: 'web_push', status: 'sent', sentAt: {gte: oneDayAgo}}}),
      prisma.notificationDelivery.count({where: {channel: 'web_push', status: 'failed', updatedAt: {gte: oneDayAgo}}}),
      prisma.notificationDelivery.findMany({
        orderBy: {createdAt: 'desc'},
        select: {
          attempts: true,
          createdAt: true,
          errorMessage: true,
          id: true,
          recipient: true,
          scheduledAt: true,
          sentAt: true,
          status: true,
          templateKey: true,
        },
        take: 15,
        where: {channel: 'web_push'},
      }),
      prisma.user.findMany({
        select: {
          _count: {select: {pushSubscriptions: {where: {isActive: true}}}},
          email: true,
          employeeId: true,
          id: true,
          name: true,
          pushImportantTasks: true,
          pushNewVisits: true,
          pushOverdueTasks: true,
          pushVisitCancelled: true,
          pushVisitRescheduled: true,
          role: true,
        },
        where: {isActive: true},
      }),
    ]);

    res.json({
      success: true,
      data: {
        configured,
        counts: {
          activeSubscriptions,
          failedDeliveries24h,
          inactiveSubscriptions,
          pendingDeliveries,
          retryingDeliveries,
          sentDeliveries24h,
        },
        recentDeliveries,
        staffUsers: staffUsers.map((u) => ({
          activeSubscriptionsCount: u._count?.pushSubscriptions ?? 0,
          email: u.email,
          employeeId: u.employeeId,
          id: u.id,
          name: u.name,
          preferences: {
            pushImportantTasks: u.pushImportantTasks,
            pushNewVisits: u.pushNewVisits,
            pushOverdueTasks: u.pushOverdueTasks,
            pushVisitCancelled: u.pushVisitCancelled,
            pushVisitRescheduled: u.pushVisitRescheduled,
          },
          role: u.role,
        })),
        timestamp: now.toISOString(),
        vapid: {
          hasPrivateKey: Boolean(vapidConfig.privateKey),
          hasPublicKey: Boolean(vapidConfig.publicKey),
          subject: vapidConfig.subject || null,
        },
        worker: getWorkerStatus(),
      },
    });
  } catch (error) {
    await handleError(req, res, error, 'push.diagnostics');
  }
});

router.post('/push/process-queue', requirePermission(PERMISSIONS.USERS_MANAGE), async (req, res) => {
  try {
    const result = await runWorkerCycle(prisma, {limit: Number(req.body?.limit) || 50});
    res.json({success: true, data: result});
  } catch (error) {
    await handleError(req, res, error, 'push.process-queue');
  }
});

module.exports = router;
