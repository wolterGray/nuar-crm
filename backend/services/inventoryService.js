const {validationError,withStoredId}=require('../utils/crudHelpers');
const {objectPayload}=require('../utils/financeHelpers');
const {parseRecordVersion,assertRecordVersion,updateWithVersion}=require('../domain/optimisticConcurrency');
const {assertPaymentDaysOpen}=require('./closedShiftPayments');
const {recordAuditLog}=require('./loggingService');
const {planInventoryMovement,appendMovement,buildProductSaleVisit,todayWarsaw}=require('../domain/inventory');

async function applyInventoryMovement(tx,req,id,{now=new Date()}={}) {
  const existing=await tx.supply.findUnique({where:{id}});
  if(!existing) throw Object.assign(new Error('Товар не найден'),{status:404});
  const version=parseRecordVersion(req.body?.updatedAt);
  if(!version) throw validationError('Обновите карточку склада перед движением');
  assertRecordVersion(existing,version);
  const {after,sale,item,nextUnitCostCents}=planInventoryMovement(existing,req.body,todayWarsaw(now));
  let visit=null;
  if(item.type==='sale') {
    await assertPaymentDaysOpen(tx,[item.date],'PRODUCT_SALE_SHIFT_CLOSED');
    visit=await tx.visit.create({data:buildProductSaleVisit(existing,item)});
    item.visitId=visit.id;
    await recordAuditLog(tx,req,{action:'create product sale payment',after:withStoredId(visit),before:null,entity:'Visit',entityId:visit.id});
  } else if(item.type==='voidSale') {
    await assertPaymentDaysOpen(tx,[sale.date],'PRODUCT_SALE_SHIFT_CLOSED');
    const original=await tx.visit.findUnique({where:{id:sale.visitId}});
    const payload=objectPayload(original?.payload);
    if(!original||original.calendarEntryId||original.recordType!=='operation'||payload.inventorySale?.movementId!==sale.id||
       payload.inventorySale?.supplyId!==existing.id||payload.status==='cancelled') throw validationError('Связанная оплата не совпадает. Требуется сверка.');
    visit=await tx.visit.update({where:{id:original.id},data:{payload:{...payload,status:'cancelled',inventorySale:{...payload.inventorySale,voidedAt:item.at,voidReason:item.note}}}});
    await recordAuditLog(tx,req,{action:'void product sale payment',after:withStoredId(visit),before:withStoredId(original),entity:'Visit',entityId:visit.id});
  }
  const saved=await updateWithVersion(tx.supply,{id,payload:{updatedAt:version},data:{
    stock:after,...(nextUnitCostCents===null?{}:{cost:nextUnitCostCents/100}),payload:{...appendMovement(existing,item),stock:after,...(nextUnitCostCents===null?{}:{cost:nextUnitCostCents/100})},updatedAt:new Date(Math.max(now.getTime(),new Date(existing.updatedAt).getTime()+1)),
  }});
  await recordAuditLog(tx,req,{action:`stock ${item.type}`,before:withStoredId(existing),after:withStoredId(saved),entity:'Supply',entityId:id});
  return {supply:withStoredId(saved),visit:visit?withStoredId(visit):null};
}

module.exports={applyInventoryMovement};
