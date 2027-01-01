import {describe,it,expect} from "vitest";
import {manualTemplateList,templateMutationData,renderManualTemplate,hasUnresolvedTemplateTokens,invalidTemplateVariables,emptyManualTemplate} from "./manualMessageTemplates.js";
const client={id:1,name:"Anna Kowalska"};
const appointment={id:12,kind:"visit",clientId:1,date:"2027-01-01",time:"14:00",status:"confirmed",service:"Masaż relaksacyjny"};
const now=new Date("2026-12-31T20:00:00Z");
const record={id:7,updatedAt:"2026-12-31T20:00:00Z",name:"Custom reminder",purpose:"general",channel:"SMS",language:"Польский",body:"{greeting} {appointment_day} {time} {address}",payload:{pinned:true,scope:"upcoming",order:2,translations:{pl:"{greeting} {appointment_day} {time} {address}",ru:"{greeting} {appointment_day} в {time} по адресу {address}"},starterKey:"seed-one"}};

describe("database-backed manual templates",()=>{
 it("uses persisted records only, never recreates deleted defaults or uses virtual/automated records",()=>{
   expect(manualTemplateList([])).toEqual([]);
   expect(manualTemplateList([record,{...record,id:"nuar-foo"},{...record,id:8,purpose:"sms-reminder-24h"}]).map(v=>v.id)).toEqual([7]);
 });
 it("supports saved edits, new arbitrary names/translations, pin and archive metadata without new deploys",()=>{
   const saved=manualTemplateList([record])[0];
   const changed=templateMutationData({...saved,name:"Мой новый подход",translations:{ru:"{greeting} другой текст"},pinned:false});
   expect(changed).toMatchObject({name:"Мой новый подход",pinned:false,purpose:"general",language:"Русский",body:"{greeting} другой текст",updatedAt:record.updatedAt,starterKey:"seed-one"});
   expect(changed).not.toHaveProperty("payload");
   expect(templateMutationData({...emptyManualTemplate(),name:"Brand new",translations:{en:"Hi {name}"}})).toMatchObject({name:"Brand new",language:"Английский",body:"Hi {name}"});
 });
 it("renders real visit date, name, address, and language, not a hardcoded body",()=>{
   const template=manualTemplateList([record])[0];
   const ru=renderManualTemplate({template,language:"ru",client,appointment,now});
   expect(ru.text).toBe("Здравствуйте, Anna! завтра в 14:00 по адресу ul. Świętojerska 5/7, Warszawa");
   expect(ru.missing).toEqual([]);
   expect(renderManualTemplate({template,language:"en",client,appointment,now}).reason).toContain("Нет текста");
 });
 it("blocks future-only templates for closed/cancelled visits and unresolved variables",()=>{
   const template=manualTemplateList([record])[0];
   expect(renderManualTemplate({template,language:"pl",client,appointment:{...appointment,status:"cancelled"},now}).text).toBe("");
   const missing=renderManualTemplate({template:{...template,scope:"any",translations:{pl:"{service_name} {unknown}"}},language:"pl",client,now});
   expect(missing.missing).toEqual(["service_name","unknown"]);
   expect(hasUnresolvedTemplateTokens(missing.text)).toBe(true);
   expect(invalidTemplateVariables({pl:"{date} {unknown}",ru:"{greeting} {unknown}"})).toEqual(["unknown"]);
 });
 it("keeps the existing legacy single-language body without inventing translations",()=>{
   const [template]=manualTemplateList([{id:2,name:"Old",purpose:"general",language:"Русский",body:"Привет {name}"}]);
   expect(template.translations.ru).toBe("Привет {name}");
   expect(template.translations.pl).toBe("");
 });
});
