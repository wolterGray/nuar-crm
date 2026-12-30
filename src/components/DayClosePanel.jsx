import {useEffect, useMemo, useState} from "react";
import {fetchDayClosePreview} from "../api/financial.js";
import {useBreakpoint} from "../hooks/useBreakpoint.js";
import {
  buildDayCloseBreakdown,
  buildDayCloseControl,
  calculateDayCloseVariance,
  findDayCloseRecord,
  formatDayCloseLabel,
  formatDayCloseVariance,
  getClosedDayJournal,
  getRecentDayCloseRecords,
  getWarsawCloseDate,
  isExplicitCloseAmount,
  normalizeCloseDate,
  parseDayCloseAmount,
} from "../utils/dayClose.js";
import {formatMoney} from "../utils/formatters.jsx";
import {AppIcon, Button, Field, Input, LoadingState, Textarea} from "./ui/index.js";
import "./DayClosePanel.css";

const formatJournalAmount = (value) => value == null ? "—" : formatMoney(value);

function DayCloseChecklist({control, onOpenCalendarIssue, onOpenJournal}) {
  const hasWarnings = control.warnings.length > 0 || control.issues.length > 0;
  return (
    <section className="day-close-control" aria-label="Контроль смены">
      <header className="day-close-control-heading">
        <div>
          <strong>Контроль перед закрытием</strong>
          <small>{control.futureDate ? "Выберите текущий или прошедший день" : control.blocked ? "Сначала завершите оставшиеся визиты" : hasWarnings ? "Проверьте предупреждения" : "Нет незавершённых визитов"}</small>
        </div>
        <span className={`day-close-control-pill ${control.blocked ? "is-blocked" : hasWarnings ? "is-warning" : "is-ready"}`}>
          {control.blocked ? "Нельзя закрыть" : hasWarnings ? "На проверку" : "Готов к сверке"}
        </span>
      </header>
      {control.futureDate ? <p className="day-close-control-note" role="alert">Будущую смену закрыть нельзя.</p> : null}
      {control.openVisits.length ? (
        <div className="day-close-check-section">
          <h4>Незавершённые визиты <span>{control.openVisits.length}</span></h4>
          <ul className="day-close-check-list">
            {control.openVisits.map((entry) => (
              <li key={entry.entryId}>
                <span className="day-close-check-copy">
                  <strong>{entry.time || "Без времени"} · {entry.service || "Визит"}</strong>
                  {entry.master ? <small>{entry.master}</small> : null}
                </span>
                {onOpenCalendarIssue ? <Button size="sm" variant="secondary" type="button" onClick={() => onOpenCalendarIssue(entry)}>Открыть <span aria-hidden="true">→</span></Button> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {hasWarnings ? (
        <div className="day-close-check-section">
          <h4>Финансовая проверка <span>{control.warnings.length + control.issues.length}</span></h4>
          <ul className="day-close-check-list">
            {control.warnings.map((warning) => (
              <li key={warning.key}>
                <span className="day-close-check-copy">
                  <strong>{warning.label}</strong>
                  <small>{warning.amount != null ? formatMoney(warning.amount) : ""}{warning.count != null ? `${warning.amount != null ? " · " : ""}Записей: ${warning.count}` : ""}</small>
                </span>
                {onOpenJournal ? <Button size="sm" variant="secondary" type="button" onClick={onOpenJournal}>Журнал</Button> : null}
              </li>
            ))}
            {control.issues.map((issue) => (
              <li key={issue.id}>
                <span className="day-close-check-copy"><strong>{issue.title}</strong><small>{issue.message}</small></span>
                {onOpenCalendarIssue ? <Button size="sm" variant="secondary" type="button" onClick={() => onOpenCalendarIssue(issue)}>Открыть →</Button> : null}
              </li>
            ))}
          </ul>
          <p className="day-close-control-note">Долги и спорные начисления не считаются автоматически погашенными при закрытии.</p>
        </div>
      ) : null}
    </section>
  );
}

function DayCloseForm({
  breakdown,
  control,
  existingRecord,
  journalToken,
  journal,
  refreshing,
  onCloseDay,
  onOpenCalendarIssue,
  onOpenJournal,
  onRefresh,
  onReopenDayClose,
  onRemoveDayClose,
  selectedDate,
  onSelectedDateChange,
}) {
  const [actualCash, setActualCash] = useState(() =>
    String(existingRecord?.actual?.cashInDrawer ?? ""),
  );
  const [cashWithdrawal, setCashWithdrawal] = useState(() =>
    String(existingRecord?.actual?.cashWithdrawal ?? ""),
  );
  const [note, setNote] = useState(() => existingRecord?.note ?? "");
  const actualValid = isExplicitCloseAmount(actualCash);
  const withdrawalValid = cashWithdrawal.trim() === "" || isExplicitCloseAmount(cashWithdrawal);
  const canSubmit = !refreshing && actualValid && withdrawalValid && (existingRecord || !control.blocked);
  const previewVariance = journal.cashReceived == null || !actualValid || !withdrawalValid ? null : calculateDayCloseVariance({
    actualCashInDrawer: parseDayCloseAmount(actualCash),
    cashWithdrawal: parseDayCloseAmount(cashWithdrawal),
    journalCash: journal.cashReceived,
    cashDrawerExpenses: journal.cashDrawerExpenses,
  });
  const variance = previewVariance?.variance;
  const varianceClass = variance == null ? "" : variance === 0
    ? "is-balanced"
    : variance > 0 ? "is-surplus" : "is-shortage";

  const cardPayments = [journal.cardReceived, journal.paymentsByMethod?.blik];
  const knownCardPayments = cardPayments.filter((value) => value != null);
  const cardTotal = knownCardPayments.length
    ? knownCardPayments.reduce((total, value) => total + parseDayCloseAmount(value), 0)
    : null;

  const handleSubmit = (event) => {
    event.preventDefault();

    if (!canSubmit) return;
    onCloseDay?.({
      actualCashInDrawer: parseDayCloseAmount(actualCash),
      cashWithdrawal: parseDayCloseAmount(cashWithdrawal),
      date: selectedDate,
      expectedUpdatedAt: existingRecord ? existingRecord.updatedAt : null,
      expectedJournalToken: existingRecord ? undefined : journalToken,
      hasWarnings: !existingRecord && Boolean(control.warnings.length || control.issues.length),
      variance,
      note,
    });
  };

  return (
    <form className="day-close-form" onSubmit={handleSubmit}>
      <div className="day-close-date-row">
        <Field label="Дата">
          <Input type="date" value={selectedDate} onChange={(event) => onSelectedDateChange(event.target.value)} />
        </Field>
        {!existingRecord ? <Button size="sm" variant="secondary" type="button" disabled={refreshing} onClick={onRefresh}>{refreshing ? "Обновление…" : "Обновить сверку"}</Button> : null}
      </div>
      {!existingRecord ? <DayCloseChecklist control={control} onOpenCalendarIssue={onOpenCalendarIssue} onOpenJournal={onOpenJournal} /> : <p className="day-close-control-note">Сохранённый отчёт закрытой смены. Суммы журнала зафиксированы.</p>}

      <div className="day-close-summary-grid">
        <article className="day-close-summary-card">
          <span>Поступления</span>
          <strong>{formatJournalAmount(journal.receivedRevenue)}</strong>
          <small>{journal.completedVisits == null ? "—" : `Визитов: ${journal.completedVisits}`}</small>
        </article>
        <article className="day-close-summary-card">
          <span>Нал по журналу</span>
          <strong>{formatJournalAmount(journal.cashReceived)}</strong>
          <small>Чаевые: {formatJournalAmount(journal.tips)}</small>
          {journal.cashDrawerExpenses > 0 ? <small>Расходы из кассы: {formatJournalAmount(journal.cashDrawerExpenses)}</small> : null}
        </article>
        <article className="day-close-summary-card">
          <span>Карта / BLIK</span>
          <strong>{formatJournalAmount(cardTotal)}</strong>
          <small>Расходы: {formatJournalAmount(journal.expenses)}</small>
        </article>
        <article className="day-close-summary-card">
          <span>Результат по журналу</span>
          <strong>{formatJournalAmount(journal.netProfit)}</strong>
          <small>Мастерам: {formatJournalAmount(journal.employeePayouts)} · комиссии: {formatJournalAmount(journal.booksyCommission)}</small>
          {journal.provisionalPayoutCount > 0 ? <small>Предварительно: {journal.provisionalPayoutCount} неполных начислений</small> : null}
        </article>
      </div>

      {breakdown.length > 0 ? (
        <div className="day-close-breakdown">
          <strong>По способам оплаты</strong>
          <p className="day-close-control-note">Данные журнала CRM. Сравните безналичные суммы с фактическими поступлениями.</p>
          <ul>
            {breakdown.map((item) => (
              <li key={item.key} style={{"--payment-method-color": item.color}}>
                <span>
                  <i />
                  {item.label}
                </span>
                <b>{formatMoney(item.value)}</b>
                {journal.paymentRecordsByMethod?.[item.key] != null ? <small>{item.count} опл.</small> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="day-close-empty">За этот день в журнале пока нет оплат.</p>
      )}

      <div className="day-close-inputs">
        <Field label="Нал в кассе фактически" required>
          <Input
            inputMode="decimal"
            min="0"
            placeholder="Введите сумму"
            required
            step="0.01"
            type="number"
            value={actualCash}
            onChange={(event) => setActualCash(event.target.value)}
          />
        </Field>
        <Field label="Выемка / сдача" description={journal.cashDrawerExpenses > 0 ? "Не включайте расходы из кассы повторно." : undefined}>
          <Input
            inputMode="decimal"
            min="0"
            placeholder="0"
            step="0.01"
            type="number"
            value={cashWithdrawal}
            onChange={(event) => setCashWithdrawal(event.target.value)}
          />
        </Field>
      </div>

      <div className={`day-close-variance ${varianceClass}`}>
        <AppIcon name="calculator" size="sm" />
        <div>
          <strong>{!actualValid ? "Введите фактическую сумму наличных" : !withdrawalValid ? "Проверьте сумму выемки" : formatDayCloseVariance(variance)}</strong>
          <span>
            Ожидалось в кассе: {formatJournalAmount(previewVariance?.expectedCash)} · по журналу
            нал: {formatJournalAmount(journal.cashReceived)}
            {journal.cashDrawerExpenses > 0 ? ` · расходы из кассы: ${formatJournalAmount(journal.cashDrawerExpenses)}` : ""}
          </span>
        </div>
      </div>

      {actualValid && withdrawalValid && journal.cashReceived != null && parseDayCloseAmount(cashWithdrawal) + parseDayCloseAmount(journal.cashDrawerExpenses) > parseDayCloseAmount(journal.cashReceived) ? <p className="day-close-control-note">Выемка и расходы превышают поступления наличных. Проверьте сумму и остаток до начала смены.</p> : null}

      <Field label="Заметка">
        <Textarea
          placeholder="Комментарий к закрытию смены"
          rows="2"
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
      </Field>

      <div className="day-close-actions">
        <Button
          className="add-visit-button"
          disabled={!canSubmit}
          leftIcon="check"
          type="submit"
          variant="primary">
          {existingRecord ? "Обновить закрытие" : "Закрыть день"}
        </Button>
        {existingRecord ? (
          <>
            <Button
              className="secondary-button"
              type="button"
              onClick={() => onReopenDayClose?.(existingRecord)}>
              Отменить закрытие
            </Button>
            <Button
              aria-label="Удалить запись"
              className="secondary-button"
              icon="trash"
              size="sm"
              type="button"
              onClick={() => onRemoveDayClose?.(existingRecord)}
            />
          </>
        ) : null}
      </div>
    </form>
  );
}

function DayClosePanel({
  calendarEntries = [],
  dayCloseRecords = [],
  financialIssues = [],
  onCloseDay,
  onOpenCalendarIssue,
  onOpenJournal,
  onReopenDayClose,
  onRemoveDayClose,
  inTab = true,
}) {
  const {isMobile} = useBreakpoint();
  const [selectedDate, setSelectedDate] = useState(getWarsawCloseDate);
  const existingRecord = useMemo(
    () => findDayCloseRecord(dayCloseRecords, selectedDate),
    [dayCloseRecords, selectedDate],
  );
  const [preview, setPreview] = useState(null);
  const [previewAttempt, setPreviewAttempt] = useState(0);
  const activePreview = preview?.date === selectedDate && preview.attempt === previewAttempt ? preview : null;
  const record = existingRecord ?? activePreview?.record;
  const refreshing = !record && !activePreview && preview?.date === selectedDate && Boolean(preview?.journal);
  const journal = getClosedDayJournal(record) ?? activePreview?.journal ?? (refreshing ? preview.journal : undefined);
  const breakdown = journal ? buildDayCloseBreakdown(journal) : [];
  const control = buildDayCloseControl({calendarEntries, date: selectedDate, financialIssues, journal, serverControl: (activePreview ?? (refreshing ? preview : null))?.control});

  useEffect(() => {
    if (!selectedDate || existingRecord) return undefined;
    let active = true;
    fetchDayClosePreview(selectedDate).then(({data}) => {
      if (!active) return;
      setPreview({...data, date: selectedDate, attempt: previewAttempt});
    }).catch((error) => {
      if (active) setPreview({date: selectedDate, attempt: previewAttempt, error: error.message});
    });
    return () => { active = false; };
  }, [existingRecord, selectedDate, previewAttempt]);

  const selectDate = (date) => {
    setPreviewAttempt((attempt) => attempt + 1);
    setSelectedDate(date);
  };

  const refreshAfterRemoval = async (closedRecord, remove) => {
    if (await remove?.(closedRecord)) {
      setPreviewAttempt((attempt) => attempt + 1);
    }
  };

  const recentRecords = useMemo(
    () =>
      getRecentDayCloseRecords(dayCloseRecords, 10).filter(
        (record) => normalizeCloseDate(record.date) !== normalizeCloseDate(selectedDate),
      ),
    [dayCloseRecords, selectedDate],
  );

  const statusBadge = record ? (
    <span className="day-close-status is-closed">
      <AppIcon name="lock" size="sm" />
      Закрыт{" "}
      {new Date(record.closedAt ?? record.createdAt).toLocaleString("ru-RU", {
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        month: "2-digit",
      })}
    </span>
  ) : journal ? (
    <span className="day-close-status is-open">
      <AppIcon name="unlock" size="sm" />
      Открыт
    </span>
  ) : null;

  const content = (
    <section className="panel day-close-panel day-close-tab-panel flex-1 min-h-0 h-full overflow-y-auto">
      <div className="day-close-tab-header">
        <div className="day-close-tab-title-wrap">
          <h3 className="day-close-tab-title">Закрытие смены</h3>
          <p className="day-close-tab-desc">Сверка наличных и поступлений по журналу за выбранный день</p>
        </div>
        <div className="day-close-tab-status-wrap">{statusBadge}</div>
      </div>

      {journal ? (
        <DayCloseForm
          key={`${selectedDate}-${record?.id ?? "open"}-${record?.updatedAt ?? ""}`}
          breakdown={breakdown}
          control={control}
          existingRecord={record}
          journalToken={activePreview?.journalToken}
          journal={journal}
          refreshing={refreshing}
          selectedDate={selectedDate}
          onCloseDay={onCloseDay}
          onOpenCalendarIssue={onOpenCalendarIssue}
          onOpenJournal={onOpenJournal ? () => onOpenJournal(selectedDate) : undefined}
          onRefresh={() => setPreviewAttempt((attempt) => attempt + 1)}
          onReopenDayClose={(closedRecord) => refreshAfterRemoval(closedRecord, onReopenDayClose)}
          onRemoveDayClose={(closedRecord) => refreshAfterRemoval(closedRecord, onRemoveDayClose)}
          onSelectedDateChange={selectDate}
        />
      ) : (
        <div className="day-close-form">
          <Field label="Дата">
            <Input type="date" value={selectedDate} onChange={(event) => selectDate(event.target.value)} />
          </Field>
          {activePreview ? (
            <div className="flex items-center justify-between gap-3">
              <p role="alert">{activePreview.error || "Не удалось загрузить расчёт смены"}</p>
              <Button type="button" onClick={() => setPreviewAttempt((attempt) => attempt + 1)}>
                Повторить
              </Button>
            </div>
          ) : selectedDate ? <LoadingState label="Загрузка расчёта смены" /> : null}
        </div>
      )}

      {recentRecords.length > 0 ? (
        <div className="day-close-history">
          <strong>Недавние закрытия</strong>
          <ul>
            {recentRecords.map((record) => (
              <li key={record.id}>
                <Button
                  className="day-close-history-button"
                  type="button"
                  variant="ghost"
                  onClick={() => selectDate(record.date)}>
                  <span>{formatDayCloseLabel(record.date)}</span>
                  <b>{formatDayCloseVariance(record.variance)}</b>
                  <small>{formatJournalAmount(getClosedDayJournal(record)?.receivedRevenue)}</small>
                </Button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );

  if (inTab) {
    return content;
  }

  return (
    <details className="day-close-collapsible" open={!isMobile}>
      <summary className="day-close-collapsible-summary">
        <span>Закрытие дня</span>
        {statusBadge}
      </summary>
      {content}
    </details>
  );
}

export default DayClosePanel;
