const normalizeEmployeeName = (value) =>
  String(value ?? '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replaceAll('ё', 'е');

const objectPayload = (record) =>
  record?.payload && typeof record.payload === 'object' && !Array.isArray(record.payload)
    ? record.payload
    : {};

const getEmployeeNames = (employee) => {
  const payload = objectPayload(employee);
  return new Set(
    [employee?.name, payload.name, ...(Array.isArray(payload.aliases) ? payload.aliases : [])]
      .map(normalizeEmployeeName)
      .filter(Boolean),
  );
};

const primaryIdFields = ['employeeId', 'masterId', 'staffId'];
const primaryNameFields = ['master', 'masterName', 'employeeName'];
const secondaryIdFields = ['secondaryEmployeeId', 'secondMasterId'];
const secondaryNameFields = ['secondaryMaster', 'secondMaster', 'parallelMaster'];
const participantFields = ['parallelEmployees', 'employees', 'parallelMasters'];
const assignmentFields = [
  ...primaryIdFields, ...primaryNameFields, ...secondaryIdFields, ...secondaryNameFields,
  ...participantFields, 'parallelParticipants', 'isParallel',
];

const employeeIdOf = (value) => {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
};

const getAssignment = (source, idFields, nameFields) => ({
  id: idFields.map((field) => employeeIdOf(source[field])).find(Boolean) ?? null,
  name: nameFields.map((field) => normalizeEmployeeName(source[field])).find(Boolean) ?? '',
});

const getParticipantAssignments = (source) =>
  participantFields.flatMap((field) => (Array.isArray(source[field]) ? source[field] : []).map((participant) =>
    typeof participant === 'string'
      ? {id: null, name: normalizeEmployeeName(participant)}
      : {id: employeeIdOf(participant?.employeeId ?? participant?.id), name: normalizeEmployeeName(participant?.name ?? participant?.master)},
  ));

const getRecordAssignments = (record) => {
  const source = {...objectPayload(record), ...Object.fromEntries(
    assignmentFields
      .filter((field) => record?.[field] != null)
      .map((field) => [field, record[field]]),
  )};
  const primary = getAssignment(source, primaryIdFields, primaryNameFields);
  const secondary = getAssignment(source, secondaryIdFields, secondaryNameFields);
  return {primary, secondary, participants: getParticipantAssignments(source), source};
};

const recordBelongsToPrimaryEmployee = (record, employee) => {
  if (!record || !employee) return false;
  const {primary} = getRecordAssignments(record);
  return primary.id ? primary.id === Number(employee.id) : getEmployeeNames(employee).has(primary.name);
};

const recordBelongsToEmployee = (record, employee) => {
  if (!record || !employee) return false;
  const {primary, secondary, participants} = getRecordAssignments(record);
  const names = getEmployeeNames(employee);
  return [primary, secondary, ...participants].some(({id, name}) =>
    id ? id === Number(employee.id) : name && names.has(name),
  );
};

const assertAssignedVisitPayload = async (tx, employee, record, changes) => {
  const forbidden = () => Object.assign(
    new Error('Для изменения состава мастеров нужно право управления всеми записями'),
    {status: 403},
  );
  const current = record ?? {payload: changes};
  const canWrite = record
    ? recordBelongsToEmployee(current, employee)
    : recordBelongsToPrimaryEmployee(current, employee);
  if (!canWrite) throw forbidden();

  const before = getRecordAssignments(current);
  const assignment = Object.fromEntries(
    assignmentFields.filter((field) => Object.hasOwn(before.source, field))
      .map((field) => [field, before.source[field]]),
  );
  const target = {...assignment, ...changes};
  const after = getRecordAssignments({payload: target});
  const employees = await tx.employee.findMany({select: {id: true, name: true, payload: true}});
  const idsByName = new Map();
  for (const item of employees) {
    for (const name of getEmployeeNames(item)) {
      idsByName.set(name, idsByName.has(name) ? null : item.id);
    }
  }
  const keyOf = ({id, name}) => {
    const employeeId = id || idsByName.get(name);
    return employeeId ? `id:${employeeId}` : name ? `name:${name}` : '';
  };
  const keysOf = (snapshot) => new Set(
    [snapshot.primary, snapshot.secondary, ...snapshot.participants].map(keyOf).filter(Boolean),
  );
  const previous = keysOf(before);
  const next = keysOf(after);
  if (
    !recordBelongsToEmployee({payload: target}, employee) ||
    keyOf(before.primary) !== keyOf(after.primary) ||
    previous.size !== next.size ||
    [...next].some((key) => !previous.has(key))
  ) throw forbidden();

  const requestedCount = Number(changes.parallelParticipants);
  const storedCount = Number(before.source.parallelParticipants);
  if (record && (
    (requestedCount > next.size && requestedCount !== storedCount) ||
    (changes.isParallel === true && next.size < 2 && before.source.isParallel !== true)
  )) throw forbidden();

  // An inherited ID must not hide a changed name or a conflicting alias in the request.
  for (const [ids, names, expected] of [
    [primaryIdFields, primaryNameFields, after.primary],
    [secondaryIdFields, secondaryNameFields, after.secondary],
  ]) {
    const references = [
      ...ids.filter((field) => !record || changes[field] !== before.source[field])
        .map((field) => ({id: employeeIdOf(changes[field]), name: ''})),
      ...names.filter((field) => !record || changes[field] !== before.source[field])
        .map((field) => ({id: null, name: normalizeEmployeeName(changes[field])})),
    ].map(keyOf).filter(Boolean);
    if (references.some((key) => key !== keyOf(expected))) throw forbidden();
  }

  const payrollParticipants = Array.isArray(target.parallelEmployees) ? target.parallelEmployees : target.employees;
  if (Array.isArray(payrollParticipants) && payrollParticipants.length > 0) {
    const payroll = getParticipantAssignments({employees: payrollParticipants}).map(keyOf).filter(Boolean);
    if (!payroll.includes(keyOf(after.primary))) throw forbidden();
  }

  return target;
};

const resolveScopedEmployee = async (prisma, auth) => {
  const employeeId = Number(auth?.employeeId);
  if (!Number.isInteger(employeeId) || employeeId <= 0) return null;
  return prisma.employee.findUnique({where: {id: employeeId}});
};

const findScopedClientIds = async (prisma, employee, auth = null) => {
  if (!employee) return [];
  const actorIds = [auth?.sub, auth?.id, auth?.email]
    .filter((val) => val !== undefined && val !== null && String(val).trim() !== '')
    .map(String);

  const [visits, calendarEntries, createdClientLogs] = await Promise.all([
    prisma.visit.findMany({select: {clientId: true, employeeId: true, payload: true}}),
    prisma.calendarEntry.findMany({select: {payload: true}}),
    actorIds.length > 0 && typeof prisma?.auditLog?.findMany === 'function'
      ? prisma.auditLog
          .findMany({
            where: {
              entity: 'Client',
              action: 'create client',
              actorId: {in: actorIds},
            },
            select: {entityId: true},
          })
          .catch(() => [])
      : Promise.resolve([]),
  ]);
  const clientIds = new Set();

  for (const record of [...visits, ...calendarEntries]) {
    if (!recordBelongsToEmployee(record, employee)) continue;
    const payload = objectPayload(record);
    const clientId = Number(record.clientId ?? payload.clientId);
    if (Number.isInteger(clientId) && clientId > 0) clientIds.add(clientId);
  }

  for (const log of createdClientLogs || []) {
    const clientId = Number(log?.entityId);
    if (Number.isInteger(clientId) && clientId > 0) clientIds.add(clientId);
  }

  return [...clientIds];
};

const getScopedClientIds = async (prisma, auth) => {
  const employee = await resolveScopedEmployee(prisma, auth);
  return findScopedClientIds(prisma, employee, auth);
};

const serviceIsAssignedToEmployee = (service, employee) => {
  if (!service || !employee) return false;
  const payload = objectPayload(service);
  const employeeServices = Array.isArray(employee.services) ? employee.services.map(String) : [];
  const assignedIds = Array.isArray(payload.assignedEmployeeIds)
    ? payload.assignedEmployeeIds.map(String)
    : [];
  const assignedNames = Array.isArray(payload.assignedEmployeeNames)
    ? payload.assignedEmployeeNames.map(normalizeEmployeeName)
    : [];
  const employeeNames = getEmployeeNames(employee);

  return (
    employeeServices.includes(String(service.id)) ||
    assignedIds.includes(String(employee.id)) ||
    assignedNames.some((name) => employeeNames.has(name))
  );
};

module.exports = {
  assertAssignedVisitPayload,
  findScopedClientIds,
  getScopedClientIds,
  normalizeEmployeeName,
  recordBelongsToEmployee,
  resolveScopedEmployee,
  serviceIsAssignedToEmployee,
};
