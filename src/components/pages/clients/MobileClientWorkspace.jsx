import {useId, useRef, useState} from "react";
import {appointmentCalendarTarget} from "../../../utils/calendarDeepLink.js";
import AppIcon from "../../ui/AppIcon.jsx";
import Button from "../../ui/Button.jsx";
import IconButton from "../../ui/IconButton.jsx";
import Textarea from "../../ui/Textarea.jsx";
import ClientLoyaltyCard from "./ClientLoyaltyCard.jsx";
import {getTodayInput} from "../../../utils/dateHelpers.js";
import {getCertificateBalanceLabel} from "../../../utils/certificates.js";
import "../../../styles/mobile-client-profile.css";

const statusTone = (status) => status === "Активный" || status === "Подтверждён" ? "success"
  : status === "Редко" || status === "Не закрыт" ? "warning"
    : ["Отменён", "Не пришёл"].includes(status) ? "danger" : "neutral";
const shownStatus = status => status === "Окончен" ? "Завершён" : status;

function ProfileRow({label, children, className = ""}) {
  return <div className={`nuar-cp-row ${className}`}><dt>{label}</dt><dd>{children}</dd></div>;
}

function Appointments({appointments, client, formatMoney, handleRepeatVisit,onOpenAppointment}) {
  return <div className="nuar-cp-list">
    {appointments.map(appointment => (
      <article className={`nuar-cp-appointment relative ${handleRepeatVisit ? "has-repeat" : ""}`} key={appointment.id}>
        {onOpenAppointment&&appointmentCalendarTarget(appointment)&&<button type="button" className="calendar-appointment-link" aria-label={`Открыть визит в календаре: ${appointment.date} ${appointment.time}`} onClick={()=>onOpenAppointment(appointment)}/>}
        <div className="nuar-cp-appointment-date">
          <strong>{appointment.date}</strong>
          {appointment.time !== "—" && <small>{appointment.time}</small>}
        </div>
        <div className="nuar-cp-appointment-main">
          <div className="nuar-cp-appointment-heading">
            <strong>{appointment.service}</strong>
            <b>{appointment.total === null ? "—" : formatMoney(appointment.total)}</b>
          </div>
          <div className="nuar-cp-meta">
            <span>{appointment.master}</span>
            <span>{appointment.payment}</span>
            {appointment.total === null && appointment.status === "Запланирован" && <span>Сумма после визита</span>}
            <span className={`nuar-cp-status is-${statusTone(appointment.status)}`}>{shownStatus(appointment.status)}</span>
          </div>
        </div>
        {handleRepeatVisit && <IconButton
          className="nuar-cp-repeat-icon relative z-10"
          icon="rotateCcw"
          variant="ghost"
          label={`Повторить визит ${appointment.date} ${appointment.time}`}
          onClick={() => handleRepeatVisit?.(client, appointment)}
        />}
      </article>
    ))}
    {!appointments.length && <p className="nuar-cp-empty">Визитов в этой категории не найдено.</p>}
  </div>;
}

/** Secondary profile information is kept in-place and mounted only on demand. */
function Disclosure({title, icon, summary, children, defaultOpen = false}) {
  const [open, setOpen] = useState(defaultOpen);
  const contentId = useId();
  return <section className={`nuar-cp-disclosure ${open ? "is-open" : ""}`}>
    <button className="nuar-cp-disclosure-trigger" type="button" aria-expanded={open} aria-controls={contentId} onClick={() => setOpen(value => !value)}>
      <AppIcon name={icon} size="sm" className="nuar-cp-disclosure-icon"/>
      <span className="nuar-cp-disclosure-copy"><strong>{title}</strong>{summary && <small>{summary}</small>}</span>
      <AppIcon name="chevronDown" size="sm" className="nuar-cp-disclosure-chevron"/>
    </button>
    <div id={contentId} hidden={!open} className="nuar-cp-disclosure-content">{open && children}</div>
  </section>;
}

function VisitPreview({title,appointment,emptyText,formatAppointmentSummary,onOpenAppointment,repeat}) {
  const canOpen = Boolean(appointment && onOpenAppointment && appointmentCalendarTarget(appointment));
  return <section className="nuar-cp-visit-preview">
    <h3>{title}</h3>
    {appointment ? <div className="nuar-cp-visit-preview-row">
      {canOpen ? <button className="nuar-cp-visit-preview-link" type="button"
        aria-label={`Открыть визит в календаре: ${appointment.date} ${appointment.time}`}
        onClick={()=>onOpenAppointment(appointment)}>
        <span className="nuar-cp-overview-item">
          <strong>{appointment.service || "Услуга не указана"}</strong>
          <small>{formatAppointmentSummary(appointment)}{appointment.master && appointment.master !== "—" ? ` · ${appointment.master}` : ""}</small>
        </span>
        <AppIcon name="chevronRight" size="xs"/>
      </button> : <div className="nuar-cp-overview-item">
        <strong>{appointment.service || "Услуга не указана"}</strong>
        <small>{formatAppointmentSummary(appointment)}{appointment.master && appointment.master !== "—" ? ` · ${appointment.master}` : ""}</small>
      </div>}
      {repeat && <IconButton className="nuar-cp-repeat-icon" label="Повторить последний визит" icon="rotateCcw" variant="ghost" onClick={repeat}/>}
    </div> : <p className="nuar-cp-empty">{emptyText}</p>}
  </section>;
}

export default function MobileClientWorkspace({
  client, activeTab, setActiveTab, visitHistoryFilter, setVisitHistoryFilter,
  filteredAppointments, clientCommunications, copiedField, copyToClipboard,
  noteSavedFeedback, handleNoteBlur, formatInstagram, formatMoney,
  formatAppointmentSummary, onClose, backLabel = "Вернуться к клиентам", onAddVisit, onEditClient, onMessageClient,
  onUpdateClientNote, handleRepeatVisit,onOpenAppointment,
  closeIcon = "chevronLeft", workspaceActions,
}) {
  // Desktop still uses individual tabs. When resizing from desktop, reveal
  // the same section inside the mobile overview instead of losing it.
  const mode = activeTab === "visits" ? "visits" : "overview";
  const bodyRef = useRef(null);
  const selectMode = (next) => {
    if (mode === next) return;
    setActiveTab(next);
    bodyRef.current?.scrollTo({top:0});
  };
  const latest = client.appointments.find(appointment => appointment.status === "Окончен");
  const insta = formatInstagram(client.instagram);
  const phone = String(client.phone || "").trim();
  const normalizedPhone = phone.replace(/[^\d+]/g,"");
  const phoneValid = /^\+?\d{7,15}$/.test(normalizedPhone);
  const addVisit = () => onAddVisit?.({client: client.name, clientId: client.id, date: getTodayInput(), kind:"visit"});
  const payments = client.paymentHistory ?? client.appointments.filter(app => app.status === "Окончен" && app.total !== null && app.total > 0);
  const packages = client.activePackages ?? [];
  const certificates = client.activeCertificates ?? [];
  const packageCount = packages.length + certificates.length;
  const note = String(client.note || "").trim();
  const hasActions = Boolean(onAddVisit || onMessageClient || workspaceActions);

  return (
    <div className="client-workspace-drawer nuar-client-profile nuar-client-profile-compact">
      <header className="nuar-cp-top">
        <div className="nuar-cp-header">
          <IconButton label={backLabel} icon={closeIcon} variant="ghost" onClick={onClose} />
          <div className="nuar-cp-identity">
            <h2>{client.name || client.phone || "Без имени"}</h2>
            <div className="nuar-cp-meta">
              {client.autoStatus && <span className={`nuar-cp-status is-${statusTone(client.autoStatus)}`}>{client.autoStatus}</span>}
              {client.isVip && <span className="nuar-cp-vip"><AppIcon name="crown" size="xs"/> VIP</span>}
              {client.hasDebt && <span className="nuar-cp-danger">Долг {formatMoney(client.totalDebt)}</span>}
            </div>
          </div>
          {onEditClient && <IconButton label="Изменить клиента" icon="edit" variant="ghost" onClick={() => onEditClient(client)} />}
        </div>
        <div className="nuar-cp-contact-line">
          {phoneValid ? <a href={`tel:${normalizedPhone}`} aria-label={`Позвонить: ${phone}`}><AppIcon name="phone" size="sm"/>{phone}</a>
            : <span>{phone || "Телефон не указан"}</span>}
          {phone && copyToClipboard && <IconButton label="Скопировать телефон" icon={copiedField === "phone" ? "check" : "copy"} variant="ghost" onClick={() => copyToClipboard(phone,"phone")}/>}
        </div>
        {hasActions && <div className={`nuar-cp-primary-actions ${onAddVisit && onMessageClient ? "has-secondary" : ""} ${workspaceActions ? "has-more" : ""} ${!onAddVisit&&!onMessageClient ? "only-more" : ""}`}>
          {onAddVisit && <Button className="nuar-cp-add" leftIcon="calendarPlus" variant="primary" onClick={addVisit}>Новый визит</Button>}
          {onMessageClient && <Button className="nuar-cp-message" leftIcon="message" variant={onAddVisit ? "ghost" : "primary"} onClick={() => onMessageClient(client)}>Написать</Button>}
          {workspaceActions && <div className="nuar-cp-workspace-menu">{workspaceActions}</div>}
        </div>}
      </header>

      <nav className="nuar-cp-tabs" aria-label="Разделы профиля">
        <button type="button" aria-pressed={mode === "overview"} className={mode === "overview" ? "is-active" : ""} onClick={()=>selectMode("overview")}>Обзор</button>
        <button type="button" aria-pressed={mode === "visits"} className={mode === "visits" ? "is-active" : ""} onClick={()=>selectMode("visits")}>Визиты <small>{client.appointments.length}</small></button>
      </nav>

      <div ref={bodyRef} role="region" className="nuar-cp-body" aria-label={mode === "visits" ? "Визиты" : "Обзор"}>
        {mode === "overview" && <>
          <div className="nuar-cp-summary" aria-label="Краткая статистика клиента">
            <div><small>Визиты</small><strong>{client.visitsCount}</strong></div>
            <div><small>Средний платёж</small><strong>{formatMoney(client.averageCheck)}</strong></div>
            <div><small>По учёту оплат</small><strong>{formatMoney(client.totalIncome)}</strong></div>
          </div>
          <div className="nuar-cp-visit-previews">
            <VisitPreview title="Следующая запись" appointment={client.nextAppointment} emptyText="Нет запланированных визитов."
              formatAppointmentSummary={formatAppointmentSummary} onOpenAppointment={onOpenAppointment}/>
            {latest && <VisitPreview title="Последний визит" appointment={latest} formatAppointmentSummary={formatAppointmentSummary}
              onOpenAppointment={onOpenAppointment} repeat={handleRepeatVisit ? ()=>handleRepeatVisit(client,latest) : undefined}/>}
          </div>

          <Disclosure title="Заметка" icon="fileText" summary={note || "Нет заметки"} defaultOpen={activeTab === "notes"}>
            <div className="nuar-cp-section-head">
              <small className="nuar-cp-empty">{onUpdateClientNote ? "Сохраняется автоматически при снятии фокуса." : "Только просмотр."}</small>
              {noteSavedFeedback && <span className="nuar-cp-saved" role="status">Сохранено</span>}
            </div>
            <Textarea aria-label="Заметка о клиенте" key={`${client.id}-${client.note || ""}-mobile`}
              defaultValue={client.note || ""} readOnly={!onUpdateClientNote}
              placeholder="Пожелания, противопоказания, особенности визитов..." rows={5} onBlur={handleNoteBlur}/>
          </Disclosure>

          <Disclosure title="Пакеты и сертификаты" icon="package"
            summary={packageCount ? `${packages.length} пак. · ${certificates.length} серт.` : "Нет активных"}
            defaultOpen={activeTab === "packages"}>
            <h3>Абонементы и пакеты ({packages.length})</h3>
            {packages.map(pkg => <div className="nuar-cp-payment-row" key={pkg.id}>
              <div><strong>{pkg.packageName || "Пакет"}</strong><small>Осталось сеансов</small></div>
              <b>{pkg.remainingVisits} из {pkg.totalVisits || pkg.visitsCount || "—"}</b>
            </div>)}
            {!packages.length && <p className="nuar-cp-empty">Нет активных пакетов.</p>}
            <h3 className="nuar-cp-subheading">Сертификаты ({certificates.length})</h3>
            {certificates.map(cert => <div className="nuar-cp-payment-row" key={cert.id}>
              <div><strong>{cert.code || "Сертификат"}</strong><small>Остаток баланса</small></div><b>{getCertificateBalanceLabel(cert)}</b>
            </div>)}
            {!certificates.length && <p className="nuar-cp-empty">Нет активных сертификатов.</p>}
          </Disclosure>

          <Disclosure title="Оплаты" icon="wallet" summary={client.hasDebt ? `Долг ${formatMoney(client.totalDebt)}` : payments.length ? `${formatMoney(client.totalIncome)} по учёту` : "Нет записей об оплатах"}
            defaultOpen={activeTab === "payments"}>
            <dl className="nuar-cp-finance-summary">
              <ProfileRow label="По учёту оплат">{formatMoney(client.totalIncome)}</ProfileRow>
              <ProfileRow className={client.hasDebt ? "nuar-cp-debt-row" : ""} label="Текущий долг">{client.hasDebt ? formatMoney(client.totalDebt) : "0 zł"}</ProfileRow>
            </dl>
            <section aria-label="История оплат"><h3 className="nuar-cp-subheading">История оплат</h3>
              {payments.map(payment => <div className="nuar-cp-payment-row" key={payment.id}>
                <div><strong>{payment.date}</strong><small>{payment.service} · {payment.payment}</small></div><b>{formatMoney(payment.total)}</b>
              </div>)}
              {!payments.length && <p className="nuar-cp-empty">Оплат по клиенту пока не зафиксировано.</p>}
            </section>
          </Disclosure>

          <Disclosure title="Данные клиента" icon="user" summary="Контакты и предпочтения">
            <dl>
              {client.email && <ProfileRow label="Email">{client.email}</ProfileRow>}
              {client.telegram && <ProfileRow label="Telegram"><a href={client.telegram.startsWith("http") ? client.telegram : `https://t.me/${client.telegram.replace("@","")}`} target="_blank" rel="noreferrer">{client.telegram}</a></ProfileRow>}
              {insta && <ProfileRow label="Instagram"><a href={insta.url} target="_blank" rel="noreferrer">{insta.displayHandle}</a></ProfileRow>}
              {client.birthday && <ProfileRow label="Дата рождения">{client.birthday}</ProfileRow>}
              <ProfileRow label="Любимый мастер">{client.preference || "Любой мастер"}</ProfileRow>
              <ProfileRow label="Любимая услуга">{client.favoriteService || "—"}</ProfileRow>
              <ProfileRow label="Язык сообщений">{client.messageLanguage || "Польский"}</ProfileRow>
              {client.source && <ProfileRow label="Первичный источник">{client.source}</ProfileRow>}
              {client.tags && <ProfileRow label="Теги">{client.tags}</ProfileRow>}
            </dl>
          </Disclosure>

          <Disclosure title="Сообщения" icon="message" summary={clientCommunications.length ? `${clientCommunications.length} в журнале` : "История пуста"} defaultOpen={activeTab === "messages"}>
            {clientCommunications.map(entry => <div className="nuar-cp-payment-row" key={entry.id}>
              <div><strong>{entry.channel}</strong><small>{entry.templateName}</small></div>
              <small>{new Date(entry.createdAt).toLocaleString("ru-RU",{day:"2-digit",month:"2-digit",year:"numeric",hour:"2-digit",minute:"2-digit"})}</small>
            </div>)}
            {!clientCommunications.length && <p className="nuar-cp-empty">История сообщений пуста.</p>}
          </Disclosure>
          <Disclosure title="NUARR Club" icon="shield" summary="Карта лояльности">
            <ClientLoyaltyCard client={client} key={client.id}/>
          </Disclosure>
        </>}

        {mode === "visits" && <>
          <div className="nuar-cp-history-filter" role="group" aria-label="Фильтр визитов">
            {[["all","Все",client.appointments.length],["future","Будущие",client.upcomingVisitsCount],["past","Завершённые",client.completedVisitsCount]].map(([id,label,count])=>(
              <button type="button" key={id} className={visitHistoryFilter === id ? "is-active" : ""} aria-pressed={visitHistoryFilter === id} onClick={() => setVisitHistoryFilter(id)}>
                {label} <small>{count}</small>
              </button>
            ))}
          </div>
          <Appointments appointments={filteredAppointments} client={client} formatMoney={formatMoney} handleRepeatVisit={handleRepeatVisit} onOpenAppointment={onOpenAppointment}/>
        </>}
      </div>
    </div>
  );
}
