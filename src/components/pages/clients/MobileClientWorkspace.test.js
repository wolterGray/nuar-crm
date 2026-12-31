import {createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {describe,expect,it} from "vitest";
import MobileClientWorkspace from "./MobileClientWorkspace.jsx";

const records=[
  {id: 1, date:"02.01.2027", time:"13:00", service:"Будущий массаж", master:"Оксана", payment:"Не указано", total:null, status:"Запланирован"},
  {id: 2, date:"19.12.2026", time:"15:00", service:"Последний завершённый", master:"Ольга", payment:"Карта", total:310, status:"Окончен"},
];
const client={id:501,name:"Тестовый клиент",autoStatus:"Активный",phone:"+48 555 010 051",visitsCount:1,averageCheck:310,lastVisit:"19.12.2026",appointments:records,nextAppointment:records[0],upcomingVisitsCount:1,completedVisitsCount:1,totalIncome:310,hasDebt:false,activePackages:[],activeCertificates:[],packagesCount:0,note:"Тестовая заметка",hasNote:true};
const render=(activeTab, overrides={})=>renderToStaticMarkup(createElement(MobileClientWorkspace,{
  client,activeTab,setActiveTab:()=>{},visitHistoryFilter:"all",setVisitHistoryFilter:()=>{},filteredAppointments:records,clientCommunications:[],
  onAddVisit:()=>{},onMessageClient:()=>{},handleRepeatVisit:()=>{},formatMoney:v=>v+" zł",formatInstagram:()=>null,formatAppointmentSummary:a=>a.date+" · "+a.time,...overrides,
}));
describe("Mobile client profile",()=>{
  it("keeps all six sections, exact profile actions and a completed repeat entry visible",()=>{
    const html=render("overview");
    for(const text of ["Обзор","Визиты","Оплаты","Пакеты","Заметки","Сообщения","Новый визит","Написать","Последний завершённый","Повторить","Будущий массаж"])expect(html).toContain(text);
    expect(html).toContain('href="tel:+48555010051"');
  });
  it("labels the back action according to its origin without changing the default",()=>{
    expect(render("overview",{onClose:()=>{}})).toContain("Вернуться к клиентам");
    expect(render("overview",{onClose:()=>{},backLabel:"Вернуться к визитам"})).toContain("Вернуться к визитам");
  });
  it("does not expose unavailable profile actions",()=>{
    const html=render("overview",{onAddVisit:undefined,onMessageClient:undefined,handleRepeatVisit:undefined});
    expect(html).not.toContain("Новый визит");
    expect(html).not.toContain("Написать");
    expect(html).not.toContain("Повторить");
  });
  it("does not turn a future visit into actual payment history",()=>{
    const html=render("payments");
    expect(html).toContain("Последний завершённый");
    expect(html).not.toContain("Будущий массаж");
    expect(html).toContain("310 zł");
  });
  it("only exposes repeat actions for existing visit rows, and handles empty profiles",()=>{
    const html=render("overview",{client:{...client,phone:"",appointments:[],nextAppointment:null}});
    expect(html).toContain("Нет запланированных визитов.");
    expect(html).not.toContain("Повторить");
    expect(html).not.toContain('href="tel:');
  });
});
