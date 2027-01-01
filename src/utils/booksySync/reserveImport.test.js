import {describe,it,expect,vi} from "vitest";
import {parseCalendarReserveRows,parseBooksyTimeReservation,prepareBooksyReserve,persistBooksyReserve} from "./reserveImport.js";

const employees=[{id:7,name:"Оксана"},{id:8,name:"Ольга"}];
const now=new Date("2027-01-01T10:00:00");
const row={kind:"reserved",status:"new",appointment_date:"2027-01-02",staff_name:"Оксана",start_time:"19:00",end_time:"21:00"};
const options={employees,now};
describe("Booksy time reservation imports",()=>{
  it("parses explicit rows and rejects missing/inverted dates without inventing master or duration",()=>{
    const [good,bad,invalid]=parseCalendarReserveRows("2027-01-02;Оксана;19:00;21:00\n2027-01-02;Ольга;20:00;19:00\n2027-02-31;Ольга;19:00;21:00");
    expect(good).toMatchObject(row);
    expect(bad.error).toBeTruthy();
    expect(invalid.error).toBeTruthy();
  });
  it("recognizes explicitly marked time-reservation mail, never generic client reservations",()=>{
    const block=parseBooksyTimeReservation({subject:"Rezerwacja czasu",body_text:"2 stycznia 2027\n19:00 - 21:00\nPracownik: Оксана"},{employees});
    expect(block).toMatchObject({...row,duration_minutes:120});
    expect(parseBooksyTimeReservation({subject:"Anna: nowa rezerwacja",body_text:"Rezerwacja czasu"})).toBeNull();
    expect(parseBooksyTimeReservation({subject:"Anulowana rezerwacja czasu",body_text:"2 stycznia 2027\n19:00 - 21:00\nPracownik: Оксана"},{employees}).status).toBe("needs_review");
  });
  it("creates a real calendar block without a client, monetary amounts or commission",()=>{
    const result=prepareBooksyReserve(row,options);
    expect(result).toMatchObject({operation:"create",entry:{kind:"reserved",duration:120,endTime:"21:00",externalSource:"Booksy",master:"Оксана"}});
    expect(result.entry).not.toHaveProperty("clientId");
    expect(result.entry).not.toHaveProperty("amount");
    expect(result.entry).not.toHaveProperty("payment");
  });
  it("recognizes exact existing reserve and rejects overlaps instead of overwriting",()=>{
    const exact={id:31,kind:"reserved",date:"2027-01-02",master:"Оксана",time:"19:00",duration:60,endTime:"21:00"};
    expect(prepareBooksyReserve(row,{...options,calendarEntries:[exact]})).toEqual({operation:"link",entry:exact});
    expect(()=>prepareBooksyReserve(row,{...options,calendarEntries:[{...exact,kind:"visit",time:"20:00"}]})).toThrow("конфликт");
    expect(prepareBooksyReserve(row,{...options,calendarEntries:[{...exact,status:"cancelled"}]}).operation).toBe("create");
  });
  it("requires a real master and blocks historical or ambiguous change mail",()=>{
    expect(()=>prepareBooksyReserve({...row,staff_name:"Other"},options)).toThrow("мастера");
    expect(()=>prepareBooksyReserve({...row,appointment_date:"2026-12-30"},options)).toThrow("закончился");
    expect(()=>prepareBooksyReserve({...row,status:"needs_review"},options)).toThrow("вручную");
  });
  it("rechecks the persisted block; errors remain failures",async()=>{
    const saved={...prepareBooksyReserve(row,options).entry,id:31};
    const deps={readCalendar:vi.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([saved]),createCalendarEntry:vi.fn().mockResolvedValue({success:true,data:{id:31}})};
    await expect(persistBooksyReserve(row,options,deps)).resolves.toEqual({status:"saved",entry:saved});
    expect(deps.createCalendarEntry).toHaveBeenCalledWith(expect.objectContaining({kind:"reserved",duration:120}),undefined);
    deps.readCalendar.mockResolvedValue([]);
    deps.createCalendarEntry.mockRejectedValue(new Error("conflict"));
    await expect(persistBooksyReserve(row,options,deps)).rejects.toThrow("conflict");
  });
});
