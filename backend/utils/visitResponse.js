const {hasPermission, PERMISSIONS} = require('../middleware/auth');
const {maskEmail, maskPhoneNumber} = require('../constants/permissions');
const {scopeVisitEarnings} = require('./employeeFinanceResponse');
const {scopeStandbyCompensation}=require('./standbyCompensationAccess');

const phoneFields = new Set(['phone', 'clientphone', 'customerphone', 'contactphone', 'recipientphone']);
const emailFields = new Set(['email', 'clientemail', 'customeremail', 'contactemail', 'recipientemail']);
const socialFields = new Set(['instagram', 'clientinstagram', 'telegram', 'clienttelegram']);

const maskContactFields = (value) => {
  if (Array.isArray(value)) return value.map(maskContactFields);
  if (!value || Object.getPrototypeOf(value) !== Object.prototype) return value;
  return Object.fromEntries(Object.entries(value).map(([field, entry]) => {
    const key = field.replace(/[_-]/g, '').toLowerCase();
    if (phoneFields.has(key)) return [field, typeof entry === 'string' || typeof entry === 'number' ? maskPhoneNumber(entry) : null];
    if (emailFields.has(key)) return [field, typeof entry === 'string' ? maskEmail(entry) : null];
    if (socialFields.has(key)) return [field, entry ? '***' : entry];
    return [field, maskContactFields(entry)];
  }));
};

const protectVisitContacts = (data, auth) =>
  scopeStandbyCompensation(hasPermission(auth, PERMISSIONS.CLIENTS_VIEW_CONTACTS) ? data : maskContactFields(data),auth);

const visitResponse = (visit, auth) => protectVisitContacts(scopeVisitEarnings(visit, auth), auth);

module.exports = {protectVisitContacts, visitResponse};
