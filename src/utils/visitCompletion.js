import {getCalendarVisitDisplayStatus} from './calendarVisitStatus.js';
import {getEntryMasters} from './parallelVisits.js';
import {toDisplayDate} from './formatters.jsx';

export const COMPLETION_METHODS = ['Наличные','Карта','BLIK','Наличные + карта','Пакет','Сертификат','Mono','Укр. карта','Крипта','Бартер','Долг'];
const money = (value, label) => {
  const raw = String(value ?? '').trim().replace(',', '.');
  if (!/^\d+(?:\.\d{1,2})?$/.test(raw) || !Number.isSafeInteger(Math.round(Number(raw)*100))) throw Error(`Укажите корректно: ${label}.`);
  return Math.round(Number(raw)*100);
};
export const canCloseVisit = (entry, now = new Date()) => Boolean(entry?.kind === 'visit' && !entry.restricted && !entry.visitId && ['in_progress','needs_closing'].includes(getCalendarVisitDisplayStatus(entry,now)));
export const agreedVisitAmount = (entry) => {
  const gross = money(entry.amount, 'стоимость визита');
  const discount = Number(entry.discount || 0);
  if (!Number.isFinite(discount) || discount < 0 || discount > 100) throw Error('Проверьте скидку в записи.');
  return Math.round(gross*(1-discount/100))/100;
};
export const buildCompletionPayment = (entry, fields, {packages=[],certificates=[],canViewStandbyCompensation=true}={}) => {
  const due = Math.round(agreedVisitAmount(entry)*100);
  const method = fields.method;
  if (!COMPLETION_METHODS.includes(method)) throw Error('Выберите фактический способ оплаты.');
  if(entry.packageUsageId&&entry.certificateUsageId)throw Error("Сначала проверьте смешанную оплату пакетом и сертификатом в записи.");
  const pair=entry.isParallel||entry.secondaryMaster||/dwojga|двоих|парн|pair|couple|dla 2/i.test(entry.service||"");
  if(entry.secondMasterMode === "standby" && canViewStandbyCompensation) money(entry.standbyCompensation, "выплата мастеру на подхвате");
  if (getEntryMasters(entry).length < (entry.secondMasterMode === "standby" ? 1 : Math.max(pair?2:1, Number(entry.parallelParticipants)||1))) throw Error('Укажите всех мастеров в записи перед завершением.');
  const tip = money(fields.tip || '0','чаевые');
  const extra = money(fields.extra || '0','доплата');
  const special = ['Пакет','Сертификат','Бартер','Долг'].includes(method);
  if ((special || method==='Наличные + карта') && (tip || extra)) throw Error('Для этого способа оформите чаевые и доплату отдельно.');
  const result = {payment:method==='Долг'?'Не указано':method,paidAmount:'',cashAmount:'',cardAmount:'',debt:0,tip:tip/100,extra:extra/100,packageUsageId:'',packageName:'',packageSessionsUsed:0,certificateUsageId:'',certificateCode:'',certificateAmountUsed:0};
  if (method==='Пакет') {
    const item=packages.find(x=>String(x.id)===String(fields.packageId));
    const sessions=Number(entry.packageUsageId && String(entry.packageUsageId)===String(item?.id)?entry.packageSessionsUsed||1:1);
    if (!item || !Number.isInteger(sessions) || sessions<1 || Number(item.remainingVisits)<sessions) throw Error('Выберите пакет с достаточным остатком.');
    Object.assign(result,{packageUsageId:item.id,packageName:item.packageName,packageSessionsUsed:sessions,paidAmount:0});
  } else if (method==='Сертификат') {
    const item=certificates.find(x=>String(x.id)===String(fields.certificateId));
    if (!item || due<=0 || Math.round(Number(item.remainingBalance)*100)<due) throw Error('Сертификат должен полностью покрывать стоимость визита.');
    Object.assign(result,{certificateUsageId:item.id,certificateCode:item.code,certificateAmountUsed:due/100});
  } else if (method==='Бартер') {
    result.paidAmount=0;
  } else if (method==='Долг') {
    if(due===0) throw Error('При нулевой стоимости выберите способ расчёта.');
    Object.assign(result,{paidAmount:0,debt:due/100});
  } else {
    let paid;
    if(method==='Наличные + карта') {
      const cash=money(fields.cashAmount,'наличные'), card=money(fields.cardAmount,'карта');
      if(cash<=0 || card<=0) throw Error('Укажите обе части смешанной оплаты.');
      paid=cash+card;Object.assign(result,{cashAmount:cash/100,cardAmount:card/100});
    } else paid=money(fields.paidAmount,'полученная сумма');
    if(paid>due) throw Error('Полученная сумма выше согласованной стоимости. Доплату укажите отдельно.');
    if(paid===0 && due>0) throw Error('Если оплаты не было, выберите «Долг».');
    Object.assign(result,{paidAmount:paid/100,debt:(due-paid)/100});
  }
  return result;
};
export const buildCompletionVisit=(entry,payment,id)=>({
  id,calendarEntryId:entry.id,date:toDisplayDate(entry.date),inputDate:entry.date,time:entry.time,duration:entry.duration,
  client:entry.client,clientId:entry.clientId,master:entry.master,employeeId:entry.employeeId,serviceId:entry.serviceId,service:entry.service,
  secondaryMaster:entry.secondaryMaster||'',secondaryEmployeeId:entry.secondaryEmployeeId,parallelEmployees:Array.isArray(entry.parallelEmployees)?entry.parallelEmployees:[],parallelParticipants:entry.parallelParticipants||1,isParallel:entry.isParallel,
  secondMasterMode:entry.secondMasterMode||"",...(Object.hasOwn(entry,"standbyCompensation")?{standbyCompensation:entry.standbyCompensation??null}:{}),
  comboItems:Array.isArray(entry.comboItems)?entry.comboItems:[],amount:Number(entry.amount),discount:Number(entry.discount||0),commission:0,commissionType:entry.commissionType||'Без комиссии',bookingChannel:entry.bookingChannel,externalSource:entry.externalSource,externalMessageId:entry.externalMessageId,externalBookingId:entry.externalBookingId,note:entry.note||'',...payment,
});
