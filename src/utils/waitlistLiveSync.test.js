import {describe,it,expect} from "vitest";
import {appendMissingWaitlistClients,missingWaitlistClientIds,pendingRequestCount,reconcileWaitlistSnapshot} from "./waitlistLiveSync.js";

const entry=(id,status,minute,payload={})=>({id,status,updatedAt:`2026-12-31T12:${String(minute).padStart(2,"0")}:00Z`,payload});
describe("live pending requests",()=>{
  it("hydrates a client created by an online request without overwriting existing profiles",()=>{
    const pending=[{...entry(1,"active",0),clientId:15},{...entry(2,"active",0),clientId:16},{...entry(3,"closed",0),clientId:17}];
    const local={id:15,name:"Edited locally"};
    expect(missingWaitlistClientIds(pending,[local])).toEqual(["16"]);
    expect(appendMissingWaitlistClients([local],[{id:15,name:"Remote"}, {id:16,name:"New"}])).toEqual([local,{id:16,name:"New"}]);
  });
  it("counts actionable requests, not rejected, deleted or linked visits",()=>{
    expect(pendingRequestCount([entry(1,"active",0),entry(2,"offered",0),entry(3,"closed",0),entry(4,"active",0,{deletedAt:"now"}),entry(5,"active",0,{linkedCalendarEntryId:"1"})])).toBe(2);
  });
  it("includes new remote records and uses server records instead of old cache",()=>{
    const old=entry(1,"active",0);
    const server=entry(1,"closed",1);
    expect(reconcileWaitlistSnapshot([old,entry(9,"active",0)],[server,entry(2,"active",1)],[old,entry(9,"active",0)]).map(item=>item.id)).toEqual([1,2]);
    expect(reconcileWaitlistSnapshot([old],[server],[old])[0].status).toBe("closed");
  });
  it("keeps a confirmation and a new local request completed during the fetch",()=>{
    const old=entry(1,"active",0);
    const confirmed=entry(1,"booked",2,{linkedCalendarEntryId:"9"});
    const created=entry(2,"active",2);
    expect(reconcileWaitlistSnapshot([confirmed,created],[old],[old])).toEqual([confirmed,created]);
  });
});
