const getCompensationMode = (employee) =>
  (employee?.payrollSettings ?? employee?.payload?.payrollSettings)?.compensationMode === 'owner'
    ? 'owner'
    : 'commission';

const isOwnerCompensation = (employee) => getCompensationMode(employee) === 'owner';

module.exports = {getCompensationMode, isOwnerCompensation};
