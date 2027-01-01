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
import {findClientById} from "../utils/clientLinks.js";
import ConfirmDialog from "./ConfirmDialog.jsx";
import {AppIcon, Button, Checkbox, EmptyState, Input} from "./ui/index.js";
import styles from "./EmployeePayoutsPanel.module.css";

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

const getVisitLabel = (earning, clientProfiles = []) => {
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
    client: (earning.settlementPending && payload.clientId ? findClientById(clientProfiles, payload.clientId)?.name : null) || payload.client || visit.client?.name || "Клиент",
    service: (payload.service || visit.service?.name || "Услуга") + (earning.settlementPending ? " · Оплата не закрыта" : ""),
  };
};

function PeriodFilters({customRange, mode, onCustomRange, onMode}) {
  const filters = [
    ["thisWeek", "Эта неделя"], ["previousWeek", "Прошлая"],
    ["thisMonth", "Этот месяц"], ["all", "Всё время"], ["custom", "Период"],
  ];
  return (
    <div className={styles.periodControls}>
      <div className={styles.periodTabs} role="group" aria-label="Период расчёта">
        {filters.map(([key, label]) => (
          <Button aria-pressed={mode === key} className={styles.periodTab} key={key} size="sm" variant="ghost" onClick={() => onMode(key)}>{label}</Button>
        ))}
      </div>
      {mode === "custom" ? (
        <div className={styles.periodDates}>
          <Input aria-label="Начало периода" type="date" value={customRange.startDate} onChange={(event) => onCustomRange({...customRange, startDate: event.target.value})} />
          <Input aria-label="Конец периода" type="date" value={customRange.endDate} onChange={(event) => onCustomRange({...customRange, endDate: event.target.value})} />
        </div>
      ) : null}
    </div>
  );
}

function PayoutValueSkeleton() {
  return <span aria-hidden="true" className={styles.skeleton} />;
}

function EmployeeSummaryCard({loading = false, row, selected, onOpen}) {
  const owner = row.compensationMode === "owner";
  return (
    <Button
      aria-busy={loading}
      aria-pressed={selected}
      className={`${styles.master} ${selected ? styles.masterSelected : ""}`}
      variant="ghost" onClick={onOpen}>
      <span className={styles.masterGrid}>
        <span className={styles.masterPerson}>
          <span className={styles.masterAvatar}>{row.employeeName.slice(0, 1)}</span>
          <span className={styles.masterIdentity}>
            <strong>{row.employeeName}</strong>
            <small>{loading ? <PayoutValueSkeleton /> : owner ? "Владелец · история" : `${row.unpaidCount} к выплате`}</small>
          </span>
        </span>
        <span className={styles.metric}>
          <small>Начислено за период</small>
          <b>{loading ? <PayoutValueSkeleton /> : formatMoney(row.earned)}</b>
        </span>
        <span className={styles.metric}>
          <small>Выплачено за период</small>
          <b>{loading ? <PayoutValueSkeleton /> : formatMoney(row.paid)}</b>
        </span>
        <span className={`${styles.metric} ${styles.dueMetric}`}>
          <small>{owner ? "К сверке" : "К выплате · всё время"}</small>
          <b>{loading ? <PayoutValueSkeleton /> : formatMoney(row.unpaid)}</b>
        </span>
      </span>
    </Button>
  );
}

export function EarningRow({earning, checked, clientProfiles = [], disabled = false, onToggle, paidView = false}) {
  const {client, service} = getVisitLabel(earning, clientProfiles);
  const paid = Boolean(earning.payoutId);
  const selectable = !paid && !disabled && !paidView;
  const date = formatDateTime(earning);
  const amount = formatMoney(earning.amount);
  const payDate = earning.payout?.paidAt ? new Date(earning.payout.paidAt).toLocaleDateString("ru-RU") : "—";
  return (
    <div
      className={`${styles.earningRow} ${paidView ? styles.paidRow : ""} ${selectable ? styles.selectable : ""} ${checked && selectable ? styles.selectedRow : ""}`}
      role="row"
      onClick={(event) => {
        if (selectable && !event.target.closest("input, button, label")) onToggle(earning.id, !checked);
      }}>
      {!paidView ? (
        <div className={styles.earningSelect} role="cell">
          <label className={styles.checkTarget}>
            <Checkbox aria-label={`Выбрать ${client}, ${service}, ${date}, ${amount}`} checked={checked} disabled={!selectable}
              onChange={(event) => onToggle(earning.id, event.target.checked)} />
          </label>
        </div>
      ) : null}
      <div className={styles.earningDate} role="cell">{date || "—"}</div>
      <div className={styles.earningWork} role="cell">
        <strong>{service}</strong><small>{client}</small>
      </div>
      <div className={styles.earningBasis} role="cell">
        <span>{formatMoney(earning.actualPrice)}</span><small>× {toMoneyNumber(earning.commissionPercent)}%</small>
      </div>
      <div className={styles.earningNet} role="cell"><strong>{amount}</strong></div>
      {paidView ? (
        <div className={styles.earningPaidDate} role="cell"><AppIcon name="checkCircle" size="xs" decorative /><span>{payDate}</span></div>
      ) : null}
    </div>
  );
}

function EarningTableHead({paidView}) {
  return (
    <div className={`${styles.earningHeader} ${paidView ? styles.paidRow : ""}`} role="row">
      {!paidView ? <span role="columnheader" aria-label="Выбор" /> : null}
      <span role="columnheader">Дата визита</span>
      <span role="columnheader">Услуга / клиент</span>
      <span role="columnheader">Основа × ставка</span>
      <span role="columnheader" className={styles.earningNet}>Начислено</span>
      {paidView ? <span role="columnheader">Дата выплаты</span> : null}
    </div>
  );
}

function EarningRowSkeleton({paidView}) {
  return (
    <div aria-hidden="true" className={`${styles.earningRow} ${paidView ? styles.paidRow : ""}`}>
      {!paidView ? <span className={styles.earningSelect}><PayoutValueSkeleton /></span> : null}
      <span className={styles.earningDate}><PayoutValueSkeleton /></span>
      <span className={styles.earningWork}><PayoutValueSkeleton /><PayoutValueSkeleton /></span>
      <span className={styles.earningBasis}><PayoutValueSkeleton /></span>
      <span className={styles.earningNet}><PayoutValueSkeleton /></span>
      {paidView ? <span className={styles.earningPaidDate}><PayoutValueSkeleton /></span> : null}
    </div>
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
  const [managing, setManaging] = useState(false);
  const [limit, setLimit] = useState(12);
  return (
    <section className={styles.history}>
      <header className={styles.historyHeader}>
        <div><h3>История выплат</h3><small>Все даты · {payouts.length} записей</small></div>
        {payouts.length > 0 ? <Button aria-expanded={managing} variant="ghost" size="sm" disabled={disabled} onClick={() => setManaging(!managing)}>{managing ? "Готово" : "Управление"}</Button> : null}
      </header>
      {managing ? <div className={styles.management}><span>Корректировки истории требуют подтверждения.</span><Button disabled={disabled} variant="danger" size="sm" onClick={onClear}>Очистить историю</Button></div> : null}
      {payouts.length === 0 ? (
        <EmptyState description="История появится после первой выплаты." icon="wallet" title="Выплат пока нет" />
      ) : (
        <div className={styles.historyList}>
          {payouts.slice(0, limit).map((payout) => (
            <article className={styles.historyRow} key={payout.id}>
              <Button className={styles.historyLink} variant="ghost" onClick={() => onOpen(payout.id)}>
                <span className={styles.historyGrid}>
                  <span className={styles.historyDate}>{payout.paidAt ? new Date(payout.paidAt).toLocaleDateString("ru-RU") : "—"}<small>{payout.earnings?.length ?? 0} начислений</small></span>
                  <span className={payout.status === "CANCELLED" ? styles.cancelledStatus : styles.paidStatus}>{payout.status === "CANCELLED" ? "Отменено" : payout.status === "PAID" ? "Выплачено" : payout.status}</span>
                  <strong>{formatMoney(payout.amount)}</strong><AppIcon name="chevronRight" size="sm" decorative />
                </span>
              </Button>
              {managing ? <div className={styles.historyActions}>
                {payout.status !== "CANCELLED" ? <Button disabled={disabled} size="sm" variant="secondary" onClick={() => onCancel(payout)}>Отменить выплату</Button> : null}
                <Button disabled={disabled} size="sm" variant="danger" onClick={() => onRemove(payout)}>Удалить запись</Button>
              </div> : null}
            </article>
          ))}
          {payouts.length > limit ? <Button variant="ghost" onClick={() => setLimit((value) => value + 12)}>Показать ещё</Button> : null}
        </div>
      )}
    </section>
  );
}

function PayoutDetail({payout, onClose, clientProfiles = []}) {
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
            const {client, service} = getVisitLabel(earning, clientProfiles);
            return (
              <article className="employee-payout-modal-row" key={earning.id}>
                <strong>{formatDateTime(earning)} · {service}</strong>
                <p>{client}</p>
                <small>
                  Основа {formatMoney(earning.actualPrice)} · {toMoneyNumber(earning.commissionPercent)}% · сотруднику {formatMoney(earning.amount)}
                </small>
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}

function EmployeePayoutsPanel({clientProfiles = [], financialQualityReport, pushNotification, onOpenPayments}) {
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
  const detailReady = !detailLoading && Boolean(detail) && String(detail?.employee?.id) === String(selectedEmployeeId);
  const selectable = detailReady && !saving && !ownerCompensation && earningStatus === "unpaid";
  const allSelected = unpaidEarnings.length > 0 && selectedEarnings.length === unpaidEarnings.length;
  const payoutConfirmEarnings = payoutConfirm?.earnings ?? [];
  const payoutConfirmTotal = payoutConfirmEarnings.reduce((sum, earning) => sum + toMoneyNumber(earning.amount), 0);
  const selectedEmployeePayouts = payouts.filter((payout) => {
    const payoutEmployeeId = payout.employeeId ?? payout.employee?.id;
    return !selectedEmployeeId || !payoutEmployeeId || String(payoutEmployeeId) === String(selectedEmployeeId);
  });
  const visibleEmployeePayouts = selectedEmployeePayouts;

  const loadSummary = useCallback(async (background = false) => {
    if (!background) setLoading(true);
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
      if (!background) pushNotification?.({
        title: "Расчёты не загружены",
        message: error?.message || "Backend не вернул расчёты",
        persist: false,
      });
    } finally {
      if (!background) setLoading(false);
    }
  }, [period, pushNotification]);

  const loadEmployeeDetail = useCallback(
    async (employeeId, background = false) => {
      if (!employeeId) {
        setDetail(null);
        setDetailLoading(false);
        return;
      }

      const requestId = detailRequestId.current + 1;
      detailRequestId.current = requestId;
      if (!background) setDetailLoading(true);

      try {
        const response = await fetchEmployeeEarningsDetail(employeeId, period);

        if (detailRequestId.current === requestId) {
          setDetail(response?.data ?? null);
          setDetailLoading(false);
        }
      } catch (error) {
        if (detailRequestId.current === requestId) {
          if (background) return;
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

  // Refresh quietly while this screen is visible, but never replace a payout
  // selection or confirmation while the operator is working on it.
  useEffect(() => {
    if (saving || loading || detailLoading || selectedIds.size || payoutConfirm || historyConfirm || payoutDetail) return undefined;
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      void loadSummary(true);
      if (selectedEmployeeId) void loadEmployeeDetail(selectedEmployeeId, true);
    };
    const timer = window.setInterval(refresh, 30_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [saving, loading, detailLoading, selectedIds.size, payoutConfirm, historyConfirm, payoutDetail,
    loadSummary, loadEmployeeDetail, selectedEmployeeId]);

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
    if (earningIds.length === 0 || !selectable) return;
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
    <section className={styles.panel}>
      <header className={styles.heading}>
        <div><h2>Расчёты</h2><p>Начисления и выплаты за период. Остаток долга — за всё время.</p></div>
        <PeriodFilters customRange={customRange} mode={mode}
          onCustomRange={(range) => {setCustomRange(range); setSelectedIds(new Set()); setPayoutConfirm(null);}}
          onMode={(nextMode) => {setMode(nextMode); setSelectedIds(new Set()); setPayoutConfirm(null);}} />
      </header>
      <FinancialQualityWarning report={financialQualityReport} onOpenPayments={onOpenPayments} />
      <section className={styles.masters} aria-label="Расчёты по сотрудникам" aria-busy={loading}>
        {summary.map((row) => (
          <EmployeeSummaryCard key={row.employeeId} loading={loading} row={row}
            selected={String(row.employeeId) === String(selectedEmployeeId)} onOpen={() => openEmployee(row.employeeId)} />
        ))}
      </section>
      {detail ? (
        <section className={styles.ledger} aria-busy={detailLoading}>
          <header className={styles.ledgerHead}>
            <div className={styles.ledgerTitle}><h3>{detailReady ? detail.employee?.name : "Начисления"}</h3><small>{ownerCompensation ? "Исторические начисления для сверки" : "Ведомость сотрудника"}</small></div>
            <div className={styles.statusTabs} role="tablist" aria-label="Статус начислений" onKeyDown={(event) => {
              if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
              const tabs = Array.from(event.currentTarget.querySelectorAll('[role="tab"]'));
              const active = tabs.indexOf(event.target.closest('[role="tab"]'));
              if (active < 0) return;
              event.preventDefault();
              const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : (active + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
              tabs[next].focus();
              tabs[next].click();
            }}>
              {[["unpaid", "К выплате", unpaidEarnings.length], ["paid", "Выплачено", paidEarnings.length], ["history", "История", visibleEmployeePayouts.length]].map(([key, label, count]) => (
                <Button key={key} role="tab" tabIndex={earningStatus === key ? 0 : -1} aria-selected={earningStatus === key} variant="ghost" size="sm" className={styles.statusTab}
                  onClick={() => {setEarningStatus(key); setSelectedIds(new Set());}}>
                  {label}<span className={styles.tabCount}>{detailReady ? count : "—"}</span>
                </Button>
              ))}
            </div>
          </header>
          {ownerCompensation && earningStatus !== "history" ? <p className={styles.ownerNote}>Владелец не получает зарплатные выплаты. Исторические начисления сохранены для сверки.</p> : null}
          {earningStatus === "history" ? (
            <PayoutHistory key={selectedEmployeeId} disabled={saving || !detailReady} payouts={detailReady ? visibleEmployeePayouts : []}
              onCancel={cancelPayout} onClear={() => setHistoryConfirm({payouts: visibleEmployeePayouts, type: "clear"})}
              onOpen={openPayout} onRemove={(payout) => setHistoryConfirm({payout, type: "remove"})} />
          ) : (
            <>
              {earningStatus === "unpaid" && !ownerCompensation ? (
                <div className={styles.actionBar}>
                  <label className={styles.selectAll}>
                    <Checkbox checked={allSelected} indeterminate={selectedEarnings.length > 0 && !allSelected} disabled={!selectable || unpaidEarnings.length === 0}
                      onChange={(event) => setSelectedIds(event.target.checked ? new Set(unpaidEarnings.map((earning) => earning.id)) : new Set())} />
                    <span>Выбрать все</span>
                  </label>
                  <div className={styles.selectionTotal}><small>Выбрано {selectedEarnings.length} из {unpaidEarnings.length}</small><strong>{formatMoney(selectedTotal)}</strong></div>
                  <Button className={styles.payButton} disabled={!selectable || selectedEarnings.length === 0} variant="primary" onClick={() => requestPayout(selectedEarnings.map((earning) => earning.id))}>Оформить выплату</Button>
                </div>
              ) : null}
              {!detailReady ? (
                <div className={styles.earningTable} aria-busy="true"><EarningTableHead paidView={earningStatus === "paid"} />{Array.from({length: 3}, (_, index) => <EarningRowSkeleton key={index} paidView={earningStatus === "paid"} />)}</div>
              ) : visibleEarnings.length === 0 ? (
                <EmptyState description={earningStatus === "paid" ? "За выбранный период выплат нет." : "Нет непогашенных начислений."} icon="wallet" title={earningStatus === "paid" ? "Выплат пока нет" : "Всё выплачено"} />
              ) : (
                <div className={styles.earningTable} role="table" aria-label={earningStatus === "paid" ? "Выплаченные начисления" : "Начисления к выплате"}>
                  <EarningTableHead paidView={earningStatus === "paid"} />
                  {visibleEarnings.map((earning) => (
                    <EarningRow clientProfiles={clientProfiles} checked={selectedIds.has(earning.id)} disabled={!selectable} earning={earning} key={earning.id} paidView={earningStatus === "paid"}
                      onToggle={(id, checked) => setSelectedIds((current) => {const next = new Set(current); if (checked) next.add(id); else next.delete(id); return next;})} />
                  ))}
                </div>
              )}
            </>
          )}
        </section>
      ) : loading ? <div className={styles.loading} role="status">Загрузка расчётов…</div> : (
        <EmptyState description="Завершите первый визит, чтобы увидеть задолженность по сотрудникам." icon="wallet" title="Расчётов пока нет" />
      )}

      <PayoutDetail clientProfiles={clientProfiles} payout={payoutDetail} onClose={() => setPayoutDetail(null)} />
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
                  const {client, service} = getVisitLabel(earning, clientProfiles);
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
