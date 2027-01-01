import "./WaitlistPanel.css";
import {useState} from "react";
import ClientAutocomplete from "./ClientAutocomplete.jsx";
import {FieldLabel} from "./HintIcon.jsx";
import {normalizeClientName} from "../utils/clientLinks.js";
import {Button, Field, Input, Select, Textarea} from "./ui/index.js";

function getInitialClientName(clientProfiles, defaults, editingEntry) {
  if (editingEntry?.clientName) {
    return editingEntry.clientName;
  }

  if (defaults?.clientId) {
    return (
      clientProfiles.find(
        (client) => String(client.id) === String(defaults.clientId),
      )?.name ?? ""
    );
  }

  return defaults?.clientName ?? "";
}

function WaitlistForm({
  clientProfiles,
  defaults = null,
  editingEntry = null,
  employees = [],
  serviceCatalog = [],
  onClose,
  onSubmit,
}) {
  const [clientName, setClientName] = useState(() =>
    getInitialClientName(clientProfiles, defaults, editingEntry),
  );
  const [selectedClientId,setSelectedClientId] = useState(defaults?.clientId ?? null);
  const [preferredDate, setPreferredDate] = useState(
    editingEntry?.preferredDate ?? defaults?.preferredDate ?? "",
  );
  const [preferredMaster, setPreferredMaster] = useState(
    editingEntry?.preferredMaster ?? defaults?.preferredMaster ?? "",
  );
  const [preferredService, setPreferredService] = useState(
    editingEntry?.preferredService ?? defaults?.preferredService ?? "",
  );
  const [preferredTimeFrom, setPreferredTimeFrom] = useState(
    editingEntry?.preferredTimeFrom ?? defaults?.preferredTimeFrom ?? "",
  );
  const [preferredTimeTo, setPreferredTimeTo] = useState(
    editingEntry?.preferredTimeTo ?? defaults?.preferredTimeTo ?? "",
  );
  const [note, setNote] = useState(editingEntry?.note ?? defaults?.note ?? "");

  const [saving, setSaving] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const selectedProfile = selectedClientId != null
    ? clientProfiles.find((client) => String(client.id) === String(selectedClientId))
    : null;
  const matches = clientProfiles.filter((client) => normalizeClientName(client.name) === normalizeClientName(clientName));
  const invalidTime = Boolean(preferredTimeFrom && preferredTimeTo && preferredTimeFrom >= preferredTimeTo);
  const handleSubmit = async (event) => {
    event.preventDefault();
    if (saving || invalidTime) return;
    if (!editingEntry && selectedClientId != null && !selectedProfile) {
      setSubmitError("Выбранный профиль больше недоступен. Выберите клиента снова.");
      return;
    }
    if (!editingEntry && !selectedProfile && matches.length !== 1) {
      setSubmitError(matches.length > 1 ? "Есть несколько клиентов с таким именем. Уточните профиль в базе." : "Выберите клиента из базы.");
      return;
    }
    const client = editingEntry ? clientProfiles.find((item) => String(item.id) === String(editingEntry.clientId)) : selectedProfile ?? matches[0];
    setSaving(true);
    setSubmitError("");
    try { await onSubmit?.({
      client,
      note,
      preferredDate,
      preferredMaster,
      preferredService,
      preferredTimeFrom,
      preferredTimeTo,
    }); } finally {setSaving(false);}
  };

  return (
    <form className="modal-form waitlist-compact-form" onSubmit={handleSubmit}>
      <Field label="Клиент">
        <ClientAutocomplete
          clients={clientProfiles}
          distinguishClients
          disabled={Boolean(editingEntry)}
          id="waitlist-client-options"
          required={!editingEntry}
          value={clientName}
          onChange={(event) => {setClientName(event.target.value);setSelectedClientId(event.target.clientId ?? null);setSubmitError("");}}
        />
      </Field>
      <label>
        <FieldLabel hint="Пусто — любая дата">Желаемая дата</FieldLabel>
        <Input
          type="date"
          value={preferredDate}
          onChange={(event) => setPreferredDate(event.target.value)}
        />
      </label>
      <div className="waitlist-form-pair">
      <Field label="Мастер">
        <Select
          value={preferredMaster}
          onChange={(event) => setPreferredMaster(event.target.value)}>
          <option value="">Любой мастер</option>
          {employees.map((employee) => (
            <option key={employee.id} value={employee.name}>
              {employee.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Услуга">
        <Select
          value={preferredService}
          onChange={(event) => setPreferredService(event.target.value)}>
          <option value="">Любая услуга</option>
          {serviceCatalog.map((service) => (
            <option key={service.id} value={service.name}>
              {service.name}
            </option>
          ))}
        </Select>
      </Field>
      </div>
      <div className="waitlist-form-pair">
        <Field label="Время от">
          <Input
            type="time"
            value={preferredTimeFrom}
            onChange={(event) => setPreferredTimeFrom(event.target.value)}
          />
        </Field>
        <Field label="Время до">
          <Input
            type="time"
            value={preferredTimeTo}
            onChange={(event) => setPreferredTimeTo(event.target.value)}
          />
        </Field>
      </div>
      {invalidTime ? <p className="text-xs text-danger" role="alert">Конец интервала должен быть позже начала.</p> : null}
      <Field label="Комментарий">
        <Textarea
          rows="3"
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
      </Field>
      {submitError ? <p className="text-xs text-danger" role="alert">{submitError}</p> : null}
      <div className="modal-actions">
        <Button type="button" variant="secondary" onClick={onClose}>
          Отмена
        </Button>
        <Button type="submit" variant="primary" disabled={saving || invalidTime}>
          {saving ? "Сохраняем…" : editingEntry ? "Сохранить" : "Добавить"}
        </Button>
      </div>
    </form>
  );
}

export default WaitlistForm;
