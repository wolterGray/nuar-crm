const {validationError} = require('../utils/crudHelpers');
const {RECEIPT_KEY_PREFIX} = require('../services/idempotencyService');

const SENSITIVE_SETTINGS_KEYS = [
  'telegramBotToken',
  'telegramChatId',
  'smsApiKey',
  'smsApiSecret',
  'smsSenderName',
  'gmailClientId',
  'gmailClientSecret',
  'gmailRefreshToken',
  'adminPassword',
  'adminEmail',
  'backupEncryptionKey',
  'backupKey',
];

const normalizeKey = (key) => String(key).trim().toLowerCase().replace(/[-_]/g, '');
const sensitiveKeys = new Set(SENSITIVE_SETTINGS_KEYS.map(normalizeKey));
const isSettingsKey = (key) => ['settings', 'appsettings'].includes(normalizeKey(key));
const isSensitiveSetting = (key) =>
  sensitiveKeys.has(normalizeKey(key)) || /(?:token|secret|password|apikey|credential)s?$/.test(normalizeKey(key));
const isSensitiveStandaloneKey = (key) => /secret|token|backup|credential/i.test(key);
const isReservedStateKey = (key) => String(key).startsWith(RECEIPT_KEY_PREFIX);
const isRecord = (value) => Boolean(value && typeof value === 'object' && !Array.isArray(value));

const containsSensitiveSettings = (value) =>
  Boolean(value && typeof value === 'object' && Object.entries(value).some(
    ([key, item]) => isSensitiveSetting(key) || containsSensitiveSettings(item),
  ));

const stripSensitiveSettings = (value) => {
  if (Array.isArray(value)) return value.map(stripSensitiveSettings);
  if (!isRecord(value)) return value;

  return Object.fromEntries(Object.entries(value).flatMap(([key, item]) =>
    isSensitiveSetting(key) ? [] : [[key, stripSensitiveSettings(item)]],
  ));
};

const sanitizePayload = (key, payload, isOwner) => {
  if (isReservedStateKey(key)) return null;
  if (isOwner) return payload;
  if (isSensitiveStandaloneKey(key)) return null;
  return isSettingsKey(key) ? stripSensitiveSettings(payload) : payload;
};

const sanitizeEntries = (entries, isOwner) =>
  Object.fromEntries(Object.entries(entries).flatMap(([key, payload]) => {
    const sanitized = sanitizePayload(key, payload, isOwner);
    return sanitized === null ? [] : [[key, sanitized]];
  }));

const isSensitiveStateEntry = (key, payload) =>
  isSensitiveStandaloneKey(key) || (isSettingsKey(key) && containsSensitiveSettings(payload));

const preserveSensitiveSettings = (previous, next) => {
  if (!containsSensitiveSettings(previous)) return next;
  if (!isRecord(previous) || !isRecord(next)) {
    throw validationError('Настройки с секретными полями может заменить только владелец');
  }

  return Object.fromEntries([
    ...Object.entries(next),
    ...Object.entries(previous).flatMap(([key, item]) => {
      if (isSensitiveSetting(key)) return [[key, item]];
      if (!containsSensitiveSettings(item)) return [];
      return [[key, Object.hasOwn(next, key) ? preserveSensitiveSettings(item, next[key]) : item]];
    }),
  ]);
};

const getStateWritePayload = (key, previous, next, isOwner) =>
  !isOwner && isSettingsKey(key) ? preserveSensitiveSettings(previous, next) : next;

const sanitizeAuditSnapshot = (key, payload) =>
  key === 'bulk' && isRecord(payload) ? sanitizeEntries(payload, false) : sanitizePayload(key, payload, false);

module.exports = {
  SENSITIVE_SETTINGS_KEYS,
  getStateWritePayload,
  isReservedStateKey,
  isSensitiveStateEntry,
  sanitizeAuditSnapshot,
  sanitizeEntries,
  sanitizePayload,
};
