import {describe,it,expect} from "vitest";
import {createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import Panel from "./BooksyGmailSyncPanel.jsx";

const event={id:"local-fake",client_name:"Anna Testowa",status:"cancelled",review_kind:"needs_review",
  appointment_date:"2027-01-05",start_time:"11:00",service_name:"Relax",staff_name:"Master",price:200};
const render=(patch, options={})=>renderToStaticMarkup(createElement(Panel,{
  calendarEntries:[],connection:{is_connected:true},isConfigured:true,isLoading:false,
  isGmailConnected:true,isSyncing:false,isApplying:false,parseErrors:[],pendingEvents:[{...event,...patch}],
  reviewKindLabel:()=>"Проверка",summary:{newVisits:0,duplicates:0,updates:0,cancellations:0,needsReview:1,parseErrors:0},
  ...options,
}));
describe("Booksy review panel",()=>{
  it("does not offer to create a booking or cancel an unverified replacement",()=>{
    const html=render({});
    expect(html).not.toContain("Внести в график");
    expect(html).not.toContain("Отменить визит");
    expect(html).toContain("Игнорировать");
  });
  it("requires a commission selection for a new booking, not a reschedule",()=>{
    expect(render({status:"new"})).toContain("Комиссия Booksy");
    expect(render({status:"changed"})).not.toContain("Комиссия Booksy");
    expect(render({status:"changed"})).not.toContain("Внести в график");
  });
  it("shows failed decisions on the same row",()=>{
    expect(render({decision_error:"Запись не найдена. Повторите проверку."})).toContain("Запись не найдена. Повторите проверку.");
  });
});
