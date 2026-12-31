const express = require('express');
const {prisma} = require('../services/prismaClient');
const {runSerializableTransaction} = require('../services/serializableTransaction');
const { requirePermission, hasPermission, PERMISSIONS } = require('../middleware/auth');
const { recordAuditLog, recordErrorEvent } = require('../services/loggingService');
const {
  earningAmountSum,
  serializeEmployeeEarning,
  stateConflictError,
} = require('../services/employeeEarningsService');
const { cleanOptionalString, validationError, withStoredId } = require('../utils/crudHelpers');
const { normalizeDayCloseDate } = require('../utils/financeHelpers');
const {getCompensationMode, isOwnerCompensation} = require('../utils/employeeCompensation');
const { getHttpErrorResponse } = require('../utils/httpErrors');
const {earningFields, earningResponse, employeeIdentity, payoutResponse} = require('../utils/employeeFinanceResponse');
const {executeIdempotentMutation} = require('../services/idempotencyService');
const {assertRecordVersion, deleteWithVersion, getExpectedUpdatedAt, getRequestVersion} = require('../domain/optimisticConcurrency');

const router = express.Router();

const getPayoutScope = (req) => {
  if (hasPermission(req.auth, PERMISSIONS.PAYOUTS_VIEW_ALL)) return {all: true, employeeId: null};
  if (hasPermission(req.auth, PERMISSIONS.PAYOUTS_VIEW_OWN)) {
    return {all: false, employeeId: Number(req.auth?.employeeId) || null};
  }
  return {all: false, employeeId: null};
};

const requirePayoutRead = (req, res) => {
  const scope = getPayoutScope(req);
  if (scope.all || scope.employeeId) return scope;
  res.status(403).json({success: false, error: 'Доступ к расчётам запрещён'});
  return null;
};

const normalizeDate = (value) => {
  const normalized = normalizeDayCloseDate(value);
  return String(normalized ?? '').trim();
};

const validateDateRange = (startDate, endDate) => {
  const datePattern = /^\d{4}-\d{2}-\d{2}$/;
  if ((startDate && !datePattern.test(startDate)) || (endDate && !datePattern.test(endDate))) {
    throw validationError('Date range must use YYYY-MM-DD dates');
  }
  if (startDate && endDate && startDate > endDate) {
    throw validationError('startDate must be before or equal to endDate');
  }
};

const visitDate = (earning) => {
  if (earning?.clientPackage) {
    const payload = earning.clientPackage.payload && typeof earning.clientPackage.payload === 'object'
      ? earning.clientPackage.payload
      : {};
    return normalizeDate(earning.clientPackage.purchaseDate ?? payload.purchaseDate);
  }

  if (!earning?.visit && earning?.calendarEntry) return normalizeDate(earning.calendarEntry.date);
  const payload = earning?.visit?.payload && typeof earning.visit.payload === 'object'
    ? earning.visit.payload
    : {};
  if (payload.date) return normalizeDate(payload.date);
  if (!earning?.visit?.scheduledAt) return '';
  const date = new Date(earning.visit.scheduledAt);
  if (Number.isNaN(date.getTime())) return '';
  return [
    String(date.getFullYear()).padStart(4, '0'),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');
};

const earningPayoutDate = (earning) => {
  const rawDate = earning?.payout?.paidAt || earning?.payout?.createdAt;
  if (!rawDate) return '';
  const date = new Date(rawDate);
  if (Number.isNaN(date.getTime())) return '';
  return [
    String(date.getFullYear()).padStart(4, '0'),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');
};

const dateInPeriod = (date, startDate, endDate) =>
  (!startDate && !endDate) || Boolean(date && (!startDate || date >= startDate) && (!endDate || date <= endDate));

const isInPeriod = (earning, startDate, endDate) => dateInPeriod(visitDate(earning), startDate, endDate);
const isPaidInPeriod = (earning, startDate, endDate) =>
  isActivePaidEarning(earning) && dateInPeriod(earningPayoutDate(earning) || visitDate(earning), startDate, endDate);

const isActivePaidEarning = (earning) =>
  Boolean(earning?.payoutId) && earning?.payout?.status !== 'CANCELLED';

const hasPositiveEarning = (earning) => Number(earning?.amount) > 0;

const parseEarningIds = (value) => {
  if (!Array.isArray(value)) {
    throw validationError('earningIds must be an array');
  }
  if (value.length === 0) {
    throw validationError('Select at least one earning');
  }

  const parsed = value.map(Number);
  if (parsed.some((id) => !Number.isInteger(id) || id <= 0)) {
    throw validationError('earningIds must contain positive integers');
  }

  if (new Set(parsed).size !== parsed.length) {
    throw validationError('earningIds must not contain duplicates');
  }

  return parsed;
};

const parseRecordVersions = (value, fieldName) => {
  if (!Array.isArray(value) || value.length === 0) {
    throw validationError(`${fieldName} must be a non-empty array`);
  }

  const parsed = value.map((item) => ({
    id: Number(item?.id),
    updatedAt: getExpectedUpdatedAt({expectedUpdatedAt: item?.updatedAt}),
  }));
  if (parsed.some((item) => !Number.isInteger(item.id) || item.id <= 0 || !item.updatedAt)) {
    throw validationError(`Each record in ${fieldName} requires a valid id and updatedAt`);
  }
  if (new Set(parsed.map((item) => item.id)).size !== parsed.length) {
    throw validationError(`${fieldName} must not contain duplicate ids`);
  }
  return parsed;
};

const buildEmployeeEarningsSummaryRows = ({ employees = [], earnings = [], endDate = '', startDate = '' }) =>
  employees
    .map((employee) => {
      const employeeEarnings = earnings.filter((earning) => earning.employeeId === employee.id && hasPositiveEarning(earning));
      const periodEarnings = employeeEarnings.filter((earning) =>
        isInPeriod(earning, startDate, endDate),
      );
      const paidPeriodEarnings = employeeEarnings.filter((earning) => isPaidInPeriod(earning, startDate, endDate));
      const unpaidAllTime = employeeEarnings.filter((earning) => !isActivePaidEarning(earning));

      return {
        employee: employeeIdentity(employee),
        employeeId: employee.id,
        employeeName: employee.name,
        compensationMode: getCompensationMode(employee),
        earned: String(earningAmountSum(periodEarnings)),
        paid: String(earningAmountSum(paidPeriodEarnings)),
        unpaid: String(earningAmountSum(unpaidAllTime)),
        unpaidCount: unpaidAllTime.length,
        visitsCount: periodEarnings.length,
        paidCount: paidPeriodEarnings.length,
      };
    })
    .filter((row) => row.visitsCount > 0 || row.unpaidCount > 0 || row.paidCount > 0)
    .sort((left, right) => Number(right.unpaid) - Number(left.unpaid));

const serializePayout = (payout) => ({
  ...withStoredId(payout),
  amount: String(payout.amount),
  employee: payout.employee ? withStoredId(payout.employee) : undefined,
  earnings:
    Array.isArray(payout.earnings) && payout.earnings.length > 0
      ? payout.earnings.map(serializeEmployeeEarning)
      : Array.isArray(payout.payload?.earningsSnapshot)
        ? payout.payload.earningsSnapshot
        : undefined,
});

const employeeIdentitySelect = {id: true, name: true};
const employeeCompensationSelect = {...employeeIdentitySelect, payrollSettings: true};
const nameSelect = {name: true};
const earningInclude = {
  employee: {select: employeeIdentitySelect},
  payout: true,
  calendarEntry: {select: {date: true, time: true, payload: true}},
  clientPackage: {
    select: {
      client: {select: nameSelect},
      clientName: true,
      package: {select: nameSelect},
      packageName: true,
      payload: true,
      price: true,
      purchaseDate: true,
    },
  },
  visit: {
    select: {
      client: {select: nameSelect},
      payload: true,
      scheduledAt: true,
      service: {select: nameSelect},
    },
  },
};

router.get('/employee-earnings/summary', async (req, res) => {
  const scope = requirePayoutRead(req, res);
  if (!scope) return;
  const startDate = normalizeDate(req.query.startDate);
  const endDate = normalizeDate(req.query.endDate);

  try {
    validateDateRange(startDate, endDate);
    const [employees, earnings] = await Promise.all([
      prisma.employee.findMany({
        where: scope.all ? {} : {id: scope.employeeId},
        orderBy: { name: 'asc' },
        select: employeeCompensationSelect,
      }),
      prisma.employeeEarning.findMany({
        where: scope.all ? {} : {employeeId: scope.employeeId},
        include: earningInclude,
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    const rows = buildEmployeeEarningsSummaryRows({ employees, earnings, endDate, startDate });

    res.json({
      success: true,
      data: {
        endDate: endDate || null,
        rows,
        startDate: startDate || null,
      },
    });
  } catch (err) {
    const response = getHttpErrorResponse(err);
    console.error('Employee earnings summary error:', err);
    res.status(response.status).json({ success: false, error: response.message });
  }
});

router.get('/employee-earnings/employees/:employeeId', async (req, res) => {
  const scope = requirePayoutRead(req, res);
  if (!scope) return;
  const employeeId = Number(req.params.employeeId);
  const startDate = normalizeDate(req.query.startDate);
  const endDate = normalizeDate(req.query.endDate);

  if (!Number.isInteger(employeeId) || employeeId <= 0) {
    return res.status(422).json({ success: false, error: 'employeeId is invalid' });
  }
  if (!scope.all && employeeId !== scope.employeeId) {
    return res.status(403).json({success: false, error: 'Можно просматривать только собственный расчёт'});
  }

  try {
    validateDateRange(startDate, endDate);
    const [employee, earnings] = await Promise.all([
      prisma.employee.findUnique({where: {id: employeeId}, select: employeeCompensationSelect}),
      prisma.employeeEarning.findMany({
        where: { employeeId },
        include: earningInclude,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
    ]);

    if (!employee) {
      return res.status(404).json({ success: false, error: 'Employee not found' });
    }

    const payableEarnings = earnings.filter(hasPositiveEarning);
    const visibleEarnings = payableEarnings.filter(
      (earning) => !isActivePaidEarning(earning) || isPaidInPeriod(earning, startDate, endDate),
    );

    res.json({
      success: true,
      data: {
        employee: employeeIdentity(employee),
        compensationMode: getCompensationMode(employee),
        earnings: visibleEarnings.map((earning) => earningResponse(earning, req.auth)),
        totals: {
          earned: String(earningAmountSum(payableEarnings.filter((earning) => isInPeriod(earning, startDate, endDate)))),
          paid: String(earningAmountSum(payableEarnings.filter((earning) => isPaidInPeriod(earning, startDate, endDate)))),
          unpaid: String(earningAmountSum(payableEarnings.filter((earning) => !isActivePaidEarning(earning)))),
          unpaidCount: payableEarnings.filter((earning) => !isActivePaidEarning(earning)).length,
        },
      },
    });
  } catch (err) {
    const response = getHttpErrorResponse(err);
    console.error('Employee earnings detail error:', err);
    res.status(response.status).json({ success: false, error: response.message });
  }
});

router.post('/employee-payouts', requirePermission(PERMISSIONS.PAYOUTS_MANAGE), async (req, res) => {
  const employeeId = Number(req.body?.employeeId);
  let earningIds;
  let earningVersions;

  if (!Number.isInteger(employeeId) || employeeId <= 0) {
    return res.status(422).json({ success: false, error: 'employeeId is invalid' });
  }
  try {
    if (req.body?.earnings === undefined) {
      earningIds = parseEarningIds(req.body?.earningIds);
    } else {
      earningVersions = parseRecordVersions(req.body.earnings, 'earnings');
      earningIds = earningVersions.map(({id}) => id);
    }
  } catch (err) {
    return res.status(422).json({ success: false, error: err.message });
  }

  try {
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'create-employee-payout', async (tx) => {
      const employee = await tx.employee.findUnique({ where: { id: employeeId } });
      if (!employee) {
        const error = new Error('Employee not found');
        error.status = 404;
        throw error;
      }
      if (isOwnerCompensation(employee)) {
        throw validationError('Для владельца зарплатные выплаты отключены. Исторические начисления требуют сверки.');
      }
      const earnings = await tx.employeeEarning.findMany({
        where: { id: { in: earningIds } },
        include: earningInclude,
      });

      if (earnings.length !== earningIds.length) {
        throw validationError('Some earnings were not found');
      }
      if (earnings.some((earning) => earning.employeeId !== employeeId)) {
        throw validationError('Some earnings belong to another employee');
      }
      if (earnings.some((earning) => earning.payoutId)) {
        throw stateConflictError('Some earnings are already paid');
      }
      if (earnings.some((earning) => !hasPositiveEarning(earning))) {
        throw validationError('Only positive earnings can be included in a payout');
      }

      if (earningVersions) {
        const expectedById = new Map(earningVersions.map(({id, updatedAt}) => [id, updatedAt]));
        earnings.forEach((earning) => assertRecordVersion(earning, expectedById.get(earning.id)));
      }

      const amount = earningAmountSum(earnings);
      const payout = await tx.employeePayout.create({
        data: {
          amount,
          employeeId,
          note: cleanOptionalString(req.body?.note),
          payload: {
            earningIds,
            earningsSnapshot: earnings.map((earning) => earningFields(earning, {canSeeClientName: true})),
            requestedAmountIgnored: req.body?.amount ?? null,
          },
        },
      });
      const updated = await tx.employeeEarning.updateMany({
        where: {
          employeeId,
          OR: earnings.map(({id, updatedAt}) => ({id, updatedAt})),
          payoutId: null,
        },
        data: { payoutId: payout.id },
      });

      if (updated.count !== earningIds.length) {
        throw stateConflictError('Some earnings changed during payment. Refresh and try again.');
      }

      const savedPayout = await tx.employeePayout.findUnique({
        where: { id: payout.id },
        include: {
          employee: {select: employeeIdentitySelect},
          earnings: { include: earningInclude },
        },
      });

      await recordAuditLog(tx, req, {
        action: 'create employee payout',
        after: serializePayout(savedPayout),
        before: null,
        entity: 'EmployeePayout',
        entityId: payout.id,
      });

      return serializePayout(savedPayout);
    });

    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({ success: true, data: payoutResponse(result, req.auth) });
  } catch (err) {
    const response = getHttpErrorResponse(err);
    console.error('Create employee payout error:', err);
    await recordErrorEvent(prisma, {
      context: { path: req.originalUrl },
      error: err,
      message: err.message,
      source: 'crud',
    });
    res.status(response.status).json({ success: false, error: response.message });
  }
});

router.get('/employee-payouts', async (req, res) => {
  const scope = requirePayoutRead(req, res);
  if (!scope) return;
  try {
    const payouts = await prisma.employeePayout.findMany({
      where: scope.all ? {} : {employeeId: scope.employeeId},
      include: {
        employee: {select: employeeIdentitySelect},
        earnings: true,
      },
      orderBy: [{ paidAt: 'desc' }, { id: 'desc' }],
    });
    res.json({ success: true, data: payouts.map((payout) => payoutResponse(payout, req.auth)) });
  } catch (err) {
    const response = getHttpErrorResponse(err);
    console.error('Employee payouts list error:', err);
    res.status(response.status).json({ success: false, error: response.message });
  }
});

router.get('/employee-payouts/:id', async (req, res) => {
  const scope = requirePayoutRead(req, res);
  if (!scope) return;
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(422).json({ success: false, error: 'id is invalid' });
  }

  try {
    const payout = await prisma.employeePayout.findUnique({
      where: { id },
      include: {
        employee: {select: employeeIdentitySelect},
        earnings: { include: earningInclude },
      },
    });
    if (!payout) {
      return res.status(404).json({ success: false, error: 'Payout not found' });
    }
    if (!scope.all && Number(payout.employeeId) !== scope.employeeId) {
      return res.status(403).json({success: false, error: 'Можно просматривать только собственные выплаты'});
    }
    res.json({ success: true, data: payoutResponse(payout, req.auth) });
  } catch (err) {
    const response = getHttpErrorResponse(err);
    console.error('Employee payout detail error:', err);
    res.status(response.status).json({ success: false, error: response.message });
  }
});

router.post('/employee-payouts/:id/cancel', requirePermission(PERMISSIONS.PAYOUTS_MANAGE), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(422).json({ success: false, error: 'id is invalid' });
  }

  try {
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'cancel-employee-payout', async (tx) => {
      const payout = await tx.employeePayout.findUnique({
        where: { id },
        include: {
          employee: {select: employeeIdentitySelect},
          earnings: { include: earningInclude },
        },
      });

      if (!payout) {
        const error = new Error('Payout not found');
        error.status = 404;
        throw error;
      }
      const expectedUpdatedAt = getRequestVersion(req);
      assertRecordVersion(payout, expectedUpdatedAt);
      if (payout.status === 'CANCELLED') {
        return serializePayout(payout);
      }

      const cancelled = await tx.employeePayout.updateMany({
        where: {id, updatedAt: payout.updatedAt},
        data: {
          cancellationNote: cleanOptionalString(req.body?.note),
          cancelledAt: new Date(),
          status: 'CANCELLED',
        },
      });
      if (cancelled.count !== 1) {
        throw stateConflictError('Payout changed during cancellation. Refresh and try again.');
      }
      await tx.employeeEarning.updateMany({
        where: { payoutId: id },
        data: { payoutId: null },
      });
      const saved = await tx.employeePayout.findUnique({
        where: { id },
        include: {
          employee: {select: employeeIdentitySelect},
          earnings: { include: earningInclude },
        },
      });

      await recordAuditLog(tx, req, {
        action: 'cancel employee payout',
        after: serializePayout(saved),
        before: serializePayout(payout),
        entity: 'EmployeePayout',
        entityId: id,
      });

      return serializePayout(saved);
    }, {runTransaction: runSerializableTransaction});

    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({ success: true, data: payoutResponse(result, req.auth) });
  } catch (err) {
    const response = getHttpErrorResponse(err);
    console.error('Cancel employee payout error:', err);
    await recordErrorEvent(prisma, {
      context: { path: req.originalUrl, payoutId: id },
      error: err,
      message: err.message,
      source: 'crud',
    });
    res.status(response.status).json({ success: false, error: response.message });
  }
});

router.delete('/employee-payouts/:id', requirePermission(PERMISSIONS.PAYOUTS_MANAGE), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(422).json({ success: false, error: 'id is invalid' });
  }

  try {
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'delete-employee-payout', async (tx) => {
      const payout = await tx.employeePayout.findUnique({
        where: { id },
        include: {
          employee: {select: employeeIdentitySelect},
          earnings: { include: earningInclude },
        },
      });

      if (!payout) {
        const error = new Error('Payout not found');
        error.status = 404;
        throw error;
      }
      assertRecordVersion(payout, getRequestVersion(req));

      await tx.employeeEarning.updateMany({
        where: { payoutId: id },
        data: { payoutId: null },
      });
      await deleteWithVersion(tx.employeePayout, {id, expectedUpdatedAt: payout.updatedAt});

      await recordAuditLog(tx, req, {
        action: 'delete employee payout',
        after: null,
        before: serializePayout(payout),
        entity: 'EmployeePayout',
        entityId: id,
      });

      return serializePayout(payout);
    }, {runTransaction: runSerializableTransaction});

    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({ success: true, data: payoutResponse(result, req.auth) });
  } catch (err) {
    const response = getHttpErrorResponse(err);
    console.error('Delete employee payout error:', err);
    await recordErrorEvent(prisma, {
      context: { path: req.originalUrl, payoutId: id },
      error: err,
      message: err.message,
      source: 'crud',
    });
    res.status(response.status).json({ success: false, error: response.message });
  }
});

router.post('/employee-payouts/delete-batch', requirePermission(PERMISSIONS.PAYOUTS_MANAGE), async (req, res) => {
  let payoutVersions;
  try {
    payoutVersions = parseRecordVersions(req.body?.payouts, 'payouts');
  } catch (err) {
    return res.status(422).json({success: false, error: err.message});
  }

  try {
    const {replayed, result} = await executeIdempotentMutation(
      prisma,
      req,
      'delete-employee-payouts-batch',
      async (tx) => {
        const ids = payoutVersions.map((item) => item.id);
        const payouts = await tx.employeePayout.findMany({
          where: {id: {in: ids}},
          include: {
            employee: {select: employeeIdentitySelect},
            earnings: {include: earningInclude},
          },
        });
        if (payouts.length !== ids.length) {
          throw stateConflictError('Some payouts no longer exist. Refresh and try again.');
        }

        const expectedById = new Map(payoutVersions.map((item) => [item.id, item.updatedAt]));
        payouts.forEach((payout) => assertRecordVersion(payout, expectedById.get(payout.id)));

        await tx.employeeEarning.updateMany({
          where: {payoutId: {in: ids}},
          data: {payoutId: null},
        });
        const deleted = await tx.employeePayout.deleteMany({
          where: {
            OR: payoutVersions.map(({id, updatedAt}) => ({id, updatedAt})),
          },
        });
        if (deleted.count !== ids.length) {
          throw stateConflictError('Some payouts changed during deletion. Refresh and try again.');
        }

        for (const payout of payouts) {
          await recordAuditLog(tx, req, {
            action: 'delete employee payout',
            after: null,
            before: serializePayout(payout),
            entity: 'EmployeePayout',
            entityId: payout.id,
          });
        }
        return payouts.map(serializePayout);
      },
      {runTransaction: runSerializableTransaction},
    );

    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({success: true, data: result.map((payout) => payoutResponse(payout, req.auth))});
  } catch (err) {
    const response = getHttpErrorResponse(err);
    console.error('Delete employee payouts batch error:', err);
    await recordErrorEvent(prisma, {
      context: {path: req.originalUrl},
      error: err,
      message: err.message,
      source: 'crud',
    });
    res.status(response.status).json({success: false, error: response.message});
  }
});

module.exports = router;
module.exports._private = {
  buildEmployeeEarningsSummaryRows,
  isActivePaidEarning,
  isInPeriod,
  parseEarningIds,
  parseRecordVersions,
  validateDateRange,
};
