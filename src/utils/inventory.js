export const inventoryKind = (item) => (item?.inventoryKind ?? item?.payload?.inventoryKind) === "product" ? "product" : "consumable";
export const inventoryMovements = (item) => {
  const values = item?.inventoryMovements ?? item?.payload?.inventoryMovements;
  return Array.isArray(values) ? values : [];
};
export const retailPrice = (item) => item?.retailPrice ?? item?.payload?.retailPrice;
export const isInventorySale = (visit) => Boolean((visit?.inventorySale ?? visit?.payload?.inventorySale)?.movementId);
export const voidedSaleIds = (history) => new Set(history.filter(item => item.type === "voidSale").map(item => item.saleId));
export function summarizeInventoryProducts(supplies, month) {
  const products=supplies.filter(item=>inventoryKind(item)==="product");
  const history=products.flatMap(inventoryMovements);
  const voided=voidedSaleIds(history);
  const sales=history.filter(item=>item.type==="sale" && !voided.has(item.id) && String(item.date??"").startsWith(month)
    && Number.isSafeInteger(item.totalCents) && Number.isSafeInteger(item.costCents));
  const revenue=sales.reduce((sum,item)=>sum+item.totalCents,0);
  const cost=sales.reduce((sum,item)=>sum+item.costCents,0);
  const stockCost=products.reduce((sum,item)=>{
    const balance=Number(item.stock);const unitCost=Number(item.cost);
    return sum+(item.stock!=null&&item.cost!=null&&Number.isFinite(balance)&&Number.isFinite(unitCost)?Math.round(unitCost*100)*balance:0);
  },0);
  return {revenue:revenue/100,cost:cost/100,margin:(revenue-cost)/100,stockCost:stockCost/100,count:sales.length};
}
