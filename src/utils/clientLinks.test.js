import {describe,expect,it} from "vitest";
import {matchesClientRecord} from "./clientLinks.js";
describe("client identity safeguards",()=>{
  const clients=[{id:1,name:"Demo"},{id:2,name:"Demo"}];
  it("honors explicit IDs even when names coincide",()=>{
    expect(matchesClientRecord({client:"Demo",clientId:2},clients,clients[0])).toBe(false);
    expect(matchesClientRecord({client:"Old name",clientId:1},clients,clients[0])).toBe(true);
  });
  it("never allocates legacy name-only assets to two profiles",()=>{
    expect(matchesClientRecord({client:"Demo"},clients,clients[0])).toBe(false);
    expect(matchesClientRecord({client:"Demo"},[clients[0]],clients[0])).toBe(true);
  });
});

describe("calendar form retains selected profile identity",()=>{
  it("uses explicit selection and existing identity, rather than a coinciding name",async()=>{
    const {buildCalendarEntryFromForm}=await import("./calendarEntryForm.js");
    const form=new FormData();
    for(const [key,value] of Object.entries({kind:"visit",client:"Demo",date:"2027-01-03",time:"10:00",duration:"60",serviceId:"1",amount:"200",payment:"Наличные",master:"Demo master"})) form.set(key,value);
    const profiles=[{id:1,name:"Demo"},{id:2,name:"Demo"}];
    const opts={clientPackages:[],clientProfiles:profiles,createLocalId:()=>11,getCalendarServiceColor:()=>"",serviceCatalog:[{id:1,name:"Massage"}]};
    form.set("clientId","2");
    expect(buildCalendarEntryFromForm(form,opts).clientId).toBe(2);
    form.delete("clientId");
    expect(buildCalendarEntryFromForm(form,{...opts,editingCalendarEntry:{id:99,clientId:2,client:"Demo",date:"2027-01-03",time:"10:00"}}).clientId).toBe(2);
    expect(buildCalendarEntryFromForm(form,opts).clientId).toBeUndefined();
  });
});
