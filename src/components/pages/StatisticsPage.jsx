import {useEffect, useMemo, useState} from "react";
import {useBreakpoint} from "../../hooks/useBreakpoint.js";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import HintIcon from "../HintIcon.jsx";
import {
  formatCompactMoney,
  toDisplayDate,
} from "../../utils/formatters.jsx";
import {
  formatAppDate,
  getPeriodDays,
  getEndOfMonth,
  getStartOfMonth,
  getUpcomingVisitsWithinHours,
  shiftAppDate,
} from "../../utils/dateUtils.js";
import {
  buildFinanceStats,
  getExpenseOperationAmount,
  isCancelledVisit,
} from "../../utils/finance.js";
import {buildOperatingResultRows, getPaymentQualitySignals} from "../../utils/financeReport.js";
import {buildClientAppointmentRecords, getClientPeriodActivity} from "../../utils/clientLifecycle.js";
import {getTodayInput} from "../../utils/dateHelpers.js";
import PageHeader from "../PageHeader.jsx";
import {MobileHeaderContent} from "../MobileAppHeader.jsx";
import {exportRowsToExcel} from "../../utils/exportExcel.js";
import AppIcon from "../ui/AppIcon.jsx";
import {Button, Input, Select} from "../ui/index.js";
import AcquisitionReport from "./AcquisitionReport.jsx";
import {buildAcquisitionReport} from "../../utils/acquisitionSources.js";
import "./StatisticsPage.css";

const CURRENCY_CACHE_KEY = "nuar-crm-nbp-rates";
const defaultRates = {PLN: 1, USD: 3.72, EUR: 4.28, UAH: 0.087};
const currencies = [
  {code: "PLN", label: "zł"},
  {code: "USD", label: "$"},
  {code: "EUR", label: "€"},
  {code: "UAH", label: "₴"},
];

const currencyIcons = {
  EUR: "€",
  PLN: "zł",
  UAH: "₴",
  USD: "$",
};

const statisticsChartTokens = {
  cursor: "color-mix(in srgb, var(--color-accent) 10%, transparent)",
  dot: "var(--color-window)",
  grid: "var(--color-border)",
  revenue: "var(--color-accent)",
  tick: "var(--color-text-muted)",
};
const paymentDisplay = [
  {color: "var(--color-chart-cash)", key: "cash", label: "Наличные"},
  {color: "var(--color-chart-card)", key: "card", label: "Карта"},
  {color: "var(--color-chart-unspecified)", key: "mixed", label: "Смешанная без разбивки"},
  {color: "var(--color-chart-ukrainian-card)", key: "ukrainianCard", label: "Укр. карта"},
  {color: "var(--color-chart-mono)", key: "mono", label: "Mono"},
  {color: "var(--color-chart-package)", key: "package", label: "Пакеты"},
  {color: "var(--color-chart-certificate)", key: "certificate", label: "Сертификаты"},
  {color: "var(--color-chart-blik)", key: "blik", label: "BLIK"},
  {color: "var(--color-chart-crypto)", key: "crypto", label: "Crypto"},
  {color: "var(--color-chart-barter)", key: "barter", label: "Бартер"},
  {color: "var(--color-chart-unspecified)", key: "unspecified", label: "Не указано"},
];

const getAttentionIconClass = (tone) =>
  `statistics-attention-icon is-${tone === "good" ? "good" : tone === "danger" ? "danger" : "warning"}`;

const getTrendClass = (value) =>
  value === null ? "statistics-trend is-muted" : value >= 0 ? "statistics-trend is-positive" : "statistics-trend is-negative";

const getMonthStart = () => {
  return formatAppDate(getStartOfMonth(new Date()), "yyyy-MM-dd");
};

const getPreviousMonthRange = () => {
  const monthStart = getMonthStart();
  const previousEnd = shiftAppDate(monthStart, -1);
  const previousStart = formatAppDate(getStartOfMonth(previousEnd), "yyyy-MM-dd");

  return {end: previousEnd, start: previousStart};
};

const formatChartDate = (date) => formatAppDate(date, "dd MMM");

const toSafeFinanceNumber = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
};

const getVisitClientName = (visit) =>
  String((typeof visit?.client === "object" ? visit.client?.name : visit?.client) || visit?.clientName || visit?.name || "").trim();

const buildPaymentsView = (stats) =>
  paymentDisplay.map((item) => ({
    ...item,
    recordsCount: toSafeFinanceNumber(stats.visitPaymentRecordsByMethod?.[item.key]),
    value: toSafeFinanceNumber(stats.visitPaymentsByMethod?.[item.key]),
  }));

const buildPackageSalesView = (stats) =>
  paymentDisplay.map((item) => ({
    ...item,
    recordsCount: toSafeFinanceNumber(
      stats.packagePaymentRecordsByMethod?.[item.key],
    ),
    value: toSafeFinanceNumber(stats.packagePaymentsByMethod?.[item.key]),
  }));

const buildStatisticsAnalytics = (stats, clientActivity = {clientsCount: 0, completedVisitsCount: 0, repeatClients: 0, newClients: 0, unidentifiedVisits: 0}) => {
  const filteredAppointments = stats.completedAppointments ?? [];
  const payments = buildPaymentsView(stats);
  const packageSalesPayments = buildPackageSalesView(stats);
  const paymentTotal = payments.reduce((sum, item) => sum + item.value, 0);
  const packageSalesTotal = packageSalesPayments.reduce(
    (sum, item) => sum + item.value,
    0,
  );
  const operationPayments = paymentDisplay.map((item) => ({
    ...item,
    recordsCount: toSafeFinanceNumber(stats.operationPaymentRecordsByMethod?.[item.key]),
    value: toSafeFinanceNumber(stats.operationPaymentsByMethod?.[item.key]),
  }));
  const serviceRevenue = toSafeFinanceNumber(stats.servicePaymentIncome);
  const totalReceived = toSafeFinanceNumber(stats.receivedRevenue);
  const totalIncome = toSafeFinanceNumber(stats.netProfit);

  return {
    ...stats,
    averageCheck: toSafeFinanceNumber(stats.averageReceivedCheck),
    certificatesCount: stats.certificateSaleCount ?? 0,
    clientsCount: clientActivity.clientsCount,
    completedClientVisits: clientActivity.completedVisitsCount,
    newClients: clientActivity.newClients,
    unidentifiedVisits: clientActivity.unidentifiedVisits,
    debts: toSafeFinanceNumber(stats.debtAmount),
    filteredAppointments,
    financialOperationsIncome: toSafeFinanceNumber(stats.otherOperationsIncome),
    operationPayments,
    operationPaymentsTotal: operationPayments.reduce((sum, item) => sum + item.value, 0),
    forecastIncome: toSafeFinanceNumber(stats.forecastRevenue),
    paymentTotal,
    payments,
    packageSalesPayments,
    packageSalesTotal,
    visitPaymentTotal: paymentTotal,
    platformCommissions: toSafeFinanceNumber(stats.platformCommission),
    repeatClients: clientActivity.repeatClients,
    serviceRevenue,
    totalIncome,
    totalReceived,
  };
};

function StatisticsFilters({
  canViewSalonStats = true,
  currency,
  employees,
  endDate,
  master,
  mobile = false,
  onCurrencyChange,
  onEndDateChange,
  onMasterChange,
  onStartDateChange,
  startDate,
  onApplyCurrentMonthRange,
  onApplyPreviousMonthRange,
  onApplyFullMonthRange,
}) {
  if (mobile) {
    const monthStart = getMonthStart();
    const today = getTodayInput();
    const prevRange = getPreviousMonthRange();
    const isCurrentMonthActive = startDate === monthStart && endDate === today;
    const isPrevMonthActive = startDate === prevRange.start && endDate === prevRange.end;
    const isFullMonthActive = startDate === monthStart && endDate === formatAppDate(getEndOfMonth(new Date()), "yyyy-MM-dd");

    return (
      <div className="statistics-mobile-filters flex flex-col gap-2.5 w-full p-3 rounded-xl border border-border/60 bg-card/30">
        <div className="statistics-mobile-periods grid grid-cols-3 gap-1.5">
          <Button
            className={`min-h-[38px] ${isCurrentMonthActive ? "statistics-filter-btn-active" : ""}`}
            size="sm"
            variant={isCurrentMonthActive ? "subtle" : "secondary"}
            onClick={onApplyCurrentMonthRange}>
            До сегодня
          </Button>
          <Button className={`min-h-[38px] ${isFullMonthActive ? "statistics-filter-btn-active" : ""}`} size="sm" variant={isFullMonthActive ? "subtle" : "secondary"} onClick={onApplyFullMonthRange}>Весь месяц</Button>
          <Button
            className={`min-h-[38px] ${isPrevMonthActive ? "statistics-filter-btn-active" : ""}`}
            size="sm"
            variant={isPrevMonthActive ? "subtle" : "secondary"}
            onClick={onApplyPreviousMonthRange}>
            Прошлый месяц
          </Button>
        </div>

        <div className="statistics-mobile-date-grid grid grid-cols-2 gap-2">
          <Input
            aria-label="Дата начала"
            className="h-10 min-h-10 text-xs cursor-pointer"
            type="date"
            value={startDate}
            onChange={(event) => onStartDateChange(event.target.value)}
          />
          <Input
            aria-label="Дата окончания"
            className="h-10 min-h-10 text-xs cursor-pointer"
            type="date"
            value={endDate}
            onChange={(event) => onEndDateChange(event.target.value)}
          />
        </div>

        <div className="statistics-mobile-select-grid grid grid-cols-[2fr_1fr] gap-2">
          <Select
            className="h-10 min-h-10 text-xs cursor-pointer truncate"
            disabled={!canViewSalonStats}
            value={master}
            onChange={(event) => onMasterChange(event.target.value)}>
            {canViewSalonStats ? <option value="">Все сотрудники</option> : null}
            {employees.map((employee) => (
              <option key={employee.id} value={employee.name}>{employee.name}</option>
            ))}
          </Select>
          <Select
            aria-label="Валюта отчёта"
            className="h-10 min-h-10 text-xs cursor-pointer"
            value={currency}
            onChange={(event) => onCurrencyChange(event.target.value)}>
            {currencies.map((item) => (
              <option key={item.code} value={item.code}>
                {item.code} ({item.label})
              </option>
            ))}
          </Select>
        </div>
      </div>
    );
  }

  return (
    <div className="statistics-filters">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          className="h-[34px] min-h-[34px] whitespace-nowrap"
          size="sm"
          variant="secondary"
          onClick={onApplyCurrentMonthRange}>
          До сегодня
        </Button>
        <Button className="h-[34px] min-h-[34px] whitespace-nowrap" size="sm" variant="secondary" onClick={onApplyFullMonthRange}>Весь месяц</Button>
        <Button
          className="h-[34px] min-h-[34px] whitespace-nowrap"
          size="sm"
          variant="secondary"
          onClick={onApplyPreviousMonthRange}>
          Прошлый месяц
        </Button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] gap-2 items-center">
        <Input
          aria-label="Дата начала"
          className="statistics-filter-field h-[38px] min-h-[38px] text-xs cursor-pointer"
          type="date"
          value={startDate}
          onChange={(event) => onStartDateChange(event.target.value)}
        />
        <span className="hidden sm:flex items-center justify-center text-muted-foreground font-semibold text-xs px-1">
          —
        </span>
        <Input
          aria-label="Дата окончания"
          className="statistics-filter-field h-[38px] min-h-[38px] text-xs cursor-pointer"
          type="date"
          value={endDate}
          onChange={(event) => onEndDateChange(event.target.value)}
        />
      </div>

      <div className="flex flex-wrap items-center gap-2 xl:justify-end">
        <Select
          className="statistics-filter-select h-[38px] min-h-[38px] w-full sm:w-[190px] min-w-0 text-xs cursor-pointer"
          disabled={!canViewSalonStats}
          value={master}
          onChange={(event) => onMasterChange(event.target.value)}>
          {canViewSalonStats ? <option value="">Все сотрудники</option> : null}
          {employees.map((employee) => (
            <option key={employee.id} value={employee.name}>{employee.name}</option>
          ))}
        </Select>
        <Select
          aria-label="Валюта отчёта"
          className="statistics-filter-select h-[38px] min-h-[38px] w-full sm:w-[150px] min-w-0 text-xs cursor-pointer"
          value={currency}
          onChange={(event) => onCurrencyChange(event.target.value)}>
          {currencies.map((item) => (
            <option key={item.code} value={item.code}>
              {item.code} · {item.label}
            </option>
          ))}
        </Select>
      </div>
    </div>
  );
}

function RevenueChart({chartData, formatIncome}) {
  const {isMobile} = useBreakpoint();
  const hasVisibleData = chartData.some(
    (item) => toSafeFinanceNumber(item.income) > 0 || toSafeFinanceNumber(item.visitsCount) > 0,
  );

  if (chartData.length < 2 || !hasVisibleData) {
    return (
      <div className="statistics-chart-empty flex items-center justify-center min-h-[190px] border border-dashed border-border rounded-xl text-xs text-muted-foreground select-none">
        Недостаточно данных для построения динамики дохода
      </div>
    );
  }

  if (isMobile) {
    const width = 320;
    const height = 190;
    const padding = {top: 14, right: 10, bottom: 28, left: 44};
    const plotWidth = width - padding.left - padding.right;
    const plotHeight = height - padding.top - padding.bottom;
    const values = chartData.map((item) => toSafeFinanceNumber(item.income));
    const maxValue = Math.max(...values, 1);
    const yMax = maxValue * 1.12;
    const getX = (index) =>
      padding.left + (chartData.length === 1 ? plotWidth / 2 : (index / (chartData.length - 1)) * plotWidth);
    const getY = (value) => padding.top + plotHeight - (value / yMax) * plotHeight;
    const points = chartData.map((item, index) => `${getX(index)},${getY(toSafeFinanceNumber(item.income))}`);
    const linePath = `M ${points.join(" L ")}`;
    const areaPath = `${linePath} L ${padding.left + plotWidth},${padding.top + plotHeight} L ${padding.left},${padding.top + plotHeight} Z`;
    const ticks = [0, yMax / 2, yMax];
    const firstLabel = chartData[0]?.label ?? "";
    const lastLabel = chartData[chartData.length - 1]?.label ?? "";

    return (
      <div className="statistics-revenue-chart statistics-revenue-chart-mobile w-full select-none mt-2">
        <svg aria-label="График дохода" role="img" viewBox={`0 0 ${width} ${height}`}>
          <defs>
            <linearGradient id="statisticsRevenueMobileGradient" x1="0" x2="0" y1="0" y2="1">
              <stop offset="5%" stopColor={statisticsChartTokens.revenue} stopOpacity="0.24" />
              <stop offset="100%" stopColor={statisticsChartTokens.revenue} stopOpacity="0.02" />
            </linearGradient>
          </defs>
          {ticks.map((tick) => {
            const y = getY(tick);
            return (
              <g key={tick}>
                <line
                  stroke={statisticsChartTokens.grid}
                  strokeDasharray="4 6"
                  x1={padding.left}
                  x2={padding.left + plotWidth}
                  y1={y}
                  y2={y}
                />
                <text
                  fill={statisticsChartTokens.tick}
                  fontSize="9"
                  fontWeight="600"
                  textAnchor="end"
                  x={padding.left - 8}
                  y={y + 3}>
                  {formatCompactMoney(tick).replace(" zł", "")}
                </text>
              </g>
            );
          })}
          <path d={areaPath} fill="url(#statisticsRevenueMobileGradient)" />
          <path d={linePath} fill="none" stroke={statisticsChartTokens.revenue} strokeLinecap="round" strokeWidth="2.5" />
          {chartData.map((item, index) => (
            <circle
              cx={getX(index)}
              cy={getY(toSafeFinanceNumber(item.income))}
              fill={statisticsChartTokens.dot}
              key={`${item.label}-${index}`}
              r="3"
              stroke={statisticsChartTokens.revenue}
              strokeWidth="2"
            />
          ))}
          <text fill={statisticsChartTokens.tick} fontSize="9" fontWeight="600" textAnchor="start" x={padding.left} y={height - 7}>
            {firstLabel}
          </text>
          <text fill={statisticsChartTokens.tick} fontSize="9" fontWeight="600" textAnchor="end" x={width - padding.right} y={height - 7}>
            {lastLabel}
          </text>
        </svg>
      </div>
    );
  }

  return (
    <div className="statistics-revenue-chart w-full h-[190px] select-none mt-2">
      <ResponsiveContainer width="100%" height={190}>
        <AreaChart data={chartData} margin={{top: 10, right: 8, left: -22, bottom: 0}}>
          <defs>
            <linearGradient id="statisticsRevenueGradient" x1="0" x2="0" y1="0" y2="1">
              <stop offset="5%" stopColor={statisticsChartTokens.revenue} stopOpacity={0.2} />
              <stop offset="95%" stopColor={statisticsChartTokens.revenue} stopOpacity={0.01} />
            </linearGradient>
          </defs>
          <CartesianGrid
            stroke={statisticsChartTokens.grid}
            strokeDasharray="4 6"
            vertical={false}
          />
          <XAxis
            axisLine={false}
            dataKey="label"
            interval="preserveStartEnd"
            minTickGap={15}
            tick={{fill: statisticsChartTokens.tick, fontSize: 10, fontWeight: 500}}
            tickLine={false}
          />
          <YAxis
            axisLine={false}
            tick={{fill: statisticsChartTokens.tick, fontSize: 9, fontWeight: 500}}
            tickFormatter={(value) => formatCompactMoney(value).replace(" zł", "")}
            tickLine={false}
            width={45}
          />
          <Tooltip
            content={<RevenueTooltip formatIncome={formatIncome} />}
            cursor={{fill: statisticsChartTokens.cursor}}
          />
          <Area
            dataKey="income"
            dot={{fill: statisticsChartTokens.dot, r: 3.5, stroke: statisticsChartTokens.revenue, strokeWidth: 2}}
            fill="url(#statisticsRevenueGradient)"
            isAnimationActive={false}
            stroke={statisticsChartTokens.revenue}
            strokeWidth={2.5}
            type="monotone"
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

function StatisticsPage({
  authUser = null,
  canViewSalonStats = true,
  calendarEntries,
  clientPackages,
  certificates = [],
  clients,
  employees,
  visits,
}) {
  const ownEmployee = useMemo(() => {
    if (!authUser || !Array.isArray(employees)) return null;
    if (authUser.employeeId !== undefined && authUser.employeeId !== null) {
      const byId = employees.find(
        (emp) => String(emp.id) === String(authUser.employeeId),
      );
      if (byId) return byId;
    }
    const candidateName = String(
      authUser.employeeName || authUser.displayName || authUser.login || "",
    )
      .trim()
      .toLowerCase();
    if (!candidateName) return null;
    return (
      employees.find(
        (emp) => String(emp?.name ?? "").trim().toLowerCase() === candidateName,
      ) || null
    );
  }, [authUser, employees]);

  const ownMasterName =
    ownEmployee?.name ||
    String(authUser?.employeeName || authUser?.displayName || authUser?.login || "").trim();

  const [startDate, setStartDate] = useState(getMonthStart);
  const [endDate, setEndDate] = useState(() => formatAppDate(getEndOfMonth(new Date()), "yyyy-MM-dd"));
  const [selectedMaster, setMaster] = useState("");
  const master = canViewSalonStats ? selectedMaster : ownMasterName;
  const visibleEmployees = useMemo(() => {
    if (canViewSalonStats) return employees;
    if (ownEmployee) return [ownEmployee];
    if (ownMasterName) return [{id: authUser?.employeeId ?? "self", name: ownMasterName}];
    return employees;
  }, [authUser?.employeeId, canViewSalonStats, employees, ownEmployee, ownMasterName]);
  const scopedClientPackages = useMemo(
    () => (canViewSalonStats ? clientPackages : []),
    [canViewSalonStats, clientPackages],
  );
  const scopedCertificates = useMemo(
    () => (canViewSalonStats ? certificates : []),
    [canViewSalonStats, certificates],
  );
  const [currency, setCurrency] = useState("PLN");
  const [rates, setRates] = useState(() => {
    const cached = localStorage.getItem(CURRENCY_CACHE_KEY);
    return cached ? JSON.parse(cached) : defaultRates;
  });
  const {isMobile} = useBreakpoint();

  useEffect(() => {
    const cachedRates = localStorage.getItem(CURRENCY_CACHE_KEY);
    if (cachedRates) {
      // rates already initialized from cache in state initializer; no need to set state here
      return;
    }

    fetch("https://api.nbp.pl/api/exchangerates/tables/A/?format=json")
      .then((res) => res.json())
      .then((data) => {
        const tableRates = data?.[0]?.rates || [];
        const nextRates = {PLN: 1};

        tableRates.forEach((rate) => {
          if (["USD", "EUR", "UAH"].includes(rate.code)) {
            nextRates[rate.code] = rate.mid;
          }
        });

        setRates(nextRates);
        localStorage.setItem(CURRENCY_CACHE_KEY, JSON.stringify(nextRates));
      })
      .catch((error) => console.error("Failed to fetch currency rates", error));
  }, []);

  const formatIncome = (value) => {
    const plnRate = rates[currency] || 1;
    const converted = value === 0 ? 0 : value / plnRate;

    const formatted = new Intl.NumberFormat("ru-RU", {minimumFractionDigits: 0, maximumFractionDigits: 2}).format(converted);
    return `${formatted} ${currencyIcons[currency] || currency}`;
  };

  const analytics = useMemo(() => {
    const periodDays = getPeriodDays(startDate, endDate);
    const now = new Date();
    const today = formatAppDate(now, "yyyy-MM-dd");
    const actualDays = periodDays.filter(date => date <= today);
    const daysCount = actualDays.length;
    const previousStart = shiftAppDate(startDate, -daysCount);
    const previousEnd = shiftAppDate(startDate, -1);

    const lifecycleRecords = buildClientAppointmentRecords({clients, visits, calendarEntries, now});
    const visibleLifecycleRecords = canViewSalonStats ? lifecycleRecords : lifecycleRecords.filter((record) => record.masters.includes(master));
    const clientActivity = getClientPeriodActivity(visibleLifecycleRecords, {startDate, endDate, master});
    const currentStats = buildStatisticsAnalytics(buildFinanceStats({
      calendarEntries,
      certificates: scopedCertificates,
      clientPackages: scopedClientPackages,
      employees,
      endDate,
      master,
      now,
      startDate,
      visits,
    }), clientActivity);
    const previousStats = buildStatisticsAnalytics(buildFinanceStats({
      calendarEntries,
      certificates: scopedCertificates,
      clientPackages: scopedClientPackages,
      employees,
      endDate: previousEnd,
      master,
      now,
      startDate: previousStart,
      visits,
    }));
    const dates = actualDays.map((date) => {
      const dailyStats = buildStatisticsAnalytics(buildFinanceStats({
        calendarEntries,
        certificates: scopedCertificates,
        clientPackages: scopedClientPackages,
        employees,
        endDate: date,
        master,
        now,
        startDate: date,
        visits,
      }));

      return {
        date,
        income: dailyStats.totalIncome,
        visitsCount: dailyStats.filteredAppointments.length,
      };
    });

    return {
      ...currentStats,
      dates,
      acquisitionReport: canViewSalonStats ? buildAcquisitionReport({records: lifecycleRecords, clients, employees, startDate, endDate, master}) : null,
      previousPeriodIncome: daysCount ? previousStats.totalIncome : 0,
    };
  }, [
    calendarEntries,
    clients,
    canViewSalonStats,
    scopedClientPackages,
    scopedCertificates,
    employees,
    endDate,
    master,
    startDate,
    visits,
  ]);

  const todaySnapshot = useMemo(() => {
    const today = getTodayInput();
    const now = new Date();
    const todayStats = buildFinanceStats({
      calendarEntries,
      certificates: scopedCertificates,
      clientPackages: scopedClientPackages,
      employees,
      endDate: today,
      master,
      now,
      startDate: today,
      visits,
    });
    const todayCalendarVisits = calendarEntries.filter(
      (entry) =>
        entry.kind === "visit" &&
        entry.date === today &&
        !isCancelledVisit(entry) &&
        (!master || entry.master === master),
    );
    const upcomingVisits = getUpcomingVisitsWithinHours(
      todayCalendarVisits,
      3,
      now,
    );

    return {
      completedVisits: todayStats.completedAppointments.length,
      debtAmount: todayStats.debtAmount,
      debtVisits: todayStats.debtVisits.length,
      received: todayStats.receivedRevenue,
      scheduledVisits: todayCalendarVisits.length,
      todayVisits: upcomingVisits,
      upcomingVisits,
    };
  }, [calendarEntries, scopedCertificates, scopedClientPackages, employees, master, visits]);

  const chartData = groupChartDates(analytics.dates);
  const periodChangePercent =
    analytics.previousPeriodIncome > 0
      ? ((analytics.totalIncome - analytics.previousPeriodIncome) /
          analytics.previousPeriodIncome) *
        100
      : null;
  const paymentSignals = getPaymentQualitySignals(analytics);
  const incomeBreakdownItems = canViewSalonStats
    ? [
        ["Оплаты визитов", analytics.serviceReceived],
        ["Продажи пакетов", analytics.packageIncome],
        ["Продажи сертификатов", analytics.certificateIncome],
        ["Продажи товаров", analytics.productSaleRevenue],
        ["Прочие операции", analytics.financialOperationsIncome - analytics.productSaleRevenue],
      ]
    : [["Оплаты визитов", analytics.serviceReceived]];
  const incomeScopeLabel = !canViewSalonStats
    ? "Результат по моим визитам"
    : master
      ? "Результат по визитам мастера"
      : analytics.provisionalPayoutCount > 0
        ? "Предварительный результат"
        : "Результат по учтённым операциям";
  const repeatRate =
    (analytics.repeatClients / Math.max(analytics.clientsCount, 1)) * 100;
  const kpiStats = [
    {
      label: "Клиенты",
      value: analytics.clientsCount,
      helper: `${analytics.newClients} впервые в периоде${analytics.unidentifiedVisits ? ` · ${analytics.unidentifiedVisits} виз. без связи` : ""}`,
      icon: "users",
      color: "var(--color-kpi-clients)",
    },
    {
      label: "Визиты",
      value: analytics.completedClientVisits,
      helper: "завершено · календарь и журнал",
      icon: "calendarRange",
      color: "var(--color-kpi-visits)",
    },
    {
      label: "Средний чек визита",
      value: formatIncome(analytics.averageVisitCheck),
      icon: "banknote",
      color: "var(--color-kpi-average-check)",
    },
    {
      label: "Средний чек по поступлениям",
      value: formatIncome(analytics.averageCheck),
      helper: "все поступления за период",
      icon: "banknote",
      color: "var(--color-kpi-average-check)",
    },
    {
      label: "Долги",
      value: formatIncome(analytics.outstandingDebts),
      helper:
        analytics.debts > 0
          ? `${analytics.debtVisits.length} в периоде`
          : `${analytics.allDebtVisits.length} всего`,
      icon: "walletCards",
      color: "var(--color-kpi-debts)",
    },
    {
      label: "Доля вернувшихся",
      value: analytics.clientsCount ? `${Math.round(repeatRate)}%` : "—",
      helper: `${analytics.repeatClients} из ${analytics.clientsCount || 0} · по истории CRM`,
      icon: "rotateCcw",
      color: "var(--color-kpi-repeat)",
    },
  ];
  const activityStats = [
    ["Пакетов продано", analytics.filteredPackages.length],
    ["Сертификатов", analytics.certificatesCount],
    ["Клиентов в базе", clients.length],
    ["Доля вернувшихся (по истории CRM)", analytics.clientsCount ? `${Math.round(repeatRate)}%` : "—"],
    ["Впервые в периоде", analytics.newClients],
    ["Визиты без надёжной связи", analytics.unidentifiedVisits],
  ];
  const earnings = buildOperatingResultRows(analytics);
  const visitPaymentRows = analytics.payments.filter(
    (item) => item.recordsCount > 0 || item.value > 0,
  );
  const packagePaymentRows = analytics.packageSalesPayments.filter(
    (item) => item.recordsCount > 0 || item.value > 0,
  );
  const operationPaymentRows = analytics.operationPayments.filter((item) => item.value > 0);
  const attentionItems = [];

  if (analytics.outstandingDebts > 0) {
    attentionItems.push({
      tone: "danger",
      title: "Есть долги клиентов",
      text: `${analytics.allDebtVisits.length} записей · ${formatIncome(
        analytics.outstandingDebts,
      )}`,
    });
  }

  if (paymentSignals.unspecified.amount > 0) {
    attentionItems.push({
      tone: "warning",
      title: "Есть оплаты без способа",
      text: `${paymentSignals.unspecified.count} записей · ${formatIncome(paymentSignals.unspecified.amount)}. Проверьте журнал, пакеты и операции.`,
    });
  }
  if (paymentSignals.mixed.amount > 0) {
    attentionItems.push({
      tone: "warning",
      title: "Смешанные оплаты без разбивки",
      text: `${paymentSignals.mixed.count} записей · ${formatIncome(paymentSignals.mixed.amount)}.`,
    });
  }
  if (canViewSalonStats && !master && analytics.receivedRevenue > 0 && analytics.expenseOperations.length === 0) {
    attentionItems.push({
      tone: "warning",
      title: "Расходы не внесены",
      text: "Аренда, расходники, подписки и налоги могут отсутствовать в учёте. Это ещё не чистая прибыль.",
    });
  }
  if (canViewSalonStats && analytics.unlinkedCertificates.length > 0) {
    attentionItems.push({
      tone: "warning",
      title: "Сертификаты без связанной продажи",
      text: `${analytics.unlinkedCertificates.length} карточек. Номинал не считается оплатой без операции продажи; проверьте журнал.`,
    });
  }
  if (analytics.unsettledVisits.length > 0) {
    attentionItems.push({tone: "warning", title: "Визиты без расчёта", text: `${analytics.unsettledVisits.length} записей · ${formatIncome(analytics.unsettledRevenue)} по записи. Оплата не подтверждена журналом.`});
  }
  if (analytics.unclassifiedVisits.length > 0) {
    attentionItems.push({tone: "warning", title: "Проверьте время визита", text: `${analytics.unclassifiedVisits.length} записей не удалось отнести к прогнозу или прошедшим визитам.`});
  }
  if (analytics.provisionalPayoutCount > 0) {
    attentionItems.push({
      tone: "warning",
      title: "Неполные начисления",
      text: `${analytics.provisionalPayoutCount} записей без полного сохранённого начисления.`,
    });
  }

  if (attentionItems.length === 0) {
    attentionItems.push({
      tone: "good",
      title: "Финансы выглядят аккуратно",
      text: "Критичных долгов и неразобранных оплат за период не найдено.",
    });
  }

  const applyCurrentMonthRange = () => {
    setStartDate(getMonthStart());
    setEndDate(getTodayInput());
  };

  const applyFullMonthRange = () => {
    setStartDate(getMonthStart());
    setEndDate(formatAppDate(getEndOfMonth(new Date()), "yyyy-MM-dd"));
  };
  const applyPreviousMonthRange = () => {
    const range = getPreviousMonthRange();
    setStartDate(range.start);
    setEndDate(range.end);
  };

  const exportStatistics = async () => {
    const rows = [
      {
        metric: incomeScopeLabel,
        section: "Итог",
        value: formatIncome(analytics.totalIncome),
        valuePln: analytics.totalIncome,
      },
      {
        metric: "Поступления",
        section: "Итог",
        value: formatIncome(analytics.totalReceived),
        valuePln: analytics.totalReceived,
      },
      {
        metric: "Ожидаемая выручка по открытым будущим визитам",
        section: "Итог",
        value: formatIncome(analytics.forecastIncome),
        valuePln: analytics.forecastIncome,
      },
      {metric: "Прошедшие визиты без расчёта (по записи)", section: "Итог", value: formatIncome(analytics.unsettledRevenue), valuePln: analytics.unsettledRevenue},
      {metric: "Начисления за незакрытые визиты (уже включены в расходы на мастеров)", section: "Итог", value: formatIncome(analytics.pendingEmployeePayouts), valuePln: analytics.pendingEmployeePayouts},
      {
        metric: "Долги клиентов",
        section: "Сигналы",
        value: formatIncome(analytics.outstandingDebts),
        valuePln: analytics.outstandingDebts,
      },
      {
        metric: "Завершённые визиты (календарь и журнал)",
        section: "Активность",
        value: analytics.completedClientVisits,
        valuePln: "",
      },
      {
        metric: "Клиенты за период",
        section: "Активность",
        value: analytics.clientsCount,
        valuePln: "",
      },
      {
        metric: "Средний чек визита",
        section: "Активность",
        value: formatIncome(analytics.averageVisitCheck),
        valuePln: analytics.averageVisitCheck,
      },
      ...visitPaymentRows.map((item) => ({
        metric: item.label,
        section: "Оплаты визитов",
        value: formatIncome(item.value),
        valuePln: item.value,
      })),
      ...packagePaymentRows.map((item) => ({
        metric: item.label,
        section: "Оплаты пакетов",
        value: formatIncome(item.value),
        valuePln: item.value,
      })),
      ...operationPaymentRows.map((item) => ({
        metric: item.label,
        section: "Оплаты операций",
        value: formatIncome(item.value),
        valuePln: item.value,
      })),
      {metric: "Долги за период (справочно)", section: "Сигналы", value: formatIncome(analytics.debts), valuePln: analytics.debts},
      {metric: "Скидки (справочно)", section: "Сигналы", value: formatIncome(analytics.discounts), valuePln: analytics.discounts},
      ...earnings.map(([label, value]) => ({
        metric: label,
        section: "Финансовая разбивка",
        value: formatIncome(value),
        valuePln: value,
      })),
    ];

    await exportRowsToExcel({
      columns: [
        {label: "Раздел", value: "section"},
        {label: "Метрика", value: "metric"},
        {label: "Значение", value: "value"},
        {label: "PLN", value: "valuePln"},
      ],
      fileName: `nuarr-statistics-${startDate}-${endDate}.xlsx`,
      rows,
      sheetName: "Статистика",
    });
  };

  const exportButton = (
    <Button
      aria-label="Экспорт Excel"
      className="h-[34px] min-h-[34px] whitespace-nowrap"
      leftIcon="download"
      size="sm"
      variant="secondary"
      onClick={exportStatistics}>
      {isMobile ? "Экспорт" : "Экспорт Excel"}
    </Button>
  );

  const filtersPanel = (
    <StatisticsFilters
      canViewSalonStats={canViewSalonStats}
      currency={currency}
      employees={visibleEmployees}
      endDate={endDate}
      master={master}
      mobile={isMobile}
      startDate={startDate}
      onCurrencyChange={setCurrency}
      onEndDateChange={setEndDate}
      onMasterChange={setMaster}
      onStartDateChange={setStartDate}
      onApplyCurrentMonthRange={applyCurrentMonthRange}
      onApplyPreviousMonthRange={applyPreviousMonthRange}
      onApplyFullMonthRange={applyFullMonthRange}
    />
  );

  const reviewDetails = canViewSalonStats && (analytics.receiptReviewRows.length || analytics.provisionalPayoutCount) ? (
    <details className="border-t border-border pt-3">
      <summary className="text-sm font-semibold cursor-pointer">Записи для проверки</summary>
      <div className="flex flex-col gap-3 mt-3">
        {analytics.receiptReviewRows.length > 0 ? (
          <section aria-label="Оплаты для проверки">
            <h4 className="text-xs text-muted-foreground font-semibold mb-1">Оплаты: способ или разбивка</h4>
            {analytics.receiptReviewRows.map((row, index) => (
              <div key={`${row.source}-${row.id}-${row.method}-${index}`} className="flex justify-between gap-2 py-2 border-b border-border/40 text-xs">
                <div className="min-w-0"><strong className="block break-words">{getVisitClientName(row) || row.service || "Без клиента"}</strong><small className="text-muted-foreground">{toDisplayDate(row.date)} · {row.source === "package" ? "Пакет" : row.source === "operation" ? "Операция" : row.service}</small></div>
                <strong className="text-foreground whitespace-nowrap tabular-nums">{formatIncome(row.amount)}</strong>
              </div>
            ))}
          </section>
        ) : null}
        {analytics.pendingEmployeePayouts > 0 ? `Начислено до закрытия оплаты клиентов: ${formatIncome(analytics.pendingEmployeePayouts)}. Эти деньги не входят в поступления. ` : ""}
          {analytics.provisionalPayoutCount > 0 ? (
          <section aria-label="Начисления для проверки">
            <h4 className="text-xs text-muted-foreground font-semibold mb-1">Неполные начисления</h4>
            {[...analytics.provisionalPayoutVisits, ...analytics.provisionalPayoutPackages].map((row, index) => (
              <div key={`earning-${row.id}-${index}`} className="flex justify-between gap-2 py-2 border-b border-border/40 text-xs">
                <div className="min-w-0"><strong className="block break-words">{getVisitClientName(row) || row.service || row.packageName || "Без клиента"}</strong><small className="text-muted-foreground">{toDisplayDate(row.date || row.purchaseDate)} · {row.service || row.packageName || "Пакет"}</small></div>
                <span className="text-muted-foreground text-right">{row.master || "Мастер не указан"}</span>
              </div>
            ))}
          </section>
        ) : null}
      </div>
    </details>
  ) : null;

  const attentionPanel = (
    <article className="flex flex-col gap-4 p-5 rounded-xl border border-border bg-card">
      <div className="flex flex-col gap-3">
        {attentionItems.map((item) => (
          <div className="flex items-center gap-3 p-3 rounded-lg border border-border bg-card" key={item.title}>
            {item.tone === "good" ? (
              <AppIcon name="checkCircle" size="sm" className={getAttentionIconClass(item.tone)} />
            ) : item.tone === "danger" ? (
              <AppIcon name="alert" size="sm" className={getAttentionIconClass(item.tone)} />
            ) : (
              <AppIcon name="alert" size="sm" className={getAttentionIconClass(item.tone)} />
            )}
            <span className="flex flex-col gap-0.5">
              <strong className="text-foreground text-xs font-bold">{item.title}</strong>
              <small className="text-[10px] text-muted-foreground">{item.text}</small>
            </span>
          </div>
        ))}
      </div>
      {reviewDetails}
    </article>
  );

  const paymentsPanel = (
    <article className="flex flex-col gap-4 p-5 rounded-xl border border-border bg-card">
      <div className="flex flex-col gap-3.5">
        {visitPaymentRows.length > 0 ? (
          visitPaymentRows.map((item) => (
            <PaymentRow
              item={item}
              key={item.label}
              total={analytics.visitPaymentTotal}
              value={formatIncome(item.value)}
            />
          ))
        ) : (
          <p className="statistics-empty-note m-0 text-xs text-muted-foreground">
            Оплат за выбранный период нет.
          </p>
        )}
      </div>
    </article>
  );

  const financialDetailsGrid = (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-2">
      <article className="flex flex-col gap-4 p-5 rounded-xl border border-border bg-card">
        <div className="flex justify-between items-center gap-4">
          <div className="flex flex-col">
            <h3 className="text-foreground text-sm font-bold">Финансовая разбивка</h3>
            <p className="text-xs text-muted-foreground mt-0.5">Поступления минус начисления, комиссии и учтённые расходы</p>
          </div>

        </div>
        <div className="flex flex-col gap-2 border-t border-border/40 pt-3">
          {earnings.map(([label, value]) => (
            <span key={label} className="flex justify-between items-center text-xs text-foreground">
              {label}
              <strong className={`font-bold ${value < 0 ? "statistics-value is-negative" : "text-foreground"}`}>
                {formatIncome(value)}
              </strong>
            </span>
          ))}
          <div className="flex justify-between items-center border-t border-border pt-3 font-semibold text-sm"><span>Итого</span><strong>{formatIncome(analytics.totalIncome)}</strong></div>
          <p className="text-xs text-muted-foreground">Долги {formatIncome(analytics.debts)} и скидки {formatIncome(analytics.discounts)} показаны справочно: они не вычитаются повторно.</p>
        </div>
      </article>

      <article className="flex flex-col gap-4 p-5 rounded-xl border border-border bg-card">
        <div className="flex flex-col">
          <h3 className="text-foreground text-sm font-bold">Активность</h3>
          <p className="text-xs text-muted-foreground mt-0.5">Клиенты, пакеты и сертификаты</p>
        </div>
        <div className="flex flex-col gap-3.5 border-t border-border/40 pt-3 flex-1 justify-center">
          {activityStats.map(([label, value]) => (
            <span key={label} className="flex justify-between items-center text-xs text-foreground">
              {label}
              <strong className="font-extrabold">{value}</strong>
            </span>
          ))}
        </div>
      </article>
    </div>
  );

  const detailsPanel = (
    <details className="w-full border border-border rounded-xl bg-card overflow-hidden group select-none transition-all">
      <summary className="statistics-details-summary flex items-center justify-between p-4 cursor-pointer font-semibold text-xs text-foreground focus:outline-none">
        <span>
          <strong className="inline-flex items-center gap-1.5 font-bold text-xs">
            Подробная финансовая аналитика
            <HintIcon>
              Разбивка дохода, пакеты, сертификаты и возвратность
            </HintIcon>
          </strong>
        </span>
      </summary>
      <div className="p-4 border-t border-border bg-muted/40">
        {financialDetailsGrid}
      </div>
    </details>
  );

  const chartChangeLabel =
    periodChangePercent === null
      ? null
      : `${Math.abs(Math.round(periodChangePercent))}% к прошлому периоду`;
  const chartChangeIcon =
    periodChangePercent === null ? null : periodChangePercent >= 0 ? "arrowUp" : "arrowDown";
  const scopeLabel = master
    ? `Сотрудник: ${master}`
    : canViewSalonStats
      ? "Сотрудники: все"
      : "Мои визиты";

  const incomeCard = (
    <article className="statistics-finance-summary flex flex-col gap-3 p-4 md:p-5 rounded-xl border border-border bg-card">
      <header className="flex justify-between items-start gap-3">
        <div className="min-w-0">
          <h3 className="text-xs font-semibold text-muted-foreground m-0">{incomeScopeLabel}</h3>
          <strong className="text-foreground text-3xl md:text-5xl font-bold leading-tight block mt-1 tabular-nums">{formatIncome(analytics.totalIncome)}</strong>
          <p className="text-xs text-muted-foreground mt-1">{toDisplayDate(startDate)} — {toDisplayDate(endDate)} · {scopeLabel}</p>
        </div>
        <span className="text-sm font-bold text-accent">{currencyIcons[currency] || currency}</span>
      </header>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 py-3 border-y border-border/60 text-xs">
        {[
          ["Поступления", analytics.totalReceived],
          ["Начисления мастерам", analytics.employeePayouts],
          ["Комиссии платформ", analytics.platformCommissions],
          ["Учтённые расходы", analytics.expenses],
        ].map(([label, value]) => (
          <span key={label} className="flex flex-col gap-1 min-w-0 text-muted-foreground">
            {label}<b className="text-foreground font-bold text-sm md:text-base tabular-nums">{formatIncome(value)}</b>
          </span>
        ))}
      </div>
      {canViewSalonStats ? (
        <div className="statistics-booking-outlook border-b border-border/60 pb-3 flex flex-col gap-2">
          <h3 className="text-xs font-semibold text-muted-foreground m-0">По записям за выбранный период</h3>
          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="min-w-0 flex flex-col gap-1"><span className="text-muted-foreground">Ожидаемая выручка</span><strong className="text-base tabular-nums">{formatIncome(analytics.forecastIncome)}</strong><small className="text-muted-foreground">{analytics.forecastVisits.length} предстоящих / текущих</small></div>
            <div className="min-w-0 flex flex-col gap-1"><span className="text-muted-foreground">Без расчёта</span><strong className="text-base tabular-nums">{formatIncome(analytics.unsettledRevenue)}</strong><small className="text-muted-foreground">{analytics.unsettledVisits.length} прошедших</small></div>
          </div>
          {analytics.standbyCompensationTotal > 0 && <div className="flex justify-between items-baseline gap-2 text-xs"><span className="text-muted-foreground">Из начислений — мастера на подхвате</span><strong className="shrink-0 tabular-nums">{formatIncome(analytics.standbyCompensationTotal)}</strong></div>}
          {analytics.pendingEmployeePayouts > 0 && <div className="flex justify-between items-baseline gap-2 text-xs"><span className="text-muted-foreground">Из начислений — за незакрытые визиты</span><strong className="shrink-0 tabular-nums">{formatIncome(analytics.pendingEmployeePayouts)}</strong></div>}
          <p className="text-xs text-muted-foreground m-0">Суммы по записям не входят в поступления; пакеты, сертификаты и бартер не создают новую оплату. Прогноз не учитывает будущие расходы.</p>
        </div>
      ) : null}
      {canViewSalonStats ? (
        <p className="statistics-finance-note text-xs" role="status">
          {analytics.provisionalPayoutCount > 0 ? `Предварительно: ${analytics.provisionalPayoutCount} записей без полного начисления. ` : ""}
          {master
            ? "Выбраны визиты основного мастера; общие расходы студии не распределены. "
            : analytics.expenseOperations.length === 0
              ? "Расходы не внесены. "
              : "Учтены только зарегистрированные расходы. "}
          Это управленческий результат, не окончательная чистая прибыль после всех затрат и налогов.
        </p>
      ) : null}
      {canViewSalonStats&&analytics.productSaleCount>0?<div className="flex flex-col gap-1 border border-border rounded-lg p-3 text-xs">
        <strong>Товары · валовая маржа {formatIncome(analytics.productSaleMargin)}</strong>
        <span className="text-muted-foreground">Выручка {formatIncome(analytics.productSaleRevenue)} · себестоимость {formatIncome(analytics.productSaleCost)}. Кассовый результат не уменьшается повторно на закупки.</span>
      </div>:null}
      <h3 className="text-xs font-semibold text-muted-foreground m-0">Источники поступлений</h3>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
        {incomeBreakdownItems.map(([label, value]) => (
          <span key={label} className="flex flex-col gap-1 min-w-0 border-b border-border/40 pb-2">
            <span className="text-muted-foreground">{label}</span>
            <strong className="text-foreground font-bold tabular-nums">{formatIncome(value)}</strong>
          </span>
        ))}
      </div>
      {!isMobile ? (
        <div className="flex flex-col gap-2">
          <div className="flex justify-between items-center text-xs">
            <span className="font-semibold text-muted-foreground">Динамика результата</span>
            <strong className={`font-bold ${getTrendClass(periodChangePercent)}`}>
              {periodChangePercent === null
                ? "Нет прошлого периода"
                : <span className="inline-flex items-center gap-1"><AppIcon name={chartChangeIcon} size="xs" />{chartChangeLabel}</span>}
            </strong>
          </div>
          <RevenueChart chartData={chartData} formatIncome={formatIncome} />
        </div>
      ) : null}
    </article>
  );

  const expensesPanel = canViewSalonStats && !master ? (
    <article className="flex flex-col gap-3 p-4 rounded-xl border border-border bg-card">
      <div className="flex justify-between items-center gap-2">
        <div>
          <h3 className="text-foreground text-sm font-bold">Расходы за период</h3>
          <p className="text-xs text-muted-foreground">Фактически внесённые расходы студии.</p>
        </div>
        <strong className="text-foreground text-base font-bold whitespace-nowrap">{formatIncome(analytics.expenses)}</strong>
      </div>
      {analytics.expenseOperations.length > 0 ? (
        <details>
          <summary className="text-xs font-semibold cursor-pointer">Записи ({analytics.expenseOperations.length})</summary>
          {analytics.expenseOperations.map((row, index) => (
            <div key={`${row.id}-${index}`} className="flex justify-between gap-2 py-2 border-b border-border/40 text-xs">
              <div className="min-w-0"><strong className="block break-words">{row.service || "Расход"}</strong><small className="text-muted-foreground">{toDisplayDate(row.date)} · {row.cashDrawerExpense ? "Из кассы" : row.payment || "Не указано"}{row.note ? ` · ${row.note}` : ""}</small></div>
              <strong className="whitespace-nowrap">-{formatIncome(getExpenseOperationAmount(row))}</strong>
            </div>
          ))}
        </details>
      ) : <p className="text-xs text-muted-foreground">Расходов нет в журнале. Добавьте фактические расходы через «Визиты и оплаты» → «Добавить операцию».</p>}
    </article>
  ) : null;

  const operationPaymentsPanel = canViewSalonStats && analytics.operationPaymentsTotal > 0 ? (
    <article className="flex flex-col gap-3 p-4 rounded-xl border border-border bg-card">
      <div className="flex justify-between items-center gap-2">
        <div>
          <h3 className="text-foreground text-sm font-bold">Оплаты операций</h3>
          <p className="text-xs text-muted-foreground">Сертификаты и прочие поступления.</p>
        </div>
        <strong className="text-foreground text-base font-bold">{formatIncome(analytics.operationPaymentsTotal)}</strong>
      </div>
      {operationPaymentRows.map((item) => <PaymentRow key={item.key} item={item} total={analytics.operationPaymentsTotal} value={formatIncome(item.value)} />)}
    </article>
  ) : null;

  if (isMobile) {
    return (
      <section className="statistics-page statistics-page-mobile nuar-statistics flex flex-col h-full w-full min-h-0 overflow-hidden bg-background text-foreground">
        <MobileHeaderContent title="Статистика" action={exportButton} />

        <div className="statistics-mobile-scroll flex-1 min-h-0 overflow-y-auto px-4 space-y-4 select-none pr-1 scrollbar-thin">
          <StatisticsFilters
            canViewSalonStats={canViewSalonStats}
            currency={currency}
            employees={visibleEmployees}
            endDate={endDate}
            master={master}
            mobile={true}
            startDate={startDate}
            onCurrencyChange={setCurrency}
            onEndDateChange={setEndDate}
            onMasterChange={setMaster}
            onStartDateChange={setStartDate}
            onApplyCurrentMonthRange={applyCurrentMonthRange}
            onApplyPreviousMonthRange={applyPreviousMonthRange}
      onApplyFullMonthRange={applyFullMonthRange}
          />

          {incomeCard}

          <div className="statistics-mobile-kpi-grid grid grid-cols-2 gap-2 mt-1">
            {kpiStats.map((item) => (
              <article className="statistics-mobile-kpi-card flex flex-col p-3 rounded-xl border border-border bg-card shadow-sm" key={item.label}>
                <span className="text-[10px] text-muted-foreground uppercase tracking-wider font-semibold">{item.label}</span>
                <strong className="text-foreground text-base font-bold mt-1">{item.value}</strong>
                {item.helper && <small className="text-[9px] text-muted-foreground mt-0.5 truncate">{item.helper}</small>}
              </article>
            ))}
          </div>

          {analytics.acquisitionReport && <AcquisitionReport report={analytics.acquisitionReport} formatIncome={formatIncome} master={master} />}

          <section className="flex flex-col gap-2">
            <div className="flex justify-between items-center text-xs">
              <h3 className="font-semibold text-muted-foreground">График дохода</h3>
              {chartChangeLabel ? (
                <span className={`font-semibold ${getTrendClass(periodChangePercent)}`}>
                  {chartChangeLabel}
                </span>
              ) : null}
            </div>
            <RevenueChart chartData={chartData} formatIncome={formatIncome} />
          </section>

          <section className="flex flex-col gap-2">
            <div className="flex justify-between items-center text-xs">
              <h3 className="font-semibold text-muted-foreground">Требует внимания</h3>
              <span className="flex items-center justify-center min-w-[20px] h-5 rounded-full bg-muted text-[10px] font-bold text-foreground">{attentionItems.length}</span>
            </div>
            {attentionPanel}
          </section>

          <section className="flex flex-col gap-2">
            <div className="flex justify-between items-center text-xs">
              <h3 className="font-semibold text-muted-foreground">Оплаты</h3>
              <span className="font-semibold text-foreground">
                {formatIncome(analytics.visitPaymentTotal)}
              </span>
            </div>
            <p className="text-[10px] text-muted-foreground -mt-1">
              Только оплаты за визиты. Продажи пакетов считаются отдельно. Смешанные оплаты делятся на наличные и карту.
            </p>
            {paymentsPanel}
          </section>

          {canViewSalonStats ? (
            <section className="flex flex-col gap-2">
              <div className="flex justify-between items-center text-xs">
                <h3 className="font-semibold text-muted-foreground">Продажи пакетов</h3>
                <span className="font-semibold text-foreground">
                  {formatIncome(analytics.packageSalesTotal)}
                </span>
              </div>
              <p className="text-[10px] text-muted-foreground -mt-1">
                Способы оплаты новых пакетов. Эти суммы не входят в оплату визитов.
              </p>
              <article className="flex flex-col gap-4 p-5 rounded-xl border border-border bg-card">
                <div className="flex flex-col gap-3.5">
                  {packagePaymentRows.length > 0 ? (
                    packagePaymentRows.map((item) => (
                        <PaymentRow
                          item={item}
                          key={`package-${item.label}`}
                          total={analytics.packageSalesTotal}
                          value={formatIncome(item.value)}
                        />
                      ))
                  ) : (
                    <p className="statistics-empty-note m-0 text-xs text-muted-foreground">
                      Продаж пакетов за выбранный период нет.
                    </p>
                  )}
                </div>
              </article>
            </section>
          ) : null}

          {operationPaymentsPanel}
          {expensesPanel}

          <section className="flex flex-col gap-2 pb-6">
            <div className="flex justify-between items-center text-xs">
              <h3 className="font-semibold text-muted-foreground inline-flex items-center gap-1.5">
                Подробная аналитика
                <HintIcon>
                  Разбивка дохода, пакеты, сертификаты и возвратность
                </HintIcon>
              </h3>
            </div>
            {financialDetailsGrid}
          </section>
        </div>
      </section>
    );
  }

  return (
    <section className="statistics-page flex flex-col h-full w-full min-h-0 overflow-y-auto p-4 md:p-6 space-y-6 select-none scrollbar-thin scrollbar-thumb-accent scrollbar-track-transparent">
      <PageHeader
        className="statistics-hero-header w-full"
        description="Финансы, визиты и сигналы по клиентам"
        headerActions={exportButton}
        title="Статистика"
      />

      <div className="statistics-desktop-filters">{filtersPanel}</div>

      {incomeCard}
      {analytics.acquisitionReport && <AcquisitionReport report={analytics.acquisitionReport} formatIncome={formatIncome} master={master} />}

      <article className="flex flex-col gap-4 p-5 rounded-xl border border-border bg-card">
        <div className="flex flex-col">
          <h3 className="text-foreground text-sm font-bold">Сегодня</h3>
          <p className="text-xs text-muted-foreground mt-0.5">{toDisplayDate(getTodayInput())}</p>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <StatisticsCard
            item={{
              color: "var(--color-kpi-visits)",
              helper: `${todaySnapshot.completedVisits} завершено`,
              icon: "calendarRange",
              label: "Визиты",
              value: todaySnapshot.scheduledVisits,
            }}
          />
          <StatisticsCard
            item={{
              color: "var(--color-kpi-average-check)",
              icon: "banknote",
              label: "Поступления",
              value: formatIncome(todaySnapshot.received),
            }}
          />
          <StatisticsCard
            item={{
              color: "var(--color-kpi-debts)",
              helper:
                todaySnapshot.debtVisits > 0
                  ? `${todaySnapshot.debtVisits} записей`
                  : "нет долгов",
              icon: "walletCards",
              label: "Долги",
              value: formatIncome(todaySnapshot.debtAmount),
            }}
          />
          <StatisticsCard
            item={{
              color: "var(--color-kpi-clients)",
              helper: "следующие 3 часа",
              icon: "clock",
              label: "Ближайшие",
              value: todaySnapshot.upcomingVisits.length,
            }}
          />
        </div>
        {todaySnapshot.upcomingVisits.length > 0 && (
          <ul className="flex flex-col gap-1.5 border-t border-border/40 pt-3 mt-1 list-none">
            {todaySnapshot.todayVisits.map((entry) => (
              <li key={entry.id ?? `${entry.time}-${entry.client}`} className="flex items-center gap-3 text-xs">
                <strong className="text-foreground font-bold min-w-10">{entry.time}</strong>
                <span className="text-foreground truncate max-w-xs">{entry.client || "Без клиента"}</span>
                <small className="text-muted-foreground truncate">{entry.service || "Визит"}</small>
              </li>
            ))}
          </ul>
        )}
      </article>

      <section className="flex flex-col gap-2">
        <h3 className="text-foreground text-sm font-bold">Требует внимания</h3>
        {attentionPanel}
      </section>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {kpiStats.map((item) => (
          <StatisticsCard item={item} key={item.label} />
        ))}
      </div>

      <article className="flex flex-col gap-4 p-5 rounded-xl border border-border bg-card">
        <div className="flex justify-between items-center">
          <div className="flex flex-col">
            <h3 className="text-foreground text-sm font-bold">Оплаты</h3>
            <p className="text-xs text-muted-foreground mt-0.5">
              Только оплаты за визиты. Продажи пакетов считаются отдельно. Смешанные оплаты делятся на наличные и карту.
            </p>
          </div>
          <strong className="text-foreground text-lg font-bold">{formatIncome(analytics.visitPaymentTotal)}</strong>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4">
          {visitPaymentRows.map((item) => (
            <PaymentRow
              item={item}
              key={item.label}
              total={analytics.visitPaymentTotal}
              value={formatIncome(item.value)}
            />
          ))}
        </div>
      </article>

      {canViewSalonStats ? (
        <article className="flex flex-col gap-4 p-5 rounded-xl border border-border bg-card">
          <div className="flex justify-between items-center">
            <div className="flex flex-col">
              <h3 className="text-foreground text-sm font-bold">Продажи пакетов</h3>
              <p className="text-xs text-muted-foreground mt-0.5">
                Оплата новых пакетов по способам оплаты. В общий чек визитов не входит.
              </p>
            </div>
            <strong className="text-foreground text-lg font-bold">{formatIncome(analytics.packageSalesTotal)}</strong>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4">
            {packagePaymentRows.length > 0 ? (
              packagePaymentRows.map((item) => (
                  <PaymentRow
                    item={item}
                    key={`package-${item.label}`}
                    total={analytics.packageSalesTotal}
                    value={formatIncome(item.value)}
                  />
                ))
            ) : (
              <p className="statistics-empty-note m-0 text-xs text-muted-foreground">
                Продаж пакетов за выбранный период нет.
              </p>
            )}
          </div>
        </article>
      ) : null}

      {operationPaymentsPanel}
      {expensesPanel}

      {detailsPanel}
    </section>
  );
}

function StatisticsCard({item}) {
  return (
    <article className="flex gap-3.5 p-4 rounded-xl border border-border bg-card select-none">
      <div
        className="flex items-center justify-center w-9 h-9 rounded-lg"
        style={{
          backgroundColor: `color-mix(in srgb, ${item.color} 15%, transparent)`,
          color: item.color,
        }}>
        <AppIcon name={item.icon} size="sm" />
      </div>
      <div className="flex flex-col gap-0.5 min-w-0">
        <span className="text-[10px] text-muted-foreground uppercase font-bold tracking-wider">{item.label}</span>
        <strong className="text-foreground text-base font-bold truncate mt-0.5">{item.value}</strong>
        {item.helper && <small className="text-[10px] text-muted-foreground truncate">{item.helper}</small>}
      </div>
    </article>
  );
}

function PaymentRow({item, total, value}) {
  const percent = Math.round((item.value / Math.max(total, 1)) * 100);

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between text-xs">
        <div className="flex items-center gap-2">
          <i className="w-2.5 h-2.5 rounded-full" style={{backgroundColor: item.color}} />
          <span className="text-foreground font-semibold">{item.label}</span>
        </div>
        <strong className="text-foreground font-bold">{value}</strong>
      </div>
      <div className="w-full h-1.5 rounded-full bg-muted/30 overflow-hidden">
        <b className="block h-full rounded-full transition-all" style={{backgroundColor: item.color, width: `${Math.min(percent, 100)}%`}} />
      </div>
      <small className="text-[10px] text-muted-foreground">
        {item.recordsCount} записей · {percent}%
      </small>
    </div>
  );
}

function RevenueTooltip({active, payload, formatIncome}) {
  if (!active || !payload?.length) {
    return null;
  }

  const item = payload[0].payload;

  return (
    <div className="p-3 border border-border rounded-lg bg-card shadow-lg flex flex-col gap-1 text-xs">
      <strong className="text-foreground font-bold">{item.tooltipDate}</strong>
      <span className="text-accent font-extrabold text-sm">{formatIncome(item.income)}</span>
      <small className="text-muted-foreground">{item.visitsCount} визитов</small>
    </div>
  );
}

const groupChartDates = (dates) => {
  const validDates = (Array.isArray(dates) ? dates : [])
    .map((item) => ({
      ...item,
      dateLabel: formatChartDate(item?.date),
    }))
    .filter((item) => item.date && item.dateLabel);

  if (validDates.length <= 31) {
    return validDates.map((item) => ({
      key: item.date,
      label: item.dateLabel,
      tooltipDate: item.dateLabel,
      income: toSafeFinanceNumber(item.income),
      visitsCount: toSafeFinanceNumber(item.visitsCount),
    }));
  }

  const groups = [];

  for (let index = 0; index < validDates.length; index += 7) {
    const chunk = validDates.slice(index, index + 7);
    const firstDate = chunk[0];
    const lastDate = chunk.at(-1);

    groups.push({
      key: `${firstDate.date}-${lastDate.date}`,
      label: `${firstDate.dateLabel}–${lastDate.dateLabel}`,
      tooltipDate: `${firstDate.dateLabel} — ${lastDate.dateLabel}`,
      income: chunk.reduce((sum, item) => sum + toSafeFinanceNumber(item.income), 0),
      visitsCount: chunk.reduce(
        (sum, item) => sum + toSafeFinanceNumber(item.visitsCount),
        0,
      ),
    });
  }

  return groups;
};

export default StatisticsPage;
