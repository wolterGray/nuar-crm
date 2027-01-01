import {createCalendarSlotClickGate} from "../../utils/calendarSlotGesture.js";
import {canCloseVisit} from "../../utils/visitCompletion.js";
import {getBookingChannel} from "../../utils/acquisitionSources.js";
import {useVisitDetails} from "../useVisitDetails.js";
import {resolveCalendarTarget} from "../../utils/calendarDeepLink.js";
import WaitlistDetailDrawer from "../WaitlistDetailDrawer.jsx";
import {getCalendarPendingRequests} from "../../utils/calendarRequests.js";
import {isWaitlistEntryBookable} from "../../utils/waitlist.js";
import "./CalendarPendingRequests.css";
import {getCalendarVisitDisplayStatus} from "../../utils/calendarVisitStatus.js";
import {getTodayInput} from "../../utils/dateHelpers.js";
import {normalizeCalendarEntryDate} from "../../utils/dateUtils.js";
import PageHeader from "../PageHeader.jsx";
import {MobileHeaderContent} from "../MobileAppHeader.jsx";
import CalendarDayList from "../CalendarDayList.jsx";
import MobileCalendarVisitDetails from "../MobileCalendarVisitDetails.jsx";
import {findClientById, findClientByName, resolveClientName} from "../../utils/clientLinks.js";
import MobileSheet from "../MobileSheet.jsx";
import {AppIcon, Button, IconButton} from "../ui/index.js";
import {useBreakpoint} from "../../hooks/useBreakpoint.js";
import {isMobileViewport} from "../../constants/breakpoints.js";
import {
  DndContext,
  MouseSensor,
  TouchSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {useEffect, useLayoutEffect, useMemo, useRef, useState} from "react";
import {formatMoney, toDisplayDate} from "../../utils/formatters.jsx";
import {getPackageVisitProgressLabel} from "../../utils/packages.jsx";
import {getEntryMasters, isEntryForMaster} from "../../utils/parallelVisits.js";
import {getVisitDebt, getVisitTransactionTotal} from "../../utils/visits.jsx";
import {getEmployeeShiftForDate, isEmployeeAvailableOnDate} from "../../utils/employeeAvailability.js";

const QUARTER_HEIGHT = 22;
const DESKTOP_SCHEDULE_HEADER_HEIGHT = 48;
const MOBILE_SCHEDULE_HEADER_HEIGHT = 46;
const MOBILE_TIME_AXIS_WIDTH = 52;
const MOBILE_MIN_MASTER_WIDTH = 140;
const isValidInputDate = (date) =>
  /^\d{4}-\d{2}-\d{2}$/.test(String(date)) &&
  !Number.isNaN(new Date(`${date}T12:00:00`).getTime());

const toMinutes = (time) => {
  const [hours, minutes] = String(time ?? "08:00").split(":").map(Number);
  return hours * 60 + minutes;
};

const toTime = (minutes, startMinutes, endMinutes, slotMinutes) => {
  const normalized = Math.max(startMinutes, Math.min(endMinutes - slotMinutes, minutes));
  return `${String(Math.floor(normalized / 60)).padStart(2, "0")}:${String(
    normalized % 60,
  ).padStart(2, "0")}`;
};

const shiftDate = (date, days) => {
  if (!isValidInputDate(date)) return getTodayInput();

  const nextDate = new Date(`${date}T12:00:00`);
  nextDate.setDate(nextDate.getDate() + days);
  return nextDate.toISOString().slice(0, 10);
};

const getWeekDates = (dateValue) => {
  const selected = new Date(`${dateValue}T12:00:00`);
  const selectedDayIndex = (selected.getDay() + 6) % 7;
  const weekStart = new Date(selected);
  weekStart.setDate(selected.getDate() - selectedDayIndex);
  return Array.from({length: 7}, (_, index) => {
    const date = new Date(weekStart);
    date.setDate(weekStart.getDate() + index);
    return date.toISOString().slice(0, 10);
  });
};

const getAdjacentWeekStart = (dateValue, direction) => {
  const [weekStart] = getWeekDates(dateValue);
  return shiftDate(weekStart, direction === "next" ? 7 : -7);
};

const getInitialCalendarDate = () => {
  if (typeof window === "undefined") return getTodayInput();
  const linkedDate = new URLSearchParams(window.location.search).get("date");
  return isValidInputDate(linkedDate) ? linkedDate : getTodayInput();
};

const toMobileWeekday = (date) =>
  new Intl.DateTimeFormat("ru-RU", {
    weekday: "short",
    day: "numeric",
    month: "short",
  }).format(new Date(`${date}T12:00:00`));

const toClockTime = (minutes) =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(
    minutes % 60,
  ).padStart(2, "0")}`;

const getEntryEndTime = (entry) =>
  toClockTime(toMinutes(entry.time) + Number(entry.duration || 0));

const getEntryMoneyLabel = (entry) => {
  const debt = getVisitDebt(entry);

  if (debt > 0) {
    return `Долг ${formatMoney(debt)}`;
  }

  return formatMoney(getVisitTransactionTotal(entry));
};

const getEntryServiceLabel = (entry) => {
  const comboItems = Array.isArray(entry?.comboItems) ? entry.comboItems : [];
  const comboLabel = comboItems
    .map((item) => item?.serviceName)
    .filter(Boolean)
    .join(" + ");

  return comboLabel || entry?.service || "Услуга не указана";
};

const isEntryPointerTarget = (target) =>
  Boolean(target?.closest?.(".schedule-entry, .nuar-calendar-entry-block"));

const isEntryEnded = (entry, selectedDate, now) =>
  entry.kind === "visit" && ["completed", "cancelled", "no_show", "needs_closing"].includes(
    getCalendarVisitDisplayStatus(entry, now, selectedDate),
  );

const isEntryActive = (entry, selectedDate, now) =>
  entry.kind === "visit" && !isEntryEnded(entry, selectedDate, now);

const statusLabels = {
  scheduled: "Записан",
  confirmed: "Записан",
  completed: "Окончен",
  no_show: "Не пришёл",
  cancelled: "Отменён",
  needs_closing: "Не закрыт",
  in_progress: "Идёт сейчас",
};

const employeeAccentPalette = ["#e11d2e", "#7aa2ff", "#88e071", "#ff5f5f", "#a78bfa", "#38bdf8"];
const monthNames = [
  "Январь",
  "Февраль",
  "Март",
  "Апрель",
  "Май",
  "Июнь",
  "Июль",
  "Август",
  "Сентябрь",
  "Октябрь",
  "Ноябрь",
  "Декабрь",
];

const layoutOverlappingEntries = (entries) => {
  const sortedEntries = [...entries].sort(
    (first, second) => toMinutes(first.time) - toMinutes(second.time),
  );
  const groups = [];

  sortedEntries.forEach((entry) => {
    const start = toMinutes(entry.time);
    const end = start + Number(entry.duration || 0);
    const activeGroup = groups.find((group) => start < group.end);

    if (activeGroup) {
      activeGroup.entries.push({...entry, start, end});
      activeGroup.end = Math.max(activeGroup.end, end);
    } else {
      groups.push({end, entries: [{...entry, start, end}]});
    }
  });

  return groups.flatMap((group) => {
    const columnEnds = [];
    const positionedEntries = group.entries.map((entry) => {
      const availableColumn = columnEnds.findIndex((end) => end <= entry.start);
      const column = availableColumn === -1 ? columnEnds.length : availableColumn;
      columnEnds[column] = entry.end;
      return {...entry, overlapColumn: column};
    });
    const overlapCount = Math.max(columnEnds.length, 1);

    return positionedEntries.map((entry) => ({...entry, overlapCount, pendingOverlap:group.entries.some(item=>item.kind==="pending-request")}));
  });
};

function DroppableScheduleColumn({
  children,
  master,
  onPointerCancel,
  onPointerDown,
  onPointerMove,
  onPointerUp,
}) {
  const {isOver, setNodeRef} = useDroppable({
    id: `schedule-master-${master}`,
    data: {master},
  });

  return (
    <div
      className={`schedule-column ${isOver ? "schedule-column-over" : ""}`}
      ref={setNodeRef}
      onContextMenu={(event) => event.preventDefault()}
      onPointerCancel={onPointerCancel}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}>
      {children}
    </div>
  );
}

function DraggableScheduleEntry({children, className, disabled = false, domId, entry, onOpen, style}) {
  const {attributes, listeners, setNodeRef, transform, isDragging} = useDraggable({
    id: `schedule-entry-${entry.id}-${entry.__displayMaster || entry.master || "entry"}`,
    data: {entry},
    disabled,
  });

  return (
    <article
      className={`${className} ${isDragging ? "schedule-entry-dragging" : ""}`}
      id={domId}
      data-calendar-focus-id={String(entry.id)}
      data-calendar-focus-master={entry.__displayMaster}
      ref={setNodeRef}
      style={{
        ...style,
        transform: transform
          ? `translate3d(${transform.x}px, ${transform.y}px, 0)`
          : undefined,
      }}
      onClick={(event) => {
        event.stopPropagation();
        onOpen?.(entry);
      }}
      {...(disabled ? {} : listeners)}
      {...(disabled ? {} : attributes)}>
      {children}
    </article>
  );
}

function CalendarPage({
  alertFocus,
  focusLoad,
  canManageAll = false,
  entries,
  clients,
  clientPackages,
  employees,
  ownEmployeeId = null,
  visits = [],
  waitlistEntries = [],
  onBookRequest,
  onRejectRequest,
  onMessageRequest,
  onOpenRequests,
  settings,
  onAdd,
  onAlertFocusHandled,
  onEdit,
  onComplete,
  onDelete,
  onMove,
  onRemind,
  onStatus,
  overlayOpen,
}) {
  const {isMobile} = useBreakpoint();
  const [selectedDate, setSelectedDate] = useState(getInitialCalendarDate);
  const [calendarPanelMonth, setCalendarPanelMonth] = useState(
    () => getInitialCalendarDate().slice(0, 7),
  );
  const [now, setNow] = useState(new Date());
  const [mobileCalendarView, setMobileCalendarView] = useState("grid");
  const [mobileViewMenuOpen, setMobileViewMenuOpen] = useState(false);
  const [remindersVisible, setRemindersVisible] = useState(
    () => !isMobileViewport() && (settings.calendarRemindersVisible ?? true),
  );
  const [reminderFilter, setReminderFilter] = useState("active");
  const [openEntryMenuId, setOpenEntryMenuId] = useState(null);
  const [openReminderMenuId, setOpenReminderMenuId] = useState(null);
  const [openCalendarPickerMenu, setOpenCalendarPickerMenu] = useState(null);
  const [viewedClientEntry, setViewedClientEntry] = useState(null);
  const openVisitDetails = useVisitDetails();
  const openClientEntry = (entry) => {
    if (entry.restricted === true) return;
    if (!isMobile || !openVisitDetails?.(entry)) setViewedClientEntry(entry);
  };
  const [viewedReservedEntry, setViewedReservedEntry] = useState(null);
  const [requestId,setRequestId]=useState(null);
  const [dragPreview, setDragPreview] = useState(null);
  const [pendingSlot, setPendingSlot] = useState(null);
  const [mobileWeekTransition, setMobileWeekTransition] = useState(null);
  const [calendarContentAnimation, setCalendarContentAnimation] = useState(null);
  const [scheduleViewportWidth, setScheduleViewportWidth] = useState(0);
  const schedulePanelRef = useRef(null);
  const [focusedTarget,setFocusedTarget]=useState(null);
  const [focusMessage,setFocusMessage]=useState("");
  const focusHandledRef=useRef(null);
  const focusScrollRef=useRef(null);
  const weekCarouselRef = useRef(null);
  const longPressRef = useRef(null);
  const mobileWeekSwipeRef = useRef(null);
  const calendarContentAnimationTimerRef = useRef(null);
  const suppressMobileWeekClickRef = useRef(false);
  const pendingSlotClickGateRef = useRef(createCalendarSlotClickGate());
  const autoScrolledNowLineRef = useRef(null);
  const sensors = useSensors(
    useSensor(MouseSensor, {
      activationConstraint: {distance: 5},
    }),
    useSensor(TouchSensor, {
      activationConstraint: {delay: 320, tolerance: 8},
    }),
  );
  const isFocusedEntry = entryId => focusedTarget?.kind==="entry"&&String(focusedTarget.entry.id)===String(entryId);
  const isFocusedRequest = entryId => focusedTarget?.kind==="request"&&String(focusedTarget.request.id)===String(entryId);

  useEffect(()=>{
    if(alertFocus?.type!=="calendar"||focusHandledRef.current===alertFocus)return;
    const needsLoad=Boolean(alertFocus.entityId||alertFocus.visitId||alertFocus.requestId);
    if(needsLoad&&focusLoad?.target!==alertFocus)return;
    const timer=window.setTimeout(()=>{
      focusHandledRef.current=alertFocus;
      const resolved=resolveCalendarTarget(alertFocus,needsLoad&&!focusLoad.ok?[]:entries,needsLoad&&!focusLoad.ok?[]:visits,needsLoad&&!focusLoad.ok?[]:waitlistEntries);
      setFocusedTarget(resolved);
      setFocusMessage(needsLoad&&!focusLoad.ok?"Не удалось обновить запись. Повторите переход из уведомления.":resolved.kind==="request-unavailable"?"Заявка уже обработана либо недоступна.":resolved.kind==="unavailable"?"Запись удалена, недоступна или отсутствует в календаре.":"");
      if(resolved.date){setSelectedDate(resolved.date);setCalendarPanelMonth(resolved.date.slice(0,7));}
      setMobileCalendarView("grid");
      focusScrollRef.current=null;
      // Requests with no exact time or master can still be handled in their own drawer.
      if(resolved.kind==="request"&&!resolved.date)setRequestId(resolved.request.id);
      onAlertFocusHandled?.();
    },0);
    return ()=>window.clearTimeout(timer);
  },[alertFocus,focusLoad,entries,visits,waitlistEntries,onAlertFocusHandled]);

  const startMinutes = toMinutes(settings.workdayStart ?? "08:00");
  const configuredEndMinutes = toMinutes(settings.workdayEnd ?? "22:00");
  const endMinutes = configuredEndMinutes > startMinutes
    ? configuredEndMinutes
    : startMinutes + 60;
  const targetEntry=focusedTarget?.kind==="entry"&&focusedTarget.date===selectedDate?focusedTarget.entry:null;
  const targetTime=targetEntry?toMinutes(targetEntry.time):NaN;
  const visualStartMinutes = Math.min(startMinutes - 60,Number.isFinite(targetTime)?Math.floor(targetTime/60)*60:startMinutes-60);
  const visualEndMinutes = Math.max(endMinutes + 60,Number.isFinite(targetTime)?Math.ceil((targetTime+Math.max(Number(targetEntry.duration)||15,15))/60)*60:endMinutes+60);
  const slotMinutes = Number(settings.calendarSlotMinutes) || 15;
  const gridSlotMinutes = 15;
  const minutesInDay = visualEndMinutes - visualStartMinutes;
  const slotHeight = QUARTER_HEIGHT;
  const scheduleHeaderHeight = isMobile
    ? MOBILE_SCHEDULE_HEADER_HEIGHT
    : DESKTOP_SCHEDULE_HEADER_HEIGHT;
  const gridHeight = (minutesInDay / gridSlotMinutes) * slotHeight;
  const startHour = Math.floor(visualStartMinutes / 60);
  const endHour = Math.ceil(visualEndMinutes / 60);
  const dayEntries = useMemo(
    () =>
      entries
        .filter(
          (entry) => normalizeCalendarEntryDate(entry.date) === selectedDate,
        )
        .filter((entry) => settings.calendarShowTasks || entry.kind !== "task"),
    [entries, selectedDate, settings.calendarShowTasks],
  );
  const calendarMasters = useMemo(() => {
    if (employees.length > 0) {
      const working = employees.filter((employee) =>
        isEmployeeAvailableOnDate(employee, selectedDate),
      );
      if (working.length > 0) {
        const needed=getEntryMasters(targetEntry);
        const missing=needed.filter(name=>!working.some(employee=>employee.name===name));
        return [...working,...missing.map((name,index)=>employees.find(employee=>employee.name===name)??{
          id:`focus-master-${name}`,name,color:employeeAccentPalette[index%employeeAccentPalette.length],shiftStart:settings.workdayStart,shiftEnd:settings.workdayEnd
        })];
      }
    }

    const entryMasters = Array.from(
      new Set(dayEntries.map((entry) => entry.master).filter(Boolean)),
    );

    if (entryMasters.length > 0) {
      return entryMasters.map((name, index) => ({
        id: `entry-master-${name}`,
        name,
        color: employeeAccentPalette[index % employeeAccentPalette.length],
        shiftStart: settings.workdayStart,
        shiftEnd: settings.workdayEnd,
      }));
    }

    return [
      {
        id: "calendar-master-placeholder",
        name: "Без мастера",
        color: employeeAccentPalette[0],
        shiftStart: settings.workdayStart,
        shiftEnd: settings.workdayEnd,
      },
    ];
  }, [dayEntries, employees, selectedDate, settings.workdayEnd, settings.workdayStart,targetEntry]);
  const pendingRequests=useMemo(()=>getCalendarPendingRequests(waitlistEntries,selectedDate,calendarMasters,visualStartMinutes,visualEndMinutes),[waitlistEntries,selectedDate,calendarMasters,visualStartMinutes,visualEndMinutes]);
  const selectedRequest=waitlistEntries.find(entry=>String(entry.id)===String(requestId)&&isWaitlistEntryBookable(entry))??null;
  const visitEntries = dayEntries.filter((entry) => entry.kind === "visit");
  const activeVisitEntries = visitEntries.filter(
    (entry) => isEntryActive(entry, selectedDate, now),
  );
  const completedVisitEntries = visitEntries.filter(
    (entry) =>
      isEntryEnded(entry, selectedDate, now) &&
      !["cancelled", "no_show"].includes(entry.status),
  );
  const visibleReminderEntries = (
    reminderFilter === "active" ? activeVisitEntries : visitEntries
  ).sort((first, second) => String(first.time).localeCompare(String(second.time)));
  const employeeAccentByName = useMemo(
    () =>
      new Map(
        calendarMasters.map((employee, index) => [
          employee.name,
          employee.color || employeeAccentPalette[index % employeeAccentPalette.length],
        ]),
      ),
    [calendarMasters],
  );
  const canManageMaster = (employee) =>
    canManageAll || (ownEmployeeId && Number(employee.id) === Number(ownEmployeeId));
  const canManageMasterName = (master) => {
    const employee = calendarMasters.find((item) => item.name === master);
    return employee ? canManageMaster(employee) : canManageAll;
  };
  const calendarPanelDate = useMemo(
    () => new Date(`${calendarPanelMonth}-01T12:00:00`),
    [calendarPanelMonth],
  );
  const calendarPanelYear = calendarPanelDate.getFullYear();
  const calendarPanelMonthIndex = calendarPanelDate.getMonth();
  const calendarPanelYears = useMemo(
    () => Array.from({length: 11}, (_, index) => calendarPanelYear - 5 + index),
    [calendarPanelYear],
  );
  const calendarPanelDays = useMemo(() => {
    const year = calendarPanelDate.getFullYear();
    const month = calendarPanelDate.getMonth();
    const firstDay = new Date(year, month, 1, 12);
    const startOffset = (firstDay.getDay() + 6) % 7;
    const startDate = new Date(year, month, 1 - startOffset, 12);

    return Array.from({length: 42}, (_, index) => {
      const date = new Date(startDate);
      date.setDate(startDate.getDate() + index);
      return {
        currentMonth: date.getMonth() === month,
        day: date.getDate(),
        value: date.toISOString().slice(0, 10),
      };
    });
  }, [calendarPanelDate]);
  const isToday = selectedDate === getTodayInput();
  const weekDates = useMemo(() => getWeekDates(selectedDate), [selectedDate]);
  const selectCalendarDate = (nextDate) => {
    setFocusedTarget(null);setFocusMessage("");
    if (nextDate !== selectedDate) {
      const direction = nextDate > selectedDate ? "next" : "previous";
      const currentWeek = getWeekDates(selectedDate);
      const nextWeek = getWeekDates(nextDate);
      if (currentWeek[0] !== nextWeek[0]) {
        setMobileWeekTransition({direction, previousDates: currentWeek});
        window.setTimeout(() => setMobileWeekTransition(null), 260);
      }
      setCalendarContentAnimation(null);
      window.clearTimeout(calendarContentAnimationTimerRef.current);
      window.requestAnimationFrame(() => setCalendarContentAnimation(direction));
      calendarContentAnimationTimerRef.current = window.setTimeout(
        () => setCalendarContentAnimation(null),
        220,
      );
    }
    setSelectedDate(nextDate);
    setCalendarPanelMonth(nextDate.slice(0, 7));
  };
  const shiftCalendarPanelMonth = (offset) => {
    const nextDate = new Date(calendarPanelDate);
    nextDate.setMonth(nextDate.getMonth() + offset);
    setCalendarPanelMonth(nextDate.toISOString().slice(0, 7));
  };
  const setCalendarPanelPart = ({month = calendarPanelMonthIndex, year = calendarPanelYear}) => {
    setCalendarPanelMonth(`${year}-${String(month + 1).padStart(2, "0")}`);
    setOpenCalendarPickerMenu(null);
  };
  const currentMinutes = now.getHours() * 60 + now.getMinutes();
  const currentTop =
    ((currentMinutes - visualStartMinutes) / minutesInDay) * gridHeight;
  const nearestUpcomingVisit = [...activeVisitEntries]
    .sort((first, second) => String(first.time).localeCompare(String(second.time)))[0];
  const nextVisitId = nearestUpcomingVisit?.id;

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!openCalendarPickerMenu && !openReminderMenuId && !openEntryMenuId && !mobileViewMenuOpen) {
      return undefined;
    }

    const closeOpenMenus = (event) => {
      const target = event.target;

      if (!target.closest(".nuar-calendar-picker-menu")) {
        setOpenCalendarPickerMenu(null);
      }

      if (!target.closest(".nuar-calendar-reminder-menu")) {
        setOpenReminderMenuId(null);
      }

      if (!target.closest(".nuar-calendar-entry-menu")) {
        setOpenEntryMenuId(null);
      }

      if (!target.closest(".nuar-calendar-mobile-view-menu")) {
        setMobileViewMenuOpen(false);
      }
    };

    document.addEventListener("pointerdown", closeOpenMenus);
    return () => document.removeEventListener("pointerdown", closeOpenMenus);
  }, [mobileViewMenuOpen, openCalendarPickerMenu, openEntryMenuId, openReminderMenuId]);

  const showDayList = isMobile && mobileCalendarView === "list";
  const showScheduleGrid = !isMobile || mobileCalendarView === "grid";
  const showRemindersPanel = showScheduleGrid && !isMobile && remindersVisible;

  useEffect(
    () => () => {
      if (longPressRef.current?.timer) {
        window.clearTimeout(longPressRef.current.timer);
      }
      window.clearTimeout(calendarContentAnimationTimerRef.current);
    },
    [],
  );

  useEffect(() => {
    if (employees.length <= 2 && schedulePanelRef.current) {
      schedulePanelRef.current.scrollLeft = 0;
    }
  }, [employees.length, selectedDate]);

  useLayoutEffect(() => {
    const container = schedulePanelRef.current;

    if (!container || !isMobile) {
      setScheduleViewportWidth(0);
      return undefined;
    }

    const updateScheduleWidth = () => {
      setScheduleViewportWidth(container.clientWidth);
    };

    updateScheduleWidth();

    const resizeObserver = new ResizeObserver(updateScheduleWidth);
    resizeObserver.observe(container);

    return () => resizeObserver.disconnect();
  }, [isMobile, showScheduleGrid]);

  useLayoutEffect(() => {
    if (!showScheduleGrid || alertFocus?.type==="calendar" || focusedTarget?.kind==="entry" || focusedTarget?.kind==="request") return;

    const container = schedulePanelRef.current;
    const scrollTargetKey = nearestUpcomingVisit
      ? `visit-${nearestUpcomingVisit.id}-${nearestUpcomingVisit.time}`
      : isToday
        ? "now"
        : "workday-start";
    const scrollKey = `${selectedDate}-${isMobile ? "mobile" : "desktop"}-${scrollTargetKey}`;

    if (!container || autoScrolledNowLineRef.current === scrollKey) return;

    autoScrolledNowLineRef.current = scrollKey;

    window.requestAnimationFrame(() => {
      const targetMinutes = nearestUpcomingVisit
        ? toMinutes(nearestUpcomingVisit.time)
        : isToday
          ? currentMinutes
          : startMinutes;
      const targetPosition =
        scheduleHeaderHeight +
        ((targetMinutes - visualStartMinutes) / minutesInDay) * gridHeight;
      const contextAbove = nearestUpcomingVisit
        ? 4 * slotHeight
        : container.clientHeight * 0.42;
      const targetTop = targetPosition - contextAbove;
      const maxScrollTop = Math.max(0, container.scrollHeight - container.clientHeight);

      container.scrollTop = Math.max(0, Math.min(targetTop, maxScrollTop));
    });
  }, [
    alertFocus?.type,
    focusedTarget,
    currentMinutes,
    gridHeight,
    isMobile,
    isToday,
    minutesInDay,
    nearestUpcomingVisit,
    scheduleHeaderHeight,
    selectedDate,
    showScheduleGrid,
    slotHeight,
    startMinutes,
    visualStartMinutes,
  ]);

  useLayoutEffect(()=>{
    if(!focusedTarget||!showScheduleGrid||focusedTarget.date!==selectedDate||focusScrollRef.current===focusedTarget)return;
    if(focusedTarget.kind!=="entry"&&focusedTarget.kind!=="request")return;
    const container=schedulePanelRef.current;
    if(!container)return;
    const id=focusedTarget.kind==="request"?`request-${focusedTarget.request.id}`:String(focusedTarget.entry.id);
    const candidates=[...container.querySelectorAll("[data-calendar-focus-id]")].filter(node=>node.dataset.calendarFocusId===id);
    const node=candidates.find(node=>node.dataset.calendarFocusMaster===focusedTarget.entry?.master)||candidates[0];
    if(!node){
      if(focusedTarget.kind==="request"&&!pendingRequests.positioned.some(item=>String(item.pendingRequest.id)===String(focusedTarget.request.id))){
        const timer=window.setTimeout(()=>{
          focusScrollRef.current=focusedTarget;
          setRequestId(focusedTarget.request.id);
        },0);
        return ()=>window.clearTimeout(timer);
      }
      return;
    }
    const frame=window.requestAnimationFrame(()=>{
      if(!node.isConnected)return;
      const rect=node.getBoundingClientRect(),bounds=container.getBoundingClientRect();
      container.scrollTop+=rect.top-bounds.top-scheduleHeaderHeight-32;
      container.scrollLeft+=rect.left-bounds.left-MOBILE_TIME_AXIS_WIDTH-8;
      focusScrollRef.current=focusedTarget;
    });
    return ()=>window.cancelAnimationFrame(frame);
  },[focusedTarget,selectedDate,showScheduleGrid,calendarMasters,pendingRequests,scheduleHeaderHeight,scheduleViewportWidth]);

  const getDragPosition = ({active, delta, over}) => {
    const entry = active.data.current?.entry;

    if (!entry) return null;

    const minuteDelta = Math.round((delta.y / slotHeight) * slotMinutes);
    const nextMinutes = toMinutes(entry.time) + minuteDelta;
    const time = toTime(nextMinutes, startMinutes, endMinutes, 1);

    return {
      entry,
      endTime: toClockTime(
        Math.min(endMinutes, toMinutes(time) + Number(entry.duration || 0)),
      ),
      master: over?.data.current?.master ?? entry.master,
      time,
    };
  };

  const clearSlotLongPress = () => {
    if (longPressRef.current?.timer) {
      window.clearTimeout(longPressRef.current.timer);
    }
    longPressRef.current = null;
  };

  const getSlotFromPointer = (event, employeeName) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const rawMinutes =
      visualStartMinutes +
      ((event.clientY - rect.top) / gridHeight) * minutesInDay;

    return {
      date: selectedDate,
      master: employeeName,
      time: toTime(
        Math.round(rawMinutes / slotMinutes) * slotMinutes,
        startMinutes,
        endMinutes,
        slotMinutes,
      ),
    };
  };

  const mobileVisibleMasterCount = Math.max(1, Math.min(calendarMasters.length, 2));
  const mobileMasterWidth = scheduleViewportWidth
    ? Math.max(
      MOBILE_MIN_MASTER_WIDTH,
      (scheduleViewportWidth - MOBILE_TIME_AXIS_WIDTH) / mobileVisibleMasterCount,
    )
    : null;

  const startSlotLongPress = (event, employeeName) => {
    if (event.isPrimary === false || (event.button !== undefined && event.button !== 0)) return;
    if (isEntryPointerTarget(event.target)) return;

    const slot = getSlotFromPointer(event, employeeName);
    clearSlotLongPress();
    longPressRef.current = {
      startX: event.clientX,
      startY: event.clientY,
      timer: window.setTimeout(() => {
        pendingSlotClickGateRef.current.reset();
        setPendingSlot(slot);
        longPressRef.current = null;
      }, 520),
    };
  };

  const moveSlotLongPress = (event) => {
    if (!longPressRef.current) return;

    const distance = Math.hypot(
      event.clientX - longPressRef.current.startX,
      event.clientY - longPressRef.current.startY,
    );

    if (distance > 10) {
      clearSlotLongPress();
    }
  };

  const startMobileWeekSwipe = ({clientX, clientY}) => {
    mobileWeekSwipeRef.current = {
      startX: clientX,
      startY: clientY,
    };
  };

  const endMobileWeekSwipe = ({clientX, clientY}) => {
    const swipe = mobileWeekSwipeRef.current;
    mobileWeekSwipeRef.current = null;

    if (!swipe) return;

    const deltaX = clientX - swipe.startX;
    const deltaY = clientY - swipe.startY;

    if (Math.abs(deltaX) < 38 || Math.abs(deltaX) < Math.abs(deltaY) * 1.4) return;

    const direction = deltaX < 0 ? "next" : "previous";

    suppressMobileWeekClickRef.current = true;
    selectCalendarDate(getAdjacentWeekStart(selectedDate, direction));
    window.setTimeout(() => {
      suppressMobileWeekClickRef.current = false;
    }, 260);
  };

return (
    <section className="nuar-calendar flex flex-col flex-1 gap-3 min-h-0">
      {isMobile ? (
        <header className="nuar-calendar-mobile-header is-below-app-header">
          <MobileHeaderContent title="Календарь" />
          <div className="nuar-calendar-mobile-view-menu">
            <IconButton
              aria-expanded={mobileViewMenuOpen}
              aria-haspopup="menu"
              className="nuar-calendar-mobile-menu-trigger"
              icon="moreVertical"
              label="Вид календаря"
              size="md"
              variant="ghost"
              onClick={() => setMobileViewMenuOpen((current) => !current)}
            />
            {mobileViewMenuOpen ? (
              <div className="nuar-calendar-mobile-view-popover" role="menu">
                <button
                  className={mobileCalendarView === "grid" ? "is-active" : ""}
                  role="menuitemradio"
                  aria-checked={mobileCalendarView === "grid"}
                  type="button"
                  onClick={() => {
                    setMobileCalendarView("grid");
                    setMobileViewMenuOpen(false);
                  }}
                >
                  <AppIcon name="calendar" size="sm" />
                  <span>Расписание</span>
                  {mobileCalendarView === "grid" ? <AppIcon name="check" size="sm" /> : null}
                </button>
                <button
                  className={mobileCalendarView === "list" ? "is-active" : ""}
                  role="menuitemradio"
                  aria-checked={mobileCalendarView === "list"}
                  type="button"
                  onClick={() => {
                    setMobileCalendarView("list");
                    setMobileViewMenuOpen(false);
                  }}
                >
                  <AppIcon name="list" size="sm" />
                  <span>Список</span>
                  {mobileCalendarView === "list" ? <AppIcon name="check" size="sm" /> : null}
                </button>
              </div>
            ) : null}
          </div>

          <div className="nuar-calendar-mobile-date-nav">
            <IconButton
              icon="chevronLeft"
              label="Предыдущий день"
              size="sm"
              variant="ghost"
              onClick={() => selectCalendarDate(shiftDate(selectedDate, -1))}
            />
            <label className="nuar-calendar-mobile-date-picker">
              <span>{isToday ? "Сегодня" : toDisplayDate(selectedDate)}</span>
              <small>{toMobileWeekday(selectedDate)}</small>
              <input
                aria-label="Выбрать дату в календаре"
                type="date"
                value={selectedDate}
                onChange={(event) => {
                  if (event.target.value) selectCalendarDate(event.target.value);
                }}
              />
            </label>
            <IconButton
              icon="chevronRight"
              label="Следующий день"
              size="sm"
              variant="ghost"
              onClick={() => selectCalendarDate(shiftDate(selectedDate, 1))}
            />
          </div>

        </header>
      ) : (
        <PageHeader
          className="nuar-calendar-header"
          description={`${visitEntries.length} визитов запланировано`}
          headerActions={
            <div className="nuar-calendar-actions flex items-center gap-2">
            <div className="nuar-calendar-date-nav flex items-center gap-1.5">
              <IconButton
                className="nuar-calendar-nav-button"
                icon="chevronLeft"
                label="Предыдущий день"
                size="md"
                variant="outline"
                onClick={() => selectCalendarDate(shiftDate(selectedDate, -1))}
              />
              <div className="relative nuar-calendar-date-picker-wrapper">
                <span className="nuar-calendar-date-display cursor-pointer hover:opacity-85 transition-opacity">
                  <b>{toDisplayDate(selectedDate)}</b>
                  <small>{toMobileWeekday(selectedDate)}</small>
                </span>
                <input
                  type="date"
                  value={selectedDate}
                  onChange={(e) => {
                    if (e.target.value) {
                      selectCalendarDate(e.target.value);
                    }
                  }}
                  className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                  style={{ colorScheme: "dark" }}
                  aria-label="Выбрать дату в календаре"
                />
              </div>
              <IconButton
                className="nuar-calendar-nav-button"
                icon="chevronRight"
                label="Следующий день"
                size="md"
                variant="outline"
                onClick={() => selectCalendarDate(shiftDate(selectedDate, 1))}
              />
            </div>
            {!isToday && (
              <Button
                className="nuar-calendar-today-button"
                size="sm"
                variant="outline"
                onClick={() => selectCalendarDate(getTodayInput())}
              >
                Сегодня
              </Button>
            )}
            {!remindersVisible && !showDayList && (
              <IconButton
                className="nuar-calendar-feed-button"
                icon="chevronLeft"
                label="Открыть ленту дня"
                size="md"
                variant="outline"
                onClick={() => setRemindersVisible(true)}
              />
            )}
            <IconButton
              className={overlayOpen ? "hidden" : ""}
              icon={remindersVisible ? "x" : "clipboardCheck"}
              label={remindersVisible ? "Скрыть ленту дня" : "Открыть ленту дня"}
              size="md"
              variant="outline"
              onClick={() => setRemindersVisible((current) => !current)}
            />
            <Button
              className={`nuar-calendar-add-button ${
                overlayOpen || remindersVisible ? "hidden" : ""
              }`}
              leftIcon="plus"
              size="sm"
              variant="primary"
              onClick={() => onAdd({date: selectedDate})}
            >
              Добавить
            </Button>
          </div>
        }
        title="Календарь"
        />
      )}

      <div
        className={`mobile-calendar-week hidden max-md:block ${
          mobileWeekTransition ? `is-sliding-${mobileWeekTransition.direction}` : ""
        }`}
        aria-label="Дни недели"
        ref={weekCarouselRef}
        onPointerCancel={() => {
          mobileWeekSwipeRef.current = null;
        }}
        onPointerDown={(event) => startMobileWeekSwipe(event)}
        onPointerUp={(event) => endMobileWeekSwipe(event)}
      >
        <div className="mobile-calendar-week-track">
        {(mobileWeekTransition
          ? mobileWeekTransition.direction === "next"
            ? [mobileWeekTransition.previousDates, weekDates]
            : [weekDates, mobileWeekTransition.previousDates]
          : [weekDates]
        ).map((dates, pageIndex) => (
          <div className="mobile-calendar-week-page" key={`${dates[0]}-${pageIndex}`}>
          {dates.map((date) => {
          const today = date === getTodayInput();
          const dayIndex = (new Date(`${date}T12:00:00`).getDay() + 6) % 7;
          const isSelected = date === selectedDate;
            return (
            <button
              className={`${isSelected ? "selected" : ""} ${today ? "today" : ""}`}
              data-date={date}
              aria-label={toMobileWeekday(date)}
              aria-pressed={isSelected}
              key={date}
              type="button"
              onClick={() => {
                if (suppressMobileWeekClickRef.current) return;
                selectCalendarDate(date);
              }}
            >
              <span>
                {["ПН", "ВТ", "СР", "ЧТ", "ПТ", "СБ", "ВС"][dayIndex]}
              </span>
              <b>
                {Number(date.slice(-2))}
              </b>
            </button>
            );
          })}
          </div>
        ))}
        </div>
      </div>

      {isMobile && !isToday && (
        <Button
          className={`nuar-calendar-floating-today ${
            overlayOpen ? "hidden" : ""
          }`}
          size="sm"
          variant="subtle"
          onClick={() => selectCalendarDate(getTodayInput())}
        >
          Сегодня
        </Button>
      )}

      {focusMessage&&<div role="status" className="calendar-deep-link-message">
        <span>{focusMessage}</span>
        {focusedTarget?.kind==="request-unavailable"&&focusedTarget.request&&<Button size="sm" variant="link" onClick={()=>onOpenRequests?.(focusedTarget.request.id)}>История заявки</Button>}
        <IconButton icon="x" label="Закрыть сообщение" variant="ghost" onClick={()=>setFocusMessage("")}/>
      </div>}
      {pendingRequests.unplaced.length>0?<Button className="nuar-calendar-unplaced-requests" variant="secondary" leftIcon="info" onClick={()=>onOpenRequests?.()}>{pendingRequests.unplaced.length} заявок требуют выбора мастера или времени</Button>:null}
      <div
        className={`nuar-calendar-layout gap-3 flex-1 items-stretch min-h-0 ${
          calendarContentAnimation ? `is-changing-date-${calendarContentAnimation}` : ""
        } ${
          showDayList
            ? "flex flex-col"
            : `grid ${remindersVisible ? "grid-cols-[1fr_320px]" : "grid-cols-[1fr]"}`
        }`}
      >
        {showDayList && (
          <div className="nuar-calendar-day-list flex-1 w-full min-w-0 overflow-y-auto px-4 pb-20">
            <CalendarDayList
              clients={clients}
              entries={dayEntries}
              pendingRequests={pendingRequests.positioned}
              onOpenRequest={entry=>setRequestId(entry.id)}
              nextVisitId={nextVisitId}
              onAdd={() => onAdd({date: selectedDate})}
              onDelete={onDelete}
              onEdit={onEdit}
              onRemind={onRemind}
              onStatus={onStatus}
              onViewClient={openClientEntry}
              onViewReserved={setViewedReservedEntry}
            />
          </div>
        )}
        {showScheduleGrid && (
          <DndContext
            sensors={sensors}
            onDragStart={() => {
              clearSlotLongPress();
              setPendingSlot(null);
            }}
            onDragCancel={() => {
              clearSlotLongPress();
              setDragPreview(null);
              setPendingSlot(null);
            }}
            onDragMove={(event) => {
              const position = getDragPosition(event);
              setDragPreview(position && canManageMasterName(position.master) ? position : null);
            }}
            onDragEnd={(event) => {
              const position = getDragPosition(event);
              clearSlotLongPress();
              setDragPreview(null);
              setPendingSlot(null);
              if (position && canManageMasterName(position.master)) {
                onMove(position.entry.id, {master: position.master, time: position.time});
              }
            }}
          >
            <section
              className="nuar-calendar-schedule min-w-0 min-h-0 max-h-full overflow-auto p-0 overscroll-contain scrollbar-thin"
              ref={schedulePanelRef}
            >
              {isMobile && dayEntries.length === 0 && pendingRequests.positioned.length===0 && (
                <div className="nuar-calendar-empty-day" aria-live="polite">
                  <AppIcon name="calendar" size="lg" />
                  <strong>На выбранный день визитов пока нет</strong>
                  <span>Нажмите на свободное время, чтобы создать запись</span>
                </div>
              )}
              <div
                className={`nuar-calendar-grid grid select-none ${
                  isMobile ? "w-full min-w-0" : "min-w-[700px]"
                }`}
                style={{
                  gridTemplateColumns: isMobile
                    ? `var(--calendar-time-axis-width, ${MOBILE_TIME_AXIS_WIDTH}px) repeat(${calendarMasters.length}, minmax(var(--mobile-master-width), var(--mobile-master-width)))`
                    : `var(--calendar-time-axis-width, 58px) repeat(${calendarMasters.length}, minmax(190px, 1fr))`,
                  width: isMobile ? "max-content" : "100%",
                  minWidth: "100%",
                  "--master-count": calendarMasters.length,
                  "--calendar-time-axis-width": isMobile ? `${MOBILE_TIME_AXIS_WIDTH}px` : "58px",
                  "--mobile-master-width": mobileMasterWidth
                    ? `${mobileMasterWidth}px`
                    : `max(${MOBILE_MIN_MASTER_WIDTH}px, calc((100vw - var(--calendar-time-axis-width, ${MOBILE_TIME_AXIS_WIDTH}px)) / 2))`,
                  "--schedule-height": `${gridHeight}px`,
                  "--schedule-hour-height": `${4 * slotHeight}px`,
                }}
              >
                <div
                  className="nuar-calendar-time-axis sticky left-0 z-10"
                  style={{height: `${gridHeight + scheduleHeaderHeight}px`, paddingTop: 0}}
                >
                  <div className="schedule-quarter-lines absolute inset-0 z-0 pointer-events-none" aria-hidden="true">
                    {Array.from(
                      {length: (endHour - startHour) * 4},
                      (_, index) => (
                        <i
                          className={`absolute right-0 left-0 ${
                            index % 4 === 0 ? "is-hour hour" : "is-quarter"
                          }`}
                          key={index}
                          style={{top: index * slotHeight + scheduleHeaderHeight}}
                        />
                      ),
                    )}
                  </div>
                  {Array.from({length: endHour - startHour}, (_, index) => {
                    const hourTop = scheduleHeaderHeight + index * 4 * slotHeight;

                    return (
                      <div
                        className="absolute right-0 left-0"
                        style={{top: hourTop}}
                        key={index}
                      >
                        <strong>
                          {String(startHour + index).padStart(2, "0")}:00
                        </strong>
                        <span
                          className="nuar-calendar-minute-label"
                          style={{top: `${1 * slotHeight}px`}}
                        >
                          15
                        </span>
                        <span
                          className="nuar-calendar-minute-label"
                          style={{top: `${2 * slotHeight}px`}}
                        >
                          30
                        </span>
                        <span
                          className="nuar-calendar-minute-label"
                          style={{top: `${3 * slotHeight}px`}}
                        >
                          45
                        </span>
                      </div>
                    );
                  })}
                  <div
                    className="absolute right-0 left-0"
                    style={{top: scheduleHeaderHeight + (endHour - startHour) * 4 * slotHeight}}
                  >
                    <strong>
                      {String(endHour).padStart(2, "0")}:00
                    </strong>
                  </div>
                </div>
                {calendarMasters.map((employee, empIndex) => (
                  <div className="nuar-calendar-master min-w-0" key={employee.id}>
                    <header className="nuar-calendar-master-header sticky top-0 z-12">
                      <strong>
                        <span
                          className="nuar-calendar-master-dot"
                          style={{backgroundColor: employeeAccentByName.get(employee.name)}}
                          aria-hidden="true"
                        />
                        {employee.name}
                      </strong>
                      {(() => {
                        const shift = getEmployeeShiftForDate(employee, selectedDate, {
                          end: settings.workdayEnd || "22:00",
                          start: settings.workdayStart || "08:00",
                        });
                        return <span>{shift.start}–{shift.end}</span>;
                      })()}
                    </header>
                    <DroppableScheduleColumn
                      master={employee.name}
                      onPointerCancel={canManageMaster(employee) ? clearSlotLongPress : undefined}
                      onPointerDown={canManageMaster(employee)
                        ? (event) => startSlotLongPress(event, employee.name)
                        : undefined}
                      onPointerMove={canManageMaster(employee) ? moveSlotLongPress : undefined}
                      onPointerUp={canManageMaster(employee) ? clearSlotLongPress : undefined}
                    >
                      {(() => {
                        const shift = getEmployeeShiftForDate(employee, selectedDate, {
                          end: settings.workdayEnd,
                          start: settings.workdayStart,
                        });
                        const shiftStart = Math.max(visualStartMinutes, toMinutes(shift.start));
                        const shiftEnd = Math.min(visualEndMinutes, toMinutes(shift.end));
                        const topHeight =
                          (Math.max(0, shiftStart - visualStartMinutes) / minutesInDay) * gridHeight;
                        const bottomTop =
                          (Math.max(0, shiftEnd - visualStartMinutes) / minutesInDay) * gridHeight;

                        return (
                          <>
                            {topHeight > 0 && (
                              <div
                                className="schedule-off-hours schedule-off-hours-before absolute right-0 left-0 z-1 pointer-events-none"
                                style={{height: topHeight, top: 0}}
                              />
                            )}
                            {bottomTop < gridHeight && (
                              <div
                                className="schedule-off-hours schedule-off-hours-after absolute right-0 left-0 z-1 pointer-events-none"
                                style={{height: gridHeight - bottomTop, top: bottomTop}}
                              />
                            )}
                          </>
                        );
                      })()}
                      {settings.calendarNowLineVisible && isToday && currentTop >= 0 && currentTop <= gridHeight && (
                        <div className="nuar-calendar-now-line absolute right-0 left-0 z-5 pointer-events-none" style={{top: currentTop}}>
                          {empIndex === 0 && (
                            <>
                              <i className="nuar-calendar-now-dot absolute rounded-full" />
                              <span className="nuar-calendar-now-label absolute">
                                {toTime(currentMinutes, startMinutes, endMinutes, slotMinutes)}
                              </span>
                            </>
                          )}
                        </div>
                      )}
                      <div className="schedule-quarter-lines absolute inset-0 z-3 pointer-events-none" aria-hidden="true">
                        {Array.from(
                          {length: (minutesInDay / gridSlotMinutes)},
                          (_, index) => (
                            <i
                              className={`absolute right-0 left-0 ${
                                index % 4 === 0 ? "is-hour hour" : "is-quarter"
                              }`}
                              key={index}
                              style={{top: index * slotHeight}}
                            />
                          ),
                        )}
                      </div>
                      {layoutOverlappingEntries(
                        [...dayEntries,...pendingRequests.positioned]
                          .filter((entry) => isEntryForMaster(entry, employee.name))
                          .map((entry) => ({...entry, __displayMaster: employee.name})),
                      ).map((entry) => {
                        const displayedEntry =
                          dragPreview?.entry.id === entry.id
                            ? {...entry, time: dragPreview.time}
                            : entry;
                        const ended = isEntryEnded(entry, selectedDate, now);
                        const activeVisit = isEntryActive(entry, selectedDate, now);
                        const displayStatus = getCalendarVisitDisplayStatus(entry, now, selectedDate);
                        const top =
                          ((toMinutes(entry.time) - visualStartMinutes) / minutesInDay) *
                          gridHeight;
                        const height = Math.max(
                          (Number(entry.duration) / minutesInDay) * gridHeight,
                          slotHeight,
                        );

                        if(entry.kind==="pending-request")return <button
                          key={entry.id} type="button" aria-label={`Заявка: ${entry.client}, ${entry.time}, ожидает подтверждения`}
                          className={`nuar-calendar-entry-block nuar-calendar-pending-request ${isFocusedRequest(entry.pendingRequest.id)?"calendar-deep-link-focus":""}`}
                          data-calendar-focus-id={entry.id}
                          onPointerDown={event=>event.stopPropagation()}
                          onClick={event=>{event.stopPropagation();setRequestId(entry.pendingRequest.id);}}
                          style={{left:`calc((100% / ${entry.overlapCount||1}) * ${entry.overlapColumn||0} + 4px)`,width:`calc(100% / ${entry.overlapCount||1} - 8px)`,height,top}}>
                          <span className="nuar-calendar-request-label"><b aria-hidden="true">!</b> Заявка</span>
                          <strong>{entry.client}</strong><span>{entry.time}–{getEntryEndTime(entry)}</span>
                          <small>{entry.service}</small>
                        </button>;
                        return (
                          <DraggableScheduleEntry
                            className={`nuar-calendar-entry-block ${
                              entry.kind === "task" ? "border-dashed" : "border-solid"
                            } ${ended ? "opacity-80" : ""} ${
                              isFocusedEntry(entry.id) ? "calendar-deep-link-focus" : ""
                            } ${height <= 44 ? "is-compact" : ""}`}
                            disabled={entry.restricted === true || entry.__displayMaster !== entry.master}
                            domId={`alert-focus-calendar-${entry.id}-${entry.__displayMaster}`}
                            entry={entry}
                            key={`${entry.id}-${entry.__displayMaster}`}
                            onOpen={(item) => {
                              if (item.restricted === true) return;
                              if (item.kind === "visit") {
                                openClientEntry(item);
                                return;
                              }
                              if (item.kind === "reserved") {
                                setViewedReservedEntry(item);
                              }
                            }}
                            style={{
                              borderLeftColor: entry.color,
                              backgroundColor: `${entry.color}26`,
                              left: `calc((100% / ${entry.overlapCount || 1}) * ${entry.overlapColumn || 0} + 4px)`,
                              ...(entry.pendingOverlap?{"--overlap-count":entry.overlapCount}:{}),
                              height,
                              top,
                            }}
                          >
                            {entry.kind === "visit" && entry.restricted !== true && getBookingChannel(entry) === "Booksy Boost" && (
                                <span role="img" aria-label="Booksy Boost" title="Booksy Boost" className="nuar-calendar-booksy-badge absolute top-1.5 right-6 inline-flex w-4 h-4 items-center justify-center rounded-full pointer-events-none z-10">
                                  <AppIcon name="rocket" size="xs" strokeWidth={2.4} />
                                </span>
                              )}
                            <div className="nuar-calendar-entry-content">
                              <strong className="nuar-calendar-entry-title">
                                {entry.kind === "visit"
                                  ? entry.restricted === true ? entry.service : resolveClientName(clients, entry)
                                  : entry.title}
                              </strong>
                              <span className="nuar-calendar-entry-time">
                                {displayedEntry.time}–{getEntryEndTime(displayedEntry)}
                              </span>
                              {entry.kind === "visit" && (
                                <small className="nuar-calendar-entry-service">
                                  {getEntryServiceLabel(entry)}
                                </small>
                              )}
                              {entry.kind === "visit" && entry.restricted !== true && (
                                <small
                                  className={`nuar-calendar-entry-money ${
                                    getVisitDebt(entry) > 0 ? "is-debt" : "is-paid"
                                  }`}
                                >
                                  {getEntryMoneyLabel(entry)}
                                </small>
                              )}
                              {entry.kind === "visit" && entry.restricted !== true && entry.packageUsageId && (() => {
                                const packageItem = clientPackages.find(
                                  (item) => String(item.id) === String(entry.packageUsageId),
                                );
                                return packageItem ? (
                                  <small className="nuar-calendar-package-label">
                                    Пакет {getPackageVisitProgressLabel(packageItem, entry, entries)}
                                  </small>
                                ) : null;
                              })()}
                              {entry.kind === "visit" && (
                                <b className={`nuar-calendar-status-pill is-${(displayStatus==="confirmed"?"scheduled":displayStatus).replaceAll("_", "-")}`}>
                                  {statusLabels[displayStatus] || statusLabels.scheduled}
                                </b>
                              )}
                            </div>
                            {entry.restricted !== true && <div className="nuar-calendar-entry-menu absolute top-1 right-1 opacity-0 hover:opacity-100 group-hover:opacity-100 focus-within:opacity-100 transition-opacity flex flex-col gap-1 z-10">
                              <IconButton
                                className="nuar-calendar-entry-trigger"
                                icon="moreVertical"
                                label="Действия записи"
                                size="sm"
                                variant="outline"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  setOpenEntryMenuId((current) =>
                                    current === entry.id ? null : entry.id,
                                  );
                                }}
                              />
                              {openEntryMenuId === entry.id && (
                                <div className="nuar-calendar-entry-popover">
                                  {entry.kind === "visit" && activeVisit && (
                                    <Button
                                      className="nuar-calendar-entry-action"
                                      leftIcon="bellRing"
                                      size="sm"
                                      variant="ghost"
                                      onClick={(event) => {
                                        event.stopPropagation();
                                        onRemind(entry);
                                      }}
                                    >
                                      Напомнить
                                    </Button>
                                  )}
                                  {activeVisit && (
                                    <Button
                                      className="nuar-calendar-entry-action is-danger"
                                      leftIcon="ban"
                                      size="sm"
                                      variant="ghost"
                                      onClick={(event) => {
                                        event.stopPropagation();
                                        onStatus(entry, "cancelled");
                                      }}
                                    >
                                      Отменить
                                    </Button>
                                  )}
                                  <Button
                                    className="nuar-calendar-entry-action"
                                    leftIcon="edit"
                                    size="sm"
                                    variant="ghost"
                                    onClick={(event) => {
                                      event.stopPropagation();
                                      onEdit(entry);
                                    }}
                                  >
                                    Редактировать
                                  </Button>
                                  <Button
                                    className="nuar-calendar-entry-action is-danger"
                                    leftIcon="trash"
                                    size="sm"
                                    variant="ghost"
                                    onClick={(event) => {
                                      event.stopPropagation();
                                      onDelete(entry);
                                    }}
                                  >
                                    Удалить
                                  </Button>
                                </div>
                              )}
                            </div>}
                          </DraggableScheduleEntry>
                        );
                      })}
                    </DroppableScheduleColumn>
                  </div>
                ))}
              </div>
            </section>
            {dragPreview && (
              <div className="nuar-calendar-drag-preview fixed right-6 bottom-6 z-50 pointer-events-none">
                <strong>
                  {dragPreview.time}–{dragPreview.endTime}
                </strong>
                <span>{dragPreview.master}</span>
              </div>
            )}
          </DndContext>
        )}

        {showRemindersPanel && (
          <button
            aria-label="Закрыть ленту дня"
            className="nuar-calendar-reminders-backdrop fixed inset-0 z-30 block md:hidden"
            type="button"
            onClick={() => setRemindersVisible(false)}
          />
        )}
        {showRemindersPanel && (
          <aside className="nuar-calendar-reminders p-4 min-h-0 overflow-y-auto flex flex-col gap-3.5 border border-border-soft rounded-2xl bg-window">
            <section className="nuar-calendar-picker p-3 border border-border-soft rounded-xl bg-card" aria-label="Календарь месяца">
              <header>
                <IconButton
                  aria-label="Предыдущий месяц"
                  icon="chevronLeft"
                  size="sm"
                  variant="ghost"
                  onClick={() => shiftCalendarPanelMonth(-1)}
                />
                <div className="nuar-calendar-picker-title">
                  <div className="nuar-calendar-picker-menu">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        setOpenCalendarPickerMenu((current) =>
                          current === "month" ? null : "month",
                        )
                      }
                    >
                      {monthNames[calendarPanelMonthIndex]}
                    </Button>
                    {openCalendarPickerMenu === "month" ? (
                      <div className="nuar-calendar-picker-popover is-month">
                        {monthNames.map((month, index) => (
                          <Button
                            className={index === calendarPanelMonthIndex ? "is-selected" : ""}
                            key={month}
                            size="sm"
                            variant="ghost"
                            onClick={() => setCalendarPanelPart({month: index})}
                          >
                            {month}
                          </Button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                  <div className="nuar-calendar-picker-menu">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        setOpenCalendarPickerMenu((current) =>
                          current === "year" ? null : "year",
                        )
                      }
                    >
                      {calendarPanelYear}
                    </Button>
                    {openCalendarPickerMenu === "year" ? (
                      <div className="nuar-calendar-picker-popover is-year">
                        {calendarPanelYears.map((year) => (
                          <Button
                            className={year === calendarPanelYear ? "is-selected" : ""}
                            key={year}
                            size="sm"
                            variant="ghost"
                            onClick={() => setCalendarPanelPart({year})}
                          >
                            {year}
                          </Button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                </div>
                <IconButton
                  aria-label="Следующий месяц"
                  icon="chevronRight"
                  size="sm"
                  variant="ghost"
                  onClick={() => shiftCalendarPanelMonth(1)}
                />
              </header>
              <div className="nuar-calendar-picker-weekdays" aria-hidden="true">
                {["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"].map((day) => (
                  <span key={day}>{day}</span>
                ))}
              </div>
              <div className="nuar-calendar-picker-grid">
                {calendarPanelDays.map((day) => (
                  <button
                    className={`${day.currentMonth ? "" : "is-muted"} ${
                      day.value === selectedDate ? "is-selected" : ""
                    } ${day.value === getTodayInput() ? "is-today" : ""}`}
                    key={day.value}
                    type="button"
                    onClick={() => selectCalendarDate(day.value)}
                  >
                    {day.day}
                  </button>
                ))}
              </div>
            </section>
            <div className="nuar-calendar-reminders-header flex items-center justify-between pt-3 border-t border-border-soft">
              <div className="flex flex-col gap-0.5">
                <h2 className="text-text-main text-base font-bold tracking-tight m-0">Лента дня</h2>
                <p className="text-text-muted text-xs font-medium m-0">{toDisplayDate(selectedDate)}</p>
              </div>
              <IconButton
                icon="chevronRight"
                label="Скрыть ленту дня"
                size="sm"
                variant="ghost"
                onClick={() => setRemindersVisible(false)}
              />
            </div>
            <div className="nuar-calendar-reminder-stats flex flex-wrap gap-1.5 mt-2.5">
              <span>
                <b>{visitEntries.length}</b> всего
              </span>
              <span>
                <b>{activeVisitEntries.length}</b> активных
              </span>
              <span>
                <b>{completedVisitEntries.length}</b> окончено
              </span>
            </div>
            <div className="nuar-calendar-reminder-filter flex gap-2 mt-2 pb-2 border-b border-border-soft">
              <Button
                className={reminderFilter === "active" ? "is-active" : ""}
                size="sm"
                variant="ghost"
                onClick={() => setReminderFilter("active")}
              >
                Активные
              </Button>
              <Button
                className={reminderFilter === "all" ? "is-active" : ""}
                size="sm"
                variant="ghost"
                onClick={() => setReminderFilter("all")}
              >
                Все
              </Button>
            </div>
            <div className="flex flex-col gap-2 mt-2">
              {visibleReminderEntries.map((entry) => {
                const activeVisit = isEntryActive(entry, selectedDate, now);

                return (
                  <article
                    className={`nuar-calendar-reminder-card ${
                      entry.id === nextVisitId ? "is-next" : ""
                    }`}
                    key={entry.id}
                  >
                    <div className="nuar-calendar-reminder-main">
                      <span className="nuar-calendar-reminder-time">
                        {entry.time}
                      </span>
                      <Button
                        className="nuar-calendar-reminder-client"
                        size="sm"
                        title="Открыть карточку клиента"
                        variant="link"
                        disabled={entry.restricted === true}
                        onClick={() => openClientEntry(entry)}
                      >
                        {entry.restricted === true ? entry.service : resolveClientName(clients, entry)}
                      </Button>
                      <span className={`nuar-calendar-reminder-money ${getVisitDebt(entry) > 0 ? "is-debt" : ""}`}>
                        {getEntryMoneyLabel(entry)}
                      </span>
                    </div>
                    <div className="nuar-calendar-reminder-meta">
                      <span>{getEntryServiceLabel(entry)}</span>
                      <span>{entry.time}–{getEntryEndTime(entry)}</span>
                      <span>{entry.master}</span>
                      <span>{activeVisit ? statusLabels[entry.status] || statusLabels.scheduled : statusLabels[entry.status] || "Окончен"}</span>
                    </div>
                    <div className="nuar-calendar-reminder-menu">
                      <IconButton
                        icon="moreVertical"
                        label="Действия визита"
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          setOpenReminderMenuId((current) =>
                            current === entry.id ? null : entry.id,
                          )
                        }
                      />
                      {openReminderMenuId === entry.id && (
                        <div className="nuar-calendar-reminder-popover">
                          {activeVisit && (
                            <Button
                              leftIcon="message"
                              size="sm"
                              variant="ghost"
                              onClick={() => {
                                setOpenReminderMenuId(null);
                                onRemind(entry);
                              }}
                            >
                              Напомнить
                            </Button>
                          )}
                          <Button
                            leftIcon="edit"
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              setOpenReminderMenuId(null);
                              onEdit(entry);
                            }}
                          >
                            Редактировать
                          </Button>
                          <Button
                            className="is-danger"
                            leftIcon="trash"
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              setOpenReminderMenuId(null);
                              onDelete(entry);
                            }}
                          >
                            Удалить
                          </Button>
                        </div>
                      )}
                    </div>
                  </article>
                );
              })}
              {visibleReminderEntries.length === 0 && (
                <p className="nuar-calendar-reminders-empty">
                  {visitEntries.length === 0 ? "На этот день визитов пока нет." : "Активных визитов больше нет."}
                </p>
              )}
            </div>
          </aside>
        )}
      </div>

      {isMobile && showScheduleGrid && (
        <IconButton
          className={`nuar-calendar-mobile-add-fab ${overlayOpen ? "hidden" : ""}`}
          icon="plus"
          label="Добавить"
          size="lg"
          variant="primary"
          onClick={() => onAdd({date: selectedDate})}
        />
      )}

      {pendingSlot && (
        <div
          className="nuar-calendar-add-backdrop fixed inset-0 z-50 grid place-items-center p-4 select-none"
          role="presentation"
          onPointerDownCapture={(event) => {
            const target = event.target.closest?.(".nuar-calendar-add-option") ||
              (event.target === event.currentTarget ? event.currentTarget : null);
            pendingSlotClickGateRef.current.pointerDown(target, event);
          }}
          onPointerUpCapture={(event) => {
            const target = event.target.closest?.(".nuar-calendar-add-option") ||
              (event.target === event.currentTarget ? event.currentTarget : null);
            pendingSlotClickGateRef.current.pointerUp(target, event);
          }}
          onPointerCancelCapture={(event) => pendingSlotClickGateRef.current.pointerCancel(event)}
          onKeyDownCapture={(event) => {
            const button = event.target.closest?.(".nuar-calendar-add-option");
            if (button) pendingSlotClickGateRef.current.keyDown(button, event);
          }}
          onClickCapture={(event) => {
            const target = event.target.closest?.(".nuar-calendar-add-option") ||
              (event.target === event.currentTarget ? event.currentTarget : null);
            if (!target || !pendingSlotClickGateRef.current.consume(target)) {
              event.preventDefault();
              event.stopPropagation();
            }
          }}
          onClick={() => setPendingSlot(null)}
        >
          <section
            aria-label="Добавить запись"
            className="nuar-calendar-add-popover"
            role="dialog"
            onClick={(event) => event.stopPropagation()}
          >
            <Button
              className="nuar-calendar-add-option"
              leftIcon={<AppIcon name="calendarPlus" size="md" />}
              variant="ghost"
              onClick={() => {
                onAdd({...pendingSlot, kind: "visit"});
                setPendingSlot(null);
              }}
            >
              <span>
                <strong>Новый визит</strong>
                <small>Записать клиента</small>
              </span>
            </Button>
            <Button
              className="nuar-calendar-add-option"
              leftIcon={<AppIcon name="ban" size="md" />}
              variant="ghost"
              onClick={() => {
                onAdd({...pendingSlot, kind: "reserved"});
                setPendingSlot(null);
              }}
            >
              <span>
                <strong>Зарезервировать время</strong>
                <small>Закрыть слот без клиента</small>
              </span>
            </Button>
          </section>
        </div>
      )}
      <WaitlistDetailDrawer key={requestId??"closed-request"} isOpen={Boolean(selectedRequest)} entry={selectedRequest} clientProfiles={clients}
        fromCalendar onBook={entry=>onBookRequest?.(entry,null,true)??false}
        onReject={onRejectRequest} onMessage={onMessageRequest} onClose={()=>setRequestId(null)}/>
      {viewedClientEntry && (
        <ClientCalendarCard
          client={viewedClientEntry.clientId != null && viewedClientEntry.clientId !== ""
            ? findClientById(clients, viewedClientEntry.clientId)
            : findClientByName(clients, viewedClientEntry.client)}
          clientName={resolveClientName(clients, viewedClientEntry)}
          currentEntry={viewedClientEntry}
          earningVisit={visits.find(
            (visit) =>
              String(visit.id) === String(viewedClientEntry.visitId) ||
              String(visit.calendarEntryId) === String(viewedClientEntry.id),
          )}
          isMobile={isMobile}
          onAdd={() => {
            onAdd({date: selectedDate, client: resolveClientName(clients, viewedClientEntry), clientId: viewedClientEntry.clientId});
            setViewedClientEntry(null);
          }}
          onClose={() => setViewedClientEntry(null)}
          onEdit={() => {
            onEdit(viewedClientEntry);
            setViewedClientEntry(null);
          }}
          onComplete={onComplete&&canCloseVisit(viewedClientEntry,now)?()=>{onComplete(viewedClientEntry);setViewedClientEntry(null);}:undefined}
          onNoShow={canCloseVisit(viewedClientEntry,now)?()=>{onStatus(viewedClientEntry,"no_show");setViewedClientEntry(null);}:undefined}
          onCancel={() => {
            onStatus(viewedClientEntry, "cancelled");
            setViewedClientEntry(null);
          }}
          onDelete={() => {
            onDelete(viewedClientEntry);
            setViewedClientEntry(null);
          }}
          onRemind={() => {onRemind(viewedClientEntry);setViewedClientEntry(null);}}
          now={now}
        />
      )}
      {viewedReservedEntry && (
        <ReservedCalendarCard
          entry={viewedReservedEntry}
          isMobile={isMobile}
          onClose={() => setViewedReservedEntry(null)}
          onDelete={() => {
            onDelete(viewedReservedEntry);
            setViewedReservedEntry(null);
          }}
          onEdit={() => {
            onEdit(viewedReservedEntry);
            setViewedReservedEntry(null);
          }}
          onConvertToVisit={() => {
            onEdit({
              ...viewedReservedEntry,
              kind: "visit",
              client: viewedReservedEntry.title,
            });
            setViewedReservedEntry(null);
          }}
        />
      )}
    </section>
  );
}

function ClientCalendarCard({
  client,
  clientName,
  currentEntry,
  earningVisit,
  isMobile,
  onAdd,
  onClose,
  onEdit,
  onComplete,
  onNoShow,
  onCancel,
  onDelete,
  onRemind,
  now,
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef(null);

  useEffect(() => {
    if (!menuOpen) return;
    const handleOutsideClick = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("touchstart", handleOutsideClick);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("touchstart", handleOutsideClick);
    };
  }, [menuOpen]);

  const entryStatus =
    statusLabels[currentEntry.status] ||
    (currentEntry.status === "completed" ? "Окончен" : statusLabels.scheduled);
  const canCancel = !["cancelled", "no_show"].includes(currentEntry.status);
  const duration = Number(currentEntry.duration || 0);
  const serviceAmount =
    currentEntry.amount !== undefined &&
    currentEntry.amount !== null &&
    String(currentEntry.amount).trim() !== ""
      ? formatMoney(currentEntry.amount)
      : "—";
  const paymentTotal = getEntryMoneyLabel(currentEntry);
  const hasDebt = getVisitDebt(currentEntry) > 0;
  const note = String(currentEntry.note || "").trim();
  const employeeEarnings = Array.isArray(earningVisit?.employeeEarnings) && earningVisit.employeeEarnings.length > 0
    ? earningVisit.employeeEarnings
    : earningVisit?.employeeEarning
      ? [earningVisit.employeeEarning]
      : [];
  const clientContact = client?.phone || currentEntry.phone || "Телефон не указан";
  if (isMobile) return (
    <MobileCalendarVisitDetails
      clientName={clientName}
      clientContact={clientContact}
      canMessage={Boolean(client)}
      entry={currentEntry}
      serviceName={getEntryServiceLabel(currentEntry)}
      endTime={getEntryEndTime(currentEntry)}
      employeeEarnings={employeeEarnings}
      now={now}
      onAdd={onAdd}
      onClose={onClose}
      onEdit={onEdit}
      onComplete={onComplete}
      onNoShow={onNoShow}
      onCancel={onCancel}
      onDelete={onDelete}
      onRemind={onRemind}
    />
  );
  const visitMeta = [
    {
      icon: "userRound",
      label: "Мастер",
      value: currentEntry.master || "—",
      detail: currentEntry.commissionType || "Без комиссии",
    },
    {
      icon: "phone",
      label: "Клиент",
      value: clientName,
      detail: `${clientContact}${currentEntry.payment ? ` · ${currentEntry.payment}` : ""}`,
    },
  ];

  return (
    <MobileSheet
      className="calendar-client-card"
      fullscreen={isMobile}
      isOpen
      labelledBy="calendar-client-card-title"
      title={clientName}
      description={`${currentEntry.time}–${getEntryEndTime(currentEntry)} · ${getEntryServiceLabel(currentEntry)}`}
      onClose={onClose}>
      <section
        className="calendar-visit-summary"
        style={{"--visit-accent": currentEntry.color || "var(--button-primary-bg, #dc2626)"}}>
        <div className="calendar-visit-summary-top">
          <span className="calendar-client-card-status">{entryStatus}</span>
          <b>{toDisplayDate(currentEntry.date)}</b>
        </div>
        <h3>{getEntryServiceLabel(currentEntry)}</h3>
        <div className="calendar-visit-summary-bottom">
          <span>{currentEntry.time}–{getEntryEndTime(currentEntry)}</span>
          <strong>{duration ? `${duration} мин` : "—"}</strong>
          <strong className={hasDebt ? "is-debt" : ""}>{paymentTotal}</strong>
        </div>
      </section>
      <div className="calendar-client-card-actions">
        <Button leftIcon={onComplete?"wallet":"edit"} size="sm" type="button" variant="primary" onClick={onComplete||onEdit}>
          {onComplete?"Завершить визит":"Редактировать"}
        </Button>
        <Button leftIcon="message" size="sm" type="button" variant="secondary" onClick={onRemind}>
          Написать
        </Button>
        <div className="calendar-sheet-menu" ref={menuRef}>
          <IconButton
            className="calendar-actions-more-btn"
            icon="more"
            label="Дополнительные действия"
            size="sm"
            variant="subtle"
            onClick={() => setMenuOpen((prev) => !prev)}
          />
          {menuOpen && (
            <div className="calendar-sheet-popover" role="menu">
              {onComplete&&<button type="button" onClick={onEdit}>Редактировать</button>}
              {onNoShow&&<button type="button" onClick={onNoShow}>Не пришёл</button>}
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onAdd?.();
                }}>
                <AppIcon name="calendarPlus" size="sm" />
                <span>Новая запись</span>
              </button>
              {canCancel ? (
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onCancel?.();
                  }}>
                  <AppIcon name="ban" size="sm" />
                  <span>Отменить визит</span>
                </button>
              ) : null}
              <div className="calendar-sheet-popover-divider" />
              <button
                className="is-danger"
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onDelete?.();
                }}>
                <AppIcon name="trash" size="sm" />
                <span>Удалить запись</span>
              </button>
            </div>
          )}
        </div>
      </div>
      <div className="calendar-visit-detail-grid">
        {visitMeta.map((item) => (
          <span className={item.tone ? `is-${item.tone}` : ""} key={item.label}>
            <AppIcon name={item.icon} size="sm" />
            <small>{item.label}</small>
            <strong>{item.value}</strong>
            <em>{item.detail}</em>
          </span>
        ))}
      </div>
      {hasDebt ? (
        <div className="calendar-client-card-debt">
          <AppIcon name="alertCircle" size="sm" />
          <span>Долг: {formatMoney(getVisitDebt(currentEntry))} (стоимость услуги: {serviceAmount})</span>
        </div>
      ) : null}
      {currentEntry.secondMasterMode === "standby" && (
        <div className="calendar-client-card-note">
          <strong>Второй мастер</strong>
          <p>На подхвате{Object.hasOwn(currentEntry, "standbyCompensation") ? (
            currentEntry.standbyCompensation == null || currentEntry.standbyCompensation === ""
              ? " · выплата не указана"
              : " · выплата " + formatMoney(currentEntry.standbyCompensation)
          ) : ""}</p>
        </div>
      )}
      {getEntryMasters(currentEntry).length > 1 ? (
        <div className="calendar-client-card-note">
          <strong>Парная услуга</strong>
          <p>{getEntryMasters(currentEntry).join(" · ")}</p>
        </div>
      ) : null}
      {employeeEarnings.length > 0 ? (
        <div className="calendar-client-card-note">
          <strong>Расчёт сотрудника</strong>
          {employeeEarnings.map((employeeEarning) => (
            <p key={employeeEarning.id}>
              {employeeEarning.employee?.name || currentEntry.master || "Мастер"} ·{" "}
              {Number(employeeEarning.commissionPercent)}% ·{" "}
              {formatMoney(employeeEarning.amount)} ·{" "}
              {employeeEarning.payoutId
                ? `Выплачено ${
                    employeeEarning.payout?.paidAt
                      ? new Date(employeeEarning.payout.paidAt).toLocaleDateString("ru-RU")
                      : ""
                  }`
                : "Не выплачено"}
            </p>
          ))}
        </div>
      ) : null}
      {note ? (
        <div className="calendar-client-card-note">
          <strong>Комментарий к визиту</strong>
          <p>{note}</p>
        </div>
      ) : null}
    </MobileSheet>
  );
}

function ReservedCalendarCard({
  entry,
  isMobile,
  onClose,
  onDelete,
  onEdit,
  onConvertToVisit,
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef(null);

  useEffect(() => {
    if (!menuOpen) return;
    const handleOutsideClick = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("touchstart", handleOutsideClick);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("touchstart", handleOutsideClick);
    };
  }, [menuOpen]);

  return (
    <MobileSheet
      className="calendar-reserved-card"
      fullscreen={isMobile}
      isOpen
      labelledBy="calendar-reserved-card-title"
      title={entry.title || "Резерв"}
      description={`${entry.time}–${getEntryEndTime(entry)} · ${entry.master || "Мастер не указан"}`}
      onClose={onClose}>
      <div className="calendar-reserved-card-notice">
        <AppIcon name="info" size="sm" />
        <span>
          Это <b>технический резерв времени</b> (без привязки к клиенту и услуге). Чтобы привязать клиента и стоимость, нажмите «Преобразовать в визит».
        </span>
      </div>
      <div className="calendar-reserved-card-actions">
        {onConvertToVisit ? (
          <Button leftIcon="userPlus" size="sm" type="button" variant="primary" onClick={onConvertToVisit}>
            Преобразовать в визит
          </Button>
        ) : null}
        <Button leftIcon="edit" size="sm" type="button" variant="secondary" onClick={onEdit}>
          Редактировать
        </Button>
        <div className="calendar-sheet-menu" ref={menuRef}>
          <IconButton
            className="calendar-actions-more-btn"
            icon="more"
            label="Дополнительные действия"
            size="sm"
            variant="subtle"
            onClick={() => setMenuOpen((prev) => !prev)}
          />
          {menuOpen && (
            <div className="calendar-sheet-popover" role="menu">
              <button
                className="is-danger"
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onDelete?.();
                }}>
                <AppIcon name="trash" size="sm" />
                <span>Удалить резерв</span>
              </button>
            </div>
          )}
        </div>
      </div>
      <div className="calendar-reserved-card-panel">
        <span>
          <b>Время</b>
          <strong>{entry.time}–{getEntryEndTime(entry)}</strong>
        </span>
        <span>
          <b>Мастер</b>
          <strong>{entry.master || "—"}</strong>
        </span>
        <span>
          <b>Статус</b>
          <strong>Зарезервировано</strong>
        </span>
        <span>
          <b>Дата</b>
          <strong>{toDisplayDate(entry.date)}</strong>
        </span>
      </div>
      {entry.comment || entry.notes ? (
        <div className="calendar-client-card-note">
          <strong>Комментарий</strong>
          <p>{entry.comment || entry.notes}</p>
        </div>
      ) : null}
    </MobileSheet>
  );
}

export default CalendarPage;
