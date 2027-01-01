import {describe,it,expect} from 'vitest';
import {agreedVisitAmount,buildCompletionPayment,buildCompletionVisit,canCloseVisit} from './visitCompletion.js';
import {buildPaymentRows} from './paymentRows.js';
import {isCompletedVisit,getVisitReceivedAmount,getVisitDebtAmount} from './finance.js';
import {buildJournalVisitEntry} from './paymentJournal.js';
import {buildJournalVisitUpdateFromEntry} from './calendarEntryForm.js';
const entry={id:17,kind:'visit',status:'scheduled',date:'2026-12-30',time:'13:00',duration:90,client:'Test',master:'Oksana',service:'Lomi Lomi',amount:280,discount:10};
const now=new Date('2026-12-30T16:00:00');
describe('Explicit visit completion',()=>{
 it('does not count elapsed visits as received revenue',()=>{const [row]=buildPaymentRows([entry],[],now);expect(row.displayStatus).toBe('needs_closing');expect(row.isPlanned).toBe(true);expect(isCompletedVisit(row,now)).toBe(false);expect(canCloseVisit(entry,now)).toBe(true);expect(canCloseVisit({...entry,date:'2027-01-03'},now)).toBe(false);expect(canCloseVisit({...entry,status:'no_show'},now)).toBe(false);});
 it('records chosen payment, not a presumed cash receipt',()=>{expect(agreedVisitAmount(entry)).toBe(252);expect(()=>buildCompletionPayment(entry,{})).toThrow();const p=buildCompletionPayment(entry,{method:'Карта',paidAmount:'252',tip:'10',extra:'5'});expect(p).toMatchObject({payment:'Карта',paidAmount:252,debt:0,tip:10,extra:5});expect(getVisitReceivedAmount({...entry,...p})).toBe(267);});
 it('records partial or full debt without inventing revenue',()=>{const partial=buildCompletionPayment(entry,{method:'Карта',paidAmount:'100'});expect(partial).toMatchObject({paidAmount:100,debt:152});const debt=buildCompletionPayment(entry,{method:'Долг'});expect(debt).toMatchObject({payment:'Не указано',paidAmount:0,debt:252});expect(getVisitReceivedAmount({...entry,...debt})).toBe(0);expect(getVisitDebtAmount(debt)).toBe(252);});
 it('preserves both parts of mixed receipts and historical pair snapshots',()=>{const pair={...entry,service:'Masaż dla dwojga',master:'Oksana',secondaryMaster:'Max',parallelParticipants:2,parallelEmployees:[{name:'Oksana',shareAmount:200},{name:'Max',shareAmount:200}],amount:500,discount:0};const payment=buildCompletionPayment(pair,{method:'Наличные + карта',cashAmount:200,cardAmount:300});expect(buildCompletionVisit(pair,payment,'temp')).toMatchObject({duration:90,time:'13:00',parallelEmployees:pair.parallelEmployees,secondaryMaster:'Max',paidAmount:500,cashAmount:200,cardAmount:300});expect(()=>buildCompletionPayment({...pair,secondaryMaster:'',parallelEmployees:[]},{method:'Карта',paidAmount:500})).toThrow();});
 it('only uses explicitly selected valid assets',()=>{expect(buildCompletionPayment(entry,{method:'Пакет',packageId:1},{packages:[{id:1,remainingVisits:2,packageName:'6 визитов'}]})).toMatchObject({paidAmount:0,packageSessionsUsed:1});expect(buildCompletionPayment(entry,{method:'Сертификат',certificateId:4},{certificates:[{id:4,remainingBalance:300,code:'TEST'}]})).toMatchObject({certificateUsageId:4,certificateAmountUsed:252,paidAmount:''});expect(()=>buildCompletionPayment(entry,{method:'Сертификат',certificateId:4},{certificates:[{id:4,remainingBalance:200}]})).toThrow();});
 it('rejects invalid numbers and overpayment',()=>{for(const paidAmount of ['',-1,252.001,253,'NaN'])expect(()=>buildCompletionPayment(entry,{method:'Карта',paidAmount})).toThrow();});
 it('does not replace a historical unknown payment with cash or drop split fields',()=>{const journal={id:1,client:'Test',service:'Test',date:'30.12.2026',duration:60,amount:200,paidAmount:190,cashAmount:90,cardAmount:100,secondaryMaster:'Max',parallelParticipants:2};const form=buildJournalVisitEntry(journal,{clientProfiles:[],serviceCatalog:[]});expect(form.payment).toBe('Не указано');expect(form).toMatchObject({paidAmount:190,cashAmount:90,cardAmount:100,secondaryMaster:'Max'});expect(buildJournalVisitUpdateFromEntry(journal,{...form,payment:'Наличные + карта'},[])).toMatchObject({paidAmount:190,cashAmount:90,cardAmount:100});});
});
it('settles explicit standby compensation without a fictitious second employee',()=>{
  const pair={...entry,service:'Masaż dla dwojga',isParallel:true,parallelParticipants:2,secondMasterMode:'standby',standbyCompensation:125};
  expect(buildCompletionVisit(pair,buildCompletionPayment(pair,{method:'Карта',paidAmount:'252'}),'temp')).toMatchObject({secondMasterMode:'standby',standbyCompensation:125,secondaryMaster:''});
  expect(()=>buildCompletionPayment({...pair,standbyCompensation:null},{method:'Карта',paidAmount:'252'})).toThrow();
});
it('restricted settlement omits hidden compensation; server will validate stored amount',()=>{
  const pair={...entry,service:'Masaż dla dwojga',isParallel:true,parallelParticipants:2,secondMasterMode:'standby'};
  const result=buildCompletionVisit(pair,buildCompletionPayment(pair,{method:'Карта',paidAmount:'252'},{canViewStandbyCompensation:false}),'temp');
  expect(result).toMatchObject({secondMasterMode:'standby',secondaryMaster:''});
  expect(result).not.toHaveProperty('standbyCompensation');
  expect(buildJournalVisitUpdateFromEntry({},pair,[])).not.toHaveProperty('standbyCompensation');
});
