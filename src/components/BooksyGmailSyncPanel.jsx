import {useState} from "react";
import {formatMoney} from "../utils/formatters.jsx";
import {normalizeBooksyText} from "../utils/booksySync/booksyGmailParser.js";
import {AppIcon, Button, EmptyState, Select} from "./ui/index.js";

const missingFieldLabels = {
  client_name: "имя клиента",
  appointment_date: "дата",
  start_time: "время",
  staff_name: "мастер",
  service_name: "услуга",
};

function BooksyGmailSyncPanel({
  calendarEntries,
  connection,
  isConfigured,
  isGmailConnected,
  isLoading,
  isSyncing,
  isApplying,
  loadError,
  onApplyDecision,
  onConnect,
  onDisconnect,
  onRefresh,
  onSync,
  parseErrors,
  pendingEvents,
  reviewKindLabel,
  summary,
  useServerSync,
}) {
  const [linkTargetByEvent, setLinkTargetByEvent] = useState({});
  const [commissionByEvent,setCommissionByEvent] = useState({});

  if (!isConfigured) {
    return (
      <section className="crm-card import-sync-panel import-sync-panel-error border border-border bg-surface rounded-card p-3.5 md:p-5 flex items-start gap-3.5">
        <span className="import-sync-icon flex items-center justify-center w-9 h-9 rounded-lg bg-accent/10 text-accent shrink-0 mt-0.5">
          <AppIcon name="mailCheck" size="md" />
        </span>
        <div className="grid gap-0.5 min-w-0">
          <h2 className="m-0 text-text-main text-sm md:text-base font-semibold leading-snug">Booksy Gmail Sync</h2>
          <p className="m-0 text-text-muted text-xs leading-relaxed">
            Для серверной синхронизации нужны переменные Hetzner backend и Google OAuth.
          </p>
        </div>
      </section>
    );
  }

  const isConnected = Boolean(connection?.is_connected || isGmailConnected);
  const connectionLabel = isConnected
    ? `Gmail подключён${connection?.google_email ? `: ${connection.google_email}` : ""}`
    : "Gmail не подключён";

  return (
    <section className="import-sync-section flex flex-col gap-5 w-full">
      <section className="crm-card import-sync-panel border border-border bg-surface rounded-card p-4 md:p-5 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3.5 min-w-0">
          <span className="import-sync-icon flex items-center justify-center w-10 h-10 rounded-lg bg-accent/10 text-accent shrink-0 mt-0.5">
            <AppIcon name="mailCheck" size="md" />
          </span>
          <div className="grid gap-0.5 min-w-0">
            <h2 className="m-0 text-text-main text-base font-semibold leading-snug">{connectionLabel}</h2>
            <p className="m-0 text-text-muted text-xs leading-relaxed max-w-xl">
              {isConnected
                ? "Доступ к Gmail активен. Синхронизация подтягивает визиты Booksy и фактуры с PDF."
                : "Нажмите «Подключить Gmail», войдите в Google и разрешите чтение почты."}
            </p>
            {connection?.last_sync_at && (
              <small className="text-text-faint text-[10px] mt-1 block">
                Последняя синхронизация:{" "}
                {new Date(connection.last_sync_at).toLocaleString("ru-RU")}
              </small>
            )}
            {connection?.last_sync_error && (
              <b className="crm-inline-error">{connection.last_sync_error}</b>
            )}
            {loadError && <b className="crm-inline-error">{loadError}</b>}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {isConnected ? (
            <>
              <Button
                variant="primary"
                size="sm"
                disabled={isSyncing || isApplying}
                leftIcon={
                  <AppIcon name="refresh" size="sm" spin={isSyncing} />
                }
                onClick={onSync}>
                {isSyncing ? "Синхронизация" : "Синхронизировать сейчас"}
              </Button>
              {useServerSync && <Button variant="secondary" size="sm" disabled={isApplying} onClick={onRefresh}>
                Обновить список
              </Button>}
              {useServerSync ? (
                <Button
                  variant="secondary"
                  size="sm"
                  leftIcon="unplug"
                  onClick={onDisconnect}>
                  Отключить
                </Button>
              ) : (
                <Button
                  variant="secondary"
                  size="sm"
                  leftIcon="mailCheck"
                  onClick={onConnect}>
                  Обновить доступ
                </Button>
              )}
            </>
          ) : (
            <Button variant="primary" size="sm" leftIcon="mailCheck" onClick={onConnect}>
              Подключить Gmail
            </Button>
          )}
        </div>
      </section>

      {/* Sync Status Cards */}
      <div className="import-sync-summary grid grid-cols-2 md:grid-cols-6 gap-3">
        {[
          {icon: "calendarPlus", label: "Новые", value: summary.newVisits},
          {icon: "link", label: "Дубликаты", value: summary.duplicates},
          {icon: "refresh", label: "Изменения", value: summary.updates},
          {icon: "x", label: "Отмены", value: summary.cancellations},
          {icon: "alert", label: "Проверка", value: summary.needsReview},
          {icon: "alert", label: "Ошибки", value: summary.parseErrors},
        ].map((item, idx) => (
          <div key={idx} className="import-sync-summary-card flex flex-col gap-1 p-3 rounded-card border border-border bg-surface shadow-xs">
            <span className="flex items-center gap-1.5 text-accent">
              <AppIcon name={item.icon} size="sm" />
              <small className="text-text-muted text-[10px] font-bold tracking-wider uppercase">{item.label}</small>
            </span>
            <strong className="text-lg font-bold text-text-main mt-0.5">{item.value}</strong>
          </div>
        ))}
      </div>

      <div className="import-sync-columns grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Pending Events */}
        <section className="crm-card import-sync-list-panel border border-border bg-surface rounded-card shadow-sm flex flex-col">
          <div className="p-4 md:p-5 border-b border-border-soft flex items-center justify-between">
            <div className="flex items-center gap-3">
              <span className="text-text-muted">
                <AppIcon name="calendarPlus" size="md" />
              </span>
              <div className="grid gap-0.5">
                <h2 className="m-0 text-text-main text-base font-semibold">Импорт из Booksy Gmail</h2>
                <p className="m-0 text-text-muted text-xs">{pendingEvents.length} событий ждут решения</p>
              </div>
            </div>
          </div>

          <div className="p-4 md:p-5 flex flex-col gap-3 max-h-[480px] overflow-y-auto">
            {isLoading && (
              <p className="text-center py-8 text-text-muted text-sm m-0">Загружаем события Booksy Gmail…</p>
            )}

            {!isLoading &&
              pendingEvents.map((event) => {
                if(event.kind==="reserved") return (
                  <article className="import-sync-event-card p-3.5 border border-border rounded-lg bg-field flex flex-col gap-2 min-w-0" key={event.id}>
                    <strong className="text-sm text-text-main">Резерв времени Booksy</strong>
                    <span className="text-sm text-text-muted">{event.staff_name || "Мастер не указан"} · {event.appointment_date || "Дата не указана"} · {event.start_time || "?"}–{event.end_time || "?"}</span>
                    {event.status!=="new" && <span className="crm-inline-error">Проверьте перенос, отмену или неполные данные в календаре Booksy вручную.</span>}
                    {event.decision_error && <span className="crm-inline-error">{event.decision_error}</span>}
                    <div className="flex flex-wrap gap-2">
                      {event.status==="new" && <Button variant="primary" size="sm" disabled={isApplying}
                        onClick={()=>onApplyDecision(event,"create")}>Внести резерв</Button>}
                      <Button variant="secondary" size="sm" disabled={isApplying}
                        onClick={()=>onApplyDecision(event,"ignore")}>Игнорировать</Button>
                    </div>
                  </article>
                );
                const missingText = (event.missing_fields ?? [])
                  .map((field) => missingFieldLabels[field] || field)
                  .join(", ");
                const recommendedMatch = event.sync_match_candidates?.find(
                  (item) => item.is_recommended,
                );

                const manualSelection = linkTargetByEvent[event.id];
                const selectedTarget = manualSelection?.id || recommendedMatch?.calendar_entry_id;
                const reviewedVersion = manualSelection?.updatedAt ?? recommendedMatch?.reviewed_updated_at;
                const changeMail = event.status==="changed";
                const cancellation = event.status==="cancelled";
                return (
                  <article className="import-sync-event-card p-3.5 border border-border rounded-lg bg-field flex flex-col gap-3 min-w-0 transition-colors" key={event.id}>
                    <div className="flex items-start gap-3">
                      <span className="flex items-center justify-center w-7.5 h-7.5 rounded-lg bg-accent/10 text-accent shrink-0">
                        <AppIcon name="calendarPlus" size="sm" />
                      </span>
                      <div className="grid gap-1 min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-2">
                          <strong className="text-text-main text-sm font-semibold truncate">
                            {reviewKindLabel(event.review_kind)}
                          </strong>
                          <span className="text-text-faint text-[10px]">
                            {event.appointment_date || "дата?"} {event.start_time || "время?"}
                          </span>
                        </div>
                        <small className="text-text-muted text-xs block font-medium">
                          {event.client_name || "Клиент не распознан"}
                        </small>
                        <em className="text-text-muted text-xs not-italic opacity-85 block leading-normal">
                          {event.service_name || "услуга?"} · {event.staff_name || "мастер?"}
                          {event.price ? ` · ${formatMoney(event.price)}` : ""}
                        </em>
                        {event.client_note && (
                          <i className="text-text-faint text-[11px] block mt-1 leading-relaxed border-l-2 border-border/60 pl-2">
                            {event.client_note}
                          </i>
                        )}
                        {missingText && (
                          <span className="crm-inline-error leading-normal">
                            Найден визит из Booksy, но не хватает данных ({missingText}). Проверьте его перед внесением.
                          </span>
                        )}
                        {event.decision_error && <span className="crm-inline-error">{event.decision_error}</span>}
                        {recommendedMatch && (
                          <span className="text-accent text-[11px] font-medium mt-1 block">
                            Совпадение {recommendedMatch.match_score}% · визит {recommendedMatch.calendar_entry_id}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-border-soft/60">
                      {!cancellation && event.status!=="changed" && !recommendedMatch && (
                        <div className="flex flex-wrap items-end gap-2 w-full">
                          <label className="grid gap-1 flex-1 min-w-0 text-xs text-text-muted">
                            Комиссия Booksy
                            <Select value={commissionByEvent[event.id] ?? ""} disabled={isApplying}
                              onChange={e=>setCommissionByEvent(current=>({...current,[event.id]:e.target.value}))}>
                              <option value="">Не выбрана</option>
                              <option value="Без комиссии">Обычная запись</option>
                              <option value="Booksy 45%">Boost · 45%</option>
                            </Select>
                          </label>
                          <Button variant="primary" size="sm" leftIcon="check" disabled={isApplying || !commissionByEvent[event.id]}
                            onClick={() => onApplyDecision(event,"create",null,null,commissionByEvent[event.id])}>
                            Внести в график
                          </Button>
                        </div>
                      )}
                      {changeMail && selectedTarget && (
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={isApplying}
                          onClick={() => onApplyDecision(event, "update", selectedTarget, reviewedVersion)}>
                          Обновить
                        </Button>
                      )}
                      {cancellation && selectedTarget && (
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={isApplying}
                          onClick={() => onApplyDecision(event, "cancel", selectedTarget, reviewedVersion)}>
                          Отменить визит
                        </Button>
                      )}
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={isApplying}
                        onClick={() => onApplyDecision(event, "ignore")}>
                        Игнорировать
                      </Button>

                      <div className="flex items-center gap-1.5 w-full mt-1.5">
                        <Select
                          value={manualSelection?.id ?? ""}
                          disabled={isApplying}
                          className="h-8.5 text-xs py-1"
                          onChange={(changeEvent) =>
                            setLinkTargetByEvent((current) => ({
                              ...current,
                              [event.id]: (() => { const selected = calendarEntries.find(item => String(item.id)===changeEvent.target.value); return selected ? {id:selected.id,updatedAt:selected.updatedAt} : null; })(),
                            }))
                          }>
                          <option value="">Выбрать существующий визит</option>
                          {calendarEntries
                            .filter((entry) => entry.kind === "visit" && entry.restricted !== true &&
                              normalizeBooksyText(event.client_name) && normalizeBooksyText(entry.client)===normalizeBooksyText(event.client_name))
                            .sort((a,b) => String(b.date).localeCompare(String(a.date)) || String(a.time).localeCompare(String(b.time)))
                            .map((entry) => (
                              <option key={entry.id} value={entry.id}>
                                {entry.date} {entry.time} · {entry.client}
                              </option>
                            ))}
                        </Select>
                        <Button
                          variant="secondary"
                          size="sm"
                          className="h-8.5"
                          disabled={isApplying || !selectedTarget || cancellation || event.status==="changed"}
                          leftIcon="link"
                          onClick={() =>
                            onApplyDecision(
                              event,
                              "link",
                              selectedTarget,
                              reviewedVersion,
                            )
                          }>
                          Уже в графике
                        </Button>
                      </div>
                    </div>
                  </article>
                );
              })}

            {!isLoading && pendingEvents.length === 0 && (
              <p className="text-center py-8 text-text-muted text-sm m-0">
                {isConnected
                  ? "Нажмите «Синхронизировать сейчас», чтобы проверить письма Booksy."
                  : "Подключите Gmail, чтобы начать импорт визитов."}
              </p>
            )}
          </div>
        </section>

        {/* Parse Errors */}
        <section className="crm-card import-sync-list-panel border border-border bg-surface rounded-card shadow-sm flex flex-col">
          <div className="p-4 md:p-5 border-b border-border-soft flex items-center justify-between">
            <div className="flex items-center gap-3">
              <span className="text-text-muted">
                <AppIcon name="alert" size="md" />
              </span>
              <div className="grid gap-0.5">
                <h2 className="m-0 text-text-main text-base font-semibold">Ошибки парсинга</h2>
                <p className="m-0 text-text-muted text-xs">{parseErrors.length} писем</p>
              </div>
            </div>
          </div>

          <div className="p-4 md:p-5 flex flex-col gap-3 max-h-[480px] overflow-y-auto">
            {parseErrors.map((item) => (
              <article className="import-sync-error-card p-3.5 border border-border rounded-lg bg-field flex flex-col gap-1 min-w-0" key={item.id}>
                <strong className="text-text-main text-sm font-semibold truncate block">{item.subject || "Без темы"}</strong>
                <span className="text-text-muted text-xs block">{item.from_address}</span>
                <span className="crm-inline-error text-xs leading-relaxed">{item.parse_error}</span>
              </article>
            ))}
            {parseErrors.length === 0 && (
              <EmptyState
                className="py-8"
                icon="alert"
                title="Ошибок парсинга пока нет."
              />
            )}
          </div>
        </section>
      </div>
    </section>
  );
}

export default BooksyGmailSyncPanel;
