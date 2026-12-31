import {describe,expect,it} from "vitest";
import {hasUnknownVisitPayment,isVisitDetailRow,resolveVisitDetail} from "./visitDetailModel.js";
const now=new Date("2026-12-30T12:00:00");
const calendar={id:17,visitId:8,clientId:42,client:"Test",date:"2026-12-29",time:"13:00",duration:90,status:"completed",master:"Oksana",amount:280};
const journal={id:8,calendarEntryId:17,clientId:42,amount:275,payment:"Карта",discount:10,employeeEarnings:[{id:1,amount:112}]};
const row={...journal,date:"29.12.2026",profileClientId:42,displayStatus:"completed"};
const clients=[{id:42,name:"Test"},{id:43,name:"Test"}];
const build=(source,record,overrides={})=>resolveVisitDetail({source,record,calendarEntries:[calendar],visits:[journal],paymentRows:[row],clients,now,...overrides});
describe("Unified visit detail model",()=>{
  it("uses the same displayed journal money and exact booking/client links across routes",()=>{
    for(const result of [build("calendar",calendar),build("journal",row)]){
      expect(result.client.id).toBe(42);
      expect(result.entry).toMatchObject({amount:275,discount:10,payment:"Карта",time:"13:00",duration:90,date:"2026-12-29"});
      expect(result.displayStatus).toBe("completed");
      expect(result.endTime).toBe("14:30");
      expect(result.employeeEarnings[0].amount).toBe(112);
    }
  });
  it("uses the authoritative calendar status even when a previous ledger status differs",()=>{
    const cancelled={...calendar,status:"cancelled"};
    const staleRow={...row,status:"completed",displayStatus:"cancelled"};
    expect(build("calendar",cancelled,{calendarEntries:[cancelled],paymentRows:[staleRow]}).displayStatus).toBe("cancelled");
    expect(build("journal",staleRow,{calendarEntries:[cancelled],paymentRows:[staleRow]}).displayStatus).toBe("cancelled");
  });
  it("does not resolve an explicit null or ambiguous client link by name",()=>{
    expect(build("journal",{...row,profileClientId:null,client:"Test"}).client).toBeNull();
    expect(build("calendar",{...calendar,clientId:null,visitId:null},{calendarEntries:[],visits:[],paymentRows:[]}).client).toBeNull();
  });
  it("does not follow a contradictory link, and excludes restricted calendar records",()=>{
    expect(build("journal",row,{calendarEntries:[{...calendar,visitId:99}]})).toMatchObject({conflicting:true,client:null,calendar:null});
    expect(build("journal",row,{calendarEntries:[{...calendar,restricted:true}]})).toBeNull();
    expect(isVisitDetailRow({recordType:"operation"})).toBe(false);
    expect(isVisitDetailRow({recordType:"package_sale"})).toBe(false);
  });
  it("uses actual calendar display status for an elapsed visit without guessing payment",()=>{
    const entry={...calendar,visitId:null,status:"scheduled",payment:"Не указано"};
    const result=build("calendar",entry,{calendarEntries:[entry],visits:[],paymentRows:[]});
    expect(result.displayStatus).toBe("needs_closing");
    expect(hasUnknownVisitPayment(result.entry)).toBe(true);
    expect(hasUnknownVisitPayment({payment:"Карта"})).toBe(false);
  });
});
