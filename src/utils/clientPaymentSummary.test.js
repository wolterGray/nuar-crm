import {describe,expect,it} from "vitest";
import {buildClientPaymentSummary,getClientVisitReceipt} from "./clientPaymentSummary.js";
describe("client receipt summary",()=>{
  it("uses what the client paid, not studio profit or platform net",()=>{
    const visit={id:1,date:"2026-12-30",service:"Massage",amount:200,payment:"Карта",commission:90,paidAmount:180,employeeEarnings:[{amount:80}]};
    expect(getClientVisitReceipt(visit)).toBe(180);
    const result=buildClientPaymentSummary({completedVisits:[visit],operations:[{id:2,recordType:"operation",service:"Продажа товара",date:"2026-12-31",amount:40,payment:"Наличные"}]});
    expect(result.totalIncome).toBe(220);
    expect(result.averageCheck).toBe(180);
    expect(result.paymentHistory.map(r=>r.total)).toEqual([40,180]);
  });
  it("counts a package purchase once, never a package redemption or cancelled/restricted record",()=>{
    const pkg={id:3,price:500,purchaseDate:"2026-12-29",payment:"Карта",packageName:"5 сеансов"};
    const result=buildClientPaymentSummary({packages:[pkg,pkg],completedVisits:[
      {id:5,date:"2026-12-30",amount:100,payment:"Пакет",packageUsageId:3},
      {id:6,date:"2026-12-30",amount:100,payment:"Карта",status:"cancelled"},
      {id:7,date:"2026-12-30",amount:100,payment:"Карта",restricted:true},
      {id:8,date:"2026-12-30",amount:100,payment:"Карта",isPlanned:true},
      {id:9,date:"2026-12-30",amount:500,recordType:"package_sale"}],
      operations:[{id:2,recordType:"operation",service:"Расход",extra:30}]});
    expect(result.totalIncome).toBe(500);
    expect(result.paymentHistory).toHaveLength(1);
    expect(result.averageCheck).toBe(0);
  });
  it("does not mistake a redeemed certificate for a second payment; keeps a linked sale",()=>{
    const result=buildClientPaymentSummary({completedVisits:[{id:1,amount:200,payment:"Сертификат"}],operations:[
      {id:2,recordType:"operation",service:"Продажа сертификата",amount:200,payment:"Карта"},
      {id:3,recordType:"operation",service:"Продажа сертификата",amount:200,payment:"Карта",status:"cancelled"}
    ]});
    expect(result.totalIncome).toBe(200);
    expect(result.paidVisitCount).toBe(0);
  });
});
