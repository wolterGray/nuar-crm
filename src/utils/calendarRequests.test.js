import {describe, expect, it} from "vitest";
import {getCalendarPendingRequests,shouldConfirmRequestedSlot} from "./calendarRequests.js";

const date="2027-01-02";
const entry={id:1,status:"active",preferredDate:date,preferredTimeFrom:"10:00",preferredMaster:"Оксана",preferredService:"Массаж",clientName:"Test",payload:{source:"site-booking",durationMinutes:60}};
const masters=[{name:"Оксана"},{name:"Ольга"}];
describe("calendar preliminary requests",()=>{
  it("only projects open exact website requests, never creates a visit",()=>{
    const result=getCalendarPendingRequests([entry,{...entry,id:2,status:"booked"},{...entry,id:3,status:"deleted"},{...entry,id:4,payload:{durationMinutes:60}},{...entry,id:5,payload:{...entry.payload,linkedCalendarEntryId:"42"}}], date,masters,480,1320);
    expect(result.positioned).toMatchObject([{id:"request-1",kind:"pending-request",master:"Оксана",duration:60}]);
    expect(entry.status).toBe("active");
  });
  it("never guesses missing master or duration and exposes unplaced requests",()=>{
    const entries=[{...entry,preferredMaster:"Unknown"},{...entry,id:2,payload:{source:"site-booking"}},{...entry,id:3,preferredTimeFrom:"23:00"}];
    expect(getCalendarPendingRequests(entries,date,masters,480,1320)).toEqual({positioned:[],unplaced:entries});
  });
  it("confirms only the unchanged reviewed slot, not changed time or uncertain pair",()=>{
    const request={confirmWaitlistRequest:true,date,time:"10:00",duration:60,master:"Оксана",serviceId:3};
    const visit={...request,kind:"visit"};
    expect(shouldConfirmRequestedSlot(visit,request)).toBe(true);
    expect(shouldConfirmRequestedSlot({...visit,time:"11:00"},request)).toBe(false);
    expect(shouldConfirmRequestedSlot({...visit,secondaryMaster:"Ольга"},request)).toBe(false);
  });
});
