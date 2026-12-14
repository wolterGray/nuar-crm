const express = require('express');
const {prisma} = require('../services/prismaClient');
const { requirePermission, hasPermission, PERMISSIONS } = require('../middleware/auth');
const path = require('path');
const { recordAuditLog, recordErrorEvent } = require('../services/loggingService');
const {
  ASSET_DIR,
  ASSET_FILES,
  getPublicLoyaltyCardDesign,
} = require('../services/loyaltyCardDesign');
const {
  applyTransaction,
  buildPublicUrl,
  createCardForClient,
  createUniquePublicCode,
  createUniqueTokenPayload,
  findCardByPublicIdentifier,
  findCardForClient,
  getClubCollectionsForClient,
  getActorUserId,
  getPublicCardByToken,
  listRewardTemplates,
  openChest,
  redeemRewardAndReissue,
  redeemIssuedReward,
  saveRewardTemplate,
  serializeCard,
  serializeChest,
  serializeReward,
  serializeRewardTemplate,
  serializeTransaction,
  validationError,
} = require('../services/loyaltyService');
const { getHttpErrorResponse } = require('../utils/httpErrors');
const {executeIdempotentMutation} = require('../services/idempotencyService');
const {assertRecordVersion, deleteWithVersion, getRequestVersion} = require('../domain/optimisticConcurrency');

const {getScopedClientIds} = require('../utils/employeeScope');
const router = express.Router();
const publicRouter = express.Router();
const requireLoyaltyAdmin = requirePermission(PERMISSIONS.CATALOG_MANAGE);

const PUBLIC_RATE_LIMIT_WINDOW_MS = 60 * 1000;
const PUBLIC_RATE_LIMIT_MAX = 20;
const publicHits = new Map();

const getIp = (req) =>
  String(req.headers['x-forwarded-for'] || req.ip || req.socket?.remoteAddress || 'unknown')
    .split(',')[0]
    .trim();

const publicRateLimit = (req, res, next) => {
  const now = Date.now();
  const ip = getIp(req);
  const bucket = publicHits.get(ip) || { count: 0, resetAt: now + PUBLIC_RATE_LIMIT_WINDOW_MS };
  if (bucket.resetAt <= now) {
    bucket.count = 0;
    bucket.resetAt = now + PUBLIC_RATE_LIMIT_WINDOW_MS;
  }
  bucket.count += 1;
  publicHits.set(ip, bucket);

  if (bucket.count > PUBLIC_RATE_LIMIT_MAX) {
    res.set('Retry-After', String(Math.ceil((bucket.resetAt - now) / 1000)));
    return res.status(429).json({ success: false, error: 'Card unavailable' });
  }

  return next();
};

const sendRouteError = async (req, res, error, source = 'loyalty') => {
  const response = getHttpErrorResponse(error);
  await recordErrorEvent(prisma, {
    context: {
      params: req.params,
      path: req.originalUrl,
    },
    error,
    message: error.message,
    source,
  });
  res.status(response.status).json({ success: false, error: response.message });
};

const parseId = (value, fieldName = 'id') => {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) {
    throw validationError(`${fieldName} is invalid`);
  }
  return id;
};

const forbiddenError = () => {
  const error = new Error('Доступ к клубной карте запрещён');
  error.status = 403;
  return error;
};

const canAccessClient = async (db, req, clientId) => {
  if (hasPermission(req.auth, PERMISSIONS.CALENDAR_VIEW_ALL)) return true;
  if (!clientId) return false;
  const clientIds = await getScopedClientIds(db, req.auth);
  return clientIds.includes(Number(clientId));
};

const requireClientAccess = async (db, req, clientId) => {
  if (!(await canAccessClient(db, req, clientId))) throw forbiddenError();
};

const requireCardAccess = async (db, req, cardId) => {
  const card = await db.loyaltyCard.findUnique({where: {id: cardId}, select: {clientId: true}});
  if (!card) throw validationError('Loyalty card not found', 404);
  await requireClientAccess(db, req, card.clientId);
  return card;
};

const buildLoyaltyCardsWhere = (auth, {search = '', status = 'all', reward = 'all'} = {}, scopedClientIds = []) => {
  const clientFilters = [];

  if (!hasPermission(auth, PERMISSIONS.CALENDAR_VIEW_ALL)) {
    if (!auth?.employeeId) return {id: -1};
    clientFilters.push({id: {in: scopedClientIds}});
  }

  if (search) {
    clientFilters.push({
      OR: [
        {name: {contains: search, mode: 'insensitive'}},
        {phone: {contains: search, mode: 'insensitive'}},
        {messageName: {contains: search, mode: 'insensitive'}},
      ],
    });
  }

  return {
    ...(clientFilters.length ? {client: {AND: clientFilters}} : {}),
    ...(status === 'active' ? {isActive: true} : {}),
    ...(status === 'inactive' ? {isActive: false} : {}),
    ...(status === 'archived' ? {archivedAt: {not: null}} : {}),
    ...(reward === 'available' ? {rewardAvailable: true} : {}),
  };
};

const requireReason = (value, fieldName = 'description') => {
  const description = String(value ?? '').trim();
  if (!description) {
    throw validationError(`${fieldName} is required`);
  }
  return description;
};

const recordLoyaltyAudit = (tx, req, { action, after = null, before = null, entityId = null }) =>
  recordAuditLog(tx, req, {
    action,
    after,
    before,
    entity: 'LoyaltyCard',
    entityId,
  });

const serializeAppliedTransaction = (result) => ({
  card: serializeCard(result.card),
  transaction: serializeTransaction(result.transaction),
});

const serializeAdminCard = (card) => ({
  ...serializeCard(card),
  client: card.client
    ? {
        id: card.client.id,
        name: card.client.name,
        phone: card.client.phone,
        smsName: card.client.messageName,
      }
    : null,
});

publicRouter.get('/loyalty/design', (_req, res) => {
  res.set('Cross-Origin-Resource-Policy', 'cross-origin');
  res.set('Cache-Control', 'public, max-age=300, stale-while-revalidate=86400');
  return res.json({ success: true, data: getPublicLoyaltyCardDesign(_req) });
});

publicRouter.get('/loyalty/design/assets/:file', (req, res) => {
  const file = String(req.params.file || '');
  if (!Object.values(ASSET_FILES).includes(file)) {
    return res.status(404).end();
  }

  res.set('Access-Control-Allow-Origin', '*');
  res.set('Cross-Origin-Resource-Policy', 'cross-origin');
  res.set('Cache-Control', 'public, max-age=31536000, immutable');
  return res.sendFile(path.join(ASSET_DIR, file));
});

publicRouter.get('/loyalty/:token', publicRateLimit, async (req, res) => {
  res.set('X-Robots-Tag', 'noindex, nofollow');
  res.set('Cache-Control', 'private, no-store');

  try {
    const data = await getPublicCardByToken(prisma, req.params.token);
    if (!data) {
      return res.status(404).json({
        success: false,
        error: 'Card unavailable',
        data: {
          cardStatus: 'unavailable',
        },
      });
    }

    return res.json({ success: true, data });
  } catch (error) {
    console.error('Public loyalty card error:', error.message);
    return res.status(404).json({
      success: false,
      error: 'Card unavailable',
      data: {
        cardStatus: 'unavailable',
      },
    });
  }
});

publicRouter.post('/loyalty/:token/chests/:chestId/open', publicRateLimit, async (req, res) => {
  res.set('X-Robots-Tag', 'noindex, nofollow');
  res.set('Cache-Control', 'private, no-store');

  try {
    const token = String(req.params.token || '').trim();
    const chestId = parseId(req.params.chestId, 'chestId');
    const card = await findCardByPublicIdentifier(prisma, token, {
      select: { clientId: true, isActive: true },
    });
    if (!card || !card.isActive) {
      return res.status(404).json({ success: false, error: 'Card unavailable' });
    }
    const result = await prisma.$transaction((tx) => openChest(tx, chestId, { clientId: card.clientId }));
    return res.json({
      success: true,
      data: {
        chest: serializeChest(result.chest),
        reward: serializeReward(result.reward),
      },
    });
  } catch (error) {
    await sendRouteError(req, res, error, 'public-loyalty');
  }
});

router.post('/loyalty/cards/:clientId/create', async (req, res) => {
  try {
    const clientId = parseId(req.params.clientId, 'clientId');
    await requireClientAccess(prisma, req, clientId);
    const cardLanguage = req.body?.cardLanguage;
    const {replayed, result} = await executeIdempotentMutation(
      prisma,
      req,
      'create-loyalty-card',
      async (tx) => {
      const created = await createCardForClient(tx, clientId, { cardLanguage });
      await recordLoyaltyAudit(tx, req, {
        action: 'create loyalty card',
        after: serializeCard(created.card),
        entityId: created.card.id,
      });
      return created;
      },
    );
    if (replayed) res.set('Idempotency-Replayed', 'true');

    res.status(201).json({
      success: true,
      data: {
        card: serializeCard(result.card, result.publicToken),
        publicUrl: result.publicUrl,
      },
    });
  } catch (error) {
    await sendRouteError(req, res, error);
  }
});

router.get('/loyalty/cards/client/:clientId', async (req, res) => {
  try {
    const clientId = parseId(req.params.clientId, 'clientId');
    await requireClientAccess(prisma, req, clientId);
    const card = await findCardForClient(prisma, clientId);
    res.json({ success: true, data: card ? serializeCard(card) : null });
  } catch (error) {
    await sendRouteError(req, res, error);
  }
});

router.get('/loyalty/cards', async (req, res) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize) || 50));
    const search = String(req.query.search ?? '').trim();
    const status = String(req.query.status ?? 'all').trim();
    const reward = String(req.query.reward ?? 'all').trim();

    const scopedClientIds = hasPermission(req.auth, PERMISSIONS.CALENDAR_VIEW_ALL)
      ? []
      : await getScopedClientIds(prisma, req.auth);
    const where = buildLoyaltyCardsWhere(req.auth, {search, status, reward}, scopedClientIds);

    const [items, total] = await Promise.all([
      prisma.loyaltyCard.findMany({
        where,
        include: {
          chests: true,
          client: {
            select: {
              id: true,
              name: true,
              phone: true,
              messageName: true,
              loyaltyRewards: true,
            },
          },
          transactions: {
            orderBy: { createdAt: 'desc' },
            take: 1,
          },
        },
        orderBy: [{ isActive: 'desc' }, { rewardAvailable: 'desc' }, { updatedAt: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.loyaltyCard.count({ where }),
    ]);

    res.json({
      success: true,
      data: {
        items: items.map(serializeAdminCard),
        page,
        pageSize,
        total,
      },
    });
  } catch (error) {
    await sendRouteError(req, res, error);
  }
});

router.get('/loyalty/cards/:cardId/club', async (req, res) => {
  try {
    const cardId = parseId(req.params.cardId, 'cardId');
    const card = await requireCardAccess(prisma, req, cardId);
    const collections = await getClubCollectionsForClient(prisma, card.clientId);
    res.json({ success: true, data: collections });
  } catch (error) {
    await sendRouteError(req, res, error);
  }
});

router.post('/loyalty/cards/:cardId/chests/:chestId/open', async (req, res) => {
  try {
    const cardId = parseId(req.params.cardId, 'cardId');
    const chestId = parseId(req.params.chestId, 'chestId');
    await requireCardAccess(prisma, req, cardId);
    const {replayed, result} = await executeIdempotentMutation(
      prisma,
      req,
      'open-loyalty-chest',
      async (tx) => {
      const card = await tx.loyaltyCard.findUnique({
        where: { id: cardId },
        select: { clientId: true, id: true },
      });
      if (!card) throw validationError('Loyalty card not found', 404);
      const opened = await openChest(tx, chestId, { clientId: card.clientId });
      await recordLoyaltyAudit(tx, req, {
        action: 'open loyalty chest',
        after: {
          chest: serializeChest(opened.chest),
          reward: serializeReward(opened.reward),
        },
        entityId: cardId,
      });
      return opened;
      },
    );
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({
      success: true,
      data: {
        chest: serializeChest(result.chest),
        reward: serializeReward(result.reward),
      },
    });
  } catch (error) {
    await sendRouteError(req, res, error);
  }
});

router.get('/loyalty/reward-templates', requireLoyaltyAdmin, async (_req, res) => {
  const templates = await listRewardTemplates(prisma);
  res.json({ success: true, data: { items: templates } });
});

router.post('/loyalty/reward-templates', requireLoyaltyAdmin, async (req, res) => {
  try {
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'create-loyalty-reward-template', async (tx) => {
      const template = await saveRewardTemplate(tx, req.body);
      await recordLoyaltyAudit(tx, req, {action: 'create loyalty reward template', after: template, entityId: template.id});
      return template;
    });
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.status(201).json({ success: true, data: { template: result } });
  } catch (error) {
    await sendRouteError(req, res, error);
  }
});

router.patch('/loyalty/reward-templates/:templateId', requireLoyaltyAdmin, async (req, res) => {
  try {
    const templateId = parseId(req.params.templateId, 'templateId');
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'update-loyalty-reward-template', async (tx) => {
      const before = await tx.loyaltyRewardTemplate.findUnique({where: {id: templateId}});
      if (!before) throw validationError('Reward template not found', 404);
      const template = await saveRewardTemplate(tx, req.body, templateId);
      await recordLoyaltyAudit(tx, req, {action: 'update loyalty reward template', after: template, before: serializeRewardTemplate(before), entityId: templateId});
      return template;
    });
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({ success: true, data: { template: result } });
  } catch (error) {
    await sendRouteError(req, res, error);
  }
});

router.delete('/loyalty/reward-templates/:templateId', requireLoyaltyAdmin, async (req, res) => {
  try {
    const templateId = parseId(req.params.templateId, 'templateId');
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'delete-loyalty-reward-template', async (tx) => {
      const template = await deleteWithVersion(tx.loyaltyRewardTemplate, {
        id: templateId,
        expectedUpdatedAt: getRequestVersion(req),
      });
      const serialized = serializeRewardTemplate(template);
      await recordLoyaltyAudit(tx, req, {action: 'delete loyalty reward template', before: serialized, entityId: templateId});
      return serialized;
    });
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({ success: true, data: { template: result } });
  } catch (error) {
    await sendRouteError(req, res, error);
  }
});

router.post('/loyalty/rewards/:rewardId/redeem', async (req, res) => {
  try {
    const rewardId = parseId(req.params.rewardId, 'rewardId');
    const visitId = req.body?.visitId ? parseId(req.body.visitId, 'visitId') : null;
    const existingReward = await prisma.loyaltyReward.findUnique({
      where: {id: rewardId},
      select: {clientId: true},
    });
    if (!existingReward) throw validationError('Reward not found', 404);
    await requireClientAccess(prisma, req, existingReward.clientId);
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'redeem-issued-loyalty-reward', async (tx) => {
      const before = await tx.loyaltyReward.findUnique({where: {id: rewardId}});
      if (!before) throw validationError('Reward not found', 404);
      const reward = await redeemIssuedReward(tx, rewardId, {
        createdById: getActorUserId(req),
        isOwnerActor: hasPermission(req.auth, PERMISSIONS.CATALOG_MANAGE),
        visitId,
      });
      const serialized = serializeReward(reward);
      await recordLoyaltyAudit(tx, req, {action: 'redeem issued loyalty reward', after: serialized, before: serializeReward(before), entityId: rewardId});
      return serialized;
    });
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({ success: true, data: { reward: result } });
  } catch (error) {
    await sendRouteError(req, res, error);
  }
});

router.get('/loyalty/cards/:cardId/transactions', async (req, res) => {
  try {
    const cardId = parseId(req.params.cardId, 'cardId');
    await requireCardAccess(prisma, req, cardId);
    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize) || 25));
    const [items, total] = await Promise.all([
      prisma.loyaltyTransaction.findMany({
        where: { loyaltyCardId: cardId },
        include: {
          createdBy: { select: { id: true, email: true, name: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.loyaltyTransaction.count({ where: { loyaltyCardId: cardId } }),
    ]);

    res.json({
      success: true,
      data: {
        items: items.map(serializeTransaction),
        page,
        pageSize,
        total,
      },
    });
  } catch (error) {
    await sendRouteError(req, res, error);
  }
});

router.post('/loyalty/cards/:cardId/earn', async (req, res) => {
  try {
    const cardId = parseId(req.params.cardId, 'cardId');
    await requireCardAccess(prisma, req, cardId);
    const description = requireReason(req.body?.description);
    const appointmentId = req.body?.appointmentId ? parseId(req.body.appointmentId, 'appointmentId') : null;
    const {replayed, result} = await executeIdempotentMutation(
      prisma,
      req,
      'earn-loyalty-stamp',
      async (tx) => {
      const before = await tx.loyaltyCard.findUnique({ where: { id: cardId } });
      const applied = await applyTransaction(tx, {
        amount: 1,
        appointmentId,
        cardId,
        createdById: getActorUserId(req),
        description,
        type: 'EARN',
      });
      await recordLoyaltyAudit(tx, req, {
        action: 'manual loyalty earn',
        after: {
          card: serializeCard(applied.card),
          transaction: serializeTransaction(applied.transaction),
        },
        before: serializeCard(before),
        entityId: cardId,
      });
      return applied;
      },
    );
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({ success: true, data: serializeAppliedTransaction(result) });
  } catch (error) {
    await sendRouteError(req, res, error);
  }
});

router.post('/loyalty/cards/:cardId/redeem', async (req, res) => {
  try {
    const cardId = parseId(req.params.cardId, 'cardId');
    await requireCardAccess(prisma, req, cardId);
    const description = String(req.body?.description ?? 'Использование награды').trim();
    const {replayed, result} = await executeIdempotentMutation(
      prisma,
      req,
      'redeem-loyalty-reward',
      async (tx) => {
      const card = await tx.loyaltyCard.findUnique({ where: { id: cardId } });
      if (!card) throw validationError('Loyalty card not found', 404);
      const applied = await redeemRewardAndReissue(tx, cardId, {
        cardId,
        createdById: getActorUserId(req),
        description,
      });
      await recordLoyaltyAudit(tx, req, {
        action: 'redeem loyalty reward',
        after: {
          archivedCard: serializeCard(applied.archivedCard),
          card: serializeCard(applied.card, applied.publicToken),
          transaction: serializeTransaction(applied.transaction),
        },
        before: serializeCard(card),
        entityId: cardId,
      });
      return applied;
      },
    );
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({
      success: true,
      data: {
        archivedCard: serializeCard(result.archivedCard),
        card: serializeCard(result.card, result.publicToken),
        publicUrl: result.publicUrl,
        transaction: serializeTransaction(result.transaction),
      },
    });
  } catch (error) {
    await sendRouteError(req, res, error);
  }
});

router.post('/loyalty/cards/:cardId/correct', async (req, res) => {
  if (!hasPermission(req.auth, PERMISSIONS.CATALOG_MANAGE)) {
    return res.status(403).json({ success: false, error: 'Доступ к корректировке карты запрещён' });
  }

  try {
    const cardId = parseId(req.params.cardId, 'cardId');
    const amount = Number(req.body?.amount);
    if (!Number.isInteger(amount) || amount === 0) {
      throw validationError('amount must be a non-zero integer');
    }
    const description = requireReason(req.body?.description);
    const {replayed, result} = await executeIdempotentMutation(
      prisma,
      req,
      'correct-loyalty-balance',
      async (tx) => {
      const before = await tx.loyaltyCard.findUnique({ where: { id: cardId } });
      const applied = await applyTransaction(tx, {
        amount,
        cardId,
        createdById: getActorUserId(req),
        description,
        type: 'CORRECTION',
      });
      await recordLoyaltyAudit(tx, req, {
        action: 'correct loyalty balance',
        after: {
          card: serializeCard(applied.card),
          transaction: serializeTransaction(applied.transaction),
        },
        before: serializeCard(before),
        entityId: cardId,
      });
      return applied;
      },
    );
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({ success: true, data: serializeAppliedTransaction(result) });
  } catch (error) {
    await sendRouteError(req, res, error);
  }
});

router.post('/loyalty/cards/:cardId/rewards', requireLoyaltyAdmin, async (req, res) => {
  try {
    const cardId = parseId(req.params.cardId, 'cardId');
    const templateId = req.body?.templateId ? parseId(req.body.templateId, 'templateId') : null;
    const customName = req.body?.name ? String(req.body.name).trim() : null;
    const customDescription = req.body?.description ? String(req.body.description).trim() : null;

    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'award-loyalty-gift', async (tx) => {
      const card = await tx.loyaltyCard.findUnique({where: {id: cardId}});
      if (!card) throw validationError('Loyalty card not found', 404);
      let name = customName;
      let description = customDescription;
      let tier = 'DEFAULT';
      let rewardType = 'gift';
      let durationMin = null;
      let value = null;
      if (templateId) {
        const template = await tx.loyaltyRewardTemplate.findUnique({where: {id: templateId}});
        if (!template) throw validationError('Reward template not found', 404);
        ({name, description, tier, durationMin, value} = template);
        rewardType = template.rewardType || 'gift';
      }
      if (!name) throw validationError('Gift name is required');
      const reward = await tx.loyaltyReward.create({data: {clientId: card.clientId, templateId, snapshotTier: tier, snapshotName: name, snapshotDescription: description, snapshotType: rewardType, snapshotDurationMin: durationMin, snapshotValue: value, status: 'available'}});
      const serialized = serializeReward(reward);
      await recordLoyaltyAudit(tx, req, {action: 'award loyalty gift', after: serialized, entityId: cardId});
      return serialized;
    });
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({ success: true, data: result });
  } catch (error) {
    await sendRouteError(req, res, error);
  }
});

router.delete('/loyalty/rewards/:rewardId', requireLoyaltyAdmin, async (req, res) => {
  try {
    const rewardId = parseId(req.params.rewardId, 'rewardId');
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'delete-loyalty-gift', async (tx) => {
      const reward = await deleteWithVersion(tx.loyaltyReward, {
        id: rewardId,
        expectedUpdatedAt: getRequestVersion(req),
      });
      const serialized = serializeReward(reward);
      await recordLoyaltyAudit(tx, req, {action: 'delete loyalty gift', before: serialized, entityId: rewardId});
      return serialized;
    });
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({ success: true, data: { reward: result } });
  } catch (error) {
    await sendRouteError(req, res, error);
  }
});

router.post('/loyalty/cards/:cardId/reissue-link', async (req, res) => {
  try {
    const cardId = parseId(req.params.cardId, 'cardId');
    await requireCardAccess(prisma, req, cardId);
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'reissue-loyalty-link', async (tx) => {
      const before = await tx.loyaltyCard.findUnique({ where: { id: cardId } });
      if (!before) throw validationError('Loyalty card not found', 404);
      const { publicToken, publicTokenHash } = await createUniqueTokenPayload(tx);
      const publicCode = await createUniquePublicCode(tx);
      const card = await tx.loyaltyCard.update({
        where: { id: cardId },
        data: { publicCode, publicToken, publicTokenHash },
        include: {
          transactions: {
            orderBy: { createdAt: 'desc' },
            take: 1,
          },
        },
      });
      await recordLoyaltyAudit(tx, req, {
        action: 'reissue loyalty link',
        after: serializeCard(card),
        before: serializeCard(before),
        entityId: cardId,
      });
      return {
        card,
        publicCode,
        publicToken,
      };
    });
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({
      success: true,
      data: {
        card: serializeCard(result.card, result.publicToken),
        publicUrl: buildPublicUrl(result.publicCode),
      },
    });
  } catch (error) {
    await sendRouteError(req, res, error);
  }
});

router.patch('/loyalty/cards/:cardId/language', requireLoyaltyAdmin, async (req, res) => {
  try {
    const cardId = parseId(req.params.cardId, 'cardId');
    const cardLanguage = String(req.body?.cardLanguage ?? '').trim();
    if (!['ru', 'pl', 'en'].includes(cardLanguage)) {
      throw validationError('cardLanguage is invalid');
    }

    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'update-loyalty-card-language', async (tx) => {
      const before = await tx.loyaltyCard.findUnique({ where: { id: cardId } });
      if (!before) throw validationError('Loyalty card not found', 404);
      const card = await tx.loyaltyCard.update({
        where: { id: cardId },
        data: { cardLanguage },
        include: {
          transactions: {
            orderBy: { createdAt: 'desc' },
            take: 1,
          },
        },
      });
      await recordLoyaltyAudit(tx, req, {
        action: 'update loyalty card language',
        after: serializeCard(card),
        before: serializeCard(before),
        entityId: cardId,
      });
      return card;
    });
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({ success: true, data: { card: serializeCard(result) } });
  } catch (error) {
    await sendRouteError(req, res, error);
  }
});

router.patch('/loyalty/cards/:cardId/status', requireLoyaltyAdmin, async (req, res) => {
  try {
    const cardId = parseId(req.params.cardId, 'cardId');
    const isActive = Boolean(req.body?.isActive);
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'update-loyalty-card-status', async (tx) => {
      const before = await tx.loyaltyCard.findUnique({ where: { id: cardId } });
      if (!before) throw validationError('Loyalty card not found', 404);
      if (isActive) {
        if (before.archivedAt) {
          throw validationError('Archived loyalty cards cannot be activated');
        }
        const existingActive = await tx.loyaltyCard.findFirst({
          where: {
            clientId: before.clientId,
            id: { not: before.id },
            isActive: true,
          },
        });
        if (existingActive) {
          throw validationError('Client already has an active loyalty card');
        }
      }
      const card = await tx.loyaltyCard.update({
        where: { id: cardId },
        data: { isActive },
        include: {
          transactions: {
            orderBy: { createdAt: 'desc' },
            take: 1,
          },
        },
      });
      await recordLoyaltyAudit(tx, req, {
        action: isActive ? 'activate loyalty card' : 'deactivate loyalty card',
        after: serializeCard(card),
        before: serializeCard(before),
        entityId: cardId,
      });
      return card;
    });
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({ success: true, data: serializeCard(result) });
  } catch (error) {
    await sendRouteError(req, res, error);
  }
});

router.delete('/loyalty/cards/:cardId', requireLoyaltyAdmin, async (req, res) => {
  try {
    const cardId = parseId(req.params.cardId, 'cardId');
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'delete-loyalty-card', async (tx) => {
      const before = await tx.loyaltyCard.findUnique({
        where: { id: cardId },
        include: {
          client: { select: { id: true, name: true, phone: true, messageName: true } },
          transactions: {
            orderBy: { createdAt: 'desc' },
            take: 1,
          },
        },
      });
      if (!before) throw validationError('Loyalty card not found', 404);
      assertRecordVersion(before, getRequestVersion(req));
      await deleteWithVersion(tx.loyaltyCard, {id: cardId, expectedUpdatedAt: before.updatedAt});
      await recordLoyaltyAudit(tx, req, {
        action: 'delete loyalty card',
        before: serializeAdminCard(before),
        entityId: cardId,
      });
      return before;
    });
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({ success: true, data: { card: serializeAdminCard(result) } });
  } catch (error) {
    await sendRouteError(req, res, error);
  }
});

module.exports = {
  buildLoyaltyCardsWhere,
  loyaltyRouter: router,
  publicLoyaltyRouter: publicRouter,
};
