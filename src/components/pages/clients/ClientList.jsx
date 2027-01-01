import { memo, useRef, useState } from "react";
import AppIcon from "../../ui/AppIcon.jsx";
import Button from "../../ui/Button.jsx";
import PaginationBar from "../../ui/PaginationBar.jsx";
import ClientRowActions from "./ClientRowActions.jsx";
import { useBreakpoint } from "../../../hooks/useBreakpoint.js";
import MobileSheet from "../../MobileSheet.jsx";
import {getReactivationPriority} from "../../../utils/clientReactivation.js";

function formatVisitsCount(count) {
  const num = Number(count) || 0;
  const mod10 = num % 10;
  const mod100 = num % 100;
  if (mod100 >= 11 && mod100 <= 19) return `${num} визитов`;
  if (mod10 === 1) return `${num} визит`;
  if (mod10 >= 2 && mod10 <= 4) return `${num} визита`;
  return `${num} визитов`;
}

function ClientList({
  clients,
  totalFilteredCount,
  selectedClientId,
  onSelectClient,
  search,
  onSearchChange,
  onClearSearch,
  onScopeChange,
  indicatorCounts,
  isReactivation,
  lastMasterOptions = [],
  lastMasterFilter = "",
  onLastMasterFilterChange,
  statusFilter,
  onStatusFilterChange,
  segmentFilter,
  onSegmentFilterChange,
  sortOrder,
  onSortOrderChange,
  page,
  pageCount,
  pageSize,
  onPageChange,
  onAddClient: _onAddClient,
  handleMessageClient,
  handleAddToWaitlist,
  onEditClient,
  onDeleteClient,
  openClientMenuId,
  setOpenClientMenuId,
  isFocusedClient,
  getClientInitials,
  formatMoney,
  inactiveClientDays,
}) {
  const { isMobile } = useBreakpoint();
  const [isFilterSheetOpen, setIsFilterSheetOpen] = useState(false);
  const listRef = useRef(null);

  const hasActiveCustomFilters =
    statusFilter !== "all" || segmentFilter !== "all" || sortOrder !== (isReactivation ? "priority" : "recent") || Boolean(lastMasterFilter);

  const resetFilters = () => {
    onStatusFilterChange({target:{value:"all"}});
    onSegmentFilterChange({target:{value:"all"}});
    onLastMasterFilterChange?.("");
    onSortOrderChange({target:{value:isReactivation ? "priority" : "recent"}});
  };

  const statusOptions = [
    ["all", "Все статусы"], ["Активный", "Активные"], ["Новый", "Новые"],
    ["Редко", "Редко"], ["Давно", "Давно"],
  ];
  const segmentOptions = [
    ["all", "Все сегменты"], ["vip", `VIP клиенты (${indicatorCounts.vip})`],
    ["note", `С заметкой (${indicatorCounts.withNote})`], ["debt", `С долгом (${indicatorCounts.withDebt})`],
    ["packages", "С пакетами"], ["certificates", "С сертификатами"], ["inactive_30", "> 30 дней"],
    ["inactive_90", "> 90 дней"], ["new", "Без визитов"],
  ];
  const renderOptions = (options) => options.map(([value, label]) => <option key={value} value={value}>{label}</option>);

  return (
    <div className="clients-list-pane flex flex-col h-full w-full min-h-0 bg-surface border border-border rounded-card overflow-hidden">
      {/* 1. Primary Filter Bar */}
      {isMobile ? (
        <div className="clients-mobile-search-row">
          <div className="clients-mobile-search-box">
            <AppIcon className="clients-search-icon" name="search" size="sm" />
            <input
              aria-label="Поиск по клиентам"
              className="clients-mobile-search-input"
              placeholder="Имя, телефон, заметка"
              type="text"
              value={search}
              onChange={onSearchChange}
            />
            {search ? (
              <button
                aria-label="Очистить поиск"
                className="clients-search-clear"
                type="button"
                onClick={onClearSearch}>
                <AppIcon name="x" size="xs" />
              </button>
            ) : null}
          </div>

          <button
            type="button"
            aria-label="Фильтры и сортировка"
            aria-haspopup="dialog"
            aria-expanded={isFilterSheetOpen}
            className={`clients-mobile-filter-btn ${hasActiveCustomFilters ? "is-active" : ""}`}
            onClick={() => setIsFilterSheetOpen(true)}>
            <AppIcon name="sliders" size="sm" />
            {hasActiveCustomFilters && <span className="clients-filter-dot" />}
          </button>
        </div>
      ) : (
        <div className="clients-toolbar-primary flex items-center justify-between gap-3 px-3.5 py-2.5 border-b border-border/50 shrink-0 bg-surface flex-wrap">
          {/* Search Field */}
          <div className="clients-search-box flex items-center flex-1 min-w-[200px] max-w-[340px]">
            <AppIcon className="clients-search-icon" name="search" size="xs" />
            <input
              aria-label="Поиск по клиентам"
              className="clients-search-input"
              placeholder="Поиск по клиентам..."
              type="text"
              value={search}
              onChange={onSearchChange}
            />
            {search ? (
              <button
                aria-label="Очистить поиск"
                className="clients-search-clear"
                type="button"
                onClick={onClearSearch}>
                <AppIcon name="x" size="xs" />
              </button>
            ) : null}
          </div>

          {/* Dropdown Filters (Sort, Status, Segment) */}
          <div className="clients-filter-dropdown-group flex flex-wrap items-center gap-2 min-w-0">
            <select
              aria-label="Сортировка"
              className="clients-filter-dropdown"
              value={sortOrder}
              onChange={onSortOrderChange}>
              {isReactivation && <option value="priority">По приоритету</option>}
              <option value="recent">Визит ↓</option>
              <option value="oldest">Визит ↑</option>
              <option value="income">По сумме</option>
              <option value="name">По имени</option>
            </select>

            <select
              aria-label="Статус"
              className="clients-filter-dropdown"
              value={statusFilter}
              onChange={onStatusFilterChange}>
              {renderOptions(statusOptions)}
            </select>

            <select
              aria-label="Сегменты"
              className="clients-filter-dropdown"
              value={segmentFilter}
              onChange={onSegmentFilterChange}>
              {renderOptions(segmentOptions)}
            </select>
          </div>
        </div>
      )}

      {/* 2. Secondary Filter Bar: Quick Indicator Tabs Underneath */}
      <div className={`clients-toolbar-secondary flex items-center gap-1.5 px-3.5 py-2 border-b border-border/50 shrink-0 bg-transparent overflow-x-auto scrollbar-none ${isMobile ? "clients-mobile-scope-tabs" : ""}`}>
        <button
          type="button"
          aria-pressed={!isReactivation}
          className={`clients-quick-pill ${!isReactivation ? "is-active" : ""}`}
          onClick={() => onScopeChange(false)}>
          <AppIcon name="users" size="xs" />
          <span>Все</span>
          <span className="pill-count">{indicatorCounts?.all ?? totalFilteredCount}</span>
        </button>

        <button
          type="button"
          aria-pressed={isReactivation}
          className={`clients-quick-pill ${isReactivation ? "is-active" : ""}`}
          onClick={() => onScopeChange(true)}>
          <AppIcon name="rotateCcw" size="xs" />
          <span>Кого вернуть</span>
          <span className="pill-count">{indicatorCounts.reactivate ?? 0}</span>
        </button>
      </div>

      {isReactivation && (
        <div className={`clients-reactivation-bar ${isMobile ? "clients-reactivation-mobile" : ""}`}>
          <div className="clients-reactivation-copy">
            {!isMobile && <strong>Кого вернуть · {totalFilteredCount}</strong>}
            <span>Больше 30 дней без визита и записи. Перед контактом проверьте историю и согласие.</span>
          </div>
          {isMobile ? <div className="clients-reactivation-controls">
            <label htmlFor="clients-last-master">Последний мастер</label>
            <select id="clients-last-master" className="clients-filter-dropdown" value={lastMasterFilter} onChange={(event) => onLastMasterFilterChange?.(event.target.value)}>
              <option value="">Все мастера</option>
              {lastMasterOptions.map((master) => <option key={master} value={master}>{master}</option>)}
            </select>
          </div> : <select aria-label="Последний мастер" className="clients-filter-dropdown" value={lastMasterFilter} onChange={(event) => onLastMasterFilterChange?.(event.target.value)}>
            <option value="">Все мастера</option>
            {lastMasterOptions.map((master) => <option key={master} value={master}>{master}</option>)}
          </select>}
        </div>
      )}

      {/* 3. Structured Table Header (Desktop Only) */}
      {!isReactivation && <div className="clients-list-header-row hidden sm:grid grid-cols-[minmax(0,1fr)_100px_120px_145px_36px] items-center gap-3 px-3.5 py-2 text-[10px] text-textMuted uppercase font-bold tracking-wider shrink-0 bg-surface">
        <div>Клиент</div>
        <div className="text-right">Визиты</div>
        <div className="text-right">Выручка</div>
        <div className="text-right">Последний визит</div>
        <div></div>
      </div>}

      {/* 3. Client Rows List */}
      <div ref={listRef} className="clients-list-scroll flex-1 min-h-0 overflow-y-auto">
        {clients.map((client) => {
          const isSelected = selectedClientId === client.id;
          const isFocused = isFocusedClient(client);
          const hasLastVisit = client.lastVisit && client.lastVisit !== "—";
          const isChurnRisk =
            client.visitsCount > 0 &&
            client.daysAbsent !== null &&
            client.daysAbsent >= (inactiveClientDays || 30) &&
            !client.nextAppointment && !client.needsVisitReview;

          if (isReactivation) {
            const priority = getReactivationPriority(client);
            const knownContact = client.lastContactDays != null ? `Общение: ${client.lastContactDays} дн. назад` : "Нет записи об общении в CRM";
            return (
              <article key={client.id} id={`alert-focus-client-${client.id}`} className={`client-return-row ${isSelected ? "is-selected" : ""} ${isFocused ? "is-focused" : ""}`}>
                <button className="client-return-details" type="button" onClick={()=>onSelectClient(client)} aria-label={`Открыть профиль ${client.name || "клиента"}`}>
                  <span className="client-return-name">{client.name || "Без имени"}</span>
                  <span className="client-return-meta">{formatVisitsCount(client.visitsCount)} · {client.daysAbsent} дн. · {client.lastMaster || "Мастер не указан"}</span>
                  <span className="client-return-meta">{client.favoriteService && client.favoriteService !== "—" ? `${client.favoriteService} · ` : ""}{knownContact}</span>
                  <span className="client-return-reason">{priority.label}{client.packagesLeft > 0 ? ` · ${client.packagesLeft} виз. осталось` : ""}{client.hasNote ? " · Есть заметка" : ""}</span>
                </button>
                {handleMessageClient && priority.rank !== 5 && <Button variant="secondary" size="sm" className="client-return-message" leftIcon="message" onClick={()=>handleMessageClient(client, {reactivation:true})}>Написать</Button>}
              </article>
            );
          }

          if (isMobile) {
            return (
              <button
                key={client.id}
                id={`alert-focus-client-${client.id}`}
                type="button"
                aria-label={`Открыть профиль ${client.name || client.phone || "Без имени"}`}
                onClick={() => onSelectClient(client)}
                className={`client-mobile-row ${isSelected ? "is-selected" : ""} ${isFocused ? "is-focused animate-pulse" : ""}`}>
                <span className="client-mobile-avatar">{getClientInitials(client.name || client.phone)}</span>
                <span className="client-mobile-center">
                  <strong className="client-mobile-name">{client.name || client.phone || "Без имени"}</strong>
                  <span className="client-mobile-phone-line">{client.phone || "Без телефона"}</span>
                  <span className="client-mobile-badges">
                    {client.autoStatus === "Новый" && <span className="client-badge client-badge-new">Новый</span>}
                    {client.isVip && <span className="client-badge client-badge-vip"><AppIcon name="crown" size="xs" /> VIP</span>}
                    {client.hasDebt && <span className="client-badge client-badge-debt">Долг {formatMoney(client.totalDebt)}</span>}
                  </span>
                  {client.hasNote && client.note && <span className="client-mobile-note-line" title={client.note}><AppIcon name="fileText" size="xs" /><span className="truncate">{client.note}</span></span>}
                  <span className="client-mobile-history">
                    <span>{formatVisitsCount(client.visitsCount)}</span>
                    {hasLastVisit ? <span>Последний: {client.lastVisit}</span> : <span>Визитов пока нет</span>}
                    {isReactivation && <span className="client-mobile-reactivation">{client.daysAbsent} дн. · {client.lastMaster || "—"}</span>}
                  </span>
                </span>
                <span className="client-mobile-right">
                  <strong className="client-mobile-income">{formatMoney(client.totalIncome)}</strong>
                  <AppIcon name="chevronRight" size="xs" className="client-mobile-chevron" />
                </span>
              </button>
            );
          }

          // Desktop Row
          return (
            <div
              key={client.id}
              id={`alert-focus-client-${client.id}`}
              role="button"
              tabIndex="0"
              onClick={() => onSelectClient(client)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onSelectClient(client);
                }
              }}
              className={`clients-list-item grid grid-cols-[minmax(0,1fr)_100px_120px_145px_36px] items-center gap-3 px-3.5 py-2.5 transition-colors cursor-pointer text-left select-none ${
                isSelected
                  ? "is-selected bg-surface-2 border-l-2 border-accent"
                  : "hover:bg-white/[0.02] border-l-2 border-transparent"
              } ${isFocused ? "animate-pulse ring-1 ring-accent" : ""}`}>
              {/* Col 1: Small Avatar (28px) + Full Unclipped Name + Subtitle */}
              <div className="client-desktop-identity flex items-center gap-2.5 min-w-0">
                <span className={`client-list-avatar shrink-0 grid place-items-center w-7 h-7 rounded-full text-[10.5px] font-bold ${
                  isSelected ? "bg-accent/15 text-accent" : "bg-surface-2 border border-white/5 text-textMuted"
                }`}>
                  {getClientInitials(client.name || client.phone)}
                </span>

                <div className="client-desktop-copy flex flex-col min-w-0 flex-1 justify-center">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <strong className="text-sm font-semibold text-textPrimary leading-snug break-words" title={client.name}>
                      {client.name || client.phone || "Без имени"}
                    </strong>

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

                    {client.isVip ? (
                      <span className="client-badge-vip shrink-0 inline-flex items-center justify-center gap-1 h-[18px] px-1.5 rounded text-[10px] font-bold text-amber-400 bg-amber-400/10">
                        <AppIcon name="crown" className="w-2.5 h-2.5 shrink-0" />
                        <span>VIP</span>
                      </span>
                    ) : null}

                    {client.hasDebt ? (
                      <span className="client-badge-debt shrink-0 inline-flex items-center justify-center h-[18px] px-1.5 rounded text-[10px] font-bold text-rose-400 bg-rose-400/10" title={`Долг: ${formatMoney(client.totalDebt)}`}>
                        Долг
                      </span>
                    ) : null}
                  </div>

                  {/* Desktop sub-line: Phone + Note */}
                  <div className="flex items-center gap-2 text-[11px] text-textMuted mt-0.5">
                    <span className="truncate">{client.phone || "Без телефона"}</span>
                    {client.hasNote ? (
                      <span title={client.note} className="text-textFaint flex items-center gap-0.5">
                        <AppIcon name="fileText" size="xs" />
                        <span className="hidden xl:inline text-[10px] truncate max-w-[160px]">{client.note}</span>
                      </span>
                    ) : null}
                  </div>
                </div>
              </div>

              {/* Col 2 (Desktop): Visits Count */}
              <div className="client-desktop-metric flex flex-col items-end text-right">
                <span className="text-xs font-semibold text-textPrimary">
                  {client.visitsCount} виз.
                </span>
                <span className="text-[10px] text-textMuted truncate">
                  {client.packagesCount > 0 ? "пакет" : `${client.completedVisitsCount} оконч.`}
                </span>
              </div>

              {/* Col 3 (Desktop): Revenue */}
              <div className="client-desktop-metric flex flex-col items-end text-right">
                <span className="text-xs font-semibold text-textPrimary">
                  {formatMoney(client.totalIncome)}
                </span>
              </div>

              {/* Col 4 (Desktop): Last Visit */}
              <div className="client-desktop-metric client-desktop-last-visit flex flex-col items-end text-right">
                <span className="text-xs font-semibold text-textPrimary">
                  {hasLastVisit ? client.lastVisit : "—"}
                </span>
                <span className={`text-[10px] ${isChurnRisk ? "text-amber-400 font-semibold" : "text-textMuted"}`}>
                  {hasLastVisit && client.daysAbsent !== null ? `${client.daysAbsent} дн.${isReactivation && client.lastMaster ? ` · ${client.lastMaster}` : ""}` : "новый"}
                </span>
              </div>

              {/* Col 5 (Desktop): Actions button */}
              <div className="flex justify-end">
                <ClientRowActions
                  client={client}
                  handleAddToWaitlist={handleAddToWaitlist}
                  handleMessageClient={handleMessageClient}
                  onDeleteClient={onDeleteClient}
                  onEditClient={onEditClient}
                  openClientMenuId={openClientMenuId}
                  setOpenClientMenuId={setOpenClientMenuId}
                  onSelectClient={onSelectClient}
                />
              </div>
            </div>
          );
        })}

        {clients.length === 0 && (
          <div className="flex flex-col items-center justify-center p-12 text-center text-textMuted gap-2">
            <AppIcon name="search" size="md" className="opacity-40" />
            <strong className="text-textPrimary text-sm font-semibold">{isReactivation ? "Нет подходящих клиентов" : "Клиенты не найдены"}</strong>
            <span className="text-xs text-textFaint">Попробуйте изменить запрос или сбросить фильтры</span>
            <Button
              className="mt-2"
              size="sm"
              variant="outline"
              onClick={onClearSearch}>
              Сбросить поиск
            </Button>
          </div>
        )}
      </div>

      {/* 4. Pagination Bar pinned at bottom */}
      <div className="clients-pagination-shell p-2 border-t border-border/40 shrink-0 bg-surface">
        <PaginationBar
          className="w-full"
          currentPage={page}
          itemLabel="клиентов"
          pageSize={pageSize}
          totalItems={totalFilteredCount}
          totalPages={pageCount}
          onPageChange={(nextPage) => {onPageChange(nextPage); listRef.current?.scrollTo({top: 0});}}
        />
      </div>

      {/* 5. Mobile Filter & Sorting Sheet */}
      {isMobile && isFilterSheetOpen && (
        <MobileSheet
          className="clients-filter-sheet"
          isOpen={isFilterSheetOpen}
          title="Фильтры и сортировка"
          labelledBy="client-filter-sheet-title"
          onClose={() => setIsFilterSheetOpen(false)}
          footer={
            <div className="clients-filter-sheet-actions flex items-center justify-between gap-3 w-full">
              <Button
                variant="outline"
                size="md"
                onClick={resetFilters}>
                Сбросить
              </Button>
              <Button
                variant="primary"
                size="md"
                onClick={() => setIsFilterSheetOpen(false)}>
                Готово
              </Button>
            </div>
          }>
          <div className="clients-filter-sheet-content clients-filter-sheet-compact">
            <label htmlFor="clients-mobile-sort">Сортировка</label>
            <select id="clients-mobile-sort" value={sortOrder} onChange={onSortOrderChange}>
              {isReactivation && <option value="priority">По приоритету</option>}
              <option value="recent">Визит ↓ (недавние)</option>
              <option value="oldest">Визит ↑ (давние)</option>
              <option value="income">По сумме</option>
              <option value="name">По имени</option>
            </select>
            <label htmlFor="clients-mobile-status">Статус</label>
            <select id="clients-mobile-status" value={statusFilter} onChange={onStatusFilterChange}>
              {renderOptions(statusOptions)}
            </select>
            <label htmlFor="clients-mobile-segment">Сегмент</label>
            <select id="clients-mobile-segment" value={segmentFilter} onChange={onSegmentFilterChange}>
              {renderOptions(segmentOptions)}
            </select>
          </div>
        </MobileSheet>
      )}
    </div>
  );
}

export default memo(ClientList);
