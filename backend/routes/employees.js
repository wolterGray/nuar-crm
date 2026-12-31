const express = require('express');
const router = express.Router();
const {prisma} = require('../services/prismaClient');
const {runSerializableTransaction} = require('../services/serializableTransaction');
const { requirePermission, hasPermission, PERMISSIONS } = require('../middleware/auth');
const { getHttpErrorResponse } = require('../utils/httpErrors');
const {getPayrollRecordScope} = require('../utils/payrollRecordScope');
const { recordErrorEvent, recordAuditLog } = require('../services/loggingService');
const {executeIdempotentMutation} = require('../services/idempotencyService');
const {
  assertRecordVersion,
  assertUpsertRecordVersion,
  deleteWithVersion,
  getRequestVersion,
  parseRecordVersion,
  updateWithVersion,
} = require('../domain/optimisticConcurrency');
const {
  cleanOptionalString,
  getRouteId,
  withStoredId,
  sendValidationError,
  rejectLegacyFinancialWrite,
  validationError,
  assertNonNegative,
} = require('../utils/crudHelpers');
const {
  normalizeDayCloseDate,
  objectPayload,
  buildServerPayrollReport,
  buildServerPayrollRecordData,
} = require('../utils/financeHelpers');


const compensationFields = ['commissionRate', 'payrollSchedule', 'payrollSettings'];
const employeePayloadFields = [
  'active', 'aliases', 'archived', 'bookingBlockedDates', 'dailyShifts', 'isArchived',
  'premiumHoursEnabled', 'premiumHoursRules', 'serviceIds', 'siteBookingEnabled',
  'siteDiscountPercent', 'workingDaysOfWeek',
];
const employeeProfileFields = [
  'id', 'name', 'phone', 'email', 'role', 'status', 'color', 'shiftStart', 'shiftEnd',
  'services', 'siteBookingSlotMinutes', 'siteVisible', 'pricing', 'shifts', 'createdAt', 'updatedAt',
];
const pickDefined = (record, fields) =>
  Object.fromEntries(fields.filter((key) => record[key] !== undefined).map((key) => [key, record[key]]));

const buildEmployeeData = (payload) => ({
  name: String(payload?.name ?? '').trim(),
  phone: cleanOptionalString(payload?.phone),
  email: cleanOptionalString(payload?.email),
  role: cleanOptionalString(payload?.role),
  status: cleanOptionalString(payload?.status),
  color: cleanOptionalString(payload?.color),
  commissionRate:
    payload?.commissionRate !== undefined &&
    payload?.commissionRate !== null &&
    String(payload.commissionRate).trim() !== ''
      ? Number(payload.commissionRate)
      : null,
  shiftStart: cleanOptionalString(payload?.shiftStart),
  shiftEnd: cleanOptionalString(payload?.shiftEnd),
  payrollSchedule: cleanOptionalString(payload?.payrollSchedule),
  siteBookingSlotMinutes:
    payload?.siteBookingSlotMinutes !== undefined && payload?.siteBookingSlotMinutes !== null
      ? Number(payload.siteBookingSlotMinutes) || null
      : null,
  services: payload?.services ?? payload?.serviceIds ?? null,
  siteVisible:
    typeof payload?.siteVisible === 'boolean'
      ? payload.siteVisible
      : typeof payload?.siteBookingEnabled === 'boolean'
        ? payload.siteBookingEnabled
        : null,
  pricing: {
    premiumHoursEnabled: payload?.premiumHoursEnabled === true,
    premiumHoursRules: Array.isArray(payload?.premiumHoursRules)
      ? payload.premiumHoursRules
      : [],
    siteDiscountPercent: Math.max(0, Number(payload?.siteDiscountPercent) || 0),
  },
  payrollSettings: payload?.payrollSettings ?? null,
  shifts: payload?.dailyShifts ?? payload?.shifts ?? null,
  payload: pickDefined(payload, [...employeePayloadFields, ...compensationFields]),
});

const validateEmployeeData = (data) => {
  const settings = data.payrollSettings;
  if (settings != null && (typeof settings !== 'object' || Array.isArray(settings))) {
    throw validationError('payrollSettings must be an object');
  }
  if (settings?.compensationMode !== undefined && !['commission', 'owner'].includes(settings.compensationMode)) {
    throw validationError('compensationMode must be commission or owner');
  }
  if (data.commissionRate != null) {
    if (!Number.isFinite(Number(data.commissionRate))) {
      throw validationError('commissionRate must be a number');
    }
    if (Number(data.commissionRate) < 0 || Number(data.commissionRate) > 100) {
      throw validationError('commissionRate must be between 0 and 100');
    }
  }
};

const canManageCompensation = (auth) =>
  hasPermission(auth, PERMISSIONS.EMPLOYEES_MANAGE) &&
  hasPermission(auth, PERMISSIONS.PAYOUTS_MANAGE);

const sanitizeEmployee = (employee, auth) => {
  const canViewCompensation = canManageCompensation(auth) ||
    hasPermission(auth, PERMISSIONS.PAYOUTS_VIEW_ALL) ||
    (hasPermission(auth, PERMISSIONS.PAYOUTS_VIEW_OWN) && Number(auth?.employeeId) === Number(employee.id));
  const fields = canViewCompensation ? compensationFields : [];
  const legacy = objectPayload(employee.payload);
  const payload = pickDefined(legacy, [...employeeProfileFields, ...employeePayloadFields, ...fields]);
  // Use stored columns for the current profile, keeping legacy fields as fallbacks.
  const profile = {...payload, ...pickDefined(employee, [...employeeProfileFields, ...fields])};
  for (const key of fields) {
    profile[key] = employee[key] ?? legacy[key] ?? null;
  }

  return {...profile, payload};
};

const prepareEmployeeWrite = (body, auth) => {
  const data = buildEmployeeData(body);
  for (const key of compensationFields) {
    if (!Object.hasOwn(body, key)) delete data[key];
    else if (!canManageCompensation(auth)) {
      throw Object.assign(new Error('Для изменения условий оплаты нужно право управления выплатами'), {status: 403});
    }
  }
  validateEmployeeData(data);
  return data;
};

const sanitizeCalendarEmployee = (employee) => {
  const payload = employee?.payload && typeof employee.payload === 'object' ? employee.payload : {};
  return {
    id: employee.id,
    name: employee.name,
    status: employee.status,
    color: employee.color,
    shiftStart: employee.shiftStart,
    shiftEnd: employee.shiftEnd,
    shifts: employee.shifts,
    payload: {
      bookingBlockedDates: payload.bookingBlockedDates ?? [],
      dailyShifts: payload.dailyShifts ?? payload.shifts ?? employee.shifts ?? {},
      workingDaysOfWeek: payload.workingDaysOfWeek ?? null,
    },
  };
};

// ==================== Employee ====================
router.post('/employees', requirePermission(PERMISSIONS.EMPLOYEES_MANAGE), async (req, res) => {
  try {
    const data = prepareEmployeeWrite(req.body ?? {}, req.auth);
    if (!data.name) {
      return res.status(400).json({ success: false, error: 'Employee name is required' });
    }

    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'create-employee', async (tx) => {
      const saved = await tx.employee.create({data});
      await recordAuditLog(tx, req, {
        action: 'create employee',
        after: withStoredId(saved),
        before: null,
        entity: 'Employee',
        entityId: saved.id,
      });
      return saved;
    });
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({success: true, data: sanitizeEmployee(result, req.auth)});
  } catch (err) {
    const response = getHttpErrorResponse(err);
    res.status(response.status).json({success: false, error: response.message});
  }
});

router.get('/employees/:id', async (req, res) => {
  const id = Number(req.params.id);
  const canViewAll = hasPermission(req.auth, PERMISSIONS.EMPLOYEES_MANAGE) ||
    hasPermission(req.auth, PERMISSIONS.CALENDAR_VIEW_ALL);
  const ownEmployeeId = Number(req.auth?.employeeId) || null;
  if (!canViewAll && (!ownEmployeeId || id !== ownEmployeeId)) {
    return res.status(403).json({success: false, error: 'Можно просматривать только собственный профиль сотрудника'});
  }
  try {
    const employee = await prisma.employee.findUnique({where: {id}});
    if (!employee) return res.status(404).json({ success: false, error: 'Employee not found' });
    res.json({ success: true, data: sanitizeEmployee(employee, req.auth) });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.put('/employees/:id', requirePermission(PERMISSIONS.EMPLOYEES_MANAGE), async (req, res) => {
  const id = Number(req.params.id);
  try {
    const data = prepareEmployeeWrite(req.body ?? {}, req.auth);
    if (!data.name) {
      return res.status(400).json({ success: false, error: 'Employee name is required' });
    }

    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'update-employee', async (tx) => {
      const before = await tx.employee.findUnique({where: {id}});
      if (!before) {
        const error = new Error('Employee not found');
        error.status = 404;
        throw error;
      }
      assertRecordVersion(before, parseRecordVersion(req.body?.expectedUpdatedAt ?? req.body?.updatedAt));
      const saved = await updateWithVersion(tx.employee, {
        data: {...data, payload: {...objectPayload(before.payload), ...data.payload}},
        id,
        payload: {expectedUpdatedAt: before.updatedAt},
      });
      await recordAuditLog(tx, req, {
        action: 'update employee',
        after: withStoredId(saved),
        before: withStoredId(before),
        entity: 'Employee',
        entityId: id,
      });
      return saved;
    });
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({success: true, data: sanitizeEmployee(result, req.auth)});
  } catch (err) {
    const response = getHttpErrorResponse(err);
    res.status(response.status).json({success: false, error: response.message});
  }
});

router.delete('/employees/:id', requirePermission(PERMISSIONS.EMPLOYEES_MANAGE), async (req, res) => {
  const id = getRouteId(req, res);
  if (id === null) return;

  try {
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'archive-employee', async (tx) => {
      const existing = await tx.employee.findUnique({where: {id}});
      if (!existing) {
        const error = new Error('Employee not found');
        error.status = 404;
        throw error;
      }
      assertRecordVersion(existing, getRequestVersion(req));
      if (existing.status === 'Удален') return existing;

      const existingPayload = existing.payload && typeof existing.payload === 'object'
        ? existing.payload
        : {};
      const saved = await updateWithVersion(tx.employee, {
        id,
        payload: {expectedUpdatedAt: existing.updatedAt},
        data: {
          status: 'Удален',
          siteVisible: false,
          email: null,
          payload: {
            ...existingPayload,
            deletedAt: new Date().toISOString(),
            status: 'Удален',
            originalEmail: existingPayload.originalEmail || existing.email || null,
          },
        },
      });
      await recordAuditLog(tx, req, {
        action: 'archive employee',
        after: withStoredId(saved),
        before: withStoredId(existing),
        entity: 'Employee',
        entityId: id,
      });
      return saved;
    });
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({success: true, data: sanitizeEmployee(result, req.auth)});
  } catch (err) {
    const response = getHttpErrorResponse(err);
    console.error('Delete employee error:', err);
    res.status(response.status).json({ success: false, error: response.message });
  }
});

router.get('/employees', async (req, res) => {
  const canViewAll = hasPermission(req.auth, PERMISSIONS.EMPLOYEES_MANAGE) ||
    hasPermission(req.auth, PERMISSIONS.CALENDAR_VIEW_ALL);
  const canViewSharedCalendar = hasPermission(req.auth, PERMISSIONS.CALENDAR_VIEW_ASSIGNED);
  const ownEmployeeId = Number(req.auth?.employeeId) || null;
  const includeDeleted = req.query.includeDeleted === 'true';
  const statusWhere = includeDeleted
    ? {}
    : {
        OR: [
          { status: null },
          { status: { not: 'Удален' } },
        ],
      };
  const where = canViewAll
    ? statusWhere
    : canViewSharedCalendar && ownEmployeeId
      ? statusWhere
    : ownEmployeeId
      ? {AND: [{id: ownEmployeeId}, statusWhere]}
      : {id: -1};

  try {
    const records = await prisma.employee.findMany({ where, orderBy: { name: 'asc' } });
    const data = records.map((employee) => {
      if (canViewAll || Number(employee.id) === ownEmployeeId) {
        return sanitizeEmployee(employee, req.auth);
      }
      return sanitizeCalendarEmployee(employee);
    });
    res.json({success: true, data});
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ==================== Payroll Record ====================
router.post('/payroll-records', requirePermission(PERMISSIONS.PAYOUTS_MANAGE),
  rejectLegacyFinancialWrite(prisma, {
    action: 'create payroll record',
    entity: 'PayrollRecord',
    sourceOfTruth: 'POST /api/payroll/mark-paid',
  }));

router.put('/payroll-records/:id', requirePermission(PERMISSIONS.PAYOUTS_MANAGE),
  rejectLegacyFinancialWrite(prisma, {
    action: 'update payroll record',
    entity: 'PayrollRecord',
    sourceOfTruth: 'POST /api/payroll/mark-paid',
  }));

router.delete('/payroll-records/:id', requirePermission(PERMISSIONS.PAYOUTS_MANAGE), async (req, res) => {
  const id = getRouteId(req, res);
  if (id === null) return;
  try {
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'delete-payroll-record', async (tx) => {
      const deleted = withStoredId(await deleteWithVersion(tx.payrollRecord, {expectedUpdatedAt: getRequestVersion(req), id}));
      await recordAuditLog(tx, req, {action: 'delete payroll record', after: null, before: deleted, entity: 'PayrollRecord', entityId: id});
      return deleted;
    });
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({success: true, data: result});
  } catch (err) {
    const response = getHttpErrorResponse(err);
    res.status(response.status).json({success: false, error: response.message});
  }
});

router.get('/payroll-records', async (req, res) => {
  try {
    const where = getPayrollRecordScope(req.auth);
    if (!where) {
      return res.status(403).json({ success: false, error: 'Доступ к выплатам запрещён' });
    }

    const records = await prisma.payrollRecord.findMany({
      where,
      orderBy: { paidAt: 'desc' },
    });

    res.json({ success: true, data: records.map(withStoredId) });
  } catch (err) {
    const response = getHttpErrorResponse(err);
    res.status(response.status).json({ success: false, error: response.message });
  }
});

router.get('/payroll/summary', async (req, res) => {
  const canViewAll = hasPermission(req.auth, PERMISSIONS.PAYOUTS_VIEW_ALL);
  const canViewOwn = hasPermission(req.auth, PERMISSIONS.PAYOUTS_VIEW_OWN);

  if (!canViewAll && !canViewOwn) {
    return res.status(403).json({ success: false, error: 'Доступ к сводке зарплат запрещён' });
  }

  const startDate = normalizeDayCloseDate(req.query.dateFrom ?? req.query.startDate);
  const endDate = normalizeDayCloseDate(req.query.dateTo ?? req.query.endDate);
  let employeeId = req.query.employeeId ? Number(req.query.employeeId) : null;

  if (!canViewAll && canViewOwn) {
    const userEmpId = req.auth?.employeeId ? Number(req.auth.employeeId) : null;
    if (!userEmpId || (employeeId !== null && employeeId !== userEmpId)) {
      return res.status(403).json({ success: false, error: 'Доступ запрещён: нельзя просматривать чужую сводку зарплат' });
    }
    employeeId = userEmpId;
  }

  if (!startDate || !endDate) {
    return res.status(400).json({ success: false, error: 'Payroll period is required' });
  }
  if (employeeId !== null && (!Number.isFinite(employeeId) || employeeId <= 0)) {
    return sendValidationError(res, validationError('employeeId is invalid'));
  }

  try {
    const [visits, clientPackages, employees, employeeEarnings] = await prisma.$transaction([
      prisma.visit.findMany(),
      prisma.clientPackage.findMany(),
      prisma.employee.findMany(),
      prisma.employeeEarning.findMany({where:employeeId ? {employeeId} : {}, include:{calendarEntry:{select:{date:true}}}}),
    ], {isolationLevel:'RepeatableRead'});
    const report = buildServerPayrollReport({
      clientPackages,
      employeeId,
      employees,
      employeeEarnings,
      endDate,
      startDate,
      visits,
    });

    res.json({ success: true, data: report });
  } catch (err) {
    const response = getHttpErrorResponse(err);
    console.error('Payroll summary error:', err);
    await recordErrorEvent(prisma, {
      context: {
        employeeId,
        endDate,
        path: req.originalUrl,
        startDate,
      },
      error: err,
      message: err.message,
      source: 'crud',
    });
    res.status(response.status).json({ success: false, error: response.message });
  }
});

router.post('/payroll/mark-paid', requirePermission(PERMISSIONS.PAYOUTS_MANAGE), async (req, res) => {
  const body = req.body ?? {};
  const startDate = normalizeDayCloseDate(body.dateFrom ?? body.startDate);
  const endDate = normalizeDayCloseDate(body.dateTo ?? body.endDate);
  const employeeId = body.employeeId ? Number(body.employeeId) : null;

  if (!startDate || !endDate) {
    return res.status(400).json({ success: false, error: 'Payroll period is required' });
  }
  if (employeeId !== null && (!Number.isFinite(employeeId) || employeeId <= 0)) {
    return sendValidationError(res, validationError('employeeId is invalid'));
  }

  try {
    const {replayed, result} = await executeIdempotentMutation(
      prisma,
      req,
      'mark-payroll-paid',
      async (tx) => {
      const modernEarnings = await tx.employeeEarning.count({where:{
        ...(employeeId ? {employeeId} : {}), amount:{gt:0},
        calendarEntry:{is:{date:{gte:startDate,lte:endDate}}},
      }});
      if (modernEarnings) {
        throw Object.assign(new Error('В этом периоде есть автоматические начисления. Используйте вкладку «Расчёты» сотрудников.'), {status:409});
      }
      const [visits, clientPackages, employees, employeeEarnings] = await Promise.all([
        tx.visit.findMany(),
        tx.clientPackage.findMany(),
        tx.employee.findMany(),
        tx.employeeEarning.findMany({where:employeeId ? {employeeId} : {}, include:{calendarEntry:{select:{date:true}}}}),
      ]);
      const report = buildServerPayrollReport({
        clientPackages,
        employeeId,
        employees,
        employeeEarnings,
        endDate,
        startDate,
        visits,
      });
      const data = buildServerPayrollRecordData({
        employeeId,
        note: body.note,
        report,
      });

      // validate data
      assertNonNegative(data.amount, 'amount');

      const existing = await tx.payrollRecord.findUnique({
        where: { periodKey: data.periodKey },
      });
      assertUpsertRecordVersion(existing, body.expectedUpdatedAt);
      const record = existing
        ? await updateWithVersion(tx.payrollRecord, {id: existing.id, data, payload: {expectedUpdatedAt: body.expectedUpdatedAt}})
        : await tx.payrollRecord.create({ data });
      const storedRecord = withStoredId(record);

      await recordAuditLog(tx, req, {
        action: existing ? 'update payroll record' : 'create payroll record',
        after: storedRecord,
        before: existing ? withStoredId(existing) : null,
        entity: 'PayrollRecord',
        entityId: record.id,
      });

      return storedRecord;
      },
      {runTransaction: runSerializableTransaction},
    );

    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({success: true, data: result});
  } catch (err) {
    const response = getHttpErrorResponse(err);
    console.error('Payroll mark paid error:', err);
    await recordErrorEvent(prisma, {
      context: {
        employeeId,
        endDate,
        path: req.originalUrl,
        startDate,
      },
      error: err,
      message: err.message,
      source: 'crud',
    });
    res.status(response.status).json({ success: false, error: response.message });
  }
});

module.exports = router;
module.exports._private = {prepareEmployeeWrite, sanitizeCalendarEmployee, sanitizeEmployee};
