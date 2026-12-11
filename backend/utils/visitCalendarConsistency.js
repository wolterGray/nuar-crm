const asObject = (value) =>
  value && typeof value === 'object' && !Array.isArray(value) ? value : {};

const optionalPositiveInt = (value, fallback = null) => {
  if (value === '' || value === null || value === undefined) return fallback;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
};

const toScheduledAt = (date, time) => {
  if (!date) return null;
  const value = new Date(`${date}T${time || '00:00'}:00`);
  return Number.isNaN(value.getTime()) ? null : value;
};

async function assertStandaloneVisitMutation(tx, visit) {
  if (!visit) return;
  if (!visit.calendarEntryId && !await tx.calendarEntry.findUnique({where: {visitId: visit.id}})) {
    return;
  }

  const error = new Error(
    'Calendar visits must be changed through the calendar or completed visit endpoints',
  );
  error.code = 'CALENDAR_VISIT_DIRECT_MUTATION';
  error.status = 409;
  throw error;
}

async function findLinkedCalendarVisit(tx, entry, requestedVisitId = null) {
  const visit = await tx.visit.findUnique({where: {calendarEntryId: entry.id}});
  const reverseEntry = visit && !entry.visitId
    ? await tx.calendarEntry.findUnique({where: {visitId: visit.id}})
    : null;

  if (
    (entry.visitId && entry.visitId !== visit?.id) ||
    (reverseEntry && reverseEntry.id !== entry.id) ||
    (requestedVisitId !== null && requestedVisitId !== visit?.id)
  ) {
    const error = new Error('Визит не соответствует записи календаря');
    error.code = 'CALENDAR_VISIT_LINK_CONFLICT';
    error.status = 409;
    throw error;
  }

  return visit;
}

function stripCalendarVisitLink(payload) {
  const entry = {...payload};
  delete entry.visitId;
  return entry;
}

/**
 * CalendarEntry is the booking source of truth. A linked Visit is the immutable
 * financial fact, but its appointment snapshot must follow calendar reschedules.
 */
const buildLinkedVisitCalendarUpdate = (visit, calendarEntry) => {
  const visitPayload = asObject(visit?.payload);
  const calendarPayload = asObject(calendarEntry?.payload);
  const date = calendarEntry?.date ?? calendarPayload.date ?? visitPayload.date ?? '';
  const time = calendarEntry?.time ?? calendarPayload.time ?? visitPayload.time ?? '';

  return {
    calendarEntryId: calendarEntry.id,
    clientId: optionalPositiveInt(calendarPayload.clientId, visit?.clientId ?? null),
    employeeId: optionalPositiveInt(
      calendarPayload.employeeId ?? calendarPayload.masterId,
      visit?.employeeId ?? null,
    ),
    notes:
      calendarPayload.note === undefined
        ? visit?.notes ?? null
        : String(calendarPayload.note || '').trim() || null,
    payload: {
      ...visitPayload,
      ...calendarPayload,
      calendarEntryId: calendarEntry.id,
      date,
      inputDate: date,
      status: calendarEntry.status ?? calendarPayload.status ?? visitPayload.status,
      time,
    },
    scheduledAt: toScheduledAt(date, time),
    serviceId: optionalPositiveInt(calendarPayload.serviceId, visit?.serviceId ?? null),
  };
};

module.exports = {
  assertStandaloneVisitMutation,
  buildLinkedVisitCalendarUpdate,
  findLinkedCalendarVisit,
  stripCalendarVisitLink,
  toScheduledAt,
};
