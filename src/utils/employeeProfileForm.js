// The editor does not render these fields. Preserve their current values when
// sending the full employee update so compensation edits do not reset them.
export const getPreservedEmployeeProfileFields = (employee) => {
  if (!employee) return {};
  return Object.fromEntries(
    ["email", "color", "services"]
      .filter((key) => Object.hasOwn(employee, key) && employee[key] !== undefined)
      .map((key) => [key, employee[key]]),
  );
};
