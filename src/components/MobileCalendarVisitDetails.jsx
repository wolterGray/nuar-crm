import {useEffect, useRef, useState} from "react";
import {createPortal} from "react-dom";
import MobileSheet from "./MobileSheet.jsx";
import {AppIcon, Button, IconButton} from "./ui/index.js";
import {getEntryMasters} from "../utils/parallelVisits.js";
import {getCalendarVisitDisplayStatus} from "../utils/calendarVisitStatus.js";
import {formatMoney, toDisplayDate} from "../utils/formatters.jsx";
import {getVisitDebt, getVisitTransactionTotal} from "../utils/visits.jsx";
import "../styles/mobile-visit-details.css";

const statusLabels = {
  scheduled: "Запланирован", confirmed: "Подтверждён", completed: "Завершён",
  in_progress: "Идёт сейчас", needs_closing: "Не закрыт",
  cancelled: "Отменён", no_show: "Не пришёл",
};

function DetailRow({label, children, className = ""}) {
  return <div className={`nuar-vd-row ${className}`}><dt>{label}</dt><dd>{children}</dd></div>;
}

export default function MobileCalendarVisitDetails({
  clientName, clientContact, entry, serviceName, endTime, employeeEarnings = [],
  now, canMessage = true, onAdd, onClose, onEdit, onCancel, onDelete, onRemind, onConfirm,
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef(null);
  useEffect(() => {
    if (!menuOpen) return undefined;
    const dismiss = (event) => {
      if (!menuRef.current?.contains(event.target)) setMenuOpen(false);
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [menuOpen]);
  const actions = (action) => {
    setMenuOpen(false);
    action?.();
  };
  const displayStatus = getCalendarVisitDisplayStatus(entry, now || new Date(), entry.date);
  const hasAmount = entry.amount !== undefined && entry.amount !== null && String(entry.amount).trim() !== "";
  const amount = hasAmount ? formatMoney(entry.amount) : "—";
  const debt = getVisitDebt(entry);
  const transactionAmount = formatMoney(getVisitTransactionTotal(entry));
  const masters = getEntryMasters(entry);
  const phone = String(clientContact || "").trim();
  const normalizedPhone = phone.replace(/[^\d+]/g, "");
  const hasPhone = /^\+?\d{7,15}$/.test(normalizedPhone);
  const note = String(entry.note || "").trim();
  const canCancel = !["cancelled", "no_show"].includes(entry.status);

  const sheet = (
    <MobileSheet
      className="calendar-client-card nuar-visit-details"
      isOpen
      labelledBy="calendar-client-card-title"
      title={clientName || "Карточка визита"}
      description={toDisplayDate(entry.date)}
      onClose={onClose}
      footer={
        <div className="nuar-vd-actions">
          <Button className="nuar-vd-edit" leftIcon="edit" variant="primary" onClick={onEdit}>Редактировать</Button>
          <Button className="nuar-vd-message" leftIcon="message" variant="ghost" disabled={!canMessage} title={!canMessage ? "Клиент не связан с карточкой" : undefined} onClick={onRemind}>Написать</Button>
          <div className="nuar-vd-more" ref={menuRef}>
            <IconButton className="nuar-vd-more-trigger" icon="more" label="Дополнительные действия" variant="ghost"
              aria-expanded={menuOpen} aria-haspopup="menu" onClick={() => setMenuOpen(open => !open)} />
            {menuOpen && <div className="nuar-vd-menu" role="menu" aria-label="Действия с визитом">
              <button type="button" role="menuitem" onClick={() => actions(onAdd)}><AppIcon name="calendarPlus" size="sm" />Новая запись</button>
              {canCancel && <button type="button" role="menuitem" onClick={() => actions(onCancel)}><AppIcon name="ban" size="sm" />Отменить визит</button>}
              <button className="is-danger" type="button" role="menuitem" onClick={() => actions(onDelete)}><AppIcon name="trash" size="sm" />Удалить запись</button>
            </div>}
          </div>
        </div>
      }>
      <section className="nuar-vd-overview" aria-label="Основное">
        <div className="nuar-vd-status-line">
          <span className={`nuar-vd-status is-${displayStatus.replaceAll("_", "-")}`}>{statusLabels[displayStatus] || statusLabels.scheduled}</span>
          {onConfirm && <Button className="nuar-vd-confirm" variant="ghost" leftIcon="check" onClick={onConfirm}>Подтвердить</Button>}
        </div>
        <h3>{serviceName}</h3>
        <div className="nuar-vd-overview-line">
          <span><AppIcon name="clock" size="sm" /> {entry.time}–{endTime}{Number(entry.duration) > 0 ? ` · ${entry.duration} мин` : ""}</span>
          <span className="nuar-vd-amount"><small>Стоимость</small><strong>{amount}</strong></span>
        </div>
      </section>
      <dl className="nuar-vd-details" aria-label="Детали визита">
        <DetailRow label={masters.length > 1 ? "Мастера" : "Мастер"}>{masters.join(" · ") || "—"}</DetailRow>
        <DetailRow label="Телефон">{hasPhone ? <a href={`tel:${normalizedPhone}`}><AppIcon name="phone" size="xs" />{phone}</a> : phone || "Не указан"}</DetailRow>
        <DetailRow label="Оплата">{entry.payment || "Не указана"}</DetailRow>
        <DetailRow label="Комиссия">{entry.commissionType || "Без комиссии"}</DetailRow>
        {debt > 0 ? (
          <DetailRow className="nuar-vd-debt" label="Долг">{formatMoney(debt)}</DetailRow>
        ) : transactionAmount !== amount ? (
          <DetailRow label="Сумма по записи">{transactionAmount}</DetailRow>
        ) : null}
      </dl>
      {employeeEarnings.length > 0 && (
        <section className="nuar-vd-section" aria-label="Начисления мастерам">
          <h4>Начисления мастерам</h4>
          <ul className="nuar-vd-earnings">
            {employeeEarnings.map(earning => (
              <li key={earning.id}>
                <span><strong>{earning.employee?.name || entry.master || "Мастер"}</strong>
                  <small>{earning.commissionPercent != null && Number.isFinite(Number(earning.commissionPercent)) ? `${Number(earning.commissionPercent)}% · ` : ""}{earning.payoutId
                    ? `Выплачено${earning.payout?.paidAt ? " " + new Date(earning.payout.paidAt).toLocaleDateString("ru-RU") : ""}`
                    : "Не выплачено"}</small>
                </span>
                <b>{formatMoney(earning.amount)}</b>
              </li>
            ))}
          </ul>
        </section>
      )}
      {note && (
        <section className="nuar-vd-section" aria-label="Комментарий к визиту">
          <h4>Комментарий к визиту</h4>
          <p>{note}</p>
        </section>
      )}
    </MobileSheet>
  );
  // Render in the app shell, outside the scrolling calendar stacking
  // context, so the bottom navigation never covers the action bar.
  const root = typeof document !== "undefined" ? document.querySelector(".crm-shell") : null;
  return root ? createPortal(sheet, root) : sheet;
}
