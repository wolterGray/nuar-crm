const {hasPermission, PERMISSIONS} = require('../middleware/auth');

const getPayrollRecordScope = (auth) => {
  if (hasPermission(auth, PERMISSIONS.PAYOUTS_VIEW_ALL)) return {};
  if (!hasPermission(auth, PERMISSIONS.PAYOUTS_VIEW_OWN)) return null;

  const employeeId = Number(auth?.employeeId);
  return {employeeId: Number.isInteger(employeeId) && employeeId > 0 ? employeeId : -1};
};

module.exports = {getPayrollRecordScope};
