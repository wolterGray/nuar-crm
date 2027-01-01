const hoursSince = (value, now = new Date()) => {
  if (!value) {
    return null;
  }

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return null;
  }

  return (now.getTime() - date.getTime()) / (60 * 60 * 1000);
};

const formatLastRun = (value) => {
  if (!value) {
    return "запусков ещё не было";
  }

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "запусков ещё не было";
  }

  return date.toLocaleString("ru-RU", {
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    month: "2-digit",
  });
};

const buildAutomationHealth = ({
  disabledDiagnostic = "Включите автоматизацию и сохраните настройки.",
  enabled,
  id,
  lastRunWarningHours,
  name,
  okMessage = "Готово",
  okDiagnostic = "Последний статус выглядит нормально.",
  status = {},
  statusChecks = [],
  staleDiagnostic = "Обновите статус или проверьте cron/PM2 worker на Hetzner.",
  warningMessage = "Проверьте настройки",
  now,
}) => {
  if (!enabled) {
    return {
      diagnostic: disabledDiagnostic,
      id,
      lastRunLabel: "выключено",
      message: "Автоматизация выключена",
      name,
      state: "off",
    };
  }

  if (status.checked === false) {
    return {
      diagnostic: status.error || "Откройте настройки канала и обновите статус.",
      id, lastRunLabel: "не проверено", message: status.error ? "Проверка недоступна" : "Статус не проверен", name, state: "warning",
    };
  }
  const failedCheck = statusChecks.find((check) => !check.ok);
  const lastRunHours = hoursSince(status.lastRunAt, now);
  const stale =
    lastRunWarningHours &&
    (lastRunHours === null || lastRunHours > lastRunWarningHours);

  if (failedCheck || stale) {
    return {
      diagnostic: failedCheck?.diagnostic || staleDiagnostic,
      id,
      lastRunLabel: formatLastRun(status.lastRunAt),
      message: failedCheck?.message || warningMessage,
      name,
      state: "warning",
    };
  }

  return {
    diagnostic: okDiagnostic,
    id,
    lastRunLabel: formatLastRun(status.lastRunAt),
    message: okMessage,
    name,
    state: "ok",
  };
};

export const buildIntegrationHealth = ({
  inactiveFollowUp,
  now = new Date(),
  reviewRequests,
  settings = {},
  smsReminders,
  telegramDigest,
}) => {
  const smsEnabled = settings.smsEnabled === true;
  const telegramEnabled = settings.telegramEnabled === true;
  const items = [
    buildAutomationHealth({
      enabled: telegramEnabled && settings.telegramDigestEnabled,
      id: "telegram-digest",
      lastRunWarningHours: 30,
      name: "Telegram — сводка",
      okMessage: "Бот и chat ID готовы",
      okDiagnostic: "Telegram token и Chat ID доступны, дайджест можно отправлять.",
      status: telegramDigest?.status,
      statusChecks: [
        {
          diagnostic: "Добавьте TELEGRAM_BOT_TOKEN в backend/.env на Hetzner и перезапустите PM2. Если дайджест выключен, это не ошибка.",
          ok: telegramDigest?.status?.telegramTokenConfigured,
          message: "Нет TELEGRAM_BOT_TOKEN",
        },
        {
          diagnostic: "Укажите Telegram Chat ID в настройках уведомлений сайта.",
          ok: telegramDigest?.status?.telegramChatIdConfigured,
          message: "Нет Telegram Chat ID",
        },
      ],
      warningMessage: "Дайджест давно не запускался",
      now,
    }),
    buildAutomationHealth({
      enabled: smsEnabled && settings.smsRemindersEnabled,
      id: "sms-reminders",
      name: "SMS-напоминания",
      okMessage: `${Number(smsReminders?.status?.dueCount) || 0} ожидают`,
      okDiagnostic: "SMS-шлюз настроен. Отсутствие новых SMS в очереди не является ошибкой.",
      status: smsReminders?.status,
      statusChecks: [
        {
          diagnostic: "Добавьте SMSAPI_TOKEN в backend/.env на Hetzner и перезапустите PM2. Если SMS выключены, worker пропустит очередь без ошибки.",
          ok: smsReminders?.status?.configured,
          message: "Нет SMSAPI_TOKEN",
        },
      ],
      warningMessage: "Проверьте очередь",
      now,
    }),
    buildAutomationHealth({
      enabled: smsEnabled && settings.reviewRequestsEnabled,
      id: "review-requests",
      name: "Запросы отзывов",
      okMessage: `${Number(reviewRequests?.status?.dueCount) || 0} ожидают`,
      okDiagnostic: "SMSAPI_TOKEN найден, можно проверить очередь запросов отзывов.",
      status: reviewRequests?.status,
      statusChecks: [
        {
          diagnostic: "Добавьте SMSAPI_TOKEN в backend/.env на Hetzner или выключите авто-SMS отзывов.",
          ok: reviewRequests?.status?.configured,
          message: "Нет SMSAPI_TOKEN",
        },
      ],
      warningMessage: "Автопроверка отзывов давно не запускалась",
      now,
    }),
    buildAutomationHealth({
      enabled: smsEnabled && settings.inactiveFollowUpEnabled,
      id: "inactive-follow-up",
      name: "Возврат клиентов",
      okMessage: `${Number(inactiveFollowUp?.status?.dueCount) || 0} ожидают`,
      okDiagnostic: "SMSAPI_TOKEN найден, follow-up готов к проверке очереди.",
      status: inactiveFollowUp?.status,
      statusChecks: [
        {
          diagnostic: "Добавьте SMSAPI_TOKEN в backend/.env на Hetzner или выключите inactive follow-up.",
          ok: inactiveFollowUp?.status?.configured,
          message: "Нет SMSAPI_TOKEN",
        },
      ],
      warningMessage: "Follow-up давно не запускался",
      now,
    }),
    settings.gmailBooksySyncEnabled
      ? {
          diagnostic: settings.gmailClientId
            ? "Client ID задан. Фактическое подключение и журнал писем проверяются в разделе «Импорт»."
            : "Добавьте Google OAuth Client ID, чтобы CRM могла читать письма Booksy.",
          id: "gmail-oauth",
          lastRunLabel: settings.gmailClientId ? "Client ID задан" : "не настроено",
          message: settings.gmailClientId
            ? "Gmail OAuth готов к настройке"
            : "Добавьте Google OAuth Client ID",
          name: "Gmail / Booksy",
          state: settings.gmailClientId ? "ok" : "warning",
        }
      : {
          diagnostic: "Включите импорт Booksy/Gmail, когда захотите синхронизировать письма.",
          id: "gmail-oauth",
          lastRunLabel: "выключено",
          message: "Импорт Booksy/Gmail выключен",
          name: "Gmail / Booksy",
          state: "off",
        },
  ];
  const summary = items.reduce(
    (result, item) => ({
      ...result,
      [item.state]: (result[item.state] || 0) + 1,
    }),
    {off: 0, ok: 0, warning: 0},
  );

  return {
    items,
    summary,
  };
};
