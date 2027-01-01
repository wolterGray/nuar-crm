const {assertNoForgedProductSale} = require('../domain/inventory');
const {assertStandaloneVisitMutation} = require('../utils/visitCalendarConsistency');
const {assertCashOperationAccess} = require('../utils/cashOperationAccess');
const {scopeVisitEarnings} = require('../utils/employeeFinanceResponse');
const {protectVisitContacts, visitResponse} = require('../utils/visitResponse');
const {preserveStandbyCompensation,validateStandbyTerms}=require('../utils/standbyCompensationAccess');
const {getPayrollRecordScope} = require('../utils/payrollRecordScope');
const express = require('express');
const router = express.Router();
const {prisma} = require('../services/prismaClient');
const {runSerializableTransaction} = require('../services/serializableTransaction');
const {
  assertAssetClient,
  assertNoActiveAssetUsage,
  getClientReference,
  shouldUpdateVisitAssetDebits,
  resolveClientReferenceId,
  syncVisitPaymentClient,
  assertNoAssetPayment,
  isCertificateCompletePayment,
  isPackageCompletePayment,
} = require('../services/visitAssetPayments');
const {
  assertCertificateSaleDaysOpen,
  assertVisitIsNotCertificateSale,
  buildCertificateSaleVisit,
  certificateSaleTerms,
  getLinkedCertificateSale,
} = require('../services/certificateSale');
const {assertPackageSaleShiftOpen, assertPaymentDaysOpen, assertVisitShiftOpen} = require('../services/closedShiftPayments');
const {assertAssetRedeemable, assertAssetSaleDates, assertPackageSaleAmounts, assertCertificateCoverage, resolveRestoredPackageStatus, resolveRestoredCertificateStatus} = require('../services/assetAvailability');
const {assertCashInputs, assertDayCloseReady, assertDayCloseJournalCurrent, getDayCloseJournalToken, isValidShiftDate, loadDayCloseControl} = require('../services/dayCloseControl');
const { requirePermission, hasPermission, PERMISSIONS } = require('../middleware/auth');
const { maskEmail, maskPhoneNumber } = require('../constants/permissions');
const { recordAuditLog, recordErrorEvent } = require('../services/loggingService');
const { executeIdempotentMutation } = require('../services/idempotencyService');
const {
  EARNING_SOURCE_PACKAGE_SALE,
  EARNING_SOURCE_VISIT,
  VISIT_WITH_EARNING_INCLUDE,
  assertVisitCanBeRemoved,
  removeUnpaidEmployeeEarningForClientPackage,
  removeUnpaidEmployeeEarningForVisit,
  serializeVisitWithEarning,
  syncEmployeeEarningForClientPackageSale,
  syncEmployeeEarningForCompletedVisit,
} = require('../services/employeeEarningsService');
const { getHttpErrorResponse } = require('../utils/httpErrors');
const {
  respond,
  cleanOptionalString,
  getRouteId,
  withStoredId,
  validationError,
  sendValidationError,
  assertNonNegative,
  rejectLegacyFinancialWrite,
} = require('../utils/crudHelpers');
const {
  normalizeDayCloseDate,
  isSameDayCloseDate,
  getVisitPayloadForDayClose,
  getPackagePayloadForDayClose,
  buildServerDayCloseJournal,
  buildServerDayCloseRecordData,
  buildServerDayCloseAdjustment,
  objectPayload,
} = require('../utils/financeHelpers');
const {
  normalizeCertificateStatus,
  normalizeClientPackageStatus,
  resolveCertificateStatus,
  resolveClientPackageStatus,
} = require('../domain/financialAssetLifecycle');
const {
  assertRecordVersion,
  assertUpsertRecordVersion,
  deleteWithVersion,
  getRequestVersion,
  parseRecordVersion,
  updateWithVersion,
} = require('../domain/optimisticConcurrency');

const {
  getScopedClientIds,
  assertAssignedVisitPayload,
  resolveScopedEmployee,
} = require('../utils/employeeScope');

const validateVisitPayload = (payload) => {
  assertNoForgedProductSale(payload);
  assertNonNegative(payload?.amount, 'amount');
  assertNonNegative(payload?.paidAmount, 'paidAmount');
  assertNonNegative(payload?.discount, 'discount');
  assertNonNegative(payload?.debt, 'debt');
  assertNonNegative(payload?.tip, 'tip');
  assertNonNegative(payload?.extra, 'extra');
  assertNonNegative(payload?.certificateAmountUsed, 'certificateAmountUsed');
  if (payload?.cashDrawerExpense === true && (
    payload.recordType !== 'operation' ||
    !/расход|expense/i.test(String(payload.service ?? '')) ||
    payload.payment !== 'Наличные'
  )) {
    throw validationError('Расход из кассы возможен только для операции расхода наличными');
  }
};

const toDateTime = (date, time) => {
  if (!date) return null;
  const value = new Date(`${date}T${time || '00:00'}:00`);
  return Number.isNaN(value.getTime()) ? null : value;
};

const buildVisitData = ({
  calendarEntryId: _calendarEntryId,
  expectedUpdatedAt: _expectedUpdatedAt,
  updatedAt: _updatedAt,
  ...payload
}) => ({
  clientId: payload?.clientId ? Number(payload.clientId) : null,
  serviceId: payload?.serviceId ? Number(payload.serviceId) : null,
  employeeId: payload?.employeeId ? Number(payload.employeeId) : null,
  scheduledAt: toDateTime(payload?.inputDate || payload?.date, payload?.time),
  notes: cleanOptionalString(payload?.note),
  recordType: cleanOptionalString(payload?.recordType),
  payload,
});

// ----- Apply and restore package/certificate ledger helpers -----
const getVisitPackageInfo = (visit) => {
  const payload = objectPayload(visit?.payload);
  return {
    clientPackageId: Number(visit?.packageUsageId ?? payload.packageUsageId),
    sessionsUsed: Number(visit?.packageSessionsUsed ?? payload.packageSessionsUsed) || 0,
  };
};

const getVisitCertificateInfo = (visit) => {
  const payload = objectPayload(visit?.payload);
  return {
    amount: Number(visit?.certificateAmountUsed ?? payload.certificateAmountUsed) || 0,
    certificateId: Number(visit?.certificateUsageId ?? payload.certificateUsageId),
  };
};

const restoreClientPackageUsage = async (tx, req, visit, usage) => {
  const info = usage
    ? { clientPackageId: usage.clientPackageId, sessionsUsed: Number(usage.sessionsUsed) || 1 }
    : getVisitPackageInfo(visit);

  if (!Number.isFinite(info.clientPackageId) || info.clientPackageId <= 0) {
    throw validationError('Client package usage is missing');
  }

  const packageBefore = await tx.clientPackage.findUnique({
    where: { id: info.clientPackageId },
  });

  if (!packageBefore) {
    throw validationError('Client package not found');
  }

  const packagePayload = objectPayload(packageBefore.payload);
  const sessionsUsed = Math.max(1, Number(info.sessionsUsed) || 1);
  const currentRemaining = Number(packageBefore.remainingVisits) || 0;
  const totalVisits = Number(packageBefore.totalVisits) || Number(packagePayload.totalVisits) || 0;
  const nextRemaining =
    totalVisits > 0 ? Math.min(totalVisits, currentRemaining + sessionsUsed) : currentRemaining + sessionsUsed;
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
    where: { id: info.clientPackageId },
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
  const restoredUsage = usage
    ? await tx.clientPackageUsage.update({
        where: { id: usage.id },
        data: { revertedAt: new Date() },
      })
    : null;

  await recordAuditLog(tx, req, {
    action: 'restore package',
    after: {
      clientPackage: withStoredId(restoredPackage),
      clientPackageUsage: restoredUsage ? withStoredId(restoredUsage) : null,
    },
    before: withStoredId(packageBefore),
    entity: 'ClientPackage',
    entityId: restoredPackage.id,
  });

  return { clientPackage: restoredPackage, clientPackageUsage: restoredUsage };
};

const restoreCertificateUsage = async (tx, req, visit, usage) => {
  const info = usage
    ? { amount: Number(usage.amount) || 0, certificateId: usage.certificateId }
    : getVisitCertificateInfo(visit);

  if (!Number.isFinite(info.certificateId) || info.certificateId <= 0) {
    throw validationError('Certificate usage is missing');
  }

  const certificateBefore = await tx.certificate.findUnique({
    where: { id: info.certificateId },
  });

  if (!certificateBefore) {
    throw validationError('Certificate not found');
  }

  const certificatePayload = objectPayload(certificateBefore.payload);
  const amount = Number(info.amount) || 0;
  const currentBalance = Number(certificateBefore.remainingBalance) || 0;
  const nominal = Number(certificateBefore.nominal) || Number(certificatePayload.nominal) || 0;
  const nextBalance = nominal > 0
    ? Math.min(nominal, currentBalance + amount)
    : currentBalance + amount;
  const nextStatus = resolveRestoredCertificateStatus(certificateBefore, nextBalance, nominal);
  const nextUsedDate = nextBalance <= 0 ? certificateBefore.usedDate : '';
  const restoredCertificate = await tx.certificate.update({
    where: { id: info.certificateId },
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
  const restoredUsage = usage
    ? await tx.certificateUsage.update({
        where: { id: usage.id },
        data: { revertedAt: new Date() },
      })
    : null;

  await recordAuditLog(tx, req, {
    action: 'restore certificate',
    after: {
      certificate: withStoredId(restoredCertificate),
      certificateUsage: restoredUsage ? withStoredId(restoredUsage) : null,
    },
    before: withStoredId(certificateBefore),
    entity: 'Certificate',
    entityId: restoredCertificate.id,
  });

  return { certificate: restoredCertificate, certificateUsage: restoredUsage };
};

const applyClientPackageUsage = async (tx, req, visitId, visitPayload, reason) => {
  const clientPackageId = Number(visitPayload.packageUsageId);
  const sessionsUsed = Number(visitPayload.packageSessionsUsed) || 1;

  if (!Number.isFinite(clientPackageId) || clientPackageId <= 0) {
    throw validationError('packageUsageId is required for package payment');
  }

  if (!Number.isInteger(sessionsUsed) || sessionsUsed <= 0) {
    throw validationError('packageSessionsUsed must be a positive integer');
  }

  const existingUsage = await tx.clientPackageUsage.findUnique({
    where: {
      clientPackageId_visitId: {
        clientPackageId,
        visitId,
      },
    },
  });
  const clientPackageBefore = await tx.clientPackage.findUnique({
    where: { id: clientPackageId },
  });

  if (!clientPackageBefore) {
    throw validationError('Client package not found');
  }

  await assertAssetClient(tx, visitPayload, clientPackageBefore, 'package');

  if (existingUsage && !existingUsage.revertedAt) {
    const activeSessionsUsed = Number(existingUsage.sessionsUsed) || 1;

    if (activeSessionsUsed !== sessionsUsed) {
      throw validationError('Active package usage already exists with different sessions count');
    }

    return { clientPackage: clientPackageBefore, clientPackageUsage: existingUsage };
  }

  assertAssetRedeemable(clientPackageBefore, 'package', visitPayload);
  const packagePayload = objectPayload(clientPackageBefore.payload);
  const currentRemaining = Number(clientPackageBefore.remainingVisits) || 0;

  if (currentRemaining < sessionsUsed) {
    throw validationError('Client package does not have enough remaining visits');
  }

  const nextRemaining = currentRemaining - sessionsUsed;
  const nextStatus = resolveClientPackageStatus(
    nextRemaining,
    packagePayload.status ?? clientPackageBefore.status,
  );
  const writeOffHistory = Array.isArray(clientPackageBefore.writeOffHistory)
    ? clientPackageBefore.writeOffHistory
    : Array.isArray(packagePayload.writeOffHistory)
      ? packagePayload.writeOffHistory
      : [];
  const nextWriteOffHistory = [
    ...writeOffHistory.filter((item) => String(item?.visitId ?? '') !== String(visitId)),
    {
      sessionsUsed,
      usedAt: new Date().toISOString(),
      visitId,
    },
  ];
  const updated = await tx.clientPackage.updateMany({
    where: {
      id: clientPackageId,
      remainingVisits: { gte: sessionsUsed },
    },
    data: {
      remainingVisits: { decrement: sessionsUsed },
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

  if (updated.count !== 1) {
    throw validationError('Client package does not have enough remaining visits');
  }

  const clientPackageUsage = existingUsage
    ? await tx.clientPackageUsage.update({
        where: { id: existingUsage.id },
        data: {
          payload: { reason },
          revertedAt: null,
          sessionsUsed,
        },
      })
    : await tx.clientPackageUsage.create({
        data: {
          clientPackageId,
          payload: { reason },
          sessionsUsed,
          visitId,
        },
      });
  const clientPackage = await tx.clientPackage.findUnique({
    where: { id: clientPackageId },
  });

  await recordAuditLog(tx, req, {
    action: 'use package',
    after: {
      clientPackage: clientPackage ? withStoredId(clientPackage) : null,
      clientPackageUsage: withStoredId(clientPackageUsage),
    },
    before: withStoredId(clientPackageBefore),
    entity: 'ClientPackage',
    entityId: clientPackageId,
  });

  return { clientPackage, clientPackageUsage };
};

const applyCertificateUsage = async (tx, req, visitId, visitPayload, reason) => {
  const certificateId = Number(visitPayload.certificateUsageId);
  const amount = Number(visitPayload.certificateAmountUsed) || 0;

  if (!Number.isFinite(certificateId) || certificateId <= 0) {
    throw validationError('certificateUsageId is required for certificate payment');
  }

  if (!(amount > 0)) {
    throw validationError('certificateAmountUsed must be greater than 0');
  }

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
  // A replay of an already applied debit must not reduce the balance again.
  if (existingUsage && !existingUsage.revertedAt) {
    if (Math.round(Number(existingUsage.amount) * 100) !== Math.round(amount * 100)) {
      throw validationError('Active certificate usage already exists with different amount');
    }
    return {certificate: certificateBefore, certificateUsage: existingUsage};
  }
  assertAssetRedeemable(certificateBefore, 'certificate', visitPayload);
  assertCertificateCoverage(visitPayload, amount);

  const certificatePayload = objectPayload(certificateBefore.payload);
  const currentBalance = Number(certificateBefore.remainingBalance) || 0;

  if (currentBalance < amount) {
    throw validationError('Certificate does not have enough remaining balance');
  }

  const nextBalance = currentBalance - amount;
  const nominal = Number(certificateBefore.nominal) || Number(certificatePayload.nominal) || 0;
  const nextStatus = resolveCertificateStatus(
    nextBalance,
    nominal,
    certificatePayload.status ?? certificateBefore.status,
  );
  const nextUsedDate = nextBalance <= 0 ? visitPayload.date || certificateBefore.usedDate : certificateBefore.usedDate;
  const updated = await tx.certificate.updateMany({
    where: {
      id: certificateId,
      remainingBalance: { gte: amount },
    },
    data: {
      remainingBalance: { decrement: amount },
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

  const certificateUsage = existingUsage
    ? await tx.certificateUsage.update({
        where: { id: existingUsage.id },
        data: {
          amount,
          payload: { reason },
          revertedAt: null,
        },
      })
    : await tx.certificateUsage.create({
        data: {
          amount,
          certificateId,
          payload: { reason },
          visitId,
        },
      });
  const certificate = await tx.certificate.findUnique({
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

  return { certificate, certificateUsage };
};

const buildJournalFinancialResponse = ({
  certificate = null,
  certificateUsage = null,
  clientPackage = null,
  clientPackageUsage = null,
  restoredCertificates = [],
  restoredCertificateUsages = [],
  restoredClientPackages = [],
  restoredPackageUsages = [],
  visit,
}) => ({
  certificate: certificate ? withStoredId(certificate) : null,
  certificateUsage: certificateUsage ? withStoredId(certificateUsage) : null,
  clientPackage: clientPackage ? withStoredId(clientPackage) : null,
  clientPackageUsage: clientPackageUsage ? withStoredId(clientPackageUsage) : null,
  restoredCertificates: restoredCertificates.map(withStoredId),
  restoredCertificateUsages: restoredCertificateUsages.filter(Boolean).map(withStoredId),
  restoredClientPackages: restoredClientPackages.map(withStoredId),
  restoredPackageUsages: restoredPackageUsages.filter(Boolean).map(withStoredId),
  visit: serializeVisitWithEarning(visit),
});

// ----- Data builder and validator functions -----
const stripPackageEarningFields = (payload) => {
  const clean = {...objectPayload(payload)};
  delete clean.recordedEmployeePayout;
  delete clean.employeeEarning;
  delete clean.employeeEarnings;
  if (clean.payload && typeof clean.payload === 'object') {
    clean.payload = {...clean.payload};
    delete clean.payload.recordedEmployeePayout;
    delete clean.payload.employeeEarning;
    delete clean.payload.employeeEarnings;
  }
  return clean;
};

const buildClientPackageData = (payload) => {
  const status = normalizeClientPackageStatus(payload?.status, 'Активен');
  return {
    clientId: payload?.clientId ? Number(payload.clientId) : null,
    packageId: payload?.packageId ? Number(payload.packageId) : null,
    employeeId: payload?.employeeId ? Number(payload.employeeId) : null,
    clientName: cleanOptionalString(payload?.client ?? payload?.clientName),
    packageName: cleanOptionalString(payload?.packageName ?? payload?.name),
    service: cleanOptionalString(payload?.service),
    totalVisits:
      payload?.totalVisits !== undefined && payload?.totalVisits !== null
        ? Number(payload.totalVisits) || 0
        : null,
    remainingVisits:
      payload?.remainingVisits !== undefined && payload?.remainingVisits !== null
        ? Number(payload.remainingVisits) || 0
        : null,
    price:
      payload?.price !== undefined && payload?.price !== null
        ? Number(payload.price) || 0
        : null,
    purchaseDate: cleanOptionalString(payload?.purchaseDate),
    expiryDate: cleanOptionalString(payload?.expiryDate),
    payment: cleanOptionalString(payload?.payment),
    status,
    writeOffHistory: Array.isArray(payload?.writeOffHistory) ? payload.writeOffHistory : [],
    payload: {...stripPackageEarningFields(payload), status},
  };
};

const buildCertificateData = (payload) => {
  const status = normalizeCertificateStatus(payload?.status, 'Активен');
  return {
    code: String(payload?.code ?? '').trim(),
    clientId: payload?.clientId ? Number(payload.clientId) : null,
    recipientId: payload?.recipientId ? Number(payload.recipientId) : null,
    employeeId: payload?.employeeId ? Number(payload.employeeId) : null,
    saleVisitId: payload?.saleVisitId ? Number(payload.saleVisitId) : null,
    clientName: cleanOptionalString(payload?.client ?? payload?.clientName),
    recipientName: cleanOptionalString(payload?.recipient ?? payload?.recipientName),
    nominal:
      payload?.nominal !== undefined && payload?.nominal !== null
        ? Number(payload.nominal) || 0
        : null,
    remainingBalance:
      payload?.remainingBalance !== undefined && payload?.remainingBalance !== null
        ? Number(payload.remainingBalance) || 0
        : null,
    purchaseDate: cleanOptionalString(payload?.purchaseDate),
    usedDate: cleanOptionalString(payload?.usedDate),
    expiryDate: cleanOptionalString(payload?.expiryDate),
    payment: cleanOptionalString(payload?.payment),
    status,
    note: cleanOptionalString(payload?.note),
    payload: {...payload, status},
  };
};

const maskFinancialContacts = (record) => {
  const masked = {...record};
  for (const key of ['phone', 'clientPhone', 'recipientPhone']) {
    if (key in masked) masked[key] = maskPhoneNumber(masked[key]);
  }
  for (const key of ['email', 'clientEmail', 'recipientEmail']) {
    if (key in masked) masked[key] = maskEmail(masked[key]);
  }
  for (const key of ['instagram', 'telegram', 'clientInstagram', 'clientTelegram', 'recipientInstagram', 'recipientTelegram']) {
    if (masked[key]) masked[key] = '***';
  }
  return masked;
};

const getFinancialAssetDisplayData = (record, canViewContacts) => {
  const payload = objectPayload(record.payload);
  if (canViewContacts) return withStoredId({...record, payload});

  const maskedPayload = maskFinancialContacts(payload);
  for (const key of ['client', 'recipient']) {
    if (payload[key] && typeof payload[key] === 'object') {
      maskedPayload[key] = maskFinancialContacts(objectPayload(payload[key]));
    }
  }
  return withStoredId({...maskFinancialContacts(record), payload: maskedPayload});
};

const assetPersonName = (linkedPerson, storedName, legacyName) =>
  storedName || linkedPerson?.name || (typeof legacyName === 'string' ? legacyName : legacyName?.name) || null;

const serializeClientPackage = (record, canViewContacts, canViewEarnings = false) => {
  if (!record) return record;
  const {employeeEarning, ...asset} = record;
  // The financial ledger is protected independently of access to the package.
  const base = stripPackageEarningFields(getFinancialAssetDisplayData(asset, canViewContacts));
  const clientName = assetPersonName(record.client, base.clientName, base.client);
  const client = record.client && !canViewContacts ? maskFinancialContacts(record.client) : record.client;

  return {
    ...base,
    client: client || clientName,
    clientName,
    packageName: base.packageName || base.name || record.package?.name || null,
    service: base.service || record.package?.service || null,
    ...(canViewEarnings && employeeEarning != null ? {recordedEmployeePayout: String(employeeEarning.amount)} : {}),
  };
};

const serializeCertificate = (record, canViewContacts) => {
  if (!record) return record;
  const base = getFinancialAssetDisplayData(record, canViewContacts);
  const clientName = assetPersonName(record.client, base.clientName, base.client);
  const recipientName = assetPersonName(record.recipient, base.recipientName, base.recipient);

  return {...base, client: clientName, clientName, recipient: recipientName, recipientName};
};

const canManagePackageFinance = (auth) =>
  hasPermission(auth, PERMISSIONS.CLIENTS_MANAGE) ||
  hasPermission(auth, PERMISSIONS.FINANCE_DAY_CLOSE);

const requirePackageFinanceManage = (req, res, next) => {
  if (canManagePackageFinance(req.auth)) {
    return next();
  }
  return res.status(403).json({ success: false, error: 'Доступ запрещён: требуется право управления клиентами или финансами' });
};

const requireClientOrFinanceView = (req, res, next) => {
  if (
    hasPermission(req.auth, PERMISSIONS.CLIENTS_VIEW) ||
    hasPermission(req.auth, PERMISSIONS.FINANCE_VIEW_SALON_STATS)
  ) {
    return next();
  }
  return res.status(403).json({ success: false, error: 'Доступ запрещён: требуется право просмотра клиентов или финансов' });
};

const getScopedClientWhere = async (req) => {
  if (hasPermission(req.auth, PERMISSIONS.CALENDAR_VIEW_ALL)) return {};
  const clientIds = await getScopedClientIds(prisma, req.auth);
  return {id: {in: clientIds}};
};

const canManageAllAssetSales = (auth) =>
  hasPermission(auth, PERMISSIONS.CALENDAR_VIEW_ALL) || hasPermission(auth, PERMISSIONS.FINANCE_DAY_CLOSE);

const assertAssetSaleScope = async (tx, auth, record, kind) => {
  if (!record) throw Object.assign(new Error('Продажа не найдена'), {status: 404});
  if (canManageAllAssetSales(auth)) return;

  const buyerId = await resolveClientReferenceId(tx, getClientReference(record));
  const scopedIds = await getScopedClientIds(tx, auth);
  const recipient = kind === 'certificate' ? getClientReference(record, 'recipient') : null;
  const recipientId = recipient ? await resolveClientReferenceId(tx, recipient) : null;
  if (!buyerId || !scopedIds.includes(buyerId) || (recipientId && !scopedIds.includes(recipientId))) {
    throw Object.assign(new Error('Доступ к продаже этого клиента запрещён'), {status: 403});
  }
};

const assetUsageConflict = () => Object.assign(
  new Error('В продаже есть история списаний. Измените оплату в связанном визите.'),
  {code: 'FINANCIAL_ASSET_IN_USE', status: 409},
);

const assertHistoricalSale = async (tx, previous, next, kind) => {
  const isPackage = kind === 'package';
  const history = isPackage && [previous.writeOffHistory, previous.payload?.writeOffHistory]
    .some((value) => Array.isArray(value) && value.length > 0);
  const usageModel = isPackage ? tx.clientPackageUsage : tx.certificateUsage;
  const assetKey = isPackage ? 'clientPackageId' : 'certificateId';
  const usage = await usageModel.findFirst({where: {[assetKey]: previous.id}, select: {id: true}});
  if (!history && !usage) return;
  if (!next) throw assetUsageConflict();

  const fields = isPackage
    ? ['packageId', 'totalVisits', 'remainingVisits', 'price']
    : ['code', 'nominal', 'remainingBalance'];
  if (fields.some((key) => String(previous[key] ?? '') !== String(next[key] ?? ''))) throw assetUsageConflict();
  for (const role of isPackage ? ['client'] : ['client', 'recipient']) {
    const current = getClientReference(previous, role);
    const proposed = getClientReference(next, role);
    if (current.id !== proposed.id || (!current.id && current.name.toLowerCase() !== proposed.name.toLowerCase())) {
      throw assetUsageConflict();
    }
  }
};

const sendAssetSale = async (req, res, result, replayed, kind, {deleted = false, sale = false} = {}) => {
  const asset = sale ? result.certificate : result;
  const mayReadDetails = !deleted || canManageAllAssetSales(req.auth);
  if (replayed) {
    if (!deleted && !canManageAllAssetSales(req.auth)) {
      const model = kind === 'package' ? prisma.clientPackage : prisma.certificate;
      await assertAssetSaleScope(prisma, req.auth, asset, kind);
      await assertAssetSaleScope(prisma, req.auth, await model.findUnique({where: {id: asset.id}}), kind);
    }
    res.set('Idempotency-Replayed', 'true');
  }
  let data = mayReadDetails ? protectVisitContacts(result, req.auth) : {id: asset.id};
  if (kind === 'package' && mayReadDetails) {
    data = stripPackageEarningFields(data);
    if (!deleted && hasPermission(req.auth, PERMISSIONS.PAYOUTS_VIEW_ALL)) {
      data.recordedEmployeePayout = replayed ? null : result.recordedEmployeePayout ?? null;
    }
  }
  res.json({success: true, data});
};

const validateClientPackageData = (data) => {
  assertNonNegative(data.totalVisits, 'totalVisits');
  assertNonNegative(data.remainingVisits, 'remainingVisits');
  assertNonNegative(data.price, 'price');
  if (data.totalVisits != null && data.remainingVisits > data.totalVisits) {
    throw validationError('Remaining visits cannot exceed total visits');
  }
};

const validateCertificateData = (data) => {
  assertNonNegative(data.nominal, 'nominal');
  assertNonNegative(data.remainingBalance, 'remainingBalance');
  if (data.nominal != null && data.remainingBalance > data.nominal) {
    throw validationError('Remaining balance cannot exceed nominal value');
  }
};

const validateDayCloseRecordData = (data) => {
  assertNonNegative(data.cash, 'cash');
  assertNonNegative(data.card, 'card');
  assertNonNegative(data.blik, 'blik');
  assertNonNegative(data.certificates, 'certificates');
  assertNonNegative(data.packages, 'packages');
  assertNonNegative(data.total, 'total');
};

// ==================== Financial core endpoint ====================
router.get('/financial-state', requirePermission(PERMISSIONS.FINANCE_VIEW_SALON_STATS), async (req, res) => {
  const canViewContacts = hasPermission(req.auth, PERMISSIONS.CLIENTS_VIEW_CONTACTS);
  const payrollScope = getPayrollRecordScope(req.auth);
  try {
    const [
      packages,
      clientPackages,
      certificates,
      dayCloseRecords,
      payrollRecords,
    ] = await Promise.all([
      prisma.package.findMany({ orderBy: { name: 'asc' } }),
      prisma.clientPackage.findMany({
        orderBy: { createdAt: 'desc' },
        include: { client: true, package: true, ...(hasPermission(req.auth, PERMISSIONS.PAYOUTS_VIEW_ALL) ? {employeeEarning: {select: {amount: true}}} : {}) },
      }),
      prisma.certificate.findMany({
        orderBy: { createdAt: 'desc' },
        include: { client: true, recipient: true },
      }),
      prisma.dayCloseRecord.findMany({ orderBy: { date: 'desc' } }),
      payrollScope ? prisma.payrollRecord.findMany({where: payrollScope, orderBy: {paidAt: 'desc'}}) : [],
    ]);

    res.json({
      success: true,
      data: {
        packages: packages.map(withStoredId),
        clientPackages: clientPackages.map((record) => serializeClientPackage(record, canViewContacts, hasPermission(req.auth, PERMISSIONS.PAYOUTS_VIEW_ALL))),
        certificates: certificates.map((record) => serializeCertificate(record, canViewContacts)),
        dayCloseRecords: dayCloseRecords.map(withStoredId),
        payrollRecords: payrollRecords.map(withStoredId),
      },
    });
  } catch (err) {
    const response = getHttpErrorResponse(err);
    console.error('Financial state error:', err);
    res.status(response.status).json({ success: false, error: response.message });
  }
});

// ==================== Client Packages CRUD ====================
router.post('/client-packages', requirePackageFinanceManage, async (req, res) => {
  let data;
  try {
    assertPackageSaleAmounts(req.body ?? {});
    data = buildClientPackageData(req.body ?? {});
    assertAssetSaleDates(data.purchaseDate, data.expiryDate);
    validateClientPackageData(data);
  } catch (err) {
    return sendValidationError(res, err);
  }
  if (!data.clientName || !data.packageName) {
    return res.status(400).json({ success: false, error: 'Client package requires client and package' });
  }

  try {
    const { replayed, result } = await executeIdempotentMutation(prisma, req, 'create-client-package', async (tx) => {
      await assertAssetSaleScope(tx, req.auth, data, 'package');
      await assertPackageSaleShiftOpen(tx, null, data);
      const saved = await tx.clientPackage.create({
        data: {...data, writeOffHistory: [], payload: {...data.payload, writeOffHistory: []}},
      });
      const earning = await syncEmployeeEarningForClientPackageSale(tx, req, saved);
      await recordAuditLog(tx, req, {
        action: 'create package sale',
        after: withStoredId(saved),
        before: null,
        entity: 'ClientPackage',
        entityId: saved.id,
      });
      return {...withStoredId(saved), recordedEmployeePayout: earning ? String(earning.amount) : null};
    }, {runTransaction: runSerializableTransaction});
    await sendAssetSale(req, res, result, replayed, 'package');
  } catch (err) {
    const response = getHttpErrorResponse(err);
    console.error('Create client package error:', err);
    res.status(response.status).json({ success: false, error: response.message });
  }
});

router.get('/client-packages/:id', requireClientOrFinanceView, async (req, res) => {
  const id = Number(req.params.id);
  const canViewContacts = hasPermission(req.auth, PERMISSIONS.CLIENTS_VIEW_CONTACTS);
  try {
    const clientWhere = await getScopedClientWhere(req);
    const record = await prisma.clientPackage.findFirst({
      where: { id, client: clientWhere },
      include: { client: true, package: true, ...(hasPermission(req.auth, PERMISSIONS.PAYOUTS_VIEW_ALL) ? {employeeEarning: {select: {amount: true}}} : {}) },
    });
    if (!record) return res.status(404).json({ success: false, error: 'Client package not found' });
    res.json({ success: true, data: serializeClientPackage(record, canViewContacts, hasPermission(req.auth, PERMISSIONS.PAYOUTS_VIEW_ALL)) });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.put('/client-packages/:id', requirePackageFinanceManage, async (req, res) => {
  const id = Number(req.params.id);
  let data;
  try {
    data = buildClientPackageData({ ...(req.body ?? {}), id });
    validateClientPackageData(data);
  } catch (err) {
    return sendValidationError(res, err);
  }
  if (!data.clientName || !data.packageName) {
    return res.status(400).json({ success: false, error: 'Client package requires client and package' });
  }

  try {
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'update-client-package', async (tx) => {
      const previous = await tx.clientPackage.findUnique({ where: { id } });
      await assertAssetSaleScope(tx, req.auth, previous, 'package');
      await assertAssetSaleScope(tx, req.auth, data, 'package');
      if (String(previous.expiryDate ?? '') !== String(data.expiryDate ?? '') ||
          String(previous.purchaseDate ?? '') !== String(data.purchaseDate ?? '')) {
        assertAssetSaleDates(data.purchaseDate, data.expiryDate, {requirePurchase: Boolean(previous.purchaseDate || data.purchaseDate)});
      }
      if (String(previous.price ?? '') !== String(data.price ?? '') || previous.payment !== data.payment ||
          Number(previous.totalVisits) !== Number(data.totalVisits) || Number(previous.remainingVisits) !== Number(data.remainingVisits) ||
          Number(previous.payload?.cashAmount ?? 0) !== Number(data.payload?.cashAmount ?? 0) ||
          Number(previous.payload?.cardAmount ?? 0) !== Number(data.payload?.cardAmount ?? 0)) {
        assertPackageSaleAmounts(req.body ?? {});
      }
      assertRecordVersion(previous, parseRecordVersion(req.body?.expectedUpdatedAt ?? req.body?.updatedAt));
      await assertHistoricalSale(tx, previous, data, 'package');
      const writeOffHistory = previous.writeOffHistory ?? previous.payload?.writeOffHistory ?? [];
      const next = {
        ...data,
        writeOffHistory,
        payload: {...stripPackageEarningFields(previous.payload), ...data.payload, writeOffHistory},
        updatedAt: new Date(Math.max(Date.now(), previous.updatedAt.getTime() + 1)),
      };
      const financialChanged = await assertPackageSaleShiftOpen(tx, previous, next);
      const saved = await updateWithVersion(tx.clientPackage, {
        data: next,
        id,
        payload: {expectedUpdatedAt: previous.updatedAt},
      });
      const earning = financialChanged
        ? await syncEmployeeEarningForClientPackageSale(tx, req, saved)
        : await tx.employeeEarning.findUnique({where: {clientPackageId: saved.id}, select: {amount: true}});
      await recordAuditLog(tx, req, {
        action: 'update package sale',
        after: withStoredId(saved),
        before: withStoredId(previous),
        entity: 'ClientPackage',
        entityId: saved.id,
      });
      return {...withStoredId(saved), recordedEmployeePayout: earning ? String(earning.amount) : null};
    }, {runTransaction: runSerializableTransaction});
    await sendAssetSale(req, res, result, replayed, 'package');
  } catch (err) {
    const response = getHttpErrorResponse(err);
    console.error('Update client package error:', err);
    res.status(response.status).json({ success: false, error: response.message });
  }
});

router.delete('/client-packages/:id', requirePackageFinanceManage, async (req, res) => {
  const id = getRouteId(req, res);
  if (id === null) return;
  try {
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'delete-client-package', async (tx) => {
      const previous = await tx.clientPackage.findUnique({ where: { id } });
      await assertAssetSaleScope(tx, req.auth, previous, 'package');
      await assertHistoricalSale(tx, previous, null, 'package');
      await assertPackageSaleShiftOpen(tx, previous);
      const expectedUpdatedAt = getRequestVersion(req);
      assertRecordVersion(previous, expectedUpdatedAt);
      await removeUnpaidEmployeeEarningForClientPackage(tx, req, id);
      const deleted = await deleteWithVersion(tx.clientPackage, { expectedUpdatedAt, id });
      await recordAuditLog(tx, req, {
        action: 'delete package sale',
        after: null,
        before: withStoredId(previous),
        entity: 'ClientPackage',
        entityId: deleted.id,
      });
      return withStoredId(deleted);
    }, {runTransaction: runSerializableTransaction});
    await sendAssetSale(req, res, result, replayed, 'package', {deleted: true});
  } catch (err) {
    const response = getHttpErrorResponse(err);
    console.error('Delete client package error:', err);
    res.status(response.status).json({ success: false, error: response.message });
  }
});

router.get('/client-packages', requireClientOrFinanceView, async (req, res) => {
  const canViewContacts = hasPermission(req.auth, PERMISSIONS.CLIENTS_VIEW_CONTACTS);
  try {
    const clientWhere = await getScopedClientWhere(req);
    const records = await prisma.clientPackage.findMany({
      where: {client: clientWhere},
      orderBy: { createdAt: 'desc' },
      include: { client: true, package: true, ...(hasPermission(req.auth, PERMISSIONS.PAYOUTS_VIEW_ALL) ? {employeeEarning: {select: {amount: true}}} : {}) },
    });
    res.json({ success: true, data: records.map((r) => serializeClientPackage(r, canViewContacts, hasPermission(req.auth, PERMISSIONS.PAYOUTS_VIEW_ALL))) });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ==================== Certificates Sales & CRUD ====================
router.post('/certificates/sell', requirePackageFinanceManage, async (req, res) => {
  const body = req.body ?? {};
  const certificatePayload = body.certificate ?? body;
  const visitPayload = body.visit ?? {};
  let certificateData;

  try {
    certificateData = buildCertificateData({
      ...certificatePayload,
      payment: certificatePayload.payment ?? visitPayload.payment,
      purchaseDate: cleanOptionalString(certificatePayload.purchaseDate) ?? cleanOptionalString(visitPayload.date) ??
        new Intl.DateTimeFormat('sv-SE', {timeZone: 'Europe/Warsaw'}).format(new Date()),
    });
    assertAssetSaleDates(certificateData.purchaseDate, certificateData.expiryDate);
    validateCertificateData(certificateData);
    validateVisitPayload(visitPayload);

    if (!certificateData.code || !certificateData.clientName) {
      throw validationError('Certificate code and client are required');
    }
  } catch (err) {
    return sendValidationError(res, err);
  }

  try {
    const { replayed, result } = await executeIdempotentMutation(prisma, req, 'sell-certificate', async (tx) => {
      await assertAssetSaleScope(tx, req.auth, certificateData, 'certificate');
      const buyerCheck = {...visitPayload};
      await syncVisitPaymentClient(tx, certificateData, buyerCheck);
      await assertCertificateSaleDaysOpen(tx, certificateData.purchaseDate);
      const certificate = await tx.certificate.create({data: certificateData});
      const saleVisitPayload = buildCertificateSaleVisit(certificate, {
        employeeId: visitPayload.employeeId,
        master: visitPayload.master,
      });
      const visit = await tx.visit.create({data: buildVisitData(saleVisitPayload)});
      const certificatePayloadWithSale =
        certificate.payload && typeof certificate.payload === 'object'
          ? certificate.payload
          : {};
      const certificateWithSale = await tx.certificate.update({
        where: { id: certificate.id },
        data: {
          saleVisitId: visit.id,
          payload: {
            ...certificatePayloadWithSale,
            saleVisitId: visit.id,
          },
        },
      });
      const data = {
        certificate: withStoredId(certificateWithSale),
        visit: withStoredId(visit),
      };

      await recordAuditLog(tx, req, {
        action: 'sell certificate',
        after: data,
        before: null,
        entity: 'Certificate',
        entityId: certificateWithSale.id,
      });

      await recordAuditLog(tx, req, {
        action: 'create certificate sale payment',
        after: withStoredId(visit),
        before: null,
        entity: 'Visit',
        entityId: visit.id,
      });

      return data;
    }, {runTransaction: runSerializableTransaction});
    await sendAssetSale(req, res, result, replayed, 'certificate', {sale: true});
  } catch (err) {
    const response = getHttpErrorResponse(err);
    console.error('Sell certificate error:', err);
    await recordErrorEvent(prisma, {
      context: {
        path: req.originalUrl,
      },
      error: err,
      message: err.message,
      source: 'crud',
    });
    res.status(response.status).json({ success: false, error: response.message });
  }
});

router.post('/certificates', requirePackageFinanceManage, async (req, res) => {
  let data;
  try {
    data = buildCertificateData(req.body ?? {});
    validateCertificateData(data);
  } catch (err) {
    return sendValidationError(res, err);
  }
  if (!data.code || !data.clientName) {
    return res.status(400).json({ success: false, error: 'Certificate code and client are required' });
  }

  try {
    const {replayed, result} = await executeIdempotentMutation(
      prisma,
      req,
      'create-certificate',
      async (tx) => {
        await assertAssetSaleScope(tx, req.auth, data, 'certificate');
        const saved = withStoredId(await tx.certificate.create({
          data: {...data, saleVisitId: null, payload: {...data.payload, saleVisitId: null}},
        }));
        await recordAuditLog(tx, req, {
          action: 'create certificate',
          after: saved,
          before: null,
          entity: 'Certificate',
          entityId: saved.id,
        });
        return saved;
      },
      {runTransaction: runSerializableTransaction},
    );
    await sendAssetSale(req, res, result, replayed, 'certificate');
  } catch (err) {
    const response = getHttpErrorResponse(err);
    console.error('Create certificate error:', err);
    res.status(response.status).json({success: false, error: response.message});
  }
});

router.get('/certificates/:id', requireClientOrFinanceView, async (req, res) => {
  const id = Number(req.params.id);
  const canViewContacts = hasPermission(req.auth, PERMISSIONS.CLIENTS_VIEW_CONTACTS);
  try {
    const scopedClientWhere = await getScopedClientWhere(req);
    const record = await prisma.certificate.findFirst({
      where: {
        id,
        OR: [{client: scopedClientWhere}, {recipient: scopedClientWhere}],
      },
      include: { client: true, recipient: true },
    });
    if (!record) return res.status(404).json({ success: false, error: 'Certificate not found' });
    res.json({ success: true, data: serializeCertificate(record, canViewContacts) });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.put('/certificates/:id', requirePackageFinanceManage, async (req, res) => {
  const id = Number(req.params.id);
  let data;
  try {
    data = buildCertificateData({ ...(req.body ?? {}), id });
    validateCertificateData(data);
  } catch (err) {
    return sendValidationError(res, err);
  }
  if (!data.code || !data.clientName) {
    return res.status(400).json({ success: false, error: 'Certificate code and client are required' });
  }

  try {
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'update-certificate', async (tx) => {
      const previous = await tx.certificate.findUnique({where: {id}});
      await assertAssetSaleScope(tx, req.auth, previous, 'certificate');
      await assertAssetSaleScope(tx, req.auth, data, 'certificate');
      assertRecordVersion(previous, parseRecordVersion(req.body?.expectedUpdatedAt ?? req.body?.updatedAt));
      await assertHistoricalSale(tx, previous, data, 'certificate');
      const previousPayload = objectPayload(previous.payload);
      const changes = {
        ...data,
        employeeId: Object.hasOwn(req.body ?? {}, 'employeeId') ? data.employeeId : previous.employeeId,
        payment: data.payment ?? previous.payment,
        purchaseDate: data.purchaseDate ?? previous.purchaseDate,
        saleVisitId: previous.saleVisitId,
        usedDate: previous.usedDate,
        payload: {
          ...previousPayload,
          ...data.payload,
          saleVisitId: previous.saleVisitId ?? previousPayload.saleVisitId ?? null,
          usedDate: previous.usedDate ?? previousPayload.usedDate ?? null,
        },
        updatedAt: new Date(Math.max(Date.now(), previous.updatedAt.getTime() + 1)),
      };
      const next = {...previous, ...changes};
      if (String(previous.expiryDate ?? '') !== String(next.expiryDate ?? '') ||
          String(previous.purchaseDate ?? '') !== String(next.purchaseDate ?? '')) {
        assertAssetSaleDates(next.purchaseDate, next.expiryDate, {requirePurchase: Boolean(next.purchaseDate)});
      }
      const currentTerms = certificateSaleTerms(previous);
      const nextTerms = certificateSaleTerms(next);
      const buyer = getClientReference(previous);
      const nextBuyer = getClientReference(next);
      const termsChanged = JSON.stringify(currentTerms) !== JSON.stringify(nextTerms) ||
        buyer.id !== nextBuyer.id || buyer.name !== nextBuyer.name ||
        previous.employeeId !== next.employeeId || previousPayload.master !== changes.payload.master;
      const linkedSale = termsChanged ? await getLinkedCertificateSale(tx, previous) : null;
      let saleVisit;
      if (linkedSale) {
        const updatedSale = buildCertificateSaleVisit(next, objectPayload(linkedSale.payload));
        await assertCertificateSaleDaysOpen(tx, currentTerms.date, getVisitPayloadForDayClose(linkedSale).date, nextTerms.date);
        saleVisit = await tx.visit.update({where: {id: linkedSale.id}, data: buildVisitData(updatedSale)});
        await recordAuditLog(tx, req, {
          action: 'update certificate sale payment', before: withStoredId(linkedSale),
          after: withStoredId(saleVisit), entity: 'Visit', entityId: saleVisit.id,
        });
      }
      const saved = await updateWithVersion(tx.certificate, {
        data: changes,
        id,
        payload: {expectedUpdatedAt: previous.updatedAt},
      });
      await recordAuditLog(tx, req, {
        action: 'use certificate',
        after: withStoredId(saved),
        before: previous ? withStoredId(previous) : null,
        entity: 'Certificate',
        entityId: saved.id,
      });
      return {...withStoredId(saved), ...(saleVisit ? {saleVisit: withStoredId(saleVisit)} : {})};
    }, {runTransaction: runSerializableTransaction});
    await sendAssetSale(req, res, result, replayed, 'certificate');
  } catch (err) {
    const response = getHttpErrorResponse(err);
    console.error('Update certificate error:', err);
    res.status(response.status).json({success: false, error: response.message});
  }
});

router.delete('/certificates/:id', requirePackageFinanceManage, async (req, res) => {
  const id = getRouteId(req, res);
  if (id === null) return;
  try {
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'delete-certificate', async (tx) => {
      const previous = await tx.certificate.findUnique({where: {id}});
      await assertAssetSaleScope(tx, req.auth, previous, 'certificate');
      await assertHistoricalSale(tx, previous, null, 'certificate');
      const linkedSale = await getLinkedCertificateSale(tx, previous);
      if (linkedSale) {
        await assertCertificateSaleDaysOpen(tx, previous.purchaseDate, getVisitPayloadForDayClose(linkedSale).date);
        await assertStandaloneVisitMutation(tx, linkedSale);
        await assertNoActiveAssetUsage(tx, linkedSale);
        await assertVisitCanBeRemoved(tx, linkedSale.id);
        await removeUnpaidEmployeeEarningForVisit(tx, req, linkedSale.id);
        await tx.visit.delete({where: {id: linkedSale.id}});
        await recordAuditLog(tx, req, {
          action: 'delete certificate sale payment', before: withStoredId(linkedSale),
          after: null, entity: 'Visit', entityId: linkedSale.id,
        });
      }
      const deleted = await deleteWithVersion(tx.certificate, {
        expectedUpdatedAt: getRequestVersion(req),
        id,
      });
      await recordAuditLog(tx, req, {
        action: 'delete certificate',
        after: null,
        before: previous ? withStoredId(previous) : null,
        entity: 'Certificate',
        entityId: deleted.id,
      });
      return {...withStoredId(deleted), deletedSaleVisitId: linkedSale?.id ?? null};
    }, {runTransaction: runSerializableTransaction});
    await sendAssetSale(req, res, result, replayed, 'certificate', {deleted: true});
  } catch (err) {
    const response = getHttpErrorResponse(err);
    console.error('Delete certificate error:', err);
    res.status(response.status).json({success: false, error: response.message});
  }
});

router.get('/certificates', requireClientOrFinanceView, async (req, res) => {
  const canViewContacts = hasPermission(req.auth, PERMISSIONS.CLIENTS_VIEW_CONTACTS);
  try {
    const scopedClientWhere = await getScopedClientWhere(req);
    const records = await prisma.certificate.findMany({
      where: {
        OR: [
          {client: scopedClientWhere},
          {recipient: scopedClientWhere},
        ],
      },
      orderBy: { createdAt: 'desc' },
      include: { client: true, recipient: true },
    });
    res.json({ success: true, data: records.map((r) => serializeCertificate(r, canViewContacts)) });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ==================== Day Close Records ====================
const loadDayCloseJournal = async (tx, date) => {
  const [visits, clientPackages, employees] = await Promise.all([
    tx.visit.findMany({orderBy: {id: 'asc'}}),
    tx.clientPackage.findMany({orderBy: {id: 'asc'}}),
    tx.employee.findMany({orderBy: {id: 'asc'}}),
  ]);
  const dayVisits = visits.map(getVisitPayloadForDayClose)
    .filter((visit) => isSameDayCloseDate(visit.date, date));
  const dayClientPackages = clientPackages.map(getPackagePayloadForDayClose)
    .filter((item) => isSameDayCloseDate(item.purchaseDate, date));
  const [visitEarnings, packageSaleEarnings] = await Promise.all([
    tx.employeeEarning.groupBy({
      by: ['visitId', 'employeeId'],
      where: {visitId: {in: dayVisits.map((visit) => visit.id)}, sourceType: EARNING_SOURCE_VISIT},
      _sum: {amount: true},
    }),
    tx.employeeEarning.groupBy({
      by: ['clientPackageId'],
      where: {clientPackageId: {in: dayClientPackages.map((item) => item.id)}, sourceType: EARNING_SOURCE_PACKAGE_SALE},
      _sum: {amount: true},
    }),
  ]);

  const earningsByVisit = new Map();
  for (const row of visitEarnings) {
    const entries = earningsByVisit.get(row.visitId) ?? [];
    entries.push({employeeId: row.employeeId, amount: Number(row._sum.amount)});
    earningsByVisit.set(row.visitId, entries);
  }
  return buildServerDayCloseJournal({
    visits: dayVisits,
    clientPackages: dayClientPackages,
    employees: employees.map(withStoredId),
    visitEarnings: earningsByVisit,
    packageSaleEarnings: new Map(packageSaleEarnings.map((row) => [row.clientPackageId, Number(row._sum.amount)])),
  });
};

router.get('/day-close-records/preview', requirePermission(PERMISSIONS.FINANCE_DAY_CLOSE), (req, res) => {
  const date = normalizeDayCloseDate(req.query.date);
  if (!isValidShiftDate(date)) {
    return res.status(400).json({success: false, error: 'Укажите дату смены'});
  }

  return respond(res, runSerializableTransaction(async (tx) => {
    const existing = await tx.dayCloseRecord.findUnique({where: {date}});
    if (existing) {
      return {record: withStoredId(existing), supportsExpenseRecording: true};
    }
    const [journal, control] = await Promise.all([loadDayCloseJournal(tx, date), loadDayCloseControl(tx, date)]);
    return {journal, control, journalToken: getDayCloseJournalToken(journal), supportsExpenseRecording: true};
  }));
});

router.post('/day-close-records/close', requirePermission(PERMISSIONS.FINANCE_DAY_CLOSE), async (req, res) => {
  const body = req.body ?? {};
  const date = normalizeDayCloseDate(body.date);

  if (!isValidShiftDate(date)) {
    return res.status(400).json({success: false, error: 'Укажите дату смены'});
  }

  try {
    assertNonNegative(body.actualCashInDrawer, 'actualCashInDrawer');
    assertNonNegative(body.cashWithdrawal, 'cashWithdrawal');
  } catch (err) {
    return sendValidationError(res, err);
  }

  try {
    const {replayed, result} = await executeIdempotentMutation(
      prisma,
      req,
      'close-day-record',
      async (tx) => {
        const existing = await tx.dayCloseRecord.findUnique({where: {date}});
        assertUpsertRecordVersion(existing, body.expectedUpdatedAt);
        assertCashInputs(body, {required: !existing});
        let record;

        if (existing) {
          record = await updateWithVersion(tx.dayCloseRecord, {
            id: existing.id,
            data: {
              ...buildServerDayCloseAdjustment(existing, body),
              updatedAt: new Date(Math.max(Date.now(), existing.updatedAt.getTime() + 1)),
            },
            payload: {expectedUpdatedAt: existing.updatedAt},
          });
        } else {
          const control = await loadDayCloseControl(tx, date);
          assertDayCloseReady(control);
          const journal = await loadDayCloseJournal(tx, date);
          assertDayCloseJournalCurrent(journal, body.expectedJournalToken);
          const data = buildServerDayCloseRecordData({
            actualCashInDrawer: body.actualCashInDrawer,
            cashWithdrawal: body.cashWithdrawal,
            date,
            journal,
            note: body.note,
          });
          validateDayCloseRecordData(data);
          record = await tx.dayCloseRecord.create({data});
        }
        const storedRecord = withStoredId(record);

        await recordAuditLog(tx, req, {
          action: existing ? 'update day close' : 'create day close',
          after: storedRecord,
          before: existing ? withStoredId(existing) : null,
          entity: 'DayCloseRecord',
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
    console.error('Close day error:', err);
    await recordErrorEvent(prisma, {
      context: {
        date,
        path: req.originalUrl,
      },
      error: err,
      message: err.message,
      source: 'crud',
    });
    res.status(response.status).json({ success: false, error: response.message });
  }
});

router.post('/day-close-records', requirePermission(PERMISSIONS.FINANCE_DAY_CLOSE),
  rejectLegacyFinancialWrite(prisma, {
    action: 'create day close',
    entity: 'DayCloseRecord',
    sourceOfTruth: 'POST /api/day-close-records/close',
  }));

router.put('/day-close-records/:id', requirePermission(PERMISSIONS.FINANCE_DAY_CLOSE),
  rejectLegacyFinancialWrite(prisma, {
    action: 'update day close',
    entity: 'DayCloseRecord',
    sourceOfTruth: 'POST /api/day-close-records/close',
  }));

router.delete('/day-close-records/:id', requirePermission(PERMISSIONS.FINANCE_DAY_CLOSE), async (req, res) => {
  const id = getRouteId(req, res);
  if (id === null) return;
  try {
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'delete-day-close', async (tx) => {
      const deleted = withStoredId(await deleteWithVersion(tx.dayCloseRecord, {expectedUpdatedAt: getRequestVersion(req), id}));
      await recordAuditLog(tx, req, {action: 'delete day close', after: null, before: deleted, entity: 'DayCloseRecord', entityId: id});
      return deleted;
    });
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({success: true, data: result});
  } catch (err) {
    const response = getHttpErrorResponse(err);
    res.status(response.status).json({success: false, error: response.message});
  }
});

router.get('/day-close-records', (req, res) => {
  if (
    !hasPermission(req.auth, PERMISSIONS.FINANCE_VIEW_SALON_STATS) &&
    !hasPermission(req.auth, PERMISSIONS.FINANCE_DAY_CLOSE)
  ) {
    return res.status(403).json({success: false, error: 'Доступ к закрытиям смен запрещён'});
  }
  return respond(res, prisma.dayCloseRecord.findMany({orderBy: {date: 'desc'}}).then((records) => records.map(withStoredId)));
});

const canManageAllJournalVisits = (auth) =>
  hasPermission(auth, PERMISSIONS.CALENDAR_MANAGE_ALL) ||
  hasPermission(auth, PERMISSIONS.FINANCE_DAY_CLOSE);

const assertJournalWriteAccess = async (db, auth, payload, current = null) => {
  preserveStandbyCompensation(auth,payload,current);
  validateStandbyTerms(payload,payload.status === "completed" || current?.payload?.status === "completed");
  const target = buildVisitData(payload);
  assertCashOperationAccess(auth, current, target);
  if (canManageAllJournalVisits(auth)) return;

  const employee = await resolveScopedEmployee(db, auth);
  Object.assign(payload, await assertAssignedVisitPayload(db, employee, current, payload));
};

const assertJournalPaymentClientAccess = async (tx, auth, payload) => {
  if (canManageAllJournalVisits(auth) || hasPermission(auth, PERMISSIONS.CALENDAR_VIEW_ALL)) return;
  const reference = getClientReference(payload);
  if (!reference.id && !reference.name) return;
  const clientId = await resolveClientReferenceId(tx, reference);
  if (!clientId || !(await getScopedClientIds(tx, auth)).includes(clientId)) {
    throw Object.assign(new Error('Доступ к оплате этого клиента запрещён'), {status: 403});
  }
};

// ==================== Financial Visit Journal ====================
router.post('/visits/journal/financial', async (req, res) => {
  const canManageAll = canManageAllJournalVisits(req.auth);
  const canManageAssigned = hasPermission(req.auth, PERMISSIONS.CALENDAR_MANAGE_ASSIGNED);

  if (!canManageAll && !canManageAssigned) {
    return res.status(403).json({ success: false, error: 'Доступ к финансовому журналу запрещён' });
  }

  const visitPayload = { ...(req.body?.visit ?? req.body ?? {}) };

  const usesPackage = isPackageCompletePayment(visitPayload);
  const usesCertificate = isCertificateCompletePayment(visitPayload);

  try {
    validateVisitPayload(visitPayload);
  } catch (err) {
    return sendValidationError(res, err);
  }

  try {
    const { replayed, result } = await executeIdempotentMutation(prisma, req, 'create-journal-financial-visit', async (tx) => {
      await assertJournalWriteAccess(tx, req.auth, visitPayload);
      await assertJournalPaymentClientAccess(tx, req.auth, visitPayload);
      await assertVisitShiftOpen(tx, null, buildVisitData(visitPayload));
      const visit = await tx.visit.create({ data: buildVisitData(visitPayload) });
      let clientPackage = null;
      let clientPackageUsage = null;
      let certificate = null;
      let certificateUsage = null;

      if (usesPackage) {
        ({ clientPackage, clientPackageUsage } = await applyClientPackageUsage(
          tx,
          req,
          visit.id,
          visitPayload,
          'journal-create',
        ));
      }

      if (usesCertificate) {
        ({ certificate, certificateUsage } = await applyCertificateUsage(
          tx,
          req,
          visit.id,
          visitPayload,
          'journal-create',
        ));
      }

      if (visitPayload.status === 'completed') {
        await syncEmployeeEarningForCompletedVisit(tx, req, visit);
      }
      const visitWithEarning = await tx.visit.findUnique({
        where: { id: visit.id },
        include: VISIT_WITH_EARNING_INCLUDE,
      });
      const data = buildJournalFinancialResponse({
        certificate,
        certificateUsage,
        clientPackage,
        clientPackageUsage,
        visit: visitWithEarning,
      });

      await recordAuditLog(tx, req, {
        action: visitPayload.recordType === 'operation' ? 'create payment' : 'create visit',
        after: data,
        entity: 'Visit',
        entityId: visit.id,
      });

      return data;
    }, {runTransaction: runSerializableTransaction});

    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({ success: true, data: protectVisitContacts({...result, visit: scopeVisitEarnings(result.visit, req.auth)}, req.auth) });
  } catch (err) {
    const response = getHttpErrorResponse(err);
    console.error('Create journal financial visit error:', err);
    await recordErrorEvent(prisma, {
      context: { path: req.originalUrl },
      error: err,
      message: err.message,
      source: 'crud',
    });
    res.status(response.status).json({ success: false, error: response.message });
  }
});

router.put('/visits/journal/:id/financial', async (req, res) => {
  const canManageAll = canManageAllJournalVisits(req.auth);
  const canManageAssigned = hasPermission(req.auth, PERMISSIONS.CALENDAR_MANAGE_ASSIGNED);

  if (!canManageAll && !canManageAssigned) {
    return res.status(403).json({ success: false, error: 'Доступ к финансовому журналу запрещён' });
  }

  const visitId = Number(req.params.id);
  const visitPayload = { ...(req.body?.visit ?? req.body ?? {}), id: visitId };
  const newUsesPackage = isPackageCompletePayment(visitPayload);
  const newUsesCertificate = isCertificateCompletePayment(visitPayload);

  if (!Number.isFinite(visitId) || visitId <= 0) {
    return sendValidationError(res, validationError('visitId is required'));
  }

  try {
    validateVisitPayload(visitPayload);
  } catch (err) {
    return sendValidationError(res, err);
  }

  try {
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'update-journal-financial-visit', async (tx) => {
      const visit = await tx.visit.findUnique({ where: { id: visitId } });

      if (!visit) {
        const error = new Error('Visit not found');
        error.status = 404;
        throw error;
      }

      await assertJournalWriteAccess(tx, req.auth, visitPayload, visit);
      if (!Object.hasOwn(visitPayload, 'clientId') && !Object.hasOwn(visitPayload, 'client') && !Object.hasOwn(visitPayload, 'clientName')) {
        const previousClient = getClientReference(visit);
        if (previousClient.id) visitPayload.clientId = previousClient.id;
        if (previousClient.name) visitPayload.client = previousClient.name;
      }
      if (newUsesPackage || newUsesCertificate) await assertJournalPaymentClientAccess(tx, req.auth, visitPayload);

      await assertStandaloneVisitMutation(tx, visit);
      await assertVisitIsNotCertificateSale(tx, visit);
      assertRecordVersion(visit, parseRecordVersion(visitPayload.expectedUpdatedAt ?? visitPayload.updatedAt));

      const visitData = buildVisitData(visitPayload);
      const financialChanged = await assertVisitShiftOpen(tx, visit, visitData);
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
      let restoredClientPackages = [];
      let restoredPackageUsages = [];
      let restoredCertificates = [];
      let restoredCertificateUsages = [];
      let clientPackage = null;
      let clientPackageUsage = null;
      let certificate = null;
      let certificateUsage = null;

      for (const usage of activePackageUsages) {
        const restored = await restoreClientPackageUsage(tx, req, visit, usage);
        restoredClientPackages = [...restoredClientPackages, restored.clientPackage];
        restoredPackageUsages = [...restoredPackageUsages, restored.clientPackageUsage];
      }

      if (oldPayloadUsesPackage && activePackageUsages.length === 0) {
        const restored = await restoreClientPackageUsage(tx, req, visit, null);
        restoredClientPackages = [...restoredClientPackages, restored.clientPackage];
      }

      for (const usage of activeCertificateUsages) {
        const restored = await restoreCertificateUsage(tx, req, visit, usage);
        restoredCertificates = [...restoredCertificates, restored.certificate];
        restoredCertificateUsages = [...restoredCertificateUsages, restored.certificateUsage];
      }

      if (oldPayloadUsesCertificate && activeCertificateUsages.length === 0) {
        const restored = await restoreCertificateUsage(tx, req, visit, null);
        restoredCertificates = [...restoredCertificates, restored.certificate];
      }

      if (updateDebits && newUsesPackage) {
        ({ clientPackage, clientPackageUsage } = await applyClientPackageUsage(
          tx,
          req,
          visitId,
          visitPayload,
          'journal-update',
        ));
      }

      if (updateDebits && newUsesCertificate) {
        ({ certificate, certificateUsage } = await applyCertificateUsage(
          tx,
          req,
          visitId,
          visitPayload,
          'journal-update',
        ));
      }

      const updatedVisit = await updateWithVersion(tx.visit, {
        id: visitId,
        payload: visitPayload,
        data: visitData,
      });
      if (financialChanged && (visitPayload.status === 'completed' || visit?.payload?.status === 'completed')) {
        await syncEmployeeEarningForCompletedVisit(tx, req, updatedVisit);
      }
      const visitWithEarning = await tx.visit.findUnique({
        where: { id: visitId },
        include: VISIT_WITH_EARNING_INCLUDE,
      });
      const data = buildJournalFinancialResponse({
        certificate,
        certificateUsage,
        clientPackage,
        clientPackageUsage,
        restoredCertificates,
        restoredCertificateUsages,
        restoredClientPackages,
        restoredPackageUsages,
        visit: visitWithEarning,
      });

      await recordAuditLog(tx, req, {
        action: visitPayload.recordType === 'operation' ? 'update payment' : 'update visit',
        after: data,
        before: withStoredId(visit),
        entity: 'Visit',
        entityId: updatedVisit.id,
      });

      return data;
    }, {runTransaction: runSerializableTransaction});

    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({ success: true, data: protectVisitContacts({...result, visit: scopeVisitEarnings(result.visit, req.auth)}, req.auth) });
  } catch (err) {
    const response = getHttpErrorResponse(err);
    console.error('Update journal financial visit error:', err);
    await recordErrorEvent(prisma, {
      context: { path: req.originalUrl, visitId },
      error: err,
      message: err.message,
      source: 'crud',
    });
    res.status(response.status).json({ success: false, error: response.message });
  }
});

router.post('/visits/journal/:id/delete-financial', requirePermission(PERMISSIONS.FINANCE_DAY_CLOSE), async (req, res) => {
  const visitId = Number(req.params.id);

  if (!Number.isFinite(visitId) || visitId <= 0) {
    return sendValidationError(res, validationError('visitId is required'));
  }

  try {
    const {replayed, result} = await executeIdempotentMutation(
      prisma,
      req,
      'delete-journal-financial-visit',
      async (tx) => {
      const visit = await tx.visit.findUnique({ where: { id: visitId } });

      if (!visit) {
        return {
          deletedVisitId: visitId,
          idempotent: true,
          restoredCertificates: [],
          restoredCertificateUsages: [],
          restoredClientPackages: [],
          restoredPackageUsages: [],
        };
      }

      await assertStandaloneVisitMutation(tx, visit);
      await assertVisitIsNotCertificateSale(tx, visit);
      await assertVisitShiftOpen(tx, visit);

      assertRecordVersion(visit, getRequestVersion(req));

      await assertVisitCanBeRemoved(tx, visitId);

      const [packageUsages, certificateUsages] = await Promise.all([
        tx.clientPackageUsage.findMany({ where: { visitId } }),
        tx.certificateUsage.findMany({ where: { visitId } }),
      ]);
      const activePackageUsages = packageUsages.filter((item) => !item.revertedAt);
      const activeCertificateUsages = certificateUsages.filter((item) => !item.revertedAt);
      const oldPayloadUsesPackage = isPackageCompletePayment(visit.payload);
      const oldPayloadUsesCertificate = isCertificateCompletePayment(visit.payload);
      let restoredClientPackages = [];
      let restoredPackageUsages = [];
      let restoredCertificates = [];
      let restoredCertificateUsages = [];

      for (const usage of activePackageUsages) {
        const restored = await restoreClientPackageUsage(tx, req, visit, usage);
        restoredClientPackages = [...restoredClientPackages, restored.clientPackage];
        restoredPackageUsages = [...restoredPackageUsages, restored.clientPackageUsage];
      }

      if (oldPayloadUsesPackage && activePackageUsages.length === 0) {
        const restored = await restoreClientPackageUsage(tx, req, visit, null);
        restoredClientPackages = [...restoredClientPackages, restored.clientPackage];
      }

      for (const usage of activeCertificateUsages) {
        const restored = await restoreCertificateUsage(tx, req, visit, usage);
        restoredCertificates = [...restoredCertificates, restored.certificate];
        restoredCertificateUsages = [...restoredCertificateUsages, restored.certificateUsage];
      }

      if (oldPayloadUsesCertificate && activeCertificateUsages.length === 0) {
        const restored = await restoreCertificateUsage(tx, req, visit, null);
        restoredCertificates = [...restoredCertificates, restored.certificate];
      }

      await removeUnpaidEmployeeEarningForVisit(tx, req, visitId);
      await tx.visit.delete({ where: { id: visitId } });
      const data = {
        deletedVisitId: visitId,
        idempotent: false,
        restoredCertificates: restoredCertificates.map(withStoredId),
        restoredCertificateUsages: restoredCertificateUsages.filter(Boolean).map(withStoredId),
        restoredClientPackages: restoredClientPackages.map(withStoredId),
        restoredPackageUsages: restoredPackageUsages.filter(Boolean).map(withStoredId),
      };

      await recordAuditLog(tx, req, {
        action: visit.recordType === 'operation' ? 'delete payment' : 'delete visit',
        after: data,
        before: withStoredId(visit),
        entity: 'Visit',
        entityId: visitId,
      });

      return data;
      },
      {runTransaction: runSerializableTransaction},
    );

    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({ success: true, data: result });
  } catch (err) {
    const response = getHttpErrorResponse(err);
    console.error('Delete journal financial visit error:', err);
    await recordErrorEvent(prisma, {
      context: { path: req.originalUrl, visitId },
      error: err,
      message: err.message,
      source: 'crud',
    });
    res.status(response.status).json({ success: false, error: response.message });
  }
});

router.post('/visits/journal', async (req, res) => {
  const canManageAll = canManageAllJournalVisits(req.auth);
  const canManageAssigned = hasPermission(req.auth, PERMISSIONS.CALENDAR_MANAGE_ASSIGNED);

  if (!canManageAll && !canManageAssigned) {
    return res.status(403).json({ success: false, error: 'Доступ к журналу визитов запрещён' });
  }

  const payload = { ...(req.body ?? {}) };

  try {
    validateVisitPayload(payload);
    assertNoAssetPayment(payload);
  } catch (err) {
    return sendValidationError(res, err);
  }
  try {
    const { replayed, result } = await executeIdempotentMutation(prisma, req, 'create-journal-visit', async (tx) => {
      await assertJournalWriteAccess(tx, req.auth, payload);
      await assertVisitShiftOpen(tx, null, buildVisitData(payload));
      const visit = await tx.visit.create({ data: buildVisitData(payload) });
      if (payload.status === 'completed') {
        await syncEmployeeEarningForCompletedVisit(tx, req, visit);
      }
      const visitWithEarning = await tx.visit.findUnique({
        where: { id: visit.id },
        include: VISIT_WITH_EARNING_INCLUDE,
      });
      const data = serializeVisitWithEarning(visitWithEarning);
      await recordAuditLog(tx, req, {
        action: payload.recordType === 'operation' ? 'create payment' : 'create visit',
        after: data,
        before: null,
        entity: 'Visit',
        entityId: visit.id,
      });
      return data;
    }, {runTransaction: runSerializableTransaction});
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({ success: true, data: visitResponse(result, req.auth) });
  } catch (err) {
    const response = getHttpErrorResponse(err);
    console.error('Create journal visit error:', err);
    res.status(response.status).json({ success: false, error: response.message });
  }
});

router.put('/visits/journal/:id', async (req, res) => {
  const canManageAll = canManageAllJournalVisits(req.auth);
  const canManageAssigned = hasPermission(req.auth, PERMISSIONS.CALENDAR_MANAGE_ASSIGNED);

  if (!canManageAll && !canManageAssigned) {
    return res.status(403).json({ success: false, error: 'Доступ к журналу визитов запрещён' });
  }

  const id = Number(req.params.id);
  const payload = { ...(req.body ?? {}), id };
  try {
    validateVisitPayload(payload);
  } catch (err) {
    return sendValidationError(res, err);
  }
  try {
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'update-journal-visit', async (tx) => {
      const before = await tx.visit.findUnique({ where: { id } });
      if (!before) {
        const error = new Error('Visit not found');
        error.status = 404;
        throw error;
      }
      await assertJournalWriteAccess(tx, req.auth, payload, before);
      await assertStandaloneVisitMutation(tx, before);
      await assertVisitIsNotCertificateSale(tx, before);
      await assertNoActiveAssetUsage(tx, before);
      assertNoAssetPayment(payload);
      const financialChanged = await assertVisitShiftOpen(tx, before, buildVisitData(payload));
      const updated = await updateWithVersion(tx.visit, {
        data: buildVisitData(payload),
        id,
        payload,
      });
      if (financialChanged && (payload.status === 'completed' || before?.payload?.status === 'completed')) {
        await syncEmployeeEarningForCompletedVisit(tx, req, updated);
      }
      const visitWithEarning = await tx.visit.findUnique({
        where: { id },
        include: VISIT_WITH_EARNING_INCLUDE,
      });
      const data = serializeVisitWithEarning(visitWithEarning);
      await recordAuditLog(tx, req, {
        action: payload.recordType === 'operation' ? 'update payment' : 'update visit',
        after: data,
        before: before ? withStoredId(before) : null,
        entity: 'Visit',
        entityId: id,
      });
      return data;
    }, {runTransaction: runSerializableTransaction});
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({ success: true, data: visitResponse(result, req.auth) });
  } catch (err) {
    const response = getHttpErrorResponse(err);
    console.error('Update journal visit error:', err);
    res.status(response.status).json({ success: false, error: response.message });
  }
});

router.delete('/visits/journal/:id', requirePermission(PERMISSIONS.FINANCE_DAY_CLOSE), async (req, res) => {
  const id = getRouteId(req, res);
  if (id === null) return;
  try {
    const {replayed, result} = await executeIdempotentMutation(prisma, req, 'delete-journal-visit', async (tx) => {
      const before = await tx.visit.findUnique({ where: { id } });
      await assertStandaloneVisitMutation(tx, before);
      await assertVisitIsNotCertificateSale(tx, before);
      await assertVisitShiftOpen(tx, before);
      await assertNoActiveAssetUsage(tx, before);
      const expectedUpdatedAt = getRequestVersion(req);
      assertRecordVersion(before, expectedUpdatedAt);
      await assertVisitCanBeRemoved(tx, id);
      await removeUnpaidEmployeeEarningForVisit(tx, req, id);
      const deleted = await deleteWithVersion(tx.visit, { expectedUpdatedAt, id });
      await recordAuditLog(tx, req, {
        action: 'delete/cancel visit',
        after: null,
        before: before ? withStoredId(before) : null,
        entity: 'Visit',
        entityId: id,
      });
      return withStoredId(deleted);
    }, {runTransaction: runSerializableTransaction});
    if (replayed) res.set('Idempotency-Replayed', 'true');
    res.json({ success: true, data: result });
  } catch (err) {
    const response = getHttpErrorResponse(err);
    console.error('Delete journal visit error:', err);
    res.status(response.status).json({ success: false, error: response.message });
  }
});

module.exports = router;
module.exports._private = {assertHistoricalSale, canManagePackageFinance, serializeClientPackage, stripPackageEarningFields};
