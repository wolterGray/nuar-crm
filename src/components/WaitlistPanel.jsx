import {memo, useCallback, useEffect, useMemo, useState} from "react";
import "./WaitlistPanel.css";
import WaitlistDetailDrawer from "./WaitlistDetailDrawer.jsx";
import {AppIcon, Badge, Button, EmptyState, IconButton, Input} from "./ui/index.js";
import {
  formatWaitlistDisplayDate,
  formatWaitlistDisplayTime,
  getActiveWaitlistEntries,
  getDeletedWaitlistEntries,
  getOfferedWaitlistEntries,
  getWaitlistUrgency,
  isWaitlistEntryCompleted,
  isWaitlistEntryBookable,
  isWaitlistEntryDeleted,
  parseWaitlistEntryDetails,
} from "../utils/waitlist.js";
import {formatMoney} from "../utils/formatters.jsx";
import {useBreakpoint} from "../hooks/useBreakpoint.js";
import {filterMobileWaitlist, mobileWaitlistDuration} from "../utils/mobileWaitlist.js";

const WaitlistCard = memo(function WaitlistCard({
  clientProfiles,
  isMobile,
  entry,
  onBook,
  onMessage,
  onOpenDetails,
  onRestore,
}) {
  const details = useMemo(
    () => parseWaitlistEntryDetails(entry, clientProfiles),
    [entry, clientProfiles],
  );

  const handleCardClick = useCallback(() => {
    onOpenDetails?.(entry);
  }, [entry, onOpenDetails]);

  const handleMessageClick = useCallback(
    (event) => {
      event.stopPropagation();
      if (details.linkedClient) onMessage?.(entry);
      else onOpenDetails?.(entry);
    },
    [details.linkedClient, entry, onMessage, onOpenDetails],
  );

  const handleBookClick = useCallback(
    (event) => {
      event.stopPropagation();
      onBook?.(entry);
    },
    [entry, onBook],
  );

  const handleRestoreClick = useCallback(
    (event) => {
      event.stopPropagation();
      onRestore?.(entry.id);
    },
    [entry.id, onRestore],
  );

  const urgency = getWaitlistUrgency(entry);
  if (isMobile) return <article className={`nuar-queue-row${details.isDeleted?" is-deleted":""}`}>
    <button className="nuar-queue-details" type="button" aria-label={`Детали заявки: ${details.clientName}`} onClick={handleCardClick}>
      <span className="nuar-queue-name"><strong>{details.clientName}</strong></span>
      <span className="nuar-queue-price">{details.bookedPrice !== null ? <strong>{formatMoney(details.bookedPrice)}</strong>:null}<AppIcon name="chevronRight" size="sm"/></span>
      <span className="nuar-queue-appointment">
        <strong>{formatWaitlistDisplayDate(details.preferredDate)} · {details.isSiteBooking&&details.preferredTimeFrom?details.preferredTimeFrom:formatWaitlistDisplayTime(details.preferredTimeFrom, details.preferredTimeTo)}</strong>
        <span>{details.preferredService||"Любая услуга"}{mobileWaitlistDuration(details)?` · ${mobileWaitlistDuration(details)} мин`:""} · {details.preferredMaster||"Любой мастер"}</span>
      </span>
      <span className="nuar-queue-meta">
        <span className={`nuar-queue-status is-${details.statusBadge.variant}`}><i aria-hidden="true"/>{details.statusBadge.label}</span>
        <span>{details.isSiteBooking?"Сайт":"Лист ожидания"}</span>
        {urgency?<span className={`nuar-queue-urgency is-${urgency.tone}`}>{urgency.label}</span>:null}
        {details.clientComment?<AppIcon name="message" size="xs" label="Есть пожелания клиента"/>:null}
      </span>
    </button>
  </article>;
  return (
    <article className={`waitlist-card ${details.isDeleted ? "waitlist-card-deleted" : ""}`} onClick={handleCardClick}>
      <div className="waitlist-card-head">
        <div className="waitlist-card-title-group">
          <button type="button" className="waitlist-card-client-name waitlist-card-details-btn" aria-label={`Детали заявки: ${details.clientName}`} onClick={(event) => {event.stopPropagation(); handleCardClick();}}>
            {details.clientName} <AppIcon name="chevronRight" size="xs" />
          </button>
          <div className="waitlist-card-source-row">
            <span className={`waitlist-source-pill waitlist-source-${details.source}`}>{details.sourceLabel}</span>
            {details.createdAt ? <span className="waitlist-drawer-created">{new Date(details.createdAt).toLocaleDateString("ru-RU", {day:"numeric",month:"short"})}</span> : null}
          </div>
        </div>
        <Badge size="sm" variant={details.statusBadge.variant}>{details.statusBadge.label}</Badge>
      </div>
      <div className="waitlist-card-primary">
        <div className="waitlist-card-appointment">
          <strong>{formatWaitlistDisplayDate(details.preferredDate)} · {details.preferredTimeFrom || formatWaitlistDisplayTime("", details.preferredTimeTo)}</strong>
          <span>{details.preferredService || "Любая услуга"} · {details.durationMinutes} мин</span>
          <span>{details.preferredMaster || "Любой мастер"}{!details.isSiteBooking && details.preferredTimeTo ? ` · до ${details.preferredTimeTo}` : ""}</span>
        </div>
        {details.bookedPrice !== null ? <div className="waitlist-card-price"><strong>{formatMoney(details.bookedPrice)}</strong><small>Цена заявки</small></div> : null}
      </div>
      {urgency || details.clientComment ? <div className="waitlist-card-context">
        {urgency ? <Badge size="sm" variant={urgency.tone}>{urgency.label}</Badge> : null}
        {details.clientComment ? <p className="waitlist-card-note" title={details.clientComment}>{details.clientComment}</p> : null}
      </div> : null}
      {details.isDeleted || details.canBook ? <div className="waitlist-card-foot">
        <div className="waitlist-card-actions">
          {details.isDeleted ? <Button leftIcon="refreshCw" size="sm" variant="secondary" onClick={handleRestoreClick}>Восстановить</Button> : <>
            <Button leftIcon="message" size="sm" variant="secondary" onClick={handleMessageClick}>Связаться</Button>
            <Button leftIcon="calendarPlus" size="sm" variant="primary" onClick={handleBookClick}>{urgency?.rank === 0 ? "Подобрать время" : "Записать"}</Button>
          </>}
        </div>
      </div> : null}
    </article>
  );
});

function WaitlistPanel({
  alertFocus,
  clientProfiles = [],
  waitlistEntries = [],
  onAdd,
  onBook,
  onEdit,
  onMessage,
  onMarkOffered,
  onRemove,
  onRestore,
  onAlertFocusHandled,
}) {
  const {isMobile}=useBreakpoint();
  const [search, setSearch]=useState("");
  const [extraFiltersOpen,setExtraFiltersOpen]=useState(false);
  const [filter, setFilter] = useState("active");
  const [selectedEntryId, setSelectedEntryId] = useState(null);

  // Group entries by status
  const activeEntries = useMemo(
    () => getActiveWaitlistEntries(waitlistEntries),
    [waitlistEntries],
  );
  const offeredEntries = useMemo(
    () => getOfferedWaitlistEntries(waitlistEntries),
    [waitlistEntries],
  );
  const deletedEntries = useMemo(
    () => getDeletedWaitlistEntries(waitlistEntries),
    [waitlistEntries],
  );
  const allNonDeletedEntries = useMemo(
    () => waitlistEntries.filter((item) => !isWaitlistEntryDeleted(item)),
    [waitlistEntries],
  );

  const completedEntries = useMemo(() => waitlistEntries.filter(isWaitlistEntryCompleted), [waitlistEntries]);

  // Determine current active item for detail drawer
  const selectedEntry = useMemo(
    () => waitlistEntries.find((item) => item.id === selectedEntryId) || null,
    [waitlistEntries, selectedEntryId],
  );

  useEffect(() => {
    if (alertFocus?.type !== "waitlist" || !alertFocus.entityId) return;
    const focusedEntry = waitlistEntries.find(
      (entry) => String(entry.id) === String(alertFocus.entityId),
    );
    if (!focusedEntry) return;
    const timer = window.setTimeout(() => {
      setFilter(isWaitlistEntryDeleted(focusedEntry) ? "deleted" : isWaitlistEntryCompleted(focusedEntry) ? "completed" : isWaitlistEntryBookable(focusedEntry) && focusedEntry.status === "offered" ? "offered" : "active");
      setSelectedEntryId(focusedEntry.id);
      onAlertFocusHandled?.();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [alertFocus, onAlertFocusHandled, waitlistEntries]);

  // Visible entries depending on active tab
  const visibleEntries = useMemo(() => {
    switch (filter) {
      case "offered":
        return offeredEntries;
      case "deleted":
        return deletedEntries;
      case "completed":
        return completedEntries;
      case "all":
        return allNonDeletedEntries;
      case "active":
      default:
        return [...activeEntries].sort((a,b) => (getWaitlistUrgency(a)?.rank ?? 3) - (getWaitlistUrgency(b)?.rank ?? 3) || String(a.preferredDate || "9999").localeCompare(String(b.preferredDate || "9999")) || String(a.createdAt || "").localeCompare(String(b.createdAt || "")));
    }
  }, [filter, activeEntries, offeredEntries, deletedEntries, allNonDeletedEntries, completedEntries]);

  const shownEntries=isMobile?filterMobileWaitlist(visibleEntries,clientProfiles,search):visibleEntries;
  const selectMobileFilter=(value)=>{setFilter(value);setExtraFiltersOpen(false);};
  const handleOpenDetails = useCallback((entry) => {
    setSelectedEntryId(entry.id);
  }, []);

  const handleCloseDetails = useCallback(() => {
    setSelectedEntryId(null);
  }, []);

  return (
    <div className={`waitlist-panel-container${isMobile?" nuar-mobile-queue":""}`}>
      {isMobile?<div className="nuar-queue-toolbar">
        <div className="nuar-queue-add-row">
          <Button variant="primary" leftIcon="plus" onClick={onAdd}>Новая заявка</Button>
          <IconButton label="Все заявки и удалённые" icon="more" aria-expanded={extraFiltersOpen} onClick={()=>setExtraFiltersOpen(value=>!value)}/>
        </div>
        {extraFiltersOpen?<div className="nuar-queue-extra">
          <Button variant="ghost" leftIcon="list" aria-pressed={filter==="all"} onClick={()=>selectMobileFilter("all")}>Все ({allNonDeletedEntries.length})</Button>
          <Button variant="ghost" leftIcon="trash" aria-pressed={filter==="deleted"} onClick={()=>selectMobileFilter("deleted")}>Удалённые ({deletedEntries.length})</Button>
        </div>:null}
        <div className="nuar-queue-tabs" role="group" aria-label="Статусы заявок">
          {[["active","Новые",activeEntries.length],["offered","Ждём ответ",offeredEntries.length],["completed","Готово",completedEntries.length]].map(([key,label,count])=>
            <button type="button" aria-pressed={filter===key} key={key} className={filter===key?"is-active":""} onClick={()=>selectMobileFilter(key)}>{label} <small>{count}</small></button>)}
        </div>
        {["all","deleted"].includes(filter)?<div className="nuar-queue-selected"><span>{filter==="all"?"Все заявки":"Удалённые заявки"} · {visibleEntries.length}</span><Button variant="link" onClick={()=>selectMobileFilter("active")}>К новым</Button></div>:null}
        <div className="nuar-queue-search"><AppIcon name="search" size="sm"/><Input type="search" aria-label="Поиск заявок" placeholder="Поиск по заявкам" value={search} onChange={(event)=>setSearch(event.target.value)}/>
          {search?<IconButton icon="close" label="Очистить поиск" onClick={()=>setSearch("")}/>:null}</div>
      </div>:<>
      {/* 1. Header Toolbar with Title, Badge, and Add Action */}
      <div className="waitlist-toolbar">
        <div className="waitlist-toolbar-top">
          <div className="waitlist-toolbar-title-group">
            <h2 className="waitlist-toolbar-title">Очередь заявок</h2>
            {activeEntries.length + offeredEntries.length > 0 ? (
              <Badge size="sm" variant="danger">
                {activeEntries.length + offeredEntries.length}
              </Badge>
            ) : null}
          </div>
          <Button
            className="waitlist-add-btn"
            leftIcon="plus"
            size="sm"
            variant="primary"
            onClick={onAdd}
          >
            Добавить
          </Button>
        </div>
        <p className="waitlist-toolbar-subtitle">
          Онлайн-бронирования с сайта и клиенты листа ожидания
        </p>

        {/* 2. Filter Tabs Bar */}
        <div className="waitlist-filters-bar" role="group" aria-label="Статусы заявок">
          <button
            className={`waitlist-filter-chip ${filter === "active" ? "is-active" : ""}`}
            type="button"
            onClick={() => setFilter("active")}
          >
            <span>Новые</span>
            <span className="waitlist-filter-chip-count">{activeEntries.length}</span>
          </button>
          <button
            className={`waitlist-filter-chip ${filter === "offered" ? "is-active" : ""}`}
            type="button"
            onClick={() => setFilter("offered")}
          >
            <span>Ждём ответ</span>
            <span className="waitlist-filter-chip-count">{offeredEntries.length}</span>
          </button>
          <button className={`waitlist-filter-chip ${filter === "completed" ? "is-active" : ""}`} type="button" aria-label={`Обработанные ${completedEntries.length}`} onClick={() => setFilter("completed")}>
            <span className="waitlist-tab-desktop">Обработанные</span><span className="waitlist-tab-mobile" aria-hidden="true">Готово</span><span className="waitlist-filter-chip-count">{completedEntries.length}</span>
          </button>
          <button
            className={`waitlist-filter-chip ${filter === "all" ? "is-active" : ""}`}
            type="button"
            onClick={() => setFilter("all")}
          >
            <span>Все</span>
            <span className="waitlist-filter-chip-count">{allNonDeletedEntries.length}</span>
          </button>
          {deletedEntries.length > 0 ? (
            <button
              className={`waitlist-filter-chip ${filter === "deleted" ? "is-active" : ""}`}
              type="button"
              onClick={() => setFilter("deleted")}
            >
              <span>Удалённые</span>
              <span className="waitlist-filter-chip-count">{deletedEntries.length}</span>
            </button>
          ) : null}
        </div>
      </div>

      </>}
      {/* 3. Cards List or Empty State */}
      {shownEntries.length === 0 ? (
        <EmptyState
          className="waitlist-empty-state"
          icon={filter === "deleted" ? "trash" : "clock"}
          title={
            isMobile&&search.trim()?"Ничего не найдено":filter === "active"
              ? "Нет новых заявок"
              : filter === "offered"
              ? "Нет заявок со статусом «Предложено»"
              : filter === "deleted"
              ? "Корзина удалённых заявок пуста"
              : "Заявок не найдено"
          }
          description={
            isMobile&&search.trim()?"Попробуйте изменить поисковый запрос.":filter === "active"
              ? "Новые онлайн-заявки с сайта и клиенты из листа ожидания появятся здесь."
              : undefined
          }
        />
      ) : (
        <div className="waitlist-cards-list">
          {shownEntries.map((entry) => (
            <WaitlistCard
              key={entry.id}
              clientProfiles={clientProfiles}
              isMobile={isMobile}
              entry={entry}
              onBook={onBook}
              onMessage={onMessage}
              onOpenDetails={handleOpenDetails}
              onRestore={onRestore}
            />
          ))}
        </div>
      )}

      {/* 4. Full Detail Drawer (Mobile Bottom Sheet / Desktop Side Drawer) */}
      <WaitlistDetailDrawer
        key={selectedEntryId??"closed"}
        clientProfiles={clientProfiles}
        entry={selectedEntry}
        isOpen={Boolean(selectedEntry)}
        onBook={onBook}
        onClose={handleCloseDetails}
        onEdit={onEdit}
        onMessage={onMessage}
        onMarkOffered={onMarkOffered}
        onRemove={onRemove}
        onRestore={onRestore}
      />
    </div>
  );
}

export default WaitlistPanel;
