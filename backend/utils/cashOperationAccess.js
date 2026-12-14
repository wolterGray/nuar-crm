const {hasPermission, PERMISSIONS} = require('../middleware/auth');

const isCashOperation = (visit) =>
  [visit?.recordType, visit?.payload?.recordType].some((type) => String(type ?? '').trim() === 'operation');

const assertCashOperationAccess = (auth, current, target) => {
  if (
    !hasPermission(auth, PERMISSIONS.FINANCE_DAY_CLOSE) &&
    (isCashOperation(current) || isCashOperation(target))
  ) {
    throw Object.assign(new Error('Доступ запрещён: требуется право управления кассой'), {status: 403});
  }
};

module.exports = {assertCashOperationAccess};
