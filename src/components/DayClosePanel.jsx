import {useMemo, useState} from "react";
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
import {AppIcon, Button, Field, Input, Textarea} from "./ui/index.js";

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
        </article>
        <article className="day-close-summary-card">
          <span>Карта / BLIK</span>
          <strong>{formatJournalAmount(cardTotal)}</strong>
          <small>Расходы: {formatJournalAmount(journal.expenses)}</small>
        </article>
        <article className="day-close-summary-card">
          <span>Чистая прибыль</span>
          <strong>{formatJournalAmount(journal.netProfit)}</strong>
          <small>Операции: {formatJournalAmount(journal.operationsIncome)}</small>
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
        <Field label="Выемка / сдача">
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
  getJournalForDate,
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
  const journal = useMemo(
    () => getClosedDayJournal(existingRecord) ?? getJournalForDate?.(selectedDate),
    [existingRecord, getJournalForDate, selectedDate],
  );
  const breakdown = useMemo(
    () => (journal ? buildDayCloseBreakdown(journal) : []),
    [journal],
  );
  const recentRecords = useMemo(
    () =>
      getRecentDayCloseRecords(dayCloseRecords, 10).filter(
        (record) => normalizeCloseDate(record.date) !== normalizeCloseDate(selectedDate),
      ),
    [dayCloseRecords, selectedDate],
  );

  if (!journal || !getJournalForDate) {
    return null;
  }

  const statusBadge = existingRecord ? (
    <span className="day-close-status is-closed">
      <AppIcon name="lock" size="sm" />
      Закрыт{" "}
      {new Date(existingRecord.closedAt ?? existingRecord.createdAt).toLocaleString("ru-RU", {
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        month: "2-digit",
      })}
    </span>
  ) : (
    <span className="day-close-status is-open">
      <AppIcon name="unlock" size="sm" />
      Открыт
    </span>
  );

  const content = (
    <section className="panel day-close-panel day-close-tab-panel flex-1 min-h-0 h-full overflow-y-auto">
      <div className="day-close-tab-header">
        <div className="day-close-tab-title-wrap">
          <h3 className="day-close-tab-title">Закрытие смены</h3>
          <p className="day-close-tab-desc">Сверка наличных и поступлений по журналу за выбранный день</p>
        </div>
        <div className="day-close-tab-status-wrap">{statusBadge}</div>
      </div>

      <DayCloseForm
        key={`${selectedDate}-${existingRecord?.id ?? "open"}-${existingRecord?.updatedAt ?? ""}`}
        breakdown={breakdown}
        existingRecord={existingRecord}
        journal={journal}
        selectedDate={selectedDate}
        onCloseDay={onCloseDay}
        onReopenDayClose={onReopenDayClose}
        onRemoveDayClose={onRemoveDayClose}
        onSelectedDateChange={setSelectedDate}
      />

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
                  onClick={() => setSelectedDate(record.date)}>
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
