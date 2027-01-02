import {useCallback, useEffect, useMemo, useRef, useState} from "react";
import {createPortal} from "react-dom";
import "./WaitlistPanel.css";
import {useModalScrollLock} from "../hooks/useModalScrollLock.js";
import {useBreakpoint} from "../hooks/useBreakpoint.js";
import {
  formatWaitlistDisplayDate,
  formatWaitlistDisplayTime,
  getWaitlistUrgency,
  parseWaitlistEntryDetails,
} from "../utils/waitlist.js";
import {AppIcon, Badge, Button, IconButton} from "./ui/index.js";
import {formatMoney} from "../utils/formatters.jsx";
import {mobileWaitlistDuration} from "../utils/mobileWaitlist.js";

export default function WaitlistDetailDrawer({
  clientProfiles = [],
  entry = null,
  isOpen = false,
  onBook,
  onClose,
  onEdit,
  onMessage,
  onMarkOffered,
  onRemove,
  onReject,
  fromCalendar = false,
  onRestore,
}) {
  useModalScrollLock(isOpen);
  const {isMobile} = useBreakpoint();
  const [copiedId, setCopiedId] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [rejectConfirm,setRejectConfirm]=useState(false);
  const [rejecting,setRejecting]=useState(false);
  const rejectInFlight=useRef(false);
  const [marking, setMarking] = useState(false);
  const [booking,setBooking]=useState(false);
  const [bookingError,setBookingError]=useState("");
  const bookingInFlight=useRef(false);

  const details = useMemo(
    () => (entry ? parseWaitlistEntryDetails(entry, clientProfiles) : null),
    [entry, clientProfiles],
  );

  const cleanPhone = details?.clientPhone
    ? details.clientPhone.replace(/[^\d+]/g, "")
    : "";

  const formattedPhone = details?.clientPhone || "";

  const handleCopyId = useCallback(async () => {
    if (!details?.siteBookingRequestId) return;
    try {
      await navigator.clipboard.writeText(details.siteBookingRequestId);
      setCopiedId(true);
      window.setTimeout(() => setCopiedId(false), 2000);
    } catch {
      // ignore clipboard error
    }
  }, [details]);

  const handleContact = useCallback(() => {
    if (!details) return;
    if (details.linkedClient) {
      onMessage?.(details.rawEntry);
      return;
    }
    if (cleanPhone) {
      window.open(`https://wa.me/${cleanPhone.replace("+", "")}`, "_blank", "noopener,noreferrer");
      return;
    }
    if (details.clientEmail) {
      window.location.href = `mailto:${details.clientEmail}`;
    }
  }, [details, cleanPhone, onMessage]);

  const handleBookClick = useCallback(async () => {
    if (!entry || !details?.canBook || !onBook || bookingInFlight.current) return;
    bookingInFlight.current=true;
    setBooking(true);
    setBookingError("");
    try {
      if (await onBook(entry) !== false) onClose?.();
      else setBookingError("Не удалось открыть запись. Проверьте данные заявки и попробуйте ещё раз.");
    } catch {
      setBookingError("Не удалось открыть запись. Проверьте соединение и попробуйте ещё раз.");
    } finally {
      bookingInFlight.current=false;
      setBooking(false);
    }
  }, [entry, details?.canBook, onBook, onClose]);

  const handleEditClick = useCallback(() => {
    if (!entry) return;
    setMenuOpen(false);
    onEdit?.(entry);
    onClose?.();
  }, [entry, onEdit, onClose]);

  const handleDeleteClick = useCallback(() => {
    if (!entry) return;
    setMenuOpen(false);
    setConfirmDelete(false);
    onRemove?.(entry);
    onClose?.();
  }, [entry, onRemove, onClose]);

  const handleRestoreClick = useCallback(() => {
    if (!entry) return;
    onRestore?.(entry.id);
    onClose?.();
  }, [entry, onRestore, onClose]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === "Escape") {
        if(rejectConfirm){setRejectConfirm(false);}
        else if (confirmDelete) {
          setConfirmDelete(false);
        } else if (menuOpen) {
          setMenuOpen(false);
        } else {
          onClose?.();
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, menuOpen, confirmDelete, rejectConfirm, onClose]);

  if (!isOpen || !details) return null;

  const drawerElement = (
    <div
      className={`waitlist-drawer-backdrop mac-window-backdrop ${isMobile ? "is-mobile" : "is-desktop"}`}
      role="presentation"
      onClick={onClose}
    >
      <aside
        aria-label="Детали заявки"
        className={`waitlist-drawer mac-window-surface ${isMobile ? "waitlist-drawer-mobile" : "waitlist-drawer-desktop"}`}
        role="dialog"
        aria-modal="true"
        onClick={(event) => event.stopPropagation()}
      >
        {/* Header */}
        <header className="waitlist-drawer-header">
          <div className="waitlist-drawer-header-left">
            <div className="waitlist-drawer-title-row">
              <h2 className="waitlist-drawer-client-name">{details.clientName}</h2>
              <Badge size="sm" variant={details.statusBadge.variant}>
                {details.statusBadge.label}
              </Badge>
            </div>
            <div className="waitlist-drawer-source-row">
              <span className={`waitlist-source-pill waitlist-source-${details.source}`}>
                <AppIcon name={details.source === "site" ? "globe" : "user"} size="xs" />
                {details.sourceLabel}
              </span>
              {details.createdAt ? (
                <span className="waitlist-drawer-created">
                  Создана: {new Date(details.createdAt).toLocaleDateString("ru-RU", {day: "numeric", month: "short", hour: "2-digit", minute: "2-digit"})}
                </span>
              ) : null}
            </div>
          </div>

          <div className="waitlist-drawer-header-actions">
            {/* Secondary actions dropdown */}
            <div className="waitlist-drawer-menu-wrap">
              <IconButton
                aria-expanded={menuOpen}
                aria-label="Опции заявки"
                className="waitlist-drawer-menu-btn"
                icon="moreVertical"
                size="sm"
                variant="ghost"
                onClick={() => setMenuOpen((prev) => !prev)}
              />

              {menuOpen ? (
                <>
                  <div className="waitlist-menu-backdrop" onClick={() => setMenuOpen(false)} />
                  <div className="waitlist-menu-dropdown" role="menu">
                    {!details.isDeleted ? (
                      <>
                        {details.canBook && !details.isSiteBooking && onEdit ? <button className="waitlist-menu-item" type="button" onClick={handleEditClick}><AppIcon name="edit" size="sm" /><span>Редактировать пожелания</span></button> : null}
                        {details.canBook && details.isActive && onMarkOffered ? <button className="waitlist-menu-item" disabled={marking} type="button" onClick={async () => {
                          setMarking(true);
                          try { await onMarkOffered(entry); } finally {setMarking(false); setMenuOpen(false);}
                        }}><AppIcon name="check" size="sm" /><span>Отметить: предложение отправлено</span></button> : null}
                        {details.canBook&&onReject?<button type="button" className="waitlist-menu-item text-danger" onClick={()=>{setMenuOpen(false);setRejectConfirm(true);}}><AppIcon name="ban" size="sm"/><span>Отклонить заявку</span></button>:null}
                        {onRemove?<button
                          className="waitlist-menu-item text-danger"
                          type="button"
                          onClick={() => {
                            setMenuOpen(false);
                            setConfirmDelete(true);
                          }}
                        >
                          <AppIcon name="trash" size="sm" />
                          <span>Удалить заявку</span>
                        </button>:null}
                      </>
                    ) : (
                      <button
                        className="waitlist-menu-item text-success"
                        type="button"
                        onClick={handleRestoreClick}
                      >
                        <AppIcon name="refreshCw" size="sm" />
                        <span>Восстановить в очередь</span>
                      </button>
                    )}
                  </div>
                </>
              ) : null}
            </div>

            <IconButton
              aria-label="Закрыть панель"
              className="waitlist-drawer-close"
              icon="x"
              size="sm"
              variant="ghost"
              onClick={onClose}
            />
          </div>
        </header>

        {/* Confirmation banner if delete requested */}
        {confirmDelete ? (
          <div className="waitlist-delete-confirm-banner">
            <div className="waitlist-delete-confirm-text">
              <strong>Удалить заявку из очереди?</strong>
              <p>Заявка будет перемещена в раздел «Удалённые» с возможностью восстановления.</p>
            </div>
            <div className="waitlist-delete-confirm-actions">
              <Button size="sm" variant="ghost" onClick={() => setConfirmDelete(false)}>
                Отмена
              </Button>
              <Button size="sm" variant="danger" onClick={handleDeleteClick}>
                Удалить
              </Button>
            </div>
          </div>
        ) : null}

        {rejectConfirm?<div className="waitlist-delete-confirm-banner">
          <div className="waitlist-delete-confirm-text"><strong>Отклонить заявку?</strong><p>Запись не создаётся. Заявка останется в истории со статусом «Отклонена».</p></div>
          <div className="waitlist-delete-confirm-actions">
            <Button disabled={rejecting} variant="ghost" onClick={()=>setRejectConfirm(false)}>Отмена</Button>
            <Button loading={rejecting} variant="danger" onClick={async()=>{if(rejectInFlight.current)return;rejectInFlight.current=true;setRejecting(true);try{if(await onReject?.(entry)){setRejectConfirm(false);onClose?.();}}finally{rejectInFlight.current=false;setRejecting(false);}}}>Отклонить</Button>
          </div>
        </div>:null}
        {/* Scrollable Body */}
        <div className="waitlist-drawer-body">
          <section className="waitlist-drawer-section waitlist-request-summary">
            <div className="waitlist-request-summary-top">
              <div><h3 className="waitlist-section-title">Запрос клиента</h3>
                <strong>{formatWaitlistDisplayDate(details.preferredDate)} · {formatWaitlistDisplayTime(details.preferredTimeFrom, details.preferredTimeTo)}</strong>
              </div>
              {details.bookedPrice !== null ? <div className="waitlist-card-price"><strong>{formatMoney(details.bookedPrice)}</strong><small>Цена заявки</small></div> : null}
            </div>
            <span>{details.preferredService || "Любая услуга"}{(!isMobile||mobileWaitlistDuration(details))?` · ${isMobile?mobileWaitlistDuration(details):details.durationMinutes} мин`:""}</span>
            <span>{details.preferredMaster || "Любой мастер"}</span>
            {getWaitlistUrgency(entry) ? <p className="waitlist-request-alert">{getWaitlistUrgency(entry).label}. Проверьте согласованное время перед записью.</p> : null}
            {details.isSiteBooking && details.canBook ? <small>При записи в календарь можно изменить время; исходная заявка сохранится.</small> : null}
            {details.isCompleted ? <small>Заявка обработана. Повторно создавать визит не нужно.</small> : null}
          </section>

          {/* Quick Contact Card */}
          <section className="waitlist-drawer-section waitlist-contact-card">
            <h3 className="waitlist-section-title">Контактные данные</h3>
            <div className="waitlist-contact-grid">
              <div className="waitlist-contact-row">
                <span className="waitlist-contact-label">
                  <AppIcon name="phone" size="sm" />
                  Телефон
                </span>
                {cleanPhone ? (
                  <div className="waitlist-contact-actions">
                    <a className="waitlist-contact-link font-medium" href={`tel:${cleanPhone}`}>
                      {formattedPhone}
                    </a>
                    <div className="waitlist-contact-pills">
                      {!isMobile?<a
                        className="waitlist-action-pill"
                        href={`tel:${cleanPhone}`}
                        title="Позвонить"
                      >
                        <AppIcon name="phone" size="xs" />
                        <span>Звонок</span>
                      </a>:null}
                      <a
                        className="waitlist-action-pill waitlist-pill-wa"
                        href={`https://wa.me/${cleanPhone.replace("+", "")}`}
                        rel="noopener noreferrer"
                        target="_blank"
                        title="Написать в WhatsApp"
                      >
                        <AppIcon name="message" size="xs" />
                        <span>WhatsApp</span>
                      </a>
                    </div>
                  </div>
                ) : (
                  <span className="waitlist-empty-val">Не указан</span>
                )}
              </div>

              <div className="waitlist-contact-row">
                <span className="waitlist-contact-label">
                  <AppIcon name="mail" size="sm" />
                  Email
                </span>
                {details.clientEmail ? (
                  <a
                    className="waitlist-contact-link text-truncate font-medium"
                    href={`mailto:${details.clientEmail}`}
                  >
                    {details.clientEmail}
                  </a>
                ) : (
                  <span className="waitlist-empty-val">Не указан</span>
                )}
              </div>
            </div>
          </section>

          {/* Client Note / Wishes */}
          {details.clientComment ? <section className="waitlist-drawer-section">
            <h3 className="waitlist-section-title">Пожелания клиента</h3>
            {details.clientComment ? (
              <div className="waitlist-comment-box">
                <AppIcon className="waitlist-comment-icon" name="message" size="sm" />
                <p className="waitlist-comment-text">{details.clientComment}</p>
              </div>
            ) : null}
          </section> : null}

          {/* Technical Metadata */}
          {details.siteBookingRequestId ? (
            <details className="waitlist-drawer-section waitlist-meta-section">
              <summary className="waitlist-section-title">Служебные данные</summary>
              <div className="waitlist-tech-chip">
                <span>ID онлайн-заявки:</span>
                <code>{details.siteBookingRequestId}</code>
                <button
                  className="waitlist-copy-btn"
                  title="Скопировать ID"
                  type="button"
                  onClick={handleCopyId}
                >
                  <AppIcon name={copiedId ? "check" : "copy"} size="xs" />
                  <span>{copiedId ? "Скопировано" : "Копия"}</span>
                </button>
              </div>
            </details>
          ) : null}
        </div>

        {/* Sticky Footer Actions */}
        <footer className="waitlist-drawer-footer">
          {bookingError?<p role="alert" className="waitlist-booking-error">{bookingError}</p>:null}
          {details.isDeleted ? (
            <Button
              className="waitlist-footer-restore"
              fullWidth
              leftIcon="refreshCw"
              size="lg"
              variant="primary"
              onClick={handleRestoreClick}
            >
              Восстановить в очередь
            </Button>
          ) : details.canBook ? (
            <div className="waitlist-footer-buttons">
              {fromCalendar&&onReject?<Button className="waitlist-footer-btn-secondary" leftIcon="ban" variant="secondary" disabled={rejectConfirm||rejecting||booking} onClick={()=>setRejectConfirm(true)}>Отклонить</Button>:<Button
                className="waitlist-footer-btn-secondary"
                leftIcon="message"
                size="md"
                variant="secondary"
                disabled={!details.linkedClient && !cleanPhone && !details.clientEmail}
                onClick={handleContact}
              >
                Связаться
              </Button>}
              <Button
                className="waitlist-footer-btn-primary"
                leftIcon="calendarPlus"
                size="md"
                variant="primary"
                disabled={rejectConfirm||rejecting||booking}
                onClick={handleBookClick}
              >
                {booking?"Открываем запись…":getWaitlistUrgency(entry)?.rank === 0 ? "Подобрать время" : fromCalendar?"Подтвердить":"Записать"}
              </Button>
            </div>
          ) : <Button fullWidth size="md" variant="secondary" onClick={onClose}>Закрыть</Button>}
        </footer>
      </aside>
    </div>
  );

  if (typeof document !== "undefined") {
    const portalTarget = document.querySelector(".crm-shell") ?? document.body;
    return createPortal(drawerElement, portalTarget);
  }

  return drawerElement;
}
