import {useEffect, useMemo, useRef, useState} from "react";
import VisitsTable from "../VisitsTable.jsx";
import DayClosePanel from "../DayClosePanel.jsx";
import {useBreakpoint} from "../../hooks/useBreakpoint.js";
import {buildFinancialQualityReport} from "../../utils/financialQuality.js";
import {exportVisitsToCsv} from "../../utils/paymentJournal.js";
import {PageNotificationsSlot} from "../PageNotifications.jsx";
import {MobileHeaderContent} from "../MobileAppHeader.jsx";
import HintIcon from "../HintIcon.jsx";
import {AppIcon, Button} from "../ui/index.js";

const ISSUE_FILTERS = [
  {id: "all", label: "Все"},
  {id: "missing_paired_earning", label: "Парные"},
  {id: "missing_earning", label: "Начисления"},
  {id: "missing_standby_compensation",label:"На подхвате"},
  {id: "missing_completed_visit", label: "Фин. визиты"},
  {id: "missing_package_link", label: "Пакеты"},
  {id: "missing_certificate_link", label: "Сертификаты"},
];

const ISSUE_TONE = {
  missing_certificate_link: "Сертификат",
  missing_completed_visit: "Финансы",
  missing_earning: "Начисление",
  missing_standby_compensation:"На подхвате",
  missing_package_link: "Пакет",
  missing_paired_earning: "Парный",
};

function FinancialQualityPanel({focused = false, panelRef, report, onOpenIssue}) {
  const [activeFilter, setActiveFilter] = useState("all");
  const issues = Array.isArray(report?.issues) ? report.issues : [];
  const filteredIssues =
    activeFilter === "all"
      ? issues
      : issues.filter((issue) => issue.type === activeFilter);
  const issueCounts = issues.reduce(
    (counts, issue) => ({
      ...counts,
      [issue.type]: (counts[issue.type] ?? 0) + 1,
    }),
    {all: issues.length},
  );
  const visibleFilters = ISSUE_FILTERS.filter(
    (filter) =>
      filter.id === "all" || issues.some((issue) => issue.type === filter.id),
  );

  if (report?.ok) {
    return (
      <section className="financial-quality-panel is-ok payments-quality-panel" aria-label="Проверка денег">
        <div className="payments-quality-ok-content">
          <div className="payments-quality-ok-badge">✓</div>
          <div>
            <span className="payments-quality-badge-label">Проверка денег</span>
            <strong className="payments-quality-title">Ошибок не найдено</strong>
            <small className="payments-quality-desc">
              Не найдено несоответствий связей визитов, начислений, пакетов и сертификатов. Для сверки сумм и способов оплаты откройте «Закрытие дня».
            </small>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section
      ref={panelRef}
      className={`financial-quality-panel payments-quality-panel flex-1 min-h-0 h-full flex flex-col overflow-hidden ${
        focused ? "alert-focus-pulse" : ""
      }`}
      aria-label="Проверка денег"
    >
      <header className="financial-quality-header payments-quality-header">
        <div>
          <span className="payments-quality-badge-label">Проверка денег</span>
          <strong className="payments-quality-title">
            {report?.criticalCount ?? issues.length} срочных ошибок
          </strong>
          <small className="payments-quality-desc">
            Проверьте несоответствия перед выплатами мастерам и закрытием смены.
          </small>
        </div>
      </header>

      <div className="financial-quality-filters payments-quality-filters" role="tablist" aria-label="Фильтр ошибок">
        {visibleFilters.map((filter) => (
          <button
            type="button"
            key={filter.id}
            className={`payments-quality-filter-btn ${activeFilter === filter.id ? "is-active" : ""}`}
            onClick={() => setActiveFilter(filter.id)}
          >
            <span>{filter.label}</span>
            <span className="payments-quality-filter-count">{issueCounts[filter.id] ?? 0}</span>
          </button>
        ))}
      </div>

      <div className="financial-quality-list payments-quality-list flex-1 min-h-0 overflow-y-auto">
        {filteredIssues.map((issue) => (
          <article className="financial-quality-row payments-quality-row" key={issue.id}>
            <div className="payments-quality-row-info">
              <span className="payments-quality-tone-badge">
                {ISSUE_TONE[issue.type] ?? "Проверка"}
              </span>
              <strong className="payments-quality-row-title">{issue.title}</strong>
              <small className="payments-quality-row-desc">{issue.message}</small>
            </div>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => onOpenIssue?.(issue)}
            >
              Календарь
            </Button>
          </article>
        ))}
      </div>
    </section>
  );
}

function PaymentsPage({
  calendarEntries,
  clientProfiles,
  closeDay,
  completedVisits,
  employees=[],
  dayCloseRecords,
  filters,
  masters,
  openActionMenuId,
  qualityFocusToken,
  reopenDayClose,
  removeDayClose,
  visits,
  canManageDayClose = true,
  canViewSalonStats = true,
  canAddPayment = true,
  canDeleteVisit,
  canEditVisit,
  onAddPayment,
  onDeleteVisit,
  onEditVisit,
  onFilterChange,
  onOpenCalendarIssue,
  onOpenClient,
  profileOpen = false,
  onResetFilters,
  onToggleActionMenu,
}) {
  const {isMobile} = useBreakpoint();
  const [activeTab, setActiveTab] = useState("journal");
  const [prevFocusToken, setPrevFocusToken] = useState(qualityFocusToken);
  const qualityPanelRef = useRef(null);
  const [qualityPanelFocused, setQualityPanelFocused] = useState(false);

  if (qualityFocusToken !== prevFocusToken) {
    setPrevFocusToken(qualityFocusToken);
    if (qualityFocusToken && canViewSalonStats) {
      setActiveTab("quality");
    }
  }

  // Derive effective tab based on user permissions
  const effectiveTab =
    (activeTab === "dayClose" && !canManageDayClose) ||
    (activeTab === "quality" && !canViewSalonStats)
      ? "journal"
      : activeTab;

  const financialQualityReport = useMemo(
    () =>
      buildFinancialQualityReport({
        calendarEntries,
        completedVisits,employees,
      }),
    [calendarEntries, completedVisits,employees],
  );

  const issueCount =
    financialQualityReport?.criticalCount ?? financialQualityReport?.issues?.length ?? 0;

  useEffect(() => {
    if (!qualityFocusToken) return undefined;

    const setupTimer = window.setTimeout(() => {
      qualityPanelRef.current?.scrollIntoView({behavior: "smooth", block: "center"});
      setQualityPanelFocused(true);
    }, 80);
    const clearTimer = window.setTimeout(() => {
      setQualityPanelFocused(false);
    }, 3800);

    return () => {
      window.clearTimeout(setupTimer);
      window.clearTimeout(clearTimer);
    };
  }, [qualityFocusToken]);

  return (
    <section
      className={`payments-page nuar-payments flex flex-col h-full w-full min-h-0 overflow-hidden ${
        isMobile ? "payments-page-mobile" : ""
      }`}
      inert={profileOpen || undefined}
    >
      {/* 1. Top Title Bar */}
      {isMobile ? <MobileHeaderContent title={<>Визиты и оплаты <HintIcon>{canManageDayClose || canViewSalonStats
        ? "Управление платежами, закрытие смены и проверка финансовых несоответствий."
        : "Журнал визитов и персональных оплат."}</HintIcon></>} /> : <div className="payments-top-bar">
        <div className="payments-top-title-wrap">
          <h1 className="payments-top-title">{isMobile ? "Визиты и оплаты" : "Оплаты"}</h1>
          <HintIcon>
            {canManageDayClose || canViewSalonStats
              ? "Управление платежами, закрытие смены и проверка финансовых несоответствий."
              : "Журнал визитов и персональных оплат."}
          </HintIcon>
        </div>
        <div className="payments-top-actions">
          <PageNotificationsSlot />
        </div>
      </div>}

      {/* 2. Tabs and Actions Bar */}
      <div className="payments-tabs-action-bar">
        <div className="payments-tabs-nav" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={effectiveTab === "journal"}
            className={`payments-tab-btn ${effectiveTab === "journal" ? "is-active" : ""}`}
            onClick={() => setActiveTab("journal")}
          >
            <AppIcon className="payments-tab-icon" name="list" size="xs" />
            <span className="payments-tab-label">Журнал</span>
            {effectiveTab === "journal" ? <span className="payments-tab-underline" /> : null}
          </button>
          {canManageDayClose ? (
            <button
              type="button"
              role="tab"
              aria-label="Закрытие дня"
              aria-selected={effectiveTab === "dayClose"}
              className={`payments-tab-btn ${effectiveTab === "dayClose" ? "is-active" : ""}`}
              onClick={() => setActiveTab("dayClose")}
            >
              <AppIcon className="payments-tab-icon" name="lock" size="xs" />
              <span className="payments-tab-label">{isMobile ? "Закрытие" : "Закрытие дня"}</span>
              {effectiveTab === "dayClose" ? <span className="payments-tab-underline" /> : null}
            </button>
          ) : null}
          {canViewSalonStats ? (
            <button
              type="button"
              role="tab"
              aria-label="Проверка денег"
              aria-selected={effectiveTab === "quality"}
              className={`payments-tab-btn ${effectiveTab === "quality" ? "is-active" : ""}`}
              onClick={() => setActiveTab("quality")}
            >
              <AppIcon className="payments-tab-icon" name="wallet" size="xs" />
              <span className="payments-tab-label">{isMobile ? "Проверка" : "Проверка денег"}</span>
              {issueCount > 0 ? (
                <span className="payments-tab-badge">{issueCount}</span>
              ) : null}
              {effectiveTab === "quality" ? <span className="payments-tab-underline" /> : null}
            </button>
          ) : null}
        </div>

        <div className="payments-tabs-actions">
          {canAddPayment ? (
            <Button
              className="payments-add-payment-cta"
              leftIcon="plus"
              size="sm"
              variant="primary"
              onClick={onAddPayment}
            >
              Добавить операцию
            </Button>
          ) : null}
          <Button
            aria-label="Экспорт CSV"
            className="payments-export-csv-btn"
            leftIcon="download"
            size="sm"
            variant="secondary"
            onClick={() => exportVisitsToCsv(visits)}
          >
            <span>CSV</span>
          </Button>
        </div>
      </div>

      {/* 3. Active Tab Content */}
      <div className="payments-tab-content flex-1 min-h-0 h-full flex flex-col overflow-hidden">
        {effectiveTab === "journal" ? (
          <VisitsTable
            canDeleteVisit={canDeleteVisit}
            canEditVisit={canEditVisit}
            clientProfiles={clientProfiles}
            filters={filters}
            masters={masters}
            openActionMenuId={openActionMenuId}
            visits={visits}
            onDeleteVisit={onDeleteVisit}
            onEditVisit={onEditVisit}
            onOpenClient={onOpenClient}
            onFilterChange={onFilterChange}
            onResetFilters={onResetFilters}
            onToggleActionMenu={onToggleActionMenu}
          />
        ) : null}

        {effectiveTab === "dayClose" ? (
          <DayClosePanel
            inTab={true}
            calendarEntries={calendarEntries}
            financialIssues={financialQualityReport.issues}
            onOpenCalendarIssue={onOpenCalendarIssue}
            onOpenJournal={(date) => {
              onResetFilters?.();
              onFilterChange?.("date", date);
              setActiveTab("journal");
            }}
            dayCloseRecords={dayCloseRecords}
            onCloseDay={closeDay}
            onReopenDayClose={reopenDayClose}
            onRemoveDayClose={removeDayClose}
          />
        ) : null}

        {effectiveTab === "quality" ? (
          <FinancialQualityPanel
            focused={qualityPanelFocused}
            panelRef={qualityPanelRef}
            report={financialQualityReport}
            onOpenIssue={onOpenCalendarIssue}
          />
        ) : null}
      </div>
    </section>
  );
}

export default PaymentsPage;
