import {describe,it,expect} from "vitest";
import {resolveCalendarTarget,calendarTargetFromAlert,appointmentCalendarTarget} from "./calendarDeepLink.js";
const dates={old:"2026-12-30",current:"2027-01-03"};
const entries=[{id:7,visitId:8,date:dates.old},{id:18,visitId:7,date:dates.current,master:"B"}];
describe("exact calendar links",()=>{
  it("does not mistake journal id for a calendar entry id, and uses actual moved date",()=>{
    const link=calendarTargetFromAlert({entityId:7,page:"calendar",meta:{serverEvent:{entityType:"visit",entityId:7,payload:{date:dates.old}}}});
    expect(link.entityId).toBeNull();
    expect(resolveCalendarTarget(link,entries)).toMatchObject({kind:"entry",entry:{id:18},date:dates.current});
  });
  it("matches an explicit journal back-reference instead of an unrelated row",()=>{
    expect(resolveCalendarTarget({type:"calendar",visitId:7},entries,[{id:7,calendarEntryId:18}])).toMatchObject({entry:{id:18}});
  });
  it("does not guess between duplicate legacy journal links",()=>{
    expect(resolveCalendarTarget({type:"calendar",visitId:7},[...entries,{id:20,visitId:7,date:dates.old}])).toMatchObject({kind:"unavailable"});
  });
  it("preserves date when deleted or invisible",()=>{
    expect(resolveCalendarTarget({type:"calendar",entityId:22,date:dates.old},entries)).toEqual({kind:"unavailable",date:dates.old});
    expect(calendarTargetFromAlert({entityId:7,meta:{serverEvent:{entityType:"calendar_entry",payload:{deleted:true,date:dates.old}}}})).toMatchObject({entityId:null,date:dates.old});
  });
  it("uses request ID rather than calendar entry ID and resolves current request date",()=>{
    const target=calendarTargetFromAlert({type:"site_booking",entityId:7,meta:{serverEvent:{type:"site_booking_request",payload:{waitlistEntryId:21,preferredDate:dates.old}}}});
    expect(resolveCalendarTarget(target,entries,[],[{id:21,status:"active",preferredDate:dates.current}])).toMatchObject({kind:"request",request:{id:21},date:dates.current});
    expect(resolveCalendarTarget(target,entries,[],[{id:21,status:"booked",preferredDate:dates.current}])).toMatchObject({kind:"request-unavailable"});
  });
  it("only exposes explicit history IDs",()=>{
    expect(appointmentCalendarTarget({id:"calendar-7",inputDate:dates.old})).toBeNull();
    expect(appointmentCalendarTarget({calendarEntryId:18,visitId:7,inputDate:dates.old})).toEqual({type:"calendar",entityId:18,visitId:7,date:dates.old});
  });
});
