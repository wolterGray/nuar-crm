import {toDisplayDate} from "./formatters.jsx";
import {getCalendarVisitDisplayStatus} from "./calendarVisitStatus.js";
import {resolveClientName} from "./clientLinks.js";
import {toVisitNumber} from "./visits.jsx";

export const buildPaymentRows = (calendarEntries, visits, clientPackagesOrNow = [], suppliedNow = new Date()) => {
  const clientPackages = Array.isArray(clientPackagesOrNow) ? clientPackagesOrNow : [];
  const now = clientPackagesOrNow instanceof Date ? clientPackagesOrNow : suppliedNow;
  const calendarEntryById = new Map(
    calendarEntries
      .filter((entry) => entry.kind === "visit")
      .map((entry) => [entry.id, entry]),
  );
  const syncedCalendarEntryIds = new Set(
    visits.map((visit) => visit.calendarEntryId).filter(Boolean),
  );

  const normalizeCalendarEntryRow = (entry) => {
    const isPlanned = !["completed","cancelled","no_show"].includes(entry.status);

    return {
      ...entry,
      id: `calendar-${entry.id}`,
      calendarEntryId: entry.id,
      date: toDisplayDate(entry.date),
      status: entry.status || "scheduled",
      displayStatus: getCalendarVisitDisplayStatus(entry, now),
      extra: toVisitNumber(entry.extra),
      tip: toVisitNumber(entry.tip),
      debt: toVisitNumber(entry.debt),
      commission: 0,
      commissionType: entry.commissionType || "Без комиссии",
      discount: toVisitNumber(entry.discount),
      isPlanned,
      cashAmount: entry.cashAmount ?? "",
      cardAmount: entry.cardAmount ?? "",
      paidAmount: entry.paidAmount ?? "",
    };
  };

  const syncedVisits = visits.map((visit) => {
    const entry = calendarEntryById.get(visit.calendarEntryId);
    const hasValue = (value) =>
      value !== undefined && value !== null && String(value).trim() !== "";

    if (!entry) {
      return visit;
    }

    if (visit.manualCompletion === true) return {...visit, date:toDisplayDate(entry.date), displayStatus:getCalendarVisitDisplayStatus(entry,now), profileClientId:hasValue(entry.clientId)&&hasValue(visit.clientId)&&String(entry.clientId)!==String(visit.clientId)?null:(entry.clientId||visit.clientId)};
    return {
      ...visit,
      date: toDisplayDate(entry.date),
      client: entry.client || visit.client,
      master: entry.master || visit.master,
      service: entry.service || visit.service,
      amount: hasValue(entry.amount)
        ? toVisitNumber(entry.amount)
        : toVisitNumber(visit.amount),
      payment: entry.payment || visit.payment || "Не указано",
      packageUsageId: entry.packageUsageId || visit.packageUsageId || "",
      packageName: entry.packageName || visit.packageName || "",
      packageSessionsUsed:
        toVisitNumber(entry.packageSessionsUsed) ||
        toVisitNumber(visit.packageSessionsUsed),
      tip: hasValue(entry.tip) ? toVisitNumber(entry.tip) : toVisitNumber(visit.tip),
      extra: hasValue(entry.extra)
        ? toVisitNumber(entry.extra)
        : toVisitNumber(visit.extra),
      debt: hasValue(entry.debt) ? toVisitNumber(entry.debt) : toVisitNumber(visit.debt),
      commissionType: entry.commissionType || visit.commissionType || "Без комиссии",
      discount: hasValue(entry.discount)
        ? toVisitNumber(entry.discount)
        : toVisitNumber(visit.discount),
      cashAmount: hasValue(entry.cashAmount)
        ? toVisitNumber(entry.cashAmount)
        : visit.cashAmount ?? "",
      cardAmount: hasValue(entry.cardAmount)
        ? toVisitNumber(entry.cardAmount)
        : visit.cardAmount ?? "",
      paidAmount: hasValue(entry.paidAmount)
        ? entry.paidAmount
        : visit.paidAmount ?? "",
      note: entry.note || visit.note || "",
      status: entry.status === "completed" ? "completed" : visit.status,
      displayStatus: getCalendarVisitDisplayStatus(entry, now),
      profileClientId: hasValue(entry.clientId) && hasValue(visit.clientId) && String(entry.clientId) !== String(visit.clientId)
        ? null
        : (hasValue(entry.clientId) ? entry.clientId : visit.clientId),
    };
  });

  const packageSales = clientPackages.map((packageItem) => {
    const client = typeof packageItem.client === "object"
      ? packageItem.client?.name
      : packageItem.client || packageItem.clientName;
    const amount = toVisitNumber(packageItem.price ?? packageItem.payload?.price);
    const payment = packageItem.payment || packageItem.payload?.payment || "Не указано";

    return {
      ...packageItem,
      id: `package-sale-${packageItem.id}`,
      sourceId: packageItem.id,
      recordType: "package_sale",
      readOnly: true,
      client: client || "Без имени",
      master: packageItem.master || packageItem.payload?.master || "—",
      service: `Продажа пакета: ${packageItem.packageName || packageItem.name || packageItem.payload?.packageName || "Пакет"}`,
      date: toDisplayDate(packageItem.purchaseDate || packageItem.payload?.purchaseDate),
      amount,
      paidAmount: amount,
      payment,
      cashAmount: payment === "Наличные" ? amount : packageItem.cashAmount ?? packageItem.payload?.cashAmount ?? "",
      cardAmount: payment === "Карта" ? amount : packageItem.cardAmount ?? packageItem.payload?.cardAmount ?? "",
      commission: 0,
      discount: 0,
      debt: 0,
      extra: 0,
      tip: 0,
      status: "completed",
    };
  });

  return [
    ...calendarEntries
      .filter(
        (entry) =>
          entry.kind === "visit" &&
          !entry.visitId &&
          !syncedCalendarEntryIds.has(entry.id),
      )
      .map(normalizeCalendarEntryRow),
    ...syncedVisits,
    ...packageSales,
  ];
};

// The journal can carry an explicit null link if calendar/journal identities conflict.
export const getPaymentRowClientName = (row, clients = []) => {
  if (row.restricted === true || ["operation", "package_sale"].includes(row.recordType)) {
    return String(row.client ?? "");
  }
  return resolveClientName(clients, {...row, clientId: Object.hasOwn(row, "profileClientId") ? row.profileClientId : row.clientId});
};

export const filterPaymentRows = (paymentRows, paymentFilters, clients = []) =>
  paymentRows.filter(
    (visit) =>
      (!paymentFilters.master || visit.master === paymentFilters.master) &&
      (!paymentFilters.payment || visit.payment === paymentFilters.payment) &&
      (!paymentFilters.client || visit.client === paymentFilters.client || getPaymentRowClientName(visit, clients) === paymentFilters.client) &&
      (!paymentFilters.date || visit.date === toDisplayDate(paymentFilters.date)),
  );
