import {getClientMessageName} from "./clientMessageName.js";
import {findClientByName} from "./clientLinks.js";
import {normalizeCalendarEntryDate, formatAppDate} from "./dateUtils.js";
import {resolveClientMessageLanguage} from "./messageTemplates.js";
import {updateStudioBrand} from "./studioBrand.js";

export const QUICK_MESSAGE_LANGUAGES = [
  {code: "pl", label: "PL", name: "Польский"},
  {code: "ru", label: "RU", name: "Русский"},
  {code: "ua", label: "UA", name: "Украинский"},
  {code: "en", label: "EN", name: "Английский"},
];

export const quickMessageLanguage = client =>
  QUICK_MESSAGE_LANGUAGES.find(item => item.name === resolveClientMessageLanguage(client))?.code || "pl";

const warsawDate = date => new Intl.DateTimeFormat("sv-SE", {timeZone: "Europe/Warsaw", year: "numeric", month: "2-digit", day: "2-digit"}).format(date);
const warsawTime = date => new Intl.DateTimeFormat("en-GB", {timeZone: "Europe/Warsaw", hour: "2-digit", minute: "2-digit", hourCycle: "h23"}).format(date);

function dayWord(date, now, language) {
  const today = warsawDate(now);
  const tomorrowDate = new Date(today + "T12:00:00Z");
  tomorrowDate.setUTCDate(tomorrowDate.getUTCDate() + 1);
  const tomorrow = warsawDate(tomorrowDate);
  const words = {pl:["dzisiaj","jutro"],ru:["сегодня","завтра"],ua:["сьогодні","завтра"],en:["today","tomorrow"]}[language];
  return date === today ? words[0] : date === tomorrow ? words[1] : formatAppDate(date);
}

export const resolveQuickMessageName = client => {
  const name = getClientMessageName(client);
  // Temporary booking labels are not a person's name.
  return /^(гость|гостя|подруга|клиент|клиентка|guest|gość|gosc|unknown|неизвестно|без)$/iu.test(name) || /^\d+$/.test(name) ? "" : name;
};

export const quickStudioAddress = settings => {
  const address = String(settings?.studioAddress || "").trim();
  // Złota 44 is the obsolete factory default, never a NUARR destination.
  return !address || /z[lł]ota\s*44/i.test(address) ? "ul. Świętojerska 5/7, Warszawa" : address;
};

export function appointmentBelongsToClient(entry, client, clients) {
  if (!entry || !client || entry.restricted || entry.kind !== "visit") return false;
  if (entry.clientId != null && String(entry.clientId) !== "") return String(entry.clientId) === String(client.id);
  return String(findClientByName(clients, entry.client || entry.clientName)?.id) === String(client.id);
}

export function canPrepareAppointmentMessage(entry, now = new Date()) {
  if (!entry || entry.kind !== "visit" || entry.restricted) return false;
  if (!["","scheduled","planned","booked","confirmed"].includes(String(entry.status ?? "").toLowerCase())) return false;
  const date = normalizeCalendarEntryDate(entry.date);
  const time = String(entry.time || entry.startTime || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time) || !formatAppDate(date)) return false;
  return date > warsawDate(now) || (date === warsawDate(now) && time >= warsawTime(now));
}

export function getQuickMessageAppointments(client, entries, clients, now = new Date()) {
  return (entries || []).filter(entry => appointmentBelongsToClient(entry, client, clients) && canPrepareAppointmentMessage(entry, now))
    .sort((a,b) => (normalizeCalendarEntryDate(a.date) + (a.time || a.startTime)).localeCompare(normalizeCalendarEntryDate(b.date) + (b.time || b.startTime)));
}

export const quickServiceLabel = (appointment, services = []) =>
  String(appointment?.service || appointment?.serviceName || services.find(service => appointment?.serviceId != null && String(service.id) === String(appointment.serviceId))?.name || "").trim();

export function quickMessageContext({language="pl",client,appointment,settings={},services=[],now=new Date(),messageName}) {
  const name = messageName ?? resolveQuickMessageName(client);
  const studio = updateStudioBrand(settings.studioName?.trim()) || "NUARR";
  const greeting = ({pl:"Dzień dobry",ru:"Здравствуйте",ua:"Доброго дня",en:"Hello"}[language] || "Dzień dobry") + (name ? ", " + name : "") + "!";
  const context = {client_name:name, greeting, studio_address:quickStudioAddress(settings), studio_name:studio, review_url:settings.reviewPrimaryUrl || settings.reviewGoogleUrl || settings.reviewBooksyUrl || ""};
  if (appointment && appointment.kind==="visit" && !appointment.restricted) {
    const date=normalizeCalendarEntryDate(appointment.date);
    context.appointment_date=formatAppDate(date);
    context.appointment_day=date && dayWord(date,now,language);
    context.appointment_time=appointment.time || appointment.startTime || "";
    context.service_name=quickServiceLabel(appointment,services);
    context.master_name=appointment.master || appointment.masterName || "";
    context.duration=appointment.duration ? String(appointment.duration) : "";
    context.price=appointment.amount != null && appointment.amount!=="" ? String(appointment.amount)+" zł" : "";
  }
  return context;
}

export const getQuickMessagePhone = client => {
  const phone = String(client?.phone || "").replace(/[^\d+]/g, "");
  return /^\+?\d{7,15}$/.test(phone) ? phone : "";
};
