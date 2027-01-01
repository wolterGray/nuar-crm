const { Prisma } = require('@prisma/client');
const {isOwnerCompensation} = require('../utils/employeeCompensation');
const {resolvePairPayrollBasis} = require('../domain/pairPayrollBasis');
const {normalizeEmployeeName} = require('../utils/employeeScope');
const {
  getDayCloseDiscountedAmount,
  getDayCloseServiceReceivedAmount,
  getVisitPayloadForDayClose,
  isDayCloseBarterVisit,
  isDayCloseCancelledVisit,
  isDayCloseCertificateVisit,
  isDayClosePackageVisit,
  normalizeDayCloseDate,
} = require('../utils/financeHelpers');
const { withStoredId } = require('../utils/crudHelpers');
const { recordAuditLog } = require('./loggingService');

const Decimal = Prisma.Decimal;

const EMPLOYEE_EARNING_INCLUDE = {
  employee: true,
  payout: true,
};

const VISIT_WITH_EARNING_INCLUDE = {
  client: true,
  employee: true,
  service: true,
  employeeEarnings: {
    include: EMPLOYEE_EARNING_INCLUDE,
    orderBy: { id: 'asc' },
  },
};

const EARNING_SOURCE_VISIT = 'VISIT';
const EARNING_SOURCE_PACKAGE_SALE = 'PACKAGE_SALE';

const decimal = (value) => new Decimal(value ?? 0);

const normalizeDecimal = (value) => decimal(value).toDecimalPlaces(2);

const decimalEquals = (left, right) => normalizeDecimal(left).equals(normalizeDecimal(right));

const stateConflictError = (message) => {
  const error = new Error(message);
  error.status = 409;
  return error;
};

const validateCommissionPercent = (employee) => {
  if (isOwnerCompensation(employee)) return normalizeDecimal(0);
  if (!employee) {
    return normalizeDecimal(40);
  }
  const rawRate = employee.commissionRate;
  if (rawRate === null || rawRate === undefined || Number.isNaN(Number(rawRate))) {
    return normalizeDecimal(40);
  }

  const commissionPercent = normalizeDecimal(rawRate);
  if (commissionPercent.isNegative() || commissionPercent.gt(100)) {
    return normalizeDecimal(40);
  }

  return commissionPercent;
};

const serializeEmployeeEarning = (earning) => {
  if (!earning) return null;
  return {
    ...withStoredId(earning),
    actualPrice: String(earning.actualPrice),
    amount: String(earning.amount),
    commissionPercent: String(earning.commissionPercent),
    clientPackage: earning.clientPackage ? withStoredId(earning.clientPackage) : undefined,
    employee: earning.employee ? withStoredId(earning.employee) : undefined,
    payout: earning.payout
      ? {
          ...withStoredId(earning.payout),
          amount: String(earning.payout.amount),
        }
      : null,
  };
};

const serializeVisitWithEarning = (visit) => {
  const stored = withStoredId(visit);
  if (!stored) return stored;
  const employeeEarnings = Array.isArray(visit.employeeEarnings)
    ? visit.employeeEarnings.map(serializeEmployeeEarning)
    : [];
  return {
    ...stored,
    employeeEarning: employeeEarnings[0] ?? serializeEmployeeEarning(visit.employeeEarning),
    employeeEarnings,
  };
};

const isCompletedEarningEligibleVisit = (visitPayload) => {
  if (!visitPayload || visitPayload.recordType === 'operation') {
    return false;
  }
  if (isDayClosePackageVisit(visitPayload)) {
    return false;
  }
  return !isDayCloseCancelledVisit(visitPayload) && !isDayCloseBarterVisit(visitPayload);
};

const getActualPriceForEarning = (visitPayload) => {
  if (isDayClosePackageVisit(visitPayload) || isDayCloseCertificateVisit(visitPayload)) {
    return normalizeDecimal(Math.max(0, getDayCloseDiscountedAmount(visitPayload)));
  }
  return normalizeDecimal(Math.max(0, getDayCloseServiceReceivedAmount(visitPayload)));
};

const resolveActualPriceForEarning = async (tx, visitPayload) => {
  if (isDayClosePackageVisit(visitPayload)) {
    const packageId = Number(visitPayload?.packageUsageId);
    if (Number.isInteger(packageId) && packageId > 0) {
      const clientPackage = await tx.clientPackage.findUnique({ where: { id: packageId } });
      const packagePayload =
        clientPackage?.payload && typeof clientPackage.payload === 'object'
          ? clientPackage.payload
          : {};
      const packagePrice = Number(clientPackage?.price ?? packagePayload.price) || 0;
      const totalVisits = Number(clientPackage?.totalVisits ?? packagePayload.totalVisits) || 0;

      if (packagePrice > 0 && totalVisits > 0) {
        return normalizeDecimal(packagePrice / totalVisits);
      }
    }

    return getActualPriceForEarning(visitPayload);
  }
  return getActualPriceForEarning(visitPayload);
};

const calculateEmployeeAmount = (actualPrice, commissionPercent) =>
  normalizeDecimal(decimal(actualPrice).mul(decimal(commissionPercent)).div(100));

const isPairService = (serviceName = '') => {
  const normalized = String(serviceName).toLowerCase();
  return (
    normalized.includes('dwojga') ||
    normalized.includes('dwie osoby') ||
    normalized.includes('2 osoby') ||
    normalized.includes('двоих') ||
    normalized.includes('двоем') ||
    normalized.includes('парн') ||
    normalized.includes('pair') ||
    normalized.includes('couple') ||
    normalized.includes('dla 2') ||
    normalized.includes('для 2')
  );
};

const getExpectedParticipantCountForVisitPayload = (visitPayload = {}) => {
  if(visitPayload.secondMasterMode === "standby") return 1;
  const serviceName = String(visitPayload?.service ?? visitPayload?.serviceName ?? '');
  const savedParticipants = Array.isArray(visitPayload?.parallelEmployees)
    ? visitPayload.parallelEmployees
    : Array.isArray(visitPayload?.employees)
      ? visitPayload.employees
      : [];
  const isPair =
    Boolean(visitPayload?.isParallel) ||
    Number(visitPayload?.parallelParticipants) > 1 ||
    savedParticipants.length > 1 ||
    Boolean(visitPayload?.secondaryMaster ?? visitPayload?.secondMaster ?? visitPayload?.parallelMaster) ||
    isPairService(serviceName);

  return isPair
    ? Math.max(2, Number(visitPayload?.parallelParticipants) || savedParticipants.length || 2)
    : 1;
};

const isLegacyNataliMaxPairedCashVisit = (visitPayload = {}) => {
  const visitDate = normalizeDayCloseDate(visitPayload?.date);
  if (visitDate !== '2026-08-06') return false;
  if (isDayClosePackageVisit(visitPayload) || isDayCloseCertificateVisit(visitPayload)) return false;

  const masterNorm = normalizeMasterNameKey(visitPayload?.master ?? visitPayload?.employeeName);
  const serviceNorm = normalizeMasterNameKey(visitPayload?.service ?? visitPayload?.serviceName);
  const paymentNorm = normalizeMasterNameKey(visitPayload?.payment ?? visitPayload?.paymentMethod);
  const isNataliOrMax =
    masterNorm.includes('natali') ||
    masterNorm.includes('natalia') ||
    masterNorm.includes('natasha') ||
    masterNorm.includes('натал') ||
    masterNorm.includes('наташ') ||
    masterNorm.includes('max') ||
    masterNorm.includes('макс');
  const isMassage =
    serviceNorm.includes('masa') ||
    serviceNorm.includes('masaz') ||
    serviceNorm.includes('massaz') ||
    serviceNorm.includes('massage') ||
    serviceNorm.includes('массаж') ||
    serviceNorm.includes('масаж');
  const isCash =
    paymentNorm.includes('got') ||
    paymentNorm.includes('gotowka') ||
    paymentNorm.includes('cash') ||
    paymentNorm.includes('нал') ||
    paymentNorm.includes('готів');
  const actualPrice = Number(getActualPriceForEarning(visitPayload)) || 0;

  return isNataliOrMax && isMassage && isCash && actualPrice > 0;
};

const withLegacyPairRepairPayload = (visit, visitPayload) => ({
  ...visit,
  payload: {
    ...(visit?.payload && typeof visit.payload === 'object' ? visit.payload : {}),
    ...visitPayload,
    isParallel: true,
    parallelParticipants: 2,
    service: visitPayload.service || 'Masaż dla dwojga',
  },
});

const normalizeMasterNameKey = (value = '') =>
  String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/ł/g, 'l')
    .replace(/[^a-zа-я0-9]/g, '');

const resolveEmployeeByMasterName = async (tx, rawName = '') => {
  const name = String(rawName ?? '').trim();
  if (!name) return null;

  let employee = await tx.employee.findFirst({ where: { name } });
  if (employee) return employee;

  employee = await tx.employee.findFirst({
    where: { name: { equals: name, mode: 'insensitive' } },
  });
  if (employee) return employee;

  const employees = await tx.employee.findMany();
  const targetKey = normalizeMasterNameKey(name);

  employee = employees.find((emp) => {
    const empKey = normalizeMasterNameKey(emp.name);
    return (
      empKey === targetKey ||
      empKey.startsWith(targetKey) ||
      targetKey.startsWith(empKey)
    );
  });

  return employee ?? null;
};

const resolveFirstEmployeeByMasterNames = async (tx, names = []) => {
  for (const name of names) {
    const employee = await resolveEmployeeByMasterName(tx, name);
    if (employee) return employee;
  }
  return null;
};

const resolveSecondaryMasterForPair = async (tx, primaryMasterName = '') => {
  const primaryEmp = await resolveEmployeeByMasterName(tx, primaryMasterName);
  const primaryNorm = normalizeMasterNameKey(primaryEmp?.name || primaryMasterName);
  const isPrimaryMax = primaryNorm.includes('max') || primaryNorm.includes('макс');
  const isPrimaryNatali =
    primaryNorm.includes('natali') ||
    primaryNorm.includes('natalia') ||
    primaryNorm.includes('natasha') ||
    primaryNorm.includes('натал') ||
    primaryNorm.includes('наташ');
  const isPrimaryAlena =
    primaryNorm.includes('ален') ||
    primaryNorm.includes('alena') ||
    primaryNorm.includes('alona') ||
    primaryNorm.includes('alicj');

  if (isPrimaryNatali) {
    const max = await resolveFirstEmployeeByMasterNames(tx, ['Макс', 'Максим', 'Max']);
    if (max) return max;
  }

  if (isPrimaryMax) {
    const natali = await resolveFirstEmployeeByMasterNames(tx, [
      'Natali',
      'Natalia',
      'Натали',
      'Наталья',
      'Наташа',
    ]);
    if (natali) return natali;

    const alona = await resolveFirstEmployeeByMasterNames(tx, ['Алена', 'Alena', 'Alona', 'Alicja']);
    if (alona) return alona;
  }

  if (isPrimaryAlena) {
    const max = await resolveFirstEmployeeByMasterNames(tx, ['Макс', 'Максим', 'Max']);
    if (max) return max;
  }

  const allEmployees = await tx.employee.findMany({ orderBy: { id: 'asc' } });
  const fallbackEmp = allEmployees.find((emp) => {
    if (primaryEmp && emp.id === primaryEmp.id) return false;
    const empNorm = normalizeMasterNameKey(emp.name);
    return !empNorm.includes('ольг') && !empNorm.includes('olh') && !empNorm.includes('olg');
  });

  return fallbackEmp || allEmployees.find((emp) => !primaryEmp || emp.id !== primaryEmp.id) || null;
};

const normalizeVisitParticipants = async (tx, visitPayload = {}, {allowLegacyPairInference = true} = {}) => {
  const rawParticipants = Array.isArray(visitPayload.parallelEmployees)
    ? visitPayload.parallelEmployees
    : Array.isArray(visitPayload.employees)
      ? visitPayload.employees
      : [];

  const participants = rawParticipants
    .map((participant) => ({
      employeeId: Number(participant?.employeeId) || null,
      name: String(participant?.name ?? participant?.master ?? '').trim(),
      shareAmount:
        participant?.shareAmount !== undefined && participant?.shareAmount !== null
          ? normalizeDecimal(Math.max(0, Number(participant.shareAmount) || 0))
          : null,
    }))
    .filter((participant) => participant.employeeId || participant.name);

  let primaryMaster = String(visitPayload?.master ?? visitPayload?.employeeName ?? '').trim();
  const secondaryMaster = String(
    visitPayload?.secondaryMaster ?? visitPayload?.secondMaster ?? visitPayload?.parallelMaster ?? '',
  ).trim();

  if (participants.length === 0) {
    const primaryEmployeeId = Number(visitPayload?.employeeId) || null;
    if (!primaryMaster && primaryEmployeeId && tx) {
      const primaryEmployee = await tx.employee.findUnique({ where: { id: primaryEmployeeId } });
      primaryMaster = String(primaryEmployee?.name ?? '').trim();
    }

    if (primaryMaster || primaryEmployeeId) {
      participants.push({
        employeeId: primaryEmployeeId,
        name: primaryMaster,
        shareAmount: null,
      });
    }
    if (secondaryMaster && secondaryMaster.toLowerCase() !== primaryMaster.toLowerCase()) {
      participants.push({
        employeeId: Number(visitPayload?.secondaryEmployeeId) || null,
        name: secondaryMaster,
        shareAmount: null,
      });
    }
  } else if (secondaryMaster && !participants.some((p) => p.name.toLowerCase() === secondaryMaster.toLowerCase())) {
    participants.push({
      employeeId: Number(visitPayload?.secondaryEmployeeId) || null,
      name: secondaryMaster,
      shareAmount: null,
    });
  }

  const serviceName = String(visitPayload?.service ?? visitPayload?.serviceName ?? '');
  const isPair =
    Boolean(visitPayload?.isParallel) ||
    Number(visitPayload?.parallelParticipants) > 1 ||
    Boolean(secondaryMaster) ||
    isPairService(serviceName);

  if (isPair && participants.length === 1 && tx && allowLegacyPairInference) {
    const secondaryEmp = await resolveSecondaryMasterForPair(tx, participants[0].name);
    if (secondaryEmp) {
      participants.push({
        employeeId: secondaryEmp.id,
        name: secondaryEmp.name,
        shareAmount: null,
      });
    }
  }

  const participantCount = isPair ? Math.max(2, participants.length) : Math.max(1, participants.length);

  const seen = new Set();
  const uniqueParticipants = participants.filter((participant) => {
    const key = participant.employeeId ? `id:${participant.employeeId}` : `name:${participant.name.toLowerCase()}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  return {
    participantCount,
    participants: uniqueParticipants,
  };
};

const resolveEmployeeForVisitParticipant = async (tx, participant) => {
  const employeeId = Number(participant?.employeeId);
  if (Number.isInteger(employeeId) && employeeId > 0) {
    const employee = await tx.employee.findUnique({ where: { id: employeeId } });
    if (employee) return employee;
  }

  const master = String(participant?.name ?? '').trim();
  if (master) {
    const employee = await resolveEmployeeByMasterName(tx, master);
    if (employee) return employee;
  }

  return null;
};

const getClientPackagePayload = (clientPackage) =>
  clientPackage?.payload && typeof clientPackage.payload === 'object'
    ? clientPackage.payload
    : {};

const resolveEmployeeForClientPackage = async (tx, clientPackage, payload = {}) => {
  const employeeId = Number(clientPackage?.employeeId ?? payload?.employeeId);
  if (Number.isInteger(employeeId) && employeeId > 0) {
    const employee = await tx.employee.findUnique({ where: { id: employeeId } });
    if (employee) return employee;
  }

  const master = String(clientPackage?.master ?? payload?.master ?? payload?.employeeName ?? payload?.seller ?? '').trim();
  if (!master) return null;

  return resolveEmployeeByMasterName(tx, master);
};

const buildEmployeeEarningSnapshot = async (tx, visit) => {
  const snapshots = await buildEmployeeEarningSnapshots(tx, visit);
  return snapshots[0] ?? null;
};

const resolveExactPairEmployee = async (tx, participant) => {
  const name = normalizeEmployeeName(participant.name);
  if (participant.employeeId) {
    const employee = await tx.employee.findUnique({where: {id: Number(participant.employeeId)}});
    const aliases = Array.isArray(employee?.payload?.aliases) ? employee.payload.aliases : [];
    return employee && (!name || [employee.name, ...aliases].map(normalizeEmployeeName).includes(name)) ? employee : null;
  }
  if (!name) return null;
  const employees = await tx.employee.findMany();
  const matches = employees.filter((employee) => {
    const aliases = Array.isArray(employee?.payload?.aliases) ? employee.payload.aliases : [];
    return [employee.name, ...aliases].map(normalizeEmployeeName).includes(name);
  });
  return matches.length === 1 ? matches[0] : null;
};

const buildEmployeeEarningSnapshots = async (tx, visit, existingEarnings = [], {catalogPairRates = true, strictParticipants = false, scheduledBasis = false} = {}) => {
  const visitPayload = getVisitPayloadForDayClose(visit);
  if (!isCompletedEarningEligibleVisit(visitPayload)) {
    return [];
  }

  const standby = visitPayload.secondMasterMode === "standby";
  const useIndividualPairRates = standby || (catalogPairRates && isPairService(visitPayload.service));
  const { participantCount, participants } = await normalizeVisitParticipants(tx, visitPayload, {
    allowLegacyPairInference: !standby && !useIndividualPairRates && !strictParticipants,
  });
  if (strictParticipants && participants.length !== (standby ? 1 : getExpectedParticipantCountForVisitPayload(visitPayload))) {
    throw Object.assign(new Error('Укажите всех мастеров визита.'), {status: 422});
  }
  if (useIndividualPairRates && participants.length !== (standby ? 1 : 2)) {
    throw Object.assign(new Error('Для парного массажа выберите двух разных мастеров.'), {status: 422});
  }
  // Load the CRM catalogue only when the new pair needs a new earning. Existing
  // pair bases remain snapshots even when the customer price or catalogue changes.
  let pairServices;
  const resolveIndividualBasis = async (employee, existing, commissionPercent) => {
    if (existing?.actualPrice != null) return normalizeDecimal(existing.actualPrice);
    if (commissionPercent.isZero()) return normalizeDecimal(0);
    pairServices ??= tx.service.findMany();
    return normalizeDecimal(resolvePairPayrollBasis(await pairServices, employee, visitPayload.duration ?? visitPayload.durationMinutes));
  };
  // Accrued wages use the agreed service price, independently of client receipt/debt.
  const totalActualPrice = scheduledBasis || existingEarnings.some((earning) => earning.calendarEntryId != null)
    ? normalizeDecimal(decimal(visitPayload.amount).mul(decimal(100).minus(decimal(visitPayload.discount || 0))).div(100))
    : await resolveActualPriceForEarning(tx, visitPayload);
  const totalParticipantShares = participants.reduce(
    (total, participant) =>
      participant.shareAmount
        ? total.plus(decimal(participant.shareAmount))
        : total,
    decimal(0),
  );
  const defaultParticipantPrice =
    participantCount > 1
      ? normalizeDecimal(decimal(totalActualPrice).div(participantCount))
      : totalActualPrice;

  const snapshots = await Promise.all(
    participants.map(async (participant) => {
      const employee = useIndividualPairRates || strictParticipants
        ? await resolveExactPairEmployee(tx, participant)
        : await resolveEmployeeForVisitParticipant(tx, participant, visit, visitPayload);
      if (!employee) {
        if (useIndividualPairRates || strictParticipants) throw Object.assign(new Error('Не удалось однозначно определить мастера визита.'), {status: 422});
        return null;
      }
      const existing = existingEarnings.find((earning) => Number(earning.employeeId) === Number(employee.id));
      if (strictParticipants && !existing && !isOwnerCompensation(employee) &&
          (employee.commissionRate == null || !Number.isFinite(Number(employee.commissionRate)) ||
           Number(employee.commissionRate) < 0 || Number(employee.commissionRate) > 100)) {
        throw Object.assign(new Error('Не указана ставка мастера.'), {status: 422});
      }
      // A completed visit retains its original commission even if its payment
      // is corrected later. New participants use their current terms.
      const commissionPercent = existing
        ? validateCommissionPercent({commissionRate: existing.commissionPercent})
        : validateCommissionPercent(employee);
      const actualPrice = useIndividualPairRates
        ? await resolveIndividualBasis(employee, existing, commissionPercent)
        : participant.shareAmount && totalParticipantShares.gt(0)
          ? normalizeDecimal(
              decimal(totalActualPrice)
                .mul(decimal(participant.shareAmount))
                .div(totalParticipantShares),
            )
          : defaultParticipantPrice;
      const amount = calculateEmployeeAmount(actualPrice, commissionPercent);

      return {
        actualPrice,
        amount,
        commissionPercent,
        employee,
        employeeId: employee.id,
        sourceType: EARNING_SOURCE_VISIT,
      };
    }),
  );

  if ((useIndividualPairRates || strictParticipants) && new Set(snapshots.map((snapshot) => snapshot?.employeeId)).size !== (standby ? 1 : useIndividualPairRates ? 2 : participantCount)) {
    throw Object.assign(new Error('Для парного массажа выберите двух разных мастеров.'), {status: 422});
  }
  return snapshots.filter(Boolean);
};

const buildPackageSaleEarningSnapshot = async (tx, clientPackage, existing = null) => {
  const payload = getClientPackagePayload(clientPackage);
  const hasSeller =
    Number(clientPackage?.employeeId ?? payload?.employeeId) > 0 ||
    String(clientPackage?.master ?? payload?.master ?? payload?.employeeName ?? payload?.seller ?? '').trim();
  if (!hasSeller) {
    return null;
  }

  const employee = await resolveEmployeeForClientPackage(tx, clientPackage, payload);
  if (!employee) return null;
  const commissionPercent = existing && Number(existing.employeeId) === Number(employee.id)
    ? validateCommissionPercent({commissionRate: existing.commissionPercent})
    : validateCommissionPercent(employee);
  const actualPrice = normalizeDecimal(Math.max(0, Number(clientPackage?.price ?? payload?.price) || 0));
  const amount = calculateEmployeeAmount(actualPrice, commissionPercent);

  return {
    actualPrice,
    amount,
    commissionPercent,
    employee,
    employeeId: employee.id,
    sourceType: EARNING_SOURCE_PACKAGE_SALE,
  };
};

const assertPaidEarningUnchanged = (existing, snapshot) => {
  const changed =
    Number(existing.employeeId) !== Number(snapshot.employeeId) ||
    !decimalEquals(existing.actualPrice, snapshot.actualPrice) ||
    !decimalEquals(existing.commissionPercent, snapshot.commissionPercent) ||
    !decimalEquals(existing.amount, snapshot.amount);

  if (changed) {
    throw stateConflictError(
      'This visit is already included in a payout. Cancel the payout before changing financial details.',
    );
  }
};

const unpaidEarningWhere = ({id, updatedAt}) => ({id, updatedAt, payoutId: null});

const mutateUnpaidEarning = async (tx, earning, data = undefined) => {
  const where = unpaidEarningWhere(earning);
  try {
    if (data === undefined) return await tx.employeeEarning.delete({where});
    return await tx.employeeEarning.update({where, data, include: EMPLOYEE_EARNING_INCLUDE});
  } catch (error) {
    if (error?.code === 'P2025') {
      throw stateConflictError('This earning changed during the operation. Refresh and try again.');
    }
    throw error;
  }
};

const syncEmployeeEarningForCompletedVisit = async (tx, req, visit, options = {}) => {
  const skipPaidConflicts = options.skipPaidConflicts === true;
  const existing = await tx.employeeEarning.findMany({
    where: { visitId: visit.id },
    include: EMPLOYEE_EARNING_INCLUDE,
    orderBy: { id: 'asc' },
  });
  // Legacy repair jobs must not recalculate historic rows using today's price list.
  const basis = options.resetCalendarPairBasis ? existing.map((earning) => ({...earning, actualPrice:null})) : existing;
  const snapshots = await buildEmployeeEarningSnapshots(tx, visit, basis, {catalogPairRates: !skipPaidConflicts});

  if (snapshots.length === 0) {
    if (existing.some((earning) => earning.payoutId)) {
      if (skipPaidConflicts) {
        return null;
      }
      throw stateConflictError(
        'This visit is already included in a payout. Cancel the payout before removing the earning.',
      );
    }
    for (const earning of existing) {
      const deleted = await mutateUnpaidEarning(tx, earning);
      await recordAuditLog(tx, req, {
        action: 'delete employee earning',
        after: null,
        before: serializeEmployeeEarning(earning),
        entity: 'EmployeeEarning',
        entityId: deleted.id,
      });
    }
    return null;
  }

  for (const earning of existing.filter((item) => item.payoutId)) {
    const snapshot = snapshots.find((item) => Number(item.employeeId) === Number(earning.employeeId));
    if (!snapshot) {
      if (skipPaidConflicts) {
        continue;
      }
      throw stateConflictError(
        'This visit is already included in a payout. Cancel the payout before changing financial details.',
      );
    }
    if (!skipPaidConflicts) {
      assertPaidEarningUnchanged(earning, snapshot);
    }
  }

  const synced = [];
  const sourceCalendarEntryId = existing.find((earning) => earning.calendarEntryId != null)?.calendarEntryId;
  const snapshotEmployeeIds = new Set(snapshots.map((snapshot) => Number(snapshot.employeeId)));

  for (const earning of existing) {
    if (!earning.payoutId && !snapshotEmployeeIds.has(Number(earning.employeeId))) {
      const deleted = await mutateUnpaidEarning(tx, earning);
      await recordAuditLog(tx, req, {
        action: 'delete employee earning',
        after: null,
        before: serializeEmployeeEarning(earning),
        entity: 'EmployeeEarning',
        entityId: deleted.id,
      });
    }
  }

  for (const snapshot of snapshots) {
    const matching = existing.find((earning) => Number(earning.employeeId) === Number(snapshot.employeeId));
    if (matching?.payoutId) {
      synced.push(matching);
      continue;
    }
    const data = {
      actualPrice: snapshot.actualPrice,
      amount: snapshot.amount,
      commissionPercent: snapshot.commissionPercent,
      employeeId: snapshot.employeeId,
      sourceType: snapshot.sourceType,
    };

    const earning = matching
      ? await mutateUnpaidEarning(tx, matching, data)
      : await tx.employeeEarning.create({
          data: {
            ...data,
            visitId: visit.id,
            ...(sourceCalendarEntryId != null ? {calendarEntryId:sourceCalendarEntryId} : {}),
          },
          include: EMPLOYEE_EARNING_INCLUDE,
        });

    await recordAuditLog(tx, req, {
      action: matching ? 'update employee earning' : 'create employee earning',
      after: serializeEmployeeEarning(earning),
      before: matching ? serializeEmployeeEarning(matching) : null,
      entity: 'EmployeeEarning',
      entityId: earning.id,
    });
    synced.push(earning);
  }

  return synced[0] ?? null;
};

const syncEmployeeEarningForClientPackageSale = async (tx, req, clientPackage) => {
  const existing = await tx.employeeEarning.findUnique({
    where: { clientPackageId: clientPackage.id },
    include: EMPLOYEE_EARNING_INCLUDE,
  });
  const snapshot = await buildPackageSaleEarningSnapshot(tx, clientPackage);

  if (!snapshot) {
    if (existing?.payoutId) {
      throw stateConflictError(
        'This package sale is already included in a payout. Cancel the payout before removing the earning.',
      );
    }
    if (existing) {
      const deleted = await mutateUnpaidEarning(tx, existing);
      await recordAuditLog(tx, req, {
        action: 'delete package sale employee earning',
        after: null,
        before: serializeEmployeeEarning(existing),
        entity: 'EmployeeEarning',
        entityId: deleted.id,
      });
    }
    return null;
  }

  if (existing?.payoutId) {
    assertPaidEarningUnchanged(existing, snapshot);
    return existing;
  }

  const data = {
    actualPrice: snapshot.actualPrice,
    amount: snapshot.amount,
    commissionPercent: snapshot.commissionPercent,
    employeeId: snapshot.employeeId,
    sourceType: snapshot.sourceType,
  };

  const earning = existing
    ? await mutateUnpaidEarning(tx, existing, data)
    : await tx.employeeEarning.create({
        data: {
          ...data,
          clientPackageId: clientPackage.id,
        },
        include: EMPLOYEE_EARNING_INCLUDE,
      });

  await recordAuditLog(tx, req, {
    action: existing ? 'update package sale employee earning' : 'create package sale employee earning',
    after: serializeEmployeeEarning(earning),
    before: existing ? serializeEmployeeEarning(existing) : null,
    entity: 'EmployeeEarning',
    entityId: earning.id,
  });

  return earning;
};

const removeUnpaidEmployeeEarningForClientPackage = async (tx, req, clientPackageId) => {
  const earning = await tx.employeeEarning.findUnique({
    where: { clientPackageId },
    include: EMPLOYEE_EARNING_INCLUDE,
  });
  if (!earning) return null;
  if (earning.payoutId) {
    throw stateConflictError(
      'This package sale is already included in a payout. Cancel the payout before changing or deleting it.',
    );
  }

  const deleted = await mutateUnpaidEarning(tx, earning);
  await recordAuditLog(tx, req, {
    action: 'delete package sale employee earning',
    after: null,
    before: serializeEmployeeEarning(earning),
    entity: 'EmployeeEarning',
    entityId: deleted.id,
  });
  return deleted;
};

const assertVisitCanBeRemoved = async (tx, visitId) => {
  const earnings = await tx.employeeEarning.findMany({
    where: { visitId },
    include: EMPLOYEE_EARNING_INCLUDE,
  });
  if (earnings.some((earning) => earning.payoutId)) {
    throw stateConflictError(
      'This visit is already included in a payout. Cancel the payout before reverting or deleting it.',
    );
  }
};

const removeUnpaidEmployeeEarningForVisit = async (tx, req, visitId) => {
  const earnings = await tx.employeeEarning.findMany({
    where: { visitId },
    include: EMPLOYEE_EARNING_INCLUDE,
  });
  if (!earnings.length) return null;
  if (earnings.some((earning) => earning.payoutId)) {
    throw stateConflictError(
      'This visit is already included in a payout. Cancel the payout before reverting or deleting it.',
    );
  }

  const deleted = [];
  for (const earning of earnings) {
    const item = await mutateUnpaidEarning(tx, earning);
    await recordAuditLog(tx, req, {
      action: 'delete employee earning',
      after: null,
      before: serializeEmployeeEarning(earning),
      entity: 'EmployeeEarning',
      entityId: item.id,
    });
    deleted.push(item);
  }
  return deleted[0] ?? null;
};

const earningAmountSum = (earnings = []) =>
  earnings.reduce((sum, earning) => sum.plus(decimal(earning.amount)), decimal(0)).toDecimalPlaces(2);

const cleanupPackageVisitEarningsAndEnsureSales = async (tx) => {
  const clientPackages = await tx.clientPackage.findMany({
    where: {
      employeeEarning: {
        is: null,
      },
    },
    include: {
      employeeEarning: true,
    },
  });

  for (const clientPackage of clientPackages) {
    if (!clientPackage.employeeEarning) {
      await syncEmployeeEarningForClientPackageSale(tx, null, clientPackage);
    }
  }

  const visits = await tx.visit.findMany({
    include: VISIT_WITH_EARNING_INCLUDE,
  });

  for (const visit of visits) {
    const visitPayload = getVisitPayloadForDayClose(visit);
    if (isDayClosePackageVisit(visitPayload)) {
      for (const earning of visit.employeeEarnings ?? []) {
        if (!earning.payoutId) {
          await tx.employeeEarning.deleteMany({where: unpaidEarningWhere(earning)});
        }
      }
      continue;
    }
    if (!isCompletedEarningEligibleVisit(visitPayload)) continue;

    const isLegacyNataliMaxPair = isLegacyNataliMaxPairedCashVisit(visitPayload);
    const existingCount = Array.isArray(visit.employeeEarnings) ? visit.employeeEarnings.length : 0;
    const expectedCount = isLegacyNataliMaxPair ? 2 : getExpectedParticipantCountForVisitPayload(visitPayload);
    if (existingCount >= expectedCount) continue;

    await syncEmployeeEarningForCompletedVisit(tx, null, isLegacyNataliMaxPair
      ? withLegacyPairRepairPayload(visit, visitPayload)
      : visit, {
      skipPaidConflicts: true,
    });
  }
};

module.exports = {
  EMPLOYEE_EARNING_INCLUDE,
  VISIT_WITH_EARNING_INCLUDE,
  assertVisitCanBeRemoved,
  assertPaidEarningUnchanged,
  mutateUnpaidEarning,
  buildEmployeeEarningSnapshot,
  buildEmployeeEarningSnapshots,
  buildPackageSaleEarningSnapshot,
  calculateEmployeeAmount,
  cleanupPackageVisitEarningsAndEnsureSales,
  EARNING_SOURCE_PACKAGE_SALE,
  EARNING_SOURCE_VISIT,
  earningAmountSum,
  getActualPriceForEarning,
  isCompletedEarningEligibleVisit,
  serializeEmployeeEarning,
  serializeVisitWithEarning,
  removeUnpaidEmployeeEarningForClientPackage,
  removeUnpaidEmployeeEarningForVisit,
  stateConflictError,
  syncEmployeeEarningForClientPackageSale,
  syncEmployeeEarningForCompletedVisit,
  validateCommissionPercent,
};
