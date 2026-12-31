import {useState} from "react";
import VisitMobileCard from "./VisitMobileCard.jsx";
import {Button, EmptyState} from "./ui/index.js";
import {findClientById,findClientByName} from "../utils/clientLinks.js";

function CalendarDayList({
  entries,
  pendingRequests = [],
  onOpenRequest,
  clients,
  nextVisitId,
  onAdd,
  onEdit,
  onDelete,
  onRemind,
  onStatus,
  onViewClient,
  onViewReserved,
}) {
  const [openVisitMenuId, setOpenVisitMenuId] = useState(null);
  const visitEntries = entries
    .filter((entry) => entry.kind === "visit")
    .sort((first, second) => String(first.time).localeCompare(String(second.time)));

  const reservedEntries = entries
    .filter((entry) => entry.kind === "reserved")
    .sort((first, second) => String(first.time).localeCompare(String(second.time)));

  const getClientPhone = (entry) =>
    (entry.clientId ? findClientById(clients, entry.clientId) : findClientByName(clients, entry.client))?.phone ?? null;

  if (visitEntries.length === 0 && reservedEntries.length === 0 && pendingRequests.length===0) {
    return (
      <section className="py-10 px-4">
        <EmptyState
          action={
            <Button leftIcon="calendarPlus" size="sm" type="button" variant="primary" onClick={onAdd}>
              Добавить визит
            </Button>
          }
          className="border-transparent bg-transparent p-0"
          description="На этот день записей пока нет."
          icon="calendar"
          title="Пустой день"
        />
      </section>
    );
  }

  return (
    <section aria-label="Записи на день" className="flex flex-col gap-3">
      {pendingRequests.map(entry=><button key={entry.id} type="button" className="nuar-calendar-request-list-row" onClick={()=>onOpenRequest?.(entry.pendingRequest)}>
        <span className="nuar-calendar-request-label"><b aria-hidden="true">!</b> Заявка · {entry.time}</span><strong>{entry.client}</strong><small>{entry.service} · {entry.master} · {entry.duration} мин</small>
      </button>)}
      {visitEntries.map((entry) => (
        <VisitMobileCard
          clientPhone={getClientPhone(entry)}
          clientProfiles={clients}
          isNext={entry.id === nextVisitId}
          key={entry.id}
          showMaster
          showStatus
          visit={entry}
          onCancel={entry.restricted ? null : (item) => onStatus?.(item, "cancelled")}
          onConfirm={entry.restricted ? null : (item) => onStatus?.(item, "confirmed")}
          onEdit={entry.restricted ? null : onEdit}
          onDelete={entry.restricted ? null : onDelete}
          onMessage={entry.restricted ? null : onRemind}
          onOpen={entry.restricted ? null : onViewClient}
          openMenuId={openVisitMenuId}
          setOpenMenuId={setOpenVisitMenuId}
        />
      ))}
      {reservedEntries.map((entry) => (
        <Button
          className="calendar-reserved-mobile-card"
          key={entry.id}
          type="button"
          variant="ghost"
          onClick={() => onViewReserved?.(entry)}
        >
          <div className="flex justify-between items-start w-full gap-4">
            <div className="flex flex-col min-w-0">
              <strong className="calendar-reserved-mobile-time">{entry.time}</strong>
              <span className="calendar-reserved-mobile-title">{entry.title || "Резерв"}</span>
            </div>
            <b className="calendar-reserved-mobile-master">{entry.master}</b>
          </div>
          <div className="calendar-reserved-mobile-meta">
            <span>Зарезервировано</span>
          </div>
        </Button>
      ))}
    </section>
  );
}

export default CalendarDayList;
