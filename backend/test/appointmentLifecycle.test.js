const test = require('node:test');
const assert = require('node:assert/strict');
const {
  APPOINTMENT_STATUS,
  assertCreatableAppointmentStatus,
  assertEditableAppointmentTransition,
  normalizeAppointmentStatus,
  resolveCalendarConfirmationStatus,
} = require('../domain/appointmentLifecycle');

test('normalizes legacy appointment status aliases', () => {
  assert.equal(normalizeAppointmentStatus('confirmed'), APPOINTMENT_STATUS.CONFIRMED);
  assert.equal(normalizeAppointmentStatus('canceled'), APPOINTMENT_STATUS.CANCELLED);
  assert.equal(normalizeAppointmentStatus('no-show'), APPOINTMENT_STATUS.NO_SHOW);
});

test('allows scheduling lifecycle transitions handled by calendar editing', () => {
  assert.equal(assertEditableAppointmentTransition('scheduled', 'cancelled'), 'cancelled');
  assert.equal(assertEditableAppointmentTransition('cancelled', 'scheduled'), 'scheduled');
  assert.equal(assertEditableAppointmentTransition('no_show', 'scheduled'), 'scheduled');
});

test('requires dedicated actions for completing and reopening completed visits', () => {
  assert.throws(
    () => assertEditableAppointmentTransition('scheduled', 'completed'),
    /completion action/,
  );
  assert.throws(
    () => assertEditableAppointmentTransition('completed', 'scheduled'),
    /revert action/,
  );
  assert.throws(() => assertCreatableAppointmentStatus('completed'), /completion action/);
});

test('rejects unknown statuses instead of persisting arbitrary values', () => {
  assert.throws(() => normalizeAppointmentStatus('waiting-room'), /Unknown appointment status/);
});

const visit = {id: 55, status: 'scheduled', date: '2026-12-30', time: '10:00', payload: {clientId: 7, serviceId: 5, master: 'Therapist A', secondaryMaster: 'Therapist B', duration: 60, note: 'note'}};
test('confirmed status persists, is editable and remains non-financial', () => {
  assert.equal(assertCreatableAppointmentStatus('confirmed'), 'confirmed');
  assert.equal(resolveCalendarConfirmationStatus(visit, {status: 'confirmed'}), 'confirmed');
  assert.equal(resolveCalendarConfirmationStatus({...visit,status:'confirmed'}, {note: 'new note'}), 'confirmed');
  assert.equal(assertEditableAppointmentTransition('confirmed','cancelled'), 'cancelled');
  assert.throws(() => assertEditableAppointmentTransition('confirmed','completed'), /completion action/);
});
test("reset confirmation on a change to any agreed terms; do not auto-confirm a moved appointment", () => {
  for (const patch of [{date:'2026-12-31'}, {time:'10:30'}, {master:'Another'}, {secondaryMaster:'Another'}, {duration:90}, {clientId:8}, {serviceId:6}]) {
    assert.equal(resolveCalendarConfirmationStatus({...visit,status:'confirmed'}, {...patch,status:'confirmed'}), 'scheduled');
    assert.equal(resolveCalendarConfirmationStatus(visit, {...patch,status:'confirmed'}), 'scheduled');
  }
  assert.equal(resolveCalendarConfirmationStatus({...visit,status:'confirmed'}, {date:'30.12.2026',time:'10:00:00', note:'changed'}), 'confirmed');
});
