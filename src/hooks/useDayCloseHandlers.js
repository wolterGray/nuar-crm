import {useCallback} from "react";
import {
  findDayCloseRecord,
  formatDayCloseLabel,
  formatDayCloseVariance,
  normalizeCloseDate,
  sortDayCloseRecords,
} from "../utils/dayClose.js";
import {
  closeDayRecord,
  deleteDayCloseRecord,
} from "../api/financial.js";

export function useDayCloseHandlers({
  dayCloseRecords,
  pushNotification,
  setDayCloseRecords,
}) {
  const closeDay = useCallback(
    async ({actualCashInDrawer, cashWithdrawal = 0, date, expectedUpdatedAt, expectedJournalToken, note = ""}) => {
      const normalizedDate = normalizeCloseDate(date);

      if (!normalizedDate) {
        return;
      }

      const existing = findDayCloseRecord(dayCloseRecords, normalizedDate) || expectedUpdatedAt;
      let savedRecord;

      try {
        const response = await closeDayRecord({
          actualCashInDrawer,
          cashWithdrawal,
          date: normalizedDate,
          expectedUpdatedAt,
          expectedJournalToken,
          note,
        });
        savedRecord = response?.data;
      } catch (error) {
        pushNotification({
          message: error?.message || "Backend не принял закрытие дня",
          persist: false,
          title: "Закрытие дня не сохранено",
        });
        return;
      }

      if (!savedRecord) {
        pushNotification({
          message: "Backend не вернул запись закрытия дня",
          persist: false,
          title: "Закрытие дня не сохранено",
        });
        return;
      }

      setDayCloseRecords((current) =>
        sortDayCloseRecords([
          savedRecord,
          ...current.filter(
            (item) => normalizeCloseDate(item.date) !== normalizedDate,
          ),
        ]),
      );

      pushNotification({
        message: `${formatDayCloseLabel(normalizedDate)} · ${formatDayCloseVariance(savedRecord.variance)}`,
        title: existing ? "Закрытие дня обновлено" : "День закрыт",
      });
    },
    [
      dayCloseRecords,
      pushNotification,
      setDayCloseRecords,
    ],
  );

  const removeDayClose = useCallback(
    async (record) => {
      try {
        await deleteDayCloseRecord(record.id, record.updatedAt);
      } catch (error) {
        pushNotification({
          message: error?.message || "Backend не удалил закрытие дня",
          persist: false,
          title: "Закрытие дня не удалено",
        });
        return;
      }

      setDayCloseRecords((current) =>
        current.filter((item) => item.id !== record.id),
      );
      pushNotification({
        message: formatDayCloseLabel(record.date),
        title: "Закрытие дня удалено",
      });
      return true;
    },
    [pushNotification, setDayCloseRecords],
  );

  const reopenDayClose = useCallback(
    async (record) => {
      try {
        await deleteDayCloseRecord(record.id, record.updatedAt);
      } catch (error) {
        pushNotification({
          message: error?.message || "Backend не переоткрыл день",
          persist: false,
          title: "День не переоткрыт",
        });
        return;
      }

      setDayCloseRecords((current) => current.filter((item) => item.id !== record.id));
      return true;
    },
    [pushNotification, setDayCloseRecords],
  );

  return {
    closeDay,
    removeDayClose,
    reopenDayClose,
  };
}
