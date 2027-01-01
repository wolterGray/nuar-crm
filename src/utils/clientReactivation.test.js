import {describe, it, expect} from "vitest";
import {getReactivationPriority, compareReactivationPriority, latestRecordedContact} from "./clientReactivation.js";
import {buildInactiveClients} from "./alertCenter.js";
import {buildDueInactiveFollowUps} from "./inactiveFollowUp.js";
const now = new Date(2027,0,1,12);
const base = {id:1,name:"Test",phone:"+48123456789",daysAbsent:42,visitsCount:3};
describe("Retention review",()=>{
  it("prioritizes available unused packages and repeat customers, before single guests or older visits",()=>{
    const rows=[{...base,id:6,phone:""},{...base,id:5,lastContactDays:1},{...base,id:4,daysAbsent:120},{...base,id:3,visitsCount:1},{...base,id:2},{...base,id:1,packagesLeft:2}];
    expect(rows.sort(compareReactivationPriority).map(c=>c.id)).toEqual([1,2,3,4,5,6]);
    expect(getReactivationPriority({...base,phone:"",telegram:"@valid_user"}).rank).toBe(1);
  });
  it("uses only exact IDs and recorded contacts; never a draft, failure, future timestamp or name guess",()=>{
    expect(latestRecordedContact([{clientId:1,createdAt:"2026-12-20T12:00:00"},{clientId:1,status:"draft",createdAt:"2026-12-31T12:00:00"},{clientId:2,createdAt:"2026-12-31T12:00:00"},{clientName:"Test",createdAt:"2026-12-31T12:00:00"},{clientId:1,createdAt:"2027-01-02T12:00:00"}],1,now)).toBe(12);
    expect(latestRecordedContact([],1,now)).toBeNull();
  });
  it("excludes already-booked and unresolved clients from alerts and both from eligible automation",()=>{
    const profiles=[base,{...base,id:2,name:"Two"},{...base,id:3,name:"Three"},{...base,id:4,name:"Four"}];
    const visits=profiles.map(c=>({id:c.id,clientId:c.id,date:"2026-10-01",time:"10:00"}));
    const calendarEntries=[
      {id:11,clientId:1,kind:"visit",date:"2027-01-05",time:"10:00",duration:60,status:"confirmed"},
      {id:12,clientId:2,kind:"visit",date:"2026-12-29",time:"10:00",duration:60,status:"scheduled"},
      {id:13,clientId:3,kind:"visit",date:"2026-12-29",time:"10:00",duration:60,status:"cancelled"},
    ];
    const options={calendarEntries,clientProfiles:profiles,visits,now,inactiveClientDays:30};
    expect(buildInactiveClients(options).map(c=>c.id)).toEqual([3,4]);
    const due=buildDueInactiveFollowUps({...options,appSettings:{inactiveFollowUpEnabled:true}});
    expect(due.filter(c=>c.status==="pending").map(c=>c.clientId)).toEqual([3,4]);
    expect(due.find(c=>c.clientId===1)).toMatchObject({status:"skipped",error:"upcoming_visit"});
    expect(due.find(c=>c.clientId===2)).toBeUndefined();
  });
});
