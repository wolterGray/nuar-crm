const {canAccessWaitlistEntry, isOpenWaitlistStatus} = require('../domain/waitlistAccess');
const {assertRecordVersion} = require('../domain/optimisticConcurrency');
const {getClientReference, matchesVisitClient} = require('./visitAssetPayments');

const syncSiteBookingFromWaitlistStatus = async (
  tx,
  requestId,
  {deleted, linkedCalendarEntryId, now = new Date(), status} = {},
) => {
  const id = String(requestId ?? '').trim();
  if (!id) return;

  const booked = status === 'booked';
  const rejected = status === 'rejected';
  const requestStatus = booked ? 'applied' : deleted || rejected ? 'rejected' : 'pending';
  const calendarEntryId = String(linkedCalendarEntryId ?? '').trim() || null;
  const updated = await tx.$executeRaw`
    update site_booking_requests
    set status = ${requestStatus},
        linked_calendar_entry_id = case
          when ${booked} then coalesce(${calendarEntryId}, linked_calendar_entry_id)
          else linked_calendar_entry_id
        end,
        updated_at = now()
    where id = ${id}
      and (${booked} or status <> 'applied')
      and (status is distinct from ${requestStatus}
        or (${booked} and coalesce(${calendarEntryId}, linked_calendar_entry_id) is distinct from linked_calendar_entry_id))
  `;
  if (!updated) return;

  const events = await tx.notificationEvent.findMany({
    select: {id: true},
    where: {fingerprint: `site-booking:${id}`},
  });
  const eventIds = events.map((event) => event.id);
  if (!eventIds.length) return;

  const action = booked ? 'waitlist_booked' : rejected ? 'waitlist_rejected' : deleted ? 'waitlist_deleted' : 'waitlist_restored';
  const eventState = deleted || rejected || booked
    ? {actionHistory: [{action, at: now.toISOString()}], resolvedAt: now, status: 'resolved'}
    : {actionHistory: [{action, at: now.toISOString()}], resolvedAt: null, status: 'new'};

  await tx.notificationEvent.updateMany({
    data: eventState,
    where: {id: {in: eventIds}},
  });
  await tx.notificationRecipient.updateMany({
    data: eventState,
    where: {notificationEventId: {in: eventIds}},
  });
};

const conflictError = (message) => {
  const error = new Error(message);
  error.status = 409;
  return error;
};

const bookWaitlistEntry = async (tx, waitlistEntryId, calendarEntryId, {auth, calendarEntry, expectedUpdatedAt} = {}) => {
  const before = await tx.waitlistEntry.findUnique({where: {id: waitlistEntryId}});
  if (!before) {
    const error = new Error('Waitlist entry not found');
    error.status = 404;
    throw error;
  }
  if (auth && !canAccessWaitlistEntry(auth, before)) {
    throw Object.assign(new Error('Доступ к записи листа ожидания запрещён'), {status: 403});
  }
  assertRecordVersion(before, expectedUpdatedAt);
  const payload = before.payload && typeof before.payload === 'object' ? before.payload : {};
  if (!isOpenWaitlistStatus(before.status) || payload.deletedAt || payload.linkedCalendarEntryId) {
    throw conflictError('Заявка уже закрыта или привязана к визиту');
  }
  if (calendarEntry && (calendarEntry.kind !== 'visit' ||
    !(await matchesVisitClient(tx, getClientReference(before), getClientReference(calendarEntry))))) {
    throw conflictError('Клиент визита должен совпадать с клиентом в листе ожидания');
  }

  const updated = await tx.waitlistEntry.updateMany({
    where: {id: waitlistEntryId, updatedAt: before.updatedAt},
    data: {
      payload: {...payload, linkedCalendarEntryId: String(calendarEntryId)},
      status: 'booked',
      updatedAt: new Date(Math.max(Date.now(), before.updatedAt.getTime() + 1)),
    },
  });
  if (updated.count !== 1) {
    throw conflictError('Waitlist entry changed while booking. Refresh and retry.');
  }

  await syncSiteBookingFromWaitlistStatus(tx, payload.siteBookingRequestId, {
    linkedCalendarEntryId: calendarEntryId,
    status: 'booked',
  });
  const after = await tx.waitlistEntry.findUnique({where: {id: waitlistEntryId}});
  return {after, before};
};

const rejectWaitlistEntry = async (tx, id, {auth, expectedUpdatedAt, now = new Date()} = {}) => {
  const before = await tx.waitlistEntry.findUnique({where:{id}});
  if (!before) throw Object.assign(new Error('Заявка не найдена'),{status:404});
  if (auth && !canAccessWaitlistEntry(auth,before)) throw Object.assign(new Error('Доступ запрещён'),{status:403});
  if (!expectedUpdatedAt) throw conflictError("Обновите заявку перед отклонением");
  assertRecordVersion(before,expectedUpdatedAt);
  const payload = before.payload && typeof before.payload === 'object' ? before.payload : {};
  if (!isOpenWaitlistStatus(before.status) || payload.deletedAt || payload.linkedCalendarEntryId) throw conflictError('Заявка уже обработана');
  const updated=await tx.waitlistEntry.updateMany({
    where:{id,updatedAt:before.updatedAt},
    data:{status:'closed',payload:{...payload,rejectedAt:now.toISOString()},updatedAt:new Date(Math.max(now.getTime(),before.updatedAt.getTime()+1))},
  });
  if(updated.count!==1)throw conflictError('Заявка изменилась. Обновите календарь.');
  await syncSiteBookingFromWaitlistStatus(tx,payload.siteBookingRequestId,{status:'rejected',now});
  return {before,after:await tx.waitlistEntry.findUnique({where:{id}})};
};

module.exports = {bookWaitlistEntry, rejectWaitlistEntry, syncSiteBookingFromWaitlistStatus};
