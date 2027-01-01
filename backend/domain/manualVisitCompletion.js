const {isExplicitCashAmount} = require('../services/dayCloseControl');
const {normalizeDayClosePaymentMethod,normalizeDayCloseDate} = require('../utils/financeHelpers');
const {normalizeAppointmentStatus} = require('./appointmentLifecycle');
const fail=(message)=>{throw Object.assign(new Error(message),{status:422});};
const cents=(value,label)=>{if(!isExplicitCashAmount(value))fail(`Укажите корректно: ${label}.`);return Math.round(Number(value)*100);};
const financialFields=['payment','amount','discount','paidAmount','cashAmount','cardAmount','debt','tip','extra','packageUsageId','packageName','packageSessionsUsed','certificateUsageId','certificateCode','certificateAmountUsed'];
const getCompletionCalendarFields=(visit)=>Object.fromEntries(financialFields.map(key=>[key,visit[key]??'']));
const validateManualCompletion=(body,entry,visit,now=new Date())=>{
  if(body.manualCompletion!==true)fail('Обновите CRM и завершите визит вручную после фактического расчёта.');
  if(!body.expectedCalendarUpdatedAt)fail('Обновите запись перед завершением.');
  if(!['scheduled','confirmed'].includes(normalizeAppointmentStatus(entry.status)))fail('Этот визит нельзя завершить.');
  const stored=entry.payload||{};
  const date=normalizeDayCloseDate(entry.date||stored.date);
  const time=String(entry.time||stored.time||'');
  const current=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Warsaw',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(now);
  if(!date||!/^\d{2}:\d{2}$/.test(time)||`${date} ${time}`>current.slice(0,16))fail('Нельзя завершить будущий визит.');
  const gross=cents(stored.amount,'согласованная стоимость');
  if(cents(visit.amount,'стоимость')!==gross || Number(visit.discount||0)!==Number(stored.discount||0))fail('Стоимость изменилась. Обновите визит.');
  const discount=Number(stored.discount||0);
  if(!Number.isFinite(discount)||discount<0||discount>100)fail('Проверьте размер скидки.');
  const due=Math.round(gross*(1-discount/100));
  const method=normalizeDayClosePaymentMethod(visit.payment);
  const tip=cents(visit.tip,'чаевые'),extra=cents(visit.extra,'доплата'),debt=cents(visit.debt,'долг');
  if(['package','certificate','barter','unspecified','mixed'].includes(method)&&(tip||extra))fail('Оформите чаевые и доплату отдельно.');
  if(method==='package'){
    if(!visit.packageUsageId||!Number.isInteger(Number(visit.packageSessionsUsed))||Number(visit.packageSessionsUsed)<=0||cents(visit.paidAmount,'получено')!==0||debt||visit.certificateUsageId)fail('Проверьте оплату пакетом.');
  } else if(method==='certificate'){
    if(!visit.certificateUsageId||visit.packageUsageId||debt||cents(visit.certificateAmountUsed,'списание сертификата')!==due||due<=0||String(visit.paidAmount??'').trim()!=='')fail('Сертификат должен полностью покрывать стоимость.');
  } else {
    if(visit.packageUsageId||visit.certificateUsageId||Number(visit.packageSessionsUsed)||Number(visit.certificateAmountUsed))fail('Проверьте способ оплаты и списание.');
    const paid=cents(visit.paidAmount,'получено');
    if(method==='barter'){
      if(paid||debt)fail('При бартере нельзя проводить денежную оплату.');
    } else if(method==='unspecified'){
      if(paid!==0||debt!==due||due===0)fail('Выберите способ оплаты либо зафиксируйте полный долг.');
    } else if(paid+debt!==due||(paid===0&&due>0))fail('Оплата и остаток долга должны совпадать со стоимостью.');
    if(method==='mixed'){
      const a=cents(visit.cashAmount,'наличные'),b=cents(visit.cardAmount,'карта');
      if(a<=0||b<=0||a+b!==paid)fail('Проверьте обе части смешанной оплаты.');
    }
  }
  if(method!=='mixed'&&(String(visit.cashAmount??'').trim()!==''||String(visit.cardAmount??'').trim()!==''))fail('Суммы наличных и карты допустимы только при смешанной оплате.');
  if(stored.packageUsageId&&stored.certificateUsageId)fail('Сначала проверьте смешанную оплату пакетом и сертификатом в записи.');
  const masterNames=[stored.master,stored.secondaryMaster,...(Array.isArray(stored.parallelEmployees)?stored.parallelEmployees:[]).map(x=>x.name??x.master)].filter(Boolean);
  const pair=stored.isParallel||stored.secondaryMaster||/dwojga|двоих|парн|pair|couple|dla 2/i.test(stored.service||"");
  if(stored.secondMasterMode === "standby")cents(stored.standbyCompensation,"выплата мастеру на подхвате");
  if(new Set(masterNames.map(name=>String(name).trim().toLowerCase())).size<(stored.secondMasterMode==="standby"?1:Math.max(pair?2:1,Number(stored.parallelParticipants)||1)))fail('Укажите всех мастеров перед завершением.');
  // Financial confirmation may not silently change appointment identity, pricing or commission rules.
  for(const key of ['client','clientId','master','employeeId','secondaryMaster','secondaryEmployeeId','secondMasterMode','standbyCompensation','parallelEmployees','parallelParticipants','isParallel','service','serviceId','comboItems','duration','commissionType','bookingChannel','note','externalSource','externalMessageId','externalBookingId']) {
    if(Object.hasOwn(stored,key))visit[key]=stored[key];
  }
  visit.time=time;visit.inputDate=date;visit.manualCompletion=true;
  return visit;
};
module.exports={validateManualCompletion,getCompletionCalendarFields};
