const test = require('node:test');
const assert = require('node:assert/strict');
const {
  findCalendarConflicts,
  getCalendarLockKeys,
  getEntryMasters,
} = require('../domain/calendarScheduling');
const {acquireCalendarLocks} = require('../routes/visits')._private;

test('detects overlap for either master of a parallel visit', () => {
  const candidate = {
    date: '2026-11-03', duration: 60, master: 'Max', secondaryMaster: 'Olha', time: '10:00',
  };
  const entries = [
    {id: 1, date: '2026-11-03', duration: 60, master: 'Olha', status: 'scheduled', time: '10:30'},
    {id: 2, date: '2026-11-03', duration: 60, master: 'Artem', status: 'scheduled', time: '10:30'},
  ];
  assert.deepEqual(findCalendarConflicts(candidate, entries).map((entry) => entry.id), [1]);
});

test('ignores cancelled, adjacent, and edited entries', () => {
  const candidate = {id: 3, date: '2026-11-03', duration: 60, master: 'Max', time: '10:00'};
  const entries = [
    {...candidate, status: 'scheduled'},
    {id: 4, date: candidate.date, duration: 60, master: 'Max', status: 'scheduled', time: '11:00'},
    {id: 5, date: candidate.date, duration: 60, master: 'Max', status: 'cancelled', time: '10:30'},
  ];
  assert.deepEqual(findCalendarConflicts(candidate, entries, candidate.id), []);
});

test('normalizes and sorts lock keys for parallel masters', () => {
  const entry = {date: '2026-11-03', master: ' Olha ', secondaryMaster: 'MAX'};
  assert.deepEqual(getEntryMasters(entry), ['olha', 'max']);
  assert.deepEqual(getCalendarLockKeys(entry), [
    'calendar:2026-11-03:max',
    'calendar:2026-11-03:olha',
  ]);
});

test('acquires one ordered transaction lock for every master in a parallel visit', async () => {
  const queries = [];
  const tx = {
    $queryRaw: async (strings, ...values) => {
      queries.push({query: strings.join('?'), values});
      return [{locked: 1}];
    },
  };

  const keys = await acquireCalendarLocks(tx, {
    date: '2026-11-03',
    master: 'Olha',
    secondaryMaster: 'Max',
  });

  assert.deepEqual(keys, ['calendar:2026-11-03:max', 'calendar:2026-11-03:olha']);
  assert.equal(queries.length, 2);
  assert.deepEqual(queries.map((entry) => entry.values[0]), keys);
  queries.forEach(({query}) => {
    assert.match(query, /select 1::integer as locked/i);
    assert.match(query, /from pg_advisory_xact_lock/i);
  });
});

test('legacy reservation uses the explicit end instead of a default duration',()=>{
  const entry={id:1,kind:'reserved',date:'2027-01-02',time:'19:00',payload:{master:'Oksana',duration:60,endTime:'21:00'}};
  const candidate={kind:'visit',date:entry.date,master:'Oksana',time:'20:15',duration:30};
  assert.deepEqual(findCalendarConflicts(candidate,[entry]),[entry]);
  assert.deepEqual(findCalendarConflicts({...candidate,time:'21:00'},[entry]),[]);
  assert.deepEqual(findCalendarConflicts({...candidate,status:'cancelled'},[entry]),[]);
  assert.deepEqual(findCalendarConflicts(candidate,[{...entry,status:'cancelled'}]),[]);
});
