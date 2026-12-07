const assert = require('node:assert/strict');
const test = require('node:test');
const {
  acquireSiteBookingClientLock,
  buildSiteBookingClientLockKey,
  findOrCreateSiteBookingClient,
  reconcileSiteBookingWaitlistClients,
} = require('../services/siteBookingClientService');

const withQueryLock = (value) => ({
  $queryRaw: async () => [{locked: 1}],
  ...value,
});

test('serializes client lookup by normalized contact before creating a card', async () => {
  let query = '';
  let values = [];
  const tx = {
    $queryRaw: async (strings, ...params) => {
      query = strings.join('?');
      values = params;
      return [{locked: 1}];
    },
  };

  await acquireSiteBookingClientLock(tx, {phone: '+48123456789'});

  assert.match(query, /select 1::integer as locked/i);
  assert.match(query, /from pg_advisory_xact_lock/i);
  assert.deepEqual(values, ['site-booking-client:phone:+48123456789']);
  assert.equal(
    buildSiteBookingClientLockKey({email: ' ANNA@Example.com ', phone: ''}),
    'site-booking-client:email:anna@example.com',
  );
});

test('finds an existing client by normalized phone without creating a duplicate', async () => {
  let created = false;
  const tx = withQueryLock({
    client: {
      create: async () => { created = true; },
      findMany: async () => [{id: 7, phone: '+48 123 456 789', email: null}],
    },
  });

  const client = await findOrCreateSiteBookingClient(tx, {
    clientName: 'Anna',
    clientPhone: '+48123456789',
  });

  assert.equal(client.id, 7);
  assert.equal(created, false);
});

test('creates a missing site client with its source', async () => {
  let createData = null;
  const tx = withQueryLock({
    client: {
      create: async ({data}) => {
        createData = data;
        return {id: 11, ...data};
      },
      findMany: async () => [],
    },
  });

  const client = await findOrCreateSiteBookingClient(tx, {
    clientEmail: 'anna@example.com',
    clientName: 'Anna',
    clientPhone: '+48123456789',
    preferredMaster: 'Olha',
  });

  assert.equal(client.id, 11);
  assert.equal(createData.source, 'Сайт');
  assert.equal(createData.note, 'Заявка с nuarr.pl');
  assert.equal(createData.tags, 'site');
});

test('reconciles an old site request that has no linked client', async () => {
  const entry = {
    id: 3,
    clientId: null,
    clientName: 'Anna',
    payload: {clientPhone: '+48123456789', source: 'site-booking'},
    preferredMaster: 'Olha',
  };
  const tx = withQueryLock({
    client: {
      findMany: async () => [{id: 7, phone: '+48 123 456 789', email: null}],
    },
    waitlistEntry: {
      update: async ({data}) => ({...entry, ...data}),
    },
  });
  const prisma = {$transaction: async (callback) => callback(tx)};

  const [result] = await reconcileSiteBookingWaitlistClients(prisma, [entry]);

  assert.equal(result.clientId, 7);
});
