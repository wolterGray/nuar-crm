import {describe,expect,it} from "vitest";
import {summarizeInventoryProducts,inventoryKind,isInventorySale} from "./inventory.js";
import {buildFinanceStats} from "./finance.js";
const buildStats=(overrides)=>buildFinanceStats({calendarEntries:[],clientPackages:[],employees:[],master:"",now:new Date("2026-12-30T12:00:00"),...overrides});
describe("inventory product margin",()=>{
  const sale={id:"sale-1",type:"sale",date:"2026-12-30",totalCents:22000,costCents:14000,quantity:2};
  const item={id:1,inventoryKind:"product",cost:85,stock:5,inventoryMovements:[sale]};
  it("uses stored cost, not changed card cost, and dates transactions",()=>{
    expect(inventoryKind({})).toBe("consumable");
    expect(summarizeInventoryProducts([item],"2026-12")).toEqual({revenue:220,cost:140,margin:80,stockCost:425,count:1});
    expect(summarizeInventoryProducts([item],"2027-01").margin).toBe(0);
    expect(summarizeInventoryProducts([{...item,inventoryMovements:[sale,{type:"voidSale",saleId:"sale-1",date:"2026-12-30"}]}],"2026-12").revenue).toBe(0);
  });
  it("includes sales in real payments once and reports margin separately from cash contribution",()=>{
    const visit={id:123,date:"2026-12-30",recordType:"operation",status:"completed",service:"Продажа товара",amount:0,extra:220,payment:"Карта",inventorySale:{movementId:sale.id,totalCents:22000,costCents:14000}};
    const stats=buildStats({visits:[visit],startDate:"2026-12-30",endDate:"2026-12-30"});
    expect(isInventorySale(visit)).toBe(true);
    expect(stats.receivedRevenue).toBe(220);
    expect(stats.productSaleRevenue).toBe(220);
    expect(stats.productSaleCost).toBe(140);
    expect(stats.productSaleMargin).toBe(80);
    expect(stats.completedAppointments).toHaveLength(0);
    expect(stats.netProfit).toBe(220);
    const cancelled=buildStats({visits:[{...visit,status:"cancelled"}],startDate:"2026-12-30",endDate:"2026-12-30"});
    expect(cancelled.receivedRevenue).toBe(0);
    expect(cancelled.productSaleMargin).toBe(0);
  });
});
