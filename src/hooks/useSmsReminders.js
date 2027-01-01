import {useCallback, useEffect, useRef, useState} from "react";
import {
  fetchSmsReminderStatus,
  processSmsReminders,
} from "../utils/smsRemindersApi.js";
import {buildDueSmsReminders} from "../utils/smsReminders.js";

const ENABLE_AUTOMATION_STATUS =
  import.meta.env.VITE_ENABLE_AUTOMATION_STATUS === "true";

const isSmsChannelEnabled = (appSettings) => appSettings.smsEnabled === true;

export function useSmsReminders({
  appSettings,
  authSession,
  calendarEntries,
  clientProfiles,
  cloudHydrated,
  messageTemplates = [],
  onRemoteSnapshotRefresh,
  pushNotification,
  smsReminderLog,
}) {
  const [status, setStatus] = useState({
    configured: false,
    checked: false,
    error: "",
    dueCount: 0,
    enabled: false,
    lastRunAt: "",
    loading: false,
    recentLog: [],
    skippedCount: 0,
  });
  const [localDue, setLocalDue] = useState([]);
  const processingRef = useRef(false);

  const refreshStatus = useCallback(async () => {
    if (!authSession) return false;

    setStatus((current) => ({...current, loading: true}));

    try {
      const remote = await fetchSmsReminderStatus();
      setStatus({
        configured: Boolean(remote.configured),
        checked: true,
        error: "",
        dueCount: Number(remote.dueCount) || 0,
        enabled: remote.enabled !== false,
        lastRunAt: remote.lastRunAt || appSettings.smsRemindersLastRunAt || "",
        loading: false,
        recentLog: Array.isArray(remote.recentLog) ? remote.recentLog : [],
        skippedCount: Number(remote.skippedCount) || 0,
      });
      return true;
    } catch (error) {
      const due = buildDueSmsReminders({
        appSettings,
        calendarEntries,
        clientProfiles,
        messageTemplates,
        smsReminderLog,
      });
      setStatus((current) => ({
        ...current,
        configured: false,
        checked: false,
        error: error?.message || "Не удалось проверить сервер",
        dueCount: due.filter((item) => item.status === "pending").length,
        loading: false,
        skippedCount: due.filter((item) => item.status === "skipped").length,
      }));
      setLocalDue(due);
      return false;
    }
  }, [
    appSettings,
    authSession,
    calendarEntries,
    clientProfiles,
    messageTemplates,
    smsReminderLog,
  ]);

  const runProcess = useCallback(async ({silent = false} = {}) => {
    if (processingRef.current || !authSession) {
      return null;
    }

    if (!isSmsChannelEnabled(appSettings) || !appSettings.smsRemindersEnabled) {
      pushNotification?.({
        title: "SMS-напоминания выключены",
        message: "Включите общий SMS-канал и SMS-напоминания в настройках.",
      });
      return {failed: [], scheduled: [], sent: [], skipped: true};
    }

    processingRef.current = true;
    setStatus((current) => ({...current, loading: true}));

    try {
      const due = buildDueSmsReminders({
        appSettings,
        calendarEntries,
        clientProfiles,
        messageTemplates,
        smsReminderLog,
      });
      const reminders = due
        .filter((item) => item.status === "pending")
        .map((item) => ({
          key: item.key,
          message: item.message,
          phone: item.phone,
          sendAt: item.sendAt,
        }));
      setLocalDue(due);

      if (reminders.length === 0) {
        if (!silent) pushNotification({
          title: "SMS-напоминания",
          message: "Сейчас нет напоминаний к отправке",
        });
        return {failed: [], scheduled: [], sent: []};
      }

      const result = await processSmsReminders({reminders});
      const sentCount = Array.isArray(result.sent) ? result.sent.length : 0;
      const scheduledCount = Array.isArray(result.scheduled) ? result.scheduled.length : 0;
      const duplicateCount = Number(result.duplicateCount || 0);
      const failedCount = Array.isArray(result.failed) ? result.failed.length : 0;
      const resultError = String(result?.error ?? "").trim();

      if (resultError) {
        pushNotification({
          title: "SMS-напоминания не выполнены",
          message: resultError,
        });
      } else if (sentCount > 0) {
        pushNotification({
          title: "SMS-напоминания отправлены",
          message: `Успешно: ${sentCount}${failedCount ? ` · ошибок: ${failedCount}` : ""}`,
        });
      } else if (scheduledCount > 0) {
        pushNotification({title: "Сообщения поставлены в очередь", message: `${scheduledCount} · ошибок: ${failedCount}`});
      } else if (duplicateCount > 0 && failedCount === 0) {
        if (!silent) pushNotification({title: "Повторная отправка не нужна", message: `Уже в очереди или обработаны: ${duplicateCount}`});
      } else if (failedCount > 0) {
        pushNotification({
          title: "SMS не отправились",
          message: `Ошибок: ${failedCount}. Проверьте SMSAPI_TOKEN на backend.`,
        });
      } else if (result?.success === false) {
        pushNotification({
          title: "SMS-напоминания не выполнены",
          message: "Проверьте SMSAPI_TOKEN и настройки SMS на Hetzner.",
        });
      }

      await onRemoteSnapshotRefresh?.();
      await refreshStatus();
      return result;
    } catch (error) {
      pushNotification({
        title: "SMS-напоминания не выполнены",
        message: error?.message || "Не удалось вызвать backend",
      });
      return null;
    } finally {
      processingRef.current = false;
      setStatus((current) => ({...current, loading: false}));
    }
  }, [
    appSettings,
    authSession,
    calendarEntries,
    clientProfiles,
    messageTemplates,
    onRemoteSnapshotRefresh,
    pushNotification,
    refreshStatus,
    smsReminderLog,
  ]);

  const runPreview = useCallback(async () => {
    const due = isSmsChannelEnabled(appSettings) && appSettings.smsRemindersEnabled ? buildDueSmsReminders({appSettings, calendarEntries, clientProfiles, messageTemplates, smsReminderLog}) : [];
    setLocalDue(due);
    return due;
  }, [appSettings, calendarEntries, clientProfiles, messageTemplates, smsReminderLog]);

  useEffect(() => {
    if (
      !ENABLE_AUTOMATION_STATUS ||
      !authSession ||
      !cloudHydrated ||
      !isSmsChannelEnabled(appSettings) ||
      !appSettings.smsRemindersEnabled
    ) {
      return undefined;
    }

    const timer = window.setTimeout(() => {
      void refreshStatus();
    }, 0);

    return () => window.clearTimeout(timer);
  }, [
    appSettings,
    appSettings.smsRemindersEnabled,
    authSession,
    cloudHydrated,
    refreshStatus,
  ]);

  useEffect(() => {
    if (
      !authSession ||
      !cloudHydrated ||
      !isSmsChannelEnabled(appSettings) ||
      !appSettings.smsRemindersEnabled ||
      appSettings.smsAutoProcessEnabled === false
    ) {
      return undefined;
    }

    const intervalMinutes = Math.max(
      5,
      Number(appSettings.smsAutoProcessMinutes) || 10,
    );
    const timer = window.setInterval(() => {
      runProcess({silent: true});
    }, intervalMinutes * 60 * 1000);

    return () => window.clearInterval(timer);
  }, [
    appSettings.smsAutoProcessEnabled,
    appSettings.smsAutoProcessMinutes,
    appSettings,
    appSettings.smsRemindersEnabled,
    authSession,
    cloudHydrated,
    runProcess,
  ]);

  return {
    localDue,
    refreshStatus,
    runPreview,
    runProcess,
    status,
  };
}
