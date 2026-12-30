import {forwardRef} from "react";
import AppIcon from "./ui/AppIcon.jsx";
import "./NotificationBell.css";

/** A single notification trigger, shared by every page via PageNotificationsSlot. */
const NotificationBell = forwardRef(function NotificationBell({count = 0, isOpen, onToggle}, ref) {
  const hasCount = count > 0;
  const label = hasCount ? `Уведомления: ${count}` : "Центр уведомлений";

  return (
    <button
      ref={ref}
      className={`nuarr-notification-bell${hasCount ? " has-notification-count" : ""}`}
      aria-label={label}
      aria-expanded={isOpen}
      title={label}
      type="button"
      onClick={onToggle}>
      <AppIcon name="bell" size={20} className="nuarr-notification-icon" />
      {hasCount ? <span className="nuarr-notification-badge" aria-hidden="true">{count > 99 ? "99+" : count}</span> : null}
    </button>
  );
});

export default NotificationBell;
