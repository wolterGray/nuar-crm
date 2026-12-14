const express = require('express');
const {prisma} = require('../services/prismaClient');
const { hasPermission, PERMISSIONS } = require('../middleware/auth');
const { recordAuditLog, recordErrorEvent } = require('../services/loggingService');
const { getHttpErrorResponse } = require('../utils/httpErrors');
const { ensureSiteCmsTables } = require('../utils/siteCmsTables');
const { executeIdempotentMutation } = require('../services/idempotencyService');
const { runSerializableTransaction } = require('../services/serializableTransaction');
const { assertRecordVersion, assertUpsertRecordVersion, parseRecordVersion, staleWriteError } = require('../domain/optimisticConcurrency');

const router = express.Router();
const SITE_CONTENT_ROW_ID = 'main';
const requireSiteAdmin = (req, res, next) => {
  if (
    hasPermission(req.auth, PERMISSIONS.USERS_MANAGE) ||
    hasPermission(req.auth, PERMISSIONS.CATALOG_MANAGE)
  ) {
    return next();
  }
  return res.status(403).json({
    success: false,
    error: `Доступ запрещён: требуется право '${PERMISSIONS.CATALOG_MANAGE}' или '${PERMISSIONS.USERS_MANAGE}'`,
  });
};

const validationError = (message) => {
  const error = new Error(message);
  error.status = 422;
  return error;
};

const sanitizeFolder = (folder = 'uploads') =>
  String(folder).replace(/[^a-z0-9/_-]/gi, '').replace(/^\/+|\/+$/g, '') || 'uploads';

const normalizeLimit = (value, fallback = 60) => {
  const number = Number(value);
  if (!Number.isInteger(number) || number <= 0) return fallback;
  return Math.min(number, 200);
};

function deepMerge(target, source) {
  if (typeof target !== 'object' || target === null) return source;
  if (typeof source !== 'object' || source === null) return source;
  if (Array.isArray(target) || Array.isArray(source)) return source;

  return {
    ...target,
    ...Object.fromEntries(Object.entries(source).map(([key, value]) => [
      key,
      Object.hasOwn(target, key) ? deepMerge(target[key], value) : value,
    ])),
  };
}

const handleRouteError = async (req, res, error, context = {}) => {
  const response = getHttpErrorResponse(error);
  console.error('Site CMS API error:', error);
  await recordErrorEvent(prisma, {
    context: {
      ...context,
      path: req.originalUrl,
    },
    error,
    message: error.message,
    source: 'site-cms',
  });
  res.status(response.status).json({ success: false, error: response.message });
};

router.get('/site-content', requireSiteAdmin, async (req, res) => {
  try {
    await ensureSiteCmsTables(prisma);
    const rows = await prisma.$queryRaw`
      select data, updated_at
      from site_content
      where id = ${SITE_CONTENT_ROW_ID}
      limit 1
    `;
    const row = rows?.[0] ?? null;
    res.json({
      success: true,
      data: {
        overrides: row?.data ?? {},
        updatedAt: row?.updated_at ?? null,
      },
    });
  } catch (error) {
    await handleRouteError(req, res, error);
  }
});

function collectImageIds(content) {
  const ids = new Set();
  const values = [content];
  while (values.length > 0) {
    const value = values.pop();
    if (typeof value === 'string' && value.startsWith('dbimg:') && value.length > 6) {
      ids.add(value.slice(6));
    } else if (value && typeof value === 'object') {
      for (const nested of Object.values(value)) values.push(nested);
    }
  }
  return ids;
}

async function readSiteContent(tx) {
  const [row] = await tx.$queryRaw`
    select data, updated_at as "updatedAt"
    from site_content
    where id = ${SITE_CONTENT_ROW_ID}
    for update
  `;
  return row ?? null;
}

function contentWriteHandler({operation, action, merge = false, reset = false}) {
  return async (req, res) => {
    const {expectedUpdatedAt, ...body} = req.body ?? {};
    const overrides = reset ? {} : body.overrides ?? body.data ?? (merge ? body : null);
    if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) {
      return res.status(422).json({success: false, error: 'CMS overrides object is required'});
    }
    if (reset && expectedUpdatedAt === undefined) {
      return res.status(428).json({success: false, error: 'Обновите данные сайта перед сбросом контента'});
    }

    try {
      await ensureSiteCmsTables(prisma);
      const mutate = async (tx) => {
        const before = await readSiteContent(tx);
        assertUpsertRecordVersion(before, expectedUpdatedAt);
        const previousContent = before?.data ?? {};
        const content = merge ? deepMerge(previousContent, overrides) : overrides;
        const previousImageIds = collectImageIds(previousContent);
        const imageIds = collectImageIds(content);
        const added = [...imageIds].filter((id) => !previousImageIds.has(id));
        if (added.length > 0) {
          const images = await tx.$queryRaw`
            select id from site_images where id = any(${added})
          `;
          if (images.length !== added.length) {
            throw validationError('Некоторые изображения больше недоступны. Загрузите их заново.');
          }
        }

        const [saved] = await tx.$queryRaw`
          insert into site_content (id, data, updated_at)
          values (${SITE_CONTENT_ROW_ID}, ${JSON.stringify(content)}::jsonb, clock_timestamp())
          on conflict (id) do update
          set data = excluded.data,
              updated_at = greatest(excluded.updated_at, site_content.updated_at + interval '1 millisecond')
          returning updated_at as "updatedAt"
        `;
        await recordAuditLog(tx, req, {
          action,
          after: {updatedAt: saved.updatedAt},
          before: before ? {updatedAt: before.updatedAt} : null,
          entity: 'SiteContent',
          entityId: SITE_CONTENT_ROW_ID,
        });
        return {
          updatedAt: saved.updatedAt,
          removedImageIds: [...previousImageIds].filter((id) => !imageIds.has(id)),
          ...(merge ? {overrides: content} : {}),
        };
      };
      const {replayed, result} = reset
        ? await executeIdempotentMutation(prisma, req, operation, mutate, {runTransaction: runSerializableTransaction})
        : {result: await runSerializableTransaction(mutate)};

      if (replayed) res.set('Idempotency-Replayed', 'true');
      res.json({success: true, data: result});
    } catch (error) {
      await handleRouteError(req, res, error);
    }
  };
}

router.put('/site-content', requireSiteAdmin, contentWriteHandler({
  action: 'update site content',
}));
router.patch('/site-content', requireSiteAdmin, contentWriteHandler({
  action: 'patch site content',
  merge: true,
}));
router.delete(['/site-content', '/site-content/reset'], requireSiteAdmin, contentWriteHandler({
  operation: 'clear-site-content',
  action: 'clear site content',
  reset: true,
}));

router.get('/site-images', requireSiteAdmin, async (req, res) => {
  const ids = String(req.query.ids ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  const limit = normalizeLimit(req.query.limit);
  const folder = req.query.folder ? sanitizeFolder(req.query.folder) : null;

  try {
    await ensureSiteCmsTables(prisma);
    if (ids.length > 0) {
      const rows = await prisma.$queryRaw`
        select id, folder, mime_type, data_base64, size_bytes, thumb_mime_type,
               thumb_base64, thumb_size_bytes, updated_at
        from site_images
        where id = any(${ids})
      `;
      return res.json({ success: true, data: rows ?? [] });
    }

    const rows = folder
      ? await prisma.$queryRaw`
          select id, folder, mime_type, size_bytes, thumb_mime_type,
                 thumb_base64, thumb_size_bytes, updated_at
          from site_images
          where folder = ${folder}
          order by updated_at desc
          limit ${limit}
        `
      : await prisma.$queryRaw`
          select id, folder, mime_type, size_bytes, thumb_mime_type,
                 thumb_base64, thumb_size_bytes, updated_at
          from site_images
          order by updated_at desc
          limit ${limit}
        `;

    res.json({ success: true, data: rows ?? [] });
  } catch (error) {
    await handleRouteError(req, res, error, { idsCount: ids.length, folder, limit });
  }
});

router.get('/site-images/storage-usage', requireSiteAdmin, async (req, res) => {
  try {
    await ensureSiteCmsTables(prisma);
    const rows = await prisma.$queryRaw`
      select count(*)::int as count, coalesce(sum(size_bytes), 0)::int as bytes
      from site_images
    `;
    res.json({ success: true, data: rows?.[0] ?? { bytes: 0, count: 0 } });
  } catch (error) {
    await handleRouteError(req, res, error);
  }
});

router.put('/site-images/:id', requireSiteAdmin, async (req, res) => {
  const id = String(req.params.id ?? '').trim();
  const body = req.body ?? {};

  if (!id) {
    return res.status(422).json({ success: false, error: 'Image id is required' });
  }
  if (!body.mime_type || !body.data_base64) {
    return res.status(422).json({ success: false, error: 'Image payload is required' });
  }

  try {
    await ensureSiteCmsTables(prisma);
    const folder = sanitizeFolder(body.folder);
    const rows = await prisma.$queryRaw`
      insert into site_images (
        id, folder, mime_type, data_base64, size_bytes,
        thumb_mime_type, thumb_base64, thumb_size_bytes, updated_at
      )
      values (
        ${id}, ${folder}, ${body.mime_type}, ${body.data_base64}, ${Number(body.size_bytes) || 0},
        ${body.thumb_mime_type ?? null}, ${body.thumb_base64 ?? null},
        ${body.thumb_size_bytes === null || body.thumb_size_bytes === undefined ? null : Number(body.thumb_size_bytes) || 0},
        clock_timestamp()
      )
      on conflict (id) do update
      set folder = excluded.folder,
          mime_type = excluded.mime_type,
          data_base64 = excluded.data_base64,
          size_bytes = excluded.size_bytes,
          thumb_mime_type = excluded.thumb_mime_type,
          thumb_base64 = excluded.thumb_base64,
          thumb_size_bytes = excluded.thumb_size_bytes,
          updated_at = greatest(excluded.updated_at, site_images.updated_at + interval '1 millisecond')
      returning id, updated_at
    `;

    res.json({ success: true, data: rows?.[0] ?? { id } });
  } catch (error) {
    await handleRouteError(req, res, error, { id });
  }
});

router.patch('/site-images/:id', requireSiteAdmin, async (req, res) => {
  const id = String(req.params.id ?? '').trim();
  const body = req.body ?? {};

  if (!id) {
    return res.status(422).json({ success: false, error: 'Image id is required' });
  }

  try {
    await ensureSiteCmsTables(prisma);
    const expectedUpdatedAt = parseRecordVersion(body.expectedUpdatedAt);
    const [image] = await prisma.$queryRaw`
      update site_images
      set mime_type = coalesce(${body.mime_type ?? null}, mime_type),
          data_base64 = coalesce(${body.data_base64 ?? null}, data_base64),
          size_bytes = coalesce(${body.size_bytes === undefined ? null : Number(body.size_bytes) || 0}, size_bytes),
          thumb_mime_type = ${body.thumb_mime_type ?? null},
          thumb_base64 = ${body.thumb_base64 ?? null},
          thumb_size_bytes = ${body.thumb_size_bytes === undefined || body.thumb_size_bytes === null ? null : Number(body.thumb_size_bytes) || 0},
          updated_at = greatest(clock_timestamp(), updated_at + interval '1 millisecond')
      where id = ${id}
        and (${expectedUpdatedAt}::timestamptz is null
          or date_trunc('milliseconds', updated_at) = ${expectedUpdatedAt}::timestamptz)
      returning id, updated_at
    `;

    if (!image) {
      if (expectedUpdatedAt) throw staleWriteError();
      throw validationError('Image not found');
    }
    res.json({success: true, data: image});
  } catch (error) {
    await handleRouteError(req, res, error, { id });
  }
});

router.delete(['/site-images', '/site-images/checked'], requireSiteAdmin, async (req, res) => {
  try {
    if (!Array.isArray(req.body?.images)) {
      throw validationError('Для удаления изображений нужны их идентификаторы и версии');
    }
    const reviewed = new Map();
    for (const item of req.body.images) {
      const id = typeof item?.id === 'string' ? item.id : '';
      const version = parseRecordVersion(item?.updatedAt, 'updatedAt');
      if (!id || !version || reviewed.has(id)) throw validationError('Неверные версии изображений');
      reviewed.set(id, version);
    }
    if (reviewed.size === 0) return res.json({success: true, data: {removed: 0}});

    await ensureSiteCmsTables(prisma);
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'delete-site-images', async (tx) => {
      const content = await readSiteContent(tx);
      const referenced = collectImageIds(content?.data);
      const ids = [...reviewed.keys()];
      if (ids.some((id) => referenced.has(id))) {
        throw Object.assign(new Error('Некоторые изображения используются на сайте'), {status: 409});
      }
      const images = await tx.$queryRaw`
        select id, updated_at as "updatedAt"
        from site_images
        where id = any(${ids})
        order by id
        for update
      `;
      if (images.length !== reviewed.size) throw staleWriteError();
      for (const image of images) assertRecordVersion(image, reviewed.get(image.id));

      const removed = await tx.$executeRaw`
        delete from site_images where id = any(${ids})
      `;
      await recordAuditLog(tx, req, {
        action: 'delete site images',
        before: images,
        entity: 'SiteImage',
      });
      return {removed};
    }, {runTransaction: runSerializableTransaction});
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({success: true, data: result});
  } catch (error) {
    await handleRouteError(req, res, error);
  }
});

router.get('/site-images/orphans', requireSiteAdmin, async (req, res) => {
  try {
    await ensureSiteCmsTables(prisma);
    const [contentRows, images] = await Promise.all([
      prisma.$queryRaw`select data from site_content where id = ${SITE_CONTENT_ROW_ID}`,
      prisma.$queryRaw`select id, updated_at from site_images order by id`,
    ]);
    const referenced = collectImageIds(contentRows[0]?.data);
    res.json({success: true, data: images.filter(({id}) => !referenced.has(id))});
  } catch (error) {
    await handleRouteError(req, res, error);
  }
});

module.exports = router;
