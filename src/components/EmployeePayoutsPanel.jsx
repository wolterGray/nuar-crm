import {useCallback, useEffect, useMemo, useRef, useState} from "react";
import {
  cancelEmployeePayout,
  createEmployeePayout,
  deleteEmployeePayout,
  deleteEmployeePayouts,
  fetchEmployeeEarningsDetail,
  fetchEmployeeEarningsSummary,
  fetchEmployeePayout,
  fetchEmployeePayouts,
} from "../api/employeePayouts.js";
import {formatMoney} from "../utils/formatters.jsx";
import ConfirmDialog from "./ConfirmDialog.jsx";
import {Button, EmptyState} from "./ui/index.js";

const toMoneyNumber = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
};

const toInputDate = (date) => [
  String(date.getFullYear()).padStart(4, "0"),
  String(date.getMonth() + 1).padStart(2, "0"),
  String(date.getDate()).padStart(2, "0"),
].join("-");

const startOfWeek = (date) => {
  const copy = new Date(date);
  const day = copy.getDay() || 7;
  copy.setDate(copy.getDate() - day + 1);
  copy.setHours(0, 0, 0, 0);
  return copy;
};

const getPeriodRange = (mode, customRange) => {
  const today = new Date();
  if (mode === "all") return {endDate: "", startDate: ""};
  if (mode === "custom") return customRange;

  if (mode === "thisWeek") {
    const start = startOfWeek(today);
    const end = new Date(start);
    end.setDate(start.getDate() + 6);
    return {endDate: toInputDate(end), startDate: toInputDate(start)};
  }

  if (mode === "previousWeek") {
    const end = startOfWeek(today);
    end.setDate(end.getDate() - 1);
    const start = new Date(end);
    start.setDate(end.getDate() - 6);
    return {endDate: toInputDate(end), startDate: toInputDate(start)};
  }

  const start = new Date(today.getFullYear(), today.getMonth(), 1);
  const end = new Date(today.getFullYear(), today.getMonth() + 1, 0);
  return {endDate: toInputDate(end), startDate: toInputDate(start)};
};

const formatDateTime = (earning) => {
  if (earning?.clientPackage) {
    const payload =
      earning.clientPackage.payload && typeof earning.clientPackage.payload === "object"
        ? earning.clientPackage.payload
        : {};
    return earning.clientPackage.purchaseDate || payload.purchaseDate || "";
  }

  const visit = earning?.visit ?? {};
  const payload = visit.payload && typeof visit.payload === "object" ? visit.payload : visit;
  const date = payload.date || (visit.scheduledAt ? toInputDate(new Date(visit.scheduledAt)) : "");
  const time = payload.time || "";
  return [date, time].filter(Boolean).join(" ");
};

const getVisitLabel = (earning) => {
  if (earning?.clientPackage) {
    const packageItem = earning.clientPackage;
    const payload = packageItem.payload && typeof packageItem.payload === "object" ? packageItem.payload : {};
    const packagePrice = packageItem.price ?? payload.price ?? earning.actualPrice;
    const packageName = packageItem.packageName || payload.packageName || packageItem.package?.name || "Пакет";
    return {
      client: packageItem.clientName || payload.client || packageItem.client?.name || "Клиент",
      service: `Продажа пакета: ${packageName} · ${formatMoney(packagePrice)}`,
    };
  }

  const visit = earning?.visit ?? {};
  const payload = visit.payload && typeof visit.payload === "object" ? visit.payload : visit;
  return {
    client: payload.client || visit.client?.name || "Клиент",
    service: payload.service || visit.service?.name || "Услуга",
  };
};

function PeriodFilters({customRange, mode, onCustomRange, onMode}) {
  const filters = [
    ["thisWeek", "Эта неделя"],
    ["previousWeek", "Прошлая"],
    ["thisMonth", "Этот месяц"],
    ["all", "Всё время"],
    ["custom", "Период"],
  ];

  return (
    <div className="employee-payout-period-controls">
      {filters.map(([key, label]) => (
        <button
          className={`employee-payout-period-tab ${mode === key ? "is-active" : ""}`}
          key={key}
          type="button"
          onClick={() => onMode(key)}>
          {label}
        </button>
      ))}
      {mode === "custom" ? (
        <div className="employee-payout-period-dates">
          <input
            className="employee-payout-date-input"
            type="date"
            value={customRange.startDate}
            onChange={(event) => onCustomRange({...customRange, startDate: event.target.value})}
          />
          <input
            className="employee-payout-date-input"
            type="date"
            value={customRange.endDate}
            onChange={(event) => onCustomRange({...customRange, endDate: event.target.value})}
          />
        </div>
      ) : null}
    </div>
  );
}

function PayoutValueSkeleton({className = ""}) {
  return (
    <span
      aria-hidden="true"
      className={`employee-payout-value-skeleton ${className}`.trim()}
    />
  );
}

function EmployeeSummaryCard({loading = false, row, selected, onOpen}) {
  return (
    <button
      className={`employee-payout-summary-row ${selected ? "is-selected" : ""} ${
        loading ? "is-loading" : ""
      }`}
      aria-busy={loading}
      type="button"
      onClick={onOpen}>
      <div className="employee-payout-summary-person">
        <div className="employee-avatar-tile">{row.employeeName.slice(0, 1)}</div>
        <div>
          <h3>{row.employeeName}</h3>
          <span>
            {loading ? <PayoutValueSkeleton className="is-count" /> : row.compensationMode === "owner" ? "Владелец · история" : `${row.unpaidCount} к выплате`}
          </span>
        </div>
      </div>
      <div className="employee-payout-summary-meta">
        <span>
          Заработано{" "}
          <b>{loading ? <PayoutValueSkeleton /> : formatMoney(row.earned)}</b>
        </span>
        <span>
          Выплачено{" "}
          <b>{loading ? <PayoutValueSkeleton /> : formatMoney(row.paid)}</b>
        </span>
        <span>
          Не выплачено{" "}
          <b>
            {loading ? (
              <PayoutValueSkeleton />
            ) : (
              `${formatMoney(row.unpaid)} · ${row.unpaidCount}`
            )}
          </b>
        </span>
      </div>
      <div className="employee-payout-summary-due">
        <span>{row.compensationMode === "owner" ? "К сверке" : "К выплате"}</span>
        <strong>
          {loading ? <PayoutValueSkeleton className="is-total" /> : formatMoney(row.unpaid)}
        </strong>
      </div>
    </button>
  );
}

function EarningRow({earning, checked, disabled = false, onPayOne, onToggle}) {
  const {client, service} = getVisitLabel(earning);
  const paid = Boolean(earning.payoutId);
  const selectable = !paid && !disabled;
  const toggle = () => {
    if (selectable) onToggle(earning.id, !checked);
  };
  const handleKeyDown = (event) => {
    if (!selectable || (event.key !== "Enter" && event.key !== " ")) return;
    event.preventDefault();
    toggle();
  };

  return (
    <article
      aria-checked={!paid ? checked : undefined}
      className={`employee-earning-row ${paid ? "is-paid" : ""} ${selectable ? "is-selectable" : ""} ${checked ? "is-selected" : ""}`}
      role={!paid ? "checkbox" : undefined}
      tabIndex={selectable ? 0 : undefined}
      onClick={toggle}
      onKeyDown={handleKeyDown}>
      <div className="employee-earning-content">
        <strong className="employee-earning-date">{formatDateTime(earning)}</strong>
        <span className="employee-earning-service">{service}</span>
        <span className="employee-earning-client">{client}</span>
        <span className="employee-earning-paid"><small>Клиент</small><b>{formatMoney(earning.actualPrice)}</b></span>
        <span className="employee-earning-commission"><small>Комиссия</small><b>{toMoneyNumber(earning.commissionPercent)}%</b></span>
        <strong className="employee-earning-amount">{formatMoney(earning.amount)}</strong>
        <span className={`payroll-status ${paid ? "is-paid" : "is-open"}`}>
          {paid ? "Выплачено" : "Не выплачено"}
        </span>
        {paid ? (
          <small className="employee-earning-action">
            Выплата {earning.payout?.paidAt ? new Date(earning.payout.paidAt).toLocaleDateString("ru-RU") : ""}
          </small>
        ) : (
          <Button
            className="employee-earning-pay-button"
            disabled={disabled}
            size="sm"
            type="button"
            variant="primary"
            onClick={(event) => {
              event.stopPropagation();
              onPayOne(earning.id);
            }}>
            Выплатить
          </Button>
        )}
      </div>
    </article>
  );
}

function EarningRowSkeleton() {
  return (
    <article className="employee-earning-row employee-earning-row-skeleton" aria-hidden="true">
      <div className="employee-earning-content">
        <PayoutValueSkeleton className="is-earning-date" />
        <PayoutValueSkeleton className="is-earning-service" />
        <PayoutValueSkeleton className="is-earning-client" />
        <PayoutValueSkeleton className="is-earning-small" />
        <PayoutValueSkeleton className="is-earning-small" />
        <PayoutValueSkeleton className="is-earning-amount" />
        <PayoutValueSkeleton className="is-earning-status" />
        <PayoutValueSkeleton className="is-earning-action" />
      </div>
    </article>
  );
}

function FinancialQualityWarning({report, onOpenPayments}) {
  const issues = Array.isArray(report?.issues) ? report.issues : [];
  if (issues.length === 0) return null;

  return (
    <section className="employee-payout-quality-warning" aria-label="Проверка денег">
      <div>
        <span>Проверка денег</span>
        <strong>{report.criticalCount || issues.length} ошибок перед выплатой</strong>
        <small>
          Исправьте финансы до выплат сотрудникам, чтобы не оплатить неполные начисления.
        </small>
      </div>
      <ul>
        {issues.slice(0, 2).map((issue) => (
          <li key={issue.id}>
            <b>{issue.title}</b>
            <span>{issue.message}</span>
          </li>
        ))}
      </ul>
      <Button
        size="sm"
        type="button"
        variant="secondary"
        onClick={onOpenPayments}>
        Открыть проверку
      </Button>
    </section>
  );
}

function PayoutHistory({disabled = false, onCancel, onClear, onOpen, onRemove, payouts}) {
  return (
    <section className="employee-payout-history">
      <div className="employee-payout-history-head">
        <h3>История выплат</h3>
        {payouts.length > 0 ? (
          <button disabled={disabled} type="button" onClick={onClear}>
            Очистить
          </button>
        ) : null}
      </div>
      {payouts.length === 0 ? (
        <EmptyState className="employee-payout-empty" description="История появится после первой выплаты." icon="wallet" title="Выплат пока нет" />
      ) : (
        payouts.slice(0, 12).map((payout) => (
          <article className="employee-payout-history-card" key={payout.id}>
            <button className="employee-payout-history-open" type="button" onClick={() => onOpen(payout.id)}>
              <strong>{payout.paidAt ? new Date(payout.paidAt).toLocaleDateString("ru-RU") : "Дата не указана"}</strong>
              <small>
                {payout.employee?.name || payout.employeeName || "Сотрудник"} · {payout.earnings?.length ?? 0} начислений
              </small>
              <span className={`employee-payout-history-status is-${String(payout.status || "").toLowerCase()}`}>
                {payout.status}
              </span>
              <b>{formatMoney(payout.amount)}</b>
            </button>
            <div className="employee-payout-history-actions">
              {payout.status !== "CANCELLED" ? (
                <button disabled={disabled} type="button" onClick={() => onCancel(payout)}>
                  Отменить
                </button>
              ) : null}
              <button disabled={disabled} type="button" onClick={() => onRemove(payout)}>
                Удалить
              </button>
            </div>
          </article>
        ))
      )}
    </section>
  );
}

function PayoutDetail({payout, onClose}) {
  if (!payout) {
    return null;
  }

  return (
    <div className="employee-payout-modal-backdrop" onClick={onClose}>
      <section className="employee-payout-modal" onClick={(event) => event.stopPropagation()}>
        <div className="employee-payout-modal-head">
          <div>
            <h3>{payout.employee?.name || "Выплата"}</h3>
            <p>
              {payout.paidAt ? new Date(payout.paidAt).toLocaleString("ru-RU") : ""} · {formatMoney(payout.amount)}
            </p>
          </div>
          <Button size="sm" type="button" variant="secondary" onClick={onClose}>Закрыть</Button>
        </div>
        <div className="employee-payout-modal-list">
          {(payout.earnings ?? []).map((earning) => {
            const {client, service} = getVisitLabel(earning);
            return (
              <article className="employee-payout-modal-row" key={earning.id}>
                <strong>{formatDateTime(earning)} · {service}</strong>
                <p>{client}</p>
                <small>
                  Клиент {formatMoney(earning.actualPrice)} · {toMoneyNumber(earning.commissionPercent)}% · сотруднику {formatMoney(earning.amount)}
                </small>
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}

function EmployeePayoutsPanel({financialQualityReport, pushNotification, onOpenPayments}) {
  const [mode, setMode] = useState("thisWeek");
  const [customRange, setCustomRange] = useState({endDate: "", startDate: ""});
  const [earningStatus, setEarningStatus] = useState("unpaid");
  const [summary, setSummary] = useState([]);
  const [selectedEmployeeId, setSelectedEmployeeId] = useState("");
  const [detail, setDetail] = useState(null);
  const [payouts, setPayouts] = useState([]);
  const [payoutDetail, setPayoutDetail] = useState(null);
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [historyConfirm, setHistoryConfirm] = useState(null);
  const [payoutConfirm, setPayoutConfirm] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const detailRequestId = useRef(0);

  const period = useMemo(() => getPeriodRange(mode, customRange), [customRange, mode]);
  const selectedEarnings = useMemo(
    () => (detail?.earnings ?? []).filter((earning) => selectedIds.has(earning.id) && !earning.payoutId),
    [detail, selectedIds],
  );
  const selectedTotal = selectedEarnings.reduce((sum, earning) => sum + toMoneyNumber(earning.amount), 0);
  const unpaidEarnings = (detail?.earnings ?? []).filter((earning) => !earning.payoutId);
  const paidEarnings = (detail?.earnings ?? []).filter((earning) => earning.payoutId);
  const ownerCompensation = detail?.compensationMode === "owner";
  const visibleEarnings = earningStatus === "paid" ? paidEarnings : unpaidEarnings;
  const payoutConfirmEarnings = payoutConfirm?.earnings ?? [];
  const payoutConfirmTotal = payoutConfirmEarnings.reduce((sum, earning) => sum + toMoneyNumber(earning.amount), 0);
  const selectedEmployeePayouts = payouts.filter((payout) => {
    const payoutEmployeeId = payout.employeeId ?? payout.employee?.id;
    return !selectedEmployeeId || !payoutEmployeeId || String(payoutEmployeeId) === String(selectedEmployeeId);
  });
  const visibleEmployeePayouts = selectedEmployeePayouts;

  const loadSummary = useCallback(async () => {
    setLoading(true);
    try {
      const [summaryResponse, payoutsResponse] = await Promise.all([
        fetchEmployeeEarningsSummary(period),
        fetchEmployeePayouts(),
      ]);
      const rows = Array.isArray(summaryResponse?.data?.rows) ? summaryResponse.data.rows : [];
      setSummary(rows);
      setPayouts(Array.isArray(payoutsResponse?.data) ? payoutsResponse.data : []);
      setSelectedEmployeeId((current) => {
        if (rows.some((row) => String(row.employeeId) === String(current))) {
          return current;
        }

        return rows[0]?.employeeId || "";
      });
    } catch (error) {
      pushNotification?.({
        title: "Расчёты не загружены",
        message: error?.message || "Backend не вернул расчёты",
        persist: false,
      });
    } finally {
      setLoading(false);
    }
  }, [period, pushNotification]);

  const loadEmployeeDetail = useCallback(
    async (employeeId) => {
      if (!employeeId) {
        setDetail(null);
        setDetailLoading(false);
        return;
      }

      const requestId = detailRequestId.current + 1;
      detailRequestId.current = requestId;
      setDetailLoading(true);

      try {
        const response = await fetchEmployeeEarningsDetail(employeeId, period);

        if (detailRequestId.current === requestId) {
          setDetail(response?.data ?? null);
          setDetailLoading(false);
        }
      } catch (error) {
        if (detailRequestId.current === requestId) {
          setDetail(null);
          setDetailLoading(false);
          pushNotification?.({
            title: "Начисления не загружены",
            message: error?.message,
            persist: false,
          });
        }
      }
    },
    [period, pushNotification],
  );

  const reloadSelectedEmployee = useCallback(async () => {
    await loadSummary();

    if (selectedEmployeeId) {
      await loadEmployeeDetail(selectedEmployeeId);
    }
  }, [loadEmployeeDetail, loadSummary, selectedEmployeeId]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      loadSummary();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadSummary]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      loadEmployeeDetail(selectedEmployeeId);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadEmployeeDetail, selectedEmployeeId]);

  const openEmployee = async (employeeId) => {
    setSelectedEmployeeId(employeeId);
    setSelectedIds(new Set());
    setPayoutConfirm(null);
    setEarningStatus("unpaid");
  };

  const paySelected = async (confirmation) => {
    if (!confirmation?.employeeId || confirmation.earnings.length === 0) return;
    setSaving(true);
    try {
      const response = await createEmployeePayout({
        employeeId: confirmation.employeeId,
        earnings: confirmation.earnings.map(({id, updatedAt}) => ({id, updatedAt})),
      });
      pushNotification?.({
        title: "Выплата сохранена",
        message: formatMoney(response?.data?.amount ?? 0),
      });
      setSelectedIds(new Set());
      setPayoutConfirm(null);
      await reloadSelectedEmployee();
    } catch (error) {
      pushNotification?.({title: "Выплата не сохранена", message: error?.message, persist: false});
    } finally {
      setSaving(false);
    }
  };

  const requestPayout = (earningIds) => {
    if (earningIds.length === 0 || saving || ownerCompensation) return;
    const selected = new Set(earningIds);
    const earnings = unpaidEarnings.filter((earning) => selected.has(earning.id));
    if (earnings.length !== selected.size) return;
    setPayoutConfirm({employeeId: selectedEmployeeId, employeeName: detail?.employee?.name, earnings});
  };

  const openPayout = async (id) => {
    try {
      const response = await fetchEmployeePayout(id);
      setPayoutDetail(response?.data ?? null);
    } catch (error) {
      pushNotification?.({title: "Выплата не открыта", message: error?.message, persist: false});
    }
  };

  const cancelPayout = async (payout) => {
    if (!payout?.id) return;
    setSaving(true);
    try {
      await cancelEmployeePayout(payout.id, {}, payout.updatedAt);
      pushNotification?.({title: "Выплата отменена", message: "Начисления снова доступны к выплате"});
      await reloadSelectedEmployee();
    } catch (error) {
      pushNotification?.({title: "Выплата не отменена", message: error?.message, persist: false});
    } finally {
      setSaving(false);
    }
  };

  const clearPayoutHistory = async (payoutsToDelete) => {
    if (payoutsToDelete.length === 0) return;
    setSaving(true);
    try {
      await deleteEmployeePayouts(payoutsToDelete);
      setPayoutDetail(null);
      setHistoryConfirm(null);
      pushNotification?.({title: "История очищена", message: "Записи выплат удалены из базы"});
      await reloadSelectedEmployee();
    } catch (error) {
      pushNotification?.({title: "История не очищена", message: error?.message, persist: false});
    } finally {
      setSaving(false);
    }
  };

  const deletePayoutFromHistory = async (payout) => {
    if (!payout?.id) return;
    setSaving(true);
    try {
      await deleteEmployeePayout(payout.id, payout.updatedAt);
      setPayoutDetail((current) => (String(current?.id) === String(payout.id) ? null : current));
      setHistoryConfirm(null);
      pushNotification?.({title: "Выплата удалена", message: "Запись удалена из базы"});
      await reloadSelectedEmployee();
    } catch (error) {
      pushNotification?.({title: "Выплата не удалена", message: error?.message, persist: false});
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="employee-payouts-panel">
      <div className="employee-payouts-header">
        <div>
          <h2>Расчёты</h2>
          <p>К выплате не обнуляется фильтрами: старые неоплаченные начисления остаются долгом.</p>
        </div>
        <div className="employee-payout-period-row">
          <PeriodFilters
            customRange={customRange}
            mode={mode}
            onCustomRange={setCustomRange}
            onMode={setMode}
          />
          <span
            className={`employee-payouts-loading ${
              loading || detailLoading ? "is-visible" : ""
            }`}
            aria-label={
              loading || detailLoading ? "Обновляем расчёты" : undefined
            }
            aria-live="polite"
          />
        </div>
      </div>

      <FinancialQualityWarning
        report={financialQualityReport}
        onOpenPayments={onOpenPayments}
      />

      <section
        className={`employee-payout-summary-list ${loading ? "is-loading" : ""}`}
        aria-busy={loading}>
        {summary.map((row) => (
          <EmployeeSummaryCard
            key={row.employeeId}
            loading={loading}
            row={row}
            selected={String(row.employeeId) === String(selectedEmployeeId)}
            onOpen={() => openEmployee(row.employeeId)}
          />
        ))}
      </section>

      {detail ? (
        <section
          className={`employee-payout-detail-layout ${
            detailLoading ? "is-loading" : ""
          }`}
          aria-busy={detailLoading}>
          <div className="employee-payout-detail-main">
            <div className="employee-payout-detail-card">
              <div className="employee-payout-detail-head">
                <div>
                  <h3>
                    {detailLoading ? (
                      <PayoutValueSkeleton className="is-title" />
                    ) : (
                      detail.employee?.name
                    )}
                  </h3>
                  <small>
                    {detailLoading ? (
                      <PayoutValueSkeleton className="is-detail" />
                    ) : (
                      `${ownerCompensation ? "Исторические начисления к сверке" : "К выплате"} ${formatMoney(detail.totals?.unpaid)} · ${
                        detail.totals?.unpaidCount ?? 0
                      } неоплаченных`
                    )}
                  </small>
                </div>
                <div className="employee-payout-status-tabs" role="tablist" aria-label="Статус начислений">
                  <button
                    className={earningStatus === "unpaid" ? "is-active" : ""}
                    type="button"
                    role="tab"
                    aria-selected={earningStatus === "unpaid"}
                    onClick={() => {
                      setEarningStatus("unpaid");
                      setSelectedIds(new Set());
                    }}>
                    Не выплачено{" "}
                    <b>
                      {detailLoading ? (
                        <PayoutValueSkeleton className="is-tab-count" />
                      ) : (
                        unpaidEarnings.length
                      )}
                    </b>
                  </button>
                  <button
                    className={earningStatus === "paid" ? "is-active" : ""}
                    type="button"
                    role="tab"
                    aria-selected={earningStatus === "paid"}
                    onClick={() => {
                      setEarningStatus("paid");
                      setSelectedIds(new Set());
                    }}>
                    Выплачено{" "}
                    <b>
                      {detailLoading ? (
                        <PayoutValueSkeleton className="is-tab-count" />
                      ) : (
                        paidEarnings.length
                      )}
                    </b>
                  </button>
                </div>
              </div>
              {ownerCompensation ? (
                <p>Владелец не получает зарплатные выплаты. Исторические начисления сохранены для сверки.</p>
              ) : earningStatus === "unpaid" ? (
                <div className="employee-payout-detail-actions">
                  <Button
                    size="sm"
                    type="button"
                    variant="secondary"
                    disabled={saving || unpaidEarnings.length === 0}
                    onClick={() => setSelectedIds(new Set(unpaidEarnings.map((earning) => earning.id)))}>
                    Выбрать все
                  </Button>
                </div>
              ) : null}
            </div>

            {detailLoading ? (
              <div className="employee-earning-list is-loading" aria-busy="true">
                <div className="employee-earning-table-head" aria-hidden="true">
                  <span>Дата</span>
                  <span>Услуга</span>
                  <span>Клиент</span>
                  <span>Оплачено</span>
                  <span>Комиссия</span>
                  <span>Сотруднику</span>
                  <span>Статус</span>
                  <span />
                </div>
                {Array.from({length: 3}, (_, index) => (
                  <EarningRowSkeleton key={index} />
                ))}
              </div>
            ) : visibleEarnings.length === 0 ? (
              <EmptyState
                className="employee-payout-empty"
                description={earningStatus === "paid" ? "Здесь появятся уже выплаченные начисления." : "Начисления появятся после завершённых визитов."}
                icon="wallet"
                title={earningStatus === "paid" ? "Выплаченных пока нет" : "Начислений нет"}
              />
            ) : (
              <div className="employee-earning-list">
                <div className="employee-earning-table-head" aria-hidden="true">
                  <span>Дата</span>
                  <span>Услуга</span>
                  <span>Клиент</span>
                  <span>Оплачено</span>
                  <span>Комиссия</span>
                  <span>Сотруднику</span>
                  <span>Статус</span>
                  <span />
                </div>
                {visibleEarnings.map((earning) => (
                  <EarningRow
                    checked={selectedIds.has(earning.id)}
                    disabled={saving || ownerCompensation}
                    earning={earning}
                    key={earning.id}
                    onPayOne={(id) => requestPayout([id])}
                    onToggle={(id, checked) => {
                      setSelectedIds((current) => {
                        const next = new Set(current);
                        if (checked) next.add(id);
                        else next.delete(id);
                        return next;
                      });
                    }}
                  />
                ))}
              </div>
            )}
            {!ownerCompensation && earningStatus === "unpaid" && selectedIds.size > 0 ? (
              <div className="employee-payout-action-bar">
                <span>Выбрано: <b>{selectedIds.size}</b></span>
                <span>К выплате: <b>{formatMoney(selectedTotal)}</b></span>
                <Button
                  disabled={saving}
                  size="sm"
                  type="button"
                  variant="primary"
                  onClick={() => requestPayout([...selectedIds])}>
                  Выплатить {formatMoney(selectedTotal)}
                </Button>
              </div>
            ) : null}
            {earningStatus === "paid" ? (
              <PayoutHistory
                disabled={saving}
                payouts={visibleEmployeePayouts}
                onCancel={cancelPayout}
                onClear={() => setHistoryConfirm({payouts: visibleEmployeePayouts, type: "clear"})}
                onOpen={openPayout}
                onRemove={(payout) => setHistoryConfirm({payout, type: "remove"})}
              />
            ) : null}
          </div>
        </section>
      ) : (
        <EmptyState description="Завершите первый визит, чтобы увидеть задолженность по сотрудникам." icon="wallet" title="Расчётов пока нет" />
      )}

      <PayoutDetail payout={payoutDetail} onClose={() => setPayoutDetail(null)} />
      <ConfirmDialog
        open={Boolean(historyConfirm)}
        title={historyConfirm?.type === "clear" ? "Очистить историю выплат?" : "Удалить выплату из истории?"}
        message={
          historyConfirm?.type === "clear"
            ? "Все записи видимой истории будут удалены из базы. Если среди них есть активные выплаты, начисления вернутся в невыплаченные."
            : "Запись выплаты будет удалена из базы. Если выплата активная, начисления вернутся в невыплаченные."
        }
        confirmLabel={historyConfirm?.type === "clear" ? "Очистить" : "Удалить"}
        onCancel={() => setHistoryConfirm(null)}
        onConfirm={() => {
          if (historyConfirm?.type === "clear") {
            clearPayoutHistory(historyConfirm.payouts);
            return;
          }
          deletePayoutFromHistory(historyConfirm?.payout);
        }}
      />
      <ConfirmDialog
        open={Boolean(payoutConfirm)}
        title={`Выплатить ${payoutConfirm?.employeeName || "сотруднику"} ${formatMoney(payoutConfirmTotal)}?`}
        message={
          payoutConfirmEarnings.length > 0
            ? [
                `${payoutConfirmEarnings.length} начислений к выплате.`,
                ...payoutConfirmEarnings.slice(0, 3).map((earning) => {
                  const {client, service} = getVisitLabel(earning);
                  return `${service} · ${client} · ${formatMoney(earning.amount)}`;
                }),
                payoutConfirmEarnings.length > 3 ? `Ещё ${payoutConfirmEarnings.length - 3}` : "",
              ].filter(Boolean).join(" ")
            : "Начисления уже недоступны к выплате."
        }
        confirmLabel="Выплатить"
        onCancel={() => setPayoutConfirm(null)}
        onConfirm={() => paySelected(payoutConfirm)}
      />
    </section>
  );
}

export default EmployeePayoutsPanel;
