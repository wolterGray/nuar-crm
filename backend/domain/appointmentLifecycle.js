const APPOINTMENT_STATUS = Object.freeze({
  SCHEDULED: 'scheduled',
  CONFIRMED: 'confirmed',
  COMPLETED: 'completed',
  CANCELLED: 'cancelled',
  NO_SHOW: 'no_show',
});

const STATUS_ALIASES = new Map([
  ['scheduled', APPOINTMENT_STATUS.SCHEDULED],
  ['planned', APPOINTMENT_STATUS.SCHEDULED],
  ['confirmed', APPOINTMENT_STATUS.CONFIRMED],
  ['booked', APPOINTMENT_STATUS.SCHEDULED],
  ['reserved', APPOINTMENT_STATUS.SCHEDULED],
  ['completed', APPOINTMENT_STATUS.COMPLETED],
  ['done', APPOINTMENT_STATUS.COMPLETED],
  ['closed', APPOINTMENT_STATUS.COMPLETED],
  ['cancelled', APPOINTMENT_STATUS.CANCELLED],
  ['canceled', APPOINTMENT_STATUS.CANCELLED],
  ['no_show', APPOINTMENT_STATUS.NO_SHOW],
  ['no-show', APPOINTMENT_STATUS.NO_SHOW],
  ['noshow', APPOINTMENT_STATUS.NO_SHOW],
]);

const EDITABLE_TRANSITIONS = Object.freeze({
  [APPOINTMENT_STATUS.SCHEDULED]: new Set([
    APPOINTMENT_STATUS.SCHEDULED,
    APPOINTMENT_STATUS.CONFIRMED,
    APPOINTMENT_STATUS.CANCELLED,
    APPOINTMENT_STATUS.NO_SHOW,
  ]),
  [APPOINTMENT_STATUS.CONFIRMED]: new Set([
    APPOINTMENT_STATUS.SCHEDULED,
    APPOINTMENT_STATUS.CONFIRMED,
    APPOINTMENT_STATUS.CANCELLED,
    APPOINTMENT_STATUS.NO_SHOW,
  ]),
  [APPOINTMENT_STATUS.CANCELLED]: new Set([
    APPOINTMENT_STATUS.CANCELLED,
    APPOINTMENT_STATUS.SCHEDULED,
  ]),
  [APPOINTMENT_STATUS.NO_SHOW]: new Set([
    APPOINTMENT_STATUS.NO_SHOW,
    APPOINTMENT_STATUS.SCHEDULED,
  ]),
  [APPOINTMENT_STATUS.COMPLETED]: new Set([APPOINTMENT_STATUS.COMPLETED]),
});

const lifecycleError = (message) => {
  const error = new Error(message);
  error.status = 422;
  return error;
};

const normalizeAppointmentStatus = (value, fallback = APPOINTMENT_STATUS.SCHEDULED) => {
  const normalized = String(value ?? '').trim().toLowerCase();
  if (!normalized) return fallback;

  const status = STATUS_ALIASES.get(normalized);
  if (!status) {
    throw lifecycleError(`Unknown appointment status: ${value}`);
  }
  return status;
};

const assertEditableAppointmentTransition = (fromValue, toValue) => {
  const from = normalizeAppointmentStatus(fromValue);
  const to = normalizeAppointmentStatus(toValue, from);

  if (to === APPOINTMENT_STATUS.COMPLETED && from !== APPOINTMENT_STATUS.COMPLETED) {
    throw lifecycleError('Use the visit completion action to complete an appointment');
  }
  if (from === APPOINTMENT_STATUS.COMPLETED && to !== APPOINTMENT_STATUS.COMPLETED) {
    throw lifecycleError('Use the completed visit revert action to reopen an appointment');
  }
  if (!EDITABLE_TRANSITIONS[from]?.has(to)) {
    throw lifecycleError(`Appointment transition ${from} -> ${to} is not allowed`);
  }

  return to;
};

const assertCreatableAppointmentStatus = (value) => {
  const status = normalizeAppointmentStatus(value);
  if (status === APPOINTMENT_STATUS.COMPLETED) {
    throw lifecycleError('Use the visit completion action to create a completed appointment');
  }
  return status;
};

// Confirmation refers to the exact appointment the client agreed to. The
// calendar's actual status is still open; a meaningful edit invalidates consent.
const appointmentFields = (record = {}) => ({...(record.payload ?? {}), ...record});
const normalizeText = (value) => String(value ?? '').trim().toLowerCase();
const normalizeDate = (value) => {
  const date = normalizeText(value);
  const match = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(date);
  return match ? `${match[3]}-${match[2]}-${match[1]}` : date;
};
const normalizeTime = (value) => {
  const match = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(normalizeText(value));
  return match ? `${match[1].padStart(2,'0')}:${match[2]}` : normalizeText(value);
};
const identity = (id, name) => id ? `id:${String(id)}` : `name:${normalizeText(name)}`;
const appointmentTerms = (record) => ({
  date: normalizeDate(record.date), time: normalizeTime(record.time), duration: Number(record.duration) || 0,
  client: identity(record.clientId, record.client ?? record.clientName),
  service: identity(record.serviceId, record.service ?? record.serviceName),
  master: normalizeText(record.master ?? record.masterName ?? record.employeeName),
  secondaryMaster: normalizeText(record.secondaryMaster ?? record.secondMaster ?? record.parallelMaster),
  participants: (Array.isArray(record.parallelEmployees) ? record.parallelEmployees : [])
    .map((item) => normalizeText(item?.name ?? item?.master)).filter(Boolean).sort().join(','),
});
const resolveCalendarConfirmationStatus = (before, update) => {
  const previous = appointmentFields(before);
  const next = {...previous, ...appointmentFields(update)};
  const status = assertEditableAppointmentTransition(previous.status, next.status);
  if (status !== APPOINTMENT_STATUS.CONFIRMED) return status;
  // Even an explicit confirmation is discarded if it is submitted together
  // with a changed time, therapist, client or service. Confirm the new slot separately.
  const oldTerms = appointmentTerms(previous);
  const newTerms = appointmentTerms(next);
  return Object.keys(oldTerms).some((key) => oldTerms[key] !== newTerms[key])
    ? APPOINTMENT_STATUS.SCHEDULED : status;
};

module.exports = {
  APPOINTMENT_STATUS,
  assertCreatableAppointmentStatus,
  assertEditableAppointmentTransition,
  normalizeAppointmentStatus,
  resolveCalendarConfirmationStatus,
};
