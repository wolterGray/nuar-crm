import {
  formatAppDate,
  isFutureVisitDate,
  isVisitInPeriod,
  parseAppDate,
} from "./dateUtils.js";
import {safeCertificate, safePackage, safeVisit} from "./financeSchemas.js";
import {isOwnerCompensation} from "./employeeCompensation.js";
import {getEntryMasters} from "./parallelVisits.js";

export const toFinanceNumber = (value) => {
  const normalizedValue =
    typeof value === "string"
      ? value.replace(/\s+/g, "").replace(",", ".")
      : value;
  const number = Number(normalizedValue);

  return Number.isFinite(number) ? number : 0;
};

const normalizeText = (value) =>
  String(value ?? "")
    .trim()
    .toLowerCase()
    .replaceAll("ё", "е")
    .replaceAll("ł", "l")
    .replaceAll("ó", "o")
    .replaceAll("ą", "a")
    .replaceAll("ę", "e")
    .replaceAll("ś", "s")
    .replaceAll("ć", "c")
    .replaceAll("ń", "n")
    .replaceAll("ż", "z")
    .replaceAll("ź", "z");

export const normalizePaymentMethod = (method) => {
  const value = normalizeText(method);

  if (!value || value.includes("не указано") || value.includes("unknown")) {
    return "unspecified";
  }

  if (
    value === "mono" ||
    value.includes("monobank") ||
    (value.includes("mono") && !value.includes("monochrome"))
  ) {
    return "mono";
  }

  const isCash = ["gotowka", "cash", "нал", "готів"].some((part) => value.includes(part));
  const isCard = ["terminal", "терминал", "термінал", "karta", "card", "карта"]
    .some((part) => value.includes(part));
  if (value === "mixed" || (isCash && isCard)) return "mixed";
  if (value.includes("ukr") || value.includes("укр")) return "ukrainianCard";
  if (isCash) return "cash";
  if (isCard) return "card";

  if (
    value.includes("package") ||
    value.includes("pakiet") ||
    value.includes("пакет")
  ) {
    return "package";
  }

  if (
    value.includes("certificate") ||
    value.includes("certyfikat") ||
    value.includes("сертификат") ||
    value.includes("сертифікат")
  ) {
    return "certificate";
  }

  if (value.includes("crypto") || value.includes("крипт")) {
    return "crypto";
  }

  if (value.includes("blik")) {
    return "blik";
  }

  if (value.includes("barter") || value.includes("бартер")) {
    return "barter";
  }

  return "unspecified";
};

export const isPackageVisit = (visit) =>
  Boolean(visit?.packageUsageId) ||
  Number(visit?.packageSessionsUsed) > 0 ||
  normalizePaymentMethod(visit?.payment) === "package";

export const isCertificateVisit = (visit) =>
  normalizePaymentMethod(visit?.payment) === "certificate";

export const isBarterVisit = (visit) =>
  normalizePaymentMethod(visit?.payment) === "barter";

export const isCancelledVisit = (visit) =>
  ["cancelled", "canceled", "no_show"].includes(
    normalizeText(visit?.status).replace("-", "_"),
  );

const hasExplicitPaidAmount = (visit) =>
  visit?.paidAmount !== undefined &&
  visit?.paidAmount !== null &&
  String(visit.paidAmount).trim() !== "";

const getRecordedVisitPayment = (visit) => {
  if (hasExplicitPaidAmount(visit)) {
    return Math.max(0, toFinanceNumber(visit.paidAmount));
  }
  if (normalizePaymentMethod(visit?.payment) !== "mixed") return null;

  const cash = toFinanceNumber(visit.cashAmount);
  const card = toFinanceNumber(visit.cardAmount);
  return cash >= 0 && card >= 0 && cash + card > 0 ? cash + card : null;
};

export const getVisitGrossAmount = (visit) => toFinanceNumber(visit?.amount);

export const getVisitStandardDiscountedAmount = (visit) =>
  Math.max(
    0,
    getVisitGrossAmount(visit) -
      getVisitGrossAmount(visit) * (toFinanceNumber(visit?.discount) / 100),
  );

export const getVisitDiscountedAmount = (visit) =>
  getRecordedVisitPayment(visit) ?? getVisitStandardDiscountedAmount(visit);

export const getVisitDiscountAmount = (visit) => {
  if (isPackageVisit(visit) || isCertificateVisit(visit) || isBarterVisit(visit)) return 0;
  const recorded = getRecordedVisitPayment(visit);
  const agreedAmount = recorded === null
    ? getVisitStandardDiscountedAmount(visit)
    : recorded + getVisitDebtAmount(visit);
  return Math.max(0, getVisitGrossAmount(visit) - agreedAmount);
};

export const getVisitDebtAmount = (visit) =>
  Math.max(0, toFinanceNumber(visit?.debt));

export const getVisitTipAmount = (visit) =>
  Math.max(0, toFinanceNumber(visit?.tip));

export const getVisitExtraAmount = (visit) =>
  Math.max(0, toFinanceNumber(visit?.extra));

export const getVisitServiceReceivedAmount = (visit) => {
  if (
    isCancelledVisit(visit) ||
    isPackageVisit(visit) ||
    isCertificateVisit(visit) ||
    isBarterVisit(visit)
  ) {
    return 0;
  }

  return getRecordedVisitPayment(visit) ??
    Math.max(0, getVisitStandardDiscountedAmount(visit) - getVisitDebtAmount(visit));
};

export const getVisitReceivedAmount = (visit) => {
  if (isCancelledVisit(visit)) {
    return 0;
  }

  if (visit?.recordType === "operation") {
    if (isExpenseOperation(visit)) return 0;
    return Math.max(0, getVisitExtraAmount(visit) || getVisitGrossAmount(visit));
  }

  return (
    getVisitServiceReceivedAmount(visit) +
    getVisitTipAmount(visit) +
    getVisitExtraAmount(visit)
  );
};

const getReceiptPayments = (record, received, splitTotal = received) => {
  if (!(received > 0)) return [];
  const method = normalizePaymentMethod(record.payment);
  if (method === "mixed") {
    const cash = toFinanceNumber(record.cashAmount);
    const card = toFinanceNumber(record.cardAmount);
    const cents = (amount) => Math.round(amount * 100);
    if (cash >= 0 && card >= 0 && splitTotal > 0 && cents(cash) + cents(card) === cents(splitTotal)) {
      const payments = [];
      if (cash > 0) payments.push(["cash", cash]);
      if (card > 0) payments.push(["card", card]);
      const unallocated = cents(received - splitTotal) / 100;
      if (unallocated > 0) payments.push(["mixed", unallocated]);
      return payments;
    }
  }
  return [[method, received]];
};

export const getVisitPlatformCommission = (visit) => {
  if (
    isCancelledVisit(visit) ||
    isPackageVisit(visit) ||
    isCertificateVisit(visit) ||
    isBarterVisit(visit)
  ) {
    return 0;
  }

  if (visit?.commissionType === "Booksy 45%") {
    const discountedAmount = getVisitDiscountedAmount(visit);
    const netAmount = Math.floor(
      discountedAmount - discountedAmount * 0.45 * 1.23,
    );

    return Math.max(0, discountedAmount - Math.max(0, netAmount));
  }

  return Math.max(0, toFinanceNumber(visit?.commission));
};

const isPairService = (serviceName = "") => {
  const normalized = String(serviceName).toLowerCase();

  return (
    normalized.includes("dwojga") ||
    normalized.includes("двоих") ||
    normalized.includes("парн") ||
    normalized.includes("pair") ||
    normalized.includes("dla 2") ||
    normalized.includes("для 2")
  );
};

const isParallelVisit = (visit) => {
  const servicePayload =
    visit?.service?.payload && typeof visit.service.payload === "object"
      ? visit.service.payload
      : {};
  const serviceName = String(
    visit?.serviceName ?? visit?.service?.name ?? visit?.service ?? "",
  );

  return (
    Boolean(visit?.isParallel ?? visit?.payload?.isParallel ?? servicePayload.isParallel) ||
    Boolean(visit?.secondaryMaster ?? visit?.payload?.secondaryMaster) ||
    Number(visit?.parallelParticipants ?? visit?.payload?.parallelParticipants ?? servicePayload.parallelParticipants) > 1 ||
    isPairService(serviceName)
  );
};

export const getVisitEmployeePayout = (visit, employees = []) => {
  if (isCancelledVisit(visit) || isBarterVisit(visit)) {
    return 0;
  }

  const participantCount = isParallelVisit(visit)
    ? Math.max(2, Number(visit?.parallelParticipants ?? visit?.payload?.parallelParticipants ?? visit?.service?.payload?.parallelParticipants) || 2)
    : 1;

  const employee = employees.find((item) => item.name === visit?.master);
  const rate = isOwnerCompensation(employee) ? 0 : toFinanceNumber(employee?.commissionRate);
  const fullBase =
    isPackageVisit(visit) || isCertificateVisit(visit)
      ? getVisitDiscountedAmount(visit)
      : getVisitServiceReceivedAmount(visit);

  const base = fullBase / participantCount;

  return Math.round(Math.max(0, base) * (rate / 100));
};

const getEmployeeRate = (employees = [], employeeName = "") => {
  const employee = employees.find((item) => item.name === employeeName);

  return isOwnerCompensation(employee) ? 0 : toFinanceNumber(employee?.commissionRate);
};

const hasRecordedAmount = (value) => value !== null && value !== undefined && String(value).trim() !== "" && Number.isFinite(Number(value)) && Number(value) >= 0;

const getRecordedVisitEarnings = (visit) => {
  const entries = Array.isArray(visit?.employeeEarnings) && visit.employeeEarnings.length
    ? visit.employeeEarnings
    : visit?.employeeEarning ? [visit.employeeEarning] : [];
  return entries.filter((earning) => hasRecordedAmount(earning?.amount));
};

const earningMatchesMaster = (earning, name, employees) => {
  const employee = employees.find((item) => item.name === name);
  return Boolean((employee?.id && Number(earning.employeeId) === Number(employee.id)) ||
    (earning.employee?.name && earning.employee.name === name));
};

// Salon cost includes every recorded participant, not only the primary master.
// A legacy/incomplete record remains explicitly provisional rather than hiding its missing cost.
export const getVisitPayoutEstimate = (visit, employees = []) => {
  const standby = (visit.secondMasterMode ?? visit.payload?.secondMasterMode) === "standby";
  const manual = visit.standbyCompensation ?? visit.payload?.standbyCompensation;
  const manualCost = standby && hasRecordedAmount(manual) ? Number(manual) : 0;
  if (isCancelledVisit(visit)) return {amount: 0, provisional: false};
  if (isPackageVisit(visit) || isBarterVisit(visit)) return {amount: manualCost, provisional: standby && !hasRecordedAmount(manual)};
  const rows = getRecordedVisitEarnings(visit);
  const names = getEntryMasters(visit);
  const expected = standby ? 1 : isParallelVisit(visit)
    ? Math.max(2, names.length, Number(visit?.parallelParticipants ?? visit?.payload?.parallelParticipants) || 2)
    : Math.max(1, names.length);
  const recorded = rows.reduce((sum, earning) => sum + Number(earning.amount), manualCost);
  if (rows.length >= expected) return {amount: recorded, provisional: standby && !hasRecordedAmount(manual)};
  // Never guess a standby pair basis from half the retail price; show it as provisional until the ledger arrives.
  if(standby) return {amount: recorded, provisional: true};
  const missingNames = names.filter((name) => !rows.some((earning) => earningMatchesMaster(earning, name, employees)));
  const missingCount = expected - rows.length;
  const estimated = missingNames.slice(0, missingCount).reduce((sum, name) =>
    sum + getVisitEmployeePayout({...visit, master: name}, employees), 0);
  return {amount: recorded + estimated, provisional: true};
};

export const getPackageSaleEmployeePayout = (packageItem, employees = []) => {
  if (hasRecordedAmount(packageItem?.recordedEmployeePayout)) return Number(packageItem.recordedEmployeePayout);
  const sellerName = packageItem?.master || employees.find((employee) => Number(employee.id) === Number(packageItem?.employeeId))?.name;
  const rate = getEmployeeRate(employees, sellerName);

  return Math.round(Math.max(0, toFinanceNumber(packageItem?.price)) * (rate / 100));
};

export const getPackageVisitEmployeePayout = (
  _visit = null,
  _employees = [],
  _clientPackages = [],
) => 0;

export const getVisitNetProfit = (
  visit,
  employees = [],
  _clientPackages = [],
) =>
  isExpenseOperation(visit) ? -getExpenseOperationAmount(visit) : (
    getVisitReceivedAmount(visit) - getVisitPlatformCommission(visit) -
    getVisitPayoutEstimate(visit, employees).amount
  );

export const parseFinanceDate = parseAppDate;

export const toFinanceInputDate = (date) => {
  return formatAppDate(date, "yyyy-MM-dd");
};

export const isFutureVisit = (visit, now = new Date()) => {
  return isFutureVisitDate(visit, now);
};

export const isCompletedVisit = (visit, now = new Date()) => {
  if (isCancelledVisit(visit)) {
    return false;
  }

  if (visit?.recordType === "operation") {
    return true;
  }

  // Calendar projections are never receipts; preserve legacy journal rows.
  if (visit?.isPlanned === true) return false;

  if (visit?.status === "completed" || visit?.isPlanned === false) {
    return true;
  }

  return !isFutureVisit(visit, now);
};

export const isExpenseOperation = (visit) =>
  visit?.recordType === "operation" &&
  (normalizeText(visit.service).includes("расход") ||
    normalizeText(visit.service).includes("expense") ||
    toFinanceNumber(visit.extra) < 0 ||
    toFinanceNumber(visit.amount) < 0);

export const getExpenseOperationAmount = (visit) =>
  isExpenseOperation(visit) && !isCancelledVisit(visit)
    ? Math.abs(toFinanceNumber(visit.extra) || toFinanceNumber(visit.amount)) : 0;

const isCertificateSale = (visit) =>
  visit?.recordType === "operation" &&
  (normalizeText(visit.service).includes("сертификат") ||
    normalizeText(visit.service).includes("сертифікат") ||
    normalizeText(visit.service).includes("certyfikat") ||
    normalizeText(visit.service).includes("certificate"));

// Only real journal operations are certificate receipts; cards alone are obligations.
export const getCertificateSaleSummary = (visits = [], certificates = []) => {
  const seen = new Set();
  const sales = visits.map(safeVisit).filter((visit) => {
    if (isCancelledVisit(visit) || isExpenseOperation(visit) || !isCertificateSale(visit) || getVisitReceivedAmount(visit) <= 0) return false;
    const id = visit.id != null ? String(visit.id) : null;
    if (id && seen.has(id)) return false;
    if (id) seen.add(id);
    return true;
  });
  const links = (card, sale) => {
    const saleId = card.saleVisitId ?? card.payload?.saleVisitId;
    return Boolean((saleId && String(sale.id) === String(saleId)) ||
      (card.id && String(sale.certificateId ?? sale.payload?.certificateId ?? "") === String(card.id)));
  };
  return {
    income: sales.reduce((sum, visit) => sum + getVisitReceivedAmount(visit), 0),
    count: sales.length,
    unlinkedCards: certificates.filter((card) => !sales.some((sale) => links(card, sale))).length,
    unlinkedSales: sales.filter((sale) => !certificates.some((card) => links(card, sale))).length,
  };
};

export const buildFinanceStats = ({
  visits = [],
  calendarEntries = [],
  certificates = [],
  clientPackages = [],
  employees = [],
  startDate,
  endDate,
  master = "",
  now = new Date(),
}) => {
  const safeVisits = visits.filter((visit) => visit?.recordType !== "package_sale" &&
    !(typeof visit?.id === "string" && visit.id.startsWith("calendar-")) && visit?.restricted !== true).map(safeVisit);
  const safeCalendarEntries = calendarEntries.map(safeVisit);
  const safeClientPackages = clientPackages.map(safePackage);
  const safeCertificates = certificates.map(safeCertificate);
  const completedVisits = safeVisits.filter((visit) => {
    return (
      isCompletedVisit(visit, now) &&
      isVisitInPeriod(visit, startDate, endDate) &&
      (!master || visit.master === master)
    );
  });
  const completedAppointments = completedVisits.filter(
    (visit) => visit.recordType !== "operation",
  );
  const financialOperations = completedVisits.filter(
    (visit) => visit.recordType === "operation",
  );
  const incomeOperations = financialOperations.filter(
    (visit) => !isExpenseOperation(visit),
  );
  const expenseOperations = financialOperations.filter(isExpenseOperation);
  const filteredPackages = safeClientPackages.filter(
    (item) =>
      isVisitInPeriod({date: item.purchaseDate}, startDate, endDate) &&
      (!master || item.master === master),
  );
  const packageIncome = filteredPackages.reduce(
    (sum, item) => sum + Math.max(0, toFinanceNumber(item.price)),
    0,
  );
  const packageSalePayouts = filteredPackages.reduce(
    (sum, item) => sum + getPackageSaleEmployeePayout(item, employees),
    0,
  );
  const filteredCertificates = safeCertificates.filter(
    (item) =>
      isVisitInPeriod({date: item.purchaseDate}, startDate, endDate) &&
      (!master || item.master === master),
  );
  // The sale operation is the cash receipt. A certificate catalog card on its own
  // is an asset, not proof of a payment (the API also supports card-only creation).
  const certificateSaleOperations = incomeOperations.filter(isCertificateSale);
  const certificateIncome = certificateSaleOperations.reduce(
    (sum, visit) => sum + getVisitReceivedAmount(visit), 0,
  );
  const operationsIncome = incomeOperations.reduce(
    (sum, visit) => sum + getVisitReceivedAmount(visit), 0,
  );
  const productSales = incomeOperations.map(visit=>({visit,sale:visit.inventorySale??visit.payload?.inventorySale}))
    .filter(({sale})=>sale?.movementId&&Number.isSafeInteger(sale.costCents)&&Number.isSafeInteger(sale.totalCents));
  const productSaleRevenue = productSales.reduce((sum,{visit})=>sum+Math.round(getVisitReceivedAmount(visit)*100),0)/100;
  const productSaleCost = productSales.reduce((sum,{sale})=>sum+sale.costCents,0)/100;
  const productSaleCount = productSales.length;
  const productSaleMargin = Math.round((productSaleRevenue-productSaleCost)*100)/100;
  const otherOperationsIncome = incomeOperations
    .filter((visit) => !isCertificateSale(visit))
    .reduce((sum, visit) => sum + getVisitReceivedAmount(visit), 0);
  const recordedCertificateSales = safeVisits.filter(
    (visit) => !isCancelledVisit(visit) && !isExpenseOperation(visit) &&
      isCertificateSale(visit) && getVisitReceivedAmount(visit) > 0,
  );
  const unlinkedCertificates = filteredCertificates.filter((item) => {
    const saleId = item.saleVisitId ?? item.payload?.saleVisitId;
    return !recordedCertificateSales.some((sale) =>
      (saleId && String(sale.id) === String(saleId)) ||
      (item.id && String(sale.certificateId ?? sale.payload?.certificateId ?? "") === String(item.id)),
    );
  });
  const expenses = expenseOperations.reduce((sum, visit) => sum + getExpenseOperationAmount(visit), 0);
  const grossRevenue = completedAppointments.reduce(
    (sum, visit) =>
      isPackageVisit(visit) || isCertificateVisit(visit) || isBarterVisit(visit)
        ? sum
        : sum + getVisitGrossAmount(visit),
    0,
  );
  const discountedRevenue = completedAppointments.reduce(
    (sum, visit) =>
      isPackageVisit(visit) || isCertificateVisit(visit) || isBarterVisit(visit)
        ? sum
        : sum + getVisitDiscountedAmount(visit),
    0,
  );
  const servicePaymentIncome = completedAppointments.reduce(
    (sum, visit) => sum + getVisitServiceReceivedAmount(visit), 0,
  );
  const serviceReceived = completedAppointments.reduce(
    (sum, visit) => sum + getVisitReceivedAmount(visit),
    0,
  );
  const receivedRevenue = serviceReceived + packageIncome + operationsIncome;
  const platformCommission = completedAppointments.reduce(
    (sum, visit) => sum + getVisitPlatformCommission(visit),
    0,
  );
  const payoutEstimates = completedAppointments.map((visit) => getVisitPayoutEstimate(visit, employees));
  // Server-confirmed pending payroll is a cost, not a received payment.
  const settledCalendarIds = new Set(safeVisits.filter((visit) => isCompletedVisit(visit, now) && visit.recordType !== "operation").map((visit) => visit.calendarEntryId ?? visit.payload?.calendarEntryId)
    .filter((id) => id != null).map(String));
  const pendingEarningIds = new Set();
  const pendingEmployeePayouts = safeCalendarEntries
    .filter((entry) => entry.kind === "visit" && !isCancelledVisit(entry) &&
      !entry.visitId && !settledCalendarIds.has(String(entry.id)) &&
      isVisitInPeriod(entry, startDate, endDate) && (!master || entry.master === master))
    .flatMap((entry) => Array.isArray(entry.pendingEmployeeEarnings) ? entry.pendingEmployeeEarnings : [])
    .reduce((sum, earning) => {
      if (!earning?.id || pendingEarningIds.has(earning.id) || !hasRecordedAmount(earning.amount)) return sum;
      pendingEarningIds.add(earning.id);
      return sum + Number(earning.amount);
    }, 0);
  const completedMasterCosts = payoutEstimates.reduce((sum, item) => sum + item.amount, 0) + packageSalePayouts + pendingEmployeePayouts;
  const provisionalPayoutVisits = completedAppointments.filter((_, index) => payoutEstimates[index].provisional);
  const provisionalPayoutPackages = filteredPackages.filter((item) =>
    (item.master || Number(item.employeeId) > 0) && !hasRecordedAmount(item.recordedEmployeePayout));

  const debtVisits = safeVisits.filter((visit) => {
    return (
      !isCancelledVisit(visit) &&
      visit.recordType !== "operation" &&
      getVisitDebtAmount(visit) > 0 &&
      isVisitInPeriod(visit, startDate, endDate) &&
      (!master || visit.master === master)
    );
  });
  const allDebtVisits = safeVisits.filter(
    (visit) =>
      !isCancelledVisit(visit) &&
      visit.recordType !== "operation" &&
      getVisitDebtAmount(visit) > 0 &&
      (!master || visit.master === master),
  );
  const debtAmount = debtVisits.reduce(
    (sum, visit) => sum + getVisitDebtAmount(visit),
    0,
  );
  const outstandingDebts = allDebtVisits.reduce(
    (sum, visit) => sum + getVisitDebtAmount(visit),
    0,
  );
  const discounts = completedAppointments.reduce(
    (sum, visit) => sum + getVisitDiscountAmount(visit),
    0,
  );
  const tips = completedAppointments.reduce(
    (sum, visit) => sum + getVisitTipAmount(visit),
    0,
  );
  const extras = completedAppointments.reduce(
    (sum, visit) => sum + getVisitExtraAmount(visit),
    0,
  );
  // An open calendar booking is not a payment or confirmed attendance. Use the
  // appointment's end, not just its start; classify using the studio's timezone.
  const warsawNow = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Warsaw", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(now);
  const [studioDay, studioTime] = warsawNow.split(" ");
  const [hour, minute] = studioTime.split(":").map(Number);
  const studioMinutes = hour * 60 + minute;
  const activeStatuses = new Set(["scheduled", "confirmed", "planned", "booked", ""]);
  const seenCalendarIds = new Set();
  const forecastVisits = [];
  const unsettledVisits = [];
  const unclassifiedVisits = [];
  const projectedAmount = (entry) => {
    // Prepaid assets, barter and uncertain partial redemptions cannot be counted
    // as new cash until the actual visit is settled.
    if (isPackageVisit(entry) || isCertificateVisit(entry) || isBarterVisit(entry) ||
      entry.certificateUsageId || Number(entry.certificateAmountUsed) > 0) return 0;
    return getVisitStandardDiscountedAmount(entry);
  };
  for (const entry of safeCalendarEntries) {
    if (entry.kind !== "visit" || entry.restricted === true || entry.visitId ||
      settledCalendarIds.has(String(entry.id)) || !isVisitInPeriod(entry, startDate, endDate) ||
      (master && entry.master !== master) || isCancelledVisit(entry)) continue;
    const id = entry.id == null ? null : String(entry.id);
    if (id && seenCalendarIds.has(id)) continue;
    if (id) seenCalendarIds.add(id);
    if (entry.status === "completed") {
      // A completed calendar record without its journal payment is an exception.
      unsettledVisits.push(entry);
      continue;
    }
    if (!activeStatuses.has(String(entry.status ?? "").toLowerCase())) continue;
    const day = formatAppDate(entry.date, "yyyy-MM-dd");
    const time = String(entry.time ?? "");
    const duration = Number(entry.duration ?? entry.durationMinutes);
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time) || !day) {
      unclassifiedVisits.push(entry);
      continue;
    }
    const [h, m] = time.split(":").map(Number);
    const startMinutes = h * 60 + m;
    const hasDuration = Number.isFinite(duration) && duration > 0 && duration <= 1440;
    if (day > studioDay || (day === studioDay && startMinutes > studioMinutes)) {
      forecastVisits.push(entry);
    } else if (hasDuration) {
      const endDay = new Date(Date.parse(day + "T00:00:00Z") + Math.floor((startMinutes + duration) / 1440) * 86400000).toISOString().slice(0, 10);
      const endMinutes = (startMinutes + duration) % 1440;
      if (endDay < studioDay || (endDay === studioDay && endMinutes <= studioMinutes)) unsettledVisits.push(entry);
      else forecastVisits.push(entry); // includes visits currently in progress
    } else if (day < studioDay) {
      unsettledVisits.push(entry);
    } else {
      unclassifiedVisits.push(entry);
    }
  }
  const standbyAmount = (entry) => (entry.secondMasterMode ?? entry.payload?.secondMasterMode) === "standby" && hasRecordedAmount(entry.standbyCompensation ?? entry.payload?.standbyCompensation) ? Number(entry.standbyCompensation ?? entry.payload?.standbyCompensation) : 0;
  const pendingStandby = unsettledVisits.filter(entry => (entry.secondMasterMode ?? entry.payload?.secondMasterMode) === "standby");
  const pendingStandbyCompensation = pendingStandby.reduce((sum, entry) => sum + standbyAmount(entry), 0);
  const standbyCompensationTotal = completedAppointments.reduce((sum, entry) => sum + standbyAmount(entry), 0) + pendingStandbyCompensation;
  const employeePayouts = completedMasterCosts + pendingStandbyCompensation;
  const provisionalPayoutCount = provisionalPayoutVisits.length + provisionalPayoutPackages.length + pendingStandby.filter(entry => !hasRecordedAmount(entry.standbyCompensation ?? entry.payload?.standbyCompensation)).length;
  const forecastRevenue = forecastVisits.reduce((sum, entry) => sum + projectedAmount(entry), 0);
  const unsettledRevenue = unsettledVisits.reduce((sum, entry) => sum + projectedAmount(entry), 0);

  const paymentsByMethod = {
    cash: 0,
    card: 0,
    ukrainianCard: 0,
    mono: 0,
    mixed: 0,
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
  const visitPaymentsByMethod = {
    cash: 0,
    card: 0,
    ukrainianCard: 0,
    mono: 0,
    mixed: 0,
    package: 0,
    certificate: 0,
    crypto: 0,
    blik: 0,
    barter: 0,
    unspecified: 0,
  };
  const visitPaymentRecordsByMethod = Object.fromEntries(
    Object.keys(visitPaymentsByMethod).map((key) => [key, 0]),
  );
  const packagePaymentsByMethod = {
    cash: 0,
    card: 0,
    ukrainianCard: 0,
    mono: 0,
    mixed: 0,
    package: 0,
    certificate: 0,
    crypto: 0,
    blik: 0,
    barter: 0,
    unspecified: 0,
  };
  const packagePaymentRecordsByMethod = Object.fromEntries(
    Object.keys(packagePaymentsByMethod).map((key) => [key, 0]),
  );

  const operationPaymentsByMethod = Object.fromEntries(
    Object.keys(paymentsByMethod).map((key) => [key, 0]),
  );
  const operationPaymentRecordsByMethod = {...operationPaymentsByMethod};

  const addPayments = (payments, amounts, counts) => {
    for (const [method, amount] of payments) {
      paymentsByMethod[method] = (paymentsByMethod[method] ?? 0) + amount;
      paymentRecordsByMethod[method] = (paymentRecordsByMethod[method] ?? 0) + 1;
      amounts[method] = (amounts[method] ?? 0) + amount;
      counts[method] = (counts[method] ?? 0) + 1;
    }
  };

  const receiptReviewRows = [];
  const trackReceiptReview = (record, payments, source) => {
    for (const [method, amount] of payments) {
      if (method === "unspecified" || method === "mixed") receiptReviewRows.push({
        id: record.id,
        source,
        method,
        amount,
        client: record.client,
        date: record.date || record.purchaseDate,
        service: record.service || record.packageName || record.name || "",
      });
    }
  };

  for (const visit of completedAppointments) {
    const payments = getReceiptPayments(visit, getVisitReceivedAmount(visit), getVisitServiceReceivedAmount(visit));
    addPayments(payments, visitPaymentsByMethod, visitPaymentRecordsByMethod);
    trackReceiptReview(visit, payments, "visit");
  }

  for (const operation of incomeOperations) {
    const payments = getReceiptPayments(operation, getVisitReceivedAmount(operation));
    addPayments(payments, operationPaymentsByMethod, operationPaymentRecordsByMethod);
    trackReceiptReview(operation, payments, "operation");
  }

  for (const item of filteredPackages) {
    const payments = getReceiptPayments(item, Math.max(0, toFinanceNumber(item.price)));
    addPayments(payments, packagePaymentsByMethod, packagePaymentRecordsByMethod);
    trackReceiptReview(item, payments, "package");
  }

  const paidVisitAmounts = completedAppointments
    .filter(
      (visit) =>
        !isPackageVisit(visit) &&
        !isCertificateVisit(visit) &&
        !isBarterVisit(visit) &&
        getVisitServiceReceivedAmount(visit) > 0,
    )
    .map(getVisitServiceReceivedAmount);
  const receivedTransactions = [
    ...completedAppointments.map(getVisitReceivedAmount),
    ...incomeOperations.map(getVisitReceivedAmount),
    ...filteredPackages.map((item) => Math.max(0, toFinanceNumber(item.price))),
  ].filter((value) => value > 0);
  const averageVisitCheck =
    paidVisitAmounts.reduce((sum, value) => sum + value, 0) /
    Math.max(paidVisitAmounts.length, 1);
  const averageReceivedCheck =
    receivedTransactions.reduce((sum, value) => sum + value, 0) /
    Math.max(receivedTransactions.length, 1);
  const netProfit =
    receivedRevenue - platformCommission - employeePayouts - expenses;

  return {
    allDebtVisits,
    averageReceivedCheck,
    averageVisitCheck,
    cardReceived: paymentsByMethod.card,
    cashReceived: paymentsByMethod.cash,
    certificateIncome,
    certificateSaleCount: certificateSaleOperations.filter((visit) => getVisitReceivedAmount(visit) > 0).length,
    filteredCertificates,
    unlinkedCertificates,
    completedAppointments,
    completedVisits,
    debtAmount,
    debtVisits,
    discountedRevenue,
    discounts,
    employeePayouts,
    pendingEmployeePayouts,
    standbyCompensationTotal,
    expenses,
    expenseOperations,
    extras,
    filteredPackages,
    financialOperations,
    forecastRevenue,
    forecastVisits,
    unsettledVisits,
    unsettledRevenue,
    unclassifiedVisits,
    grossRevenue,
    netProfit,
    operationsIncome,
    otherOperationsIncome,
    productSaleRevenue,
    productSaleCost,
    productSaleCount,
    productSaleMargin,
    operationPaymentsByMethod,
    operationPaymentRecordsByMethod,
    outstandingDebts,
    packageIncome,
    packageSalePayouts,
    packagePaymentRecordsByMethod,
    packagePaymentsByMethod,
    paymentRecordsByMethod,
    paymentsByMethod,
    visitPaymentRecordsByMethod,
    visitPaymentsByMethod,
    platformCommission,
    provisionalPayoutCount,
    provisionalPayoutVisits,
    provisionalPayoutPackages,
    receiptReviewRows,
    receivedRevenue,
    serviceReceived,
    servicePaymentIncome,
    tips,
    ukrainianCardReceived: paymentsByMethod.ukrainianCard,
    unspecifiedReceived: paymentsByMethod.unspecified,
  };
};

const runAuditCase = (label, actual, expected) => ({
  actual,
  expected,
  metric: label,
  status: Object.is(actual, expected) ? "ok" : "fail",
});

export const auditFinanceLogic = () => {
  const employees = [{name: "Max", commissionRate: 40}];
  const baseVisit = {
    amount: 500,
    commission: 0,
    commissionType: "Без комиссии",
    date: "04.06.2026",
    discount: 0,
    extra: 0,
    master: "",
    payment: "Наличные",
    status: "completed",
    time: "12:00",
    tip: 0,
  };
  const cases = [
    runAuditCase("cash received", getVisitReceivedAmount(baseVisit), 500),
    runAuditCase(
      "20% discount received",
      getVisitReceivedAmount({...baseVisit, discount: 20}),
      400,
    ),
    runAuditCase(
      "full debt received",
      getVisitReceivedAmount({...baseVisit, debt: 500}),
      0,
    ),
    runAuditCase(
      "partial debt received",
      getVisitReceivedAmount({...baseVisit, debt: 200}),
      300,
    ),
    runAuditCase(
      "package visit service income",
      getVisitServiceReceivedAmount({...baseVisit, payment: "Пакет"}),
      0,
    ),
    runAuditCase(
      "certificate visit service income",
      getVisitServiceReceivedAmount({...baseVisit, payment: "Сертификат"}),
      0,
    ),
    runAuditCase(
      "cancelled received",
      getVisitReceivedAmount({...baseVisit, status: "cancelled"}),
      0,
    ),
    runAuditCase(
      "unspecified normalized",
      normalizePaymentMethod(""),
      "unspecified",
    ),
    runAuditCase(
      "booksy received unchanged",
      getVisitReceivedAmount({...baseVisit, commission: 50}),
      500,
    ),
    runAuditCase(
      "booksy manual net",
      getVisitNetProfit({...baseVisit, commission: 50}),
      450,
    ),
    runAuditCase(
      "employee payout",
      getVisitEmployeePayout({...baseVisit, master: "Max"}, employees),
      200,
    ),
    runAuditCase(
      "mono normalized",
      normalizePaymentMethod("monobank"),
      "mono",
    ),
    runAuditCase(
      "ukrainian card normalized",
      normalizePaymentMethod("Укр. карта"),
      "ukrainianCard",
    ),
    runAuditCase(
      "tips received",
      getVisitReceivedAmount({...baseVisit, tip: 50}),
      550,
    ),
    runAuditCase(
      "package tips received",
      getVisitReceivedAmount({...baseVisit, payment: "Пакет", tip: 50}),
      50,
    ),
  ];

  console.table(cases);
  return cases;
};

if (typeof window !== "undefined" && import.meta.env?.DEV) {
  window.auditFinanceLogic = auditFinanceLogic;
}
