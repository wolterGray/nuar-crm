import {describe,it,expect} from "vitest";
import {appointmentBelongsToClient,canPrepareAppointmentMessage,getQuickMessageAppointments,getQuickMessagePhone,quickMessageLanguage,quickStudioAddress,quickMessageContext,resolveQuickMessageName} from "./quickClientMessages.js";

const now = new Date("2026-12-31T20:00:00Z");
const client = {id: 1,name:"Anna Kowalska",phone:"+48 123 456 789",messageLanguage:"Польский"};
const other = {id:2,name:"Anna Kowalska"};
const appointment = {id:12,kind:"visit",clientId:1,client:"outdated name",date:"2027-01-01",time:"14:00",service:"Masaż relaksacyjny",status:"confirmed"};
const options = {client,appointment,now};

describe("quick client message context",()=>{
  it("uses the current profile name and optional explicit greeting, not calendar's outdated label",()=>{
    expect(resolveQuickMessageName(client)).toBe("Anna");
    expect(resolveQuickMessageName({...client,messageName:"Ania"})).toBe("Ania");
    expect(resolveQuickMessageName({name:"Гость 1 (имя ожидаем)"})).toBe("");
    expect(quickMessageContext({language:"pl",...options}).greeting).toBe("Dzień dobry, Anna!");
    expect(quickMessageContext({language:"pl",...options,messageName:""}).greeting).toBe("Dzień dobry!");
  });
  it("uses tomorrow only when appropriate in Warsaw incl December/YEAR rollover",()=>{
    expect(quickMessageContext({language:"ru",...options}).appointment_day).toBe("завтра");
    expect(quickMessageContext({language:"ru",...options,appointment:{...appointment,date:"2027-01-02"}}).appointment_day).toBe("02.01.2027");
    expect(quickMessageContext({language:"ru",...options,now:new Date("2026-12-31T23:30:00Z")}).appointment_day).toBe("сегодня");
  });
  it("never prepares upcoming appointment reminders for canceled, restricted, elapsed, preliminary request or reserve",()=>{
    for(const patch of [{status:"cancelled"},{status:"completed"},{status:"no_show"},{status:"request"},{restricted:true},{kind:"reserved"},{date:"2026-12-31",time:"12:00"},{time:"wrong"}]){
      expect(canPrepareAppointmentMessage({...appointment,...patch},now)).toBe(false);
    }
  });
  it("selects only the correct linked client and nearest upcoming valid appointment",()=>{
    expect(appointmentBelongsToClient({...appointment,clientId:2,client:client.name},client,[client,other])).toBe(false);
    expect(appointmentBelongsToClient({...appointment,clientId:undefined,client:client.name},client,[client,other])).toBe(false);
    expect(appointmentBelongsToClient({...appointment,clientId:undefined,client:client.name},client,[client])).toBe(true);
    expect(getQuickMessageAppointments(client,[{...appointment,id:13,date:"2027-01-02"},{...appointment,id:99,status:"cancelled"},appointment], [client,other],now).map(x=>x.id)).toEqual([12,13]);
  });
  it("resolves selected language and phone safely; fixes only obsolete default address",()=>{
    expect(quickMessageLanguage({...client,messageLanguage:"Английский"})).toBe("en");
    expect(getQuickMessagePhone(client)).toBe("+48123456789");
    expect(getQuickMessagePhone({phone:"123"})).toBe("");
    expect(quickStudioAddress({studioAddress:"Warszawa, ul. Złota 44"})).toBe("ul. Świętojerska 5/7, Warszawa");
    expect(quickStudioAddress({studioAddress:"Different studio address"})).toBe("Different studio address");
  });
});
