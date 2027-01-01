import {describe,expect,it} from "vitest";
import {fillMissingAssetClientNames,normalizeFinancialAssets} from "./financialAssetHydration.js";

describe("financial display hydration",()=>{
  it("uses API names and package metadata without client roster or modifying amounts",()=>{
    const input={id:1,clientId:9,client:{name:"Anna"},clientName:"Anna Nowak",packageId:2,balance:123,remainingVisits:3,recordedEmployeePayout:"40"};
    const data=normalizeFinancialAssets({packages:[{id:2,name:"Six visits",service:"Relax"}],clientPackages:[input]});
    expect(data.clientPackages[0]).toEqual({...input,client:"Anna Nowak",clientName:"Anna Nowak",packageName:"Six visits",service:"Relax"});
    expect(input.client).toEqual({name:"Anna"});
  });
  it("fills late names by exact id, leaves established labels and ledger values untouched",()=>{
    const input=[{id:1,clientId:7,recipientId:8,amount:200,balance:50}];
    const clients=[{id:7,name:"A"},{id:8,name:"B"}];
    const result=fillMissingAssetClientNames(input,clients,{certificate:true});
    expect(result).toEqual([{...input[0],client:"A",clientName:"A",recipient:"B",recipientName:"B"}]);
    expect(fillMissingAssetClientNames(result,[{id:7,name:"New"}],{certificate:true})).toBe(result);
    expect(fillMissingAssetClientNames(input,[])).toBe(input);
  });
  it("avoids assigning a different client by name or array position",()=>{
    expect(normalizeFinancialAssets({clients:[{id:9,name:"Other"}],clientPackages:[{id:1,clientId:8,amount:1}]}).clientPackages[0].client).toBe("");
  });
});
