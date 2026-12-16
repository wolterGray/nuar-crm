const assert = require('node:assert/strict');
const test = require('node:test');
const {
  assertAssetClient,
  assertNoActiveAssetUsage,
  assertNoAssetPayment,
  shouldUpdateVisitAssetDebits,
  syncVisitPaymentClient,
} = require('../services/visitAssetPayments');

const assetPaymentConflict = {code: 'VISIT_ASSET_PAYMENT', status: 409};

test('asset debit comparison preserves existing charges through unrelated visit edits', () => {
  const payload = {
    date: '01.05.2034',
    client: 'Fixture client',
    clientId: 5,
    packageUsageId: 9,
    certificateUsageId: 7,
    certificateAmountUsed: 50,
  };
  const existing = {payload};
  assert.equal(shouldUpdateVisitAssetDebits(existing, {payload: {
    ...payload, date: '2034-05-01', packageSessionsUsed: 1, note: 'Updated', tip: 10,
  }}, true), false);

  for (const change of [
    {clientId: 6}, {date: '2034-05-02'}, {packageSessionsUsed: 2},
    {certificateUsageId: 8}, {certificateAmountUsed: 80},
  ]) {
    assert.equal(shouldUpdateVisitAssetDebits(existing, {payload: {...payload, ...change}}), true);
  }
  assert.equal(shouldUpdateVisitAssetDebits(existing, {payload: {payment: 'Cash'}}), true);
  const cashVisit = {payload: {payment: 'Cash'}};
  const cardVisit = {payload: {payment: 'Card'}};
  assert.equal(shouldUpdateVisitAssetDebits(cashVisit, cardVisit, true), true);
  assert.equal(shouldUpdateVisitAssetDebits(cashVisit, cashVisit, false), false);
});

test('ordinary changes cannot introduce a package or certificate payment', () => {
  for (const payload of [
    {payment: 'Pakiet'},
    {payment: 'Сертификат'},
    {recordType: 'operation', certificateUsageId: 7},
    {payment: 'Cash', packageSessionsUsed: 1},
  ]) {
    assert.throws(() => assertNoAssetPayment(payload), assetPaymentConflict);
  }
  assert.doesNotThrow(() => assertNoAssetPayment({payment: 'Карта'}));
  assert.doesNotThrow(() => assertNoAssetPayment({recordType: 'operation', payment: 'Сертификат'}));
});

test('recorded usage protects a visit even if its old payload has no payment details', async () => {
  const visit = {id: 42, payload: {}};
  const where = {visitId: visit.id, revertedAt: null};
  const tx = {
    clientPackageUsage: {
      findFirst: async (query) => {
        assert.deepEqual(query.where, where);
        return null;
      },
    },
    certificateUsage: {
      findFirst: async (query) => {
        assert.deepEqual(query.where, where);
        return {id: 17};
      },
    },
  };
  await assert.rejects(assertNoActiveAssetUsage(tx, visit), assetPaymentConflict);

  tx.certificateUsage.findFirst = async () => null;
  await assert.doesNotReject(assertNoActiveAssetUsage(tx, visit));
});

test('package ownership uses linked IDs and allows unambiguous legacy names', async () => {
  const tx = {client: {findMany: async () => [{id: 5}]}};
  const mismatch = {code: 'VISIT_ASSET_CLIENT_MISMATCH', status: 409};
  await assert.rejects(assertAssetClient(tx, {clientId: 5, client: 'Same Name'},
    {clientId: 6, clientName: 'Same Name'}, 'package'), mismatch);
  await assert.doesNotReject(assertAssetClient(tx, {clientId: 5}, {clientName: 'Legacy name'}, 'package'));
  await assert.doesNotReject(assertAssetClient(tx, {}, {}, 'package'));
  tx.client.findMany = async () => [{id: 5}, {id: 6}];
  await assert.rejects(assertAssetClient(tx, {clientId: 5}, {clientName: 'Same Name'}, 'package'), mismatch);
});

test('gift certificates can be used by their buyer or recipient and the booking preserves its client ID', async () => {
  const certificate = {clientId: 5, recipientId: 6};
  await assert.doesNotReject(assertAssetClient({}, {clientId: 5}, certificate, 'certificate'));
  await assert.doesNotReject(assertAssetClient({}, {clientId: 6}, certificate, 'certificate'));
  await assert.rejects(assertAssetClient({}, {clientId: 7}, certificate, 'certificate'), {status: 409});
  const payload = {};
  await syncVisitPaymentClient({}, {payload: {clientId: 6, client: 'Recipient'}}, payload);
  assert.deepEqual(payload, {clientId: 6, client: 'Recipient'});
  await assert.rejects(syncVisitPaymentClient({}, {payload: {clientId: 6}}, {clientId: 5}), {status: 409});
});
