const syncSiteBookingFromWaitlistStatus = async (
  tx,
  requestId,
  {deleted, linkedCalendarEntryId, now = new Date(), status} = {},
) => {
  const id = String(requestId ?? '').trim();
  if (!id) return;

  const booked = status === 'booked';
  const requestStatus = booked ? 'applied' : deleted ? 'rejected' : 'pending';
  const calendarEntryId = String(linkedCalendarEntryId ?? '').trim() || null;
  await tx.$executeRaw`
    update site_booking_requests
    set status = ${requestStatus},
        linked_calendar_entry_id = case
          when ${booked} then coalesce(${calendarEntryId}, linked_calendar_entry_id)
          else linked_calendar_entry_id
        end,
        updated_at = now()
    where id = ${id}
  `;

  const events = await tx.notificationEvent.findMany({
    select: {id: true},
    where: {fingerprint: `site-booking:${id}`},
  });
  const eventIds = events.map((event) => event.id);
  if (!eventIds.length) return;

  const action = booked ? 'waitlist_booked' : deleted ? 'waitlist_deleted' : 'waitlist_restored';
  const eventState = deleted || booked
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

const bookWaitlistEntry = async (tx, waitlistEntryId, calendarEntryId) => {
  const before = await tx.waitlistEntry.findUnique({where: {id: waitlistEntryId}});
  if (!before) {
    const error = new Error('Waitlist entry not found');
    error.status = 404;
    throw error;
  }
  if (['booked', 'closed', 'deleted'].includes(before.status)) {
    throw conflictError('Waitlist entry is already finalized');
  }

  const payload = before.payload && typeof before.payload === 'object' ? before.payload : {};
  const updated = await tx.waitlistEntry.updateMany({
    where: {id: waitlistEntryId, updatedAt: before.updatedAt},
    data: {
      payload: {...payload, linkedCalendarEntryId: String(calendarEntryId)},
      status: 'booked',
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

module.exports = {bookWaitlistEntry, syncSiteBookingFromWaitlistStatus};
