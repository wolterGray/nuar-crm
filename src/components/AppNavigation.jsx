import {useEffect} from "react";
import {MOBILE_MAX_WIDTH} from "../constants/breakpoints.js";
import {navGroups} from "../constants/navigation.js";
import {getAllowedMobileNav, getAllowedNavigation} from "../utils/permissions.js";
import {AppIcon, Button, IconButton} from "./ui/index.js";
import "./MoreNavigation.css";

const ROLE_LABELS = {
  owner: "Владелец",
  admin: "Администратор",
  manager: "Менеджер",
  staff: "Сотрудник",
  readonly: "Только чтение",
  unknown: "Роль не определена",
};

export default function AppNavigation({
  activePage,
  authUser = null,
  navBadges = {},
  onOpenClientSearch,
  sidebarVisible,
  onPageChange,
  onSidebarVisibleChange,
  onLogout,
  studioName = "NUARR",
  ownerName = "Влад",
}) {
  useEffect(() => {
    const root = document.documentElement;
    const viewport = window.visualViewport;
    const standalone = window.matchMedia?.("(display-mode: standalone)").matches;
    let frame = 0;

    const updateBottomOffset = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (standalone || window.innerWidth > MOBILE_MAX_WIDTH) {
          root.style.removeProperty("--mobile-viewport-bottom-offset");
          return;
        }

        const isMobileChrome = /CriOS/i.test(navigator.userAgent) ||
          (/Android/i.test(navigator.userAgent) && /Chrome/i.test(navigator.userAgent)) ||
          Boolean(window.chrome);
        const layoutHeight = document.documentElement.clientHeight;
        const visibleBottom = viewport
          ? viewport.offsetTop + viewport.height
          : layoutHeight;
        const viewportObstruction = Math.max(0, layoutHeight - visibleBottom);
        const keyboardOpen = viewport && viewport.height < layoutHeight * 0.75;
        const offset = keyboardOpen || !isMobileChrome
          ? 0
          : Math.min(12, Math.max(6, viewportObstruction));

        root.style.setProperty(
          "--mobile-viewport-bottom-offset",
          `${Math.round(offset)}px`,
        );
      });
    };

    updateBottomOffset();
    window.addEventListener("resize", updateBottomOffset, {passive: true});
    viewport?.addEventListener("resize", updateBottomOffset, {passive: true});
    viewport?.addEventListener("scroll", updateBottomOffset, {passive: true});

    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", updateBottomOffset);
      viewport?.removeEventListener("resize", updateBottomOffset);
      viewport?.removeEventListener("scroll", updateBottomOffset);
      root.style.removeProperty("--mobile-viewport-bottom-offset");
    };
  }, []);

  const closeSidebar = () => onSidebarVisibleChange(false);
  const displayUserName =
    String(authUser?.name ?? "").trim() ||
    (authUser?.role && authUser.role !== "owner"
      ? String(authUser.email ?? "").split("@")[0] || "Сотрудник"
      : ownerName);
  const displayRoleLabel = ROLE_LABELS[authUser?.role] || "Роль не определена";

  const handleDesktopPageChange = (page) => {
    onPageChange(page);

    if (window.innerWidth <= MOBILE_MAX_WIDTH) {
      closeSidebar();
    }
  };

  const handleSheetPageChange = (page) => {
    onPageChange(page);
    closeSidebar();
  };

  const allowedGroups = getAllowedNavigation(navGroups, authUser);
  const allowedItems = allowedGroups.flatMap((group) => group.items);
  const currentMobileNavItems = getAllowedMobileNav(authUser);
  const hiddenMobileItems = allowedItems.filter(
    (item) => !currentMobileNavItems.some((mobileItem) => mobileItem.page === item.page),
  );
  const quickPages = ["requests","inventory","notes",...(hiddenMobileItems.some(item=>item.page==="operations"&&item.label==="Лист ожидания")?["operations"]:[])];
  const quickItems = quickPages.map(page=>hiddenMobileItems.find(item=>item.page===page)).filter(Boolean);
  const managementItems = hiddenMobileItems.filter(item=>!quickPages.includes(item.page)&&item.page!=="operations");
  const moreActive = hiddenMobileItems.some(item=>item.page===activePage)||activePage==="operations";
  const getBadge = (page) => {
    const value = Number(navBadges?.[page]) || 0;
    if (value <= 0) return "";
    return value > 99 ? "99+" : String(value);
  };
  const moreBadge = getBadge("requests")||getBadge("operations");
  const renderLabel = (item) => {
    const badge = getBadge(item.page);

    return (
      <>
        <span className="nuar-nav-label">{item.label}</span>
        {badge ? (
          <span className="nuar-nav-badge" aria-label={`${item.label}: ${badge}`}>
            {badge}
          </span>
        ) : null}
      </>
    );
  };

  return (
    <>
      {/* Desktop Sidebar */}
      <aside className="nuar-sidebar hidden md:flex flex-col w-[240px] min-h-screen px-2.5 py-4 select-none">
        <div className="nuar-sidebar-brand" aria-label={`${studioName} CRM`}>
          <span>N</span>
          <div>
            <strong>{studioName}</strong>
            <small>CRM</small>
          </div>
        </div>
        <nav className="flex flex-col gap-2 mt-1" aria-label="Главное меню">
          <Button
            className="nuar-sidebar-search"
            leftIcon="search"
            size="sm"
            variant="ghost"
            onClick={onOpenClientSearch}
          >
            <span>Поиск</span>
            <kbd>
              {typeof navigator !== "undefined" && /Mac|iPhone|iPad/i.test(navigator.platform) ? "⌘K" : "Ctrl+K"}
            </kbd>
          </Button>

          {allowedGroups.map((group, groupIndex) => (
            <div
              aria-label={group.label}
              className="flex flex-col gap-0"
              key={group.id}
            >
              {groupIndex > 0 ? <span aria-hidden="true" className="nuar-sidebar-separator" /> : null}
              {group.items.map((item) => {
                const isActive = activePage === item.page;
                const badge = getBadge(item.page);

                return (
                  <Button
                    aria-label={badge ? `${item.label}: ${badge}` : item.label}
                    data-label={item.label}
                    className={`nuar-sidebar-nav-item ${isActive ? "is-active" : ""}`}
                    key={item.page}
                    leftIcon={<AppIcon name={item.icon} size="md" />}
                    size="sm"
                    variant="ghost"
                    onClick={() => handleDesktopPageChange(item.page)}
                  >
                    {renderLabel(item)}
                  </Button>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="nuar-sidebar-user">
          <div>{(displayUserName?.[0] || "В").toUpperCase()}</div>
          <div>
            <strong>{displayUserName}</strong>
            <span>{displayRoleLabel}</span>
          </div>
          <IconButton
            className="nuar-sidebar-logout"
            icon="logout"
            label="Выйти"
            size="sm"
            variant="ghost"
            onClick={onLogout}
          />
        </div>
      </aside>

      {/* Mobile Backdrop */}
      {sidebarVisible && (
        <button
          aria-label="Закрыть меню"
          className="mobile-sidebar-backdrop fixed inset-0 z-40 block md:hidden"
          type="button"
          onClick={closeSidebar}
        />
      )}

      {/* Mobile More Sheet */}
      {sidebarVisible && (
        <section className="mobile-more-sheet fixed right-0 bottom-16 left-0 z-40 block md:hidden" aria-label="Все разделы">
          <div className="mobile-more-sheet-head">
            <span className="mobile-more-sheet-title">Ещё</span>
            <IconButton
              className="mobile-more-sheet-close"
              icon="x"
              label="Закрыть разделы"
              size="sm"
              variant="ghost"
              onClick={closeSidebar}
            />
          </div>
          <nav className="nuar-more-groups" aria-label="Дополнительные разделы">
            {[{label:"На каждый день",items:quickItems},{label:"Управление студией",items:managementItems}].filter(group=>group.items.length).map(group=><section className="nuar-more-group" key={group.label}>
              <h3>{group.label}</h3>
              <div className="nuar-more-group-items">
                {group.items.map(item=>{
                  const isActive=activePage===item.page;
                  const badge=getBadge(item.page);
                  return <button type="button" className={`nuar-more-row${isActive?" is-active":""}`} key={item.page}
                    aria-current={isActive?"page":undefined} aria-label={badge?`${item.label}: ${badge}`:item.label}
                    onClick={()=>handleSheetPageChange(item.page)}>
                    <AppIcon name={item.icon} size="md"/><span className="nuar-more-row-label">{item.label}</span>
                    {badge?<span className="nuar-more-row-badge">{badge}</span>:null}
                    <AppIcon name="chevronRight" size="sm" className="nuar-more-chevron"/>
                  </button>;
                })}
              </div>
            </section>)}
          </nav>
        </section>
      )}

      {/* Mobile Bottom Navigation Bar */}
      <nav className="mobile-bottom-nav fixed bottom-0 left-0 right-0 z-45 flex select-none md:hidden" aria-label="Мобильная навигация">
        {currentMobileNavItems.map((item) => {
          const isActive = activePage === item.page;
          const badge = getBadge(item.page);

          return (
            <Button
              aria-label={badge ? `${item.label}: ${badge}` : item.label}
              className={isActive ? "active" : ""}
              key={item.page}
              leftIcon={item.icon}
              size="sm"
              variant="ghost"
              onClick={() => handleSheetPageChange(item.page)}
            >
              {renderLabel(item)}
            </Button>
          );
        })}
        {hiddenMobileItems.length > 0 && (
          <Button
            className={sidebarVisible || moreActive ? "active" : ""}
            aria-expanded={sidebarVisible}
            aria-label={moreBadge?`Ещё, заявок: ${moreBadge}`:"Ещё"}
            leftIcon="more"
            size="sm"
            variant="ghost"
            onClick={() => onSidebarVisibleChange(!sidebarVisible)}
          >
            <span className="nuar-nav-label">Ещё</span>
            {moreBadge?<span className="nuar-nav-badge" aria-hidden="true">{moreBadge}</span>:null}
          </Button>
        )}
      </nav>
    </>
  );
}
