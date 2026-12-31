const {assertLiveClientReference} = require('../services/clientMergeService');
const express = require('express');
const crypto = require('crypto');
const {Prisma} = require('@prisma/client');
const router = express.Router();
const {prisma} = require('../services/prismaClient');
const { isOwnerAuth, requireOwner, requirePermission, hasPermission, PERMISSIONS } = require('../middleware/auth');
const { maskEmail, maskPhoneNumber } = require('../constants/permissions');
const { getHttpErrorResponse } = require('../utils/httpErrors');
const {reconcileSiteBookingWaitlistClients} = require('../services/siteBookingClientService');
const {rejectWaitlistEntry, syncSiteBookingFromWaitlistStatus} = require('../services/siteBookingLifecycleService');
const {canAccessWaitlistEntry, getWaitlistEmployeeId, isOpenWaitlistStatus} = require('../domain/waitlistAccess');
const {executeIdempotentMutation, findMutationReceipt, getIdempotencyKey} = require('../services/idempotencyService');
const {runSerializableTransaction} = require('../services/serializableTransaction');
const {inventoryKind,inventoryHistory,quantity,moneyCents,todayWarsaw,movement,appendMovement}=require('../domain/inventory');
const {applyInventoryMovement}=require('../services/inventoryService');
const {clearTaskMainDates, getMainTaskDates, getTaskAssigneeId} = require('../domain/taskMainAssignment');
const {planChecklistTransfer, readChecklistDate} = require('../domain/taskChecklistTransfer');
const {assertTaskCompletionResults} = require('../domain/taskCompletion');
const {findAcquisitionTask, hasAcquisitionKey, planAcquisitionSync} = require('../domain/acquisitionTemplates');
const {recordAuditLog} = require('../services/loggingService');
const {
  assertRecordVersion,
  deleteWithVersion,
  getRequestVersion,
  parseRecordVersion,
  staleWriteError,
  updateWithVersion,
} = require('../domain/optimisticConcurrency');
const {ensureNoteTables} = require('../utils/noteTables');
const {
  respond,
  cleanOptionalString,
  getRouteId,
  withStoredId,
} = require('../utils/crudHelpers');

const NOTE_ATTACHMENT_MAX_BYTES = 8 * 1024 * 1024;
const NOTE_ATTACHMENT_TYPES = new Set(['image/gif', 'image/jpeg', 'image/png', 'image/webp', 'application/pdf']);

const isNote = (record) => String(record?.type ?? '').trim() === 'note';
const denyAccess = (res) => res.status(403).json({success: false, error: 'Доступ запрещён'});
const getAuthUserId = (auth) => String(auth?.sub || auth?.id || '');
const getNoteAccess = (note) => {
  const payload = notePayload(note);
  return {
    ownerUserId: String(payload.ownerUserId || ''),
    visibility: ['private', 'work', 'owner'].includes(payload.visibility)
      ? payload.visibility
      : 'owner',
  };
};
const canAccessNote = (auth, note) => {
  if (!note || !isNote(note)) return false;
  const access = getNoteAccess(note);
  if (access.ownerUserId && access.ownerUserId === getAuthUserId(auth)) return true;
  if (access.visibility === 'private') return false;
  if (access.visibility === 'owner') return isOwnerAuth(auth);
  return (
    access.visibility === 'work' &&
    Boolean(
      isOwnerAuth(auth) ||
      auth?.role === 'admin' ||
      auth?.role === 'manager' ||
      auth?.role === 'staff'
    )
  );
};
const stampNoteAccess = (data, auth) => {
  const payload = notePayload(data);
  const requestedVisibility = String(payload.visibility || '').toLowerCase();
  const defaultVisibility = isOwnerAuth(auth)
    ? 'owner'
    : auth?.role === 'admin'
      ? 'work'
      : 'private';
  const allowedVisibility = isOwnerAuth(auth)
    ? new Set(['private', 'work', 'owner'])
    : new Set(['private', 'work']);
  return {
    ...data,
    payload: {
      ...payload,
      ownerUserId: getAuthUserId(auth),
      visibility: allowedVisibility.has(requestedVisibility)
        ? requestedVisibility
        : defaultVisibility,
    },
  };
};
const cleanFileName = (value) => [...String(value ?? 'attachment')]
  .filter((character) => character.charCodeAt(0) >= 32)
  .join('')
  .replace(/[<>:"/\\|?*]+/g, '-')
  .trim()
  .slice(0, 180) || 'attachment';

const decodeBase64 = (value) => {
  const source = String(value ?? '').replace(/^data:[^;]+;base64,/, '');
  if (!source || !/^[a-z0-9+/=\r\n]+$/i.test(source)) return null;
  return Buffer.from(source, 'base64');
};

const notePayload = (value) => objectPayload(value?.payload ?? value);

const saveRevisionIfDue = async (tx, note) => {
  const latest = await tx.$queryRaw`
    select created_at
    from note_revisions
    where note_id = ${note.id}
    order by created_at desc
    limit 1
  `;
  const latestAt = latest?.[0]?.created_at ? new Date(latest[0].created_at).getTime() : 0;
  if (latestAt && Date.now() - latestAt < 10 * 60 * 1000) return;
  const payload = notePayload(note);
  await tx.$executeRaw`
    insert into note_revisions (note_id, title, content, priority, payload, version)
    values (
      ${note.id},
      ${note.title},
      ${note.note ?? note.description ?? null},
      ${note.priority ?? null},
      ${JSON.stringify(payload)}::jsonb,
      ${Number(payload.noteVersion) || 0}
    )
  `;
};

const toDate = (date) => {
  if (!date) return null;
  const value = new Date(date);
  return Number.isNaN(value.getTime()) ? null : value;
};

const objectPayload = (value) =>
  value && typeof value === 'object' && !Array.isArray(value) ? value : {};

const buildTaskPayload = (payload) => {
  const explicitPayload = objectPayload(payload?.payload);
  return Object.keys(explicitPayload).length ? explicitPayload : objectPayload(payload);
};

const buildTaskData = (payload) => ({
  type: cleanOptionalString(payload?.type) || 'task',
  title: String(payload?.title ?? '').trim(),
  description: cleanOptionalString(payload?.description ?? payload?.note),
  note: cleanOptionalString(payload?.note),
  dueDate: toDate(payload?.dueDate),
  priority: cleanOptionalString(payload?.priority),
  status: cleanOptionalString(payload?.status),
  sortOrder:
    payload?.sortOrder !== undefined && payload?.sortOrder !== null
      ? Number(payload.sortOrder) || 0
      : null,
  completed:
    payload?.completed !== undefined
      ? Boolean(payload.completed)
      : payload?.status === 'completed',
  payload: buildTaskPayload(payload),
});

const getNextTaskUpdatedAt = (task) => new Date(Math.max(Date.now(), task.updatedAt.getTime() + 1));

const listWorkTasks = (tx) => tx.task.findMany({
  where: {OR: [{type: null}, {type: {not: 'note'}}]},
  orderBy: {id: 'asc'},
});

const parseTaskVersions = (entries) => {
  const versions = new Map();
  if (Array.isArray(entries)) {
    for (const entry of entries) {
      const id = Number(entry?.id);
      const version = parseRecordVersion(entry?.updatedAt, 'task updatedAt');
      if (!Number.isSafeInteger(id) || id <= 0 || !version || versions.has(id)) {
        throw Object.assign(new Error('Укажите версии выбранных задач'), {status: 400});
      }
      versions.set(id, version);
    }
  }
  if (!versions.size) throw Object.assign(new Error('Укажите версии выбранных задач'), {status: 400});
  return versions;
};

const clearOtherMainTasks = async (tx, savedTask, previousTask, {selectedDate, rejectConflict = false} = {}) => {
  const assigneeId = getTaskAssigneeId(savedTask);
  const previousDates = new Set(
    getTaskAssigneeId(previousTask) === assigneeId ? getMainTaskDates(previousTask) : [],
  );
  const addedDates = new Set(getMainTaskDates(savedTask).filter((date) => date === selectedDate || !previousDates.has(date)));
  if (!addedDates.size) return [];

  const records = await tx.task.findMany({
    where: {id: {not: savedTask.id}, OR: [{type: null}, {type: {not: 'note'}}]},
    select: {id: true, type: true, status: true, dueDate: true, payload: true, updatedAt: true},
  });
  const updates = [];
  for (const record of records) {
    if (getTaskAssigneeId(record) !== assigneeId) continue;
    const dates = new Set(getMainTaskDates(record).filter((date) => addedDates.has(date)));
    if (!dates.size) continue;
    if (rejectConflict) throw staleWriteError();
    const updated = await tx.task.update({
      where: {id: record.id},
      data: {payload: clearTaskMainDates(record, dates), updatedAt: getNextTaskUpdatedAt(record)},
    });
    updates.push({before: record, after: updated});
  }
  return updates;
};

const sendTaskSave = (res, {replayed, result}, moveKey) => {
  // Older mutation receipts contain only the saved task.
  const [data, demotedTasks, move] = Array.isArray(result) ? result : [result, []];
  if (replayed) res.set('Idempotency-Replayed', 'true');
  return res.json({success: true, data, demotedTasks, ...(move ? {moveKey} : {})});
};

const canEditTask = (auth, task) =>
  isNote(task) ? canAccessNote(auth, task) : hasPermission(auth, PERMISSIONS.TASKS_MANAGE);

const buildWaitlistEntryData = (payload) => ({
  clientId: payload?.clientId ? Number(payload.clientId) : null,
  clientName: cleanOptionalString(payload?.clientName),
  preferredDate: cleanOptionalString(payload?.preferredDate),
  preferredMaster: cleanOptionalString(payload?.preferredMaster),
  preferredService: cleanOptionalString(payload?.preferredService),
  preferredTimeFrom: cleanOptionalString(payload?.preferredTimeFrom),
  preferredTimeTo: cleanOptionalString(payload?.preferredTimeTo),
  status: cleanOptionalString(payload?.status) || 'active',
  note: cleanOptionalString(payload?.note),
  lastOfferedAt: payload?.lastOfferedAt ? new Date(payload.lastOfferedAt) : null,
  lastOfferedSlot: payload?.lastOfferedSlot ?? null,
  payload,
});

const canAdjustSupplyStock = (auth) => (
  hasPermission(auth, PERMISSIONS.TASKS_MANAGE) ||
  ['owner', 'admin', 'manager', 'staff'].includes(String(auth?.role || '').toLowerCase())
);

const scopeWaitlistPayload = (auth, payload) => {
  if (hasPermission(auth, PERMISSIONS.CALENDAR_VIEW_ALL)) return payload;
  const employeeId = Number(auth?.employeeId) || null;
  if (!employeeId) return null;
  return {...payload, employeeId, masterId: employeeId};
};

const buildSupplyData = (payload, existing=null) => {
  const prior = objectPayload(existing?.payload);
  const kind = payload.inventoryKind ?? inventoryKind(existing);
  if (!['product','consumable'].includes(kind)) throw Object.assign(new Error('Выберите категорию склада'),{status:422});
  if (kind==='consumable' && inventoryHistory(existing).some(item=>item.type==='sale')) {
    throw Object.assign(new Error('Товар с историей продаж нельзя превратить в расходник'),{status:409});
  }
  const pick=(key, fallback)=>Object.hasOwn(payload,key)?payload[key]:fallback;
  const name=String(pick('name',existing?.name)??'').trim();
  if(!name) throw Object.assign(new Error('Укажите название'),{status:422});
  const rawStock=pick('stock',existing?.stock??(existing?null:0));
  const stock=rawStock===null||rawStock===''?null:quantity(rawStock,kind);
  const minStock=quantity(pick('minStock',existing?.minStock??0),kind);
  const rawCost=pick('cost',existing?.cost??null);
  const cost=rawCost===null||rawCost===''?null:moneyCents(rawCost)/100;
  const retailPrice=kind==='product'?moneyCents(pick('retailPrice',prior.retailPrice??null),false)/100:null;
  if(kind==='product'&&cost===null) throw Object.assign(new Error('Укажите закупочную стоимость единицы товара'),{status:422});
  if(existing&&Object.hasOwn(payload,'stock')&&((stock===null)!==(existing.stock===null)||stock!==null&&Number(stock)!==Number(existing.stock))) {
    throw Object.assign(new Error('Изменяйте остаток через движение склада'),{status:409});
  }
  const result={name,stock,minStock,unit:kind==='product'?'шт.':cleanOptionalString(pick('unit',existing?.unit))||'шт.',
    cost,note:cleanOptionalString(pick('note',existing?.note)),orderUrl:cleanOptionalString(pick('orderUrl',existing?.orderUrl)),
    payload:{...prior,stock,minStock,cost,inventoryKind:kind,retailPrice,inventoryMovements:inventoryHistory(existing)}};
  if(existing&&kind==='product'&&(existing.cost==null||cost!==Number(existing.cost))&&stock>0) {
    result.payload=appendMovement(result,movement({record:result,type:'costCorrection',before:stock,after:stock,date:todayWarsaw(),note:'Исправление закупочной стоимости',extra:{previousUnitCostCents:existing.cost==null?null:Math.round(Number(existing.cost)*100),resultUnitCostCents:Math.round(cost*100)}}));
  }
  if(!existing&&stock>0) result.payload=appendMovement(result,movement({record:result,type:'opening',before:0,after:stock,date:todayWarsaw(),note:'Начальный фактический остаток'}));
  return result;
};

const serializeSupply = (record, auth) => {
  const base = withStoredId(record);
  if (!base) return base;
  const kind=inventoryKind(record);
  if(hasPermission(auth,PERMISSIONS.TASKS_MANAGE)) {
    if(hasPermission(auth,PERMISSIONS.FINANCE_VIEW_SALON_STATS)) return base;
    const history=inventoryHistory(record).map(({id,type,date,at,name,unit,before,after,delta,note,quantity})=>({id,type,date,at,name,unit,before,after,delta,note,quantity}));
    const payload={...objectPayload(record.payload),inventoryMovements:history};
    return {...base,inventoryMovements:history,payload};
  }
  const {id, name, stock, minStock, unit, note, createdAt, updatedAt} = base;
  return {id, name, stock, minStock, unit, note, createdAt, updatedAt, ...(kind==='product'?{inventoryKind:kind}:{}),cost:null,orderUrl:null,payload:null};
};

const buildMessageTemplateData = (payload) => ({
  name: String(payload?.name ?? '').trim(),
  channel: cleanOptionalString(payload?.channel),
  language: cleanOptionalString(payload?.language),
  audience: cleanOptionalString(payload?.audience),
  purpose: cleanOptionalString(payload?.purpose),
  subject: cleanOptionalString(payload?.subject),
  body: String(payload?.body ?? '').trim(),
  payload,
});

// ==================== Operations state and messaging ====================
const sanitizeWaitlist = (entry, canViewContacts) => {
  const base = withStoredId(entry);
  if (canViewContacts || !base) return base;
  const p = base.payload && typeof base.payload === 'object' ? base.payload : {};
  return {
    ...base,
    phone: maskPhoneNumber(base.phone),
    payload: {
      ...p,
      phone: maskPhoneNumber(p.phone),
      email: maskEmail(p.email),
    },
  };
};

const enrichWaitlistBookingPrices = async (entries = []) => {
  const siteBookingIds = new Set(
    entries
      .map((entry) => objectPayload(entry?.payload).siteBookingRequestId)
      .filter(Boolean)
      .map(String),
  );
  if (!siteBookingIds.size) return entries;

  try {
    const requests = await prisma.$queryRaw`
      select id, payload
      from site_booking_requests
      where status = 'pending'
      order by created_at desc
      limit 200
    `;
    const priceByRequestId = new Map(
      (requests ?? []).flatMap((request) => {
        const payload = objectPayload(request?.payload);
        const price = Number(payload.bookedPrice ?? payload.finalPrice);
        return Number.isFinite(price) && price > 0
          ? [[String(request.id), price]]
          : [];
      }),
    );

    return entries.map((entry) => {
      const payload = objectPayload(entry?.payload);
      const requestId = String(payload.siteBookingRequestId ?? '');
      const bookedPrice = Number(payload.bookedPrice ?? priceByRequestId.get(requestId));
      if (!Number.isFinite(bookedPrice) || bookedPrice <= 0) return entry;
      return {...entry, payload: {...payload, bookedPrice}};
    });
  } catch (error) {
    console.warn('Failed to enrich waitlist booking prices:', error?.message || error);
    return entries;
  }
};

const sanitizeCommLog = (log, canViewContacts) => {
  const base = withStoredId(log);
  if (canViewContacts || !base) return base;
  const p = base.payload && typeof base.payload === 'object' ? base.payload : {};
  return {
    ...base,
    recipient: maskPhoneNumber(maskEmail(base.recipient)),
    phone: maskPhoneNumber(base.phone),
    payload: {
      ...p,
      recipient: maskPhoneNumber(maskEmail(p.recipient)),
      phone: maskPhoneNumber(p.phone),
      email: maskEmail(p.email),
    },
  };
};

router.get('/operations-state', async (req, res) => {
  try {
    const isOwner = isOwnerAuth(req.auth);
    const canViewContacts = hasPermission(req.auth, PERMISSIONS.CLIENTS_VIEW_CONTACTS);
    const canViewLogs = hasPermission(req.auth, PERMISSIONS.LOGS_VIEW);
    const canManageTasks = hasPermission(req.auth, PERMISSIONS.TASKS_MANAGE);
    const canViewAllCalendar = hasPermission(req.auth, PERMISSIONS.CALENDAR_VIEW_ALL);
    const userEmpId = req.auth?.employeeId ? Number(req.auth.employeeId) : null;

    const [
      tasks,
      supplies,
      waitlistEntries,
      messageTemplates,
      communicationLog,
    ] = await Promise.all([
      prisma.task
        .findMany({ orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }] }),
      prisma.supply.findMany({ orderBy: { name: 'asc' } }),
      prisma.waitlistEntry.findMany({ orderBy: { createdAt: 'asc' } }),
      (isOwner || canManageTasks)
        ? prisma.messageTemplate.findMany({ orderBy: { name: 'asc' } })
        : Promise.resolve([]),
      (isOwner || canViewLogs)
        ? prisma.communicationLog.findMany({ orderBy: { createdAt: 'desc' } })
        : Promise.resolve([]),
    ]);

    const linkedWaitlistEntries = await reconcileSiteBookingWaitlistClients(prisma, waitlistEntries);

    // Filter waitlist entries for staff without calendar.view_all
    const filteredWaitlist = linkedWaitlistEntries.filter((w) => {
      if (canViewAllCalendar) return true;
      if (!userEmpId) return false;
      const entryEmpId = getWaitlistEmployeeId(w);
      return entryEmpId && Number(entryEmpId) === userEmpId;
    });
    const pricedWaitlist = await enrichWaitlistBookingPrices(filteredWaitlist);

    res.json({
      success: true,
      data: {
        communicationLog: communicationLog.map((l) => sanitizeCommLog(l, canViewContacts)),
        messageTemplates: messageTemplates.map(withStoredId),
        supplies: supplies.map((supply) => serializeSupply(supply, req.auth)),
        tasks: tasks
          .filter((task) => {
            if (isNote(task)) {
              return !notePayload(task).deletedAt && canAccessNote(req.auth, task);
            }
            return canManageTasks;
          })
          .map(withStoredId),
        waitlistEntries: pricedWaitlist.map((w) => sanitizeWaitlist(w, canViewContacts)),
      },
    });
  } catch (err) {
    const response = getHttpErrorResponse(err);
    console.error('Operations state error:', err);
    res.status(response.status).json({ success: false, error: response.message });
  }
});

// ==================== Task CRUD ====================
router.post('/tasks', async (req, res) => {
  let data = buildTaskData(req.body ?? {});
  if (isNote(data)) {
    data = stampNoteAccess(data, req.auth);
  } else if (!hasPermission(req.auth, PERMISSIONS.TASKS_MANAGE)) {
    return denyAccess(res);
  }
  if (!data.title) {
    return res.status(400).json({ success: false, error: 'Task title is required' });
  }

  try {
    const mutation = await executeIdempotentMutation(prisma, req, 'create-task', async (tx) => {
      if (!isNote(data)) {
        const raw = objectPayload(data.payload);
        const payload = {...raw, ...objectPayload(raw.payload)};
        if (hasAcquisitionKey(payload)) {
          const existing = findAcquisitionTask(await listWorkTasks(tx), payload.templateKey);
          if (existing) return [withStoredId(existing), []];
        }
        assertTaskCompletionResults(null, data);
      }
      const saved = await tx.task.create({data});
      const demotedTasks = (await clearOtherMainTasks(tx, saved)).map(({after}) => withStoredId(after));
      await recordAuditLog(tx, req, {
        action: 'create task', after: saved, entity: 'Task', entityId: saved.id,
        metadata: {demotedTaskIds: demotedTasks.map(({id}) => id)},
      });
      return [withStoredId(saved), demotedTasks];
    }, {runTransaction: runSerializableTransaction});
    sendTaskSave(res, mutation);
  } catch (error) {
    const response = getHttpErrorResponse(error);
    res.status(response.status).json({success: false, error: response.message});
  }
});

router.post('/tasks/acquisition-plan/sync', requirePermission(PERMISSIONS.TASKS_MANAGE), async (req, res) => {
  try {
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'sync-acquisition-plan', async (tx) => {
      const current = await listWorkTasks(tx);
      const now = new Date();
      const startDate = new Intl.DateTimeFormat('sv-SE', {timeZone: 'Europe/Warsaw'}).format(now);
      const {creates, updates, related} = planAcquisitionSync(current, startDate, now.toISOString());
      const ids = new Set(related.map(({id}) => id));
      const createdIds = [];

      for (const task of current) {
        const payload = updates.get(task.id);
        if (!payload) continue;
        await tx.task.update({where: {id: task.id}, data: {payload, updatedAt: getNextTaskUpdatedAt(task)}});
        ids.add(task.id);
      }
      for (const data of creates) {
        const saved = await tx.task.create({data: {...data, dueDate: toDate(data.dueDate)}});
        ids.add(saved.id);
        createdIds.push(saved.id);
      }

      const changed = updates.size + createdIds.length;
      if (changed) {
        await recordAuditLog(tx, req, {
          action: 'sync acquisition plan', entity: 'Task',
          after: {updatedIds: [...updates.keys()], createdIds},
        });
      }
      return {ids: [...ids], changed};
    }, {runTransaction: runSerializableTransaction});

    const tasks = await prisma.task.findMany({where: {id: {in: result.ids}}, orderBy: {id: 'asc'}});
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({success: true, data: {tasks: tasks.filter((task) => !isNote(task)).map(withStoredId), changed: result.changed}});
  } catch (error) {
    const response = getHttpErrorResponse(error);
    res.status(response.status).json({success: false, error: response.message});
  }
});

router.post('/tasks/transfer-checklist-item', requirePermission(PERMISSIONS.TASKS_MANAGE), async (req, res) => {
  try {
    const {sourceTaskId, sourceDate, checklistItemId, sourceUpdatedAt, targetDate} = req.body ?? {};
    const id = Number(sourceTaskId);
    const itemId = String(checklistItemId ?? '');
    const cleanTargetDate = readChecklistDate(targetDate);
    const cleanSourceDate = readChecklistDate(sourceDate);
    if (!Number.isSafeInteger(id) || id <= 0 || !itemId.trim() || !cleanTargetDate || (sourceDate && !cleanSourceDate)) {
      return res.status(400).json({success: false, error: 'Укажите задачу, пункт и действительную дату переноса'});
    }
    const sourceVersion = parseRecordVersion(sourceUpdatedAt, 'sourceUpdatedAt') ?? getRequestVersion(req);

    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'transfer-checklist-item', async (tx) => {
      const existing = await tx.task.findUnique({where: {id}});
      if (!existing) throw Object.assign(new Error('Source task not found'), {status: 404});
      if (isNote(existing) && (!isOwnerAuth(req.auth) || !canAccessNote(req.auth, existing))) {
        throw Object.assign(new Error('Доступ запрещён'), {status: 403});
      }
      assertRecordVersion(existing, sourceVersion);

      const {date, item, payload, update} = planChecklistTransfer(existing, {
        sourceDate: cleanSourceDate, targetDate: cleanTargetDate, itemId, now: new Date().toISOString(),
      });
      const updatedSourceTask = await updateWithVersion(tx.task, {
        id: existing.id,
        data: {...update, updatedAt: getNextTaskUpdatedAt(existing)},
        payload: {expectedUpdatedAt: existing.updatedAt},
      });

      const newTaskData = {
        type: 'task',
        title: String(item.text).trim(),
        description: `Перенесено из задачи «${existing.title}»${date ? ` (${date})` : ''}`,
        note: `Перенесено из задачи «${existing.title}»`,
        dueDate: toDate(cleanTargetDate),
        priority: existing.priority || 'medium',
        status: 'active',
        completed: false,
        sortOrder: 0,
        payload: {
          areaId: payload.areaId || 'general',
          areaLabel: payload.areaLabel || '',
          assigneeId: payload.assigneeId || '',
          assigneeName: payload.assigneeName || '',
          originTaskId: existing.id,
          originTaskTitle: existing.title,
          originChecklistItemId: item.id,
          originDate: date,
          transferredFromChecklist: true,
          dueDate: cleanTargetDate,
        },
      };

      const createdNewTask = await tx.task.create({ data: newTaskData });

      await recordAuditLog(tx, req, {
        action: 'transfer checklist item',
        after: updatedSourceTask,
        before: existing,
        entity: 'Task',
        entityId: existing.id,
        metadata: {checklistItemId, targetTaskId: createdNewTask.id, targetDate: cleanTargetDate},
      });

      return {
        sourceTask: withStoredId(updatedSourceTask),
        newTask: withStoredId(createdNewTask),
      };
    });

    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({
      success: true,
      data: result,
    });
  } catch (err) {
    const response = getHttpErrorResponse(err);
    if (response.status >= 500) console.error('Transfer checklist item error:', err);
    res.status(response.status || 500).json({ success: false, error: response.message });
  }
});

router.patch('/tasks/areas/rename', requirePermission(PERMISSIONS.TASKS_MANAGE), async (req, res) => {
  const {areaId, areaLabel, expectedVersions} = req.body ?? {};
  const id = typeof areaId === 'string' ? areaId.trim() : '';
  const label = typeof areaLabel === 'string' ? areaLabel.trim() : '';
  const invalid = () => res.status(400).json({success: false, error: 'Укажите направление, название и версии задач'});
  if (!id || !label || !Array.isArray(expectedVersions) || !expectedVersions.length) return invalid();

  try {
    const versions = parseTaskVersions(expectedVersions);

    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'rename-task-area', async (tx) => {
      const records = await listWorkTasks(tx);
      const group = records.flatMap((record) => {
        if (isNote(record)) return [];
        const raw = objectPayload(record.payload);
        const nested = objectPayload(raw.payload);
        const payload = {...raw, ...nested};
        const recordAreaId = String(payload.areaId ?? '').trim() || 'general';
        return recordAreaId === id ? [{record, raw, nested, payload}] : [];
      });
      if (group.length !== versions.size || group.some(({record}) => !versions.has(record.id))) {
        throw staleWriteError();
      }
      group.forEach(({record}) => assertRecordVersion(record, versions.get(record.id)));

      const saved = [];
      const before = [];
      for (const {record, raw, nested, payload} of group) {
        if (payload.areaLabel === label) {
          saved.push(withStoredId(record));
          continue;
        }
        const updated = await tx.task.update({
          where: {id: record.id},
          data: {
            payload: Object.keys(nested).length
              ? {...raw, payload: {...nested, areaLabel: label}}
              : {...raw, areaLabel: label},
            updatedAt: getNextTaskUpdatedAt(record),
          },
        });
        before.push({id: record.id, areaLabel: payload.areaLabel ?? ''});
        saved.push(withStoredId(updated));
      }
      if (before.length) {
        await recordAuditLog(tx, req, {
          action: 'rename task area', entity: 'Task', entityId: id,
          before, after: before.map(({id: taskId}) => ({id: taskId, areaLabel: label})),
        });
      }
      return saved;
    }, {runTransaction: runSerializableTransaction});

    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({success: true, data: result});
  } catch (error) {
    const response = getHttpErrorResponse(error);
    res.status(response.status).json({success: false, error: response.message});
  }
});

router.get('/tasks/:id', (req, res) => {
  const id = Number(req.params.id);
  respond(res, prisma.task.findUnique({ where: { id } }).then((task) => {
    if (isNote(task) && !canAccessNote(req.auth, task)) {
      const error = new Error('Доступ запрещён');
      error.status = 403;
      throw error;
    }
    if (!isNote(task) && !hasPermission(req.auth, PERMISSIONS.TASKS_MANAGE)) {
      const error = new Error('Доступ запрещён');
      error.status = 403;
      throw error;
    }
    return withStoredId(task);
  }));
});

router.put('/tasks/:id', async (req, res) => {
  const id = getRouteId(req, res);
  if (id === null) return;

  try {
    const target = await prisma.task.findUnique({where: {id}});
    if (!canEditTask(req.auth, target)) return denyAccess(res);

    const isMove = req.body?.recordMove === true;
    const moveKey = isMove ? getIdempotencyKey(req) : null;
    if (isMove && (!moveKey || !parseRecordVersion(req.body.updatedAt))) {
      return res.status(400).json({success: false, error: 'Task move requires a version and an idempotency key'});
    }

    const mutation = await executeIdempotentMutation(prisma, req, 'update-task', async (tx) => {
      const existing = await tx.task.findUnique({where: {id}});
      if (!existing) throw Object.assign(new Error('Task not found'), {status: 404});
      if (!canEditTask(req.auth, existing)) {
        throw Object.assign(new Error('Доступ запрещён'), {status: 403});
      }
      let data = {...buildTaskData({...req.body, id}), updatedAt: getNextTaskUpdatedAt(existing)};
      if (isNote(existing) !== isNote(data)) {
        throw Object.assign(new Error('Task type cannot be changed'), {status: 400});
      }
      if (isNote(existing)) {
        data = {...data, payload: {...notePayload(existing), ...notePayload(data)}};
      }
      if (!data.title) throw Object.assign(new Error('Task title is required'), {status: 400});

      if (isMove) {
        if (isNote(existing)) throw Object.assign(new Error('Only tasks can be moved'), {status: 400});
        assertRecordVersion(existing, parseRecordVersion(req.body.updatedAt));
        data = {dueDate: data.dueDate, payload: data.payload, updatedAt: data.updatedAt};
      }

      if (!isNote(existing)) {
        const version = parseRecordVersion(req.body?.expectedUpdatedAt ?? req.body?.updatedAt);
        assertRecordVersion(existing, version);
        assertTaskCompletionResults(existing, {...existing, ...data});
      }
      const saved = await updateWithVersion(tx.task, {data, id, payload: req.body});
      const demotions = await clearOtherMainTasks(tx, saved, existing, {selectedDate: req.body?.mainTaskDate});
      const demotedTasks = demotions.map(({after}) => withStoredId(after));
      await recordAuditLog(tx, req, {
        action: isMove ? 'move task' : 'update task',
        after: saved, before: existing, entity: 'Task', entityId: id,
        metadata: {demotedTaskIds: demotedTasks.map(({id}) => id)},
      });
      const result = [withStoredId(saved), demotedTasks];
      if (isMove) {
        result.push([{
          id, dueDate: existing.dueDate, payload: existing.payload, version: saved.updatedAt,
        }, ...demotions.map(({before, after}) => ({
          id: before.id, payload: before.payload, version: after.updatedAt,
        }))]);
      }
      return result;
    }, {runTransaction: runSerializableTransaction});
    sendTaskSave(res, mutation, moveKey);
  } catch (error) {
    const response = getHttpErrorResponse(error);
    res.status(response.status).json({success: false, error: response.message});
  }
});

router.post('/tasks/:id/undo-move', requirePermission(PERMISSIONS.TASKS_MANAGE), async (req, res) => {
  const id = getRouteId(req, res);
  if (id === null) return;
  const moveKey = req.body?.moveKey;
  if (typeof moveKey !== 'string' || !/^[A-Za-z0-9._:-]{8,128}$/.test(moveKey)) {
    return res.status(400).json({success: false, error: 'Task move key is invalid'});
  }

  try {
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'undo-task-move', async (tx) => {
      const receipt = await findMutationReceipt(tx, req, 'update-task', moveKey);
      const snapshots = receipt?.payload?.response?.[2];
      if (!Array.isArray(snapshots) || snapshots[0]?.id !== id) {
        throw Object.assign(new Error('Перенос задачи не найден'), {status: 404});
      }

      const records = await tx.task.findMany({where: {id: {in: snapshots.map((row) => row.id)}}, orderBy: {id: 'asc'}});
      const versions = new Map(snapshots.map((row) => [row.id, row]));
      if (records.length !== snapshots.length || records.some(isNote)) throw staleWriteError();
      records.forEach((record) => assertRecordVersion(record, parseRecordVersion(versions.get(record.id).version)));

      const restored = [];
      for (const before of records) {
        const snapshot = versions.get(before.id);
        const data = {payload: snapshot.payload ?? Prisma.DbNull, updatedAt: getNextTaskUpdatedAt(before)};
        if (Object.hasOwn(snapshot, 'dueDate')) data.dueDate = toDate(snapshot.dueDate);
        const after = await tx.task.update({where: {id: before.id}, data});
        restored.push({before, after});
      }
      for (const {before, after} of restored) {
        await clearOtherMainTasks(tx, after, before, {rejectConflict: true});
      }
      await recordAuditLog(tx, req, {
        action: 'undo task move', entity: 'Task', entityId: id,
        before: restored.map(({before}) => before), after: restored.map(({after}) => after),
      });
      return restored.map(({after}) => withStoredId(after));
    }, {runTransaction: runSerializableTransaction});
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({success: true, data: result});
  } catch (error) {
    const response = getHttpErrorResponse(error);
    res.status(response.status).json({success: false, error: response.message});
  }
});

router.post('/tasks/templates/bulk-delete', requireOwner, async (req, res) => {
  try {
    const versions = parseTaskVersions(req.body?.expectedVersions);
    const ids = [...versions.keys()];
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'delete-task-templates', async (tx) => {
      const tasks = await tx.task.findMany({where: {id: {in: ids}}, orderBy: {id: 'asc'}});
      if (tasks.length !== ids.length) throw staleWriteError();
      for (const task of tasks) {
        const raw = objectPayload(task.payload);
        const payload = {...raw, ...objectPayload(raw.payload)};
        if (isNote(task) || (payload.repeat?.enabled !== true && payload.taskKind !== 'daily')) {
          throw Object.assign(new Error('Можно удалить только шаблоны регулярных задач'), {status: 422});
        }
        assertRecordVersion(task, versions.get(task.id));
      }

      const deleted = await tx.task.deleteMany({where: {id: {in: ids}}});
      if (deleted.count !== ids.length) throw staleWriteError();
      await recordAuditLog(tx, req, {action: 'delete task templates', before: tasks, entity: 'Task'});
      return ids;
    }, {runTransaction: runSerializableTransaction});

    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({success: true, data: result});
  } catch (error) {
    const response = getHttpErrorResponse(error);
    res.status(response.status).json({success: false, error: response.message});
  }
});

router.delete('/tasks/:id', async (req, res) => {
  const id = getRouteId(req, res);
  if (id === null) return;

  try {
    const target = await prisma.task.findUnique({where: {id}, select: {type: true}});
    const trash = isNote(target);
    if (!trash && !isOwnerAuth(req.auth)) return denyAccess(res);

    const {replayed, result} = await executeIdempotentMutation(prisma, req, trash ? 'trash-note' : 'delete-task', async (tx) => {
      const existing = await tx.task.findUnique({where: {id}});
      if (!existing) throw Object.assign(new Error('Task not found'), {status: 404});
      if (isNote(existing) !== trash) throw staleWriteError();
      if (trash && !canAccessNote(req.auth, existing)) {
        throw Object.assign(new Error('Доступ запрещён'), {status: 403});
      }
      assertRecordVersion(existing, getRequestVersion(req));

      if (trash) {
        const payload = notePayload(existing);
        if (payload.deletedAt) return withStoredId(existing);
        const saved = await updateWithVersion(tx.task, {
          id,
          payload: {expectedUpdatedAt: existing.updatedAt},
          data: {
            payload: {
              ...payload,
              deletedAt: new Date().toISOString(),
              noteVersion: (Number(payload.noteVersion) || 0) + 1,
            },
            status: 'deleted',
          },
        });
        await recordAuditLog(tx, req, {action: 'move note to trash', after: saved, before: existing, entity: 'Task', entityId: id});
        return withStoredId(saved);
      }

      const deleted = await deleteWithVersion(tx.task, {id, expectedUpdatedAt: existing.updatedAt});
      await recordAuditLog(tx, req, {action: 'delete task', before: deleted, entity: 'Task', entityId: id});
      return withStoredId(deleted);
    });
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({success: true, data: result});
  } catch (error) {
    const response = getHttpErrorResponse(error);
    res.status(response.status).json({success: false, error: response.message});
  }
});

router.get('/tasks', (req, res) => {
  respond(
    res,
    prisma.task
      .findMany({ orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }] })
      .then((records) => records
        .filter((task) => isNote(task)
          ? canAccessNote(req.auth, task) && !notePayload(task).deletedAt
          : hasPermission(req.auth, PERMISSIONS.TASKS_MANAGE))
        .map(withStoredId)),
  );
});

// ==================== Personal and work notes ====================
router.patch('/notes/:id', async (req, res) => {
  const id = Number(req.params.id);
  try {
    await ensureNoteTables(prisma);
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'patch-note', async (tx) => {
      const existing = await tx.task.findUnique({where: {id}});
      if (!existing || !isNote(existing)) {
        const error = new Error('Note not found');
        error.status = 404;
        throw error;
      }
      if (!canAccessNote(req.auth, existing)) {
        const error = new Error('Доступ запрещён');
        error.status = 403;
        throw error;
      }

      const currentPayload = notePayload(existing);
      const currentVersion = Number(currentPayload.noteVersion) || 0;
      const expectedVersion = Number(req.body?.expectedVersion);
      if (Number.isInteger(expectedVersion) && expectedVersion !== currentVersion) {
        const error = new Error('Note was changed on another device');
        error.status = 409;
        throw error;
      }

      if (notePayload(existing).deletedAt) throw staleWriteError();
      await saveRevisionIfDue(tx, existing);
      const incomingPayload = objectPayload(req.body?.payload);
      const requestedVisibility = String(incomingPayload.visibility || currentPayload.visibility || '').toLowerCase();
      const nextVisibility = isOwnerAuth(req.auth)
        ? (['private', 'work', 'owner'].includes(requestedVisibility) ? requestedVisibility : 'owner')
        : (['private', 'work'].includes(requestedVisibility) ? requestedVisibility : getNoteAccess(existing).visibility);
      const nextPayload = {
        ...currentPayload,
        ...incomingPayload,
        ownerUserId: currentPayload.ownerUserId || getAuthUserId(req.auth),
        visibility: nextVisibility,
        lastEditedAt: new Date().toISOString(),
        noteVersion: currentVersion + 1,
      };
      const content = req.body?.note ?? req.body?.description ?? existing.note ?? existing.description;
      const saved = await updateWithVersion(tx.task, {
        id,
        payload: {expectedUpdatedAt: existing.updatedAt},
        data: {
          description: content,
          note: content,
          payload: nextPayload,
          priority: req.body?.priority ?? existing.priority,
          title: String(req.body?.title ?? existing.title).trim() || existing.title,
        },
      });
      await recordAuditLog(tx, req, {action: 'update note', after: saved, before: existing, entity: 'Task', entityId: id});
      return withStoredId(saved);
    });
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({success: true, data: result});
  } catch (error) {
    const response = getHttpErrorResponse(error);
    res.status(response.status).json({success: false, error: response.message});
  }
});

router.get('/notes-trash', async (req, res) => {
  try {
    const notes = await prisma.task.findMany({where: {type: 'note'}, orderBy: {updatedAt: 'desc'}});
    res.json({
      success: true,
      data: notes
        .filter((note) => canAccessNote(req.auth, note) && Boolean(notePayload(note).deletedAt))
        .map(withStoredId),
    });
  } catch (error) {
    const response = getHttpErrorResponse(error);
    res.status(response.status).json({success: false, error: response.message});
  }
});

router.post('/notes/:id/restore', async (req, res) => {
  const id = getRouteId(req, res);
  if (id === null) return;

  try {
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'restore-note', async (tx) => {
      const existing = await tx.task.findUnique({where: {id}});
      if (!isNote(existing)) throw Object.assign(new Error('Note not found'), {status: 404});
      if (!canAccessNote(req.auth, existing)) {
        throw Object.assign(new Error('Доступ запрещён'), {status: 403});
      }
      assertRecordVersion(existing, getRequestVersion(req));
      const payload = {...notePayload(existing)};
      if (!payload.deletedAt) return withStoredId(existing);
      delete payload.deletedAt;
      payload.noteVersion = (Number(payload.noteVersion) || 0) + 1;
      const saved = await updateWithVersion(tx.task, {
        id,
        payload: {expectedUpdatedAt: existing.updatedAt},
        data: {payload, status: 'active'},
      });
      await recordAuditLog(tx, req, {action: 'restore note', after: saved, before: existing, entity: 'Task', entityId: id});
      return withStoredId(saved);
    });
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({success: true, data: result});
  } catch (error) {
    const response = getHttpErrorResponse(error);
    res.status(response.status).json({success: false, error: response.message});
  }
});

router.delete('/notes/:id/permanent', async (req, res) => {
  const id = getRouteId(req, res);
  if (id === null) return;

  try {
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'delete-note-permanently', async (tx) => {
      const existing = await tx.task.findUnique({where: {id}});
      if (!isNote(existing)) throw Object.assign(new Error('Deleted note not found'), {status: 404});
      if (!canAccessNote(req.auth, existing)) {
        throw Object.assign(new Error('Доступ запрещён'), {status: 403});
      }
      assertRecordVersion(existing, getRequestVersion(req));
      if (!notePayload(existing).deletedAt) {
        throw Object.assign(new Error('Deleted note not found'), {status: 404});
      }
      const deleted = await deleteWithVersion(tx.task, {id, expectedUpdatedAt: existing.updatedAt});
      await recordAuditLog(tx, req, {action: 'delete note permanently', before: deleted, entity: 'Task', entityId: id});
      return {id};
    });
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({success: true, data: result});
  } catch (error) {
    const response = getHttpErrorResponse(error);
    res.status(response.status).json({success: false, error: response.message});
  }
});

router.get('/notes/:id/revisions', async (req, res) => {
  const id = Number(req.params.id);
  try {
    await ensureNoteTables(prisma);
    const note = await prisma.task.findUnique({where: {id}});
    if (!note || !isNote(note)) return res.status(404).json({success: false, error: 'Note not found'});
    if (!canAccessNote(req.auth, note)) return denyAccess(res);
    const rows = await prisma.$queryRaw`
      select id, note_id, title, content, priority, version, created_at
      from note_revisions
      where note_id = ${id}
      order by created_at desc
      limit 50
    `;
    res.json({
      success: true,
      data: rows.map((row) => ({...row, id: String(row.id)})),
    });
  } catch (error) {
    const response = getHttpErrorResponse(error);
    res.status(response.status).json({success: false, error: response.message});
  }
});

router.post('/notes/:id/revisions/:revisionId/restore', async (req, res) => {
  const id = Number(req.params.id);
  try {
    const revisionId = BigInt(req.params.revisionId);
    const expectedVersion = Number(req.body?.expectedVersion);
    if (!Number.isInteger(expectedVersion) || expectedVersion < 0) {
      return res.status(400).json({success: false, error: 'expectedVersion is required'});
    }
    await ensureNoteTables(prisma);
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'restore-note-revision', async (tx) => {
      const existing = await tx.task.findUnique({where: {id}});
      if (!existing || !isNote(existing)) {
        const error = new Error('Note not found');
        error.status = 404;
        throw error;
      }
      if (!canAccessNote(req.auth, existing)) {
        const error = new Error('Доступ запрещён');
        error.status = 403;
        throw error;
      }
      assertRecordVersion(existing, getRequestVersion(req));
      const currentVersion = Number(notePayload(existing).noteVersion) || 0;
      if (expectedVersion !== currentVersion) {
        const error = new Error('Note was changed on another device');
        error.status = 409;
        throw error;
      }
      const revisions = await tx.$queryRaw`
        select title, content, priority, payload
        from note_revisions
        where id = ${revisionId} and note_id = ${id}
        limit 1
      `;
      const revision = revisions?.[0];
      if (!revision) {
        const error = new Error('Revision not found');
        error.status = 404;
        throw error;
      }
      if (notePayload(existing).deletedAt) throw staleWriteError();
      await saveRevisionIfDue(tx, existing);
      const saved = await updateWithVersion(tx.task, {
        id,
        payload: {expectedUpdatedAt: existing.updatedAt},
        data: {
          description: revision.content,
          note: revision.content,
          payload: {...objectPayload(revision.payload), noteVersion: currentVersion + 1, lastEditedAt: new Date().toISOString()},
          priority: revision.priority,
          title: revision.title,
        },
      });
      await recordAuditLog(tx, req, {action: 'restore note revision', after: saved, before: existing, entity: 'Task', entityId: id});
      return withStoredId(saved);
    });
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({success: true, data: result});
  } catch (error) {
    const response = getHttpErrorResponse(error);
    res.status(response.status).json({success: false, error: response.message});
  }
});

router.get('/notes/:id/attachments', async (req, res) => {
  const id = Number(req.params.id);
  try {
    await ensureNoteTables(prisma);
    const note = await prisma.task.findUnique({where: {id}});
    if (!note || !isNote(note)) return res.status(404).json({success: false, error: 'Note not found'});
    if (!canAccessNote(req.auth, note)) return denyAccess(res);
    const rows = await prisma.$queryRaw`
      select id, note_id, file_name, mime_type, size_bytes, created_at
      from note_attachments
      where note_id = ${id}
      order by created_at asc
    `;
    res.json({success: true, data: rows});
  } catch (error) {
    const response = getHttpErrorResponse(error);
    res.status(response.status).json({success: false, error: response.message});
  }
});

router.post('/notes/:id/attachments', async (req, res) => {
  const noteId = Number(req.params.id);
  const mimeType = String(req.body?.mimeType ?? '').toLowerCase();
  const data = decodeBase64(req.body?.dataBase64);
  if (!NOTE_ATTACHMENT_TYPES.has(mimeType)) {
    return res.status(422).json({success: false, error: 'Unsupported attachment type'});
  }
  if (!data?.length || data.length > NOTE_ATTACHMENT_MAX_BYTES) {
    return res.status(422).json({success: false, error: 'Attachment must be smaller than 8 MB'});
  }
  try {
    await ensureNoteTables(prisma);
    const note = await prisma.task.findUnique({where: {id: noteId}});
    if (!note || !isNote(note)) return res.status(404).json({success: false, error: 'Note not found'});
    if (!canAccessNote(req.auth, note)) return denyAccess(res);
    const fileName = cleanFileName(req.body?.fileName);
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'upload-note-attachment', async (tx) => {
      const id = crypto.randomUUID();
      const rows = await tx.$queryRaw`
        insert into note_attachments (id, note_id, file_name, mime_type, size_bytes, data)
        values (${id}, ${noteId}, ${fileName}, ${mimeType}, ${data.length}, ${data})
        returning id, note_id, file_name, mime_type, size_bytes, created_at
      `;
      const attachment = rows[0];
      await recordAuditLog(tx, req, {action: 'upload note attachment', after: attachment, entity: 'NoteAttachment', entityId: id});
      return attachment;
    });
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.status(replayed ? 200 : 201).json({success: true, data: result});
  } catch (error) {
    const response = getHttpErrorResponse(error);
    res.status(response.status).json({success: false, error: response.message});
  }
});

router.get('/notes/attachments/:attachmentId/content', async (req, res) => {
  try {
    await ensureNoteTables(prisma);
    const rows = await prisma.$queryRaw`
      select id, note_id, file_name, mime_type, data
      from note_attachments
      where id = ${String(req.params.attachmentId)}
      limit 1
    `;
    const attachment = rows?.[0];
    if (!attachment) return res.status(404).json({success: false, error: 'Attachment not found'});
    const note = await prisma.task.findUnique({where: {id: Number(attachment.note_id)}});
    if (!canAccessNote(req.auth, note)) return denyAccess(res);
    res.set('Content-Type', attachment.mime_type);
    res.set('Content-Disposition', `inline; filename="${cleanFileName(attachment.file_name)}"`);
    res.set('Cache-Control', 'private, max-age=300');
    return res.send(attachment.data);
  } catch (error) {
    const response = getHttpErrorResponse(error);
    return res.status(response.status).json({success: false, error: response.message});
  }
});

router.delete('/notes/attachments/:attachmentId', async (req, res) => {
  try {
    await ensureNoteTables(prisma);
    const attachmentId = String(req.params.attachmentId);
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'delete-note-attachment', async (tx) => {
      const attachments = await tx.$queryRaw`
        select id, note_id, file_name, mime_type, size_bytes, created_at
        from note_attachments
        where id = ${attachmentId}
        limit 1
      `;
      const attachment = attachments?.[0];
      if (!attachment) {
        const error = new Error('Attachment not found');
        error.status = 404;
        throw error;
      }
      const note = await tx.task.findUnique({where: {id: Number(attachment.note_id)}});
      if (!canAccessNote(req.auth, note)) {
        const error = new Error('Доступ запрещён');
        error.status = 403;
        throw error;
      }
      const count = await tx.$executeRaw`
        delete from note_attachments where id = ${attachmentId}
      `;
      await recordAuditLog(tx, req, {action: 'delete note attachment', before: attachment, entity: 'NoteAttachment', entityId: attachmentId});
      return {deleted: Number(count)};
    });
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({success: true, data: result});
  } catch (error) {
    const response = getHttpErrorResponse(error);
    res.status(response.status).json({success: false, error: response.message});
  }
});

// ==================== Waitlist CRUD ====================
router.post('/waitlist', async (req, res) => {
  const scopedPayload = scopeWaitlistPayload(req.auth, {...req.body});
  if (!scopedPayload) return denyAccess(res);
  for (const key of ['siteBookingRequestId', 'linkedCalendarEntryId', 'deletedAt', 'previousStatus', 'payload']) {
    delete scopedPayload[key];
  }
  if (scopedPayload.source === 'site-booking') delete scopedPayload.source;
  if (!isOpenWaitlistStatus(scopedPayload.status) && scopedPayload.status !== 'closed') {
    return res.status(400).json({success: false, error: 'Некорректный начальный статус заявки'});
  }
  const data = buildWaitlistEntryData(scopedPayload);
  if (!data.clientName) {
    return res.status(400).json({ success: false, error: 'Waitlist client name is required' });
  }

  try {
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'create-waitlist-entry', async (tx) => {
      await assertLiveClientReference(tx,data.clientId);
      const saved = withStoredId(await tx.waitlistEntry.create({data}));
      await recordAuditLog(tx, req, {
        action: 'create waitlist entry',
        after: saved,
        before: null,
        entity: 'WaitlistEntry',
        entityId: saved.id,
      });
      return saved;
    }, {runTransaction:runSerializableTransaction});
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({success: true, data: result});
  } catch (error) {
    const response = getHttpErrorResponse(error);
    res.status(response.status).json({success: false, error: response.message});
  }
});

router.get('/waitlist/:id', async (req, res) => {
  const id = Number(req.params.id);
  const canViewContacts = hasPermission(req.auth, PERMISSIONS.CLIENTS_VIEW_CONTACTS);
  try {
    const record = await prisma.waitlistEntry.findUnique({ where: { id } });
    if (!record) return res.status(404).json({ success: false, error: 'Waitlist entry not found' });
    if (!canAccessWaitlistEntry(req.auth, record)) return denyAccess(res);
    res.json({ success: true, data: sanitizeWaitlist(record, canViewContacts) });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.put('/waitlist/:id', async (req, res) => {
  const id = getRouteId(req, res);
  if (id === null) return;

  try {
    const target = await prisma.waitlistEntry.findUnique({where: {id}});
    if (!target) return res.status(404).json({success: false, error: 'Waitlist entry not found'});
    if (!canAccessWaitlistEntry(req.auth, target)) return denyAccess(res);

    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'update-waitlist-entry', async (tx) => {
      const before = await tx.waitlistEntry.findUnique({where: {id}});
      if (!before) throw Object.assign(new Error('Waitlist entry not found'), {status: 404});
      if (!canAccessWaitlistEntry(req.auth, before)) {
        throw Object.assign(new Error('Доступ запрещён'), {status: 403});
      }
      const version = parseRecordVersion(req.body?.expectedUpdatedAt ?? req.body?.updatedAt);
      assertRecordVersion(before, version);
      const input = req.body ?? {};
      const payload = objectPayload(before.payload);
      const status = cleanOptionalString(input.status) ?? before.status;
      if (status !== before.status && (!isOpenWaitlistStatus(before.status) || payload.deletedAt ||
        (!isOpenWaitlistStatus(status) && !(status === 'closed' && !payload.siteBookingRequestId)))) {
        throw Object.assign(new Error('Статус заявки уже изменился или требует отдельного действия'), {status: 409});
      }
      const fieldNames = ['note', 'preferredDate', 'preferredMaster', 'preferredService', 'preferredTimeFrom', 'preferredTimeTo'];
      const data = Object.fromEntries(fieldNames.filter((key) => Object.hasOwn(input, key))
        .map((key) => [key, cleanOptionalString(input[key])]));
      if (status !== before.status) data.status = status;
      if (status === 'offered' && Object.hasOwn(input, 'lastOfferedAt')) {
        const lastOfferedAt = toDate(input.lastOfferedAt);
        if (!lastOfferedAt) throw Object.assign(new Error('Некорректная дата предложения'), {status: 400});
        data.lastOfferedAt = lastOfferedAt;
        if (input.lastOfferedSlot && typeof input.lastOfferedSlot === 'object') data.lastOfferedSlot = input.lastOfferedSlot;
      }

      const nextPayload = {...payload};
      // Older records duplicated editable columns inside the JSON payload.
      Object.keys(data).forEach((key) => delete nextPayload[key]);
      const updated = await updateWithVersion(tx.waitlistEntry, {
        data: {...data, payload: Object.keys(nextPayload).length ? nextPayload : Prisma.DbNull, updatedAt: new Date(Math.max(Date.now(), before.updatedAt.getTime() + 1))},
        id,
        payload: {expectedUpdatedAt: before.updatedAt},
      });
      await recordAuditLog(tx, req, {
        action: 'update waitlist entry',
        after: updated,
        before,
        entity: 'WaitlistEntry',
        entityId: id,
      });
      return updated;
    }, {runTransaction: runSerializableTransaction});

    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({success: true, data: sanitizeWaitlist(result, hasPermission(req.auth, PERMISSIONS.CLIENTS_VIEW_CONTACTS))});
  } catch (error) {
    const response = getHttpErrorResponse(error);
    res.status(response.status).json({success: false, error: response.message});
  }
});

router.post('/waitlist/:id/reject', async (req,res) => {
  const id = getRouteId(req,res);
  if(id===null)return;
  if(!hasPermission(req.auth, PERMISSIONS.CALENDAR_MANAGE_ALL) && !hasPermission(req.auth, PERMISSIONS.CALENDAR_MANAGE_ASSIGNED))return denyAccess(res);
  try{
    const {replayed,result}=await executeIdempotentMutation(prisma,req,'reject-waitlist-entry',async tx=>{
      const {before,after}=await rejectWaitlistEntry(tx,id,{auth:req.auth,expectedUpdatedAt:getRequestVersion(req)});
      await recordAuditLog(tx,req,{action:'reject waitlist entry',before:withStoredId(before),after:withStoredId(after),entity:'WaitlistEntry',entityId:id});
      return after;
    },{runTransaction:runSerializableTransaction});
    if(replayed)res.set('Idempotency-Replayed','true');
    res.json({success:true,data:sanitizeWaitlist(result,hasPermission(req.auth,PERMISSIONS.CLIENTS_VIEW_CONTACTS))});
  }catch(error){
    const response=getHttpErrorResponse(error);
    res.status(response.status).json({success:false,error:response.message});
  }
});

router.delete('/waitlist/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) {
    return res.status(400).json({ success: false, error: 'Invalid ID' });
  }
  try {
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'delete-waitlist-entry', async (tx) => {
      const before = await tx.waitlistEntry.findUnique({where: {id}});
      if (!before) {
        const error = new Error('Запись не найдена');
        error.status = 404;
        throw error;
      }
      if (!canAccessWaitlistEntry(req.auth, before)) {
        throw Object.assign(new Error('Доступ запрещён'), {status: 403});
      }
      const expectedUpdatedAt = getRequestVersion(req);
      assertRecordVersion(before, expectedUpdatedAt);
      const existingPayload = before.payload && typeof before.payload === 'object' ? before.payload : {};
      if (before.status === 'deleted' || existingPayload.deletedAt) return withStoredId(before);
      const updated = await updateWithVersion(tx.waitlistEntry, {
        id,
        payload: {expectedUpdatedAt: before.updatedAt},
        data: {
          payload: {
            ...existingPayload,
            deletedAt: new Date().toISOString(),
            previousStatus: before.status || 'active',
          },
          status: 'deleted',
        },
      });
      if (isOpenWaitlistStatus(before.status) && !existingPayload.linkedCalendarEntryId) {
        await syncSiteBookingFromWaitlistStatus(tx, existingPayload.siteBookingRequestId, {deleted: true});
      }
      const saved = withStoredId(updated);
      await recordAuditLog(tx, req, {
        action: 'soft delete waitlist entry',
        after: saved,
        before: withStoredId(before),
        entity: 'WaitlistEntry',
        entityId: id,
      });
      return saved;
    });
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({success: true, data: result});
  } catch (error) {
    const response = getHttpErrorResponse(error);
    res.status(response.status).json({success: false, error: response.message});
  }
});

router.post('/waitlist/:id/restore', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) {
    return res.status(400).json({ success: false, error: 'Invalid ID' });
  }
  try {
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'restore-waitlist-entry', async (tx) => {
      const before = await tx.waitlistEntry.findUnique({where: {id}});
      if (!before) {
        const error = new Error('Запись не найдена');
        error.status = 404;
        throw error;
      }
      if (!canAccessWaitlistEntry(req.auth, before)) {
        throw Object.assign(new Error('Доступ запрещён'), {status: 403});
      }
      const expectedUpdatedAt = getRequestVersion(req);
      assertRecordVersion(before, expectedUpdatedAt);
      const existingPayload = before.payload && typeof before.payload === 'object' ? {...before.payload} : {};
      if (before.status !== 'deleted' && !existingPayload.deletedAt) return withStoredId(before);
      const targetStatus = existingPayload.previousStatus || 'active';
      delete existingPayload.deletedAt;
      delete existingPayload.previousStatus;
      const updated = await updateWithVersion(tx.waitlistEntry, {
        id,
        payload: {expectedUpdatedAt: before.updatedAt},
        data: {payload: existingPayload, status: targetStatus},
      });
      if (targetStatus === 'booked') {
        await syncSiteBookingFromWaitlistStatus(tx, existingPayload.siteBookingRequestId, {
          status: targetStatus, linkedCalendarEntryId: existingPayload.linkedCalendarEntryId,
        });
      } else if (isOpenWaitlistStatus(targetStatus) && !existingPayload.linkedCalendarEntryId) {
        await syncSiteBookingFromWaitlistStatus(tx, existingPayload.siteBookingRequestId, {deleted: false});
      }
      const saved = withStoredId(updated);
      await recordAuditLog(tx, req, {
        action: 'restore waitlist entry',
        after: saved,
        before: withStoredId(before),
        entity: 'WaitlistEntry',
        entityId: id,
      });
      return saved;
    });
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({success: true, data: result});
  } catch (error) {
    const response = getHttpErrorResponse(error);
    res.status(response.status).json({success: false, error: response.message});
  }
});

router.get('/waitlist', async (req, res) => {
  const canViewContacts = hasPermission(req.auth, PERMISSIONS.CLIENTS_VIEW_CONTACTS);
  try {
    const records = await prisma.waitlistEntry.findMany({ orderBy: { createdAt: 'asc' } });
    const accessibleRecords = records.filter((record) => canAccessWaitlistEntry(req.auth, record));
    const pricedRecords = await enrichWaitlistBookingPrices(accessibleRecords);
    res.json({
      success: true,
      data: pricedRecords.map((record) => sanitizeWaitlist(record, canViewContacts)),
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ==================== Supplies CRUD ====================
router.post('/supplies', requirePermission(PERMISSIONS.TASKS_MANAGE), async (req, res) => {
  try {
    const data = buildSupplyData(req.body ?? {});
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'create-supply', async (tx) => {
      const saved = await tx.supply.create({data});
      await recordAuditLog(tx, req, {action: 'create supply', after: saved, entity: 'Supply', entityId: saved.id});
      return withStoredId(saved);
    });
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({success: true, data: result});
  } catch (error) {
    const response = getHttpErrorResponse(error);
    res.status(response.status).json({success: false, error: response.message});
  }
});

router.get('/supplies/:id', (req, res) => {
  const id = Number(req.params.id);
  respond(res, prisma.supply.findUnique({ where: { id } }).then((record) => serializeSupply(record, req.auth)));
});

router.put('/supplies/:id', async (req, res) => {
  if (!canAdjustSupplyStock(req.auth)) return denyAccess(res);

  const id = Number(req.params.id);
  const editCard = hasPermission(req.auth, PERMISSIONS.TASKS_MANAGE) && req.body?.stockOnly !== true;
  try {
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'update-supply', async (tx) => {
      const existing = await tx.supply.findUnique({where: {id}});
      if (!existing) {
        const error = new Error('Supply not found');
        error.status = 404;
        throw error;
      }
      let data;
      if(editCard) {
        data=buildSupplyData(req.body??{},existing);
      } else {
        if(inventoryKind(existing)==='product') throw Object.assign(new Error('Изменяйте остаток товара через движение склада'),{status:409});
        if(existing.stock===null) throw Object.assign(new Error('Сначала внесите фактический остаток'),{status:422});
        const before=quantity(existing.stock,'consumable');
        const after=quantity(req.body?.stock??existing.stock,'consumable');
        data={stock:after};
        if(before!==after) data.payload={...appendMovement(existing,movement({record:existing,type:'count',before,after,date:todayWarsaw(),note:'Быстрая корректировка расходника'})),stock:after};
      }
      data.updatedAt=new Date(Math.max(Date.now(),new Date(existing.updatedAt).getTime()+1));
      const version=parseRecordVersion(req.body?.updatedAt??req.body?.expectedUpdatedAt);
      if(!version) throw Object.assign(new Error('Обновите карточку склада'),{status:409});
      const saved = await updateWithVersion(tx.supply, {data, id, payload: {updatedAt:version}});
      await recordAuditLog(tx, req, {
        action: editCard ? 'update supply' : 'adjust supply stock',
        after: withStoredId(saved),
        before: withStoredId(existing),
        entity: 'Supply',
        entityId: id,
      });
      return serializeSupply(saved, req.auth);
    }, {runTransaction:runSerializableTransaction});
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({success: true, data: serializeSupply(result, req.auth)});
  } catch (error) {
    const response = getHttpErrorResponse(error);
    res.status(response.status).json({success: false, error: response.message});
  }
});

router.delete('/supplies/:id', requirePermission(PERMISSIONS.TASKS_MANAGE), async (req, res) => {
  const id = Number(req.params.id);
  try {
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'delete-supply', async (tx) => {
      const before=await tx.supply.findUnique({where:{id}});
      if(inventoryHistory(before).length || (before && Number(before.stock)>0)) throw Object.assign(new Error('Карточку с остатком или историей движений удалять нельзя'),{status:409});
      const deleted = await deleteWithVersion(tx.supply, {id, expectedUpdatedAt: getRequestVersion(req)});
      await recordAuditLog(tx, req, {action: 'delete supply', before: deleted, entity: 'Supply', entityId: id});
      return withStoredId(deleted);
    }, {runTransaction:runSerializableTransaction});
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({success: true, data: result});
  } catch (error) {
    const response = getHttpErrorResponse(error);
    res.status(response.status).json({success: false, error: response.message});
  }
});

router.post('/supplies/:id/movements', async (req,res)=>{
  const sale=['sale','voidSale'].includes(req.body?.type);
  if (!canAdjustSupplyStock(req.auth) || (sale && (!hasPermission(req.auth,PERMISSIONS.TASKS_MANAGE)||!hasPermission(req.auth,PERMISSIONS.FINANCE_DAY_CLOSE)))) return denyAccess(res);
  const id=getRouteId(req,res);
  if(id===null)return;
  try {
    const {replayed,result}=await executeIdempotentMutation(prisma,req,'inventory-movement',async(tx)=>{
      const existing=await tx.supply.findUnique({where:{id}});
      if (inventoryKind(existing)==='product'&&!hasPermission(req.auth,PERMISSIONS.TASKS_MANAGE)) throw Object.assign(new Error('Нет права изменения товарного склада'),{status:403});
      return applyInventoryMovement(tx,req,id);
    },{runTransaction:runSerializableTransaction});
    if(replayed)res.set('Idempotency-Replayed','true');
    res.json({success:true,data:{supply:serializeSupply(result.supply,req.auth),visit:result.visit}});
  }catch(error){
    const response=getHttpErrorResponse(error);
    res.status(response.status).json({success:false,error:response.message});
  }
});

router.get('/supplies', (req, res) => {
  respond(
    res,
    prisma.supply
      .findMany({ orderBy: { name: 'asc' } })
      .then((records) => records.map((record) => serializeSupply(record, req.auth))),
  );
});

// ==================== Message Templates CRUD ====================
router.post('/message-templates', requirePermission(PERMISSIONS.TASKS_MANAGE), (req, res) => {
  const data = buildMessageTemplateData(req.body ?? {});
  if (!data.name || !data.body) {
    return res.status(400).json({ success: false, error: 'Template name and body are required' });
  }

  executeIdempotentMutation(prisma, req, 'create-message-template', async (tx) => {
    const saved = await tx.messageTemplate.create({data});
    await recordAuditLog(tx, req, {action: 'create message template', after: saved, entity: 'MessageTemplate', entityId: saved.id});
    return withStoredId(saved);
  }).then(({replayed, result}) => {
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({success: true, data: result});
  }).catch((error) => {
    const response = getHttpErrorResponse(error);
    res.status(response.status).json({success: false, error: response.message});
  });
});

router.get('/message-templates/:id', requirePermission(PERMISSIONS.TASKS_MANAGE), (req, res) => {
  const id = Number(req.params.id);
  respond(res, prisma.messageTemplate.findUnique({ where: { id } }).then(withStoredId));
});

router.put('/message-templates/:id', requirePermission(PERMISSIONS.TASKS_MANAGE), async (req, res) => {
  const id = Number(req.params.id);
  const data = buildMessageTemplateData({ ...(req.body ?? {}), id });
  if (!data.name || !data.body) {
    return res.status(400).json({ success: false, error: 'Template name and body are required' });
  }

  try {
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'update-message-template', async (tx) => {
      const before = await tx.messageTemplate.findUnique({where: {id}});
      const saved = await updateWithVersion(tx.messageTemplate, {data, id, payload: req.body});
      await recordAuditLog(tx, req, {action: 'update message template', after: saved, before, entity: 'MessageTemplate', entityId: id});
      return withStoredId(saved);
    });
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({success: true, data: result});
  } catch (error) {
    const response = getHttpErrorResponse(error);
    res.status(response.status).json({success: false, error: response.message});
  }
});

router.delete('/message-templates/:id', requirePermission(PERMISSIONS.TASKS_MANAGE), async (req, res) => {
  const id = Number(req.params.id);
  try {
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'delete-message-template', async (tx) => {
      const deleted = await deleteWithVersion(tx.messageTemplate, {id, expectedUpdatedAt: getRequestVersion(req)});
      await recordAuditLog(tx, req, {action: 'delete message template', before: deleted, entity: 'MessageTemplate', entityId: id});
      return withStoredId(deleted);
    });
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({success: true, data: result});
  } catch (error) {
    const response = getHttpErrorResponse(error);
    res.status(response.status).json({success: false, error: response.message});
  }
});

router.get('/message-templates', requirePermission(PERMISSIONS.TASKS_MANAGE), (req, res) => {
  respond(
    res,
    prisma.messageTemplate
      .findMany({ orderBy: { name: 'asc' } })
      .then((records) => records.map(withStoredId)),
  );
});

router.canAccessNote = canAccessNote;
router.canAdjustSupplyStock = canAdjustSupplyStock;
router.buildSupplyData = buildSupplyData;
router.getNoteAccess = getNoteAccess;
router.serializeSupply = serializeSupply;

module.exports = router;
