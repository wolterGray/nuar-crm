const assert = require('node:assert/strict');
const { describe, it } = require('node:test');

const { _test } = require('../routes/siteBooking');

const employees = [
  { name: 'Olha' },
  { name: 'Max' },
];

describe('site booking availability master isolation', () => {
  it('excludes an employee disabled for site booking without restoring defaults', () => {
    const visible = _test.getSiteVisibleEmployees([
      {name: 'Max', siteVisible: false, status: 'Активен'},
      {name: 'Olha', siteVisible: true, status: 'Активен'},
    ]);

    assert.deepEqual(visible.map((employee) => employee.name), ['Olha']);
  });

  it('acquires the transaction lock without returning PostgreSQL void to Prisma', async () => {
    let query = '';
    let values = [];
    const tx = {
      $queryRaw: async (strings, ...params) => {
        query = strings.join('?');
        values = params;
        return [{locked: 1}];
      },
    };

    const result = await _test.acquireBookingLock(tx, 'site-booking:2026-11-04:olha');

    assert.match(query, /select 1::integer as locked/i);
    assert.match(query, /from pg_advisory_xact_lock/i);
    assert.doesNotMatch(query, /select\s+pg_advisory_xact_lock/i);
    assert.deepEqual(values, ['site-booking:2026-11-04:olha']);
    assert.deepEqual(result, [{locked: 1}]);
  });

  it('uses one transaction lock key for equivalent master labels', () => {
    assert.equal(
      _test.buildBookingLockKey('2026-10-25', ' Olha '),
      _test.buildBookingLockKey('2026-10-25', 'olha'),
    );
    assert.notEqual(
      _test.buildBookingLockKey('2026-10-25', 'Olha'),
      _test.buildBookingLockKey('2026-10-25', 'Max'),
    );
  });

  it('does not apply another master calendar entry to Olha', () => {
    const rows = [{
      date: '2026-10-25',
      payload: { duration: 180, master: 'Max' },
      status: 'reserved',
      time: '09:00',
    }];

    assert.deepEqual(_test.getCalendarIntervals(rows, '2026-10-25', 'Olha', employees), []);
  });

  it('does not assign a calendar entry without a master to the selected employee', () => {
    const rows = [{
      date: '2026-10-25',
      payload: { duration: 180 },
      status: 'reserved',
      time: '09:00',
    }];

    assert.deepEqual(_test.getCalendarIntervals(rows, '2026-10-25', 'Olha', employees), []);
  });

  it('does not assign a pending request without a master to the selected employee', () => {
    const rows = [{
      duration_minutes: 60,
      preferred_date: '2026-10-25',
      preferred_master: '',
      preferred_time: '09:00',
      status: 'pending',
    }];

    assert.deepEqual(_test.getPendingIntervals(rows, '2026-10-25', 'Olha', employees), []);
  });

  it('still applies an explicit Olha request only to Olha', () => {
    const rows = [{
      duration_minutes: 60,
      preferred_date: '2026-10-25',
      preferred_master: 'Olha',
      preferred_time: '09:00',
      status: 'pending',
    }];

    assert.equal(_test.getPendingIntervals(rows, '2026-10-25', 'Olha', employees).length, 1);
    assert.deepEqual(_test.getPendingIntervals(rows, '2026-10-25', 'Max', employees), []);
  });

  it('blocks the full duration of a pending booking', () => {
    const rows = [{
      duration_minutes: 60,
      preferred_date: '2026-10-25',
      preferred_master: 'Olha',
      preferred_time: '09:00',
      status: 'pending',
    }];

    assert.deepEqual(
      _test.getPendingIntervals(rows, '2026-10-25', 'Olha', employees),
      [{ after: 0, before: 0, end: 600, start: 540 }],
    );
  });
});

describe('public booking service catalog', () => {
  const fixtures = [
    {id: 20, siteVisible: true, name: 'Masaż klasyczny', variants: [
      {duration: 60, price: 200}, {duration: 75, price: 250},
    ]},
    {id: 21, siteVisible: true, name: 'Masaż klasyczny (Top Master)', variants: [
      {duration: 60, price: 310}, {duration: 90, price: 370},
    ], payload: {assignedEmployeeIds: [1]}},
    {id: 22, siteVisible: true, name: 'Fixture bodywork', variants: [{duration: 45, price: 170}], payload: {assignedEmployeeIds: [2]}},
    {id: 23, siteVisible: false, name: 'Hidden treatment', variants: [{duration: 60, price: 250}]},
    {id: 24, siteVisible: true, name: '75 minute treatment', variants: [{duration: 75, price: 250}]},
  ];
  const db = {
    employee: {findMany: async () => [{id: 1, name: 'Olha'}, {id: 2, name: 'Oksana'}]},
    service: {findMany: async () => fixtures},
    calendarEntry: {findMany: async () => []},
    $queryRaw: async () => [],
  };
  const lookup = (overrides) => _test.buildSlots({
    db, preferredDate: '2099-12-16', preferredMaster: 'Olha',
    serviceSlug: 'masaz-klasyczny', durationMinutes: 60, ...overrides,
  });

  it('uses the assigned service and keeps its duration and price together', async () => {
    const {slots} = await lookup({serviceId: 21});
    assert.ok(slots.length);
    assert.ok(slots.every(({basePrice, serviceId}) => basePrice === 310 && serviceId === 21));
    assert.deepEqual((await lookup({serviceId: 21, durationMinutes: 120})).slots, []);
    assert.deepEqual((await lookup({serviceId: 21, preferredMaster: 'Oksana'})).slots, []);
  });

  it('includes assigned CRM services outside the site catalog and excludes hidden services and 75 minutes', async () => {
    const options = {preferredMaster: 'Oksana', serviceSlug: 'crm-service-22', serviceId: 22, durationMinutes: 45};
    const {slots} = await lookup(options);
    assert.ok(slots.length);
    assert.equal(slots[0].basePrice, 170);
    assert.deepEqual((await lookup({...options, serviceSlug: 'crm-service-23', serviceId: 23, durationMinutes: 60})).slots, []);
    await assert.rejects(lookup({durationMinutes: 75}), /durationMinutes is unavailable/);
    const groups = _test.getBookingServices({id: 1, name: 'Olha'}, fixtures.filter(({siteVisible}) => siteVisible).map((service) => ({...service, payload: service.payload ?? {}})));
    assert.deepEqual(groups.flatMap(({durations}) => durations.map(({minutes}) => minutes)), [60, 90]);
  });

  it('only allows 75 minutes for an active Kobido neck-and-shoulder service', async () => {
    const kobido = {
      id: 25,
      siteVisible: true,
      name: 'Kobido z masażem szyi i ramion',
      variants: [{duration: 75, price: 280}],
      payload: {assignedEmployeeIds: [2]},
    };
    const kobidoDb = {
      ...db,
      service: {findMany: async () => [...fixtures, kobido]},
    };

    const {slots} = await _test.buildSlots({
      db: kobidoDb,
      preferredDate: '2099-12-16',
      preferredMaster: 'Oksana',
      serviceId: 25,
      serviceSlug: 'crm-service-25',
      durationMinutes: 75,
    });
    assert.ok(slots.length);
  });

  it('exposes couples times with only the chosen primary therapist and leaves the second unassigned', async () => {
    const couples = {
      id: 14,
      siteVisible: true,
      name: 'Masaż dla dwojga 60min',
      variants: [{duration: 60, price: 500}],
      payload: {assignedEmployeeIds: [1, 2]},
    };
    const couplesDb = {
      ...db,
      service: {findMany: async () => [...fixtures, couples]},
    };
    const request = {
      db: couplesDb,
      preferredDate: '2099-12-16',
      preferredMaster: 'Olha',
      serviceId: 14,
      serviceSlug: 'masaz-dla-dwojga',
      durationMinutes: 60,
    };

    assert.ok((await _test.buildSlots(request)).slots.length);

    const oneVisibleMasterDb = {
      ...couplesDb,
      employee: {findMany: async () => [{id: 1, name: 'Olha'}, {id: 2, name: 'Oksana', siteVisible: false}]},
    };
    const solo = (await _test.buildSlots({...request, db:oneVisibleMasterDb})).slots;
    assert.ok(solo.length);
    assert.ok(solo.every(slot=>slot.master==='Olha' && slot.requiresSecondMasterConfirmation===true));
    const otherPrimary = (await _test.buildSlots({...request,preferredMaster:'Oksana'})).slots;
    assert.ok(otherPrimary.length);
    assert.ok(otherPrimary.every(slot=>slot.master==='Oksana' && slot.requiresSecondMasterConfirmation===true));
    const blockedDb={...oneVisibleMasterDb,calendarEntry:{findMany:async()=>[
      {kind:'reserved',date:request.preferredDate,time:'10:00',payload:{master:'Olha',endTime:'12:00',duration:60},status:'scheduled'}
    ]}};
    const blocked=(await _test.buildSlots({...request,db:blockedDb})).slots;
    assert.ok(blocked.some(slot=>slot.startTime==='12:00'));
    assert.ok(!blocked.some(slot=>slot.startTime==='11:00'));
    assert.deepEqual((await _test.buildSlots({...request,db:oneVisibleMasterDb,preferredMaster:'Oksana'})).slots,[]);
  });
});

it('keeps new CRM treatments with overlapping names separate without website translations', async () => {
  const employee = {id: 2, name: 'Oksana'};
  const services = [
    {id: 30, name: 'Masaż klasyczny', price: 200, duration: 60},
    {id: 31, name: 'Masaż klasyczny dla dzieci', price: 130, duration: 45},
    {id: 32, name: 'Kobido dla dwojga', price: 390, duration: 70},
    {id: 33, name: 'Массаж ломи-ломи', price: 230, duration: 60},
    {id: 34, name: 'Массаж ломи-ломи', price: 290, duration: 60},
    {id: 35, name: 'Masaż balijski', price: 270, duration: 90},
  ].map(({id, name, price, duration}) => ({
    id, name, price, siteVisible: true,
    variants: [{duration, price}],
    payload: {assignedEmployeeIds: [2]},
  }));

  const groups = _test.getBookingServices(employee, services);
  assert.deepEqual(groups.map(({slug}) => slug), [
    'masaz-klasyczny', 'crm-service-31', 'crm-service-32',
    'crm-service-33', 'crm-service-34', 'crm-service-35',
  ]);
  assert.equal(groups[2].title, 'Kobido dla dwojga');
  assert.equal(groups[3].title, 'Массаж ломи-ломи');
  const db = {
    employee: {findMany: async () => [employee, {id: 1, name: 'Olha'}]},
    service: {findMany: async () => services},
    calendarEntry: {findMany: async () => []},
    $queryRaw: async () => [],
  };
  const lookup = (overrides) => _test.buildSlots({
    db, preferredDate: '2099-12-16', preferredMaster: 'Oksana',
    serviceName: 'Массаж ломи-ломи', durationMinutes: 60, ...overrides,
  });

  assert.deepEqual((await lookup({})).slots, []);
  const {slots} = await lookup({serviceId: 34, serviceSlug: 'crm-service-34'});
  assert.ok(slots.length);
  assert.ok(slots.every(({serviceId, basePrice}) => serviceId === 34 && basePrice === 290));
  assert.deepEqual((await lookup({serviceId: 33, serviceSlug: 'crm-service-34'})).slots, []);
  assert.deepEqual((await lookup({serviceId: 34, preferredMaster: 'Olha'})).slots, []);
  const {slots: childMassage} = await lookup({serviceName: 'Masaż klasyczny dla dzieci', durationMinutes: 45});
  assert.equal(childMassage[0]?.serviceId, 31);
});

it('public availability respects exact reserve end, cancellation and all parallel participants',()=>{
  const date='2027-01-02';
  const reserve={kind:'reserved',date,time:'19:00',status:'reserved',payload:{master:'Olha',duration:60,endTime:'21:00'}};
  const pair={kind:'visit',date,time:'10:00',status:'scheduled',payload:{master:'Max',secondaryMaster:'Olha',duration:90}};
  const rows=[reserve,pair,{...reserve,time:'17:00',status:'cancelled'}];
  assert.deepEqual(_test.getCalendarIntervals(rows,date,'Olha',employees),[
    {start:1140,end:1260,before:0,after:0},{start:600,end:690,before:0,after:0},
  ]);
  assert.deepEqual(_test.getCalendarIntervals(rows,date,'Max',employees),[
    {start:600,end:690,before:0,after:0},
  ]);
});
