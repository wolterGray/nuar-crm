import {createContext, useContext, useState} from "react";
import {createPortal} from "react-dom";
import {PageNotificationsSlot} from "./PageNotifications.jsx";
import "./MobileAppHeader.css";

const HeaderTarget = createContext(null);

const pageTitles = {
  more: "Ещё", today: "Сегодня", calendar: "Календарь", payments: "Визиты и оплаты",
  clients: "Клиенты", operations: "Работа", requests: "Заявки", club: "NUARR Club",
  services: "Услуги", packages: "Пакеты", employees: "Сотрудники",
  templates: "Шаблоны", import: "Импорт из Gmail", statistics: "Статистика",
  site: "Сайт", settings: "Настройки", "my-earnings": "Мой расчёт",
};

/** The mobile shell owns the header and the one notification target. Page
 * components provide content, never their own positioning or notification slot. */
export function MobileAppHeader({page, enabled, children}) {
  const [target, setTarget] = useState(null);
  return (
    <HeaderTarget.Provider value={enabled ? target : null}>
      {enabled && <header className="nuarr-mobile-app-header">
        <div className="nuarr-mobile-header-main">
          <div className="nuarr-mobile-header-content" ref={setTarget} />
          <h1 className="nuarr-mobile-header-fallback">{pageTitles[page] || "NUARR"}</h1>
        </div>
        <PageNotificationsSlot mobileGlobal />
      </header>}
      {children}
    </HeaderTarget.Provider>
  );
}

/** Page-level content for the common mobile header. The bell remains in the
 * shell; title, supplementary information and a local action may change. */
export function MobileHeaderContent({title, subtitle, action, leading}) {
  const target = useContext(HeaderTarget);
  if (!target) return null;
  return createPortal(
    <>
      {leading && <div className="nuarr-mobile-header-action">{leading}</div>}
      <div className="nuarr-mobile-header-copy">
        <h1>{title}</h1>
        {subtitle && <div className="nuarr-mobile-header-subtitle">{subtitle}</div>}
      </div>
      {action && <div className="nuarr-mobile-header-action">{action}</div>}
    </>,
    target,
  );
}
