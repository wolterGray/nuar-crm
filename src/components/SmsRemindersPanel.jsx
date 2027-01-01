import {useState} from "react";
import {SettingsPanelHeading} from "./HintIcon.jsx";
import {defaultSmsReminderTemplates} from "../utils/smsReminders.js";
import {sendSmsReminderTest} from "../utils/smsRemindersApi.js";
import {Button, Field, Input, Textarea} from "./ui/index.js";

function SmsRemindersPanel({
  onPreview,
  onProcess,
  onRefreshStatus,
  status,
}) {
  const [testPhone, setTestPhone] = useState("");
  const [testMessage, setTestMessage] = useState(
    defaultSmsReminderTemplates["2h"].replace("{name}", "Anna"),
  );
  const [testError, setTestError] = useState("");
  const [testing, setTesting] = useState(false);
  const [preview, setPreview] = useState([]);

  const handlePreview = async () => {
    const due = await onPreview?.();
    setPreview(Array.isArray(due) ? due : []);
  };

  const handleTest = async () => {
    setTestError("");
    setTesting(true);

    try {
      const result = await sendSmsReminderTest({
        phone: testPhone,
        message: testMessage,
      });
      if (!result?.sent?.length) throw new Error(result?.failed?.[0]?.error || result?.reason || "Тест не отправлен");
    } catch (error) {
      setTestError(error.message);
    } finally {
      setTesting(false);
    }
  };

  return (
    <section className="panel settings-panel booksy-sync-panel">
      <SettingsPanelHeading
        hint="Автоматические SMS за 24 часа и за 2 часа до записи через SMSAPI.pl"
        icon="message"
        title="SMS-напоминания о визитах"
      />

      <div className="booksy-sync-status">
        <strong>
          {status.enabled === false ? "Сценарий выключен или ещё не проверен" : status.configured
            ? "SMSAPI подключён на Hetzner"
            : "Нужен SMSAPI_TOKEN в backend/.env"}
        </strong>
        <span>
          В очереди на сервере: {status.dueCount}
          {status.skippedCount ? ` · без телефона: ${status.skippedCount}` : ""}
        </span>
        {status.lastRunAt ? (
          <small>
            Последняя запись в очереди:{" "}
            {new Date(status.lastRunAt).toLocaleString("ru-RU", {
              day: "2-digit",
              hour: "2-digit",
              minute: "2-digit",
              month: "2-digit",
            })}
          </small>
        ) : null}
      </div>

      {testError && <p role="alert">{testError}</p>}
      <div className="settings-actions-row">
        <Button
          disabled={status.loading}
          leftIcon="refresh"
          loading={status.loading}
          type="button"
          variant="secondary"
          onClick={() => onRefreshStatus?.()}>
          Обновить статус
        </Button>
        <Button leftIcon="eye" type="button" variant="secondary" onClick={handlePreview}>
          Предпросмотр
        </Button>
        <Button
          disabled={status.loading || !status.configured || status.enabled === false}
          leftIcon="message"
          type="button"
          variant="primary"
          onClick={() => onProcess?.()}>
          Поставить в очередь
        </Button>
      </div>

      <p className="text-xs text-muted">Автоматический подбор работает при открытой CRM. Сервер отправляет сообщения, уже поставленные в очередь. Предпросмотр показывает кандидатов; повторы проверяются сервером.</p>

      {preview.length > 0 ? (
        <div className="client-packages-list">
          {preview.map((item) => (
            <article className="client-package-card certificate-card" key={item.key || `${item.kind}-${item.calendarEntryId}`}>
              <div className="client-package-main">
                <strong>
                  {item.kind} · {item.client || "Клиент"}
                </strong>
                <span>
                  {item.date} · {item.time}
                </span>
                <small>{item.message || item.error || item.status}</small>
              </div>
              <div className="client-package-meta">
                <span>{item.phone || "—"}</span>
                <b>{item.status}</b>
              </div>
            </article>
          ))}
        </div>
      ) : null}

      {status.recentLog?.length ? (
        <div className="booksy-sync-error">
          <strong>Последние записи очереди</strong>
          <ul>
            {status.recentLog.slice(0, 5).map((item) => (
              <li key={item.id}>
                {item.recipient || "—"} · {item.status}
                {item.errorMessage ? ` · ${item.errorMessage}` : ""}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="settings-options settings-options-grid">
        <Field label="Тестовый телефон">
          <Input
            placeholder="600123456"
            value={testPhone}
            onChange={(event) => setTestPhone(event.target.value)}
          />
        </Field>
        <Field label="Тестовое сообщение">
          <Textarea
            rows="3"
            value={testMessage}
            onChange={(event) => setTestMessage(event.target.value)}
          />
        </Field>
      </div>
      <Button
        disabled={testing || !testPhone.trim()}
        leftIcon="message"
        loading={testing}
        type="button"
        variant="secondary"
        onClick={handleTest}>
        Отправить тестовое SMS
      </Button>

      <p className="field-hint">
        Для автоматических SMS нужен `SMSAPI_TOKEN` в `backend/.env` на Hetzner
        и PM2/cron worker `npm run notifications:process-due`. Если главный
        переключатель SMS выключен, worker пропустит очередь без отправки и без
        failed-уведомлений.
      </p>
    </section>
  );
}

export default SmsRemindersPanel;
