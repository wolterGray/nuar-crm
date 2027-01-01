import {describe,it,expect,vi} from "vitest";
import {booksyClientIdentity} from "./identity.js";
import {applyBooksySyncDecision} from "./applyDecision.js";
import {matchExtractedEventToCalendar} from "./matching.js";
import {persistBooksyDecision} from "./persistDecision.js";
import {isBooksySender} from "./clientSync.js";

const now = new Date("2027-01-01T10:00:00");
const client = {id:11,name:"Anna Testowa",phone:"500100200",email:"anna@example.com"};
const other = {id:12,name:"Beata Testowa",phone:"+48 600 200 300"};
const service = {id:21,name:"Relax",variants:[{duration:60,price:200}]};
const employee = {id:1,name:"Master"};
const msg = {gmail_message_id:"message-1",client_name:client.name,client_phone:"+48 500 100 200",
  client_email:client.email,appointment_date:"2027-01-05",start_time:"11:00",end_time:"12:00",
  duration_minutes:60,staff_name:employee.name,service_name:service.name,price:200,
  confidence_score:100,missing_fields:[],status:"new",received_at:"2027-01-01T08:00:00Z",services:[service]};
const visit = {id:31,kind:"visit",client:client.name,clientId:client.id,date:msg.appointment_date,time:msg.start_time,
  duration:60,master:employee.name,service:service.name,serviceId:service.id,amount:200,status:"scheduled",updatedAt:"2027-01-01T08:00:00Z"};
const opts = {now,commissionType:"Без комиссии",employees:[employee],clientProfiles:[client,other],calendarEntries:[visit],getCalendarServiceColor:()=>"#111",
  reviewedUpdatedAt:visit.updatedAt,linkedCalendarEntryId:visit.id};
const decision = (event, action, options={}) => applyBooksySyncDecision(event,{...opts,action,...options});

describe("Booksy review safety",()=>{
  it("only imports booking candidates from an actual Booksy sender address",()=>{
    expect(isBooksySender("Booksy <noreply@booksy.com>")).toBe(true);
    expect(isBooksySender("Booksy <noreply@notify.booksy.com>")).toBe(true);
    expect(isBooksySender("Booksy <noreply@booksy.com.other.example>")).toBe(false);
    expect(isBooksySender("Booksy <sender@example.com>")).toBe(false);
  });
  it("uses normalized Polish contacts, not the first matching name",()=>{
    expect(booksyClientIdentity(msg,[client,other]).client).toEqual(client);
    expect(booksyClientIdentity(msg,[client,{...client,id:55,phone:"500100200"}]).ambiguous).toBe(true);
    expect(booksyClientIdentity({...msg,client_phone:other.phone},[client,other]).client).toBeNull();
    expect(booksyClientIdentity({...msg,client_phone:"",client_email:""},[client]).ambiguous).toBe(true);
  });
  it("never recommends a different guest even with an otherwise exact slot score",()=>{
    const replacement = {...visit,client:other.name,clientId:other.id};
    const cancelled = {...msg,status:"cancelled"};
    const matched = matchExtractedEventToCalendar(cancelled,[replacement],[client,other]);
    expect(matched.bestMatch.match_score).toBeGreaterThanOrEqual(60);
    expect(matched.recommendedMatch).toBeNull();
    expect(matched.reviewKind).toBe("needs_review");
    expect(decision(cancelled,"cancel",{calendarEntries:[replacement]}).applied).toBe(false);
  });
  it("recommends exactly one verified active appointment and rejects ties",()=>{
    const cancelled = {...msg,status:"cancelled"};
    expect(matchExtractedEventToCalendar(cancelled,[visit],[client]).recommendedMatch.calendar_entry_id).toBe(visit.id);
    expect(matchExtractedEventToCalendar(cancelled,[visit,{...visit,id:32}],[client]).recommendedMatch).toBeNull();
    expect(matchExtractedEventToCalendar({...msg,status:"changed"},[visit],[client]).recommendedMatch).toBeNull();
  });
  it("keeps vanished, stale and wrong-slot cancellations unresolved",()=>{
    const cancelled = {...msg,status:"cancelled"};
    expect(decision(cancelled,"cancel",{calendarEntries:[]}).log.details.reason).toBe("entry_not_found");
    expect(decision(cancelled,"cancel",{reviewedUpdatedAt:"older"}).log.details.reason).toBe("stale_target");
    expect(decision({...cancelled,start_time:"10:00"},"cancel").log.details.reason).toBe("cancel_slot_mismatch");
    expect(decision(cancelled,"cancel").entry).toMatchObject({status:"cancelled",expectedUpdatedAt:visit.updatedAt,externalMessageId:msg.gmail_message_id});
  });
  it("does not create visits from cancellation or change messages, missing duration, or unknown service",()=>{
    const noTarget = {calendarEntries:[],linkedCalendarEntryId:null};
    for (const patch of [{status:"cancelled"},{status:"changed"},{end_time:null},{price:null},{service_name:"Unknown"}]) {
      expect(decision({...msg,...patch},"create",noTarget).applied).toBe(false);
    }
    expect(decision(msg,"create",noTarget).entry).toMatchObject({clientId:client.id,payment:"Не указано",amount:200});
    expect(decision(msg,"create",{...noTarget,commissionType:""}).log.details.reason).toBe("commission_unknown");
    expect(decision(msg,"create",{...noTarget,commissionType:"Booksy 45%"}).entry).toMatchObject({commissionType:"Booksy 45%",bookingChannel:"Booksy Boost",payment:"Не указано"});
  });
  it("does not change financially linked, elapsed, paid, parallel or closed entries",()=>{
    for (const patch of [{status:"completed"},{visitId:9},{pendingEmployeeEarnings:[{id:2,payoutId:1}]},{paidAmount:200},
      {certificateUsageId:5},{secondaryMaster:"Second"},{date:"2026-12-30"}]) {
      expect(decision({...msg,status:"cancelled"},"cancel",{calendarEntries:[{...visit,...patch}]}).applied).toBe(false);
    }
  });
  it("never undoes a newer decision; same message replay is not a write",()=>{
    const changed = {...msg,status:"changed",start_time:"12:00",end_time:"13:00"};
    const newer = {...visit,externalMessageReceivedAt:"2027-01-01T09:00:00Z"};
    expect(decision(changed,"update",{calendarEntries:[newer]}).log.details.reason).toBe("older_message");
    expect(decision(changed,"update",{calendarEntries:[{...newer,externalSource:"Booksy",externalMessageIds:[msg.gmail_message_id]}]}).operation).toBe("replay");
    expect(decision(msg,"create",{calendarEntries:[{...newer,time:"14:00"}],linkedCalendarEntryId:null}).log.details.reason).toBe("older_message");
  });
  it("rejects manual linking to a different date or identity, including missing targets",()=>{
    expect(decision(msg,"link").operation).toBe("link");
    expect(decision({...msg,start_time:"10:00"},"link").applied).toBe(false);
    expect(decision({...msg,service_name:"Other service"},"link").applied).toBe(false);
    expect(decision(msg,"link",{calendarEntries:[]}).applied).toBe(false);
  });
  it("uses a reviewed version, existing financial terms and a newer message on reschedule",()=>{
    const changed = {...msg,status:"changed",start_time:"12:00",end_time:"13:00",received_at:"2027-01-01T09:00:00Z"};
    expect(decision(changed,"update",{calendarEntries:[{...visit,commissionType:"Boost",note:"Keep me"}]}).entry)
      .toMatchObject({time:"12:00",clientId:client.id,expectedUpdatedAt:visit.updatedAt,commissionType:"Boost",note:"Keep me"});
  });
});

describe("durable Booksy decision",()=>{
  const base = {clientProfiles:[client],calendarEntries:[]};
  const makeApi = () => ({
    readSnapshot:vi.fn().mockResolvedValue(base),
    createClient:vi.fn(),
    createCalendarEntry:vi.fn(),
    updateCalendarEntry:vi.fn(),
  });
  const createOpts = {...opts,linkedCalendarEntryId:null,action:"create"};
  it("rejects unsuccessful writes instead of claiming applied",async()=>{
    const api=makeApi();api.createCalendarEntry.mockRejectedValue(new Error("offline"));
    await expect(persistBooksyDecision(msg,createOpts,api)).rejects.toThrow("offline");
    expect(api.createCalendarEntry).toHaveBeenCalledWith(expect.objectContaining({clientId:11}),{idempotencyKey:"booksy-calendar:message-1"});
  });
  it("rejects a vanished cancellation without a calendar write",async()=>{
    const api=makeApi();
    await expect(persistBooksyDecision({...msg,status:"cancelled"},{...opts,action:"cancel"},api)).rejects.toThrow("не найдена");
    expect(api.updateCalendarEntry).not.toHaveBeenCalled();
  });
  it("reuses a saved client when calendar creation failed, with stable mutation IDs",async()=>{
    const api=makeApi();const empty={clientProfiles:[],calendarEntries:[]};
    api.readSnapshot.mockResolvedValueOnce(empty);
    api.createClient.mockResolvedValue({success:true,data:client});
    api.createCalendarEntry.mockRejectedValueOnce(new Error("conflict"));
    await expect(persistBooksyDecision(msg,createOpts,api)).rejects.toThrow("conflict");
    const saved={...visit,externalSource:"Booksy",externalMessageId:msg.gmail_message_id};
    api.readSnapshot.mockResolvedValueOnce(base).mockResolvedValueOnce({...base,calendarEntries:[saved]});
    api.createCalendarEntry.mockResolvedValue({success:true,data:{id:visit.id}});
    await expect(persistBooksyDecision(msg,createOpts,api)).resolves.toEqual({status:"saved",entry:saved});
    expect(api.createClient).toHaveBeenCalledTimes(1);
    expect(api.createClient).toHaveBeenCalledWith(expect.objectContaining({name:client.name}),{idempotencyKey:"booksy-client:message-1"});
    expect(api.createCalendarEntry.mock.calls[0][1]).toEqual(api.createCalendarEntry.mock.calls[1][1]);
  });
  it("only succeeds after re-reading the confirmed saved entry",async()=>{
    const api=makeApi();const saved={...visit,externalSource:"Booksy",externalMessageId:msg.gmail_message_id};
    api.createCalendarEntry.mockResolvedValue({success:true,data:{id:31}});
    api.readSnapshot.mockResolvedValueOnce(base).mockResolvedValueOnce({...base,calendarEntries:[saved]});
    await expect(persistBooksyDecision(msg,createOpts,api)).resolves.toEqual({status:"saved",entry:saved});
    expect(api.readSnapshot).toHaveBeenCalledTimes(2);
  });
  it("never performs a second write on replay even after a later move",async()=>{
    const api=makeApi();const saved={...visit,time:"14:00",externalSource:"Booksy",externalMessageIds:[msg.gmail_message_id]};
    api.readSnapshot.mockResolvedValue({...base,calendarEntries:[saved]});
    await expect(persistBooksyDecision(msg,createOpts,api)).resolves.toEqual({status:"replay",entry:saved});
    expect(api.createCalendarEntry).not.toHaveBeenCalled();
  });
  it("never writes once the active session changes",async()=>{
    const api=makeApi();const current=vi.fn().mockReturnValueOnce(true).mockReturnValue(false);
    await expect(persistBooksyDecision(msg,{...createOpts,isCurrent:current},api)).rejects.toThrow("Сеанс изменился");
    expect(api.createCalendarEntry).not.toHaveBeenCalled();
  });
  it("ignores explicitly without calling the CRM APIs",async()=>{
    const api=makeApi();
    await expect(persistBooksyDecision(msg,{action:"ignore"},api)).resolves.toEqual({status:"ignored"});
    expect(api.readSnapshot).not.toHaveBeenCalled();
  });
});
