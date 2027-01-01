import {describe,expect,it} from "vitest";
import {buildQuickBookingSuggestions as suggest} from "./quickBookingSuggestions.js";
const master=(id,name,extra={})=>({id,name,shiftStart:"09:00",shiftEnd:"21:00",...extra});
const employees=[master(1,"Оксана"),master(2,"Ольга"),master(3,"Макс",{status:"Архив"})];
const service={id:1,name:"Massage",variants:[{duration:60,price:200}],assignedEmployeeIds:[1,2]};
const base={employees,services:[service],service,durationMinutes:60,date:"2027-01-02",time:"16:00",now:new Date("2027-01-01T10:00:00+01:00"),appSettings:{calendarSlotMinutes:15}};
describe("quick booking suggestions",()=>{
  it("uses only assigned real active staff and exact reserve end, without blocking a different master",()=>{
    const calendarEntries=[{id:1,kind:"reserved",date:"2027-01-02",time:"16:00",endTime:"19:00",duration:60,master:"Оксана"}];
    expect(suggest({...base,master:"Оксана",calendarEntries})[0]).toMatchObject({time:"19:00",master:"Оксана"});
    expect(suggest({...base,master:"Ольга",calendarEntries})[0]).toMatchObject({time:"16:00",master:"Ольга"});
    expect(suggest({...base,employees:[],calendarEntries})).toEqual([]);
    expect(suggest({...base,master:"Макс",calendarEntries})).toEqual([]);
  });
  it("honors current time in Warsaw, daily shifts, blocked dates and does not suggest past dates",()=>{
    const now=new Date("2027-01-02T18:14:30Z");
    expect(suggest({...base,now,master:"Оксана",time:"09:00"})[0]).toMatchObject({time:"19:15"});
    expect(suggest({...base,date:"2026-12-31"})).toEqual([]);
    const shifted=[master(1,"Оксана",{bookingBlockedDates:["2027-01-02"],dailyShifts:{0:{start:"12:00",end:"17:00"}}})];
    expect(suggest({...base,employees:shifted,time:"10:00"})[0]).toMatchObject({date:"2027-01-03",time:"12:00"});
  });
  it("checks explicitly assigned second master but does not require registered standby",()=>{
    const pair={...service,isParallel:true};
    const calendarEntries=[{id:5,kind:"visit",date:"2027-01-02",time:"16:00",duration:120,master:"Ольга"}];
    const args={...base,master:"Оксана",service:pair,calendarEntries};
    expect(suggest(args)).toEqual([]);
    expect(suggest({...args,secondaryMaster:"Ольга"})[0]).toMatchObject({time:"18:00"});
    expect(suggest({...args,secondaryMaster:"__standby__"})[0]).toMatchObject({time:"16:00"});
  });
  it("includes registered second participants, site reservations, buffers; ignores canceled entries and ordinary waitlist preferences",()=>{
    const buffered={...service,siteBookingBufferAfterEnabled:true,siteBookingBufferAfterMinutes:15};
    const calendarEntries=[{id:1,kind:"visit",date:"2027-01-02",time:"16:00",duration:60,master:"Ольга",secondaryMaster:"Оксана",serviceId:1},
      {id:2,kind:"visit",date:"2027-01-02",time:"19:00",duration:60,master:"Оксана",status:"cancelled"}];
    const request={id:3,status:"active",preferredDate:"2027-01-02",preferredTimeFrom:"18:00",preferredTimeTo:"19:00",preferredMaster:"Оксана",preferredService:"Massage",payload:{source:"site-booking",durationMinutes:60}};
    const args={...base,master:"Оксана",services:[buffered],service:buffered,calendarEntries,waitlistEntries:[request]};
    expect(suggest(args)[0]).toMatchObject({time:"19:15"});
    expect(suggest({...args,waitlistEntries:[{...request,payload:{}}]})[0]).toMatchObject({time:"17:15"});
  });
  it("keeps restricted staff scope and avoids invalid duration, ambiguous employee names or expired slot",()=>{
    expect(suggest({...base,onlyEmployeeId:2})[0]).toMatchObject({master:"Ольга"});
    expect(suggest({...base,onlyEmployeeId:2,master:"Оксана"})).toEqual([]);
    expect(suggest({...base,durationMinutes:90})).toEqual([]);
    expect(suggest({...base,employees:[master(1,"Оксана"),master(2,"Оксана")]})).toEqual([]);
    expect(suggest({...base,time:"24:00"})).toEqual([]);
  });
});
