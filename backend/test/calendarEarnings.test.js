const {test} = require('node:test');
const assert = require('node:assert/strict');
const {
  isEligible, accrueCalendarEarnings, removePendingCalendarEarnings,
  reconcileCalendarEarnings, attachCalendarEarningsToVisit, runCalendarEarnings,
} = require('../services/calendarEarningsService');
const {syncEmployeeEarningForCompletedVisit} = require('../services/employeeEarningsService');
const {earningResponse} = require('../utils/employeeFinanceResponse');
const {buildEmployeeEarningsSummaryRows} = require('../routes/employeePayouts')._private;

const now = new Date('2026-12-31T17:00:00Z'); // 18:00 Warsaw
const employee = {id: 1, name: 'Therapist', commissionRate: 40};
const other = {id: 2, name: 'Second', commissionRate: 40};
const owner = {id: 3, name: 'Owner', commissionRate: 40, payload: {payrollSettings: {compensationMode:'owner'}}};
const standard = {id: 5, name: 'Masaż klasyczny', variants: [{duration:60,price:200},{duration:90,price:280}]};
const entry = (overrides = {}, payload = {}) => ({
  id: 11, kind:'visit', date:'2026-12-31',time:'17:00',status:'scheduled',visitId:null,
  ...overrides, payload: {
    client:'Guest',phone:'private phone',note:'private note',master:employee.name,employeeId:employee.id,
    service:'Masaż sportowy',duration:60,amount:200,discount:'',commissionType:'Booksy 45%',...payload,
  },
});
const complete = (appointment, extra = {}) => ({
  id: 99, calendarEntryId: appointment.id, payload: {
    ...appointment.payload, date:appointment.date,time:appointment.time,status:'completed',payment:'Наличные',
    paidAmount:appointment.payload.amount, ...extra,
  }
});
function fixture({entries=[entry()], employees=[employee,other,owner], services=[standard], linked = null, closed = false} = {}) {
  const earnings = [], audit = [];
  let id = 100;
  const matches = (row, where) => Object.entries(where).every(([key, val]) => row[key] === val);
  const tx = {
    employee: {findMany:async()=>employees,findUnique:async({where})=>employees.find(e=>e.id===where.id)},
    service: {findMany:async()=>services},
    visit: {findUnique:async()=>linked},
    calendarEntry: {findUnique:async({where})=>entries.find(e=>e.id===where.id),findMany:async()=>entries},
    dayCloseRecord:{findFirst:async()=>closed?{id:1}:null},
    employeeEarning:{
      findMany:async({where})=>earnings.filter(row=>matches(row,where)),
      create:async({data})=>{
        assert.ok(!earnings.some(e=>e.calendarEntryId!=null&&e.calendarEntryId===data.calendarEntryId&&e.employeeId===data.employeeId));
        const value = {id:id++,visitId:null,calendarEntryId:null,payoutId:null,updatedAt:now,...data};
        earnings.push(value);return value;
      },
      delete:async({where})=>{
        const i=earnings.findIndex(row=>matches(row,where));assert.ok(i>=0);
        return earnings.splice(i,1)[0];
      },
      update:async({where,data})=>{
        const item=earnings.find(row=>matches(row,where));assert.ok(item);Object.assign(item,data);return item;
      },
      updateMany:async({where,data})=>{
        const rows=earnings.filter(row=>matches(row,where));for(const row of rows)Object.assign(row,data);
        return {count:rows.length};
      },
    },
    auditLog:{create:async({data})=>audit.push(data)},
    errorEvent:{create:async({data})=>{throw new Error('unexpected error: '+ data.message);}},
    $transaction:async(callback)=>callback(tx),
  };
  return {tx,earnings,audit};
}

test('eligible only at Warsaw appointment end and from rollout date; exclude reserves, cancelled, requests, assets and malformed visits',()=>{
  assert.equal(isEligible(entry(),new Date('2026-12-31T16:59:59Z')),false);
  assert.equal(isEligible(entry(),now),true);
  assert.equal(isEligible(entry({date:'2026-12-30'}),now),false);
  assert.equal(isEligible(entry({date:'2027-01-01'}),now),false);
  assert.equal(isEligible(entry({status:'confirmed'}),now),true);
  for(const status of ['completed','cancelled','no_show','pending',null]) assert.equal(isEligible(entry({status}),now),false);
  for(const kind of ['reserve','request','operation']) assert.equal(isEligible(entry({kind}),now),false);
  for(const p of [{payment:'Пакет'},{packageUsageId:5},{certificateUsageId:2},{payment:'Сертификат'},{payment:'Бартер'},{amount:''},{amount:true},{amount:-1},{duration:0},{discount:101}]) assert.equal(isEligible(entry({},p),now),false,JSON.stringify(p));
  assert.equal(isEligible(entry({date:'2027-02-31'}),new Date('2027-03-10')),false);
  assert.equal(isEligible(entry({date:'2027-03-28',time:'02:10'}),new Date('2027-03-29')),false);
});

test('server worker persists one payroll row at end, no visit receipt/cash side effects, Booksy Boost independent; repeated runs idempotent',async()=>{
  const record=entry();
  const {tx,earnings,audit}=fixture({entries:[record]});
  await runCalendarEarnings(tx,now);await runCalendarEarnings(tx,now);
  assert.equal(earnings.length,1);
  assert.equal(earnings[0].calendarEntryId,record.id);
  assert.equal(earnings[0].visitId,null);
  assert.equal(String(earnings[0].amount),'80');
  assert.equal(String(earnings[0].actualPrice),'200');
  assert.equal(audit.length,1);
  assert.equal(record.status,'scheduled');
  assert.equal(record.payload.paidAmount,undefined);
});

test('ledger source dates and owner/employee payout responses do not leak private fields',async()=>{
  const record=entry();
  const {tx,earnings}=fixture();
  await accrueCalendarEarnings(tx,record,now);
  const pending={...earnings[0],calendarEntry:{date:record.date,time:record.time,payload:{...record.payload,clientId:123}}};
  const response=earningResponse(pending,{role:'owner'});
  assert.equal(response.settlementPending,true);
  assert.equal(response.visit.payload.client,'Guest');
  assert.equal(response.visit.payload.clientId,123);
  assert.equal(response.visit.payload.date,record.date);
  assert.equal(response.visit.payload.time,record.time);
  assert.doesNotMatch(JSON.stringify(response),/private/);
  const denied=earningResponse(pending,{role:'readonly',effectivePermissions:{}});
  assert.equal(denied.visit.payload.client,undefined);
  assert.equal(denied.visit.payload.clientId,undefined);
  const [row]=buildEmployeeEarningsSummaryRows({employees:[employee],earnings:[pending],startDate:record.date,endDate:record.date});
  assert.equal(row.earned,'80');assert.equal(row.unpaid,'80');assert.equal(row.unpaidCount,1);
});

test('pair payroll uses individual tariffs and zero owner, never halves 500 PLN',async()=>{
  const paired=entry({}, {service:'Masaż dla dwojga',amount:500,isParallel:true,parallelParticipants:2,
    secondaryMaster:other.name,parallelEmployees:[{employeeId:1,name:employee.name,shareAmount:250},{employeeId:2,name:other.name,shareAmount:250}]});
  const {tx,earnings}=fixture();
  await accrueCalendarEarnings(tx,paired,now);
  assert.deepEqual(earnings.map(row=>String(row.amount)),['80','80']);
  const mixed=entry({id:12},{...paired.payload,secondaryMaster:owner.name,
    parallelEmployees:[{employeeId:1,name:employee.name},{employeeId:3,name:owner.name}]});
  await accrueCalendarEarnings(tx,mixed,now);
  assert.deepEqual(earnings.filter(e=>e.calendarEntryId===12).map(row=>String(row.amount)),['80','0']);
});

test('no ambiguous employee or incomplete pair is automatically paid; closed shift or already-linked visit protected',async()=>{
  const {tx,earnings}=fixture();
  await assert.rejects(()=>accrueCalendarEarnings(tx,entry({}, {employeeId:1,master:'Wrong'}),now),{status:422});
  await assert.rejects(()=>accrueCalendarEarnings(tx,entry({}, {service:'Masaż dla dwojga',parallelParticipants:2}),now),{status:422});
  assert.equal(earnings.length,0);
  const c=fixture({closed:true});await assert.rejects(()=>accrueCalendarEarnings(c.tx,entry(),now),{status:409});
  const l=fixture({linked:{id:99}});assert.deepEqual(await accrueCalendarEarnings(l.tx,entry(),now),[]);
});

test('unpaid accrual reconciles changed agreed price, reuses percentage, and reverses when cancelled',async()=>{
  const record=entry(), {tx,earnings}=fixture();
  await accrueCalendarEarnings(tx,record,now);
  const oldId=earnings[0].id;
  await reconcileCalendarEarnings(tx,null,record,entry({}, {amount:300,discount:10}),now);
  assert.equal(earnings[0].id,oldId);assert.equal(String(earnings[0].amount),'108');
  await reconcileCalendarEarnings(tx,null,record,entry({status:'no_show'}),now);
  assert.equal(earnings.length,0);
});

test('paid pending earnings cannot be removed or reallocated; harmless note change is allowed',async()=>{
  const record=entry(), {tx,earnings}=fixture();
  await accrueCalendarEarnings(tx,record,now);earnings[0].payoutId=42;
  await assert.rejects(()=>removePendingCalendarEarnings(tx,null,record),{status:409});
  await assert.rejects(()=>reconcileCalendarEarnings(tx,null,record,entry({}, {amount:250}),now),{status:409});
  await assert.rejects(()=>reconcileCalendarEarnings(tx,null,record,entry({status:'cancelled'}),now),{status:409});
  await reconcileCalendarEarnings(tx,null,record,entry({}, {note:'another note'}),now);
  assert.equal(String(earnings[0].amount),'80');assert.equal(earnings[0].payoutId,42);
});

test('settlement moves the same earning and preserves paid snapshots even when customer debt remains',async()=>{
  const record=entry(), {tx,earnings}=fixture();
  await accrueCalendarEarnings(tx,record,now);
  const oldId=earnings[0].id;earnings[0].payoutId=42;
  const visit=complete(record,{paidAmount:100,debt:100});
  await attachCalendarEarningsToVisit(tx,null,record,visit);
  await syncEmployeeEarningForCompletedVisit(tx,null,visit);
  assert.equal(earnings.length,1);assert.equal(earnings[0].id,oldId);
  assert.equal(earnings[0].visitId,99);assert.equal(earnings[0].payoutId,42);assert.equal(String(earnings[0].amount),'80');
});

test('package settlement removes unpaid accrual without double-paying, but paid package conflict is rejected',async()=>{
  const record=entry(), {tx,earnings}=fixture();
  await accrueCalendarEarnings(tx,record,now);
  const packageVisit=complete(record,{payment:'Пакет',packageUsageId:77,paidAmount:0});
  earnings[0].payoutId=42;
  await assert.rejects(()=>attachCalendarEarningsToVisit(tx,null,record,packageVisit),{status:409});
  assert.equal(earnings[0].visitId,null);
  earnings[0].payoutId=null;
  await attachCalendarEarningsToVisit(tx,null,record,packageVisit);
  await syncEmployeeEarningForCompletedVisit(tx,null,packageVisit);
  assert.equal(earnings.length,0);
});

test('role-scoped calendar earnings response ignores forged payload and conceals other staff wages',()=>{
  const {pendingCalendarEarningsResponse}=require('../utils/employeeFinanceResponse');
  const {PERMISSIONS}=require('../constants/permissions');
  const stored={id:1,payload:{pendingEmployeeEarnings:[{amount:'9999'}]},
    pendingEmployeeEarnings:[{amount:'9999'}],employeeEarnings:[
      {id:11,employeeId:1,amount:'80',employee:{id:1,name:'A',phone:'private'}},
      {id:12,employeeId:2,amount:'90',employee:{id:2,name:'B',phone:'private'}},
    ]};
  const all=pendingCalendarEarningsResponse(stored,{role:'owner'});
  assert.deepEqual(all.pendingEmployeeEarnings.map(e=>e.amount),['80','90']);
  assert.doesNotMatch(JSON.stringify(all),/private|9999/);
  const own=pendingCalendarEarningsResponse(stored,{employeeId:1,effectivePermissions:{[PERMISSIONS.PAYOUTS_VIEW_OWN]:true}});
  assert.deepEqual(own.pendingEmployeeEarnings.map(e=>e.amount),['80']);
  const denied=pendingCalendarEarningsResponse(stored,{effectivePermissions:{}});
  assert.equal(denied.pendingEmployeeEarnings,undefined);
  assert.doesNotMatch(JSON.stringify(denied),/9999|private/);
});

test('legacy payroll report includes saved elapsed wages, then exact same amount once linked, not live rate',async()=>{
  const {buildServerPayrollReport}=require('../utils/financeHelpers');
  const record=entry(), {tx,earnings}=fixture();
  await accrueCalendarEarnings(tx,record,now);
  const base={employees:[{...employee,commissionRate:70}],startDate:record.date,endDate:record.date};
  const pending=buildServerPayrollReport({...base,employeeEarnings:[{...earnings[0],calendarEntry:{date:record.date}}]});
  assert.equal(pending.totals.totalPayout,80);
  assert.equal(pending.totals.pendingServicePayout,80);
  const visit=complete(record);
  const settled=buildServerPayrollReport({...base,visits:[visit],employeeEarnings:[{...earnings[0],visitId:visit.id,calendarEntry:{date:record.date}}]});
  assert.equal(settled.totals.totalPayout,80);
  assert.equal(settled.totals.pendingServicePayout,0);
});

test('actual payout summary/detail routes return pending salary without phone, notes or guessed receipt',async(t)=>{
  const express=require('express');
  const clientModule=require('../services/prismaClient');
  const record=entry(), {tx,earnings}=fixture();
  await accrueCalendarEarnings(tx,record,now);
  const row=()=>({...earnings[0],calendarEntry:{date:record.date,time:record.time,payload:record.payload}});
  // Only test-local delegate mocks; no external database.
  const routePath=require.resolve('../routes/employeePayouts');
  const current=require.cache[routePath], prisma=clientModule.prisma;
  clientModule.prisma={employee:{findMany:async()=>[employee],findUnique:async()=>employee},
    employeeEarning:{findMany:async()=>[row()]}};
  delete require.cache[routePath];
  const router=require(routePath);
  clientModule.prisma=prisma;
  require.cache[routePath]=current;
  const app=express();app.use((req,res,next)=>{req.auth={role:'owner'};next();});app.use(router);
  const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
  t.after(()=>server.close());
  const url='http://127.0.0.1:'+server.address().port;
  const query='?startDate='+record.date+'&endDate='+record.date;
  const summary=await fetch(url+'/employee-earnings/summary'+query).then(r=>r.json());
  assert.equal(summary.success,true);
  assert.equal(summary.data.rows[0].earned,'80');
  assert.equal(summary.data.rows[0].unpaid,'80');
  const detail=await fetch(url+'/employee-earnings/employees/1'+query).then(r=>r.json());
  assert.equal(detail.success,true);
  assert.equal(detail.data.earnings[0].settlementPending,true);
  assert.equal(detail.data.earnings[0].visitId,null);
  assert.equal(detail.data.earnings[0].amount,'80');
  assert.doesNotMatch(JSON.stringify(detail),/private/);
});

test('standby pair accrues only registered primary at individual basis; no fake or inferred second employee',async()=>{
  const paired=entry({}, {service:'Masaż dla dwojga',amount:500,isParallel:true,parallelParticipants:2,
    secondMasterMode:'standby',standbyCompensation:null,parallelEmployees:[{employeeId:1,name:employee.name}]});
  const {tx,earnings}=fixture();
  await accrueCalendarEarnings(tx,paired,now);
  assert.deepEqual(earnings.map(row=>[row.employeeId,String(row.amount)]),[[1,'80']]);
  const ownerPair=entry({id:12},{...paired.payload,master:owner.name,employeeId:3,standbyCompensation:120,parallelEmployees:[{employeeId:3,name:owner.name}]});
  await accrueCalendarEarnings(tx,ownerPair,now);
  assert.deepEqual(earnings.filter(row=>row.calendarEntryId===12).map(row=>[row.employeeId,String(row.amount)]),[[3,'0']]);
});
