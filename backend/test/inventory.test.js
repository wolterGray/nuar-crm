const test=require('node:test');
const assert=require('node:assert/strict');
const {Prisma}=require('@prisma/client');
const {planInventoryMovement,buildProductSaleVisit,inventoryHistory,inventoryKind,assertVisitIsNotProductSale,assertNoForgedProductSale}=require('../domain/inventory');
const {applyInventoryMovement}=require('../services/inventoryService');
const {buildServerDayCloseJournal,getVisitPayloadForDayClose}=require('../utils/financeHelpers');
const {assertVisitIsNotCertificateSale}=require('../services/certificateSale');
const when=new Date('2026-12-30T13:00:00Z');
const day='2026-12-30';
const product={id:1,name:'Example cosmetic',unit:'шт.',stock:new Prisma.Decimal(5),cost:new Prisma.Decimal(70),payload:{inventoryKind:'product',retailPrice:120},updatedAt:new Date('2026-12-29T13:00:00Z')};
const sale={type:'sale',quantity:2,unitPrice:'110.50',payment:'Наличные + карта',cashAmount:'100',cardAmount:'121',note:'Test only'};

test('retail sale validates integer stock, cents, payment split and immutable cost',()=>{
  const {after,item}=planInventoryMovement(product,sale,day,'test-movement');
  assert.equal(after,3);
  assert.deepEqual([item.totalCents,item.costCents,item.unitCostCents,item.cashCents,item.cardCents],[22100,14000,7000,10000,12100]);
  const visit=buildProductSaleVisit(product,item);
  assert.equal(visit.payload.extra,221);
  assert.equal(visit.payload.inventorySale.costCents,14000);
  assert.throws(()=>assertVisitIsNotProductSale(visit),{status:409});
  assert.throws(()=>assertNoForgedProductSale(visit.payload),{status:422});
  for(const delta of [{quantity:6},{quantity:1.5},{quantity:0},{unitPrice:0},{unitPrice:'10.001'},{cardAmount:120},{payment:'Не указано'},{payment:'Сертификат'}]){
    assert.throws(()=>planInventoryMovement(product,{...sale,...delta},day),{status:422});
  }
  assert.throws(()=>planInventoryMovement({...product,cost:null},sale,day),{status:422});
});

test('stock receipt uses weighted average; consumables allow fractional movements; unknown stock needs a count',()=>{
  const receipt=planInventoryMovement(product,{type:'receipt',quantity:5,receiptUnitCost:90},day);
  assert.equal(receipt.after,10);
  assert.equal(receipt.nextUnitCostCents,8000);
  assert.equal(receipt.item.receiptUnitCostCents,9000);
  const old={name:'Oil',unit:'л',stock:1.25,cost:10,payload:{}};
  assert.equal(inventoryKind(old),'consumable');
  assert.equal(planInventoryMovement(old,{type:'writeoff',quantity:0.125,note:'Used'},day).after,1.125);
  assert.throws(()=>planInventoryMovement(old,{type:'sale',quantity:1,unitPrice:20,payment:'Карта'},day),{status:422});
  assert.throws(()=>planInventoryMovement({...old,stock:null},{type:'receipt',quantity:1},day),{status:422});
  assert.throws(()=>planInventoryMovement(old,{type:'count',quantity:0},day),{status:422});
  const count=planInventoryMovement({...old,stock:null},{type:'count',quantity:0,note:'Count done'},day);
  assert.equal(count.after,0);assert.equal(count.item.unknownBefore,true);
});

function fakeDb(initial=product,closed=false){
  let supply={...initial,payload:{...initial.payload}};
  const visits=[];const logs=[];
  const tx={
    supply:{findUnique:async()=>supply,updateMany:async({where,data})=>{
      if(+where.updatedAt!==+supply.updatedAt)return {count:0};
      supply={...supply,...data};return {count:1};
    }},
    visit:{
      create:async({data})=>{const v={id:visits.length+1,...data};visits.push(v);return v;},
      findUnique:async({where})=>visits.find(v=>v.id===where.id),
      update:async({where,data})=>{const i=visits.findIndex(v=>v.id===where.id);visits[i]={...visits[i],...data};return visits[i];}
    },
    dayCloseRecord:{findFirst:async()=>closed?{id:1}:null},
    auditLog:{create:async({data})=>logs.push(data)},
    certificate:{findFirst:async()=>null},
  };
  return {tx,visits,logs,get supply(){return supply;}};
}
const request=(db,body)=>({auth:{id:'test'},body:{...body,updatedAt:db.supply.updatedAt.toISOString()}});
const journal=(db)=>buildServerDayCloseJournal({visits:db.visits.map(getVisitPayloadForDayClose)});

test('sale creates one financial operation and stock movement, then void restores stock and payment safely',async()=>{
  const db=fakeDb();
  const originalReq=request(db,sale);
  const result=await applyInventoryMovement(db.tx,originalReq,1,{now:when});
  assert.equal(result.supply.stock,3);
  assert.equal(db.visits.length,1);
  assert.equal(journal(db).receivedRevenue,221);
  assert.equal(journal(db).cashReceived,100);
  assert.equal(journal(db).cardReceived,121);
  await assert.rejects(assertVisitIsNotCertificateSale(db.tx,db.visits[0]),{status:409});
  await assert.rejects(applyInventoryMovement(db.tx,originalReq,1,{now:when}),{status:409});
  assert.equal(db.visits.length,1);
  const recorded=inventoryHistory(db.supply)[0];
  await applyInventoryMovement(db.tx,request(db,{type:'receipt',quantity:3,receiptUnitCost:100}),1,{now:when});
  assert.equal(db.supply.cost,85);
  assert.equal(recorded.unitCostCents,7000);
  assert.equal(inventoryHistory(db.supply)[0].costCents,14000);
  await applyInventoryMovement(db.tx,request(db,{type:'voidSale',saleId:recorded.id,note:'Incorrect entry; payment voided'}),1,{now:when});
  assert.equal(db.supply.stock,8);
  assert.equal(db.supply.cost,81.25);
  assert.equal(journal(db).receivedRevenue,0);
  assert.equal(db.visits.length,1);
  assert.equal(db.visits[0].payload.status,'cancelled');
  await assert.rejects(applyInventoryMovement(db.tx,request(db,{type:'voidSale',saleId:recorded.id,note:'repeat'}),1,{now:when}),{status:422});
});

test('closed day and invalid or missing version block sale before changing stock or financial journal',async()=>{
  const db=fakeDb(product,true);
  await assert.rejects(applyInventoryMovement(db.tx,request(db,sale),1,{now:when}),{status:409});
  assert.equal(db.visits.length,0);
  assert.equal(Number(db.supply.stock),5);
  await assert.rejects(applyInventoryMovement(db.tx,{body:sale},1,{now:when}),{status:422});
});

test('card edits cannot rewrite stock or forged history; legacy records retain original data',()=>{
  const {buildSupplyData,serializeSupply}=require('../routes/operations');
  const opening=buildSupplyData({name:'New product',inventoryKind:'product',stock:'',cost:'60',retailPrice:'100',minStock:'1',inventoryMovements:[{type:'sale'}]});
  assert.equal(opening.stock,null);
  assert.deepEqual(opening.payload.inventoryMovements,[]);
  const legacy={id:3,name:'Oil',stock:2,cost:10,minStock:1,unit:'л',payload:{legacyNote:'retained'}};
  const edited=buildSupplyData({name:'Oil new label',inventoryMovements:[{type:'sale'}]},legacy);
  assert.equal(edited.stock,2);
  assert.equal(edited.payload.legacyNote,'retained');
  assert.deepEqual(edited.payload.inventoryMovements,[]);
  for(const stock of [null,0,3])assert.throws(()=>buildSupplyData({stock},legacy),{status:409});
  const item={...product,payload:{...product.payload,inventoryMovements:[{type:'sale',id:'s',totalCents:12000,costCents:7000}]}};
  assert.throws(()=>buildSupplyData({inventoryKind:'consumable'},item),{status:409});
  const updated=buildSupplyData({cost:80,retailPrice:130,inventoryMovements:[]},item);
  assert.equal(updated.payload.inventoryMovements[0].costCents,7000);
  assert.equal(updated.payload.inventoryMovements.at(-1).type,'costCorrection');
  const staff=serializeSupply(item,{role:'staff'});
  assert.equal(staff.inventoryKind,'product');
  assert.equal(staff.cost,null);
  assert.equal(staff.payload,null);
});
