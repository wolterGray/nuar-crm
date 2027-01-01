import {describe, expect, it} from "vitest";
import {matchesClientListFilters as matches} from "./clientListFilters.js";

const eligible = {autoStatus:"Давно", reactivationEligible: true, lastMasters:["Оксана"], visitsCount:3, isVip:true, hasNote:true, hasDebt:false, packagesCount:0, activeCertificates:[], daysAbsent:45};
const active = {...eligible, autoStatus:"Активный", reactivationEligible:false, lastMasters:["Максим"], isVip:false, hasNote:false, hasDebt:true, packagesCount:1, activeCertificates:[{id:1}], daysAbsent:3};
const newClient = {...active, autoStatus:"Новый", visitsCount:0, daysAbsent:null};

describe("Clients: one scope, status and segment",()=>{
  it("keeps all and retention separate, with last-master filtering only in retention",()=>{
    expect([eligible,active].filter(client=>matches(client))).toEqual([eligible,active]);
    expect([eligible,active].filter(client=>matches(client,{isReactivation:true,lastMasterFilter:"Оксана"}))).toEqual([eligible]);
    expect(matches(eligible,{isReactivation:true,lastMasterFilter:"Максим"})).toBe(false);
    expect(matches(active,{lastMasterFilter:"Оксана"})).toBe(true);
  });
  it("combines one status and one segment without a hidden quick filter",()=>{
    expect(matches(active,{statusFilter:"Активный",segmentFilter:"debt"})).toBe(true);
    expect(matches(active,{statusFilter:"Давно",segmentFilter:"debt"})).toBe(false);
    expect(matches(eligible,{isReactivation:true,segmentFilter:"vip"})).toBe(true);
    expect(matches(eligible,{isReactivation:true,segmentFilter:"note"})).toBe(true);
    expect(matches(eligible,{isReactivation:true,segmentFilter:"debt"})).toBe(false);
  });
  it("preserves package, certificate, inactivity and new-client filters",()=>{
    expect(matches(active,{segmentFilter:"packages"})).toBe(true);
    expect(matches(active,{segmentFilter:"certificates"})).toBe(true);
    expect(matches(eligible,{segmentFilter:"inactive_30"})).toBe(true);
    expect(matches(eligible,{segmentFilter:"inactive_90"})).toBe(false);
    expect(matches({...eligible,daysAbsent:91},{segmentFilter:"inactive_90"})).toBe(true);
    expect(matches(newClient,{segmentFilter:"new"})).toBe(true);
    expect(matches(newClient,{segmentFilter:"inactive_30"})).toBe(false);
  });
});
