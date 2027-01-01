import {zodResolver} from "@hookform/resolvers/zod";
import {useEffect, useMemo, useRef} from "react";
import {useForm, useWatch} from "react-hook-form";
import {z} from "zod";
import {FieldLabel} from "./HintIcon.jsx";
import {resolveQuickMessageName} from "../utils/quickClientMessages.js";
import {AppIcon, Button, Field, Input, Select, Textarea} from "./ui/index.js";
import {CLIENT_SOURCES, getSourceOptions, UNKNOWN_SOURCE} from "../utils/acquisitionSources.js";
import {findClientDuplicateCandidates} from "../utils/clientDuplicates.js";

const optionalEmail = z
  .string()
  .trim()
  .optional()
  .or(z.literal(""))
  .refine((value) => !value || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value), {
    message: "Введите корректный email",
  });

const clientFormSchema = z.object({
  name: z.string().trim().min(1, "Укажите имя клиента"),
  messageName: z.string().optional(),
  phone: z.string().optional(),
  email: optionalEmail,
  birthday: z.string().optional(),
  instagram: z.string().optional(),
  telegram: z.string().optional(),
  source: z.string(),
  messageLanguage: z.string().min(1, "Укажите язык SMS"),
  preference: z.string().min(1, "Укажите предпочтение"),
  note: z.string().optional(),
});

export const DEFAULT_CLIENT_PREFERENCE = "Любой мастер";

// eslint-disable-next-line react-refresh/only-export-components
export function getClientPreferenceOptions(employees = [], currentPreference = "") {
  const options = [DEFAULT_CLIENT_PREFERENCE];
  const seen = new Set(options);

  employees.forEach((employee) => {
    const name = String(employee?.name ?? "").trim();

    if (!name || seen.has(name)) {
      return;
    }

    seen.add(name);
    options.push(name);
  });

  const preference = String(currentPreference ?? "").trim();
  if (preference && !seen.has(preference)) {
    options.push(preference);
  }

  return options;
}

function NewClientForm({canViewClientContacts = true, client, clients = [], employees = [], onSubmit}) {
  const formRef = useRef(null);
  const showContactFields = !client?.id || canViewClientContacts;
  const currentPreference = client?.preference ?? DEFAULT_CLIENT_PREFERENCE;
  const preferenceOptions = getClientPreferenceOptions(employees, currentPreference);
  const {
    formState: {errors, isSubmitting, isValid},
    control,
    handleSubmit,
    register,
    trigger,
  } = useForm({
    defaultValues: {
      name: client?.name ?? "",
      messageName: client?.messageName ?? "",
      phone: showContactFields ? client?.phone ?? "" : "",
      email: showContactFields ? client?.email ?? "" : "",
      birthday: client?.birthday ?? "",
      instagram: showContactFields ? client?.instagram ?? "" : "",
      telegram: showContactFields ? client?.telegram ?? "" : "",
      source: client?.id ? client.source ?? "" : client?.source ?? UNKNOWN_SOURCE,
      messageLanguage: client?.messageLanguage ?? "Польский",
      preference: currentPreference,
      note: client?.note ?? "",
    },
    mode: "onChange",
    resolver: zodResolver(clientFormSchema),
  });
  useEffect(() => {
    trigger();
  }, [trigger]);
  useEffect(() => {
    formRef.current?.scrollTo({top: 0});
  }, [client?.id]);
  const duplicateDraft = useWatch({
    control,
    name: ["name", "phone", "instagram", "telegram", "email"],
  });
  const messageName = useWatch({control,name:"messageName"});
  const duplicateCandidates = useMemo(
    () =>
      findClientDuplicateCandidates(
        clients,
        {
          instagram: duplicateDraft[2],
          name: duplicateDraft[0],
          phone: duplicateDraft[1],
          telegram: duplicateDraft[3],
          email: duplicateDraft[4],
        },
        {excludeClientId: client?.id},
      ),
    [client?.id, clients, duplicateDraft],
  );
  const existingCandidates = useMemo(() => client?.id
    ? findClientDuplicateCandidates(clients, client, {excludeClientId: client.id})
    : [], [client,clients]);
  const blockingDuplicate = duplicateCandidates.find((candidate) => candidate.isBlocking &&
    candidate.reasons.some(reason => ["телефон","email","Instagram","Telegram","точное имя"].includes(reason) &&
      !existingCandidates.some(existing=>String(existing.client.id)===String(candidate.client.id)&&existing.reasons.includes(reason))));

  const submitForm = (event) => {
    const form = event.currentTarget;
    handleSubmit(() => onSubmit(form))(event);
  };

  return (
    <section className="panel new-client-panel client-form-sheet-root">
      <div className="form-title">
        <AppIcon name="user" size="sm" />
        <h2>{client ? "Редактировать клиента" : "Новый клиент"}</h2>
      </div>
      <form ref={formRef} noValidate onSubmit={submitForm}>
        <Field error={errors.name?.message} label="Имя клиента">
          <Input
            {...register("name")}
            aria-invalid={Boolean(errors.name)}
            placeholder="Например: Наталья К."
          />
        </Field>
        {duplicateCandidates.length > 0 ? (
          <div
            className={`client-duplicate-hint ${blockingDuplicate ? "is-blocking" : ""}`}>
            <strong>
              {blockingDuplicate
                ? "Похоже, клиент уже есть"
                : "Возможные совпадения"}
            </strong>
            {duplicateCandidates.map((candidate) => (
              <span key={candidate.client.id}>
                {candidate.client.name}
                <small>{candidate.reasons.join(", ")}</small>
              </span>
            ))}
          </div>
        ) : null}
        <details className="client-message-name-options" open={Boolean(client?.messageName) || undefined}>
          <summary>Обращение в сообщениях: {resolveQuickMessageName({name: duplicateDraft[0], messageName}) || "без имени"}</summary>
          <Field label="Другое обращение (необязательно)">
            <Input {...register("messageName")} placeholder={resolveQuickMessageName({name: duplicateDraft[0]}) || "Например: Анастасия"}/>
          </Field>
        </details>
        {showContactFields ? (
          <>
            <Field label="Телефон">
              <Input
                {...register("phone")}
                placeholder="+48 000 000 000"
              />
            </Field>
            <Field error={errors.email?.message} label="Email">
              <Input
                {...register("email")}
                aria-invalid={Boolean(errors.email)}
                inputMode="email"
                placeholder="client@example.com"
              />
            </Field>
          </>
        ) : null}
        <Field label="Дата рождения">
          <Input
            {...register("birthday")}
            type="date"
          />
        </Field>
        {showContactFields ? (
          <>
            <Field label="Instagram">
              <Input
                {...register("instagram")}
                placeholder="@username или ссылка на профиль"
              />
            </Field>
            <Field label="Telegram">
              <Input
                {...register("telegram")}
                placeholder="@username"
              />
            </Field>
          </>
        ) : null}
        <div className="form-split">
          <Field error={errors.source?.message} label="Первичный источник">
            <Select {...register("source")} aria-invalid={Boolean(errors.source)}>
              {getSourceOptions(CLIENT_SOURCES, client?.id ? client.source ?? "" : client?.source).map((source) => (
                <option key={source} value={source}>{source || UNKNOWN_SOURCE}</option>
              ))}
            </Select>
          </Field>
          <Field error={errors.preference?.message} label="Предпочтение">
            <Select {...register("preference")} aria-invalid={Boolean(errors.preference)}>
              {preferenceOptions.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <div className="form-split">
          <label>
            <FieldLabel hint="Какой шаблон использовать в автоматических SMS">
              Язык SMS
            </FieldLabel>
            <Select
              {...register("messageLanguage")}
              aria-invalid={Boolean(errors.messageLanguage)}
            >
              <option>Польский</option>
              <option>Русский</option>
              <option>Английский</option>
              <option>Украинский</option>
            </Select>
            <FieldError message={errors.messageLanguage?.message} />
          </label>
        </div>
        <Field label="Комментарий">
          <Textarea
            {...register("note")}
            placeholder="Аллергии, противопоказания, пожелания"
            rows="3"
          />
        </Field>
        <Button
          className="crm-primary-action"
          disabled={!isValid || isSubmitting || Boolean(blockingDuplicate)}
          size="lg"
          type="submit"
          variant="primary">
          {isSubmitting
            ? "Сохраняем..."
            : client
              ? "Сохранить клиента"
              : "Добавить клиента"}
        </Button>
      </form>
    </section>
  );
}

function FieldError({message}) {
  return (
    <small
      aria-hidden={message ? undefined : true}
      className={`field-error ${message ? "" : "is-empty"}`.trim()}>
      {message || "\u00A0"}
    </small>
  );
}

export default NewClientForm;
