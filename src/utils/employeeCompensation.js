export const getCompensationMode = (employee) =>
  (employee?.payrollSettings ?? employee?.payload?.payrollSettings)?.compensationMode === "owner"
    ? "owner"
    : "commission";

export const isOwnerCompensation = (employee) => getCompensationMode(employee) === "owner";
