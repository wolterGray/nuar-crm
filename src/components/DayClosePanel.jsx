import {useEffect, useMemo, useState} from "react";
import {fetchDayClosePreview} from "../api/financial.js";
import {useBreakpoint} from "../hooks/useBreakpoint.js";
import {getTodayInput} from "../utils/dateHelpers.js";
import {
  buildDayCloseBreakdown,
  calculateDayCloseVariance,
  findDayCloseRecord,
  formatDayCloseLabel,
  formatDayCloseVariance,
  getClosedDayJournal,
  getRecentDayCloseRecords,
  normalizeCloseDate,
  parseDayCloseAmount,
} from "../utils/dayClose.js";
import {formatMoney} from "../utils/formatters.jsx";
import {AppIcon, Button, Field, Input, LoadingState, Textarea} from "./ui/index.js";

const formatJournalAmount = (value) => value == null ? "—" : formatMoney(value);

function DayCloseForm({
  breakdown,
  existingRecord,
  journal,
  onCloseDay,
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
  const previewVariance = journal.cashReceived == null ? null : calculateDayCloseVariance({
    actualCashInDrawer: parseDayCloseAmount(actualCash),
    cashWithdrawal: parseDayCloseAmount(cashWithdrawal),
    journalCash: journal.cashReceived,
    cashDrawerExpenses: journal.cashDrawerExpenses,
  });
  const variance = previewVariance?.variance;
  const varianceClass = variance == null ? "" : variance === 0
    ? "is-balanced"
    : variance > 0 ? "is-surplus" : "is-shortage";

  const cardPayments = [journal.cardReceived, journal.paymentsByMethod?.blik, journal.paymentsByMethod?.mono];
  const knownCardPayments = cardPayments.filter((value) => value != null);
  const cardTotal = knownCardPayments.length
    ? knownCardPayments.reduce((total, value) => total + parseDayCloseAmount(value), 0)
    : null;

  const handleSubmit = (event) => {
    event.preventDefault();

    onCloseDay?.({
      actualCashInDrawer: parseDayCloseAmount(actualCash),
      cashWithdrawal: parseDayCloseAmount(cashWithdrawal),
      date: selectedDate,
      expectedUpdatedAt: existingRecord ? existingRecord.updatedAt : null,
      note,
    });
  };

  return (
    <form className="day-close-form" onSubmit={handleSubmit}>
      <Field label="Дата">
        <Input
          type="date"
          value={selectedDate}
          onChange={(event) => onSelectedDateChange(event.target.value)}
        />
      </Field>

      <div className="day-close-summary-grid">
        <article className="day-close-summary-card">
          <span>Поступления</span>
          <strong>{formatJournalAmount(journal.receivedRevenue)}</strong>
          <small>{journal.completedVisits == null ? "—" : `${journal.completedVisits} визитов`}</small>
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
          <small>Операции: {formatJournalAmount(journal.operationsIncome)}</small>
          {journal.provisionalPayoutCount > 0 ? <small>Предварительно: {journal.provisionalPayoutCount} неполных начислений</small> : null}
        </article>
      </div>

      {breakdown.length > 0 ? (
        <div className="day-close-breakdown">
          <strong>По способам оплаты</strong>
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
        <Field label="Нал в кассе фактически">
          <Input
            inputMode="decimal"
            min="0"
            placeholder="0"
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
          <strong>{formatDayCloseVariance(variance)}</strong>
          <span>
            Ожидалось в кассе: {formatJournalAmount(previewVariance?.expectedCash)} · по журналу
            нал: {formatJournalAmount(journal.cashReceived)}
            {journal.cashDrawerExpenses > 0 ? ` · расходы из кассы: ${formatJournalAmount(journal.cashDrawerExpenses)}` : ""}
          </span>
        </div>
      </div>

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
  dayCloseRecords = [],
  onCloseDay,
  onReopenDayClose,
  onRemoveDayClose,
  inTab = true,
}) {
  const {isMobile} = useBreakpoint();
  const [selectedDate, setSelectedDate] = useState(getTodayInput());
  const existingRecord = useMemo(
    () => findDayCloseRecord(dayCloseRecords, selectedDate),
    [dayCloseRecords, selectedDate],
  );
  const [preview, setPreview] = useState(null);
  const [previewAttempt, setPreviewAttempt] = useState(0);
  const activePreview = preview?.date === selectedDate && preview.attempt === previewAttempt ? preview : null;
  const record = existingRecord ?? activePreview?.record;
  const journal = getClosedDayJournal(record) ?? activePreview?.journal;
  const breakdown = journal ? buildDayCloseBreakdown(journal) : [];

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
          existingRecord={record}
          journal={journal}
          selectedDate={selectedDate}
          onCloseDay={onCloseDay}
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
