import {createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {describe, expect, it, vi} from "vitest";
import ClientList from "./ClientList.jsx";

const {viewport} = vi.hoisted(()=>({viewport:{mobile:false}}));
vi.mock("../../../hooks/useBreakpoint.js",()=>({useBreakpoint:()=>({isMobile:viewport.mobile})}));
const render = (overrides = {}) => renderToStaticMarkup(createElement(ClientList,{
  clients:[], totalFilteredCount:0, search:"", onSearchChange:()=>{}, onSortOrderChange:()=>{}, onStatusFilterChange:()=>{}, onSegmentFilterChange:()=>{}, onScopeChange:()=>{}, onLastMasterFilterChange:()=>{}, indicatorCounts:{all:12,reactivate:2,active:5,vip:4,withNote:3,withDebt:1},
  isReactivation:false, statusFilter:"all", segmentFilter:"all", sortOrder:"recent", page:1, pageCount:1, pageSize:20,
  ...overrides,
}));
describe("Client list responsive controls",()=>{
  it("desktop has exactly two scope tabs and all other filters once",()=>{
    viewport.mobile=false;
    const html = render({statusFilter:"Активный",segmentFilter:"note"});
    expect(html.match(/class="clients-quick-pill /g)).toHaveLength(2);
    expect(html).toContain("Кого вернуть");
    expect(html).not.toContain('value="reactivate"');
    for (const value of ["vip","note","debt","packages","certificates","inactive_30","inactive_90","new","Активный"]) {
      expect(html.match(new RegExp('value="'+value+'"','g'))).toHaveLength(1);
    }
    expect(html).toContain('value="note" selected=""');
    expect(html).toContain('value="Активный" selected=""');
    expect(html).not.toContain('aria-label="Последний мастер"');
  });
  it("only retention scope shows last-master filter",()=>{
    viewport.mobile=false;
    const html=render({isReactivation:true,lastMasterFilter:"Оксана",lastMasterOptions:["Оксана"]});
    expect(html).toContain('aria-label="Последний мастер"');
    expect(html).toContain('value="Оксана" selected=""');
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1);
  });
  it("mobile keeps scope tabs and one filter-button, showing active filter state",()=>{
    viewport.mobile=true;
    const html=render({segmentFilter:"debt"});
    expect(html.match(/class="clients-quick-pill /g)).toHaveLength(2);
    expect(html).toContain('aria-label="Фильтры и сортировка"');
    expect(html).toContain('clients-mobile-filter-btn is-active');
    expect(html).not.toContain('aria-label="Сегменты"');
    expect(html).not.toContain('value="debt"');
  });
  it("retention rows expose direct manual compose, reason, service and recorded contact on both layouts",()=>{
    const client={id:1,name:"Synthetic",phone:"+48123456789",visitsCount:3,daysAbsent:45,lastMaster:"Test master",favoriteService:"Relax",lastContactDays:20,packagesLeft:1};
    for (const mobile of [false,true]) {
      viewport.mobile=mobile;
      const html=render({isReactivation:true,clients:[client],totalFilteredCount:1,sortOrder:"priority",handleMessageClient:()=>{},isFocusedClient:()=>false});
      expect(html).toContain("Написать");
      expect(html).toContain("Есть остаток пакета");
      expect(html).toContain("Relax");
      expect(html).toContain("Общение: 20 дн. назад");
      expect(html).not.toContain("clients-list-header-row");
    }
  });
});
