const assert = require('node:assert/strict');
const test = require('node:test');
const {assertNoActiveAssetUsage, assertNoAssetPayment} = require('../services/visitAssetPayments');

const assetPaymentConflict = {code: 'VISIT_ASSET_PAYMENT', status: 409};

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
