import {appointmentCalendarTarget} from "../../../utils/calendarDeepLink.js";
import { memo, useState, useCallback } from "react";
import AppIcon from "../../ui/AppIcon.jsx";
import Button from "../../ui/Button.jsx";
import IconButton from "../../ui/IconButton.jsx";
import Textarea from "../../ui/Textarea.jsx";
import ClientLoyaltyCard from "./ClientLoyaltyCard.jsx";
import MobileClientWorkspace from "./MobileClientWorkspace.jsx";
import ClientRowActions from "./ClientRowActions.jsx";
import {getTodayInput} from "../../../utils/dateHelpers.js";
import { getCertificateBalanceLabel } from "../../../utils/certificates.js";

const formatInstagram = (raw) => {
  if (!raw) return null;
  const str = String(raw).trim();
  if (!str) return null;

  let username = str;
  try {
    if (str.includes("instagram.com/")) {
      const parts = str.split("instagram.com/")[1].split("/")[0].split("?")[0].trim();
      if (parts) username = parts;
    }
  } catch {
    // fallback
  }

  username = username.replace(/^@/, "");
  const cleanUrl = str.startsWith("http") ? str : `https://instagram.com/${username}`;
  const displayHandle = `@${username}`;

  return { displayHandle, url: cleanUrl };
};

function ClientWorkspace({
  client,
  isMobile,
  backLabel,
  onClose,
  onAddVisit,
  onOpenAppointment,
  onEditClient,
  onDeleteClient,
  onUpdateClientNote,
  onMessageClient,
  handleRepeatVisit,
  handleAddToWaitlist,
  communicationLog = [],
  getClientInitials,
  formatMoney,
  formatAppointmentSummary,
}) {
  const [activeTab, setActiveTab] = useState("overview");
  const [visitHistoryFilter, setVisitHistoryFilter] = useState("all");
  const [copiedField, setCopiedField] = useState(null);
  const [noteSavedFeedback, setNoteSavedFeedback] = useState(false);
  const [openActionMenuId, setOpenActionMenuId] = useState(null);
  const copyToClipboard = useCallback((text, fieldKey) => {
    if (!text) return;
    navigator.clipboard.writeText(text);
    setCopiedField(fieldKey);
    setTimeout(() => setCopiedField(null), 1500);
  }, []);

  const handleNoteBlur = useCallback(async (event) => {
    const nextNote = event.target.value.trim();
    const currentNote = String(client?.note || "").trim();
    if (nextNote === currentNote) return;
    setNoteSavedFeedback(false);
    if (await onUpdateClientNote?.(client, nextNote)) {
      setNoteSavedFeedback(true);
      setTimeout(() => setNoteSavedFeedback(false), 2000);
    }
  }, [client, onUpdateClientNote]);

  if (!client) {
    return null;
  }

  const clientCommunications = communicationLog
    .filter(
      (entry) =>
        entry.clientId == null
          ? entry.payload?.clientId == null && entry.clientName === client.name
          : String(entry.clientId) === String(client.id),
    )
    .slice(0, 10);

  const filteredAppointments = client.appointments.filter((appointment) => {
    if (visitHistoryFilter === "all") return true;
    if (visitHistoryFilter === "future") return appointment.status === "Запланирован";
    return appointment.status === "Окончен";
  });

  if (isMobile) return <MobileClientWorkspace
    client={client}
    activeTab={activeTab}
    setActiveTab={setActiveTab}
    visitHistoryFilter={visitHistoryFilter}
    setVisitHistoryFilter={setVisitHistoryFilter}
    filteredAppointments={filteredAppointments}
    clientCommunications={clientCommunications}
    copiedField={copiedField}
    copyToClipboard={copyToClipboard}
    noteSavedFeedback={noteSavedFeedback}
    handleNoteBlur={handleNoteBlur}
    formatInstagram={formatInstagram}
    formatMoney={formatMoney}
    formatAppointmentSummary={formatAppointmentSummary}
    onClose={onClose}
    backLabel={backLabel}
    onAddVisit={onAddVisit}
    onOpenAppointment={onOpenAppointment}
    onEditClient={onEditClient}
    onMessageClient={onMessageClient}
    onUpdateClientNote={onUpdateClientNote}
    handleRepeatVisit={handleRepeatVisit}
  />;

  return (
    <div className="client-workspace-drawer flex flex-col h-full w-full min-h-0 bg-surface overflow-hidden">
      {isMobile && (
        <div className="client-workspace-mobile-nav">
          <IconButton
            aria-label="Вернуться к клиентам"
            icon="chevronLeft"
            size="md"
            variant="secondary"
            onClick={onClose}
          />
          <span>Профиль клиента</span>
        </div>
      )}

      {/* 1. Sticky Drawer Header */}
      <div className="client-workspace-header p-4 border-b border-border/70 shrink-0 bg-surface flex flex-col gap-3">
        {/* Row 1: Identity & Close Button */}
        <div className="client-workspace-identity flex items-start justify-between gap-2.5">
          <div className="client-workspace-identity-main flex items-center gap-3 min-w-0 flex-1">
            <div className="client-workspace-avatar shrink-0 grid place-items-center w-8 h-8 rounded-full text-xs font-bold bg-surface-2 border border-border text-textPrimary">
              {getClientInitials(client.name || client.phone)}
            </div>

            <div className="flex flex-col min-w-0 flex-1">
              <div className="flex items-center gap-1.5 flex-wrap">
                <h2 className="text-base sm:text-lg font-bold text-textPrimary truncate" title={client.name}>
                  {client.name || client.phone || "Без имени"}
                </h2>

                <span className={`shrink-0 inline-flex items-center justify-center h-[18px] px-1.5 rounded text-[10px] font-semibold leading-none ${
                  client.autoStatus === "Новый"
                    ? "text-blue-400 bg-blue-400/10"
                    : client.autoStatus === "Активный"
                    ? "text-emerald-400 bg-emerald-400/10"
                    : client.autoStatus === "Редко"
                    ? "text-amber-400 bg-amber-400/10"
                    : "text-rose-400 bg-rose-400/10"
                }`}>
                  {client.autoStatus}
                </span>

                {client.isVip && (
                  <span className="shrink-0 inline-flex items-center justify-center gap-1 h-[18px] px-1.5 rounded text-[10px] font-bold text-amber-400 bg-amber-400/10">
                    <AppIcon name="crown" className="w-2.5 h-2.5 shrink-0" />
                    <span>VIP</span>
                  </span>
                )}

                {client.hasDebt && (
                  <span className="shrink-0 inline-flex items-center justify-center h-[18px] px-1.5 rounded text-[10px] font-bold text-rose-400 bg-rose-400/10">
                    Долг: {formatMoney(client.totalDebt)}
                  </span>
                )}
              </div>

              {/* Contact sub-line */}
              <div className="client-workspace-contact-line flex items-center gap-3 text-xs text-textMuted mt-0.5">
                {client.phone ? (
                  <div className="flex items-center gap-1">
                    <a
                      className="text-textMuted hover:text-textPrimary transition-colors flex items-center gap-1"
                      href={`tel:${client.phone}`}>
                      <AppIcon name="phone" size="xs" />
                      <span>{client.phone}</span>
                    </a>
                    <button
                      aria-label="Скопировать телефон"
                      className="client-workspace-copy-phone p-0.5 hover:text-textPrimary text-textFaint transition-colors"
                      type="button"
                      onClick={() => copyToClipboard(client.phone, "phone")}>
                      <AppIcon name={copiedField === "phone" ? "check" : "copy"} size="xs" />
                    </button>
                  </div>
                ) : (
                  <span className="text-textFaint">Телефон не указан</span>
                )}

                {client.telegram && (
                  <a
                    className="text-textMuted hover:text-sky-400 transition-colors flex items-center gap-1"
                    href={client.telegram.startsWith("http") ? client.telegram : `https://t.me/${client.telegram.replace("@", "")}`}
                    rel="noreferrer"
                    target="_blank">
                    <AppIcon name="send" size="xs" />
                    <span>{client.telegram}</span>
                  </a>
                )}
              </div>
            </div>
          </div>

          {/* Close button X */}
          <IconButton
            aria-label="Закрыть профиль"
            className="client-workspace-close text-textMuted hover:text-textPrimary"
            icon="x"
            size="md"
            variant="ghost"
            onClick={onClose}
          />
        </div>

        {/* Row 2: Action buttons toolbar */}
        <div className="client-workspace-actions flex items-center gap-2 pt-1 overflow-x-auto scrollbar-none">
          <Button
            className="flex-1 shrink-0"
            leftIcon="calendarPlus"
            size="sm"
            variant="primary"
            onClick={() => onAddVisit?.({
              client: client.name,
              clientId: client.id,
              date: getTodayInput(),
              kind: "visit",
            })}>
            <span>{isMobile ? "Новый визит" : "+ Новый визит"}</span>
          </Button>

          {onMessageClient && (
          <Button
            className="shrink-0"
            leftIcon="message"
            size="sm"
            variant="secondary"
            onClick={() => onMessageClient?.(client)}>
            Написать
          </Button>
          )}

          {onEditClient && <Button
            className="shrink-0"
            leftIcon="edit"
            size="sm"
            variant="secondary"
            onClick={() => onEditClient?.(client)}>
            Изменить
          </Button>}

          {!isMobile && <div className="client-workspace-actions-menu shrink-0">
            <ClientRowActions
              client={client}
              handleAddToWaitlist={handleAddToWaitlist}
              handleMessageClient={onMessageClient}
              isWorkspace
              onDeleteClient={onDeleteClient}
              onEditClient={onEditClient}
              openClientMenuId={openActionMenuId}
              setOpenClientMenuId={setOpenActionMenuId}
            />
          </div>}
        </div>

        {isMobile && (
          <div className="client-workspace-mobile-summary">
            <div>
              <strong>{client.visitsCount}</strong>
              <span>{client.visitsCount === 1 ? "визит" : "визитов"}</span>
            </div>
            <div>
              <strong>{formatMoney(client.averageCheck)}</strong>
              <span>средний чек</span>
            </div>
            <div>
              <strong>{client.lastVisit === "—" ? "—" : String(client.lastVisit).slice(0, 5)}</strong>
              <span>последний визит</span>
            </div>
          </div>
        )}

        {/* Row 3: Navigation Tabs */}
        <div className="client-workspace-tabs flex items-center gap-1 border-t border-border/50 pt-2 overflow-x-auto scrollbar-none" role="group" aria-label="Разделы профиля">
          <button
            type="button"
            className={`clients-ws-tab ${activeTab === "overview" ? "is-active" : ""}`}
            aria-pressed={activeTab === "overview"}
            onClick={() => setActiveTab("overview")}>
            <AppIcon name="user" size="xs" />
            <span>Обзор</span>
          </button>

          <button
            type="button"
            className={`clients-ws-tab ${activeTab === "visits" ? "is-active" : ""}`}
            aria-pressed={activeTab === "visits"}
            onClick={() => setActiveTab("visits")}>
            <AppIcon name="calendar" size="xs" />
            <span>Визиты</span>
            <span className="clients-ws-tab-badge">{client.appointments.length}</span>
          </button>

          <button
            type="button"
            className={`clients-ws-tab ${activeTab === "payments" ? "is-active" : ""}`}
            aria-pressed={activeTab === "payments"}
            onClick={() => setActiveTab("payments")}>
            <AppIcon name="dollarSign" size="xs" />
            <span>Оплаты</span>
          </button>

          <button
            type="button"
            className={`clients-ws-tab ${activeTab === "packages" ? "is-active" : ""}`}
            aria-pressed={activeTab === "packages"}
            onClick={() => setActiveTab("packages")}>
            <AppIcon name="package" size="xs" />
            <span>Пакеты</span>
            {(client.packagesCount > 0 || client.activeCertificates.length > 0) && (
              <span className="clients-ws-tab-badge is-highlight">
                {client.packagesCount + client.activeCertificates.length}
              </span>
            )}
          </button>

          <button
            type="button"
            className={`clients-ws-tab client-workspace-secondary-tab ${activeTab === "notes" ? "is-active" : ""}`}
            aria-pressed={activeTab === "notes"}
            onClick={() => setActiveTab("notes")}>
            <AppIcon name="fileText" size="xs" />
            <span>Заметки</span>
            {client.hasNote && <span className="clients-ws-tab-dot" />}
          </button>

          <button
            type="button"
            className={`clients-ws-tab client-workspace-secondary-tab ${activeTab === "messages" ? "is-active" : ""}`}
            aria-pressed={activeTab === "messages"}
            onClick={() => setActiveTab("messages")}>
            <AppIcon name="message" size="xs" />
            <span>Сообщения</span>
            {clientCommunications.length > 0 && (
              <span className="clients-ws-tab-badge">{clientCommunications.length}</span>
            )}
          </button>
        </div>
      </div>

      {/* 2. Scrollable Body Content */}
      <div className="client-workspace-body flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
        {/* ===================== TAB 1: OVERVIEW ===================== */}
        {activeTab === "overview" && (
          <div className="client-workspace-overview space-y-3.5">
            {/* 2x2 Stats Grid */}
            {!isMobile && <div className="grid grid-cols-2 gap-2">
              <div className="p-3 rounded-xl bg-surface-2 border border-border/70 flex flex-col justify-between">
                <span className="text-[10px] text-textMuted uppercase font-semibold tracking-wider">Всего визитов</span>
                <strong className="text-base font-bold text-textPrimary mt-1">
                  {client.visitsCount}
                </strong>
                <small className="text-[10px] text-textFaint">
                  {client.completedVisitsCount} завершено · {client.upcomingVisitsCount} план
                </small>
              </div>

              <div className="p-3 rounded-xl bg-surface-2 border border-border/70 flex flex-col justify-between">
                <span className="text-[10px] text-textMuted uppercase font-semibold tracking-wider">Общая сумма</span>
                <strong className="text-base font-bold text-textPrimary mt-1">
                  {formatMoney(client.totalIncome)}
                </strong>
                <small className="text-[10px] text-textFaint">выручка по клиенту</small>
              </div>

              <div className="p-3 rounded-xl bg-surface-2 border border-border/70 flex flex-col justify-between">
                <span className="text-[10px] text-textMuted uppercase font-semibold tracking-wider">Средний чек</span>
                <strong className="text-base font-bold text-textPrimary mt-1">
                  {formatMoney(client.averageCheck)}
                </strong>
                <small className="text-[10px] text-textFaint">за завершённый визит</small>
              </div>

              <div className="p-3 rounded-xl bg-surface-2 border border-border/70 flex flex-col justify-between">
                <span className="text-[10px] text-textMuted uppercase font-semibold tracking-wider">Последний визит</span>
                <strong className="text-base font-bold text-textPrimary mt-1 truncate">
                  {client.lastVisit}
                </strong>
                <small className="text-[10px] text-textFaint">
                  {client.daysAbsent === null ? "ещё не приходил" : `${client.daysAbsent} дн. назад`}
                </small>
              </div>
            </div>}

            {/* Next appointment */}
            <div className="client-workspace-next-visit p-3 rounded-xl bg-surface-2 border border-border/70 flex items-center justify-between gap-2.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-field flex items-center justify-center text-textMuted shrink-0">
                  <AppIcon name="calendar" size="xs" />
                </div>
                <div className="flex flex-col min-w-0">
                  <span className="text-[10px] text-textMuted uppercase font-semibold tracking-wider">Следующая запись</span>
                  <strong className="text-xs font-semibold text-textPrimary truncate">
                    {formatAppointmentSummary(client.nextAppointment)}
                  </strong>
                  <span className="text-[11px] text-textMuted break-words">
                    {client.nextAppointment?.service || "Нет запланированных сеансов"}
                  </span>
                </div>
              </div>

              {(!isMobile || !client.nextAppointment) && <Button
                size="sm"
                variant={client.nextAppointment ? "secondary" : "primary"}
                onClick={() => onAddVisit?.({
                  client: client.name,
                  clientId: client.id,
                  date: getTodayInput(),
                  kind: "visit",
                })}>
                {client.nextAppointment ? "Ещё" : "Записать"}
              </Button>}
            </div>

            {/* Contacts & Parameters: Compact grouped list */}
            <div className="client-workspace-info p-3.5 rounded-xl bg-surface-2 border border-border/70 space-y-2.5">
              <strong className="client-workspace-section-title">
                <AppIcon name="info" size="sm" />
                <span>Информация о клиенте</span>
              </strong>

              <div className="space-y-1 text-xs divide-y divide-border/30">
                <div className="client-workspace-info-row flex items-center justify-between py-1">
                  <AppIcon name="phone" size="sm" />
                  <span className="text-textMuted text-[11px]">Телефон</span>
                  <strong className="text-textPrimary">{client.phone || "—"}</strong>
                  {client.phone && (
                    <button aria-label="Скопировать телефон" type="button" onClick={() => copyToClipboard(client.phone, "info-phone")}>
                      <AppIcon name={copiedField === "info-phone" ? "check" : "copy"} size="xs" />
                    </button>
                  )}
                </div>

                {client.email && (
                  <div className="flex items-center justify-between py-1">
                    <span className="text-textMuted text-[11px]">Email</span>
                    <strong className="text-textPrimary truncate max-w-[220px]">{client.email}</strong>
                  </div>
                )}

                {client.telegram && (
                  <div className="flex items-center justify-between py-1">
                    <span className="text-textMuted text-[11px]">Telegram</span>
                    <strong className="text-sky-400">{client.telegram}</strong>
                  </div>
                )}

                {client.instagram && (() => {
                  const insta = formatInstagram(client.instagram);
                  if (!insta) return null;
                  return (
                    <div className="flex items-center justify-between py-1 gap-2">
                      <span className="text-textMuted text-[11px] shrink-0">Instagram</span>
                      <a
                        className="text-pink-400 hover:text-pink-300 hover:underline flex items-center gap-1 font-semibold truncate max-w-[210px] transition-colors text-right"
                        href={insta.url}
                        rel="noreferrer"
                        target="_blank"
                        title={client.instagram}>
                        <span className="truncate">{insta.displayHandle}</span>
                        <AppIcon name="externalLink" size="xs" className="opacity-70 shrink-0" />
                      </a>
                    </div>
                  );
                })()}

                {client.birthday && (
                  <div className="flex items-center justify-between py-1">
                    <span className="text-textMuted text-[11px]">Дата рождения</span>
                    <div className="flex items-center gap-1.5">
                      <strong className="text-textPrimary">{client.birthday}</strong>
                      <span className="text-amber-400" title="Участвует в уведомлениях CRM">
                        <AppIcon name="cake" size="xs" />
                      </span>
                    </div>
                  </div>
                )}

                <div className="client-workspace-info-row flex items-center justify-between py-1">
                  <AppIcon name="user" size="sm" />
                  <span className="text-textMuted text-[11px]">Любимый мастер</span>
                  <strong className="text-textPrimary">{client.preference || "Любой мастер"}</strong>
                </div>

                <div className="client-workspace-info-row flex items-center justify-between py-1">
                  <AppIcon name="globe" size="sm" />
                  <span className="text-textMuted text-[11px]">Язык сообщений</span>
                  <strong className="text-textPrimary">{client.messageLanguage || "Польский"}</strong>
                </div>

                <div className="client-workspace-info-row flex items-center justify-between py-1">
                  <AppIcon name="gem" size="sm" />
                  <span className="text-textMuted text-[11px]">Любимая услуга</span>
                  <strong className="text-textPrimary truncate max-w-[220px]">{client.favoriteService || "—"}</strong>
                </div>

                {client.source && (
                  <div className="client-workspace-info-row flex items-center justify-between py-1">
                    <AppIcon name="link" size="sm" />
                    <span className="text-textMuted text-[11px]">Первичный источник</span>
                    <strong className="text-textPrimary">{client.source}</strong>
                  </div>
                )}

                {client.tags && (
                  <div className="flex items-center justify-between py-1">
                    <span className="text-textMuted text-[11px]">Теги</span>
                    <span className="px-1.5 py-0.5 rounded text-[10px] bg-field border border-border text-textMuted">
                      {client.tags}
                    </span>
                  </div>
                )}
              </div>
            </div>

            {/* Note Editor */}
            <div className="client-workspace-note p-3.5 rounded-xl bg-surface-2 border border-border/70 space-y-1.5">
              <div className="flex items-center justify-between">
                <strong className="client-workspace-section-title">
                  <AppIcon name="fileText" size="sm" />
                  <span>Заметка о клиенте</span>
                </strong>
                {noteSavedFeedback && (
                  <span className="text-[10px] text-emerald-400 font-medium">Сохранено</span>
                )}
              </div>
              <Textarea
                key={`${client.id}-${client.note || ""}`}
                className="w-full min-h-20 p-2.5 rounded-lg border border-border bg-field text-textPrimary text-xs resize-y focus:outline-none focus:border-borderStrong transition-all"
                defaultValue={client.note || ""}
                readOnly={!onUpdateClientNote}
                placeholder="Заметки, пожелания, противопоказания..."
                rows={3}
                onBlur={handleNoteBlur}
              />
            </div>

            {/* Loyalty Card */}
            <ClientLoyaltyCard client={client} key={client.id} />
          </div>
        )}

        {/* ===================== TAB 2: VISITS ===================== */}
        {activeTab === "visits" && (
          <div className="space-y-3">
            {/* Sub-tabs: All / Future / Past (Full-width Segmented Control) */}
            <div className="client-visit-filters" aria-label="Фильтр визитов">
              <button
                type="button"
                aria-pressed={visitHistoryFilter === "all"}
                className={`client-visit-filter ${visitHistoryFilter === "all" ? "is-active" : ""}`}
                onClick={() => setVisitHistoryFilter("all")}>
                <span>Все</span>
                <span className="client-visit-filter-count">
                  {client.appointments.length}
                </span>
              </button>

              <button
                type="button"
                aria-pressed={visitHistoryFilter === "future"}
                className={`client-visit-filter ${visitHistoryFilter === "future" ? "is-active" : ""}`}
                onClick={() => setVisitHistoryFilter("future")}>
                <span>Будущие</span>
                <span className="client-visit-filter-count">
                  {client.upcomingVisitsCount}
                </span>
              </button>

              <button
                type="button"
                aria-pressed={visitHistoryFilter === "past"}
                className={`client-visit-filter ${visitHistoryFilter === "past" ? "is-active" : ""}`}
                onClick={() => setVisitHistoryFilter("past")}>
                <span>Завершённые</span>
                <span className="client-visit-filter-count">
                  {client.completedVisitsCount}
                </span>
              </button>
            </div>

            {/* Appointments List for Drawer */}
            <div className="border border-border/70 rounded-xl overflow-hidden divide-y divide-border/40 bg-surface-2">
              {filteredAppointments.map((appointment) => (
                <div
                  key={appointment.id}
                  className="p-3 text-xs flex flex-col gap-1.5 hover:bg-field/50 transition-colors relative">
                  {onOpenAppointment&&appointmentCalendarTarget(appointment)&&<button type="button" className="calendar-appointment-link" aria-label={`Открыть визит в календаре: ${appointment.date} ${appointment.time}`} onClick={()=>onOpenAppointment(appointment)}/>}
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-textPrimary">
                      {appointment.date} {appointment.time !== "—" ? `· ${appointment.time}` : ""}
                    </span>
                    <span className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                      appointment.status === "Окончен"
                        ? "text-emerald-400 bg-emerald-400/10"
                        : appointment.status === "Запланирован"
                          ? "text-sky-400 bg-sky-400/10"
                          : "text-rose-400 bg-rose-400/10"
                    }`}>
                      {appointment.status}
                    </span>
                  </div>

                  <div className="font-medium text-textPrimary break-words">
                    {appointment.service}
                  </div>

                  <div className="client-appointment-meta flex items-center justify-between text-textMuted text-[11px] pt-1">
                    <span>{appointment.master} · {appointment.payment}</span>
                    <div className="flex items-center gap-2">
                      <strong className="text-textPrimary font-semibold">
                        {appointment.total === null ? "После визита" : formatMoney(appointment.total)}
                      </strong>
                      <Button
                        className="relative z-10"
                        leftIcon="rotateCcw"
                        size="sm"
                        variant="ghost"
                        onClick={() => handleRepeatVisit?.(client, appointment)}>
                        Повторить
                      </Button>
                    </div>
                  </div>
                </div>
              ))}

              {filteredAppointments.length === 0 && (
                <div className="p-8 text-center text-textMuted text-xs">
                  Визитов в этой категории не найдено.
                </div>
              )}
            </div>
          </div>
        )}

        {/* ===================== TAB 3: PAYMENTS ===================== */}
        {activeTab === "payments" && (
          <div className="space-y-3.5">
            <div className="grid grid-cols-2 gap-2">
              <div className="p-3 rounded-xl bg-surface-2 border border-border/70">
                <span className="text-[10px] text-textMuted uppercase font-semibold tracking-wider">Всего оплачено</span>
                <strong className="block text-base font-bold text-textPrimary mt-1">
                  {formatMoney(client.totalIncome)}
                </strong>
              </div>

              <div className={`p-3 rounded-xl bg-surface-2 border ${
                client.hasDebt ? "border-rose-500/50 bg-rose-500/5" : "border-border/70"
              }`}>
                <span className="text-[10px] text-textMuted uppercase font-semibold tracking-wider">Текущий долг</span>
                <strong className={`block text-base font-bold mt-1 ${client.hasDebt ? "text-rose-400" : "text-textPrimary"}`}>
                  {client.hasDebt ? formatMoney(client.totalDebt) : "0 zł (нет долгов)"}
                </strong>
              </div>
            </div>

            {/* List of payments */}
            <div className="border border-border/70 rounded-xl overflow-hidden divide-y divide-border/40 bg-surface-2">
              {client.appointments
                .filter((app) => app.total !== null && app.total > 0)
                .map((appointment) => (
                  <div
                    key={appointment.id}
                    className="p-3 text-xs flex items-center justify-between gap-2 hover:bg-field/50 transition-colors">
                    <div className="flex flex-col min-w-0">
                      <span className="font-semibold text-textPrimary">{appointment.date}</span>
                      <span className="text-textMuted text-[11px] break-words">{appointment.service} · {appointment.payment}</span>
                    </div>
                    <strong className="text-textPrimary font-bold text-sm shrink-0">
                      {formatMoney(appointment.total)}
                    </strong>
                  </div>
                ))}

              {client.appointments.filter((app) => app.total !== null && app.total > 0).length === 0 && (
                <div className="p-8 text-center text-textMuted text-xs">
                  Оплат по клиенту пока не зафиксировано.
                </div>
              )}
            </div>
          </div>
        )}

        {/* ===================== TAB 4: PACKAGES & CERTIFICATES ===================== */}
        {activeTab === "packages" && (
          <div className="space-y-3.5">
            {/* Active Packages */}
            <div className="space-y-2">
              <strong className="text-[11px] text-textMuted uppercase tracking-wider font-semibold block">
                Абонементы и пакеты ({client.activePackages.length})
              </strong>

              {client.activePackages.length > 0 ? (
                <div className="space-y-2">
                  {client.activePackages.map((pkg) => (
                    <div
                      key={pkg.id}
                      className="p-3 rounded-xl bg-surface-2 border border-border/70 flex flex-col gap-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <strong className="text-xs font-semibold text-textPrimary">{pkg.packageName || "Пакет"}</strong>
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-bold text-emerald-400 bg-emerald-400/10">
                          Активен
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-xs text-textMuted pt-1.5 border-t border-border/30">
                        <span>Осталось сеансов:</span>
                        <strong className="text-textPrimary font-bold">
                          {pkg.remainingVisits} из {pkg.totalVisits || pkg.visitsCount || "—"}
                        </strong>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="p-3.5 text-center text-textMuted text-xs bg-surface-2 rounded-xl border border-border/60">
                  Активных пакетов нет.
                </p>
              )}
            </div>

            {/* Active Certificates */}
            <div className="space-y-2 pt-2">
              <strong className="text-[11px] text-textMuted uppercase tracking-wider font-semibold block">
                Сертификаты ({client.activeCertificates.length})
              </strong>

              {client.activeCertificates.length > 0 ? (
                <div className="space-y-2">
                  {client.activeCertificates.map((cert) => (
                    <div
                      key={cert.id}
                      className="p-3 rounded-xl bg-surface-2 border border-border/70 flex flex-col gap-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <strong className="text-xs font-semibold text-textPrimary font-mono">
                          {cert.code || "Сертификат"}
                        </strong>
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-bold text-amber-400 bg-amber-400/10">
                          Действует
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-xs text-textMuted pt-1.5 border-t border-border/30">
                        <span>Остаток баланса:</span>
                        <strong className="text-textPrimary font-bold">
                          {getCertificateBalanceLabel(cert)}
                        </strong>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="p-3.5 text-center text-textMuted text-xs bg-surface-2 rounded-xl border border-border/60">
                  Активных сертификатов нет.
                </p>
              )}
            </div>
          </div>
        )}

        {/* ===================== TAB 5: NOTES ===================== */}
        {activeTab === "notes" && (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <strong className="text-xs font-semibold text-textPrimary">Заметки и особенности клиента</strong>
                <p className="text-[11px] text-textMuted">Сохраняется автоматически при снятии фокуса</p>
              </div>
              {noteSavedFeedback && (
                <span className="text-xs text-emerald-400 font-medium">Сохранено!</span>
              )}
            </div>

            <Textarea
              key={`${client.id}-${client.note || ""}-tab`}
              className="w-full min-h-48 p-3.5 rounded-xl border border-border bg-surface-2 text-textPrimary text-xs resize-y focus:outline-none focus:border-borderStrong transition-all leading-relaxed"
              defaultValue={client.note || ""}
              readOnly={!onUpdateClientNote}
              placeholder="Персональные пожелания, любимые зоны массажа, противопоказания, детали разговоров..."
              rows={8}
              onBlur={handleNoteBlur}
            />
          </div>
        )}

        {/* ===================== TAB 6: MESSAGES ===================== */}
        {activeTab === "messages" && (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <strong className="text-xs font-semibold text-textPrimary">История коммуникаций</strong>
                <p className="text-[11px] text-textMuted">SMS, Telegram и напоминания</p>
              </div>

              {onMessageClient && (
              <Button
                leftIcon="message"
                size="sm"
                variant="primary"
                onClick={() => onMessageClient?.(client)}>
                Написать
              </Button>
              )}
            </div>

            <div className="border border-border/70 rounded-xl overflow-hidden divide-y divide-border/40 bg-surface-2">
              {clientCommunications.map((entry) => (
                <div key={entry.id} className="p-3 flex items-center justify-between gap-2.5 text-xs">
                  <div className="flex flex-col gap-0.5">
                    <strong className="font-semibold text-textPrimary">{entry.channel}</strong>
                    <span className="text-textMuted text-[11px]">{entry.templateName}</span>
                  </div>
                  <span className="text-textFaint text-[10px]">
                    {new Date(entry.createdAt).toLocaleString("ru-RU", {
                      day: "2-digit",
                      month: "2-digit",
                      year: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </span>
                </div>
              ))}

              {clientCommunications.length === 0 && (
                <div className="p-8 text-center text-textMuted text-xs">
                  История сообщений пуста. Нажмите «Написать» для отправки сообщения.
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default memo(ClientWorkspace);
