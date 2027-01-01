const {validateManualCompletion,getCompletionCalendarFields}=require('../domain/manualVisitCompletion');
const {assertLiveClientReference} = require('../services/clientMergeService');
const {assertNoForgedProductSale} = require('../domain/inventory');
const express = require('express');
const router = express.Router();
const {prisma} = require('../services/prismaClient');
const {runSerializableTransaction} = require('../services/serializableTransaction');
const {reconcileCalendarEarnings, removePendingCalendarEarnings, settledEarningEdit, accrueBeforeSettlement, attachCalendarEarningsToVisit} = require('../services/calendarEarningsService');
const {
  assertAssetClient,
  assertNoActiveAssetUsage,
  getClientReference,
  matchesVisitClient,
  syncVisitPaymentClient,
  shouldUpdateVisitAssetDebits,
  isCertificateCompletePayment,
  isPackageCompletePayment,
} = require('../services/visitAssetPayments');
const {assertVisitIsNotCertificateSale} = require('../services/certificateSale');
const {assertPaymentDaysOpen, assertVisitShiftOpen} = require('../services/closedShiftPayments');
const {isOpenCalendarVisit} = require('../services/dayCloseControl');
const {loadUpcomingCalendarReminders} = require('../domain/calendarReminders');
const {shouldNotifyDeletedCalendarVisit,getPureCalendarReassignment} = require('../domain/calendarNotificationPolicy');
const {assertAssetRedeemable, assertCertificateCoverage, resolveRestoredPackageStatus, resolveRestoredCertificateStatus} = require('../services/assetAvailability');
const { requireOwner, requirePermission, hasPermission, PERMISSIONS } = require('../middleware/auth');
const { recordAuditLog, recordErrorEvent } = require('../services/loggingService');
const {executeIdempotentMutation} = require('../services/idempotencyService');
const {getVisitPayloadForDayClose, normalizeDayCloseDate} = require('../utils/financeHelpers');
const { getHttpErrorResponse } = require('../utils/httpErrors');
const {
  assertRecordVersion,
  deleteWithVersion,
  getRequestVersion,
  parseRecordVersion,
  updateWithVersion,
} = require('../domain/optimisticConcurrency');
const { upsertNotificationEvent } = require('../services/notificationEventsService');
const {bookWaitlistEntry} = require('../services/siteBookingLifecycleService');
const {recordBusinessNotificationEvent} = require('../services/businessPushService');
const {
  earnForCompletedVisit,
  getActorUserId,
  reverseEarnForVisit,
} = require('../services/loyaltyService');
const {
  VISIT_WITH_EARNING_INCLUDE,
  assertVisitCanBeRemoved,
  removeUnpaidEmployeeEarningForVisit,
  serializeVisitWithEarning,
  syncEmployeeEarningForCompletedVisit,
} = require('../services/employeeEarningsService');
const {
  applyClientPackageUsage: applyPackageLedgerUsage,
  restoreClientPackageUsage: restorePackageLedgerUsage,
} = require('../services/packageLedgerService');
const {
  cleanOptionalString,
  getRouteId,
  withStoredId,
  validationError,
  sendValidationError,
  assertNonNegative,
} = require('../utils/crudHelpers');

const {assertAssignedVisitPayload, recordBelongsToEmployee, resolveScopedEmployee} = require('../utils/employeeScope');
const {assertCashOperationAccess} = require('../utils/cashOperationAccess');
const {protectVisitContacts, visitResponse} = require('../utils/visitResponse');
const {preserveStandbyCompensation,validateStandbyTerms}=require('../utils/standbyCompensationAccess');
const {scopeVisitEarnings, pendingCalendarEarningsResponse} = require('../utils/employeeFinanceResponse');
const {getPayrollRecordScope} = require('../utils/payrollRecordScope');
const {
  assertStandaloneVisitMutation,
  buildLinkedVisitCalendarUpdate,
  findLinkedCalendarVisit,
  stripCalendarVisitLink,
} = require('../utils/visitCalendarConsistency');
const {
  APPOINTMENT_STATUS,
  assertCreatableAppointmentStatus,
  resolveCalendarConfirmationStatus,
  normalizeAppointmentStatus,
} = require('../domain/appointmentLifecycle');
const {
  resolveCertificateStatus,
} = require('../domain/financialAssetLifecycle');
const {findCalendarConflicts, getCalendarLockKeys, getEntryInterval} = require('../domain/calendarScheduling');

const resolveEmployeeIdForRecord = async (record) => {
  const payload = record?.payload && typeof record.payload === 'object' ? record.payload : {};
  const directId = Number(record?.employeeId ?? payload.employeeId ?? payload.masterId);
  if (Number.isInteger(directId) && directId > 0) return directId;
  const masterName = String(payload.master ?? payload.masterName ?? record?.master ?? '').trim();
  if (!masterName) return null;
  const employees = await prisma.employee.findMany({select: {id: true, name: true}});
  return employees.find((employee) =>
    employee.name.localeCompare(masterName, undefined, {sensitivity: 'base'}) === 0
  )?.id ?? null;
};

// ----- Calendar event handler for notification generation -----
const handleCalendarEntryChange = async (before, after, _action, req = null) => {
  try {
    const kind = before?.kind || after?.kind;
    if (kind !== 'visit') return;

    const actorUserId = Number(req?.auth?.sub || req?.auth?.id) || null;
    const pushOptions = actorUserId ? {suppressActorUserId: actorUserId} : {};

    const id = before?.id || after?.id;
    const beforePayload = before?.payload && typeof before.payload === 'object' ? before.payload : {};
    const afterPayload = after?.payload && typeof after.payload === 'object' ? after.payload : {};

    const clientId = afterPayload.clientId || beforePayload.clientId || null;
    const serviceId = afterPayload.serviceId || beforePayload.serviceId || null;
    const [linkedClient, linkedService] = await Promise.all([
      clientId ? prisma.client.findUnique({where: {id: Number(clientId)}, select: {name: true}}) : null,
      serviceId ? prisma.service.findUnique({where: {id: Number(serviceId)}, select: {name: true}}) : null,
    ]);
    const clientName = afterPayload.client || afterPayload.clientName || beforePayload.client || beforePayload.clientName || linkedClient?.name || 'Клиент';
    const serviceName = afterPayload.service || afterPayload.serviceName || beforePayload.service || beforePayload.serviceName || linkedService?.name || 'Услуга';
    const masterName = afterPayload.master || afterPayload.masterName || beforePayload.master || beforePayload.masterName || 'Мастер';
    const employeeId = await resolveEmployeeIdForRecord(after || before);

    const isDeleted = !after;
    const cancelledStatuses = ['cancelled', 'canceled', 'no_show'];
    const isCancelledStatus = after && cancelledStatuses.includes(after.status) && !cancelledStatuses.includes(before?.status);

    if (isDeleted || isCancelledStatus) {
      const date = before?.date || '';
      const time = before?.time || '';
      
      await recordBusinessNotificationEvent(prisma, {
        clientId: clientId ? Number(clientId) : null,
        clientName,
        entityId: String(id),
        entityType: 'calendar_entry',
        fingerprint: `visit:${id}:cancelled`,
        payload: { date, time, clientName, deleted: isDeleted, employeeId, serviceName, masterName },
        priority: 'high',
        recommendedAction: 'open_calendar',
        source: 'visit-tracker',
        title: 'Запись отменена',
        message: `${clientName} · ${serviceName} · ${date} ${time} · Мастер: ${masterName}`,
        type: 'visit_cancelled',
        urgency: 15,
      }, upsertNotificationEvent, pushOptions);
      return;
    }

    if (!before && after && !['cancelled', 'canceled', 'no_show'].includes(after.status)) {
      await recordBusinessNotificationEvent(prisma, {
        clientId: clientId ? Number(clientId) : null,
        clientName,
        entityId: String(id),
        entityType: 'calendar_entry',
        fingerprint: `visit:${id}:created`,
        payload: {date: after.date, time: after.time, clientName, employeeId, serviceName, masterName},
        priority: 'normal',
        recommendedAction: 'open_calendar',
        source: 'visit-tracker',
        title: 'Новая запись',
        message: `${clientName} · ${serviceName} · ${after.date || ''} ${after.time || ''}`,
        type: 'visit_created',
        urgency: 10,
      }, upsertNotificationEvent, pushOptions);
      return;
    }

    if (before && after) {
      const dateChanged = before.date !== after.date;
      const timeChanged = before.time !== after.time;

      const reassignment = !dateChanged && !timeChanged ? getPureCalendarReassignment(before,after) : null;
      if (dateChanged || timeChanged || reassignment) {
        const reassignmentStamp = reassignment && after.updatedAt ? new Date(after.updatedAt).toISOString() : null;
        await recordBusinessNotificationEvent(prisma, {
          clientId: clientId ? Number(clientId) : null,
          clientName,
          entityId: String(id),
          entityType: 'calendar_entry',
          fingerprint: reassignmentStamp ? `visit:${id}:reassigned:${reassignmentStamp}` : `visit:${id}:rescheduled:${before.date}:${before.time}:${after.date}:${after.time}`,
          payload: {
            oldDate: before.date,
            oldTime: before.time,
            newDate: after.date,
            newTime: after.time,
            clientName,
            employeeId,
            serviceName,
            masterName,
            ...(reassignment ? {...reassignment,assignmentChanged:true} : {}),
          },
          priority: 'normal',
          recommendedAction: 'open_calendar',
          source: 'visit-tracker',
          title: reassignment ? 'Мастер изменён' : 'Запись перенесена',
          message: reassignment ? `${clientName} · ${reassignment.oldMasterName} → ${reassignment.newMasterName}` : `${clientName} · Было: ${before.date} ${before.time} · Стало: ${after.date} ${after.time}`,
          type: 'visit_rescheduled',
          urgency: 10,
        }, upsertNotificationEvent, pushOptions);
      }
    }
  } catch (error) {
    console.error('Failed to handle calendar entry change for notifications:', error);
  }
};

const toWarsawDateTime = (value) => {
  if (!value) return {date: '', time: ''};
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return {date: '', time: ''};
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    day: '2-digit', hour: '2-digit', hour12: false, minute: '2-digit', month: '2-digit',
    timeZone: 'Europe/Warsaw', year: 'numeric',
  }).formatToParts(date).map((part) => [part.type, part.value]));
  return {date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}`};
};

const toTimestamp = (value) => {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.getTime();
};

const handleVisitChange = async (before, after) => {
  try {
    const visit = after || before;
    if (!visit) return;
    const [service, client] = await Promise.all([
      visit.serviceId ? prisma.service.findUnique({where: {id: visit.serviceId}}) : null,
      visit.clientId ? prisma.client.findUnique({where: {id: visit.clientId}}) : null,
    ]);
    const visitPayload = visit.payload && typeof visit.payload === 'object' ? visit.payload : {};
    const clientName = client?.name || visitPayload.clientName || visitPayload.client || 'Клиент';
    const current = toWarsawDateTime(after?.scheduledAt || before?.scheduledAt);
    const previous = toWarsawDateTime(before?.scheduledAt);
    const employeeId = await resolveEmployeeIdForRecord(visit);
    const common = {
      entityId: String(visit.id), entityType: 'visit', priority: 'normal',
      recommendedAction: 'open_calendar', source: 'visit-tracker',
    };
    if (!after) {
      await recordBusinessNotificationEvent(prisma, {
        ...common, fingerprint: `visit-record:${visit.id}:cancelled`,
        clientName,
        payload: {...previous, clientName, deleted: true, employeeId, serviceName: service?.name || ''},
        priority: 'high', title: 'Запись отменена', message: service?.name || 'Запись отменена',
        type: 'visit_cancelled', urgency: 15,
      }, upsertNotificationEvent);
      return;
    }
    if (!before) {
      await recordBusinessNotificationEvent(prisma, {
        ...common, fingerprint: `visit-record:${visit.id}:created`,
        clientName,
        payload: {...current, clientName, employeeId, serviceName: service?.name || ''}, title: 'Новая запись',
        message: service?.name || 'Новая запись', type: 'visit_created', urgency: 10,
      }, upsertNotificationEvent);
      return;
    }
    if (toTimestamp(before.scheduledAt) !== toTimestamp(after.scheduledAt)) {
      await recordBusinessNotificationEvent(prisma, {
        ...common,
        fingerprint: `visit-record:${visit.id}:rescheduled:${previous.date}:${previous.time}:${current.date}:${current.time}`,
        clientName,
        payload: {clientName, employeeId, newDate: current.date, newTime: current.time, oldDate: previous.date, oldTime: previous.time, serviceName: service?.name || ''},
        title: 'Запись перенесена', message: service?.name || 'Запись перенесена',
        type: 'visit_rescheduled', urgency: 10,
      }, upsertNotificationEvent);
    }
  } catch (error) {
    console.error('Failed to handle visit change for notifications:', error);
  }
};

// ----- Visit local helpers -----
const buildCalendarEntryData = (payload) => {
  validateStandbyTerms(payload);
  const storedPayload = {...(payload ?? {})};
  if(storedPayload.secondMasterMode === "standby" && !Object.hasOwn(storedPayload,"standbyCompensation"))storedPayload.standbyCompensation=null;
  delete storedPayload.allowConflict;
  delete storedPayload.expectedUpdatedAt;
  delete storedPayload.updatedAt;
  delete storedPayload.pendingEmployeeEarnings;
  delete storedPayload.employeeEarnings;
  delete storedPayload.employeeEarning;
  const kind = cleanOptionalString(payload?.kind);
  const status = kind === 'visit'
    ? normalizeAppointmentStatus(payload?.status)
    : cleanOptionalString(payload?.status);

  return {
    kind,
    date: cleanOptionalString(payload?.date),
    time: cleanOptionalString(payload?.time),
    status,
    visitId: payload?.visitId ? Number(payload.visitId) : null,
    payload: kind === 'visit' ? {...storedPayload, status} : storedPayload,
  };
};

const acquireCalendarLocks = async (tx, payload) => {
  const keys = getCalendarLockKeys(payload);
  for (const key of keys) {
    await tx.$queryRaw`
      select 1::integer as locked
      from pg_advisory_xact_lock(hashtextextended(${key}, 0))
    `;
  }
  return keys;
};

const assertCalendarEntryAvailable = async (tx, payload, excludeId = null) => {
  if (payload?.allowConflict === true || !payload?.date) return;

  await acquireCalendarLocks(tx, payload);
  const entries = await tx.calendarEntry.findMany({where: {date: payload.date}});
  const conflicts = findCalendarConflicts(payload, entries, excludeId);
  if (conflicts.length > 0) {
    const error = new Error('Запись пересекается с другим событием календаря');
    error.status = 409;
    error.code = 'CALENDAR_CONFLICT';
    throw error;
  }
};

const toDateTime = (date, time) => {
  if (!date) return null;
  const value = new Date(`${date}T${time || '00:00'}:00`);
  return Number.isNaN(value.getTime()) ? null : value;
};

const buildVisitData = ({expectedUpdatedAt: _expectedUpdatedAt, updatedAt: _updatedAt, ...payload}) => ({
  clientId: payload?.clientId ? Number(payload.clientId) : null,
  serviceId: payload?.serviceId ? Number(payload.serviceId) : null,
  employeeId: payload?.employeeId ? Number(payload.employeeId) : null,
  scheduledAt: toDateTime(payload?.inputDate || payload?.date, payload?.time),
  notes: cleanOptionalString(payload?.note),
  calendarEntryId: payload?.calendarEntryId ? Number(payload.calendarEntryId) : null,
  recordType: cleanOptionalString(payload?.recordType),
  payload,
});

const useCalendarPaymentDate = (visit, date) => {
  if (!date) return;
  visit.inputDate = normalizeDayCloseDate(date);
  if (normalizeDayCloseDate(visit.date) !== visit.inputDate) visit.date = date;
};

const validateVisitPayload = (payload) => {
  validateStandbyTerms(payload);
  assertNoForgedProductSale(payload);
  assertNonNegative(payload?.amount, 'amount');
  assertNonNegative(payload?.paidAmount, 'paidAmount');
  assertNonNegative(payload?.discount, 'discount');
  assertNonNegative(payload?.debt, 'debt');
  assertNonNegative(payload?.tip, 'tip');
  assertNonNegative(payload?.extra, 'extra');
  assertNonNegative(payload?.certificateAmountUsed, 'certificateAmountUsed');
};

const restorePackageUsageForVisit = async (tx, req, visit, usage) => {
  if (!usage || usage.revertedAt) return null;

  const packageBefore = await tx.clientPackage.findUnique({
    where: { id: usage.clientPackageId },
  });

  if (!packageBefore) {
    throw validationError('Client package not found');
  }

  const packagePayload =
    packageBefore.payload && typeof packageBefore.payload === 'object'
      ? packageBefore.payload
      : {};
  const sessionsUsed = Math.max(1, Number(usage.sessionsUsed) || 1);
  const currentRemaining = Number(packageBefore.remainingVisits) || 0;
  const totalVisits = Number(packageBefore.totalVisits) || Number(packagePayload.totalVisits) || 0;
  const nextRemaining =
    totalVisits > 0
      ? Math.min(totalVisits, currentRemaining + sessionsUsed)
      : currentRemaining + sessionsUsed;
  const nextStatus = resolveRestoredPackageStatus(packageBefore, nextRemaining);
  const writeOffHistory = Array.isArray(packageBefore.writeOffHistory)
    ? packageBefore.writeOffHistory
    : Array.isArray(packagePayload.writeOffHistory)
      ? packagePayload.writeOffHistory
      : [];
  const nextWriteOffHistory = writeOffHistory.filter(
    (item) => String(item?.visitId ?? '') !== String(visit.id),
  );

  const restoredPackage = await tx.clientPackage.update({
    where: { id: usage.clientPackageId },
    data: {
      remainingVisits: nextRemaining,
      status: nextStatus,
      writeOffHistory: nextWriteOffHistory,
      payload: {
        ...packagePayload,
        remainingVisits: nextRemaining,
        status: nextStatus,
        writeOffHistory: nextWriteOffHistory,
      },
    },
  });
  const restoredUsage = await tx.clientPackageUsage.update({
    where: { id: usage.id },
    data: { revertedAt: new Date() },
  });

  await recordAuditLog(tx, req, {
    action: 'restore duplicate package usage',
    after: {
      clientPackage: withStoredId(restoredPackage),
      clientPackageUsage: withStoredId(restoredUsage),
    },
    before: withStoredId(packageBefore),
    entity: 'ClientPackage',
    entityId: restoredPackage.id,
  });

  return { restoredPackage, restoredUsage };
};

const restoreCertificateUsageForVisit = async (tx, req, visit, usage) => {
  if (!usage || usage.revertedAt) return null;

  const certificateBefore = await tx.certificate.findUnique({
    where: { id: usage.certificateId },
  });

  if (!certificateBefore) {
    throw validationError('Certificate not found');
  }

  const certificatePayload =
    certificateBefore.payload && typeof certificateBefore.payload === 'object'
      ? certificateBefore.payload
      : {};
  const amount = Number(usage.amount) || 0;
  const currentBalance = Number(certificateBefore.remainingBalance) || 0;
  const nominal = Number(certificateBefore.nominal) || Number(certificatePayload.nominal) || 0;
  const nextBalance =
    nominal > 0 ? Math.min(nominal, currentBalance + amount) : currentBalance + amount;
  const nextStatus = resolveRestoredCertificateStatus(certificateBefore, nextBalance, nominal);
  const nextUsedDate = nextBalance <= 0 ? certificateBefore.usedDate : '';

  const restoredCertificate = await tx.certificate.update({
    where: { id: usage.certificateId },
    data: {
      remainingBalance: nextBalance,
      status: nextStatus,
      usedDate: nextUsedDate,
      payload: {
        ...certificatePayload,
        remainingBalance: nextBalance,
        status: nextStatus,
        usedDate: nextUsedDate,
      },
    },
  });
  const restoredUsage = await tx.certificateUsage.update({
    where: { id: usage.id },
    data: { revertedAt: new Date() },
  });

  await recordAuditLog(tx, req, {
    action: 'restore duplicate certificate usage',
    after: {
      certificate: withStoredId(restoredCertificate),
      certificateUsage: withStoredId(restoredUsage),
    },
    before: withStoredId(certificateBefore),
    entity: 'Certificate',
    entityId: restoredCertificate.id,
  });

  return { restoredCertificate, restoredUsage };
};

const removeDuplicateCalendarVisit = async (tx, req, visit) => {
  await assertVisitCanBeRemoved(tx, visit.id);

  const [packageUsages, certificateUsages] = await Promise.all([
    tx.clientPackageUsage.findMany({ where: { visitId: visit.id } }),
    tx.certificateUsage.findMany({ where: { visitId: visit.id } }),
  ]);
  const restoredPackages = [];
  const restoredCertificates = [];

  for (const usage of packageUsages) {
    const restored = await restorePackageUsageForVisit(tx, req, visit, usage);
    if (restored) restoredPackages.push(restored);
  }

  for (const usage of certificateUsages) {
    const restored = await restoreCertificateUsageForVisit(tx, req, visit, usage);
    if (restored) restoredCertificates.push(restored);
  }

  await reverseEarnForVisit(tx, visit, {
    createdById: getActorUserId(req),
    description: 'Откат начисления дубля завершённого визита',
  });
  await removeUnpaidEmployeeEarningForVisit(tx, req, visit.id);
  const deleted = await tx.visit.delete({ where: { id: visit.id } });

  await recordAuditLog(tx, req, {
    action: 'delete duplicate completed visit',
    after: null,
    before: withStoredId(visit),
    entity: 'Visit',
    entityId: deleted.id,
  });

  return {
    deletedVisitId: deleted.id,
    restoredCertificateUsageIds: restoredCertificates.map((item) => item.restoredUsage.id),
    restoredPackageUsageIds: restoredPackages.map((item) => item.restoredUsage.id),
  };
};


const sanitizeCoworkerCalendarEntry = (entry) => {
  const base = withStoredId(entry);
  const payload = base.payload && typeof base.payload === 'object' ? base.payload : {};
  const service = payload.service || payload.serviceName || base.service || 'Занято';
  const master = payload.master || payload.masterName || payload.employeeName || base.master || 'Сотрудник';
  const safePayload = {
    color: payload.color || base.color || null,
    duration: Number(payload.duration || base.duration) || 60,
    master,
    service,
  };
  return {
    id: base.id,
    kind: base.kind,
    date: base.date,
    time: base.time,
    status: base.status,
    color: safePayload.color,
    duration: safePayload.duration,
    master,
    service,
    client: 'Занято',
    restricted: true,
    payload: safePayload,
  };
};

const sanitizeVisit = (visit, auth) => visitResponse(serializeVisitWithEarning(visit), auth);

const assertCalendarDeleteScope = async (tx, auth, record) => {
  if (hasPermission(auth, PERMISSIONS.CALENDAR_MANAGE_ALL)) return null;
  const employee = await resolveScopedEmployee(tx, auth);
  if (!employee || !recordBelongsToEmployee(record, employee)) {
    throw Object.assign(new Error('Доступ запрещён: можно удалять или возвращать только свои записи'), {status: 403});
  }
  return employee;
};

// Live, scoped reminder snapshot. No notifications are sent by this route.
router.get('/calendar-reminders', async (req,res) => {
  try {
    const canViewAll=hasPermission(req.auth,PERMISSIONS.CALENDAR_VIEW_ALL);
    const canViewAssigned=hasPermission(req.auth,PERMISSIONS.CALENDAR_VIEW_ASSIGNED);
    if (!canViewAll&&!canViewAssigned) return res.status(403).json({success:false,error:'Доступ к календарю запрещён'});
    const employee=canViewAll?null:await resolveScopedEmployee(prisma,req.auth);
    const data=await loadUpcomingCalendarReminders(prisma,{canViewAll,employee,minutes:req.query.minutes});
    res.json({success:true,data});
  } catch (error) {
    const response=getHttpErrorResponse(error);
    res.status(response.status).json({success:false,error:response.message});
  }
});

// ==================== Visit state used by the CRM UI ====================
router.get('/visit-state', async (req, res) => {
  try {
    const canViewAll = hasPermission(req.auth, PERMISSIONS.CALENDAR_VIEW_ALL);
    const canViewAssigned = hasPermission(req.auth, PERMISSIONS.CALENDAR_VIEW_ASSIGNED);

    if (!canViewAll && !canViewAssigned) {
      return res.status(403).json({ success: false, error: 'Доступ к календарю и записям запрещён' });
    }

    const scopedEmployee = !canViewAll && canViewAssigned
      ? await resolveScopedEmployee(prisma, req.auth)
      : null;

    const payrollScope = getPayrollRecordScope(req.auth);
    // Calendar and journal must be read from one snapshot so a concurrent
    // settlement cannot make the same wage appear as pending AND settled.
    let [calendarEntries, visits] = await prisma.$transaction([
      prisma.calendarEntry.findMany({
        orderBy: [{ date: 'asc' }, { time: 'asc' }, { id: 'asc' }],
        ...(payrollScope ? {include:{employeeEarnings:{
          where:{...payrollScope,visitId:null}, select:{id:true,employeeId:true,amount:true,employee:{select:{id:true,name:true}}},
        }}} : {}),
      }),
      prisma.visit.findMany({
        where: {
          OR: [
            {recordType: null},
            {recordType: {not: 'archived_duplicate'}},
          ],
        },
        include: VISIT_WITH_EARNING_INCLUDE,
        orderBy: { createdAt: 'desc' },
      }),
    ], {isolationLevel: 'RepeatableRead'});

    // If scoped to assigned visits only
    if (!canViewAll && canViewAssigned) {
      if (!scopedEmployee) {
        calendarEntries = [];
        visits = [];
      } else {
        visits = visits.filter((visit) => recordBelongsToEmployee(visit, scopedEmployee));
      }
    }

    res.json({
      success: true,
      data: {
        calendarEntries: calendarEntries.map((entry) =>
          scopedEmployee && !recordBelongsToEmployee(entry, scopedEmployee)
            ? sanitizeCoworkerCalendarEntry(entry)
            : protectVisitContacts(pendingCalendarEarningsResponse(withStoredId(entry), req.auth), req.auth),
        ),
        visits: visits.map((v) =>
          sanitizeVisit(v, req.auth)
        ),
      },
    });
  } catch (err) {
    const response = getHttpErrorResponse(err);
    console.error('Visit state error:', err);
    res.status(response.status).json({ success: false, error: response.message });
  }
});

router.post('/calendar-entries', async (req, res) => {
  const canManageAll = hasPermission(req.auth, PERMISSIONS.CALENDAR_MANAGE_ALL);
  const canManageAssigned = hasPermission(req.auth, PERMISSIONS.CALENDAR_MANAGE_ASSIGNED);

  if (!canManageAll && !canManageAssigned) {
    return res.status(403).json({ success: false, error: 'Доступ к календарю запрещён' });
  }

  const {waitlistUpdatedAt, ...payload} = stripCalendarVisitLink(req.body ?? {});
  try {
    preserveStandbyCompensation(req.auth,payload);
    if (payload.kind === 'visit') {
      payload.status = assertCreatableAppointmentStatus(payload.status);
    }
  } catch (err) {
    return sendValidationError(res, err);
  }
  try {
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'create-calendar-entry', async (tx) => {
      if (!canManageAll) {
        const employee = await resolveScopedEmployee(tx, req.auth);
        await assertAssignedVisitPayload(tx, employee, null, payload);
      }
      if (isOpenCalendarVisit(payload)) await assertPaymentDaysOpen(tx, [payload.date]);
      const waitlistEntryId = Number(payload.waitlistEntryId);
      // A request confirmation may not override an occupied slot.
      await assertCalendarEntryAvailable(tx, Number.isInteger(waitlistEntryId)&&waitlistEntryId>0?{...payload,allowConflict:false}:payload);
      await assertLiveClientReference(tx,payload.clientId);
      const calendarEntry = await tx.calendarEntry.create({data: buildCalendarEntryData(payload)});
      let bookedWaitlistVersion;
      if (Number.isInteger(waitlistEntryId) && waitlistEntryId > 0) {
        const {after, before} = await bookWaitlistEntry(tx, waitlistEntryId, calendarEntry.id, {
          auth: req.auth, calendarEntry, expectedUpdatedAt: parseRecordVersion(waitlistUpdatedAt, 'waitlistUpdatedAt'),
        });
        bookedWaitlistVersion = after.updatedAt;
        await recordAuditLog(tx, req, {
          action: 'book waitlist entry',
          after: withStoredId(after),
          before: withStoredId(before),
          entity: 'WaitlistEntry',
          entityId: waitlistEntryId,
        });
      }
      await recordAuditLog(tx, req, {
        action: payload.kind === 'visit' ? 'create visit' : 'create calendar entry',
        after: withStoredId(calendarEntry),
        before: null,
        entity: 'CalendarEntry',
        entityId: calendarEntry.id,
      });
      return bookedWaitlistVersion ? {...calendarEntry, waitlistUpdatedAt: bookedWaitlistVersion} : calendarEntry;
    }, {runTransaction: runSerializableTransaction});
    if (!replayed) await handleCalendarEntryChange(null, result, 'create', req);
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({success: true, data: protectVisitContacts(withStoredId(result), req.auth)});
  } catch (err) {
    const response = getHttpErrorResponse(err);
    console.error('Create calendar entry error:', err);
    await recordErrorEvent(prisma, {
      context: {
        code: err?.code || null,
        date: payload?.date || null,
        kind: payload?.kind || null,
        master: payload?.master || null,
        operation: 'create-calendar-entry',
      },
      error: err,
      message: err?.message || 'Create calendar entry failed',
      source: 'calendar.create',
    });
    res.status(response.status).json({success: false, error: response.message, code: err.code});
  }
});

router.put('/calendar-entries/:id', async (req, res) => {
  const canManageAll = hasPermission(req.auth, PERMISSIONS.CALENDAR_MANAGE_ALL);
  const canManageAssigned = hasPermission(req.auth, PERMISSIONS.CALENDAR_MANAGE_ASSIGNED);

  if (!canManageAll && !canManageAssigned) {
    return res.status(403).json({ success: false, error: 'Доступ к календарю запрещён' });
  }

  const id = getRouteId(req, res);
  if (id === null) return;
  const entry = stripCalendarVisitLink(req.body ?? {});
  try {
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'update-calendar-entry', async (tx) => {
      let payload = {...entry, id};
      const before = await tx.calendarEntry.findUnique({where: {id}});
      if (!before) {
        const error = new Error('Calendar entry not found');
        error.status = 404;
        throw error;
      }

      if (!canManageAll) {
        const employee = await resolveScopedEmployee(tx, req.auth);
        payload = await assertAssignedVisitPayload(tx, employee, before, payload);
      }

      preserveStandbyCompensation(req.auth,payload,before);
      if (before.kind === 'visit' || payload.kind === 'visit') {
        payload.kind = 'visit';
        payload.status = resolveCalendarConfirmationStatus(before, payload);
      }

      if (isOpenCalendarVisit(payload) && (!isOpenCalendarVisit(before) || normalizeDayCloseDate(payload.date) !== normalizeDayCloseDate(before.date))) {
        await assertPaymentDaysOpen(tx, [payload.date]);
      }
      if ((before.payload?.secondMasterMode === "standby" || payload.secondMasterMode === "standby") &&
          (before.payload?.secondMasterMode !== payload.secondMasterMode || before.payload?.standbyCompensation !== payload.standbyCompensation)) {
        await assertPaymentDaysOpen(tx, [before.date,payload.date]);
      }
      await assertCalendarEntryAvailable(tx, payload, id);
      await assertLiveClientReference(tx,payload.clientId);

      const linkedVisit = await findLinkedCalendarVisit(tx, before);
      const calendarEntry = await updateWithVersion(tx.calendarEntry, {
        id,
        payload,
        data: buildCalendarEntryData(
          linkedVisit ? {...payload, visitId: linkedVisit.id} : payload,
        ),
      });

      if (!linkedVisit) await reconcileCalendarEarnings(tx, req, before, calendarEntry);
      if (calendarEntry.kind === 'visit' && linkedVisit) {
        const data = buildLinkedVisitCalendarUpdate(linkedVisit, calendarEntry);
        if (!(await matchesVisitClient(tx, getClientReference(linkedVisit), getClientReference(data)))) {
          await assertNoActiveAssetUsage(tx, linkedVisit);
        }
        const impactChanged = await assertVisitShiftOpen(tx, linkedVisit, {...linkedVisit, ...data});
        const accrued = await settledEarningEdit(tx, before, calendarEntry, linkedVisit.id);
        if (accrued.tracked && (impactChanged || accrued.changed)) {
          throw Object.assign(new Error('Измените завершённый визит через карточку расчёта.'), {status:409});
        }
        await tx.visit.update({where: {id: linkedVisit.id}, data});
      }

      await recordAuditLog(tx, req, {
        action: payload.kind === 'visit' ? 'update visit' : 'update calendar entry',
        after: withStoredId(calendarEntry),
        before: withStoredId(before),
        entity: 'CalendarEntry',
        entityId: id,
      });

      return {before, calendarEntry};
    }, {runTransaction: runSerializableTransaction});

    if (!replayed) await handleCalendarEntryChange(result.before, result.calendarEntry, 'update', req);
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({success: true, data: protectVisitContacts(withStoredId(result.calendarEntry), req.auth)});
  } catch (err) {
    const response = getHttpErrorResponse(err);
    await recordErrorEvent(prisma, {
      context: {calendarEntryId: id, path: req.originalUrl},
      error: err,
      message: err.message,
      source: 'crud',
    });
    res.status(response.status).json({success: false, error: response.message});
  }
});

router.delete('/calendar-entries/:id', requirePermission(PERMISSIONS.CALENDAR_DELETE), async (req, res) => {
  const id = getRouteId(req, res);
  if (id === null) return;
  try {
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'delete-calendar-entry', async (tx) => {
      const currentEntry = await tx.calendarEntry.findUnique({where: {id}});
      if (!currentEntry) {
        throw Object.assign(new Error('Calendar entry not found'), {status: 404});
      }
      await assertCalendarDeleteScope(tx, req.auth, currentEntry);
      const expectedUpdatedAt = getRequestVersion(req);
      assertRecordVersion(currentEntry, expectedUpdatedAt);
      const currentLinkedVisit = await findLinkedCalendarVisit(tx, currentEntry);

      let deletedVisit = null;
      if (currentLinkedVisit) {
        if (!hasPermission(req.auth, PERMISSIONS.FINANCE_DAY_CLOSE)) {
          throw Object.assign(
            new Error('Для удаления связанного визита требуется доступ к финансовому журналу'),
            {status: 403},
          );
        }
        const expectedVisitUpdatedAt = getRequestVersion(req, 'x-expected-visit-updated-at');
        assertRecordVersion(currentLinkedVisit, expectedVisitUpdatedAt);
        const usageFilter = {visitId: currentLinkedVisit.id, revertedAt: null};
        const [packageUsages, certificateUsages] = await Promise.all([
          tx.clientPackageUsage.count({where: usageFilter}),
          tx.certificateUsage.count({where: usageFilter}),
        ]);
        if (
          packageUsages || certificateUsages ||
          isPackageCompletePayment(currentLinkedVisit.payload) ||
          isCertificateCompletePayment(currentLinkedVisit.payload)
        ) {
          throw Object.assign(
            new Error('Визит с оплатой пакетом или сертификатом нужно удалить через завершённый визит'),
            {status: 409},
          );
        }
        await assertVisitShiftOpen(tx, currentLinkedVisit);
        await assertVisitCanBeRemoved(tx, currentLinkedVisit.id);
        await reverseEarnForVisit(tx, currentLinkedVisit, {
          createdById: getActorUserId(req),
          description: 'Откат начисления после удаления визита',
        });
        await removeUnpaidEmployeeEarningForVisit(tx, req, currentLinkedVisit.id);
        deletedVisit = await deleteWithVersion(tx.visit, {
          expectedUpdatedAt: expectedVisitUpdatedAt,
          id: currentLinkedVisit.id,
        });
        await recordAuditLog(tx, req, {
          action: 'delete/cancel visit',
          after: null,
          before: withStoredId(currentLinkedVisit),
          entity: 'Visit',
          entityId: currentLinkedVisit.id,
        });
      }

      if (!currentLinkedVisit) await removePendingCalendarEarnings(tx, req, currentEntry);
      const deletedEntry = await deleteWithVersion(tx.calendarEntry, {
        expectedUpdatedAt,
        id,
      });
      await recordAuditLog(tx, req, {
        action: 'delete/cancel visit',
        after: null,
        before: withStoredId(currentEntry),
        entity: 'CalendarEntry',
        entityId: id,
      });
      return {
        calendarEntry: withStoredId(deletedEntry),
        visit: deletedVisit ? withStoredId(deletedVisit) : null,
      };
    }, {runTransaction: runSerializableTransaction});
    if (!replayed && shouldNotifyDeletedCalendarVisit(result.calendarEntry,{linkedVisit:Boolean(result.visit)})) {
      await handleCalendarEntryChange(result.calendarEntry,null,'delete',req);
    }
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({success: true, data: protectVisitContacts(result, req.auth)});
  } catch (err) {
    const response = getHttpErrorResponse(err);
    res.status(response.status).json({success: false, error: response.message});
  }
});

router.post('/visits/dedupe-calendar', requireOwner, async (req, res) => {
  const rawCalendarEntryId = req.body?.calendarEntryId;
  const calendarEntryId = rawCalendarEntryId ? Number(rawCalendarEntryId) : null;

  if (rawCalendarEntryId && (!Number.isFinite(calendarEntryId) || calendarEntryId <= 0)) {
    return sendValidationError(res, validationError('calendarEntryId must be a positive number'));
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      const duplicateKeys = calendarEntryId
        ? [{ calendarEntryId }]
        : await tx.$queryRaw`
            SELECT "calendarEntryId"
            FROM "Visit"
            WHERE "calendarEntryId" IS NOT NULL
            GROUP BY "calendarEntryId"
            HAVING COUNT(*) > 1
            ORDER BY "calendarEntryId" ASC
          `;
      const cleaned = [];
      const skipped = [];

      for (const key of duplicateKeys) {
        const entryId = Number(key.calendarEntryId);
        if (!Number.isFinite(entryId) || entryId <= 0) continue;

        const [calendarEntry, visits] = await Promise.all([
          tx.calendarEntry.findUnique({ where: { id: entryId } }),
          tx.visit.findMany({
            where: { calendarEntryId: entryId },
            include: {
              certificateUsages: true,
              employeeEarnings: true,
              loyaltyRewards: true,
              loyaltyTransactions: true,
              packageUsages: true,
            },
            orderBy: { id: 'asc' },
          }),
        ]);

        if (visits.length <= 1) continue;

        const visitIdFromEntry = Number(calendarEntry?.visitId);
        const keepByCalendar = visits.find((visit) => visit.id === visitIdFromEntry);
        const paidVisits = visits.filter((visit) =>
          visit.employeeEarnings.some((earning) => earning.payoutId),
        );
        // With multiple paid duplicates, preserve the visit referenced by the
        // calendar. With one paid visit, that financial fact is canonical.
        const keepVisit = paidVisits.length > 1
          ? keepByCalendar || paidVisits[0]
          : paidVisits[0] || keepByCalendar || visits[0];
        const duplicates = visits.filter((visit) => visit.id !== keepVisit.id);
        const paidDuplicates = duplicates.filter((visit) =>
          visit.employeeEarnings.some((earning) => earning.payoutId),
        );
        const unsafePaidDuplicates = paidDuplicates.filter((visit) =>
          visit.packageUsages.length > 0 ||
          visit.certificateUsages.length > 0 ||
          visit.loyaltyTransactions.length > 0 ||
          visit.loyaltyRewards.length > 0,
        );

        if (unsafePaidDuplicates.length > 0) {
          skipped.push({
            calendarEntryId: entryId,
            reason: 'paid_duplicate_has_financial_ledger_relations',
            visitIds: unsafePaidDuplicates.map((visit) => visit.id),
          });
          continue;
        }

        const quarantined = [];
        for (const visit of paidDuplicates) {
          const visitPayload = visit.payload && typeof visit.payload === 'object'
            ? visit.payload
            : {};
          const archived = await tx.visit.update({
            where: {id: visit.id},
            data: {
              calendarEntryId: null,
              recordType: 'archived_duplicate',
              payload: {
                ...visitPayload,
                archivedReason: 'paid_calendar_duplicate',
                duplicateOfVisitId: keepVisit.id,
                originalCalendarEntryId: entryId,
                status: 'archived_duplicate',
              },
            },
          });
          await recordAuditLog(tx, req, {
            action: 'archive paid duplicate completed visit',
            after: withStoredId(archived),
            before: withStoredId(visit),
            entity: 'Visit',
            entityId: visit.id,
          });
          quarantined.push(visit.id);
        }

        const deleted = [];
        for (const visit of duplicates.filter((item) => !paidDuplicates.includes(item))) {
          deleted.push(await removeDuplicateCalendarVisit(tx, req, visit));
        }

        if (calendarEntry && Number(calendarEntry.visitId) !== keepVisit.id) {
          const calendarPayload =
            calendarEntry.payload && typeof calendarEntry.payload === 'object'
              ? calendarEntry.payload
              : {};
          await tx.calendarEntry.update({
            where: { id: entryId },
            data: buildCalendarEntryData({
              ...calendarPayload,
              status: calendarEntry.status || calendarPayload.status || 'completed',
              visitId: keepVisit.id,
            }),
          });
        }

        cleaned.push({
          calendarEntryId: entryId,
          deleted,
          keepVisitId: keepVisit.id,
          quarantinedVisitIds: quarantined,
        });
      }

      return {
        cleaned,
        skipped,
      };
    });

    res.json({success: true, data: result});
  } catch (err) {
    const response = getHttpErrorResponse(err);
    console.error('Dedupe calendar visits error:', err);
    await recordErrorEvent(prisma, {
      context: {
        calendarEntryId,
        path: req.originalUrl,
      },
      error: err,
      message: err.message,
      source: 'crud',
    });
    res.status(response.status).json({ success: false, error: response.message });
  }
});

router.post('/calendar-entries/delete-completed', requirePermission(PERMISSIONS.CALENDAR_DELETE), async (req, res) => {
  const body = req.body ?? {};
  const calendarEntryId = Number(body.calendarEntryId);
  const requestedVisitId = body.visitId ? Number(body.visitId) : null;

  if (!Number.isFinite(calendarEntryId) || calendarEntryId <= 0) {
    return sendValidationError(res, validationError('calendarEntryId is required'));
  }

  try {
    const {replayed, result} = await executeIdempotentMutation(
      prisma,
      req,
      'delete-completed-calendar-entry',
      async (tx) => {
      const calendarEntry = await tx.calendarEntry.findUnique({
        where: { id: calendarEntryId },
      });

      if (calendarEntry) await assertCalendarDeleteScope(tx, req.auth, calendarEntry);
      assertRecordVersion(
        calendarEntry, parseRecordVersion(body.expectedCalendarUpdatedAt, 'expectedCalendarUpdatedAt'),
      );
      if (!calendarEntry) {
        return {
          deletedCalendarEntryId: calendarEntryId,
          deletedVisitId: Number.isFinite(requestedVisitId) ? requestedVisitId : null,
          idempotent: true,
          restoredCertificates: [],
          restoredCertificateUsages: [],
          restoredClientPackages: [],
          restoredPackageUsages: [],
        };
      }

      if (calendarEntry.status !== 'completed') {
        throw validationError('Only completed calendar entries can be deleted by this endpoint');
      }

      const visit = await findLinkedCalendarVisit(tx, calendarEntry, requestedVisitId);
      assertCashOperationAccess(req.auth, visit);
      await assertVisitShiftOpen(tx, visit);
      assertRecordVersion(visit, parseRecordVersion(body.expectedVisitUpdatedAt, 'expectedVisitUpdatedAt'));

      let restoredClientPackages = [];
      let restoredPackageUsages = [];
      let restoredCertificates = [];
      let restoredCertificateUsages = [];

      if (visit) {
        await assertVisitCanBeRemoved(tx, visit.id);

        const packageUsages = await tx.clientPackageUsage.findMany({
          where: { visitId: visit.id },
        });
        const certificateUsages = await tx.certificateUsage.findMany({
          where: { visitId: visit.id },
        });
        const usesPackage = isPackageCompletePayment(visit.payload) || packageUsages.length > 0;
        const usesCertificate =
          isCertificateCompletePayment(visit.payload) || certificateUsages.length > 0;
        const activePackageUsages = packageUsages.filter((item) => !item.revertedAt);
        const activeCertificateUsages = certificateUsages.filter((item) => !item.revertedAt);

        if (usesPackage && packageUsages.length === 0) {
          throw validationError('Legacy package delete is not supported yet');
        }

        if (usesCertificate && certificateUsages.length === 0) {
          throw validationError('Legacy certificate delete is not supported yet');
        }

        if (usesPackage && usesCertificate) {
          if (packageUsages.length === 0 || certificateUsages.length === 0) {
            throw validationError('Incomplete mixed visit ledger state');
          }

          if (activePackageUsages.length !== activeCertificateUsages.length) {
            throw validationError('Incomplete mixed visit ledger state');
          }
        }

        for (const usage of activePackageUsages) {
          const packageBefore = await tx.clientPackage.findUnique({
            where: { id: usage.clientPackageId },
          });

          if (!packageBefore) {
            throw validationError('Client package not found');
          }

          const packagePayload =
            packageBefore.payload && typeof packageBefore.payload === 'object'
              ? packageBefore.payload
              : {};
          const sessionsUsed = Math.max(1, Number(usage.sessionsUsed) || 1);
          const currentRemaining = Number(packageBefore.remainingVisits) || 0;
          const totalVisits =
            Number(packageBefore.totalVisits) || Number(packagePayload.totalVisits) || 0;
          const nextRemaining = totalVisits > 0
            ? Math.min(totalVisits, currentRemaining + sessionsUsed)
            : currentRemaining + sessionsUsed;
          const nextStatus = resolveRestoredPackageStatus(packageBefore, nextRemaining);
          const writeOffHistory = Array.isArray(packageBefore.writeOffHistory)
            ? packageBefore.writeOffHistory
            : Array.isArray(packagePayload.writeOffHistory)
              ? packagePayload.writeOffHistory
              : [];
          const nextWriteOffHistory = writeOffHistory.filter(
            (item) => String(item?.visitId ?? '') !== String(visit.id),
          );
          const restoredPackage = await tx.clientPackage.update({
            where: { id: usage.clientPackageId },
            data: {
              remainingVisits: nextRemaining,
              status: nextStatus,
              writeOffHistory: nextWriteOffHistory,
              payload: {
                ...packagePayload,
                remainingVisits: nextRemaining,
                status: nextStatus,
                writeOffHistory: nextWriteOffHistory,
              },
            },
          });
          const restoredUsage = await tx.clientPackageUsage.update({
            where: { id: usage.id },
            data: { revertedAt: new Date() },
          });

          restoredClientPackages = [...restoredClientPackages, restoredPackage];
          restoredPackageUsages = [...restoredPackageUsages, restoredUsage];

          await recordAuditLog(tx, req, {
            action: 'restore package',
            after: {
              clientPackage: withStoredId(restoredPackage),
              clientPackageUsage: withStoredId(restoredUsage),
            },
            before: withStoredId(packageBefore),
            entity: 'ClientPackage',
            entityId: restoredPackage.id,
          });
        }

        for (const usage of activeCertificateUsages) {
          const certificateBefore = await tx.certificate.findUnique({
            where: { id: usage.certificateId },
          });

          if (!certificateBefore) {
            throw validationError('Certificate not found');
          }

          const certificatePayload =
            certificateBefore.payload && typeof certificateBefore.payload === 'object'
              ? certificateBefore.payload
              : {};
          const amount = Number(usage.amount) || 0;
          const currentBalance = Number(certificateBefore.remainingBalance) || 0;
          const nominal = Number(certificateBefore.nominal) || Number(certificatePayload.nominal) || 0;
          const nextBalance = nominal > 0
            ? Math.min(nominal, currentBalance + amount)
            : currentBalance + amount;
          const nextStatus = resolveRestoredCertificateStatus(certificateBefore, nextBalance, nominal);
          const nextUsedDate = nextBalance <= 0 ? certificateBefore.usedDate : '';
          const restoredCertificate = await tx.certificate.update({
            where: { id: usage.certificateId },
            data: {
              remainingBalance: nextBalance,
              status: nextStatus,
              usedDate: nextUsedDate,
              payload: {
                ...certificatePayload,
                remainingBalance: nextBalance,
                status: nextStatus,
                usedDate: nextUsedDate,
              },
            },
          });
          const restoredUsage = await tx.certificateUsage.update({
            where: { id: usage.id },
            data: { revertedAt: new Date() },
          });

          restoredCertificates = [...restoredCertificates, restoredCertificate];
          restoredCertificateUsages = [...restoredCertificateUsages, restoredUsage];

          await recordAuditLog(tx, req, {
            action: 'restore certificate',
            after: {
              certificate: withStoredId(restoredCertificate),
              certificateUsage: withStoredId(restoredUsage),
            },
            before: withStoredId(certificateBefore),
            entity: 'Certificate',
            entityId: restoredCertificate.id,
          });
        }

        await reverseEarnForVisit(tx, visit, {
          createdById: getActorUserId(req),
          description: 'Откат начисления после удаления завершённого визита',
        });

        await removeUnpaidEmployeeEarningForVisit(tx, req, visit.id);
        await tx.visit.delete({ where: { id: visit.id } });
      }

      const deletedCalendarEntry = await tx.calendarEntry.delete({
        where: { id: calendarEntryId },
      });
      const data = {
        deletedCalendarEntryId: deletedCalendarEntry.id,
        deletedVisitId: visit?.id ?? null,
        idempotent: false,
        restoredCertificates: restoredCertificates.map(withStoredId),
        restoredCertificateUsages: restoredCertificateUsages.map(withStoredId),
        restoredClientPackages: restoredClientPackages.map(withStoredId),
        restoredPackageUsages: restoredPackageUsages.map(withStoredId),
      };

      await recordAuditLog(tx, req, {
        action: 'delete completed calendar entry',
        after: data,
        before: {
          calendarEntry: withStoredId(calendarEntry),
          visit: visit ? withStoredId(visit) : null,
        },
        entity: 'CalendarEntry',
        entityId: deletedCalendarEntry.id,
      });

      return data;
      },
      {runTransaction: runSerializableTransaction},
    );

    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({success: true, data: protectVisitContacts(replayed ? {...result, idempotent: true} : result, req.auth)});
  } catch (err) {
    const response = getHttpErrorResponse(err);
    console.error('Delete completed calendar entry error:', err);
    await recordErrorEvent(prisma, {
      context: {
        calendarEntryId,
        path: req.originalUrl,
        visitId: requestedVisitId,
      },
      error: err,
      message: err.message,
      source: 'crud',
    });
    res.status(response.status).json({ success: false, error: response.message });
  }
});

router.post('/visits/complete', async (req, res) => {
  const canManageAll = hasPermission(req.auth, PERMISSIONS.CALENDAR_MANAGE_ALL);
  const canManageAssigned = hasPermission(req.auth, PERMISSIONS.CALENDAR_MANAGE_ASSIGNED);

  if (!canManageAll && !canManageAssigned) {
    return res.status(403).json({ success: false, error: 'Доступ запрещён: требуется право управления визитами' });
  }

  const body = req.body ?? {};
  const calendarEntryId = Number(body.calendarEntryId ?? body.visit?.calendarEntryId);
  const completedAt = body.completedAt ?? body.calendarEntryPatch?.completedAt ?? new Date().toISOString();
  const visitPayload = {
    ...(body.visit ?? body),
    calendarEntryId,
    status: APPOINTMENT_STATUS.COMPLETED,
  };
  const usesPackage = isPackageCompletePayment(visitPayload);
  const usesCertificate = isCertificateCompletePayment(visitPayload);
  const usesMixedPackageCertificate = usesPackage && usesCertificate;
  const clientPackageId = Number(visitPayload.packageUsageId);
  const packageSessionsUsed = Number(visitPayload.packageSessionsUsed) || (usesPackage ? 1 : 0);
  const certificateId = Number(visitPayload.certificateUsageId);
  const certificateAmountUsed = Number(visitPayload.certificateAmountUsed) || 0;

  if (!Number.isFinite(calendarEntryId) || calendarEntryId <= 0) {
    return sendValidationError(res, validationError('calendarEntryId is required'));
  }

  try {
    validateVisitPayload(visitPayload);

    if (usesPackage) {
      if (!Number.isFinite(clientPackageId) || clientPackageId <= 0) {
        throw validationError('packageUsageId is required for package payment');
      }

      if (!Number.isInteger(packageSessionsUsed) || packageSessionsUsed <= 0) {
        throw validationError('packageSessionsUsed must be a positive integer');
      }
    }

    if (usesCertificate) {
      if (!Number.isFinite(certificateId) || certificateId <= 0) {
        throw validationError('certificateUsageId is required for certificate payment');
      }

      if (!(certificateAmountUsed > 0)) {
        throw validationError('certificateAmountUsed must be greater than 0');
      }
    }

    if (usesMixedPackageCertificate) {
      if (!Number.isFinite(clientPackageId) || clientPackageId <= 0) {
        throw validationError('packageUsageId is required for mixed payment');
      }

      if (!Number.isInteger(packageSessionsUsed) || packageSessionsUsed <= 0) {
        throw validationError('packageSessionsUsed must be a positive integer for mixed payment');
      }

      if (!Number.isFinite(certificateId) || certificateId <= 0) {
        throw validationError('certificateUsageId is required for mixed payment');
      }

      if (!(certificateAmountUsed > 0)) {
        throw validationError('certificateAmountUsed must be greater than 0 for mixed payment');
      }
    }
  } catch (err) {
    return sendValidationError(res, err);
  }

  try {
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'complete-calendar-visit', async (tx) => {
      const calendarEntry = await tx.calendarEntry.findUnique({
        where: { id: calendarEntryId },
      });

      if (!calendarEntry) {
        const error = new Error('Calendar entry not found');
        error.status = 404;
        throw error;
      }

      if (!canManageAll && canManageAssigned) {
        const scopedEmployee = await resolveScopedEmployee(tx, req.auth);
        Object.assign(visitPayload, await assertAssignedVisitPayload(tx, scopedEmployee, calendarEntry, visitPayload));
      }

      preserveStandbyCompensation(req.auth,visitPayload,calendarEntry);
      if (calendarEntry.kind !== 'visit') {
        throw validationError('Only appointments can be completed');
      }

      const existingVisit = await findLinkedCalendarVisit(tx, calendarEntry);
      assertCashOperationAccess(req.auth, existingVisit, visitPayload);
      if (calendarEntry.status === 'completed' && existingVisit) {
        const [visitWithEarning, clientPackageUsage, certificateUsage] = await Promise.all([
          tx.visit.findUnique({
            where: {id: existingVisit.id},
            include: VISIT_WITH_EARNING_INCLUDE,
          }),
          tx.clientPackageUsage.findFirst({
            where: {visitId: existingVisit.id, revertedAt: null},
          }),
          tx.certificateUsage.findFirst({
            where: {visitId: existingVisit.id, revertedAt: null},
          }),
        ]);
        const [clientPackage, certificate] = await Promise.all([
          clientPackageUsage && tx.clientPackage.findUnique({
            where: {id: clientPackageUsage.clientPackageId},
          }),
          certificateUsage && tx.certificate.findUnique({
            where: {id: certificateUsage.certificateId},
          }),
        ]);
        const linkedEntry = calendarEntry.visitId ? calendarEntry : await tx.calendarEntry.update({
          where: {id: calendarEntry.id},
          data: {
            payload: {...calendarEntry.payload, visitId: existingVisit.id},
            visitId: existingVisit.id,
          },
        });
        return {
          calendarEntry: withStoredId(linkedEntry),
          certificate: withStoredId(certificate),
          certificateUsage: withStoredId(certificateUsage),
          clientPackage: withStoredId(clientPackage),
          clientPackageUsage: withStoredId(clientPackageUsage),
          idempotent: true,
          visit: serializeVisitWithEarning(visitWithEarning),
        };
      }

      // A linked financial record with an open calendar status is an integrity issue, not permission to overwrite it.
      if (existingVisit) throw Object.assign(new Error("В журнале уже есть запись этого визита. Проверьте связь перед завершением."),{status:409});
      assertRecordVersion(
        calendarEntry, parseRecordVersion(body.expectedCalendarUpdatedAt, 'expectedCalendarUpdatedAt'),
      );
      validateManualCompletion(body,calendarEntry,visitPayload);
      validateStandbyTerms(visitPayload,true);
      await accrueBeforeSettlement(tx, req, calendarEntry);
      if (usesPackage || usesCertificate) await syncVisitPaymentClient(tx, calendarEntry, visitPayload);
      useCalendarPaymentDate(visitPayload, calendarEntry.date ?? calendarEntry.payload?.date);
      await assertVisitShiftOpen(tx, existingVisit, buildVisitData(visitPayload));
      let visit = existingVisit;
      if (!visit) {
        [visit] = await tx.visit.createManyAndReturn({
          data: [buildVisitData(visitPayload)],
          skipDuplicates: true,
        });
        if (!visit) {
          throw Object.assign(new Error('Concurrent visit completion'), {code: 'P2034'});
        }
      }
      let clientPackage = null;
      let clientPackageUsage = null;
      let certificate = null;
      let certificateUsage = null;
      let certificateBefore;

      if (usesMixedPackageCertificate) {
        const existingPackageUsage = await tx.clientPackageUsage.findUnique({
          where: {
            clientPackageId_visitId: {
              clientPackageId,
              visitId: visit.id,
            },
          },
        });
        const existingCertificateUsage = await tx.certificateUsage.findUnique({
          where: {
            certificateId_visitId: {
              certificateId,
              visitId: visit.id,
            },
          },
        });
        const hasActivePackageUsage = Boolean(existingPackageUsage && !existingPackageUsage.revertedAt);
        const hasActiveCertificateUsage = Boolean(
          existingCertificateUsage && !existingCertificateUsage.revertedAt,
        );

        if (hasActivePackageUsage !== hasActiveCertificateUsage) {
          throw validationError('Incomplete mixed visit ledger state');
        }
      }

      if (usesPackage) {
        ({ clientPackage, clientPackageUsage } = await applyPackageLedgerUsage(
          tx,
          req,
          visit.id,
          visitPayload,
          { action: 'use package', calendarEntryId, reason: 'calendar-complete' },
        ));
      }

      if (usesCertificate) {
        const existingUsage = await tx.certificateUsage.findUnique({
          where: {
            certificateId_visitId: {
              certificateId,
              visitId: visit.id,
            },
          },
        });

        if (existingUsage) {
          certificateUsage = existingUsage;
          certificate = await tx.certificate.findUnique({
            where: { id: certificateId },
          });
          if (!existingUsage.revertedAt) {
            if (!certificate) throw validationError('Certificate not found');
            await assertAssetClient(tx, visitPayload, certificate, 'certificate');
            if (Math.round(Number(existingUsage.amount) * 100) !== Math.round(certificateAmountUsed * 100)) {
              throw validationError('Active certificate usage already exists with different amount');
            }
          }
        }

        const shouldApplyCertificateUsage =
          !certificateUsage || Boolean(certificateUsage.revertedAt);

        if (shouldApplyCertificateUsage) {
          certificateBefore = await tx.certificate.findUnique({
            where: { id: certificateId },
          });

          if (!certificateBefore) {
            throw validationError('Certificate not found');
          }

          await assertAssetClient(tx, visitPayload, certificateBefore, 'certificate');
          assertAssetRedeemable(certificateBefore, 'certificate', visitPayload);
          assertCertificateCoverage(visitPayload, certificateAmountUsed);
          const certificatePayload =
            certificateBefore.payload && typeof certificateBefore.payload === 'object'
              ? certificateBefore.payload
              : {};
          const currentBalance = Number(certificateBefore.remainingBalance) || 0;

          if (currentBalance < certificateAmountUsed) {
            throw validationError('Certificate does not have enough remaining balance');
          }

          const nextBalance = currentBalance - certificateAmountUsed;
          const nominal = Number(certificateBefore.nominal) || Number(certificatePayload.nominal) || 0;
          const nextStatus = resolveCertificateStatus(
            nextBalance,
            nominal,
            certificatePayload.status ?? certificateBefore.status,
          );
          const nextUsedDate =
            nextBalance <= 0
              ? visitPayload.date || certificateBefore.usedDate
              : certificateBefore.usedDate;
          const updated = await tx.certificate.updateMany({
            where: {
              id: certificateId,
              remainingBalance: { gte: certificateAmountUsed },
            },
            data: {
              remainingBalance: { decrement: certificateAmountUsed },
              status: nextStatus,
              usedDate: nextUsedDate,
              payload: {
                ...certificatePayload,
                remainingBalance: nextBalance,
                status: nextStatus,
                usedDate: nextUsedDate,
              },
            },
          });

          if (updated.count !== 1) {
            throw validationError('Certificate does not have enough remaining balance');
          }

          certificateUsage = certificateUsage
            ? await tx.certificateUsage.update({
                where: { id: certificateUsage.id },
                data: {
                  amount: certificateAmountUsed,
                  payload: {
                    calendarEntryId,
                  },
                  revertedAt: null,
                },
              })
            : await tx.certificateUsage.create({
                data: {
                  amount: certificateAmountUsed,
                  certificateId,
                  visitId: visit.id,
                  payload: {
                    calendarEntryId,
                  },
                },
              });
          certificate = await tx.certificate.findUnique({
            where: { id: certificateId },
          });
        }
      }

      const calendarPayload =
        calendarEntry.payload && typeof calendarEntry.payload === 'object'
          ? calendarEntry.payload
          : {};
      const persistedVisit = existingVisit
        ? await tx.visit.update({
            where: { id: visit.id },
            data: buildVisitData({ ...visitPayload, id: visit.id }),
          })
        : visit;
      await attachCalendarEarningsToVisit(tx, req, calendarEntry, persistedVisit);
      await syncEmployeeEarningForCompletedVisit(tx, req, persistedVisit);
      const visitWithEarning = await tx.visit.findUnique({
        where: { id: persistedVisit.id },
        include: VISIT_WITH_EARNING_INCLUDE,
      });
      const updatedCalendarEntry = await tx.calendarEntry.update({
        where: { id: calendarEntryId },
        data: buildCalendarEntryData({
          ...calendarPayload,
          ...getCompletionCalendarFields(visitPayload),
          manualCompletion: true,
          completedAt,
          status: 'completed',
          visitId: persistedVisit.id,
        }),
      });
      const loyalty = await earnForCompletedVisit(tx, persistedVisit, {
        createdById: getActorUserId(req),
      });
      const data = {
        calendarEntry: withStoredId(updatedCalendarEntry),
        certificate: certificate ? withStoredId(certificate) : null,
        certificateUsage: certificateUsage ? withStoredId(certificateUsage) : null,
        clientPackage: clientPackage ? withStoredId(clientPackage) : null,
        clientPackageUsage: clientPackageUsage ? withStoredId(clientPackageUsage) : null,
        idempotent: false,
        loyalty: {
          earned: Boolean(loyalty?.earned),
          reason: loyalty?.reason ?? null,
          transactionId: loyalty?.transaction?.id ?? null,
        },
        visit: serializeVisitWithEarning(visitWithEarning),
      };

      await recordAuditLog(tx, req, {
        action: 'complete calendar entry',
        after: data,
        before: {
          calendarEntry: withStoredId(calendarEntry),
        visit: existingVisit ? withStoredId(existingVisit) : null,
      },
        entity: 'CalendarEntry',
        entityId: updatedCalendarEntry.id,
      });

      return data;
    }, {runTransaction: runSerializableTransaction});

    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({
      success: true,
      data: protectVisitContacts({...result, visit: scopeVisitEarnings(result.visit, req.auth), ...(replayed ? {idempotent: true} : {})}, req.auth),
    });
  } catch (err) {
    const response = getHttpErrorResponse(err);
    console.error('Complete calendar entry error:', err);
    await recordErrorEvent(prisma, {
      context: {
        calendarEntryId,
        path: req.originalUrl,
      },
      error: err,
      message: err.message,
      source: 'crud',
    });
    res.status(response.status).json({ success: false, error: response.message });
  }
});

router.post('/visits/update-completed', async (req, res) => {
  const canManageAll = hasPermission(req.auth, PERMISSIONS.CALENDAR_MANAGE_ALL);
  const canManageAssigned = hasPermission(req.auth, PERMISSIONS.CALENDAR_MANAGE_ASSIGNED);

  if (!canManageAll && !canManageAssigned) {
    return res.status(403).json({ success: false, error: 'Доступ запрещён: требуется право управления визитами' });
  }

  const body = req.body ?? {};
  const visitId = Number(body.visitId ?? body.visit?.id);
  const calendarEntryId = Number(body.calendarEntryId ?? body.visit?.calendarEntryId);
  let calendarEntryPatch = {...(body.calendarEntry ?? body.calendarEntryPatch ?? {})};
  const visitPayload = {
    ...(body.visit ?? body),
    calendarEntryId,
    id: visitId,
    status: 'completed',
  };
  const newUsesPackage =
    isPackageCompletePayment(visitPayload) || isPackageCompletePayment(calendarEntryPatch);
  const newUsesCertificate =
    isCertificateCompletePayment(visitPayload) || isCertificateCompletePayment(calendarEntryPatch);
  const newUsesMixedPackageCertificate = newUsesPackage && newUsesCertificate;
  const clientPackageId = Number(visitPayload.packageUsageId);
  const packageSessionsUsed = Number(visitPayload.packageSessionsUsed) || (newUsesPackage ? 1 : 0);
  const certificateId = Number(visitPayload.certificateUsageId);
  const certificateAmountUsed = Number(visitPayload.certificateAmountUsed) || 0;

  if (!Number.isFinite(visitId) || visitId <= 0) {
    return sendValidationError(res, validationError('visitId is required'));
  }

  if (!Number.isFinite(calendarEntryId) || calendarEntryId <= 0) {
    return sendValidationError(res, validationError('calendarEntryId is required'));
  }

  try {
    validateVisitPayload(visitPayload);

    if (newUsesPackage) {
      if (!Number.isFinite(clientPackageId) || clientPackageId <= 0) {
        throw validationError('packageUsageId is required for package payment');
      }

      if (!Number.isInteger(packageSessionsUsed) || packageSessionsUsed <= 0) {
        throw validationError('packageSessionsUsed must be a positive integer');
      }
    }

    if (newUsesCertificate) {
      if (!Number.isFinite(certificateId) || certificateId <= 0) {
        throw validationError('certificateUsageId is required for certificate payment');
      }

      if (!(certificateAmountUsed > 0)) {
        throw validationError('certificateAmountUsed must be greater than 0');
      }
    }

    if (newUsesMixedPackageCertificate) {
      if (!Number.isFinite(clientPackageId) || clientPackageId <= 0) {
        throw validationError('packageUsageId is required for mixed payment');
      }

      if (!Number.isInteger(packageSessionsUsed) || packageSessionsUsed <= 0) {
        throw validationError('packageSessionsUsed must be a positive integer for mixed payment');
      }

      if (!Number.isFinite(certificateId) || certificateId <= 0) {
        throw validationError('certificateUsageId is required for mixed payment');
      }

      if (!(certificateAmountUsed > 0)) {
        throw validationError('certificateAmountUsed must be greater than 0 for mixed payment');
      }
    }
  } catch (err) {
    return sendValidationError(res, err);
  }

  let previousCalendarEntry;
  try {
    const {replayed, result} = await executeIdempotentMutation(
      prisma,
      req,
      'update-completed-visit',
      async (tx) => {
      const [visit, calendarEntry] = await Promise.all([
        tx.visit.findUnique({ where: { id: visitId } }),
        tx.calendarEntry.findUnique({ where: { id: calendarEntryId } }),
      ]);

      if (!visit) {
        const error = new Error('Visit not found');
        error.status = 404;
        throw error;
      }

      if (!calendarEntry) {
        const error = new Error('Calendar entry not found');
        error.status = 404;
        throw error;
      }

      if (calendarEntry.status !== 'completed') {
        throw validationError('Only completed calendar entries can be updated by this endpoint');
      }

      if (Number(visit.calendarEntryId) !== calendarEntryId) {
        throw validationError('Visit does not belong to calendar entry');
      }

      if (!canManageAll) {
        const employee = await resolveScopedEmployee(tx, req.auth);
        Object.assign(visitPayload, await assertAssignedVisitPayload(tx, employee, calendarEntry, visitPayload));
        calendarEntryPatch = await assertAssignedVisitPayload(tx, employee, calendarEntry, calendarEntryPatch);
      }

      preserveStandbyCompensation(req.auth,visitPayload,calendarEntry);
      preserveStandbyCompensation(req.auth,calendarEntryPatch,calendarEntry);
      validateStandbyTerms(visitPayload,true);
      previousCalendarEntry = calendarEntry;
      await findLinkedCalendarVisit(tx, calendarEntry, visitId);
      assertCashOperationAccess(req.auth, visit, visitPayload);
      assertRecordVersion(visit, parseRecordVersion(visitPayload.expectedUpdatedAt ?? visitPayload.updatedAt));
      assertRecordVersion(
        calendarEntry,
        parseRecordVersion(calendarEntryPatch.expectedUpdatedAt ?? calendarEntryPatch.updatedAt),
      );

      const calendarPayload = {
        ...calendarEntry.payload,
        kind: calendarEntry.kind,
        date: calendarEntry.date,
        time: calendarEntry.time,
      };
      const nextCalendarPayload = {
        ...calendarPayload,
        ...calendarEntryPatch,
        kind: calendarEntry.kind,
        status: 'completed',
        visitId,
      };
      if ((nextCalendarPayload.secondMasterMode === "standby" || visitPayload.secondMasterMode === "standby") &&
          ((nextCalendarPayload.secondMasterMode || "") !== (visitPayload.secondMasterMode || "") ||
           String(nextCalendarPayload.standbyCompensation ?? "") !== String(visitPayload.standbyCompensation ?? ""))) {
        throw validationError("Выплата мастеру на подхвате должна совпадать в записи и визите.");
      }
      if (newUsesPackage || newUsesCertificate) {
        await syncVisitPaymentClient(tx, {payload: nextCalendarPayload}, visitPayload);
      }
      if (
        JSON.stringify(getCalendarLockKeys(calendarPayload)) !== JSON.stringify(getCalendarLockKeys(nextCalendarPayload)) ||
        JSON.stringify(getEntryInterval(calendarPayload)) !== JSON.stringify(getEntryInterval(nextCalendarPayload))
      ) {
        await assertCalendarEntryAvailable(tx, nextCalendarPayload, calendarEntryId);
      }
      useCalendarPaymentDate(visitPayload, nextCalendarPayload.date);
      visitPayload.time = nextCalendarPayload.time;
      const visitData = buildVisitData(visitPayload);
      const financialChanged = await assertVisitShiftOpen(tx, visit, visitData);
      const accrued = await settledEarningEdit(tx, calendarEntry, {
        ...calendarEntry, date:nextCalendarPayload.date, time:nextCalendarPayload.time,
        payload: {...nextCalendarPayload,...visitPayload},
      }, visitId);
      const updateDebits = shouldUpdateVisitAssetDebits(visit, visitData, financialChanged);
      if (updateDebits && !financialChanged) {
        await assertPaymentDaysOpen(tx, [
          getVisitPayloadForDayClose(visit).date,
          getVisitPayloadForDayClose(visitData).date,
        ]);
      }

      const [packageUsages, certificateUsages] = updateDebits
        ? await Promise.all([
            tx.clientPackageUsage.findMany({ where: { visitId } }),
            tx.certificateUsage.findMany({ where: { visitId } }),
          ])
        : [[], []];
      const activePackageUsages = packageUsages.filter((item) => !item.revertedAt);
      const activeCertificateUsages = certificateUsages.filter((item) => !item.revertedAt);
      const oldPayloadUsesPackage = updateDebits && isPackageCompletePayment(visit.payload);
      const oldPayloadUsesCertificate = updateDebits && isCertificateCompletePayment(visit.payload);
      const oldUsesPackage = oldPayloadUsesPackage || activePackageUsages.length > 0;
      const oldUsesCertificate =
        oldPayloadUsesCertificate || activeCertificateUsages.length > 0;
      const oldUsesMixedPackageCertificate = oldUsesPackage && oldUsesCertificate;

      if (oldPayloadUsesPackage && activePackageUsages.length === 0) {
        throw validationError('Legacy package completed visit update is not supported yet');
      }

      if (oldPayloadUsesCertificate && activeCertificateUsages.length === 0) {
        throw validationError('Legacy certificate completed visit update is not supported yet');
      }

      if (oldUsesMixedPackageCertificate) {
        if (packageUsages.length === 0 || certificateUsages.length === 0) {
          throw validationError('Incomplete mixed visit ledger state');
        }

        if (activePackageUsages.length !== activeCertificateUsages.length) {
          throw validationError('Incomplete mixed visit ledger state');
        }
      }

      let clientPackage = null;
      let clientPackageUsage = null;
      let restoredClientPackages = [];
      let restoredPackageUsages = [];
      let certificate = null;
      let certificateUsage = null;
      let restoredCertificates = [];
      let restoredCertificateUsages = [];

      for (const usage of activePackageUsages) {
        const restored = await restorePackageLedgerUsage(tx, req, visit, usage);
        restoredClientPackages = [...restoredClientPackages, restored.clientPackage];
        restoredPackageUsages = [...restoredPackageUsages, restored.clientPackageUsage];
      }

      if (updateDebits && newUsesPackage) {
        ({ clientPackage, clientPackageUsage } = await applyPackageLedgerUsage(
          tx,
          req,
          visitId,
          visitPayload,
          { action: 'use package', calendarEntryId, reason: 'update-completed' },
        ));
      }

      for (const usage of activeCertificateUsages) {
        const certificateBefore = await tx.certificate.findUnique({
          where: { id: usage.certificateId },
        });

        if (!certificateBefore) {
          throw validationError('Certificate not found');
        }

        const certificatePayload =
          certificateBefore.payload && typeof certificateBefore.payload === 'object'
            ? certificateBefore.payload
            : {};
        const amount = Number(usage.amount) || 0;
        const currentBalance = Number(certificateBefore.remainingBalance) || 0;
        const nominal = Number(certificateBefore.nominal) || Number(certificatePayload.nominal) || 0;
        const nextBalance = nominal > 0
          ? Math.min(nominal, currentBalance + amount)
          : currentBalance + amount;
        const nextStatus = resolveRestoredCertificateStatus(certificateBefore, nextBalance, nominal);
        const nextUsedDate = nextBalance <= 0 ? certificateBefore.usedDate : '';
        const restoredCertificate = await tx.certificate.update({
          where: { id: usage.certificateId },
          data: {
            remainingBalance: nextBalance,
            status: nextStatus,
            usedDate: nextUsedDate,
            payload: {
              ...certificatePayload,
              remainingBalance: nextBalance,
              status: nextStatus,
              usedDate: nextUsedDate,
            },
          },
        });
        const restoredUsage = await tx.certificateUsage.update({
          where: { id: usage.id },
          data: { revertedAt: new Date() },
        });

        restoredCertificates = [...restoredCertificates, restoredCertificate];
        restoredCertificateUsages = [...restoredCertificateUsages, restoredUsage];

        await recordAuditLog(tx, req, {
          action: 'restore certificate',
          after: {
            certificate: withStoredId(restoredCertificate),
            certificateUsage: withStoredId(restoredUsage),
          },
          before: withStoredId(certificateBefore),
          entity: 'Certificate',
          entityId: restoredCertificate.id,
        });
      }

      if (updateDebits && newUsesCertificate) {
        const existingUsage = await tx.certificateUsage.findUnique({
          where: {
            certificateId_visitId: {
              certificateId,
              visitId,
            },
          },
        });
        const certificateBefore = await tx.certificate.findUnique({
          where: { id: certificateId },
        });

        if (!certificateBefore) {
          throw validationError('Certificate not found');
        }

        await assertAssetClient(tx, visitPayload, certificateBefore, 'certificate');
        assertAssetRedeemable(certificateBefore, 'certificate', visitPayload);
        assertCertificateCoverage(visitPayload, certificateAmountUsed);
        const certificatePayload =
          certificateBefore.payload && typeof certificateBefore.payload === 'object'
            ? certificateBefore.payload
            : {};
        const currentBalance = Number(certificateBefore.remainingBalance) || 0;

        if (currentBalance < certificateAmountUsed) {
          throw validationError('Certificate does not have enough remaining balance');
        }

        const nextBalance = currentBalance - certificateAmountUsed;
        const nominal = Number(certificateBefore.nominal) || Number(certificatePayload.nominal) || 0;
        const nextStatus = resolveCertificateStatus(
          nextBalance,
          nominal,
          certificatePayload.status ?? certificateBefore.status,
        );
        const nextUsedDate =
          nextBalance <= 0
            ? visitPayload.date || certificateBefore.usedDate
            : certificateBefore.usedDate;
        const updated = await tx.certificate.updateMany({
          where: {
            id: certificateId,
            remainingBalance: { gte: certificateAmountUsed },
          },
          data: {
            remainingBalance: { decrement: certificateAmountUsed },
            status: nextStatus,
            usedDate: nextUsedDate,
            payload: {
              ...certificatePayload,
              remainingBalance: nextBalance,
              status: nextStatus,
              usedDate: nextUsedDate,
            },
          },
        });

        if (updated.count !== 1) {
          throw validationError('Certificate does not have enough remaining balance');
        }

        certificateUsage = existingUsage
          ? await tx.certificateUsage.update({
              where: { id: existingUsage.id },
              data: {
                amount: certificateAmountUsed,
                payload: {
                  calendarEntryId,
                  reason: 'update-completed',
                },
                revertedAt: null,
              },
            })
          : await tx.certificateUsage.create({
              data: {
                amount: certificateAmountUsed,
                certificateId,
                payload: {
                  calendarEntryId,
                  reason: 'update-completed',
                },
                visitId,
              },
            });
        certificate = await tx.certificate.findUnique({
          where: { id: certificateId },
        });

        await recordAuditLog(tx, req, {
          action: 'use certificate',
          after: {
            certificate: certificate ? withStoredId(certificate) : null,
            certificateUsage: withStoredId(certificateUsage),
          },
          before: withStoredId(certificateBefore),
          entity: 'Certificate',
          entityId: certificateId,
        });
      }

      const updatedVisit = await updateWithVersion(tx.visit, {
        id: visitId,
        payload: visitPayload,
        data: visitData,
      });
      if (financialChanged || accrued.changed) await syncEmployeeEarningForCompletedVisit(tx, req, updatedVisit, {
        resetCalendarPairBasis: accrued.changed && accrued.pairBasisChanged,
      });
      const visitWithEarning = await tx.visit.findUnique({
        where: { id: visitId },
        include: VISIT_WITH_EARNING_INCLUDE,
      });
      const updatedCalendarEntry = await updateWithVersion(tx.calendarEntry, {
        id: calendarEntryId,
        payload: calendarEntryPatch,
        data: buildCalendarEntryData(nextCalendarPayload),
      });
      const data = {
        calendarEntry: withStoredId(updatedCalendarEntry),
        certificate: certificate ? withStoredId(certificate) : null,
        certificateUsage: certificateUsage ? withStoredId(certificateUsage) : null,
        clientPackage: clientPackage ? withStoredId(clientPackage) : null,
        clientPackageUsage: clientPackageUsage ? withStoredId(clientPackageUsage) : null,
        restoredCertificates: restoredCertificates.map(withStoredId),
        restoredCertificateUsages: restoredCertificateUsages.map(withStoredId),
        restoredClientPackages: restoredClientPackages.map(withStoredId),
        restoredPackageUsages: restoredPackageUsages.map(withStoredId),
        visit: serializeVisitWithEarning(visitWithEarning),
      };

      await recordAuditLog(tx, req, {
        action: 'update completed visit',
        after: data,
        before: {
          calendarEntry: withStoredId(calendarEntry),
          visit: withStoredId(visit),
        },
        entity: 'Visit',
        entityId: updatedVisit.id,
      });

      return data;
      },
      {runTransaction: runSerializableTransaction},
    );

    if (!replayed) await handleCalendarEntryChange(previousCalendarEntry, result.calendarEntry, 'update', req);
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({
      success: true,
      data: protectVisitContacts({...result, visit: scopeVisitEarnings(result.visit, req.auth), ...(replayed ? {idempotent: true} : {})}, req.auth),
    });
  } catch (err) {
    const response = getHttpErrorResponse(err);
    console.error('Update completed visit error:', err);
    await recordErrorEvent(prisma, {
      context: {
        calendarEntryId,
        path: req.originalUrl,
        visitId,
      },
      error: err,
      message: err.message,
      source: 'crud',
    });
    res.status(response.status).json({ success: false, error: response.message });
  }
});

router.post('/visits/revert-completed', requirePermission(PERMISSIONS.CALENDAR_DELETE), async (req, res) => {
  const body = req.body ?? {};
  const calendarEntryId = Number(body.calendarEntryId);
  const requestedVisitId = body.visitId ? Number(body.visitId) : null;

  if (!Number.isFinite(calendarEntryId) || calendarEntryId <= 0) {
    return sendValidationError(res, validationError('calendarEntryId is required'));
  }

  let previousCalendarEntry;
  try {
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'revert-completed-visit', async (tx) => {
      const calendarEntry = await tx.calendarEntry.findUnique({
        where: { id: calendarEntryId },
      });

      const employee = calendarEntry ? await assertCalendarDeleteScope(tx, req.auth, calendarEntry) : null;
      assertRecordVersion(
        calendarEntry, parseRecordVersion(body.expectedCalendarUpdatedAt, 'expectedCalendarUpdatedAt'),
      );
      if (!calendarEntry) {
        const error = new Error('Calendar entry not found');
        error.status = 404;
        throw error;
      }

      if (calendarEntry.status !== 'completed' && !calendarEntry.visitId) {
        return {
          calendarEntry: withStoredId(calendarEntry),
          deletedVisitId: null,
          idempotent: true,
          restoredCertificates: [],
          restoredCertificateUsages: [],
          restoredClientPackages: [],
          restoredPackageUsages: [],
        };
      }

      const visit = await findLinkedCalendarVisit(tx, calendarEntry, requestedVisitId);
      assertCashOperationAccess(req.auth, visit);
      await assertVisitShiftOpen(tx, visit);
      assertRecordVersion(visit, parseRecordVersion(body.expectedVisitUpdatedAt, 'expectedVisitUpdatedAt'));

      const calendarEntryPatch = employee && body.calendarEntryPatch
        ? await assertAssignedVisitPayload(tx, employee, calendarEntry, body.calendarEntryPatch)
        : body.calendarEntryPatch;
      if(calendarEntryPatch)preserveStandbyCompensation(req.auth,calendarEntryPatch,calendarEntry);
      previousCalendarEntry = calendarEntry;
      const nextCalendarPayload = {
        ...calendarEntry.payload,
        date: calendarEntry.date,
        time: calendarEntry.time,
        ...calendarEntryPatch,
        kind: calendarEntry.kind,
        completedAt: '',
        status: 'scheduled',
        visitId: '',
      };
      if (calendarEntryPatch) {
        await assertCalendarEntryAvailable(tx, nextCalendarPayload, calendarEntryId);
      }

      let restoredClientPackages = [];
      let restoredPackageUsages = [];
      let restoredCertificates = [];
      let restoredCertificateUsages = [];

      if (visit) {
        const packageUsages = await tx.clientPackageUsage.findMany({
          where: { visitId: visit.id },
        });
        const certificateUsages = await tx.certificateUsage.findMany({
          where: { visitId: visit.id },
        });
        const usesPackage = isPackageCompletePayment(visit.payload) || packageUsages.length > 0;
        const usesCertificate =
          isCertificateCompletePayment(visit.payload) || certificateUsages.length > 0;
        const activePackageUsages = packageUsages.filter((item) => !item.revertedAt);
        const activeCertificateUsages = certificateUsages.filter((item) => !item.revertedAt);

        if (usesPackage && packageUsages.length === 0) {
          throw validationError('Legacy package revert is not supported yet');
        }

        if (usesCertificate && certificateUsages.length === 0) {
          throw validationError('Legacy certificate revert is not supported yet');
        }

        if (usesPackage && usesCertificate) {
          if (packageUsages.length === 0 || certificateUsages.length === 0) {
            throw validationError('Incomplete mixed visit ledger state');
          }

          if (activePackageUsages.length !== activeCertificateUsages.length) {
            throw validationError('Incomplete mixed visit ledger state');
          }
        }

        for (const usage of activePackageUsages) {
          const packageBefore = await tx.clientPackage.findUnique({
            where: { id: usage.clientPackageId },
          });

          if (!packageBefore) {
            throw validationError('Client package not found');
          }

          const packagePayload =
            packageBefore.payload && typeof packageBefore.payload === 'object'
              ? packageBefore.payload
              : {};
          const sessionsUsed = Math.max(1, Number(usage.sessionsUsed) || 1);
          const currentRemaining = Number(packageBefore.remainingVisits) || 0;
          const totalVisits =
            Number(packageBefore.totalVisits) || Number(packagePayload.totalVisits) || 0;
          const nextRemaining = totalVisits > 0
            ? Math.min(totalVisits, currentRemaining + sessionsUsed)
            : currentRemaining + sessionsUsed;
          const nextStatus = resolveRestoredPackageStatus(packageBefore, nextRemaining);
          const writeOffHistory = Array.isArray(packageBefore.writeOffHistory)
            ? packageBefore.writeOffHistory
            : Array.isArray(packagePayload.writeOffHistory)
              ? packagePayload.writeOffHistory
              : [];
          const nextWriteOffHistory = writeOffHistory.filter(
            (item) => String(item?.visitId ?? '') !== String(visit.id),
          );
          const restoredPackage = await tx.clientPackage.update({
            where: { id: usage.clientPackageId },
            data: {
              remainingVisits: nextRemaining,
              status: nextStatus,
              writeOffHistory: nextWriteOffHistory,
              payload: {
                ...packagePayload,
                remainingVisits: nextRemaining,
                status: nextStatus,
                writeOffHistory: nextWriteOffHistory,
              },
            },
          });
          const restoredUsage = await tx.clientPackageUsage.update({
            where: { id: usage.id },
            data: { revertedAt: new Date() },
          });

          restoredClientPackages = [...restoredClientPackages, restoredPackage];
          restoredPackageUsages = [...restoredPackageUsages, restoredUsage];

          await recordAuditLog(tx, req, {
            action: 'restore package',
            after: {
              clientPackage: withStoredId(restoredPackage),
              clientPackageUsage: withStoredId(restoredUsage),
            },
            before: withStoredId(packageBefore),
            entity: 'ClientPackage',
            entityId: restoredPackage.id,
          });
        }

        for (const usage of activeCertificateUsages) {
          const certificateBefore = await tx.certificate.findUnique({
            where: { id: usage.certificateId },
          });

          if (!certificateBefore) {
            throw validationError('Certificate not found');
          }

          const certificatePayload =
            certificateBefore.payload && typeof certificateBefore.payload === 'object'
              ? certificateBefore.payload
              : {};
          const amount = Number(usage.amount) || 0;
          const currentBalance = Number(certificateBefore.remainingBalance) || 0;
          const nominal = Number(certificateBefore.nominal) || Number(certificatePayload.nominal) || 0;
          const nextBalance = nominal > 0
            ? Math.min(nominal, currentBalance + amount)
            : currentBalance + amount;
          const nextStatus = resolveRestoredCertificateStatus(certificateBefore, nextBalance, nominal);
          const nextUsedDate = nextBalance <= 0 ? certificateBefore.usedDate : '';
          const restoredCertificate = await tx.certificate.update({
            where: { id: usage.certificateId },
            data: {
              remainingBalance: nextBalance,
              status: nextStatus,
              usedDate: nextUsedDate,
              payload: {
                ...certificatePayload,
                remainingBalance: nextBalance,
                status: nextStatus,
                usedDate: nextUsedDate,
              },
            },
          });
          const restoredUsage = await tx.certificateUsage.update({
            where: { id: usage.id },
            data: { revertedAt: new Date() },
          });

          restoredCertificates = [...restoredCertificates, restoredCertificate];
          restoredCertificateUsages = [...restoredCertificateUsages, restoredUsage];

          await recordAuditLog(tx, req, {
            action: 'restore certificate',
            after: {
              certificate: withStoredId(restoredCertificate),
              certificateUsage: withStoredId(restoredUsage),
            },
            before: withStoredId(certificateBefore),
            entity: 'Certificate',
            entityId: restoredCertificate.id,
          });
        }

        await reverseEarnForVisit(tx, visit, {
          createdById: getActorUserId(req),
          description: 'Откат начисления после возврата завершённого визита',
        });

        await removeUnpaidEmployeeEarningForVisit(tx, req, visit.id);
        await tx.visit.delete({ where: { id: visit.id } });
      }

      const updatedCalendarEntry = await tx.calendarEntry.update({
        where: {id: calendarEntryId},
        data: buildCalendarEntryData(nextCalendarPayload),
      });
      const data = {
        calendarEntry: withStoredId(updatedCalendarEntry),
        deletedVisitId: visit?.id ?? null,
        idempotent: false,
        restoredCertificates: restoredCertificates.map(withStoredId),
        restoredCertificateUsages: restoredCertificateUsages.map(withStoredId),
        restoredClientPackages: restoredClientPackages.map(withStoredId),
        restoredPackageUsages: restoredPackageUsages.map(withStoredId),
      };

      await recordAuditLog(tx, req, {
        action: 'revert completed visit',
        after: data,
        before: visit ? withStoredId(visit) : null,
        entity: 'Visit',
        entityId: visit?.id ?? null,
      });

      return data;
    }, {runTransaction: runSerializableTransaction});

    if (!replayed && body.calendarEntryPatch && previousCalendarEntry) {
      await handleCalendarEntryChange(previousCalendarEntry, result.calendarEntry, 'update', req);
    }
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({success: true, data: protectVisitContacts(replayed ? {...result, idempotent: true} : result, req.auth)});
  } catch (err) {
    const response = getHttpErrorResponse(err);
    console.error('Revert completed visit error:', err);
    await recordErrorEvent(prisma, {
      context: {
        calendarEntryId,
        path: req.originalUrl,
        visitId: requestedVisitId,
      },
      error: err,
      message: err.message,
      source: 'crud',
    });
    res.status(response.status).json({ success: false, error: response.message });
  }
});

// ==================== Basic CRUD Visit Routes ====================
router.post('/visits', async (req, res) => {
  const canManageAll = hasPermission(req.auth, PERMISSIONS.CALENDAR_MANAGE_ALL);
  const canManageAssigned = hasPermission(req.auth, PERMISSIONS.CALENDAR_MANAGE_ASSIGNED);

  if (!canManageAll && !canManageAssigned) {
    return res.status(403).json({ success: false, error: 'Доступ к визитам запрещён' });
  }

  const { clientId, serviceId, employeeId, scheduledAt, notes } = req.body;
  const userEmployeeId = req.auth?.employeeId ? Number(req.auth.employeeId) : null;

  if (!canManageAll && canManageAssigned) {
    if (!userEmployeeId || Number(employeeId) !== userEmployeeId) {
      return res.status(403).json({ success: false, error: 'Доступ запрещён: можно создавать визиты только для себя' });
    }
  }

  try {
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'create-standalone-visit', async (tx) => {
      const saved = await tx.visit.create({data: {clientId, serviceId, employeeId, scheduledAt: new Date(scheduledAt), notes}});
      await recordAuditLog(tx, req, {action: 'create visit', after: withStoredId(saved), before: null, entity: 'Visit', entityId: saved.id});
      return saved;
    });
    if (replayed) res.set('Idempotency-Replayed', 'true');
    if (!replayed) await handleVisitChange(null, result);
    res.json({success: true, data: protectVisitContacts(result, req.auth)});
  } catch (err) {
    const response = getHttpErrorResponse(err);
    res.status(response.status).json({success: false, error: response.message});
  }
});

router.get('/visits/:id', async (req, res) => {
  const canViewAll = hasPermission(req.auth, PERMISSIONS.CALENDAR_VIEW_ALL);
  const canViewAssigned = hasPermission(req.auth, PERMISSIONS.CALENDAR_VIEW_ASSIGNED);

  if (!canViewAll && !canViewAssigned) {
    return res.status(403).json({ success: false, error: 'Доступ к визитам запрещён' });
  }

  const id = Number(req.params.id);

  try {
    const visit = await prisma.visit.findUnique({
      where: { id },
      include: VISIT_WITH_EARNING_INCLUDE,
    });

    if (!visit) {
      return res.status(404).json({ success: false, error: 'Visit not found' });
    }

    if (!canViewAll && canViewAssigned) {
      const scopedEmployee = await resolveScopedEmployee(prisma, req.auth);
      if (!scopedEmployee || !recordBelongsToEmployee(visit, scopedEmployee)) {
        return res.status(403).json({ success: false, error: 'Доступ запрещён: можно просматривать только свои визиты' });
      }
    }

    res.json({
      success: true,
      data: sanitizeVisit(visit, req.auth),
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.put('/visits/:id', async (req, res) => {
  const canManageAll = hasPermission(req.auth, PERMISSIONS.CALENDAR_MANAGE_ALL);
  const canManageAssigned = hasPermission(req.auth, PERMISSIONS.CALENDAR_MANAGE_ASSIGNED);

  if (!canManageAll && !canManageAssigned) {
    return res.status(403).json({ success: false, error: 'Доступ к визитам запрещён' });
  }

  const id = getRouteId(req, res);
  if (id === null) return;
  const { clientId, serviceId, employeeId, scheduledAt, notes } = req.body;
  let before;

  try {
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'update-standalone-visit', async (tx) => {
      const current = await tx.visit.findUnique({where: {id}});
      if (!current) {
        const error = new Error('Visit not found');
        error.status = 404;
        throw error;
      }
      if (!canManageAll && canManageAssigned) {
        const scopedEmployee = await resolveScopedEmployee(tx, req.auth);
        await assertAssignedVisitPayload(tx, scopedEmployee, current, employeeId === undefined ? {} : {employeeId});
      }
      before = current;
      assertCashOperationAccess(req.auth, current);
      await assertStandaloneVisitMutation(tx, current);
      await assertVisitIsNotCertificateSale(tx, current);
      await assertNoActiveAssetUsage(tx, current);
      const data = {clientId, serviceId, employeeId, scheduledAt: scheduledAt ? new Date(scheduledAt) : undefined, notes};
      const suppliedFields = Object.fromEntries(Object.entries(data).filter(([, value]) => value !== undefined));
      await assertVisitShiftOpen(tx, current, {...current, ...suppliedFields});
      const saved = await updateWithVersion(tx.visit, {
        id,
        payload: req.body,
        data,
      });
      await recordAuditLog(tx, req, {action: 'update visit', after: withStoredId(saved), before: withStoredId(current), entity: 'Visit', entityId: id});
      return saved;
    }, {runTransaction: runSerializableTransaction});
    if (replayed) res.set('Idempotency-Replayed', 'true');
    if (!replayed) await handleVisitChange(before, result);
    res.json({success: true, data: protectVisitContacts(result, req.auth)});
  } catch (err) {
    const response = getHttpErrorResponse(err);
    res.status(response.status).json({success: false, error: response.message});
  }
});

router.delete('/visits/:id', requirePermission(PERMISSIONS.CALENDAR_DELETE), async (req, res) => {
  const id = getRouteId(req, res);
  if (id === null) return;
  try {
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'delete-standalone-visit', async (tx) => {
      const before = await tx.visit.findUnique({ where: { id } });
      if (!before) {
        const error = new Error('Visit not found');
        error.status = 404;
        throw error;
      }
      await assertCalendarDeleteScope(tx, req.auth, before);
      assertCashOperationAccess(req.auth, before);
      await assertStandaloneVisitMutation(tx, before);
      await assertVisitIsNotCertificateSale(tx, before);
      await assertVisitShiftOpen(tx, before);
      await assertNoActiveAssetUsage(tx, before);
      const expectedUpdatedAt = getRequestVersion(req);
      assertRecordVersion(before, expectedUpdatedAt);
      await assertVisitCanBeRemoved(tx, id);
      await removeUnpaidEmployeeEarningForVisit(tx, req, id);
      const deleted = await deleteWithVersion(tx.visit, {expectedUpdatedAt, id});
      await recordAuditLog(tx, req, {
        action: 'delete/cancel visit',
        after: null,
        before: before ? withStoredId(before) : null,
        entity: 'Visit',
        entityId: id,
      });
      return deleted;
    }, {runTransaction: runSerializableTransaction});
    if (replayed) res.set('Idempotency-Replayed', 'true');
    if (!replayed) await handleVisitChange(result, null);
    res.json({ success: true, data: hasPermission(req.auth, PERMISSIONS.CALENDAR_MANAGE_ALL) ? protectVisitContacts(result, req.auth) : {id} });
  } catch (err) {
    const response = getHttpErrorResponse(err);
    console.error('Delete visit error:', err);
    res.status(response.status).json({ success: false, error: response.message });
  }
});

router.get('/visits', async (req, res) => {
  const canViewAll = hasPermission(req.auth, PERMISSIONS.CALENDAR_VIEW_ALL);
  const canViewAssigned = hasPermission(req.auth, PERMISSIONS.CALENDAR_VIEW_ASSIGNED);

  if (!canViewAll && !canViewAssigned) {
    return res.status(403).json({ success: false, error: 'Доступ к визитам запрещён' });
  }


  try {
    let visits = await prisma.visit.findMany({
      include: VISIT_WITH_EARNING_INCLUDE,
      orderBy: { createdAt: 'desc' },
    });
    if (!canViewAll && canViewAssigned) {
      const employee = await resolveScopedEmployee(prisma, req.auth);
      visits = employee ? visits.filter((visit) => recordBelongsToEmployee(visit, employee)) : [];
    }

    res.json({
      success: true,
      data: visits.map((v) =>
        sanitizeVisit(v, req.auth),
      ),
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
module.exports._private = {acquireCalendarLocks, sanitizeCoworkerCalendarEntry};
