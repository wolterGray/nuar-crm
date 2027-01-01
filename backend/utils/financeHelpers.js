const { withStoredId, cleanOptionalString } = require('./crudHelpers');
const {isOwnerCompensation} = require('./employeeCompensation');

const objectPayload = (payload) =>
  payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : {};

const dayCloseToFinanceNumber = (value) => {
  const normalized =
    typeof value === 'string' ? value.replace(/\s+/g, '').replace(',', '.') : value;
  const number = Number(normalized);
  return Number.isFinite(number) ? number : 0;
};

const normalizeDayCloseText = (value) =>
  String(value ?? '')
    .trim()
    .toLowerCase()
    .replaceAll('ё', 'е')
    .replaceAll('ł', 'l')
    .replaceAll('ó', 'o')
    .replaceAll('ą', 'a')
    .replaceAll('ę', 'e')
    .replaceAll('ś', 's')
    .replaceAll('ć', 'c')
    .replaceAll('ń', 'n')
    .replaceAll('ż', 'z')
    .replaceAll('ź', 'z');

const normalizeDayClosePaymentMethod = (method) => {
  const value = normalizeDayCloseText(method);

  if (!value || value.includes('не указано') || value.includes('unknown')) {
    return 'unspecified';
  }
  if (value === 'mono' || value.includes('monobank') || (value.includes('mono') && !value.includes('monochrome'))) {
    return 'mono';
  }
  const isCash = ['gotowka', 'cash', 'нал', 'готів'].some((part) => value.includes(part));
  const isCard = ['terminal', 'терминал', 'термінал', 'karta', 'card', 'карта']
    .some((part) => value.includes(part));
  if (value === 'mixed' || (isCash && isCard)) return 'mixed';
  if (value.includes('ukr') || value.includes('укр')) return 'ukrainianCard';
  if (isCash) return 'cash';
  if (isCard) return 'card';
  if (value.includes('package') || value.includes('pakiet') || value.includes('пакет')) {
    return 'package';
  }
  if (
    value.includes('certificate') ||
    value.includes('certyfikat') ||
    value.includes('сертификат') ||
    value.includes('сертифікат')
  ) {
    return 'certificate';
  }
  if (value.includes('crypto') || value.includes('крипт')) {
    return 'crypto';
  }
  if (value.includes('blik')) {
    return 'blik';
  }
  if (value.includes('barter') || value.includes('бартер')) {
    return 'barter';
  }

  return 'unspecified';
};

const parseDayCloseDateParts = (value) => {
  const raw = String(value ?? '').trim();
  if (!raw) {
    return null;
  }

  const isoMatch = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    return {
      day: Number(isoMatch[3]),
      month: Number(isoMatch[2]),
      year: Number(isoMatch[1]),
    };
  }

  const appMatch = raw.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
  if (appMatch) {
    return {
      day: Number(appMatch[1]),
      month: Number(appMatch[2]),
      year: Number(appMatch[3]),
    };
  }

  const parsed = new Date(raw);
  if (!Number.isNaN(parsed.getTime())) {
    return {
      day: parsed.getDate(),
      month: parsed.getMonth() + 1,
      year: parsed.getFullYear(),
    };
  }

  return null;
};

const normalizeDayCloseDate = (value) => {
  const parts = parseDayCloseDateParts(value);
  if (!parts || !parts.year || !parts.month || !parts.day) {
    return String(value ?? '').trim();
  }

  return [
    String(parts.year).padStart(4, '0'),
    String(parts.month).padStart(2, '0'),
    String(parts.day).padStart(2, '0'),
  ].join('-');
};

const getRecordPayload = (record) => objectPayload(record?.payload);

const formatDateForDayClose = (value) => {
  if (!value) {
    return '';
  }

  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    return '';
  }

  return [
    String(date.getFullYear()).padStart(4, '0'),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');
};

const getVisitPayloadForDayClose = (visit) => {
  const payload = getRecordPayload(visit);
  const servicePayload = getRecordPayload(visit?.service);
  return {
    ...payload,
    id: visit?.id,
    date: payload.date || payload.inputDate || formatDateForDayClose(visit?.scheduledAt),
    recordType: visit?.recordType ?? payload.recordType,
    master: payload.master ?? payload.masterName ?? payload.employeeName ?? visit?.employee?.name ?? '',
    secondaryMaster: payload.secondaryMaster ?? payload.secondMaster ?? payload.parallelMaster ?? '',
    employeeId: payload.employeeId ?? visit?.employeeId ?? visit?.employee?.id ?? null,
    isParallel: payload.isParallel ?? servicePayload.isParallel ?? false,
    parallelParticipants: payload.parallelParticipants ?? servicePayload.parallelParticipants ?? 1,
    service: payload.service ?? payload.serviceName ?? visit?.service?.name ?? '',
    serviceId: payload.serviceId ?? visit?.serviceId ?? visit?.service?.id ?? null,
    amount: payload.amount ?? visit?.amount ?? 0,
    paidAmount: payload.paidAmount ?? visit?.paidAmount,
    client: payload.client ?? payload.clientName ?? visit?.client?.name ?? '',
    clientId: payload.clientId ?? visit?.clientId ?? visit?.client?.id ?? null,
  };
};

const getPackagePayloadForDayClose = (clientPackage) => ({
  ...getRecordPayload(clientPackage),
  id: clientPackage?.id,
  master: getRecordPayload(clientPackage).master ?? getRecordPayload(clientPackage).employeeName,
  employeeId: clientPackage?.employeeId ?? getRecordPayload(clientPackage).employeeId,
  totalVisits: clientPackage?.totalVisits ?? getRecordPayload(clientPackage).totalVisits,
  price: clientPackage?.price ?? getRecordPayload(clientPackage).price,
  purchaseDate: clientPackage?.purchaseDate ?? getRecordPayload(clientPackage).purchaseDate,
  payment: clientPackage?.payment ?? getRecordPayload(clientPackage).payment,
});

const isSameDayCloseDate = (value, date) => normalizeDayCloseDate(value) === date;

const isDayCloseCancelledVisit = (visit) =>
  ['cancelled', 'canceled', 'no_show'].includes(
    normalizeDayCloseText(visit?.status).replace('-', '_'),
  );

const isDayClosePackageVisit = (visit) =>
  Boolean(visit?.packageUsageId) ||
  Number(visit?.packageSessionsUsed) > 0 ||
  (Boolean(String(visit?.payment ?? '').trim()) &&
    normalizeDayClosePaymentMethod(visit?.payment) === 'package');

const isDayCloseCertificateVisit = (visit) =>
  Boolean(String(visit?.payment ?? '').trim()) &&
  normalizeDayClosePaymentMethod(visit?.payment) === 'certificate';

const isDayCloseBarterVisit = (visit) =>
  Boolean(String(visit?.payment ?? '').trim()) &&
  normalizeDayClosePaymentMethod(visit?.payment) === 'barter';

const hasExplicitDayClosePaidAmount = (visit) =>
  visit?.paidAmount !== undefined &&
  visit?.paidAmount !== null &&
  String(visit.paidAmount).trim() !== '';

const getDayCloseRecordedPayment = (visit) => {
  if (hasExplicitDayClosePaidAmount(visit)) {
    return Math.max(0, dayCloseToFinanceNumber(visit.paidAmount));
  }
  if (normalizeDayClosePaymentMethod(visit?.payment) !== 'mixed') return null;

  const cash = dayCloseToFinanceNumber(visit.cashAmount);
  const card = dayCloseToFinanceNumber(visit.cardAmount);
  return cash >= 0 && card >= 0 && cash + card > 0 ? cash + card : null;
};

const getDayCloseGrossAmount = (visit) => dayCloseToFinanceNumber(visit?.amount);
const getDayCloseTipAmount = (visit) => Math.max(0, dayCloseToFinanceNumber(visit?.tip));
const getDayCloseExtraAmount = (visit) => Math.max(0, dayCloseToFinanceNumber(visit?.extra));
const getDayCloseDebtAmount = (visit) => Math.max(0, dayCloseToFinanceNumber(visit?.debt));

const getDayCloseStandardDiscountedAmount = (visit) => {
  const amount = getDayCloseGrossAmount(visit);
  const discount = dayCloseToFinanceNumber(visit?.discount);
  return Math.max(0, amount - amount * (discount / 100));
};

const getDayCloseDiscountedAmount = (visit) =>
  getDayCloseRecordedPayment(visit) ?? getDayCloseStandardDiscountedAmount(visit);

const getDayCloseServiceReceivedAmount = (visit) => {
  if (
    isDayCloseCancelledVisit(visit) ||
    isDayClosePackageVisit(visit) ||
    isDayCloseCertificateVisit(visit) ||
    isDayCloseBarterVisit(visit)
  ) {
    return 0;
  }

  return getDayCloseRecordedPayment(visit) ??
    Math.max(0, getDayCloseStandardDiscountedAmount(visit) - getDayCloseDebtAmount(visit));
};

const getDayCloseVisitReceivedAmount = (visit) => {
  if (isDayCloseCancelledVisit(visit)) {
    return 0;
  }

  if (visit?.recordType === 'operation') {
    if (isDayCloseExpenseOperation(visit)) return 0;
    return Math.max(0, getDayCloseExtraAmount(visit) || getDayCloseGrossAmount(visit));
  }

  return (
    getDayCloseServiceReceivedAmount(visit) +
    getDayCloseTipAmount(visit) +
    getDayCloseExtraAmount(visit)
  );
};

const getDayClosePlatformCommission = (visit) => {
  if (
    isDayCloseCancelledVisit(visit) ||
    isDayClosePackageVisit(visit) ||
    isDayCloseCertificateVisit(visit) ||
    isDayCloseBarterVisit(visit)
  ) {
    return 0;
  }

  if (visit?.commissionType === 'Booksy 45%') {
    const discountedAmount = getDayCloseDiscountedAmount(visit);
    const netAmount = Math.floor(discountedAmount - discountedAmount * 0.45 * 1.23);
    return Math.max(0, discountedAmount - Math.max(0, netAmount));
  }

  return Math.max(0, dayCloseToFinanceNumber(visit?.commission));
};

const getDayCloseEmployeeRate = (employees = [], employeeName = '') => {
  const employee = employees.find((item) => item.name === employeeName);
  return isOwnerCompensation(employee) ? 0 : dayCloseToFinanceNumber(employee?.commissionRate);
};

const isPairDayCloseService = (serviceName = '') => {
  const normalized = String(serviceName).toLowerCase();
  return (
    normalized.includes('dwojga') ||
    normalized.includes('двоих') ||
    normalized.includes('парн') ||
    normalized.includes('pair') ||
    normalized.includes('dla 2') ||
    normalized.includes('для 2')
  );
};

const getDayCloseVisitMasters = (visit) => {
  const payload = getRecordPayload(visit);
  const participants = Array.isArray(visit?.parallelEmployees)
    ? visit.parallelEmployees
    : Array.isArray(payload.parallelEmployees)
      ? payload.parallelEmployees
      : [];
  const names = participants
    .map((participant) => String(participant?.name ?? participant?.master ?? '').trim())
    .filter(Boolean);
  const secondaryMaster = String(
    visit?.secondaryMaster ?? payload.secondaryMaster ?? payload.secondMaster ?? payload.parallelMaster ?? '',
  ).trim();
  const primaryMaster = String(visit?.master ?? payload.master ?? payload.employeeName ?? '').trim();

  if (secondaryMaster) names.push(secondaryMaster);
  if (primaryMaster) names.unshift(primaryMaster);

  return [...new Set(names.filter(Boolean))];
};

const getDayCloseEmployeePayout = (visit, employees = []) => {
  if (isDayCloseCancelledVisit(visit) || isDayCloseBarterVisit(visit)) {
    return 0;
  }

  const serviceName = String(visit?.service ?? visit?.serviceName ?? '').toLowerCase();
  const isPair =
    Boolean(visit?.isParallel) ||
    Boolean(visit?.secondaryMaster) ||
    Number(visit?.parallelParticipants) > 1 ||
    isPairDayCloseService(serviceName);

  const participantCount = isPair ? Math.max(2, Number(visit?.parallelParticipants) || 2) : 1;

  const rate = getDayCloseEmployeeRate(employees, visit?.master);
  const fullBase =
    isDayClosePackageVisit(visit) || isDayCloseCertificateVisit(visit)
      ? getDayCloseDiscountedAmount(visit)
      : getDayCloseServiceReceivedAmount(visit);

  const base = fullBase / participantCount;

  return Math.round(Math.max(0, base) * (rate / 100));
};

const getDayClosePackageSaleEmployeePayout = (clientPackage, employees = []) => {
  const seller = clientPackage?.master || employees.find((employee) => Number(employee.id) === Number(clientPackage?.employeeId))?.name;
  const rate = getDayCloseEmployeeRate(employees, seller);
  return Math.round(Math.max(0, dayCloseToFinanceNumber(clientPackage?.price)) * (rate / 100));
};

// A partial paired ledger must retain its saved participant costs and estimate
// only the missing ones. Numeric totals remain supported for existing callers.
const getDayClosePayoutEstimate = (visit, employees, recorded) => {
  const standby = visit.secondMasterMode === 'standby';
  const standbyAmount = standby && visit.standbyCompensation != null && visit.standbyCompensation !== '' && Number.isFinite(Number(visit.standbyCompensation)) && Number(visit.standbyCompensation) >= 0 ? Number(visit.standbyCompensation) : null;
  if (isDayClosePackageVisit(visit) || isDayCloseBarterVisit(visit)) return {amount: standbyAmount ?? 0, provisional: standby && standbyAmount === null};
  if (typeof recorded === 'number' && Number.isFinite(recorded)) {
    return {amount: recorded + (standbyAmount ?? 0), provisional: standby && standbyAmount === null};
  }
  const rows = Array.isArray(recorded) ? recorded : [];
  const names = getDayCloseVisitMasters(visit);
  const primary = employees.find((employee) => Number(employee.id) === Number(visit.employeeId))?.name;
  if (!names.length && primary) names.push(primary);
  const paired = Boolean(visit.isParallel || visit.secondaryMaster) ||
    Number(visit.parallelParticipants) > 1 || names.length > 1 || isPairDayCloseService(visit.service);
  const expected = standby ? 1 : paired ? Math.max(2, names.length, Number(visit.parallelParticipants) || 2) : Math.max(1, names.length);
  const amount = rows.reduce((sum, row) => sum + dayCloseToFinanceNumber(row.amount), standbyAmount ?? 0);
  if (rows.length >= expected) return {amount, provisional: standby && standbyAmount === null};
  if(standby) return {amount, provisional: true};
  const missing = names.filter((name) => {
    const employee = employees.find((item) => item.name === name);
    return !rows.some((row) => employee?.id != null && Number(row.employeeId) === Number(employee.id));
  });
  const estimated = missing.slice(0, expected - rows.length).reduce((sum, name) =>
    sum + getDayCloseEmployeePayout({...visit, master: name, isParallel: paired, parallelParticipants: expected}, employees), 0);
  return {amount: amount + estimated, provisional: true};
};

const isDayCloseCompletedVisit = (visit) => {
  if (isDayCloseCancelledVisit(visit)) {
    return false;
  }

  if (visit?.recordType === 'operation') {
    return true;
  }

  return visit?.status === 'completed' || visit?.isPlanned === false;
};

const isDayCloseExpenseOperation = (visit) =>
  visit?.recordType === 'operation' &&
  (normalizeDayCloseText(visit.service).includes('расход') ||
    normalizeDayCloseText(visit.service).includes('expense') ||
    dayCloseToFinanceNumber(visit.extra) < 0 ||
    dayCloseToFinanceNumber(visit.amount) < 0);

const getDayCloseExpenseAmount = (visit) =>
  Math.abs(dayCloseToFinanceNumber(visit.extra) || dayCloseToFinanceNumber(visit.amount));

const buildServerDayCloseJournal = ({
  clientPackages = [],
  employees = [],
  packageSaleEarnings = new Map(),
  visitEarnings = new Map(),
  visits = [],
}) => {
  const completedVisits = visits.filter(isDayCloseCompletedVisit);
  const completedAppointments = completedVisits.filter((visit) => visit.recordType !== 'operation');
  const financialOperations = completedVisits.filter((visit) => visit.recordType === 'operation');
  const incomeOperations = financialOperations.filter((visit) => !isDayCloseExpenseOperation(visit));
  const expenseOperations = financialOperations.filter(isDayCloseExpenseOperation);
  const paymentsByMethod = {
    cash: 0,
    card: 0,
    mixed: 0,
    ukrainianCard: 0,
    mono: 0,
    package: 0,
    certificate: 0,
    crypto: 0,
    blik: 0,
    barter: 0,
    unspecified: 0,
  };
  const paymentRecordsByMethod = Object.fromEntries(
    Object.keys(paymentsByMethod).map((key) => [key, 0]),
  );

  const addPayment = (method, amount) => {
    paymentsByMethod[method] = (paymentsByMethod[method] ?? 0) + amount;
    paymentRecordsByMethod[method] = (paymentRecordsByMethod[method] ?? 0) + 1;
  };

  const addReceipt = (record, received, splitTotal = received) => {
    const method = normalizeDayClosePaymentMethod(record.payment);
    if (method === 'mixed') {
      const cash = dayCloseToFinanceNumber(record.cashAmount);
      const card = dayCloseToFinanceNumber(record.cardAmount);
      const cents = (amount) => Math.round(amount * 100);
      if (cash >= 0 && card >= 0 && splitTotal > 0 && cents(cash) + cents(card) === cents(splitTotal)) {
        if (cash > 0) addPayment('cash', cash);
        if (card > 0) addPayment('card', card);
        const unallocated = cents(received - splitTotal) / 100;
        if (unallocated > 0) addPayment('mixed', unallocated);
        return;
      }
    }
    addPayment(method, received);
  };

  for (const visit of completedAppointments) {
    addReceipt(visit, getDayCloseVisitReceivedAmount(visit), getDayCloseServiceReceivedAmount(visit));
  }

  for (const operation of incomeOperations) {
    addReceipt(operation, getDayCloseVisitReceivedAmount(operation));
  }

  for (const item of clientPackages) {
    addReceipt(item, Math.max(0, dayCloseToFinanceNumber(item.price)));
  }

  const serviceReceived = completedAppointments.reduce(
    (sum, visit) => sum + getDayCloseVisitReceivedAmount(visit),
    0,
  );
  const packageIncome = clientPackages.reduce(
    (sum, item) => sum + Math.max(0, dayCloseToFinanceNumber(item.price)),
    0,
  );
  const operationsIncome = incomeOperations.reduce(
    (sum, visit) => sum + getDayCloseVisitReceivedAmount(visit),
    0,
  );
  const expenses = expenseOperations.reduce((sum, visit) => sum + getDayCloseExpenseAmount(visit), 0);
  // Only expenses explicitly paid from the studio drawer reduce cash. Legacy
  // cash expenses may have been paid personally and are never inferred.
  const cashDrawerExpenses = expenseOperations.reduce((sum, visit) =>
    sum + (visit.cashDrawerExpense === true && normalizeDayClosePaymentMethod(visit.payment) === 'cash'
      ? getDayCloseExpenseAmount(visit) : 0), 0);
  const expensePaymentsByMethod = {};
  for (const visit of expenseOperations) {
    const method = normalizeDayClosePaymentMethod(visit.payment);
    expensePaymentsByMethod[method] = (expensePaymentsByMethod[method] ?? 0) + getDayCloseExpenseAmount(visit);
  }
  const platformCommission = completedAppointments.reduce(
    (sum, visit) => sum + getDayClosePlatformCommission(visit),
    0,
  );
  const packageSalePayouts = clientPackages.reduce(
    (sum, item) => sum + (packageSaleEarnings.get(item.id) ?? getDayClosePackageSaleEmployeePayout(item, employees)),
    0,
  );
  const payoutEstimates = completedAppointments
    .filter((visit) => visit.secondMasterMode === "standby" || (!isDayClosePackageVisit(visit) && !isDayCloseBarterVisit(visit)))
    .map((visit) => getDayClosePayoutEstimate(visit, employees, visitEarnings.get(visit.id)));
  const visitPayouts = payoutEstimates.reduce((sum, item) => sum + item.amount, 0);
  const provisionalPayoutCount = payoutEstimates.filter((item) => item.provisional).length +
    clientPackages.filter((item) => (item.master || Number(item.employeeId) > 0) && !packageSaleEarnings.has(item.id)).length;
  const employeePayouts = visitPayouts + packageSalePayouts;
  const receivedRevenue = serviceReceived + packageIncome + operationsIncome;
  const netProfit = receivedRevenue - platformCommission - employeePayouts - expenses;

  return {
    booksyCommission: platformCommission,
    cashReceived: paymentsByMethod.cash,
    cashDrawerExpenses,
    expensePaymentsByMethod,
    cardReceived: paymentsByMethod.card,
    completedVisits: completedAppointments.length,
    debtCount: completedAppointments.filter((visit) => getDayCloseDebtAmount(visit) > 0).length,
    debtAmount: completedAppointments.reduce((sum, visit) => sum + getDayCloseDebtAmount(visit), 0),
    expenses,
    employeePayouts,
    provisionalPayoutCount,
    netProfit,
    operationsIncome,
    packageIncome,
    paymentRecordsByMethod,
    paymentsByMethod,
    receivedRevenue,
    tips: completedAppointments.reduce((sum, visit) => sum + getDayCloseTipAmount(visit), 0),
    ukrainianCardReceived: paymentsByMethod.ukrainianCard,
  };
};

const buildServerDayCloseRecordData = ({ actualCashInDrawer = 0, cashWithdrawal = 0, date, journal, note = '' }) => {
  const cash = dayCloseToFinanceNumber(journal?.cashReceived);
  const withdrawal = dayCloseToFinanceNumber(cashWithdrawal);
  const actual = dayCloseToFinanceNumber(actualCashInDrawer);
  const expectedCash = Math.max(0, Math.round((cash - withdrawal - dayCloseToFinanceNumber(journal?.cashDrawerExpenses)) * 100) / 100);
  const variance = Math.round((actual - expectedCash) * 100) / 100;
  const payload = {
    actual: {
      cashInDrawer: actual,
      cashWithdrawal: withdrawal,
    },
    closedAt: new Date().toISOString(),
    date,
    expectedCash,
    journal,
    note: String(note ?? '').trim(),
    status: 'closed',
    variance,
  };

  return {
    date,
    cash,
    card: dayCloseToFinanceNumber(journal?.paymentsByMethod?.card),
    blik: dayCloseToFinanceNumber(journal?.paymentsByMethod?.blik),
    certificates: dayCloseToFinanceNumber(journal?.paymentsByMethod?.certificate),
    packages: dayCloseToFinanceNumber(journal?.paymentsByMethod?.package),
    total: dayCloseToFinanceNumber(journal?.receivedRevenue),
    status: 'closed',
    note: String(note ?? '').trim(),
    payload,
  };
};

const buildServerDayCloseAdjustment = (record, corrections) => {
  const payload = objectPayload(record.payload);
  const note = corrections.note === undefined ? record.note ?? payload.note ?? '' : String(corrections.note ?? '').trim();
  if (corrections.actualCashInDrawer == null && corrections.cashWithdrawal == null) {
    return {note, payload: {...payload, note}};
  }

  const actual = objectPayload(payload.actual);
  const cashInDrawer = dayCloseToFinanceNumber(corrections.actualCashInDrawer ?? actual.cashInDrawer);
  const cashWithdrawal = dayCloseToFinanceNumber(corrections.cashWithdrawal ?? actual.cashWithdrawal);
  const cash = payload.journal?.cashReceived ?? record.cash;
  const expectedCash = cash == null ? null : Math.max(0, Math.round((dayCloseToFinanceNumber(cash) - cashWithdrawal - dayCloseToFinanceNumber(payload.journal?.cashDrawerExpenses)) * 100) / 100);

  return {
    note,
    payload: {
      ...payload,
      actual: {...actual, cashInDrawer, cashWithdrawal},
      expectedCash,
      note,
      variance: expectedCash == null ? null : Math.round((cashInDrawer - expectedCash) * 100) / 100,
    },
  };
};

const buildPayrollPeriodKey = (startDate, endDate) =>
  `${normalizeDayCloseDate(startDate)}:${normalizeDayCloseDate(endDate)}`;

const isInPayrollPeriod = (value, startDate, endDate) => {
  const date = normalizeDayCloseDate(value);
  return Boolean(date && date >= startDate && date <= endDate);
};

const buildServerPayrollReport = ({
  clientPackages = [],
  employeeId = null,
  employees = [],
  endDate,
  startDate,
  visits = [],
  employeeEarnings = [],
}) => {
  const reportStartDate = normalizeDayCloseDate(startDate);
  const reportEndDate = normalizeDayCloseDate(endDate);
  const employeeIdNumber = employeeId ? Number(employeeId) : null;
  const filteredEmployees = employees
    .map(withStoredId)
    .filter((employee) => !employeeIdNumber || Number(employee.id) === employeeIdNumber);
  const employeeNames = new Set(filteredEmployees.map((employee) => employee.name));
  const employeeIds = new Set(
    filteredEmployees.map((employee) => Number(employee.id)).filter(Number.isInteger),
  );
  const completedVisits = visits
    .map(getVisitPayloadForDayClose)
    .filter(
      (visit) =>
        isDayCloseCompletedVisit(visit) &&
        !isDayCloseCancelledVisit(visit) &&
        visit.recordType !== 'operation' &&
        isInPayrollPeriod(visit.date, reportStartDate, reportEndDate) &&
        (getDayCloseVisitMasters(visit).some((name) => employeeNames.has(name)) ||
          (visit.employeeId && employeeIds.has(Number(visit.employeeId)))),
    );
  const financialOperations = visits
    .map(getVisitPayloadForDayClose)
    .filter(
      (visit) =>
        visit.recordType === 'operation' &&
        isInPayrollPeriod(visit.date, reportStartDate, reportEndDate) &&
        (employeeNames.has(visit.master) ||
          (visit.employeeId && employeeIds.has(Number(visit.employeeId)))),
    );
  const certificateSaleOperations = financialOperations.filter((visit) => {
    const service = normalizeDayCloseText(visit.service);
    return (
      service.includes('сертификат') ||
      service.includes('сертифікат') ||
      service.includes('certyfikat') ||
      service.includes('certificate')
    );
  });
  const expenseOperations = financialOperations.filter(isDayCloseExpenseOperation);
  const incomeOperations = financialOperations.filter((visit) => !isDayCloseExpenseOperation(visit));
  const clientPackagePayloads = clientPackages.map(getPackagePayloadForDayClose);
  const packagesInPeriod = clientPackagePayloads.filter(
    (clientPackage) =>
      isInPayrollPeriod(clientPackage.purchaseDate, reportStartDate, reportEndDate) &&
      employeeNames.has(clientPackage.master),
  );
  const rows = filteredEmployees
    .map((employee) => {
      const employeeVisits = completedVisits.filter(
        (visit) =>
          getDayCloseVisitMasters(visit).includes(employee.name) ||
          (employee.id && Number(visit.employeeId) === Number(employee.id)),
      );
      const employeePackages = packagesInPeriod.filter((item) => item.master === employee.name);
      const employeeCertificateSales = certificateSaleOperations.filter(
        (visit) => visit.master === employee.name,
      );
      const employeeJournalOperations = financialOperations.filter(
        (visit) => visit.master === employee.name,
      );
      const saved = employeeEarnings.filter((earning) => Number(earning.employeeId) === Number(employee.id));
      const pending = saved.filter((earning) => !earning.visitId && earning.calendarEntryId &&
        isInPayrollPeriod(earning.calendarEntry?.date, reportStartDate, reportEndDate));
      const pendingServicePayout = pending.reduce((total, earning) => total + dayCloseToFinanceNumber(earning.amount), 0);
      let servicePayout = pendingServicePayout;
      let packageVisitPayout = 0;
      let tips = 0;

      for (const visit of employeeVisits) {
        tips += getDayCloseTipAmount(visit);

        if (!isDayClosePackageVisit(visit)) {
          const recorded = saved.filter((earning) => Number(earning.visitId) === Number(visit.id));
          servicePayout += recorded.length
            ? recorded.reduce((total, earning) => total + dayCloseToFinanceNumber(earning.amount), 0)
            : getDayCloseEmployeePayout({...visit, master: employee.name}, filteredEmployees);
        }
      }

      const packageSalePayout = employeePackages.reduce(
        (sum, item) => {
          const recorded = saved.find((earning) => Number(earning.clientPackageId) === Number(item.id));
          return sum + (recorded ? dayCloseToFinanceNumber(recorded.amount) : getDayClosePackageSaleEmployeePayout(item, filteredEmployees));
        },
        0,
      );
      const totalPayout = servicePayout + packageVisitPayout + packageSalePayout;

      return {
        commissionRate: dayCloseToFinanceNumber(employee.commissionRate),
        employeeId: employee.id,
        employeeName: employee.name,
        certificateSalesAmount: employeeCertificateSales.reduce(
          (sum, visit) => sum + getDayCloseVisitReceivedAmount(visit),
          0,
        ),
        certificateSalesCount: employeeCertificateSales.length,
        journalOperationsAmount: employeeJournalOperations.reduce(
          (sum, visit) => sum + getDayCloseVisitReceivedAmount(visit),
          0,
        ),
        journalOperationsCount: employeeJournalOperations.length,
        packageSalePayout,
        packageSalesCount: employeePackages.length,
        packageVisitPayout,
        servicePayout,
        pendingServicePayout,
        tips,
        totalPayout,
        visitsCount: employeeVisits.length + pending.length,
      };
    })
    .filter(
      (row) =>
        row.totalPayout > 0 ||
        row.tips > 0 ||
        row.visitsCount > 0 ||
        row.packageSalesCount > 0,
    )
    .sort((left, right) => right.totalPayout - left.totalPayout);
  const totals = rows.reduce(
    (summary, row) => ({
      packageSalePayout: summary.packageSalePayout + row.packageSalePayout,
      packageVisitPayout: summary.packageVisitPayout + row.packageVisitPayout,
      certificateSalesAmount: summary.certificateSalesAmount + row.certificateSalesAmount,
      certificateSalesCount: summary.certificateSalesCount + row.certificateSalesCount,
      journalOperationsAmount: summary.journalOperationsAmount + row.journalOperationsAmount,
      journalOperationsCount: summary.journalOperationsCount + row.journalOperationsCount,
      servicePayout: summary.servicePayout + row.servicePayout,
      pendingServicePayout: summary.pendingServicePayout + row.pendingServicePayout,
      tips: summary.tips + row.tips,
      totalPayout: summary.totalPayout + row.totalPayout,
      visitsCount: summary.visitsCount + row.visitsCount,
    }),
    {
      packageSalePayout: 0,
      packageVisitPayout: 0,
      certificateSalesAmount: 0,
      certificateSalesCount: 0,
      journalOperationsAmount: 0,
      journalOperationsCount: 0,
      servicePayout: 0,
      pendingServicePayout: 0,
      tips: 0,
      totalPayout: 0,
      visitsCount: 0,
    },
  );
  totals.journalIncome = incomeOperations.reduce(
    (sum, visit) => sum + getDayCloseVisitReceivedAmount(visit),
    0,
  );
  totals.journalExpenses = expenseOperations.reduce(
    (sum, visit) =>
      sum + Math.abs(dayCloseToFinanceNumber(visit.extra) || dayCloseToFinanceNumber(visit.amount)),
    0,
  );
  totals.certificateSalesAmount = certificateSaleOperations.reduce(
    (sum, visit) => sum + getDayCloseVisitReceivedAmount(visit),
    0,
  );
  totals.certificateSalesCount = certificateSaleOperations.length;

  return {
    employees: rows,
    endDate: reportEndDate,
    employeeId: employeeIdNumber || null,
    periodKey: buildPayrollPeriodKey(reportStartDate, reportEndDate),
    startDate: reportStartDate,
    totals,
  };
};

const buildServerPayrollRecordData = ({ employeeId = null, note = '', report }) => ({
  employeeId: employeeId ? Number(employeeId) : null,
  employeeName:
    report.employees.length === 1 ? cleanOptionalString(report.employees[0].employeeName) : null,
  startDate: report.startDate,
  endDate: report.endDate,
  periodKey: employeeId ? `${report.periodKey}:employee:${Number(employeeId)}` : report.periodKey,
  amount: dayCloseToFinanceNumber(report?.totals?.totalPayout),
  status: 'paid',
  paidAt: new Date(),
  note: cleanOptionalString(note),
  payload: {
    endDate: report.endDate,
    employeeId: employeeId ? Number(employeeId) : null,
    note: String(note ?? '').trim(),
    paidAt: new Date().toISOString(),
    periodKey: employeeId ? `${report.periodKey}:employee:${Number(employeeId)}` : report.periodKey,
    report,
    startDate: report.startDate,
    status: 'paid',
  },
});

module.exports = {
  objectPayload,
  dayCloseToFinanceNumber,
  normalizeDayCloseText,
  normalizeDayClosePaymentMethod,
  parseDayCloseDateParts,
  normalizeDayCloseDate,
  getRecordPayload,
  formatDateForDayClose,
  getVisitPayloadForDayClose,
  getPackagePayloadForDayClose,
  isSameDayCloseDate,
  isDayCloseCancelledVisit,
  isDayClosePackageVisit,
  isDayCloseCertificateVisit,
  isDayCloseBarterVisit,
  hasExplicitDayClosePaidAmount,
  getDayCloseGrossAmount,
  getDayCloseTipAmount,
  getDayCloseExtraAmount,
  getDayCloseDebtAmount,
  getDayCloseDiscountedAmount,
  getDayCloseServiceReceivedAmount,
  getDayCloseVisitReceivedAmount,
  getDayClosePlatformCommission,
  getDayCloseEmployeeRate,
  getDayCloseEmployeePayout,
  getDayClosePackageSaleEmployeePayout,
  isDayCloseCompletedVisit,
  isDayCloseExpenseOperation,
  buildServerDayCloseJournal,
  buildServerDayCloseRecordData,
  buildServerDayCloseAdjustment,
  buildPayrollPeriodKey,
  isInPayrollPeriod,
  buildServerPayrollReport,
  buildServerPayrollRecordData,
};
