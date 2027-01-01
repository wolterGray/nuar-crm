import {createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {describe,expect,it} from "vitest";
import MobileClientWorkspace from "./MobileClientWorkspace.jsx";
import ClientWorkspace from "./ClientWorkspace.jsx";

const records=[
  {id: 1,calendarEntryId:91,date:"02.01.2027",inputDate:"2027-01-02",time:"13:00",service:"Будущий массаж",master:"Оксана",payment:"Не указано",total:null,status:"Запланирован"},
  {id: 2,calendarEntryId:82,date:"19.12.2026",inputDate:"2026-12-19",time:"15:00",service:"Последний завершённый",master:"Ольга",payment:"Карта",total:310,status:"Окончен"},
];
const client={id:501,name:"Тестовый клиент",autoStatus:"Активный",phone:"+48 555 010 051",visitsCount:1,averageCheck:310,lastVisit:"19.12.2026",appointments:records,nextAppointment:records[0],upcomingVisitsCount:1,completedVisitsCount:1,totalIncome:310,hasDebt:false,activePackages:[],activeCertificates:[],packagesCount:0,note:"Тестовая заметка",hasNote:true};
const common={client,onAddVisit:()=>{},onMessageClient:()=>{},handleRepeatVisit:()=>{},onOpenAppointment:()=>{},formatMoney:v=>v+" zł",formatAppointmentSummary:a=>a.date+" · "+a.time};
const render=(activeTab, overrides={})=>renderToStaticMarkup(createElement(MobileClientWorkspace,{
  ...common,activeTab,setActiveTab:()=>{},visitHistoryFilter:"all",setVisitHistoryFilter:()=>{},filteredAppointments:records,clientCommunications:[],
  formatInstagram:()=>null,...overrides,
}));
const paymentSection=html=>html.split('aria-label="История оплат"')[1]?.split("</section>")[0] ?? "";

describe("Responsive compact client profile",()=>{
  it("uses only two primary tabs, retains all secondary sections and puts contacts/actions once above the overview",()=>{
    const html=render("overview");
    for(const text of ["Обзор","Визиты","Оплаты","Пакеты и сертификаты","Заметка","Данные клиента","Сообщения","NUARR Club","Новый визит","Написать","Последний завершённый","Повторить последний визит","Будущий массаж"])expect(html).toContain(text);
    expect(html.match(/aria-pressed=/g)).toHaveLength(2);
    expect(html.match(/href="tel:\+48555010051"/g)).toHaveLength(1);
    expect(html.match(/Новый визит/g)).toHaveLength(1);
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('aria-label="Заметка о клиенте"');
    expect(html).not.toContain("Электронная карта лояльности");
    expect(html).toContain('Открыть визит в календаре: 02.01.2027 13:00');
    expect(html).toContain('Открыть визит в календаре: 19.12.2026 15:00');
  });
  it("labels the back action according to its origin without changing the default",()=>{
    expect(render("overview",{onClose:()=>{}})).toContain("Вернуться к клиентам");
    expect(render("overview",{onClose:()=>{},backLabel:"К карточке визита"})).toContain("К карточке визита");
    expect(renderToStaticMarkup(createElement(ClientWorkspace,{...common,isMobile:false,onClose:()=>{}}))).toContain("Закрыть профиль");
  });
  it("does not expose unavailable profile actions",()=>{
    const html=render("overview",{onAddVisit:undefined,onMessageClient:undefined,handleRepeatVisit:undefined});
    expect(html).not.toContain("Новый визит");
    expect(html).not.toContain("Написать");
    expect(html).not.toContain("Повторить");
    expect(renderToStaticMarkup(createElement(ClientWorkspace,{...common,isMobile:false}))).not.toContain('aria-label="Действия"');
    expect(renderToStaticMarkup(createElement(ClientWorkspace,{...common,isMobile:false,handleAddToWaitlist:()=>{},onDeleteClient:()=>{}}))).toContain('aria-label="Действия"');
  });
  it("uses supplied payment history instead of the visit list; fallback excludes future visits",()=>{
    const fallback=paymentSection(render("payments"));
    expect(fallback).toContain("Последний завершённый");
    expect(fallback).not.toContain("Будущий массаж");
    expect(fallback).toContain("310 zł");
    const html=render("payments",{client:{...client,totalIncome:450,paymentHistory:[{id:"package-7",date:"20.12.2026",service:"Продажа пакета",payment:"Карта",total:450}]}});
    const history=paymentSection(html);
    expect(history).toContain("Продажа пакета");
    expect(history).toContain("450 zł");
    expect(history).not.toContain("Последний завершённый");
    expect(paymentSection(render("payments",{client:{...client,paymentHistory:[]}}))).not.toContain("310 zł");
  });
  it("keeps notes editable only with permission and all original secondary panels reachable",()=>{
    expect(render("notes",{onUpdateClientNote:()=>{}})).toContain('aria-label="Заметка о клиенте"');
    expect(render("notes")).toContain("readOnly");
    expect(render("packages")).toContain("Нет активных пакетов.");
    expect(render("messages")).toContain("История сообщений пуста.");
    const visits=render("visits");
    expect(visits).toContain("Фильтр визитов");
    expect(visits).toContain("Будущие");
    expect(visits).toContain("Завершённые");
    expect(visits).toContain("Повторить визит");
  });
  it("only exposes repeat actions for existing visit rows, and handles empty profiles",()=>{
    const html=render("overview",{client:{...client,phone:"",appointments:[],nextAppointment:null}});
    expect(html).toContain("Нет запланированных визитов.");
    expect(html).not.toContain("Повторить");
    expect(html).not.toContain('href="tel:');
  });
});
