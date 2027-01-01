import {createCalendarEntry,fetchVisitState} from "../../api/visits.js";
import {fetchEmployees} from "../../api/employees.js";
import {getCalendarOccupiedInterval,isCalendarOccupyingEntry} from "../calendarOccupancy.js";
import {getEntryMasters} from "../parallelVisits.js";
import {formatAppDate, INPUT_DATE_FORMAT} from "../dateUtils.js";
import {getDateMatchesFromText,getTimeRangesFromText,resolveStaffName,normalizeBooksyText} from "./booksyGmailParser.js";

const timeKey=value=>/^\d{1,2}:\d{2}$/.test(String(value??""))?String(value).padStart(5,"0"):"";
const validTime=value=>/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(timeKey(value)) || timeKey(value)==="24:00";
const minutes=value=>{const [h,m]=timeKey(value).split(":").map(Number);return h*60+m;};
const dateKey=value=>formatAppDate(value,INPUT_DATE_FORMAT);
const normalized=value=>normalizeBooksyText(value);

const validateInterval=(row)=>{
  const date=dateKey(row.appointment_date);
  const start=timeKey(row.start_time),end=timeKey(row.end_time);
  if (!date || date!==row.appointment_date || !String(row.staff_name??"").trim() ||
      !validTime(start) || start==="24:00" || !validTime(end) || minutes(end)<=minutes(start)) {
    throw new Error("Нужны дата, конкретный мастер, начало и окончание в пределах одного дня.");
  }
  return {date,start,end,duration:minutes(end)-minutes(start)};
};

// Source-independent, explicit import format: reviewed rows copied from a
// calendar, or provided by the owner. Never guess busy time from slots absent
// on a public booking page.
export function parseCalendarReserveRows(text="") {
  return String(text).split(/\r?\n/).map((line,index)=>{
    const trimmed=line.trim();
    if (!trimmed) return null;
    const fields=trimmed.includes("\t")?trimmed.split("\t"):trimmed.split(";");
    const [date,master,start,end]=fields.map(value=>value.trim());
    const row={line:index+1,appointment_date:date,staff_name:master,start_time:start,end_time:end,kind:"reserved",status:"new"};
    try {
      if(fields.length!==4) throw new Error("Четыре поля через точку с запятой.");
      validateInterval(row);
      return row;
    } catch (error) {
      return {...row,error:error.message};
    }
  }).filter(Boolean);
}

// Only the explicit wording for a time reservation can reach this parser.
// This is a conservative input adapter, not proof Booksy sends these emails.
export function parseBooksyTimeReservation(message,{employees=[]}={}) {
  const subject=String(message.subject??"").trim();
  const normalizedSubject=normalized(subject);
  if (!/(?:^|[:\s])(?:rezerwacja czasu|rezerwację czasu|time reservation|time block|резервация времени|резервування часу)(?:$|[:\s-])/.test(normalizedSubject)) return null;
  const text=`${subject}\n${message.body_text??""}`;
  const dates=[...new Set(getDateMatchesFromText(text))];
  const ranges=getTimeRangesFromText(text);
  const uniqueRanges=[...new Map(ranges.map(range=>[`${range.start}-${range.end}`,range])).values()];
  const event={
    source:"booksy_gmail",kind:"reserved",status:"new",
    appointment_date:dates.length===1?dates[0]:null,
    start_time:uniqueRanges.length===1?uniqueRanges[0].start:null,
    end_time:uniqueRanges.length===1?uniqueRanges[0].end:null,
    staff_name:resolveStaffName(text,employees),
    confidence_score:100,missing_fields:[],
  };
  if (/anul|odwoł|cancel|przenies|zmian|change|reschedul|скасов|отмен|перенос/i.test(normalized(text))) event.status="needs_review";
  try {const interval=validateInterval(event);event.duration_minutes=interval.duration;} catch {
    event.status="needs_review";
    event.missing_fields=["reserve_details"];
  }
  return event;
}

export function prepareBooksyReserve(row,{calendarEntries=[],employees=[],now=new Date()}={}) {
  if(row.kind!=="reserved" || row.status!=="new") throw new Error("Перенос или снятие резерва проверьте вручную в календаре.");
  const {date,start,end,duration}=validateInterval(row);
  const matches=employees.filter(employee=>normalized(employee.name)===normalized(row.staff_name) &&
    employee.status!=="Архив" && employee.active!==false && !employee.archived && !employee.isArchived);
  if(matches.length!==1) throw new Error("Выберите точное имя действующего мастера из CRM.");
  const master=matches[0].name;
  const studio=Object.fromEntries(new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Warsaw",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(now).map(part=>[part.type,part.value]));
  const today=`${studio.year}-${studio.month}-${studio.day}`;
  if(date<today || (date===today&&minutes(end)<=Number(studio.hour)*60+Number(studio.minute))) throw new Error("Резерв уже закончился. Историю не меняем.");
  const emailId=String(row.gmail_message_id??"").trim();
  if(emailId&&!/^[A-Za-z0-9._:-]{1,100}$/.test(emailId)) throw new Error("Некорректный идентификатор письма.");
  const sameEmail=calendarEntries.find(entry=>entry.kind==="reserved"&&entry.externalSource==="Booksy"&&emailId&&entry.externalMessageId===emailId);
  if(sameEmail) return {operation:"replay",entry:sameEmail};
  const overlaps=calendarEntries.filter(entry=>isCalendarOccupyingEntry(entry)&&dateKey(entry.date)===date&&
    getEntryMasters(entry).some(name=>normalized(name)===normalized(master))&&
    (()=>{const interval=getCalendarOccupiedInterval(entry,60); return interval&&minutes(start)<interval.end&&interval.start<minutes(end);})());
  const exact=overlaps.find(entry=>entry.kind==="reserved"&&getCalendarOccupiedInterval(entry,60)?.start===minutes(start)&&getCalendarOccupiedInterval(entry,60)?.end===minutes(end));
  if(exact&&overlaps.length===1) return {operation:"link",entry:exact};
  if(overlaps.length) throw new Error("В это время уже есть запись или резерв. Проверьте конфликт вручную.");
  return {operation:"create",entry:{
    kind:"reserved",status:"scheduled",date,time:start,endTime:end,duration,master,
    title:"Резерв Booksy",note:"Резерв времени из Booksy",externalSource:"Booksy",
    ...(emailId?{externalMessageId:emailId,externalMessageReceivedAt:row.received_at??""}:{}),
    color:"#748091",allowConflict:false,
  }};
}

const readCalendar=async()=>{
  const result=await fetchVisitState();
  if(!Array.isArray(result?.data?.calendarEntries)) throw new Error("Не удалось прочитать календарь CRM.");
  return result.data.calendarEntries;
};
const readEmployees=async()=>{
  const result=await fetchEmployees();
  if(!Array.isArray(result?.data)) throw new Error("Не удалось прочитать список мастеров.");
  return result.data;
};
export async function persistBooksyReserve(row,options={},deps={readCalendar,createCalendarEntry,readEmployees}){
  const assertCurrent=()=>{if(options.isCurrent&&!options.isCurrent())throw new Error("Сеанс изменился.");};
  assertCurrent();
  const [calendarEntries,employees]=await Promise.all([deps.readCalendar(),deps.readEmployees?deps.readEmployees():Promise.resolve(options.employees)]);
  assertCurrent();
  const plan=prepareBooksyReserve(row,{...options,calendarEntries,employees});
  if(plan.operation!=="create") return {status:plan.operation,entry:plan.entry};
  const key=row.gmail_message_id?`booksy-reserve:${row.gmail_message_id}`:undefined;
  const response=await deps.createCalendarEntry(plan.entry,key?{idempotencyKey:key}:undefined);
  if(!response?.success||!response.data?.id) throw new Error("Сервер не подтвердил резерв.");
  assertCurrent();
  const fresh=await deps.readCalendar();
  assertCurrent();
  const saved=fresh.find(entry=>String(entry.id)===String(response.data.id)&&entry.kind==="reserved");
  if(!saved) throw new Error("Не удалось проверить сохранённый резерв. Перепроверьте график.");
  return {status:"saved",entry:saved};
}
