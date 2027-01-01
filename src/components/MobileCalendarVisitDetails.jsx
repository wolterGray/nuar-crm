import {useEffect, useRef, useState} from "react";
import {createPortal} from "react-dom";
import MobileSheet from "./MobileSheet.jsx";
import {AppIcon, Button, IconButton} from "./ui/index.js";
import {getEntryMasters} from "../utils/parallelVisits.js";
import {isExplicitUnpaidVisit} from "../utils/visitDetailModel.js";
import {getCalendarVisitDisplayStatus} from "../utils/calendarVisitStatus.js";
import {formatMoney, toDisplayDate} from "../utils/formatters.jsx";
import {getVisitCommission, getVisitDebt, getVisitTransactionTotal} from "../utils/visits.jsx";
import "../styles/mobile-visit-details.css";

const statusLabels = {
  scheduled: "Записан", confirmed: "Записан", completed: "Завершён",
  in_progress: "Идёт сейчас", needs_closing: "Не закрыт",
  cancelled: "Отменён", no_show: "Не пришёл",
};

function DetailRow({label, children, className = ""}) {
  return <div className={`nuar-vd-row ${className}`}><dt>{label}</dt><dd>{children}</dd></div>;
}

export default function MobileCalendarVisitDetails({
  clientName, clientContact, entry, serviceName, endTime, employeeEarnings = [],
  now, canMessage = true, onAdd, onClose, onEdit, onCancel, onDelete, onRemind, onComplete, onNoShow,
  displayStatus: suppliedStatus, onOpenProfile, showFinancialDetails = false, showPaymentWarning = false,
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
  const displayStatus = suppliedStatus || getCalendarVisitDisplayStatus(entry, now || new Date(), entry.date);
  const hasAmount = entry.amount !== undefined && entry.amount !== null && String(entry.amount).trim() !== "";
  const amount = hasAmount ? formatMoney(entry.amount) : "—";
  const debt = getVisitDebt(entry);
  const transactionAmount = formatMoney(getVisitTransactionTotal(entry));
  const masters = getEntryMasters(entry);
  const phone = String(clientContact || "").trim();
  const normalizedPhone = phone.replace(/[^\d+]/g, "");
  const hasPhone = /^\+?\d{7,15}$/.test(normalizedPhone);
  const note = String(entry.note || "").trim();
  const canCancel = onCancel && !["completed","cancelled","no_show"].includes(displayStatus);
  const hasMenu = Boolean(onAdd || canCancel || onDelete || onNoShow || (onComplete&&onEdit));
  const primaryAction = onComplete || onEdit || onOpenProfile || (canMessage && onRemind) || onClose;
  const primaryLabel = onComplete ? "Завершить визит" : onEdit ? (showPaymentWarning || displayStatus==="needs_closing" ? "Проверить оплату" : "Редактировать")
    : onOpenProfile ? "Профиль клиента" : canMessage && onRemind ? "Написать" : "Закрыть";
  const primaryIcon = onComplete ? "wallet" : onEdit ? (showPaymentWarning || displayStatus==="needs_closing" ? "wallet" : "edit")
    : onOpenProfile ? "user" : canMessage && onRemind ? "message" : undefined;

  const sheet = (
    <MobileSheet
      className="calendar-client-card nuar-visit-details"
      isOpen
      labelledBy="calendar-client-card-title"
      title={clientName || "Карточка визита"}
      description={toDisplayDate(entry.date)}
      onClose={onClose}
      footer={
        <div className="nuar-vd-actions" style={{gridTemplateColumns:`minmax(0,1.3fr) ${onRemind && primaryAction!==onRemind ? "minmax(0,1fr)" : ""} ${hasMenu?"44px":""}`}}>
          <Button className="nuar-vd-edit" leftIcon={primaryIcon} variant="primary" onClick={()=>primaryAction?.()}>{primaryLabel}</Button>
          {onRemind && primaryAction!==onRemind && <Button className="nuar-vd-message" leftIcon="message" variant="ghost" disabled={!canMessage} title={!canMessage ? "Клиент не связан с карточкой" : undefined} onClick={onRemind}>Написать</Button>}
          {hasMenu && <div className="nuar-vd-more" ref={menuRef}>
            <IconButton className="nuar-vd-more-trigger" icon="more" label="Дополнительные действия" variant="ghost"
              aria-expanded={menuOpen} aria-haspopup="menu" onClick={() => setMenuOpen(open => !open)} />
            {menuOpen && <div className="nuar-vd-menu" role="menu" aria-label="Действия с визитом">
              {onComplete&&onEdit&&<button type="button" role="menuitem" onClick={()=>actions(onEdit)}><AppIcon name="edit" size="sm"/>Редактировать</button>}
              {onNoShow&&<button type="button" role="menuitem" onClick={()=>actions(onNoShow)}><AppIcon name="ban" size="sm"/>Не пришёл</button>}
              {onAdd && <button type="button" role="menuitem" onClick={() => actions(onAdd)}><AppIcon name="calendarPlus" size="sm" />Новая запись</button>}
              {canCancel && <button type="button" role="menuitem" onClick={() => actions(onCancel)}><AppIcon name="ban" size="sm" />Отменить визит</button>}
              {onDelete && <button className="is-danger" type="button" role="menuitem" onClick={() => actions(onDelete)}><AppIcon name="trash" size="sm" />Удалить запись</button>}
            </div>}
          </div>}
        </div>
      }>
      <section className="nuar-vd-overview" aria-label="Основное">
        <div className="nuar-vd-status-line">
          <span className={`nuar-vd-status is-${(displayStatus==="confirmed"?"scheduled":displayStatus).replaceAll("_", "-")}`}>{statusLabels[displayStatus] || statusLabels.scheduled}</span>
        </div>
        <h3>{serviceName}</h3>
        <div className="nuar-vd-overview-line">
          <span><AppIcon name="clock" size="sm" /> {entry.time || "Время не указано"}{endTime ? `–${endTime}` : ""}{Number(entry.duration) > 0 ? ` · ${entry.duration} мин` : ""}</span>
          <span className="nuar-vd-amount"><small>Стоимость</small><strong>{amount}</strong></span>
        </div>
      </section>
      <dl className="nuar-vd-details" aria-label="Детали визита">
        <DetailRow label={masters.length > 1 ? "Мастера" : "Мастер"}>{masters.join(" · ") || "—"}</DetailRow>
        {entry.secondMasterMode === "standby" && <DetailRow label="Второй мастер">На подхвате{Object.hasOwn(entry,"standbyCompensation") ? (entry.standbyCompensation == null || entry.standbyCompensation === "" ? " · выплата не указана" : " · выплата указана") : ""}</DetailRow>}
        <DetailRow label="Телефон">{hasPhone ? <a href={`tel:${normalizedPhone}`}><AppIcon name="phone" size="xs" />{phone}</a> : phone || "Не указан"}</DetailRow>
        <DetailRow label="Оплата">{isExplicitUnpaidVisit(entry)?"Долг · не оплачено":entry.payment || "Не указана"}</DetailRow>
        {!showFinancialDetails && <DetailRow label="Комиссия">{entry.commissionType || "Без комиссии"}</DetailRow>}
        {!showFinancialDetails && debt > 0 && <DetailRow className="nuar-vd-debt" label="Долг">{formatMoney(debt)}</DetailRow>}
        {!showFinancialDetails && transactionAmount !== amount && <DetailRow label="Сумма по записи">{transactionAmount}</DetailRow>}
      </dl>
      {showFinancialDetails && <section className="nuar-vd-section nuar-vd-payment-summary" aria-label="Расчёт">
        <h4>Расчёт</h4>
        <dl className="nuar-vd-financial-grid">
          <DetailRow label="Скидка">{Number(entry.discount)>0 ? `${entry.discount}%` : "0%"}</DetailRow>
          <DetailRow label="Комиссия">{formatMoney(getVisitCommission(entry))}</DetailRow>
          <DetailRow label="Чаевые">{formatMoney(entry.tip)}</DetailRow>
          <DetailRow label="Доп. сумма">{formatMoney(entry.extra)}</DetailRow>
          <DetailRow className={debt>0?"nuar-vd-debt":""} label="Долг">{formatMoney(debt)}</DetailRow>
          <DetailRow label="Итог">{transactionAmount}</DetailRow>
        </dl>
        {entry.commissionType && entry.commissionType!=="Без комиссии" && <p className="nuar-vd-commission-type">{entry.commissionType}</p>}
      </section>}
      {showPaymentWarning && !onComplete && <p className="nuar-vd-payment-warning" role="status">Способ оплаты не указан. Проверьте фактический расчёт перед изменением записи.</p>}
      {onOpenProfile && primaryAction!==onOpenProfile && <Button className="nuar-vd-profile-link" leftIcon="user" rightIcon="chevronRight" variant="ghost" onClick={onOpenProfile}>Профиль клиента</Button>}
      {!canMessage && !onRemind && !onOpenProfile && <p className="nuar-vd-link-hint">Клиент не связан с карточкой</p>}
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
