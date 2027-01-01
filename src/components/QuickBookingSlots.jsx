import {useEffect,useMemo,useState} from "react";
import AppIcon from "./ui/AppIcon.jsx";
import Button from "./ui/Button.jsx";
import {formatAppDate} from "../utils/dateUtils.js";
import {formatMoney} from "../utils/formatters.jsx";
import {buildQuickBookingSuggestions} from "../utils/quickBookingSuggestions.js";
import {calculateSiteBookingPrice} from "../utils/siteBookingPricing.js";
import {isParallelService} from "../utils/parallelVisits.js";
import {getEligibleBookingMasters} from "../utils/calendarBookingSelection.js";
import "./QuickBookingSlots.css";

export default function QuickBookingSlots({
  service,duration,master,secondaryMaster,date,time,employees,calendarEntries,waitlistEntries,services,
  appSettings,onlyEmployeeId,showPrices,onSelect,
}) {
  const [open,setOpen]=useState(false);
  const [allMasters,setAllMasters]=useState(false);
  const [now,setNow]=useState(()=>new Date());
  const [feedback,setFeedback]=useState("");
  useEffect(()=>{
    if(!open)return undefined;
    const id=window.setInterval(()=>setNow(new Date()),30_000);
    return ()=>window.clearInterval(id);
  },[open]);
  const query=useMemo(()=>({service,durationMinutes:duration,master:allMasters?"":master,
    secondaryMaster,date,time,employees,calendarEntries,waitlistEntries,services,appSettings,onlyEmployeeId}),
    [service,duration,allMasters,master,secondaryMaster,date,time,employees,calendarEntries,waitlistEntries,services,appSettings,onlyEmployeeId]);
  const slots=useMemo(()=>open?buildQuickBookingSuggestions({...query,now}):[],[query,open,now]);
  const needsSecond=isParallelService(service)&&!secondaryMaster;
  const canSearchAll=master&&onlyEmployeeId==null&&getEligibleBookingMasters(employees,service).some(employee=>employee.name!==master);
  const toggle=()=>{
    setFeedback("");
    setNow(new Date());
    setOpen(value=>!value);
  };
  const select=slot=>{
    // Recheck local availability at selection time; final booking save still
    // uses the existing conflict checks against authoritative server records.
    const current=buildQuickBookingSuggestions({...query,date:slot.date,time:slot.time,master:slot.master,days:1,limit:1,now:new Date()});
    if(!current.some(value=>value.time===slot.time&&value.master===slot.master&&value.date===slot.date)){
      setFeedback("Окно больше недоступно. Выберите другое.");
      setNow(new Date());
      return;
    }
    onSelect(slot);
    setFeedback("");
    setAllMasters(false);
    setOpen(false);
  };
  const priceVariant=service?.variants?.find(item=>Number(item.duration)===Number(duration));
  return <section className="quick-booking-slots" aria-label="Подбор свободного времени">
    <button className="quick-booking-toggle" type="button" aria-expanded={open} onClick={toggle}>
      <AppIcon name="calendarClock" size="sm"/>
      <span>Подобрать время</span>
      <AppIcon className={open?"quick-booking-chevron is-open":"quick-booking-chevron"} name="chevronDown" size="sm"/>
    </button>
    {open&&<div className="quick-booking-body">
      <div className="quick-booking-meta">
        <p>С {formatAppDate(date,"dd.MM")||"выбранной даты"} · после {time||"указанного времени"} · до 7 дней{allMasters?" · все мастера":""}</p>
        {canSearchAll&&<Button type="button" size="sm" variant="ghost" className="quick-booking-scope"
          aria-pressed={allMasters} onClick={()=>{setAllMasters(value=>!value);setFeedback("");setNow(new Date());}}>
          {allMasters?"Вернуть мастера":"У всех мастеров"}
        </Button>}
      </div>
      {needsSecond?<p className="quick-booking-empty">Выберите второго мастера или вариант «На подхвате».</p>
        :slots.length?<div className="quick-booking-list">
          {slots.map(slot=>{
            const employee=employees.find(item=>String(item.id)===String(slot.employeeId));
            const price=showPrices&&employee&&priceVariant?.price!=null
              ? calculateSiteBookingPrice({basePrice:priceVariant.price,date:slot.date,time:slot.time,durationMinutes:duration,employee}).finalPrice:null;
            return <button key={`${slot.date}-${slot.time}-${slot.employeeId}`} type="button" className="quick-booking-option" onClick={()=>select(slot)}
              aria-label={`Выбрать ${formatAppDate(slot.date)} ${slot.time}, ${slot.master}${price==null?"":`, ${formatMoney(price)} по прайсу`}`}>
              <span className="quick-booking-when"><small>{formatAppDate(slot.date,"dd.MM")} · {formatAppDate(slot.date,"EEEEEE")}</small><strong>{slot.time}–{slot.endTime}</strong></span>
              <span className="quick-booking-master">{slot.master}{secondaryMaster&&secondaryMaster!=="__standby__" ? ` + ${secondaryMaster}`:""}</span>
              {price!=null&&<span className="quick-booking-price">{formatMoney(price)}</span>}
              <AppIcon name="chevronRight" size="xs"/>
            </button>;
          })}
        </div>:<p className="quick-booking-empty">Свободных окон по этим условиям не найдено. Измените дату, время или мастера.</p>}
      {feedback&&<p role="status" className="quick-booking-empty">{feedback}</p>}
      <p className="quick-booking-hint">По графику мастеров и заявкам. Запись создаётся только после сохранения.</p>
    </div>}
  </section>;
}
