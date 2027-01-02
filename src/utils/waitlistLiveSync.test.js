import {describe,it,expect,vi} from "vitest";
import {appendNewlyBookedCalendarEntries,newlyBookedCalendarEntryIds,appendMissingWaitlistClients,missingWaitlistClientIds,pendingRequestCount,reconcileWaitlistSnapshot,resolveWaitlistBookingClient} from "./waitlistLiveSync.js";

const entry=(id,status,minute,payload={})=>({id,status,updatedAt:`2026-12-31T12:${String(minute).padStart(2,"0")}:00Z`,payload});
describe("live pending requests",()=>{
  it("hydrates only newly booked linked visits and preserves local calendar edits",()=>{
    const active=entry(1,"active",0),old=entry(2,"booked",0,{linkedCalendarEntryId:"8"});
    const ids=newlyBookedCalendarEntryIds([active,old,entry(3,"active",0)],[entry(1,"booked",1,{linkedCalendarEntryId:"9"}),old,entry(3,"closed",1,{rejectedAt:"now"})]);
    expect(ids).toEqual(["9"]);
    const current=[{id:8,amount:123}];
    expect(appendNewlyBookedCalendarEntries(current,[{id:8,amount:500},{id:9,amount:200},{id:10}],ids)).toEqual([...current,{id:9,amount:200}]);
    expect(appendNewlyBookedCalendarEntries([{id:9,amount:250}],[{id:9,amount:200}],ids)).toEqual([{id:9,amount:250}]);
  });
  it("loads the exact client if an online request arrives before client hydration",async()=>{
    const request={...entry(1,"active",0),clientId:15,clientName:"Anna"};
    const fetch=vi.fn().mockResolvedValue({data:{id:15,name:"Anna"}});
    expect(await resolveWaitlistBookingClient(request,[{id:16,name:"Anna"}],fetch)).toEqual({id:15,name:"Anna"});
    expect(fetch).toHaveBeenCalledWith("15");
    fetch.mockResolvedValue({data:{id:16,name:"Anna"}});
    expect(await resolveWaitlistBookingClient(request,[],fetch)).toBeNull();
  });
  it("uses an already loaded authoritative client without network access",async()=>{
    const fetch=vi.fn();
    const client={id:15,name:"Anna"};
    expect(await resolveWaitlistBookingClient({...entry(1,"active",0),clientId:15},[client],fetch)).toBe(client);
    expect(fetch).not.toHaveBeenCalled();
  });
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
