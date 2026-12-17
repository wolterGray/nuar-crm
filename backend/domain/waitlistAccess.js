const {hasPermission, PERMISSIONS} = require('../middleware/auth');

const getWaitlistEmployeeId = (entry) =>
  Number(entry?.payload?.employeeId || entry?.payload?.masterId) || null;

const canAccessWaitlistEntry = (auth, entry) => {
  if (hasPermission(auth, PERMISSIONS.CALENDAR_VIEW_ALL)) return true;
  const employeeId = Number(auth?.employeeId) || null;
  return Boolean(employeeId && getWaitlistEmployeeId(entry) === employeeId);
};

const isOpenWaitlistStatus = (status) => !status || status === 'active' || status === 'offered';

module.exports = {canAccessWaitlistEntry, getWaitlistEmployeeId, isOpenWaitlistStatus};
