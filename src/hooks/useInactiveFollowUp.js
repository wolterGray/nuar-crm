import {useCallback, useEffect, useRef, useState} from "react";
import {
  fetchInactiveFollowUpStatus,
  processInactiveFollowUp,
} from "../utils/inactiveFollowUpApi.js";
import {buildDueInactiveFollowUps} from "../utils/inactiveFollowUp.js";

const ENABLE_AUTOMATION_STATUS =
  import.meta.env.VITE_ENABLE_AUTOMATION_STATUS === "true";

const isSmsChannelEnabled = (appSettings) => appSettings.smsEnabled === true;

export function useInactiveFollowUp({
  appSettings,
  authSession,
  calendarEntries,
  clientProfiles,
  cloudHydrated,
  inactiveFollowUpLog,
  messageTemplates = [],
  onRemoteSnapshotRefresh,
  pushNotification,
  visits,
}) {
  const [status, setStatus] = useState({
    configured: false,
    checked: false,
    error: "",
    dueCount: 0,
    lastRunAt: "",
    loading: false,
    recentLog: [],
    skippedCount: 0,
  });
  const [localDue, setLocalDue] = useState([]);
  const processingRef = useRef(false);

  const buildLocalDue = useCallback(
    () =>
      buildDueInactiveFollowUps({
        appSettings,
        calendarEntries,
        clientProfiles,
        inactiveFollowUpLog,
        messageTemplates,
        visits,
      }),
    [
      appSettings,
      calendarEntries,
      clientProfiles,
      inactiveFollowUpLog,
      messageTemplates,
      visits,
    ],
  );

  const refreshStatus = useCallback(async () => {
    if (!authSession) return false;

    setStatus((current) => ({...current, loading: true}));

    try {
      const remote = await fetchInactiveFollowUpStatus();
      setStatus({
        configured: Boolean(remote.configured),
        checked: true,
        error: "",
        enabled: remote.enabled === true,
        dueCount: Number(remote.dueCount) || 0,
        lastRunAt:
          remote.lastRunAt || appSettings.inactiveFollowUpLastRunAt || "",
        loading: false,
        recentLog: Array.isArray(remote.recentLog) ? remote.recentLog : [],
        skippedCount: Number(remote.skippedCount) || 0,
      });
      return true;
    } catch (error) {
      const due = buildLocalDue();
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
  }, [appSettings, authSession, buildLocalDue]);

  const runProcess = useCallback(async ({silent = false} = {}) => {
    if (processingRef.current || !authSession) {
      return null;
    }

    if (!isSmsChannelEnabled(appSettings) || !appSettings.inactiveFollowUpEnabled) {
      pushNotification?.({
        title: "Follow-up выключен",
        message: "Включите общий SMS-канал и follow-up в настройках.",
      });
      return {failed: [], scheduled: [], sent: [], skipped: true};
    }

    processingRef.current = true;
    setStatus((current) => ({...current, loading: true}));

    try {
      const due = buildLocalDue();
      const followUps = due.filter((item) => item.status === "pending");
      setLocalDue(due);

      if (followUps.length === 0) {
        if (!silent) pushNotification({
          title: "Follow-up",
          message: "Сейчас нет follow-up к отправке",
        });
        return {failed: [], scheduled: [], sent: []};
      }

      const result = await processInactiveFollowUp({followUps});
      const sentCount = Array.isArray(result.sent) ? result.sent.length : 0;
      const scheduledCount = Array.isArray(result.scheduled) ? result.scheduled.length : 0;
      const duplicateCount = Number(result.duplicateCount || 0);
      const failedCount = Array.isArray(result.failed) ? result.failed.length : 0;

      if (sentCount > 0) {
        pushNotification({
          title: "Follow-up отправлены",
          message: `Успешно: ${sentCount}${failedCount ? ` · ошибок: ${failedCount}` : ""}`,
        });
      } else if (scheduledCount > 0) {
        pushNotification({title: "Сообщения поставлены в очередь", message: `${scheduledCount} · ошибок: ${failedCount}`});
      } else if (duplicateCount > 0 && failedCount === 0) {
        if (!silent) pushNotification({title: "Повторная отправка не нужна", message: `Уже в очереди или обработаны: ${duplicateCount}`});
      } else if (failedCount > 0) {
        pushNotification({
          title: "Follow-up не отправились",
          message: `Ошибок: ${failedCount}. Проверьте SMSAPI_TOKEN на backend.`,
        });
      }

      await onRemoteSnapshotRefresh?.();
      await refreshStatus();
      return result;
    } catch (error) {
      pushNotification({
        title: "Follow-up не выполнен",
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
    buildLocalDue,
    onRemoteSnapshotRefresh,
    pushNotification,
    refreshStatus,
  ]);

  const runPreview = useCallback(async () => {
    const due = isSmsChannelEnabled(appSettings) && appSettings.inactiveFollowUpEnabled ? buildLocalDue() : [];
    setLocalDue(due);
    return due;
  }, [appSettings, buildLocalDue]);

  useEffect(() => {
    if (
      !ENABLE_AUTOMATION_STATUS ||
      !authSession ||
      !cloudHydrated ||
      !isSmsChannelEnabled(appSettings) ||
      !appSettings.inactiveFollowUpEnabled
    ) {
      return undefined;
    }

    const timer = window.setTimeout(() => {
      void refreshStatus();
    }, 0);

    return () => window.clearTimeout(timer);
  }, [
    appSettings,
    appSettings.inactiveFollowUpEnabled,
    authSession,
    cloudHydrated,
    refreshStatus,
  ]);

  useEffect(() => {
    if (
      !authSession ||
      !cloudHydrated ||
      !isSmsChannelEnabled(appSettings) ||
      !appSettings.inactiveFollowUpEnabled ||
      appSettings.inactiveFollowUpAutoProcessEnabled === false
    ) {
      return undefined;
    }

    const intervalMinutes = Math.max(
      30,
      Number(appSettings.inactiveFollowUpAutoProcessMinutes) || 60,
    );
    const timer = window.setInterval(() => {
      runProcess({silent: true});
    }, intervalMinutes * 60 * 1000);

    return () => window.clearInterval(timer);
  }, [
    appSettings.inactiveFollowUpAutoProcessEnabled,
    appSettings.inactiveFollowUpAutoProcessMinutes,
    appSettings,
    appSettings.inactiveFollowUpEnabled,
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
