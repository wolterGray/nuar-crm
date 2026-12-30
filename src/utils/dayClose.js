import {formatAppDate, INPUT_DATE_FORMAT, parseAppDate} from "./dateUtils.js";
import {toFinanceNumber} from "./finance.js";
import {paymentGroups} from "./payments.js";
import {toDisplayDate} from "./formatters.jsx";

export const normalizeCloseDate = (value) => {
  const parsed = parseAppDate(value);

  return parsed ? formatAppDate(parsed, INPUT_DATE_FORMAT) : String(value ?? "").trim();
};

export const parseDayCloseAmount = (value) => toFinanceNumber(value);

export const getClosedDayJournal = (record) => {
  if (!record) return null;
  const snapshot = record.journal ?? record.payload?.journal ?? {};
  const paymentsByMethod = {
    cash: record.cash,
    card: record.card,
    blik: record.blik,
    certificate: record.certificates,
    package: record.packages,
    ...snapshot.paymentsByMethod,
  };
  return {
    ...snapshot,
    cashReceived: snapshot.cashReceived ?? paymentsByMethod.cash,
    cardReceived: snapshot.cardReceived ?? paymentsByMethod.card,
    receivedRevenue: snapshot.receivedRevenue ?? record.total,
    paymentsByMethod,
  };
};

export const buildDayCloseBreakdown = (journal = {}) =>
  paymentGroups
    .map((group) => ({
      ...group,
      count: journal.paymentRecordsByMethod?.[group.key] ?? 0,
      value: toFinanceNumber(journal.paymentsByMethod?.[group.key]),
    }))
    .filter((item) => item.value > 0 || item.count > 0);

export const calculateDayCloseVariance = ({
  actualCashInDrawer = 0,
  cashWithdrawal = 0,
  cashDrawerExpenses = 0,
  journalCash = 0,
}) => {
  const expectedCash = Math.max(0, Math.round((toFinanceNumber(journalCash) - toFinanceNumber(cashWithdrawal) - toFinanceNumber(cashDrawerExpenses)) * 100) / 100);
  const actual = toFinanceNumber(actualCashInDrawer);
  const variance = Math.round((actual - expectedCash) * 100) / 100;

  return {
    actual,
    expectedCash,
    variance,
  };
};

export const buildDayCloseRecord = ({
  actualCashInDrawer = 0,
  cashWithdrawal = 0,
  closedAt = new Date().toISOString(),
  date,
  id,
  journal,
  note = "",
}) => {
  const normalizedDate = normalizeCloseDate(date);
  const {actual, expectedCash, variance} = calculateDayCloseVariance({
    actualCashInDrawer,
    cashWithdrawal,
    journalCash: journal?.cashReceived ?? 0,
    cashDrawerExpenses: journal?.cashDrawerExpenses ?? 0,
  });

  return {
    actual: {
      cashInDrawer: actual,
      cashWithdrawal: toFinanceNumber(cashWithdrawal),
    },
    closedAt,
    date: normalizedDate,
    expectedCash,
    id,
    journal,
    note: String(note ?? "").trim(),
    status: "closed",
    variance,
  };
};

export const findDayCloseRecord = (records = [], date) => {
  const normalizedDate = normalizeCloseDate(date);

  return (
    records.find((record) => normalizeCloseDate(record.date) === normalizedDate) ??
    null
  );
};

export const sortDayCloseRecords = (records = []) =>
  [...records].sort((left, right) =>
    normalizeCloseDate(right.date).localeCompare(normalizeCloseDate(left.date)),
  );

export const getRecentDayCloseRecords = (records = [], limit = 14) =>
  sortDayCloseRecords(records).slice(0, limit);

export const formatDayCloseLabel = (date) => toDisplayDate(date) || date || "—";

export const formatDayCloseVariance = (variance) => {
  if (variance == null) return "Расхождение недоступно";
  const value = toFinanceNumber(variance);

  if (value === 0) {
    return "Сходится";
  }

  return value > 0 ? `Излишек ${value} zł` : `Недостача ${Math.abs(value)} zł`;
};

export const getWarsawCloseDate = (now = new Date()) =>
  new Intl.DateTimeFormat("sv-SE", {timeZone: "Europe/Warsaw", year: "numeric", month: "2-digit", day: "2-digit"}).format(now);

export const isExplicitCloseAmount = (value) => {
  if (typeof value !== "number" && typeof value !== "string") return false;
  if (typeof value === "string" && !/^\d+(?:\.\d{1,2})?$/.test(value.trim())) return false;
  const amount = Number(value);
  return Number.isFinite(amount) && amount >= 0 &&
    Math.abs(amount * 100 - Math.round(amount * 100)) < 1e-6;
};

const terminalCloseStatuses = new Set(["completed", "done", "closed", "cancelled", "canceled", "no_show", "no-show", "noshow"]);

export const buildDayCloseControl = ({
  calendarEntries = [], date, serverControl, financialIssues = [], journal = {}, now = new Date(),
} = {}) => {
  const localOpen = calendarEntries.filter((entry) =>
    (entry.kind ?? entry.payload?.kind) === "visit" &&
    normalizeCloseDate(entry.date ?? entry.payload?.date) === date &&
    !terminalCloseStatuses.has(String(entry.status ?? entry.payload?.status ?? "").trim().toLowerCase())
  );
  const entryMap = new Map(calendarEntries.map((entry) => [String(entry.id), entry]));
  const openVisits = (Array.isArray(serverControl?.openVisits) ? serverControl.openVisits :
    localOpen.map((entry) => ({entryId: entry.id, date, time: entry.time})))
    .map((item) => {
      const entry = entryMap.get(String(item.entryId));
      return {...item, service: entry?.service, master: entry?.master};
    }).sort((a, b) => String(a.time ?? "").localeCompare(String(b.time ?? "")));
  const issues = financialIssues.filter((issue) => normalizeCloseDate(issue.date) === date);
  const warnings = [];
  const unspecified = toFinanceNumber(journal.paymentsByMethod?.unspecified);
  const unsplit = toFinanceNumber(journal.paymentsByMethod?.mixed);
  if (unspecified > 0) warnings.push({key: "unspecified", label: "Не указан способ оплаты", amount: unspecified, count: journal.paymentRecordsByMethod?.unspecified});
  if (unsplit > 0) warnings.push({key: "mixed", label: "Смешанная оплата без разбивки", amount: unsplit, count: journal.paymentRecordsByMethod?.mixed});
  if (toFinanceNumber(journal.debtAmount) > 0) warnings.push({key: "debt", label: "Долги клиентов", amount: journal.debtAmount, count: journal.debtCount});
  if (toFinanceNumber(journal.provisionalPayoutCount) > 0) warnings.push({key: "payout", label: "Предварительные начисления мастерам", count: journal.provisionalPayoutCount});
  return {
    openVisits, issues, warnings,
    futureDate: Boolean(serverControl?.futureDate || date > getWarsawCloseDate(now)),
    blocked: Boolean(serverControl?.futureDate || date > getWarsawCloseDate(now) || openVisits.length),
  };
};
