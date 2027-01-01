import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import StatisticsPage from './StatisticsPage.jsx';

const breakpoint = vi.hoisted(() => ({mobile:false}));
vi.mock('../../hooks/useBreakpoint.js', () => ({useBreakpoint: () => ({isMobile: breakpoint.mobile, isDesktop: !breakpoint.mobile})}));

const base = {kind:'visit',date:'2026-06-15',time:'09:00',duration:60,master:'Demo',service:'Demo massage',amount:200,status:'scheduled'};
const props = {
  calendarEntries:[{...base,id:2,pendingEmployeeEarnings:[{id:21,employeeId:1,amount:'80'}]},
    {...base,id:3,date:'2026-06-20',time:'15:00',amount:280}, {...base,id:4,date:'2026-06-20',time:'16:30',amount:200}],
  visits:[{id:1,date:'2026-06-14',time:'12:00',master:'Demo',amount:300,payment:'Наличные',paidAmount:300,status:'completed',employeeEarnings:[{id:20,employeeId:1,amount:'120'}]}],
  clientPackages:[], certificates:[],clients:[],employees:[{id:1,name:'Demo',commissionRate:40}],
};

beforeEach(() => {vi.useFakeTimers();vi.setSystemTime(new Date('2026-06-15T12:00:00Z'));vi.stubGlobal('localStorage',{getItem:()=>null,setItem:()=>{}});});
afterEach(() => {vi.useRealTimers();vi.unstubAllGlobals();});

describe('financial overview in actual statistics page',()=>{
  it.each([false,true])('renders reconciled receipt, forecast and elapsed amounts (mobile %s)',mobile=>{
    breakpoint.mobile=mobile;
    const html=renderToStaticMarkup(createElement(StatisticsPage,props));
    expect(html).toContain('Весь месяц');
    expect(html).toContain('2026-06-30');
    expect(html).toContain('Ожидаемая выручка');
    expect(html).toContain('480 zł');
    expect(html).toContain('Без расчёта');
    expect(html).toContain('200 zł');
    expect(html).toContain('80 zł');
    expect(html).toContain('100 zł');
    expect(html).toContain('300 zł');
    expect(html).toContain('Визиты без расчёта');
    expect(html).toContain('не окончательная чистая прибыль');
  });
  it('does not expose salon forecast to a staff-only scope',()=>{
    breakpoint.mobile=true;
    const html=renderToStaticMarkup(createElement(StatisticsPage,{...props,canViewSalonStats:false,authUser:{employeeId:1}}));
    expect(html).not.toContain('Ожидаемая выручка');
  });
});
