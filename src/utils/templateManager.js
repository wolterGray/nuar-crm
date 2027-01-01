import {toDisplayDate} from "./formatters.jsx";

import {updateStudioBrand} from "./studioBrand.js";
import {getClientMessageName} from "./clientMessageName.js";
import {quickStudioAddress} from "./quickClientMessages.js";
import {findClientByName} from "./clientLinks.js";

export const TEMPLATE_CATEGORIES = [
  {id: "all", label: "Все", shortLabel: "Все", icon: "messageText"},
  {id: "booking_confirmation", label: "Запись и подтверждение", shortLabel: "Запись", icon: "calendarClock"},
  {id: "reminders", label: "Напоминания", shortLabel: "Напоминания", icon: "bell"},
  {id: "reschedule_cancel", label: "Перенос и отмена", shortLabel: "Перенос", icon: "calendarRange"},
  {id: "post_visit", label: "После визита", shortLabel: "Отзывы", icon: "sparkles"},
  {id: "reactivation", label: "Возвращение клиентов", shortLabel: "Возврат", icon: "rotateCcw"},
  {id: "promotions", label: "Предложения и акции", shortLabel: "Акции", icon: "gift"},
  {id: "other", label: "Прочее", shortLabel: "Прочее", icon: "message"},
];

export const TEMPLATE_LANGUAGES = [
  {code: "pl", label: "PL", name: "Польский"},
  {code: "ru", label: "RU", name: "Русский"},
  {code: "ua", label: "UA", name: "Украинский"},
  {code: "en", label: "EN", name: "Английский"},
];

export const DYNAMIC_VARIABLES = [
  {key: "{client_name}", label: "Имя клиента", sample: "Анна", hint: "Имя клиента"},
  {key: "{appointment_date}", label: "Дата записи", sample: "24.10.2026", hint: "Дата визита"},
  {key: "{appointment_time}", label: "Время записи", sample: "14:30", hint: "Время начала"},
  {key: "{service_name}", label: "Услуга", sample: "Masaż relaksacyjny całego ciała", hint: "Название услуги"},
  {key: "{master_name}", label: "Мастер", sample: "Natali", hint: "Имя массажиста"},
  {key: "{duration}", label: "Длительность", sample: "60 мин", hint: "Продолжительность сеанса"},
  {key: "{price}", label: "Стоимость", sample: "220 zł", hint: "Стоимость процедуры"},
  {key: "{studio_address}", label: "Адрес студии", sample: "ul. Świętojerska 5/7, Warszawa", hint: "Адрес массажной студии"},
  {key: "{studio_name}", label: "Студия", sample: "NUARR", hint: "Название студии"},
];

export const VARIABLE_ALIASES = {
  "{name}": "{client_name}",
  "{date}": "{appointment_date}",
  "{time}": "{appointment_time}",
  "{service}": "{service_name}",
  "{master}": "{master_name}",
  "{address}": "{studio_address}",
  "{studio}": "{studio_name}",
};

export const DEFAULT_DEMO_CONTEXT = {
  client_name: "Анна Ковальска",
  appointment_date: "24.10.2026",
  appointment_time: "14:30",
  service_name: "Masaż relaksacyjny całego ciała",
  master_name: "Natali",
  duration: "60 мин",
  price: "220 zł",
  studio_address: "ul. Świętojerska 5/7, Warszawa",
  studio_name: "NUARR",
};

export const mapPurposeToCategory = (purpose) => {
  if (!purpose) return "other";
  const p = String(purpose).toLowerCase();
  if (p.includes("booking") || p.includes("confirm") || p.includes("waitlist")) return "booking_confirmation";
  if (p.includes("24h") || p.includes("2h") || p.includes("reminder")) return "reminders";
  if (p.includes("review")) return "post_visit";
  if (p.includes("inactive")) return "reactivation";
  if (p.includes("promo") || p.includes("package")) return "promotions";
  if (p.includes("reschedule") || p.includes("cancel")) return "reschedule_cancel";
  return "other";
};

export const normalizeTemplate = (template) => {
  if (!template) return null;
  const payload = template.payload || {};
  const rawTranslations = payload.translations || template.translations || {};

  const translations = {
    pl: String(rawTranslations.pl || (template.language === "Польский" ? template.body : "") || "").trim(),
    ru: String(rawTranslations.ru || (template.language === "Русский" ? template.body : "") || "").trim(),
    ua: String(rawTranslations.ua || (template.language === "Украинский" ? template.body : "") || "").trim(),
    en: String(rawTranslations.en || (template.language === "Английский" ? template.body : "") || "").trim(),
  };

  // If no translations but body exists, put into pl or default
  if (!translations.pl && !translations.ru && !translations.ua && !translations.en && template.body) {
    translations.pl = String(template.body).trim();
  }

  for (const language of Object.keys(translations)) {
    translations[language] = updateStudioBrand(translations[language]);
  }

  const category = payload.category || template.category || mapPurposeToCategory(template.purpose);
  const archived = Boolean(payload.archived || template.archived);

  return {
    ...template,
    name: updateStudioBrand(template.name),
    subject: updateStudioBrand(template.subject),
    category,
    archived,
    translations,
    body: translations.pl || translations.ru || translations.ua || translations.en || template.body || "",
    channel: template.channel || "SMS",
  };
};

// Do not inject virtual defaults: persisted templates remain the only source of truth.
export const normalizeTemplateList = (rawList = []) =>
  Array.isArray(rawList) ? rawList.map(normalizeTemplate).filter(Boolean) : [];

export const substituteVariables = (text = "", context = {}) => {
  if (!text) return {text: "", missing: []};

  let normalizedText = text;
  for (const [legacy, canonical] of Object.entries(VARIABLE_ALIASES)) {
    normalizedText = normalizedText.replaceAll(legacy, canonical);
  }

  const missing = [];
  const rendered = normalizedText.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key) => {
    const canonicalKey = `{${key}}`;
    const val = context[key];
    if (val !== undefined && val !== null && String(val).trim() !== "") {
      return String(val);
    }
    if (DYNAMIC_VARIABLES.some((v) => v.key === canonicalKey)) {
      missing.push(canonicalKey);
      return match;
    }
    return match;
  });

  return {
    text: rendered,
    missing: [...new Set(missing)],
  };
};

export const buildClientContext = (client, appointment = null, appSettings = {}) => {
  const context = {
    client_name: getClientMessageName(client),
    studio_address: quickStudioAddress(appSettings),
    studio_name: updateStudioBrand(appSettings?.studioName) || "NUARR",
  };

  if (appointment) {
    const rawDate = appointment.date || appointment.appointmentDate;
    context.appointment_date = rawDate ? toDisplayDate(rawDate) : "";
    context.appointment_time = appointment.time || appointment.start || appointment.appointmentTime || "";
    context.service_name = appointment.service || appointment.serviceName || "";
    context.master_name = appointment.master || appointment.masterName || "";
    context.duration = appointment.duration ? `${appointment.duration} мин` : "60 мин";
    context.price = appointment.price || appointment.amount ? `${appointment.price || appointment.amount} zł` : "";
  }

  return context;
};

export const findClientAppointments = (client, calendarEntries = [], clients = [client]) => {
  if (!client || !Array.isArray(calendarEntries)) return [];
  const clientName = String(client.name || "").trim().toLowerCase();
  const clientId = client.id ? String(client.id) : null;

  return calendarEntries
    .filter((entry) => {
      if (!entry) return false;
      if (entry.restricted) return false;
      if (clientId && entry.clientId != null && String(entry.clientId) !== "") return String(entry.clientId) === clientId;
      const entryClient = String(entry.client || entry.clientName || "").trim().toLowerCase();
      return Boolean(clientName && entryClient === clientName && String(findClientByName(clients, entry.client || entry.clientName)?.id) === clientId);
    })
    .sort((a, b) => {
      const dateA = String(a.date || "");
      const dateB = String(b.date || "");
      return dateB.localeCompare(dateA);
    });
};
