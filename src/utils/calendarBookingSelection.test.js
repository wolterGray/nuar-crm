import {describe,it,expect} from "vitest";
import {getLegacyPackageDuration,getBookingDurationOptions,chooseBookingDuration,bookingInitialMaster,bookingInitialPayment,getEligibleBookingMasters,findBookingService,storedBookingServiceValue,SAVED_BOOKING_SERVICE} from "./calendarBookingSelection.js";
import {buildCalendarEntryFromForm} from "./calendarEntryForm.js";

const staff=[{id:1,name:"Алекс"},{id:2,name:"Оксана"},{id:3,name:"Ирина"}];
const services=[{id:5,name:"Массаж",assignedEmployeeIds:[1,2],variants:[{duration:90,price:200},{duration:120,price:300},{duration:90,price:200},{duration:0,price:0}]}];
const options={clientPackages:[],clientProfiles:[{id:6,name:"Клиент"}],createLocalId:()=>99,getCalendarServiceColor:()=>"#000000",serviceCatalog:services};
const form=(data)=>{const f=new FormData();for(const [k,v] of Object.entries(data))f.set(k,String(v));return f;};
const base={kind:"visit",date:"2027-01-03",time:"12:00",duration:90,master:"Оксана",client:"Клиент",clientId:6,serviceId:5,amount:200,payment:"Не указано"};
describe("booking selection and historical edits",()=>{
  it("only offers catalogue variants and keeps valid preferred duration",()=>{
    expect(getBookingDurationOptions(services[0])).toEqual([90,120]);
    expect(chooseBookingDuration(services[0],60)).toBe(90);
    expect(chooseBookingDuration(services[0],120)).toBe(120);
    expect(getBookingDurationOptions(null)).toEqual([]);
  });
  it("defaults master only for one eligible person, respects explicit slots",()=>{
    expect(bookingInitialMaster(staff,null)).toBe("");
    expect(bookingInitialMaster(staff,services[0])).toBe("");
    expect(bookingInitialMaster(staff,{assignedEmployeeIds:[2]})).toBe("Оксана");
    expect(bookingInitialMaster(staff,services[0],"Ирина")).toBe("Ирина");
    expect(getEligibleBookingMasters(staff,services[0]).map(x=>x.name)).toEqual(["Алекс","Оксана"]);
  });
  it("new scheduled booking unknown payment has no paid amount; deliberate override and existing method retain",()=>{
    expect(bookingInitialPayment(null,undefined)).toBe("Не указано");
    expect(bookingInitialPayment(null,"Сертификат")).toBe("Сертификат");
    expect(bookingInitialPayment({payment:"Карта"},undefined)).toBe("Карта");
    expect(buildCalendarEntryFromForm(form(base),options)).toMatchObject({status:"scheduled",payment:"Не указано",paidAmount:"",amount:200});
  });
  it("retains website quote when serialized, without recalculating from catalogue",()=>{
    expect(buildCalendarEntryFromForm(form({...base,amount:275,bookingChannel:"Сайт"}),{...options,lockedWaitlistClientId:6})).toMatchObject({clientId:6,amount:275,payment:"Не указано",bookingChannel:"Сайт"});
  });
  it("preserves historical missing service, pair snapshot, split and discount on payment-only edit",()=>{
    const historical={...base,id:8,status:"completed",date:"2026-12-01",serviceId:19,service:"Старый парный массаж",duration:75,secondaryMaster:"Алекс",parallelParticipants:2,parallelEmployees:[{name:"Оксана",shareAmount:180},{name:"Алекс",shareAmount:160}],comboItems:[{id:9}],amount:500,payment:"Наличные + карта",cashAmount:100,cardAmount:350,paidAmount:450,discount:10};
    expect(findBookingService(services,19,historical)).toMatchObject({historical:true,name:historical.service,variants:[{duration:75,price:500}]});
    expect(buildCalendarEntryFromForm(form(historical),{...options,editingCalendarEntry:historical})).toMatchObject({id:8,status:"completed",serviceId:19,service:historical.service,duration:75,parallelEmployees:historical.parallelEmployees,comboItems:historical.comboItems,cashAmount:100,cardAmount:350,paidAmount:450,amount:500,discount:10});
  });
  it("historical record without an ID uses temporary select value, never persisting it",()=>{
    const historical={...base,id:9,status:"completed",service:"Старая услуга",serviceId:"",paidAmount:100,payment:"Карта"};
    expect(storedBookingServiceValue(historical)).toBe(SAVED_BOOKING_SERVICE);
    const result=buildCalendarEntryFromForm(form({...historical,serviceId:SAVED_BOOKING_SERVICE}),{...options,editingCalendarEntry:historical});
    expect(result).toMatchObject({serviceId:"",service:"Старая услуга",paidAmount:100,payment:"Карта"});
  });
  it("records explicit certificate reference and doesn't invent actual payment",()=>{
    const result=buildCalendarEntryFromForm(form({...base,payment:"Сертификат",certificateUsageId:42}),{...options,certificates:[{id:42,code:"AB",remainingBalance:200}]});
    expect(result).toMatchObject({certificateUsageId:"42",certificateCode:"AB",payment:"Сертификат",paidAmount:""});
  });
});
it("stores only the registered primary and separate standby compensation",()=>{
  const pair={id:10,name:"Masaż dla dwojga",isParallel:true,parallelParticipants:2,variants:[{duration:90,price:650}]};
  const data={...base,serviceId:10,secondaryMaster:"__standby__",standbyCompensation:"125,50"};
  const result=buildCalendarEntryFromForm(form(data),{...options,serviceCatalog:[pair]});
  expect(result).toMatchObject({secondaryMaster:"",secondMasterMode:"standby",standbyCompensation:125.5,parallelParticipants:2,parallelEmployees:[{name:"Оксана"}]});
  expect(result.parallelEmployees).toHaveLength(1);
});
it("restricted standby edit omits hidden compensation instead of clearing it",()=>{
  const pair={id:10,name:"Masaż dla dwojga",isParallel:true,parallelParticipants:2,variants:[{duration:90,price:650}]};
  const data={...base,serviceId:10,secondaryMaster:"__standby__"};
  const result=buildCalendarEntryFromForm(form(data),{...options,serviceCatalog:[pair]});
  expect(result.secondMasterMode).toBe("standby");
  expect(result).not.toHaveProperty("standbyCompensation");
});

describe("redeeming a previously sold 75-minute package",()=>{
 const client={id:6,name:"Example client"};
 const packageItem={id:41,clientId:6,client:client.name,packageName:"5 + 1 релакс 75мин",service:"Masaż relaksacyjny całego ciała (Master)",remainingVisits:1,totalVisits:6,status:"Активен",purchaseDate:"01.12.2026"};
 const service={id:5,name:"Masaż relaksacyjny całego ciała",variants:[{duration:60,price:200},{duration:90,price:280},{duration:120,price:340}]};
 const history=[{kind:"visit",status:"completed",clientId:6,packageUsageId:41,serviceId:5,duration:75}];
 const input={service,packageItem,client,clients:[client],history,date:"2027-01-06"};
 it("honours the purchased duration on a linked service despite the newer catalogue",()=>{
   expect(getLegacyPackageDuration(input)).toBe(75);
   expect(getBookingDurationOptions(service)).toEqual([60,90,120]);
   expect(getLegacyPackageDuration({...input,history:[],packageItem:{...packageItem,service:service.name}})).toBe(75);
 });
 it("does not grant legacy duration to unrelated, expired/exhausted or conflicting packages",()=>{
   expect(getLegacyPackageDuration({...input,packageItem:{...packageItem,clientId:7}})).toBeNull();
   expect(getLegacyPackageDuration({...input,packageItem:{...packageItem,remainingVisits:0}})).toBeNull();
   expect(getLegacyPackageDuration({...input,packageItem:{...packageItem,expiryDate:"31.12.2026"}})).toBeNull();
   expect(getLegacyPackageDuration({...input,packageItem:{...packageItem,packageName:"5+1 75мин / 90мин"}})).toBeNull();
   expect(getLegacyPackageDuration({...input,history:[],service:{...service,id:9,name:"Masaż sportowy"}})).toBeNull();
   expect(getLegacyPackageDuration({...input,history:[{...history[0],packageUsageId:42}]})).toBeNull();
   expect(getLegacyPackageDuration({...input,packageItem:null})).toBeNull();
 });
 it("serializes the exact 75 minutes with the real package and zero additional payment",()=>{
   const result=buildCalendarEntryFromForm(form({...base,client:client.name,date:"2027-01-06",time:"10:00",duration:75,amount:"",payment:"Пакет",paidAmount:0,packageUsageId:41}),{...options,clientProfiles:[client],clientPackages:[packageItem],serviceCatalog:[service]});
   expect(result).toMatchObject({clientId:6,serviceId:5,duration:75,time:"10:00",packageUsageId:41,packageSessionsUsed:1,payment:"Пакет",paidAmount:0});
 });
});
