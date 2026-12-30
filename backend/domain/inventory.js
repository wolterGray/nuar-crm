const crypto = require('crypto');
const {validationError} = require('../utils/crudHelpers');
const {objectPayload} = require('../utils/financeHelpers');

const inventoryKind = (record) => objectPayload(record?.payload).inventoryKind === 'product' ? 'product' : 'consumable';
const inventoryHistory = (record) => {
  const history = objectPayload(record?.payload).inventoryMovements;
  return Array.isArray(history) ? history : [];
};
const fail = (message) => { throw validationError(message); };
const parseScaled = (value, {scale, name, allowZero = true, max = 10000000}) => {
  const raw = typeof value === 'string' || typeof value === 'number' || (value && typeof value.toFixed === 'function')
    ? String(value).trim().replace(',', '.') : '';
  const n = Number(raw);
  if (!/^\d+(?:\.\d+)?$/.test(raw) || !Number.isFinite(n) || n < 0 || (!allowZero && n === 0) || n > max ||
      Math.abs(n * scale - Math.round(n * scale)) > 1e-6) fail(`Укажите корректное значение: ${name}`);
  return Math.round(n * scale);
};
const quantity = (value, kind, allowZero = true) => parseScaled(value, {scale: kind === 'product' ? 1 : 1000, name:'количество', allowZero}) / (kind === 'product' ? 1 : 1000);
const moneyCents = (value, allowZero = true) => parseScaled(value,{scale:100,name:'сумма',allowZero});
const todayWarsaw = (date = new Date()) => new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Warsaw'}).format(date);
const movement = ({record, type, before, after, date, note='', extra={}, id=crypto.randomUUID()}) => ({
  id, type, date, at: new Date().toISOString(), name: record.name, unit: record.unit || 'шт.',
  before, after, delta: Math.round((after-before)*1000)/1000, note: String(note ?? '').trim().slice(0,500), ...extra,
});
const appendMovement = (record, item) => ({...objectPayload(record.payload), inventoryMovements:[...inventoryHistory(record),item]});
const isProductSale = (visit) => Boolean((visit?.inventorySale ?? objectPayload(visit?.payload).inventorySale)?.movementId);
const assertVisitIsNotProductSale = (visit) => {
  if (isProductSale(visit)) throw Object.assign(new Error('Продажу товара нужно отменять из истории склада'),{status:409,code:'PRODUCT_SALE_LINKED'});
};
const assertNoForgedProductSale = (payload) => {
  if (Object.hasOwn(payload || {},'inventorySale')) fail('Продажу товара оформляйте через склад');
};
const isVoid = (history, id) => history.some(item=>item.type==='voidSale'&&item.saleId===id);

function planInventoryMovement(record, input, date=todayWarsaw(), id=crypto.randomUUID()) {
  const type = input?.type;
  if (!['receipt','writeoff','count','sale','voidSale'].includes(type)) fail('Выберите тип движения');
  const kind = inventoryKind(record);
  const known = record.stock !== null && record.stock !== undefined;
  const before = known ? quantity(record.stock,kind) : null;
  if (before===null && type!=='count') fail('Сначала внесите фактический остаток');
  const note = String(input.note ?? '').trim();
  if (['count','writeoff','voidSale'].includes(type) && !note) fail('Укажите причину движения');
  let after; let extra; let sale=null; let nextUnitCostCents=null;
  if (type==='voidSale') {
    const history=inventoryHistory(record);
    sale=history.find(item=>item.type==='sale'&&item.id===input.saleId);
    if (!sale || isVoid(history,sale.id) || !sale.visitId) fail('Продажа не найдена или уже отменена');
    after=quantity(before+quantity(sale.quantity,'product',false),kind);
    const previousCostCents=moneyCents(record.cost);
    nextUnitCostCents=Math.round((before*previousCostCents+sale.costCents)/after);
    extra={saleId:sale.id,visitId:sale.visitId,quantity:sale.quantity,totalCents:sale.totalCents,costCents:sale.costCents,previousUnitCostCents:previousCostCents,resultUnitCostCents:nextUnitCostCents};
  } else {
    const count=quantity(input.quantity,kind,type==='count');
    if(type==='count') after=count;
    if(type==='receipt') after=quantity(Math.round((before+count)*1000)/1000,kind);
    if(type==='writeoff'||type==='sale') {
      if(count>before) fail('На складе недостаточно товара');
      after=quantity(Math.round((before-count)*1000)/1000,kind);
    }
    if(type==='sale') {
      if(kind!=='product') fail('Продать можно только товар для продажи');
      const unitPriceCents=moneyCents(input.unitPrice,false);
      const unitCostCents=moneyCents(record.cost);
      const totalCents=unitPriceCents*count;
      const costCents=unitCostCents*count;
      if(!Number.isSafeInteger(totalCents)||totalCents>1000000000||!Number.isSafeInteger(costCents)||costCents>1000000000) fail('Сумма продажи слишком велика');
      const payment=String(input.payment??'');
      if(!['Наличные','Карта','Наличные + карта','BLIK','Укр. карта','Mono','Крипта'].includes(payment)) fail('Укажите фактический способ оплаты');
      const cashCents=payment==='Наличные + карта'?moneyCents(input.cashAmount):0;
      const cardCents=payment==='Наличные + карта'?moneyCents(input.cardAmount):0;
      if(payment==='Наличные + карта'&&(cashCents+cardCents!==totalCents||!cashCents||!cardCents)) fail('Наличные и карта должны совпадать с суммой продажи');
      extra={quantity:count,unitPriceCents,unitCostCents,totalCents,costCents,payment,cashCents,cardCents};
    } else {
      extra={quantity:count};
      if(type==='receipt'&&kind==='product') {
        const receiptUnitCostCents=moneyCents(input.receiptUnitCost);
        const previousUnitCostCents=moneyCents(record.cost);
        nextUnitCostCents=Math.round((before*previousUnitCostCents+count*receiptUnitCostCents)/after);
        Object.assign(extra,{receiptUnitCostCents,previousUnitCostCents,resultUnitCostCents:nextUnitCostCents});
      }
    }
  }
  return {after, sale, nextUnitCostCents, item:movement({record,type,before:before??0,after,date,note,extra:{...extra,...(before===null?{unknownBefore:true}:{})},id})};
}

function buildProductSaleVisit(record, item) {
  const note = [record.name, `${item.quantity} шт.`, item.note].filter(Boolean).join(' · ');
  return {
    scheduledAt: new Date(`${item.date}T12:00:00Z`),
    recordType:'operation',
    notes:note,
    payload:{
      date:item.date,inputDate:item.date,recordType:'operation',status:'completed',service:'Продажа товара',
      client:'',master:'',amount:0,extra:item.totalCents/100,payment:item.payment,
      cashAmount:item.cashCents/100,cardAmount:item.cardCents/100,note,commissionType:'Без комиссии',
      inventorySale:{supplyId:record.id,movementId:item.id,quantity:item.quantity,unitPriceCents:item.unitPriceCents,unitCostCents:item.unitCostCents,costCents:item.costCents,totalCents:item.totalCents},
    },
  };
}

module.exports={inventoryKind,inventoryHistory,quantity,moneyCents,todayWarsaw,movement,appendMovement,planInventoryMovement,buildProductSaleVisit,isProductSale,assertVisitIsNotProductSale,assertNoForgedProductSale,isVoid};
