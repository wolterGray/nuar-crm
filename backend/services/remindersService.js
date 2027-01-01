// A real SMS is sent only by the delivery worker after a keyed request is queued.
// This keeps the browser timer/manual button from competing with other devices.
const {prisma} = require('./prismaClient');
const {normalizePhone, sendBulkSms, isSmsDeliveryFeatureEnabled} = require('./smsService');

const SCENARIOS = {
  process: {templateKey: 'sms-reminder', key: /^\d+:(24h|2h):[^:]+:\d{1,2}:\d{2}$/},
  'review-requests': {templateKey: 'review-request', key: /^review:\d+:[^:]+:\d{1,2}:\d{2}$/},
  'inactive-follow-up': {templateKey: 'inactive-follow-up', key: /^inactive:\d+:(14d|30d|60d)$/},
};
const TEST_ACTIONS = {'test': 'sms-reminder-test', 'review-requests-test': 'review-request-test', 'inactive-follow-up-test': 'inactive-follow-up-test'};
const MAX_RECIPIENTS = 100;

// A legacy record can lack a business key. Conservatively avoid sending identical
// text again in the recent visit window (or for a one-time inactive tier).
const legacyMatch = ({templateKey, recipient, messageText, now}) => ({
  channel: 'sms', templateKey, recipient, messageText, deduplicationKey: null,
  status: {in: ['pending', 'retrying', 'processing', 'sent']},
  ...(templateKey === 'inactive-follow-up' ? {} : {createdAt: {gte: new Date(now.getTime() - 48 * 60 * 60 * 1000)}}),
});

async function enqueueScenarioReminder(db, {scenario, item, now}) {
  const key = String(item?.key ?? '').trim();
  const recipient = normalizePhone(item?.phone);
  const messageText = String(item?.message ?? '').trim();
  if (!scenario.key.test(key) || key.length > 200) throw new Error('valid reminder key required');
  if (!recipient || !messageText) throw new Error('phone or message missing');
  const requestedDate = item.sendAt ? new Date(item.sendAt) : now;
  if (!Number.isFinite(requestedDate.getTime())) throw new Error('invalid sendAt');
  const templateKey = scenario.templateKey;
  const deduplicationKey = `automation-sms:${key}`;
  const existing = await db.notificationDelivery.findUnique({where: {deduplicationKey}});
  if (existing) return {duplicate: true};
  if (await db.notificationDelivery.findFirst({where: legacyMatch({templateKey, recipient, messageText, now})})) return {duplicate: true};
  try {
    const delivery = await db.notificationDelivery.create({data: {channel: 'sms', recipient, messageText, templateKey, deduplicationKey, status: 'pending', scheduledAt: new Date(Math.max(now.getTime(), requestedDate.getTime()))}});
    return {delivery};
  } catch (error) {
    // The unique DB index resolves a concurrent submission from two devices.
    if (error?.code === 'P2002' && await db.notificationDelivery.findUnique({where: {deduplicationKey}})) return {duplicate: true};
    throw error;
  }
}

const smsReminders = async (payload, {db = prisma, now = new Date(), sendTest = sendBulkSms, settings = null} = {}) => {
  const {reminders = [], action = 'process'} = payload || {};
  const scenario = SCENARIOS[action];
  const testKey = TEST_ACTIONS[action];
  if (!scenario && !testKey) return {success: false, error: 'unknown reminder action'};
  if (!Array.isArray(reminders) || reminders.length === 0 || reminders.length > MAX_RECIPIENTS || (testKey && reminders.length !== 1)) return {success: false, error: 'invalid reminders array'};
  const scheduled = [], sent = [], failed = [];
  let duplicateCount = 0;
  for (const item of reminders) {
    const {phone, message} = item || {};
    try {
      if (testKey) {
        const result = await sendTest({recipients: [{phone, message}], templateKey: testKey});
        if (result.sent?.length) sent.push(result.sent[0]);
        else failed.push({phone, message, error: result.failed?.[0]?.error || 'test send failed'});
        continue;
      }
      if (settings && !isSmsDeliveryFeatureEnabled(settings, scenario.templateKey, `automation-sms:${item?.key}`)) throw new Error("SMS delivery feature is disabled");
      const {delivery, duplicate} = await enqueueScenarioReminder(db, {scenario, item, now});
      if (duplicate) duplicateCount += 1;
      else scheduled.push({deliveryId: delivery.id, phone: delivery.recipient, message, sendAt: delivery.scheduledAt.toISOString()});
    } catch (error) {
      failed.push({phone, message, error: error.message || 'schedule error'});
    }
  }
  return {success: failed.length === 0, scheduled, sent, failed, duplicateCount};
};

module.exports = {smsReminders, enqueueScenarioReminder, SCENARIOS};
