// backend/services/smsService.js
// Service for sending bulk SMS using SMSAPI.
// This module is used by the /functions/bulk-sms endpoint.

const {prisma} = require('./prismaClient');
const MAX_RECIPIENTS = 100;
const MAX_DELIVERY_ATTEMPTS = 3;

const loadAppSettings = async () =>
  prisma.systemState
    .findUnique({where: {key: 'appSettings'}})
    .then((row) => (row?.payload && typeof row.payload === 'object' ? row.payload : {}))
    .catch(() => ({}));

const isSmsAutomationEnabled = (settings = {}) =>
  settings.smsEnabled === true &&
  (settings.smsRemindersEnabled === true ||
    settings.reviewRequestsEnabled === true ||
    settings.inactiveFollowUpEnabled === true ||
    settings.smartNotificationAutoSmsEnabled === true);

const isSmsDeliveryFeatureEnabled = (settings = {}, templateKey = '', deduplicationKey = '') => {
  if (settings.smsEnabled !== true) return false;

  const key = String(templateKey ?? '').trim();
  if (key === 'review-request' || key === 'review-request-test') return settings.reviewRequestsEnabled === true;
  if (key === 'inactive-follow-up' || key === 'inactive-follow-up-test') {
    const tier = /^automation-sms:inactive:\d+:(14|30|60)d$/.exec(deduplicationKey)?.[1];
    return settings.inactiveFollowUpEnabled === true && (!tier || settings[`inactiveFollowUp${tier}Enabled`] !== false);
  }
  if (key === 'package_ending' || key.startsWith('certificate_')) {
    return settings.smartNotificationAutoSmsEnabled === true;
  }

  const reminder = /^automation-sms:\d+:(24h|2h):/.exec(deduplicationKey)?.[1];
  return settings.smsRemindersEnabled === true && (!reminder || settings[`smsReminder${reminder}Enabled`] !== false);
};

// Normalizes Polish phone numbers to E.164 format without '+' (e.g., 48xxxxxxxxx)
const normalizePhone = (value) => {
  const digits = String(value ?? '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('48') && digits.length === 11) return digits;
  if (digits.length === 9) return `48${digits}`;
  // fallback: keep digits if length >= 9
  return digits.length >= 9 ? digits : '';
};

/**
 * Low‑level SMS sender using the SMSAPI token from environment.
 * Returns a normalized provider result for backend routes and workers.
 */
const sendSms = async ({ to, message, from }) => {
  const token = String(process.env.SMSAPI_TOKEN ?? '').trim();
  if (!token) {
    return { ok: false, error: 'SMSAPI_TOKEN is not configured' };
  }
  const sender = from || process.env.SMSAPI_SENDER || process.env.SMSAPI_FROM || 'NUAR';
  const params = new URLSearchParams({
    to,
    message,
    from: sender,
    format: 'json',
    encoding: 'utf-8',
  });
  try {
    const response = await fetch(`https://api.smsapi.pl/sms.do?${params.toString()}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    const raw = await response.text();
    let parsed = {};
    try { parsed = JSON.parse(raw); } catch { parsed = { raw }; }
    if (!response.ok) {
      return {
        ok: false,
        error: String(parsed.message ?? parsed.error ?? raw).trim() || `SMS API error ${response.status}`,
        providerResponse: parsed,
      };
    }
    const messageId = String((parsed.list?.[0]?.id ?? parsed.id ?? '').trim()) || undefined;
    return { ok: true, messageId, providerResponse: parsed };
  } catch {
    return {ok:false, uncertain:true, error: 'SMSAPI: результат отправки не подтверждён. Проверьте историю провайдера; автоматический повтор остановлен.'};
  }
};

const getRecipientPhone = (item) =>
  typeof item === 'string' ? item : item?.phone;

const getRecipientMessage = (item, fallbackMessage) =>
  typeof item === 'string' ? fallbackMessage : item?.message ?? fallbackMessage;

const queueSmsDelivery = async ({
  message,
  notificationEventId = null,
  phone,
  scheduledAt = null,
  status = 'pending',
  templateKey = null,
}) => {
  const normalizedPhone = normalizePhone(phone);
  const text = String(message ?? '').trim();

  if (!normalizedPhone || !text) {
    throw new Error('phone or message missing');
  }

  return prisma.notificationDelivery.create({
    data: {
      channel: 'sms',
      messageText: text,
      notificationEventId,
      recipient: normalizedPhone,
      scheduledAt,
      status,
      templateKey,
    },
  });
};

const markDeliverySent = (delivery, result) =>
  prisma.notificationDelivery.update({
    where: {id: delivery.id},
    data: {
      attempts: {increment: 1},
      errorMessage: null,
      providerMessageId: result.messageId ?? delivery.providerMessageId,
      sentAt: new Date(),
      status: 'sent',
    },
  });

const createDeliveryFailureNotification = async (prisma, deliveryId, recipient, channel, errorMessage, notificationEventId) => {
  try {
    let clientName = null;
    let clientId = null;

    if (notificationEventId) {
      const parentEvent = await prisma.notificationEvent.findUnique({
        where: { id: notificationEventId },
        select: { clientId: true, clientName: true },
      });
      if (parentEvent) {
        clientId = parentEvent.clientId;
        clientName = parentEvent.clientName;
      }
    }

    const channelName = channel === 'sms' ? 'SMS' : 'Telegram';
    await prisma.notificationEvent.upsert({
      where: { fingerprint: `delivery-failed:${channel}:${deliveryId}` },
      create: {
        fingerprint: `delivery-failed:${channel}:${deliveryId}`,
        source: 'delivery-worker',
        type: 'delivery_failed',
        entityType: 'notification_delivery',
        entityId: String(deliveryId),
        clientId,
        clientName,
        priority: 'high',
        score: 85,
        title: `Ошибка отправки ${channelName}`,
        message: `Для: ${recipient} · ${errorMessage}`,
        recommendedAction: 'contact_client',
        status: 'new',
      },
      update: {
        message: `Для: ${recipient} · ${errorMessage}`,
      },
    });
  } catch (err) {
    console.error('Failed to create delivery failure notification:', err);
  }
};

const markDeliveryFailed = async (delivery, errorMessage, retrying = false) => {
  const updated = await prisma.notificationDelivery.update({
    where: {id: delivery.id},
    data: {
      attempts: {increment: 1},
      errorMessage,
      status: retrying ? 'retrying' : 'failed',
    },
  });

  if (!retrying) {
    await createDeliveryFailureNotification(
      prisma,
      delivery.id,
      delivery.recipient,
      'sms',
      errorMessage,
      delivery.notificationEventId
    );
  }
  return updated;
};

const markDeliverySkipped = (delivery, reason) =>
  prisma.notificationDelivery.update({
    where: {id: delivery.id},
    data: {
      errorMessage: reason,
      status: 'skipped',
    },
  });

// A durable, atomic claim prevents an API invocation and worker from racing.
// A crash after provider acceptance is ambiguous; leave processing rows for review.
const claimSmsDelivery = async (db, delivery) => {
  const claimed = await db.notificationDelivery.updateMany({
    where: {id: delivery.id, status: {in: ['pending', 'retrying']}},
    data: {status: 'processing'},
  });
  return claimed.count === 1;
};

const shouldRetrySmsDelivery = (result, nextAttempts) => result?.uncertain !== true && nextAttempts < MAX_DELIVERY_ATTEMPTS;

const sendQueuedSmsDelivery = async (delivery) => {
  if (!await claimSmsDelivery(prisma, delivery)) return {deliveryId: delivery.id, phone: delivery.recipient, status: 'duplicate'};
  const result = await sendSms({
    message: delivery.messageText,
    to: delivery.recipient,
  });

  if (result.ok) {
    await markDeliverySent(delivery, result);
    return {
      deliveryId: delivery.id,
      phone: delivery.recipient,
      providerMessageId: result.messageId ?? '',
      status: 'sent',
    };
  }

  const nextAttempts = Number(delivery.attempts || 0) + 1;
  const retrying = shouldRetrySmsDelivery(result, nextAttempts);
  await markDeliveryFailed(delivery, result.error || 'SMS send failed', retrying);

  return {
    deliveryId: delivery.id,
    error: result.error || 'SMS send failed',
    phone: delivery.recipient,
    status: retrying ? 'retrying' : 'failed',
  };
};

/**
 * Sends bulk SMS messages.
 * @param {Object} params
 * @param {Array<{phone:string, message?:string, clientId?:string, clientName?:string}>} params.recipients - list of recipients.
 * @param {string} params.message - default message to use when recipient.item.message is omitted.
 * @returns {Promise<Object>} Result containing sent and failed arrays.
 */
const sendBulkSms = async ({ recipients = [], message = '', templateKey = null }) => {
  if (!process.env.SMSAPI_TOKEN) {
    throw new Error('SMSAPI_TOKEN is not configured');
  }
  if (!Array.isArray(recipients) || recipients.length === 0) {
    throw new Error('recipients array is required');
  }
  if (recipients.length > MAX_RECIPIENTS) {
    throw new Error(`Too many recipients – maximum is ${MAX_RECIPIENTS}`);
  }

  const sent = [];
  const failed = [];

  for (const item of recipients) {
    const phone = normalizePhone(getRecipientPhone(item));
    const txt = String(getRecipientMessage(item, message) ?? '').trim();
    const clientId = typeof item === 'string' ? '' : String(item.clientId ?? '').trim();
    const clientName = typeof item === 'string' ? '' : String(item.clientName ?? '').trim();
    if (!phone || !txt) {
      failed.push({ clientId, clientName, phone, error: 'phone or message missing', status: 'failed' });
      continue;
    }

    let delivery;
    try {
      delivery = await queueSmsDelivery({
        message: txt,
        phone,
        scheduledAt: new Date(),
        templateKey,
      });
    } catch (error) {
      failed.push({
        clientId,
        clientName,
        phone,
        error: error instanceof Error ? error.message : 'delivery log failed',
        status: 'failed',
      });
      continue;
    }

    const result = await sendQueuedSmsDelivery(delivery);
    const entry = {
      clientId,
      clientName,
      deliveryId: delivery.id,
      phone,
      message: txt,
      providerMessageId: result.providerMessageId ?? '',
      status: result.status,
      error: result.error ?? '',
    };
    if (result.status === 'sent') sent.push(entry); else failed.push(entry);
    // pause to respect rate limits
    await new Promise((resolve) => setTimeout(resolve, 150));
  }

  return { sent, failed, sentCount: sent.length, failedCount: failed.length };
};

const processDueSmsDeliveries = async ({limit = 50} = {}) => {
  const settings = await loadAppSettings();

  if (!isSmsAutomationEnabled(settings)) {
    return {
      processed: 0,
      results: [],
      skipped: true,
      skippedReason: 'sms_disabled',
    };
  }

  if (!String(process.env.SMSAPI_TOKEN ?? '').trim()) {
    return {
      processed: 0,
      results: [],
      skipped: true,
      skippedReason: 'sms_not_configured',
    };
  }

  const dueDeliveries = await prisma.notificationDelivery.findMany({
    where: {
      attempts: {lt: MAX_DELIVERY_ATTEMPTS},
      channel: 'sms',
      scheduledAt: {lte: new Date()},
      status: {in: ['pending', 'retrying']},
    },
    orderBy: [{scheduledAt: 'asc'}, {createdAt: 'asc'}],
    take: limit,
  });

  const results = [];
  let skippedDisabled = 0;
  for (const delivery of dueDeliveries) {
    if (!isSmsDeliveryFeatureEnabled(settings, delivery.templateKey, delivery.deduplicationKey)) {
      skippedDisabled += 1;
      await markDeliverySkipped(delivery, 'SMS delivery feature is disabled');
      continue;
    }
    const result = await sendQueuedSmsDelivery(delivery);
    if (result.status !== 'duplicate') results.push(result);
    await new Promise((resolve) => setTimeout(resolve, 150));
  }

  return {
    processed: results.length,
    results,
    skippedDisabled,
  };
};

module.exports = {
  MAX_RECIPIENTS,
  claimSmsDelivery,
  shouldRetrySmsDelivery,
  isSmsDeliveryFeatureEnabled,
  isSmsAutomationEnabled,
  normalizePhone,
  processDueSmsDeliveries,
  queueSmsDelivery,
  sendBulkSms,
};
