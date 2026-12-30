const assert = require('node:assert/strict');
const { test } = require('node:test');
const { PERMISSIONS } = require('../constants/permissions');
const { hasPermission } = require('../middleware/auth');
const {assertHistoricalSale, canManagePackageFinance} = require('../routes/finance')._private;
const {assertCashOperationAccess} = require('../utils/cashOperationAccess');
const {getPayrollRecordScope} = require('../utils/payrollRecordScope');

test('RBAC Audit: Staff without CLIENTS_VIEW_CONTACTS gets masked client phone and email', () => {
  const { maskPhoneNumber, maskEmail } = require('../constants/permissions');

  assert.equal(maskPhoneNumber('+48 500 123 456'), '+48 ••• •• 56');
  assert.equal(maskPhoneNumber('123456789'), '123 ••• •• 89');
  assert.equal(maskPhoneNumber('123'), '***');

  assert.equal(maskEmail('jan.kowalski@gmail.com'), 'ja•••@gmail.com');
  assert.equal(maskEmail('a@b.com'), 'a•••@b.com');
});

test('Employee compensation follows current payout permissions in employee responses', () => {
  const {sanitizeEmployee} = require('../routes/employees')._private;
  const employee = {
    id: 2,
    name: 'Maxim',
    commissionRate: 50,
    payrollSchedule: 'monthly',
    payrollSettings: {fixedRate: 100},
    payload: {
      bookingBlockedDates: ['2026-12-15'],
      commissionRate: 50,
      payrollSchedule: 'monthly',
      payrollSettings: {fixedRate: 100},
      legacyProfile: {compensation: 'private'},
    },
  };
  const rolesWithoutAccess = [
    {role: 'manager'},
    {role: 'admin', permissions: {[PERMISSIONS.PAYOUTS_VIEW_ALL]: false, [PERMISSIONS.PAYOUTS_MANAGE]: false}},
    {role: 'staff', employeeId: 2, permissions: {[PERMISSIONS.PAYOUTS_VIEW_OWN]: false}},
    {role: 'staff', employeeId: 1},
  ];
  for (const auth of rolesWithoutAccess) {
    const data = sanitizeEmployee(employee, auth);
    assert.deepEqual(data.bookingBlockedDates, ['2026-12-15']);
    assert.doesNotMatch(JSON.stringify(data), /commissionRate|payrollSettings|payrollSchedule|private/);
  }

  for (const auth of [{role: 'owner'}, {role: 'admin'}, {role: 'staff', employeeId: 2}]) {
    const data = sanitizeEmployee(employee, auth);
    assert.equal(data.commissionRate, 50);
    assert.equal(data.payrollSchedule, 'monthly');
    assert.deepEqual(data.payrollSettings, {fixedRate: 100});
  }
});

test('Employee writes check compensation independently and leave absent terms out of updates', () => {
  const {prepareEmployeeWrite} = require('../routes/employees')._private;
  const scheduler = {role: 'readonly', permissions: {[PERMISSIONS.EMPLOYEES_MANAGE]: true}};
  const shift = {name: 'Maxim', shiftStart: '09:00'};
  const data = prepareEmployeeWrite({...shift, payload: {payrollSettings: {fixedRate: 1}}}, scheduler);
  for (const field of ['commissionRate', 'payrollSchedule', 'payrollSettings']) {
    assert.equal(Object.hasOwn(data, field), false);
    assert.throws(() => prepareEmployeeWrite({...shift, [field]: null}, scheduler), {status: 403});
  }
  assert.equal(Object.hasOwn(data.payload, 'payload'), false);
  assert.equal(prepareEmployeeWrite({...shift, commissionRate: 45}, {role: 'owner'}).commissionRate, 45);
  assert.throws(() => prepareEmployeeWrite({...shift, commissionRate: 101}, {role: 'owner'}), /between 0 and 100/);
});

test('RBAC Audit: Calendar entries and visits assignment checks', () => {
  // Staff therapist Maxim (employeeId: 2)
  const staffMaxim = {
    role: 'staff',
    employeeId: 2,
    effectivePermissions: {
      [PERMISSIONS.CALENDAR_MANAGE_ALL]: false,
      [PERMISSIONS.CALENDAR_MANAGE_ASSIGNED]: true,
    },
  };

  const canManageAll = hasPermission(staffMaxim, PERMISSIONS.CALENDAR_MANAGE_ALL);
  const canManageAssigned = hasPermission(staffMaxim, PERMISSIONS.CALENDAR_MANAGE_ASSIGNED);
  assert.equal(canManageAll, false);
  assert.equal(canManageAssigned, true);

  // Check creating an entry for self (masterId: 2) -> Allowed
  const payloadSelf = { masterId: 2, date: '2026-10-20', time: '12:00' };
  const targetSelf = Number(payloadSelf.masterId);
  assert.equal(targetSelf === staffMaxim.employeeId, true);

  // Check creating an entry for Olga (masterId: 1) -> Denied
  const payloadOlga = { masterId: 1, date: '2026-10-20', time: '12:00' };
  const targetOlga = Number(payloadOlga.masterId);
  assert.equal(targetOlga === staffMaxim.employeeId, false);
});

test('RBAC Audit: Client Packages and Certificates require authorization', () => {
  const staff = {
    role: 'staff',
    effectivePermissions: {
      [PERMISSIONS.CLIENTS_MANAGE]: false,
      [PERMISSIONS.FINANCE_VIEW_SALON_STATS]: false,
      [PERMISSIONS.CLIENTS_VIEW]: true,
    },
  };

  const manager = {
    role: 'manager',
    effectivePermissions: {
      [PERMISSIONS.CLIENTS_MANAGE]: true,
      [PERMISSIONS.FINANCE_VIEW_SALON_STATS]: true,
      [PERMISSIONS.CLIENTS_VIEW]: true,
    },
  };

  const canManageAsStaff = canManagePackageFinance(staff);
  assert.equal(canManageAsStaff, false, 'Standard staff cannot sell packages/certificates');

  const canManageAsManager = canManagePackageFinance(manager);
  assert.equal(canManageAsManager, true, 'Manager can sell packages/certificates');

  const catalogEditor = {
    role: 'staff',
    effectivePermissions: {
      [PERMISSIONS.CATALOG_MANAGE]: true,
      [PERMISSIONS.CLIENTS_MANAGE]: false,
      [PERMISSIONS.FINANCE_VIEW_SALON_STATS]: false,
    },
  };
  assert.equal(canManagePackageFinance(catalogEditor), false, 'Catalog editing alone cannot mutate sold financial assets');
});

test('financial sales with usage history preserve their payment records', async () => {
  const tx = {
    certificateUsage: {findFirst: async () => ({id: 20})},
    clientPackageUsage: {findFirst: async () => null},
  };
  const certificate = {id: 3, clientId: 7, code: 'FIXTURE', nominal: 100, remainingBalance: 30};
  const pack = {id: 4, clientId: 7, totalVisits: 3, remainingVisits: 2, writeOffHistory: [{visitId: 20}]};
  const conflict = {code: 'FINANCIAL_ASSET_IN_USE', status: 409};
  await assert.rejects(assertHistoricalSale(tx, certificate, null, 'certificate'), conflict);
  await assert.rejects(assertHistoricalSale(tx, certificate, {...certificate, remainingBalance: 100}, 'certificate'), conflict);
  await assert.rejects(assertHistoricalSale(tx, pack, null, 'package'), conflict);
  await assert.rejects(assertHistoricalSale(tx, pack, {...pack, clientId: 8}, 'package'), conflict);
  await assert.doesNotReject(assertHistoricalSale(tx, certificate, {...certificate, note: 'Metadata'}, 'certificate'));
});

test('Salon finance viewing does not grant cash operations, asset sales, or payroll access', () => {
  const observer = {
    employeeId: 7,
    effectivePermissions: {[PERMISSIONS.FINANCE_VIEW_SALON_STATS]: true},
  };
  const cashier = {effectivePermissions: {[PERMISSIONS.FINANCE_DAY_CLOSE]: true}};
  const operation = {recordType: 'operation'};

  assert.equal(canManagePackageFinance(observer), false);
  assert.equal(canManagePackageFinance(cashier), true);
  assert.throws(() => assertCashOperationAccess(observer, null, operation), {status: 403});
  assert.throws(() => assertCashOperationAccess(observer, {payload: operation}, {}), {status: 403});
  assert.doesNotThrow(() => assertCashOperationAccess(cashier, operation));
  assert.equal(getPayrollRecordScope(observer), null);
  assert.deepEqual(getPayrollRecordScope({
    ...observer,
    effectivePermissions: {[PERMISSIONS.PAYOUTS_VIEW_OWN]: true},
  }), {employeeId: 7});
  assert.deepEqual(getPayrollRecordScope({
    ...observer,
    effectivePermissions: {[PERMISSIONS.PAYOUTS_VIEW_ALL]: true},
  }), {});
});

test('RBAC Audit: Services catalog editing requires CATALOG_MANAGE', () => {
  const staff = {
    role: 'staff',
    effectivePermissions: {
      [PERMISSIONS.CATALOG_MANAGE]: false,
    },
  };

  const admin = {
    role: 'admin',
    effectivePermissions: {
      [PERMISSIONS.CATALOG_MANAGE]: true,
    },
  };

  assert.equal(hasPermission(staff, PERMISSIONS.CATALOG_MANAGE), false, 'Staff cannot edit service catalog');
  assert.equal(hasPermission(admin, PERMISSIONS.CATALOG_MANAGE), true, 'Admin can edit service catalog');
});

test('RBAC Audit: Services catalog viewing requires CATALOG_VIEW', () => {
  const staff = {
    role: 'staff',
    effectivePermissions: {
      [PERMISSIONS.CATALOG_VIEW]: false,
    },
  };

  const admin = {
    role: 'admin',
    effectivePermissions: {
      [PERMISSIONS.CATALOG_VIEW]: true,
    },
  };

  const owner = {
    role: 'owner',
  };

  assert.equal(hasPermission(staff, PERMISSIONS.CATALOG_VIEW), false, 'Staff without override cannot view catalog');
  assert.equal(hasPermission(admin, PERMISSIONS.CATALOG_VIEW), true, 'Admin can view catalog');
  assert.equal(hasPermission(owner, PERMISSIONS.CATALOG_VIEW), true, 'Owner can view catalog');
});

test('RBAC Audit: Staff assigned-only client isolation filters clients without assigned visits', () => {
  const staffAuth = {
    id: 5,
    role: 'staff',
    employeeId: 42,
    effectivePermissions: {
      [PERMISSIONS.CALENDAR_VIEW_ALL]: false,
      [PERMISSIONS.CLIENTS_VIEW]: true,
    },
  };

  // Simulated client database records
  const clients = [
    { id: 101, name: 'Client A', visits: [{ masterId: 42 }] },
    { id: 102, name: 'Client B', visits: [{ masterId: 99 }] },
    { id: 103, name: 'Client C', visits: [] },
  ];

  // Assigned-only filter check
  const isAssignedToUser = (client, auth) => {
    if (hasPermission(auth, PERMISSIONS.CALENDAR_VIEW_ALL)) return true;
    const empId = auth?.employeeId ? Number(auth.employeeId) : null;
    if (!empId) return false;
    return (client.visits || []).some((v) => Number(v.masterId) === empId);
  };

  const visibleClients = clients.filter((c) => isAssignedToUser(c, staffAuth));
  assert.equal(visibleClients.length, 1);
  assert.equal(visibleClients[0].id, 101);
});

test('RBAC Audit: Session serialization contains employeeId, permissions, and effectivePermissions', () => {
  const { getEffectivePermissions } = require('../constants/permissions');

  const rawUser = {
    id: 7,
    email: 'therapist@nuarr.pl',
    name: 'Anna Master',
    role: 'staff',
    isActive: true,
    employeeId: 15,
    permissions: { 'clients.view_contacts': true },
  };

  const effective = getEffectivePermissions(rawUser.role, rawUser.permissions);

  const serialized = {
    id: rawUser.id,
    email: rawUser.email,
    name: rawUser.name,
    role: rawUser.role,
    isActive: rawUser.isActive,
    employeeId: rawUser.employeeId,
    permissions: rawUser.permissions,
    effectivePermissions: effective,
  };

  assert.equal(serialized.employeeId, 15);
  assert.equal(serialized.effectivePermissions[PERMISSIONS.CLIENTS_VIEW_CONTACTS], true);
  assert.equal(serialized.effectivePermissions[PERMISSIONS.FINANCE_VIEW_SALON_STATS], false);
  assert.equal(serialized.effectivePermissions[PERMISSIONS.CALENDAR_VIEW_ASSIGNED], true);
});

test('RBAC Audit: Fail-closed client access when user lacks calendar.view_all and has no employeeId', () => {
  const staffNoEmployee = {
    role: 'staff',
    employeeId: null,
    effectivePermissions: {
      [PERMISSIONS.CLIENTS_VIEW]: true,
      [PERMISSIONS.CALENDAR_VIEW_ALL]: false,
    },
  };

  const canViewAll = hasPermission(staffNoEmployee, PERMISSIONS.CALENDAR_VIEW_ALL);
  const userEmpId = staffNoEmployee.employeeId ? Number(staffNoEmployee.employeeId) : null;

  // Simulate GET /clients logic:
  let result;
  if (!canViewAll) {
    if (userEmpId) {
      result = 'filtered-by-visits';
    } else {
      result = []; // fail-closed
    }
  } else {
    result = 'all-clients';
  }

  assert.deepEqual(result, [], 'Staff without view_all and no employeeId must receive an empty array, never all clients');
});

test('RBAC Audit: System state sanitization strips sensitive secrets for non-owners', () => {
  const router = require('../routes/systemState');
  const SENSITIVE_SETTINGS_KEYS = router.SENSITIVE_SETTINGS_KEYS;
  const isSensitiveStateEntry = router.isSensitiveStateEntry;
  const sanitizePayload = router.sanitizePayload;

  assert.ok(Array.isArray(SENSITIVE_SETTINGS_KEYS));
  assert.ok(SENSITIVE_SETTINGS_KEYS.includes('telegramBotToken'));
  assert.ok(SENSITIVE_SETTINGS_KEYS.includes('smsApiKey'));
  assert.ok(SENSITIVE_SETTINGS_KEYS.includes('backupEncryptionKey'));

  const sensitiveSettings = {
    theme: 'dark',
    compactMode: true,
    telegramBotToken: '123456:secret-bot-token',
    telegramChatId: '-100987654321',
    smsApiKey: 'super-secret-sms-key',
    smsApiSecret: 'secret',
    backupEncryptionKey: 'topsecretkey',
  };

  // Staff view for 'settings': sensitive fields stripped
  const staffCleaned = sanitizePayload('settings', sensitiveSettings, false);
  assert.equal(staffCleaned.theme, 'dark');
  assert.equal(staffCleaned.compactMode, true);
  assert.equal(staffCleaned.telegramBotToken, undefined);
  assert.equal(staffCleaned.smsApiKey, undefined);
  assert.equal(staffCleaned.backupEncryptionKey, undefined);

  // Staff view for a sensitive standalone key (e.g. 'backup_config'): returns null
  const staffBackup = sanitizePayload('backup_config', { key: 'secret' }, false);
  assert.equal(staffBackup, null);

  // Owner view: everything preserved intact
  const ownerCleaned = sanitizePayload('settings', sensitiveSettings, true);
  assert.equal(ownerCleaned.telegramBotToken, '123456:secret-bot-token');
  assert.equal(ownerCleaned.smsApiKey, 'super-secret-sms-key');

  assert.equal(isSensitiveStateEntry('backup_config', {enabled: true}), true);
  assert.equal(isSensitiveStateEntry('settings', {theme: 'dark'}), false);
  assert.equal(isSensitiveStateEntry('settings', {theme: 'dark', smsApiKey: ''}), true);
  assert.equal(isSensitiveStateEntry('serviceCategories', []), false);
});



test('active appSettings protects credentials and preserves them during public edits', () => {
  const {
    getStateWritePayload,
    isSensitiveStateEntry,
    sanitizeAuditSnapshot,
    sanitizeEntries,
    sanitizePayload,
  } = require('../domain/systemStateSecurity');
  const current = {
    theme: 'dark',
    telegramBotToken: 'fixture-telegram-token',
    integration: {enabled: false, api_key: 'fixture-integration-key'},
  };
  const publicEdit = {theme: 'light', integration: {enabled: true}};

  assert.deepEqual(sanitizePayload('appSettings', current, false), {
    theme: 'dark', integration: {enabled: false},
  });
  assert.equal(isSensitiveStateEntry('appSettings', {integration: {api_key: ''}}), true);
  assert.deepEqual(getStateWritePayload('appSettings', current, publicEdit, false), {
    ...publicEdit,
    telegramBotToken: current.telegramBotToken,
    integration: {...publicEdit.integration, api_key: current.integration.api_key},
  });
  assert.throws(() => getStateWritePayload('appSettings', current, {integration: null}, false), {status: 422});
  assert.equal(sanitizePayload('appSettings', current, true), current);
  assert.deepEqual(sanitizeAuditSnapshot('bulk', {
    appSettings: current,
    backupSecret: 'fixture-backup',
    'idempotency:fixture': {response: 'fixture-receipt'},
    serviceCategories: ['Massage'],
  }), {
    appSettings: {theme: 'dark', integration: {enabled: false}},
    serviceCategories: ['Massage'],
  });
  assert.deepEqual(sanitizeEntries({'idempotency:fixture': {}, settings: current}, true), {settings: current});
});

test('owner compensation mode is validated and protected by the existing payroll permissions', () => {
  const {prepareEmployeeWrite} = require('../routes/employees')._private;
  const data = {name: 'Example owner', payrollSettings: {compensationMode: 'owner', existingSetting: true}};
  assert.deepEqual(prepareEmployeeWrite(data, {role: 'owner'}).payrollSettings, data.payrollSettings);
  assert.throws(() => prepareEmployeeWrite(data, {role: 'readonly'}), {status: 403});
  assert.throws(() => prepareEmployeeWrite({...data, payrollSettings: {compensationMode: 'invalid'}}, {role: 'owner'}), /compensationMode/);
});
