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
      <article className="nuar-cp-appointment relative" key={appointment.id}>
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

export default function MobileClientWorkspace({
  client, activeTab, setActiveTab, visitHistoryFilter, setVisitHistoryFilter,
  filteredAppointments, clientCommunications, copiedField, copyToClipboard,
  noteSavedFeedback, handleNoteBlur, formatInstagram, formatMoney,
  formatAppointmentSummary, onClose, backLabel = "Вернуться к клиентам", onAddVisit, onEditClient, onMessageClient,
  onUpdateClientNote, handleRepeatVisit,onOpenAppointment,
}) {
  const tabs = [
    {id:"overview",label:"Обзор"},
    {id:"visits",label:"Визиты",count:client.appointments.length},
    {id:"payments",label:"Оплаты"},
    {id:"packages",label:"Пакеты",count:client.packagesCount + client.activeCertificates.length},
    {id:"notes",label:"Заметки",dot:client.hasNote},
    {id:"messages",label:"Сообщения",count:clientCommunications.length},
  ];
  const latest = client.appointments.find(appointment => appointment.status === "Окончен");
  const insta = formatInstagram(client.instagram);
  const phone = String(client.phone || "").trim();
  const normalizedPhone = phone.replace(/[^\d+]/g,"");
  const phoneValid = /^\+?\d{7,15}$/.test(normalizedPhone);
  const addVisit = () => onAddVisit?.({client: client.name, clientId: client.id, date: getTodayInput(), kind:"visit"});
  const payments = client.appointments.filter(app => app.total !== null && app.total > 0);

  return (
    <div className="client-workspace-drawer nuar-client-profile">
      <header className="nuar-cp-header">
        <IconButton label={backLabel} icon="chevronLeft" variant="ghost" onClick={onClose} />
        <div className="nuar-cp-identity">
          <h2>{client.name || client.phone || "Без имени"}</h2>
          <div className="nuar-cp-meta">
            <span className={`nuar-cp-status is-${statusTone(client.autoStatus)}`}>{client.autoStatus}</span>
            {client.isVip && <span className="nuar-cp-vip"><AppIcon name="crown" size="xs"/> VIP</span>}
            {client.hasDebt && <span className="nuar-cp-danger">Долг {formatMoney(client.totalDebt)}</span>}
          </div>
        </div>
        {onEditClient && <IconButton label="Изменить клиента" icon="edit" variant="ghost" onClick={() => onEditClient(client)} />}
      </header>

      <div className="nuar-cp-summary" aria-label="Краткая статистика клиента">
        <div><small>Визиты</small><strong>{client.visitsCount}</strong></div>
        <div><small>Ср. чек</small><strong>{formatMoney(client.averageCheck)}</strong></div>
        <div><small>Последний</small><strong>{client.lastVisit === "—" ? "—" : String(client.lastVisit).slice(0,5)}</strong></div>
      </div>
      <nav className="nuar-cp-tabs" aria-label="Разделы профиля">
        {tabs.map(tab => <button key={tab.id} type="button" aria-pressed={activeTab === tab.id}
          className={activeTab === tab.id ? "is-active" : ""} onClick={() => setActiveTab(tab.id)}>
          {tab.label}{Boolean(tab.count) && <small>{tab.count}</small>}{tab.dot && <i aria-hidden="true" />}
        </button>)}
      </nav>

      <div role="region" className="nuar-cp-body" aria-label={tabs.find(tab => tab.id === activeTab)?.label}>
        {activeTab === "overview" && <>
          <section className="nuar-cp-section">
            <h3>Следующая запись</h3>
            {client.nextAppointment ? <div className="nuar-cp-overview-item">
              <strong>{formatAppointmentSummary(client.nextAppointment)}</strong>
              <small>{client.nextAppointment.service || "Услуга не указана"}</small>
              <small>{client.nextAppointment.master}</small>
            </div> : <p className="nuar-cp-empty">Нет запланированных визитов.</p>}
          </section>
          {latest && <section className="nuar-cp-section">
            <h3>Последний визит</h3>
            <div className="nuar-cp-repeat">
              <div className="nuar-cp-overview-item"><strong>{latest.service}</strong><small>{latest.date} · {latest.master}</small></div>
              {handleRepeatVisit && <Button className="nuar-cp-text-action" leftIcon="rotateCcw" variant="ghost" onClick={() => handleRepeatVisit?.(client, latest)}>Повторить</Button>}
            </div>
          </section>}
          <section className="nuar-cp-section">
            <h3>Контакты</h3>
            <dl>
              <ProfileRow label="Телефон">{phoneValid ? <a href={`tel:${normalizedPhone}`}>{phone}</a> : phone || "Не указан"}
                {phone && <IconButton label="Скопировать телефон" icon={copiedField === "phone" ? "check" : "copy"} variant="ghost"
                  onClick={() => copyToClipboard(phone,"phone")} />}</ProfileRow>
              {client.email && <ProfileRow label="Email">{client.email}</ProfileRow>}
              {client.telegram && <ProfileRow label="Telegram"><a href={client.telegram.startsWith("http") ? client.telegram : `https://t.me/${client.telegram.replace("@","")}`} target="_blank" rel="noreferrer">{client.telegram}</a></ProfileRow>}
              {insta && <ProfileRow label="Instagram"><a href={insta.url} target="_blank" rel="noreferrer">{insta.displayHandle}</a></ProfileRow>}
              {client.birthday && <ProfileRow label="Дата рождения">{client.birthday}</ProfileRow>}
            </dl>
          </section>
          {client.note && <section className="nuar-cp-section">
            <div className="nuar-cp-section-head"><h3>Заметка</h3><Button className="nuar-cp-text-action" variant="ghost" onClick={() => setActiveTab("notes")}>Открыть</Button></div>
            <p className="nuar-cp-note-preview">{client.note}</p>
          </section>}
          <section className="nuar-cp-section">
            <h3>Предпочтения</h3>
            <dl>
              <ProfileRow label="Любимый мастер">{client.preference || "Любой мастер"}</ProfileRow>
              <ProfileRow label="Любимая услуга">{client.favoriteService || "—"}</ProfileRow>
              <ProfileRow label="Язык сообщений">{client.messageLanguage || "Польский"}</ProfileRow>
              {client.source && <ProfileRow label="Первичный источник">{client.source}</ProfileRow>}
              {client.tags && <ProfileRow label="Теги">{client.tags}</ProfileRow>}
            </dl>
          </section>
          <ClientLoyaltyCard client={client} key={client.id}/>
        </>}

        {activeTab === "visits" && <>
          <div className="nuar-cp-history-filter" role="group" aria-label="Фильтр визитов">
            {[["all","Все",client.appointments.length],["future","Будущие",client.upcomingVisitsCount],["past","Завершённые",client.completedVisitsCount]].map(([id,label,count])=>(
              <button type="button" key={id} className={visitHistoryFilter === id ? "is-active" : ""} aria-pressed={visitHistoryFilter === id} onClick={() => setVisitHistoryFilter(id)}>
                {label} <small>{count}</small>
              </button>
            ))}
          </div>
          <Appointments appointments={filteredAppointments} client={client} formatMoney={formatMoney} handleRepeatVisit={handleRepeatVisit} onOpenAppointment={onOpenAppointment}/>
        </>}

        {activeTab === "payments" && <>
          <dl className="nuar-cp-finance-summary">
            <ProfileRow label="Сумма по учёту">{formatMoney(client.totalIncome)}</ProfileRow>
            <ProfileRow className={client.hasDebt ? "nuar-cp-debt-row" : ""} label="Текущий долг">{client.hasDebt ? formatMoney(client.totalDebt) : "0 zł"}</ProfileRow>
          </dl>
          <section className="nuar-cp-section"><h3>История расчётов</h3>
            {payments.map(appointment => <div className="nuar-cp-payment-row" key={appointment.id}>
              <div><strong>{appointment.date}</strong><small>{appointment.service} · {appointment.payment}</small></div><b>{formatMoney(appointment.total)}</b>
            </div>)}
            {!payments.length && <p className="nuar-cp-empty">Оплат по клиенту пока не зафиксировано.</p>}
          </section>
        </>}

        {activeTab === "packages" && <>
          <section className="nuar-cp-section"><h3>Абонементы и пакеты ({client.activePackages.length})</h3>
            {client.activePackages.map(pkg => <div className="nuar-cp-payment-row" key={pkg.id}>
              <div><strong>{pkg.packageName || "Пакет"}</strong><small>Осталось сеансов</small></div>
              <b>{pkg.remainingVisits} из {pkg.totalVisits || pkg.visitsCount || "—"}</b>
            </div>)}
            {!client.activePackages.length && <p className="nuar-cp-empty">Активных пакетов нет.</p>}
          </section>
          <section className="nuar-cp-section"><h3>Сертификаты ({client.activeCertificates.length})</h3>
            {client.activeCertificates.map(cert => <div className="nuar-cp-payment-row" key={cert.id}>
              <div><strong>{cert.code || "Сертификат"}</strong><small>Остаток баланса</small></div><b>{getCertificateBalanceLabel(cert)}</b>
            </div>)}
            {!client.activeCertificates.length && <p className="nuar-cp-empty">Активных сертификатов нет.</p>}
          </section>
        </>}

        {activeTab === "notes" && <section className="nuar-cp-section">
          <div className="nuar-cp-section-head"><h3>Заметки и особенности клиента</h3>{noteSavedFeedback && <span className="nuar-cp-saved">Сохранено</span>}</div>
          <p className="nuar-cp-empty">{onUpdateClientNote ? "Сохраняется автоматически при снятии фокуса." : "Только просмотр."}</p>
          <Textarea aria-label="Заметка о клиенте" key={`${client.id}-${client.note || ""}-mobile`}
            defaultValue={client.note || ""} readOnly={!onUpdateClientNote}
            placeholder="Пожелания, противопоказания, особенности визитов..." rows={8} onBlur={handleNoteBlur}/>
        </section>}

        {activeTab === "messages" && <section className="nuar-cp-section"><h3>История коммуникаций</h3>
          {clientCommunications.map(entry => <div className="nuar-cp-payment-row" key={entry.id}>
            <div><strong>{entry.channel}</strong><small>{entry.templateName}</small></div>
            <small>{new Date(entry.createdAt).toLocaleString("ru-RU",{day:"2-digit",month:"2-digit",year:"numeric",hour:"2-digit",minute:"2-digit"})}</small>
          </div>)}
          {!clientCommunications.length && <p className="nuar-cp-empty">История сообщений пуста.</p>}
        </section>}
      </div>

      {(onAddVisit || onMessageClient) && <footer className="nuar-cp-footer" style={!onAddVisit||!onMessageClient?{gridTemplateColumns:"minmax(0,1fr)"}:undefined}>
        {onAddVisit && <Button className="nuar-cp-add" leftIcon="calendarPlus" variant="primary" onClick={addVisit}>Новый визит</Button>}
        {onMessageClient && <Button className="nuar-cp-message" leftIcon="message" variant="ghost" onClick={() => onMessageClient(client)}>Написать</Button>}
      </footer>}
    </div>
  );
}
