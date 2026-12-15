const {hasPermission, PERMISSIONS} = require('../middleware/auth');
const {objectPayload} = require('./financeHelpers');
const {getPayrollRecordScope} = require('./payrollRecordScope');

const text = (...values) => values.find((value) => typeof value === 'string' && value.trim());
const amount = (value) => value == null ? undefined : String(value);

const employeeIdentity = (employee) => employee ? {id: employee.id, name: text(employee.name)} : undefined;

const payoutFields = (payout) => ({
  id: payout.id,
  employeeId: payout.employeeId,
  amount: amount(payout.amount),
  status: text(payout.status),
  paidAt: payout.paidAt,
  cancelledAt: payout.cancelledAt,
  createdAt: payout.createdAt,
  updatedAt: payout.updatedAt,
});

const earningFields = (earning, {canSeeClientName = false, includeSource = true} = {}) => {
  const {
    id, employeeId, visitId, clientPackageId, sourceType, payoutId, createdAt, updatedAt,
    visit, clientPackage, employee, payout,
  } = earning;
  const data = {
    id, employeeId, visitId, clientPackageId, sourceType, payoutId, createdAt, updatedAt,
    actualPrice: amount(earning.actualPrice),
    commissionPercent: amount(earning.commissionPercent),
    amount: amount(earning.amount),
    employee: employeeIdentity(employee),
    payout: payout && Number(payout.employeeId) === Number(employeeId) ? payoutFields(payout) : null,
  };

  if (includeSource && visit) {
    const source = objectPayload(visit.payload);
    data.visit = {
      scheduledAt: visit.scheduledAt,
      payload: {
        date: text(source.date, visit.date),
        time: text(source.time, visit.time),
        service: text(source.service, source.serviceName, visit.service?.name, visit.service),
        client: canSeeClientName
          ? text(source.client, source.clientName, visit.client?.name, visit.clientName, visit.client)
          : undefined,
      },
    };
  }
  if (includeSource && clientPackage) {
    const source = objectPayload(clientPackage.payload);
    data.clientPackage = {
      purchaseDate: text(clientPackage.purchaseDate, source.purchaseDate),
      packageName: text(clientPackage.packageName, source.packageName, clientPackage.package?.name),
      price: amount(clientPackage.price ?? source.price),
      clientName: canSeeClientName
        ? text(clientPackage.clientName, source.client, source.clientName, clientPackage.client?.name)
        : undefined,
    };
  }
  return data;
};

const canSeeEarningClient = (auth, employeeId) =>
  hasPermission(auth, PERMISSIONS.CLIENTS_VIEW) &&
  (hasPermission(auth, PERMISSIONS.CALENDAR_VIEW_ALL) || Number(auth?.employeeId) === Number(employeeId));

const earningResponse = (earning, auth) =>
  earningFields(earning, {canSeeClientName: canSeeEarningClient(auth, earning.employeeId)});

const payoutResponse = (payout, auth) => {
  const earnings = Array.isArray(payout.earnings) && payout.earnings.length > 0
    ? payout.earnings
    : payout.payload?.earningsSnapshot;
  return {
    ...payoutFields(payout),
    employee: employeeIdentity(payout.employee),
    earnings: Array.isArray(earnings)
      ? earnings.filter((earning) => earning && Number(earning.employeeId) === Number(payout.employeeId))
        .map((earning) => earningResponse(earning, auth))
      : undefined,
  };
};

const scopeVisitEarnings = (visit, auth) => {
  if (!visit) return visit;
  const scope = getPayrollRecordScope(auth);
  const candidates = Array.isArray(visit.employeeEarnings) && visit.employeeEarnings.length
    ? visit.employeeEarnings
    : visit.employeeEarning ? [visit.employeeEarning] : [];
  const employeeEarnings = candidates
    .filter((earning) => earning && scope && (!scope.employeeId || Number(earning.employeeId) === scope.employeeId))
    .map((earning) => earningFields(earning, {includeSource: false}));
  const payload = {...objectPayload(visit.payload)};
  delete payload.employeeEarning;
  delete payload.employeeEarnings;
  delete payload.earning;

  return {
    ...visit,
    employee: employeeIdentity(visit.employee),
    employeeEarning: employeeEarnings[0] ?? null,
    employeeEarnings,
    earning: employeeEarnings[0] ?? null,
    payload,
  };
};

module.exports = {earningFields, earningResponse, employeeIdentity, payoutResponse, scopeVisitEarnings};
