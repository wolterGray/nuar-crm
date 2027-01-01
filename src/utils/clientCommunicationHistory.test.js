import {expect,it} from "vitest";
import {getClientCommunicationHistory} from "./clientCommunicationHistory.js";
const clients=[{id:1,name:"Guest"},{id:2,name:"Guest"},{id:3,name:"Unique"}];
it("keeps exact identity even for clients with the same name",()=>{
  const data=[{id:"a",clientId:1,clientName:"Guest"},{id:"b",clientId:2,clientName:"Guest"},
    {id:"c",clientName:"Guest"},{id:"d",payload:{clientId:1},clientName:"Guest"},
    {id:"e",clientId:1,payload:{clientId:2},clientName:"Guest"}];
  expect(getClientCommunicationHistory(data,clients,1).map(entry=>entry.id)).toEqual(["a","d"]);
});
it("links a legacy name only when unique and excludes missing identity",()=>{
  const data=[{id:"a",clientName:"Unique"},{id:"b",clientName:"Guest"},{id:"c",clientId:4,clientName:"Unique"},{}];
  expect(getClientCommunicationHistory(data,clients,3).map(entry=>entry.id)).toEqual(["a"]);
});
