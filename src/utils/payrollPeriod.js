const DAY_FORMAT = new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Warsaw",year:"numeric",month:"2-digit",day:"2-digit"});
export const getWarsawDateKey = (now=new Date()) => Number.isNaN(now.getTime()) ? "" : DAY_FORMAT.format(now);
const dayKey = date => date.toISOString().slice(0,10);
const startOfWeek = date => {
  const copy=new Date(date);
  copy.setUTCDate(copy.getUTCDate()-(copy.getUTCDay()||7)+1);
  return copy;
};

export function getPayrollPeriodRange(mode, customRange={}, todayKey=getWarsawDateKey()) {
  if(mode==="all")return {endDate:"",startDate:""};
  if(mode==="custom")return customRange;
  // Arithmetic on Warsaw calendar date keys, independent of browser timezone/DST.
  const today=new Date(todayKey+"T00:00:00Z");
  if(mode==="thisWeek"||mode==="previousWeek"){
    const start=startOfWeek(today);
    if(mode==="previousWeek")start.setUTCDate(start.getUTCDate()-7);
    const end=new Date(start);end.setUTCDate(end.getUTCDate()+6);
    return {startDate:dayKey(start),endDate:dayKey(end)};
  }
  const start=new Date(Date.UTC(today.getUTCFullYear(),today.getUTCMonth(),1));
  const end=new Date(Date.UTC(today.getUTCFullYear(),today.getUTCMonth()+1,0));
  return {startDate:dayKey(start),endDate:dayKey(end)};
}

const display = key => /^\d{4}-\d{2}-\d{2}$/.test(key||"")?key.split("-").reverse().join("."):"";
export function formatPayrollPeriodRange({startDate="",endDate=""}={}){
  const start=display(startDate),end=display(endDate);
  if(start&&end)return `${start} – ${end}`;
  if(start)return `с ${start}`;
  if(end)return `до ${end}`;
  return "Все даты";
}
