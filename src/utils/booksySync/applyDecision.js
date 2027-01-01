import {getBookingDurationOptions, getEligibleBookingMasters} from "../calendarBookingSelection.js";
import {normalizeClientPhone} from "../clientDuplicates.js";
import {isFutureVisitDate, normalizeCalendarEntryDate} from "../dateUtils.js";
import {getEntryMasters, isParallelService} from "../parallelVisits.js";
import {booksyClientIdentity, hasBooksyIdentity} from "./identity.js";
import {normalizeBooksyText} from "./booksyGmailParser.js";

const failure = (action, reason, message) => ({applied: false, log: {action, result: "error", details: {reason, message}}});
const complete = (action, extra = {}) => ({applied: true, log: {action, result: "success"}, ...extra});
const byId = (left, right) => String(left) === String(right);
const timeKey = value => /^\d{1,2}:\d{2}$/.test(String(value ?? "")) ? String(value).padStart(5,"0") : "";
const validTime = value => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(timeKey(value));
const minutes = value => {const [h,m] = timeKey(value).split(":").map(Number); return h*60+m;};
const hasFinancialState = entry => Boolean(entry.visitId || entry.completedAt ||
  Number(entry.paidAmount)>0 || Number(entry.cashAmount)>0 || Number(entry.cardAmount)>0 || Number(entry.tip)>0 || Number(entry.extra)>0 || Number(entry.debt)>0 || entry.packageUsageId || entry.certificateUsageId ||
  entry.pendingEmployeeEarnings?.length || entry.employeeEarnings?.length || entry.employeeEarning ||
  getEntryMasters(entry).length>1 || Number(entry.parallelParticipants)>1);
const sameSlot = (entry, event) => normalizeCalendarEntryDate(entry.date) === event.appointment_date && timeKey(entry.time) === timeKey(event.start_time);
const matchesKnownDetails = (entry,event) => (!event.staff_name || normalizeBooksyText(entry.master)===normalizeBooksyText(event.staff_name)) &&
  (!event.service_name || normalizeBooksyText(entry.service)===normalizeBooksyText(event.service_name)) &&
  (!event.end_time || Number(entry.duration)===Number(event.duration_minutes));
const messageKey = event => String(event.gmail_message_id ?? "").trim();

export const hasAppliedBooksyMessage = (entry, messageId) => Boolean(messageId && entry.kind==="visit" && entry.restricted!==true && entry.externalSource==="Booksy" &&
  [entry.externalMessageId, ...(Array.isArray(entry.externalMessageIds) ? entry.externalMessageIds : [])].includes(messageId));

// Produce a reviewed operation only. No local optimistic writes; the caller
// must persist it through the ordinary guarded CRM APIs before retiring mail.
export const applyBooksySyncDecision = (event, {
  action, calendarEntries = [], clientProfiles = [], employees = [],
  getCalendarServiceColor, linkedCalendarEntryId = null, reviewedUpdatedAt = null, commissionType = "",
  now = new Date(),
}) => {
  if (action === "ignore") return {applied: false, log: {action, result: "skipped"}};
  if (!["create","update","cancel","link"].includes(action)) return failure(action,"invalid_action","Неизвестное действие.");
  const messageId = messageKey(event);
  if (!/^[A-Za-z0-9._:-]{1,100}$/.test(messageId)) return failure(action,"missing_message","Нет идентификатора письма. Обновите импорт.");
  const already = calendarEntries.find(entry => hasAppliedBooksyMessage(entry, messageId));
  if (already) return complete(action,{operation:"replay",entry:already});
  const identity = booksyClientIdentity(event, clientProfiles);
  const targetId = linkedCalendarEntryId ?? event.linked_calendar_entry_id;
  const target = targetId ? calendarEntries.find(entry => byId(entry.id,targetId)) : null;
  const date = event.appointment_date;
  const time = timeKey(event.start_time);
  if (action !== "create") {
    if (!target || target.kind !== "visit" || target.restricted) return failure(action,"entry_not_found","Запись не найдена. Выберите её после обновления списка.");
    if (!hasBooksyIdentity(target,identity)) return failure(action,"identity_mismatch","Не удалось однозначно подтвердить клиента по контактам. Проверьте визит вручную.");
    if (!reviewedUpdatedAt || target.updatedAt !== reviewedUpdatedAt) return failure(action,"stale_target","Запись изменилась. Обновите список и проверьте её снова.");
    if (action === "link") {
      if (!sameSlot(target,event) || !matchesKnownDetails(target,event) || !["new","confirmed"].includes(event.status) || ["cancelled","no_show"].includes(target.status)) return failure(action,"link_mismatch","Связать можно только совпадающую запись о бронировании.");
      return complete(action,{operation:"link",entry:target});
    }
    const arrived = Date.parse(event.received_at);
    const previous = Date.parse(target.externalMessageReceivedAt);
    if (!Number.isFinite(arrived) || (Number.isFinite(previous) && arrived<=previous)) return failure(action,"older_message","Письмо устарело или его дата неизвестна. Проверьте визит вручную.");
    if (hasFinancialState(target) || !["scheduled","confirmed","planned","booked"].includes(target.status) || !isFutureVisitDate(target,now)) return failure(action,"settled_or_elapsed","Визит уже начался, завершён, начислен или требует отдельной проверки. Измените его в карточке вручную.");
    if (action === "cancel") {
      if (event.status !== "cancelled" || !sameSlot(target,event) || !matchesKnownDetails(target,event)) return failure(action,"cancel_slot_mismatch","Дата или время отмены не совпадают с выбранным визитом.");
    } else if (event.status!=="changed") {
      return failure(action,"not_change","Для этого письма нельзя изменить существующую запись.");
    }
  } else {
    if (!["Без комиссии","Booksy 45%"].includes(commissionType)) return failure(action,"commission_unknown","Укажите, обычная это запись Booksy или Boost.");
    if (!["new","confirmed"].includes(event.status)) return failure(action,"not_booking","Перенос или отмену нельзя внести как новую запись.");
    if (target || calendarEntries.some(entry => sameSlot(entry,event) &&
      (hasBooksyIdentity(entry,identity) || normalizeBooksyText(entry.client) === normalizeBooksyText(event.client_name)) &&
      !["cancelled","no_show"].includes(entry.status))) return failure(action,"existing_visit","В графике уже есть похожая запись. Проверьте её, чтобы не создать дубль.");
    if (identity.ambiguous) return failure(action,"ambiguous_client","Найден неоднозначный клиент. Сначала проверьте его карточку.");
    if (calendarEntries.some(entry => hasBooksyIdentity(entry,identity) &&
      Number.isFinite(Date.parse(entry.externalMessageReceivedAt)) &&
      Date.parse(entry.externalMessageReceivedAt)>Date.parse(event.received_at))) {
      return failure(action,"older_message","Есть более свежее письмо по этому клиенту. Проверьте график, прежде чем добавлять запись.");
    }
  }
  const tracking = {
    externalSource: "Booksy",
    externalMessageId: messageId,
    externalMessageIds: [...new Set([...(Array.isArray(target?.externalMessageIds) ? target.externalMessageIds : []),target?.externalMessageId,messageId].filter(Boolean))],
    externalMessageReceivedAt: event.received_at ?? "",
  };
  if (action === "cancel") {
    const {payload: _payload, ...rest} = target;
    void _payload;
    return complete(action,{operation:"update",entry:{...rest,...tracking,status:"cancelled",expectedUpdatedAt:reviewedUpdatedAt,allowConflict:false}});
  }
  if (!date || normalizeCalendarEntryDate(date)!==date || !validTime(time) || !isFutureVisitDate({date,time},now)) return failure(action,"invalid_time","Нужны корректная дата и время будущего визита.");
  const service = event.services?.find(item => normalizeBooksyText(item.name) === normalizeBooksyText(event.service_name));
  const master = getEligibleBookingMasters(employees,service).find(item => String(item.status??"").trim()!=="Архив" && normalizeBooksyText(item.name) === normalizeBooksyText(event.staff_name));
  const duration = Number(event.duration_minutes);
  if (!service || !master || isParallelService(service) || service.comboItems?.length || service.payload?.comboItems?.length || String(service.status??"").trim()==="Архив" || !validTime(event.end_time) ||
      minutes(event.end_time)-minutes(time)!==duration || !getBookingDurationOptions(service).includes(duration) ||
      event.price===null || event.price===undefined || event.price==="" || !Number.isFinite(Number(event.price)) || Number(event.price)<0) {
    return failure(action,"incomplete_booking","Услуга, мастер, длительность или цена требуют ручной проверки в календаре.");
  }
  const name = String(event.client_name ?? "").trim();
  if (!name || !Number.isFinite(Date.parse(event.received_at))) return failure(action,"incomplete_client","Не удалось проверить имя клиента или дату письма.");
  const client = identity.client;
  if (!client && !normalizeClientPhone(event.client_phone) && !/^[^\s@*•]+@[^\s@*•]+\.[^\s@*•]+$/.test(String(event.client_email??"").trim())) return failure(action,"missing_contact","В письме не распознаны контакты. Добавьте клиента вручную.");
  const clientDraft = client ? null : {
    name, phone: normalizeClientPhone(event.client_phone) ? String(event.client_phone).trim() : "",
    email: String(event.client_email ?? "").trim(), source:"Booksy", preference:master.name, status:"Новый",
    messageLanguage:"Польский", tags:"Booksy",
  };
  if (target && Number(target.discount)>0 && (Number(target.amount)!==Number(event.price) || String(target.serviceId)!==String(service.id))) return failure(action,"discounted_visit","В визите уже есть скидка. Измените условия вручную.");
  const existing = target ?? {};
  const {payload: _payload, ...rest} = existing;
  void _payload;
  const entry = {
    ...rest, ...tracking,
    kind:"visit", date,time,duration,master:master.name,
    status: event.status==="confirmed" ? "confirmed" : target?.status==="confirmed" ? "confirmed" : "scheduled",
    serviceId:service.id,service:service.name,client:client?.name ?? name,clientId:client?.id ?? "",
    amount:Number(event.price),payment:target?.payment || "Не указано",
    commissionType:target ? (target.commissionType || "Без комиссии") : commissionType,
    bookingChannel:target?.bookingChannel || (commissionType==="Booksy 45%" ? "Booksy Boost" : "Booksy"),
    note:target?.note || event.client_note || "",
    color:getCalendarServiceColor({kind:"visit",serviceId:service.id,service:service.name,color:target?.color}),
    allowConflict:false,
    ...(target ? {expectedUpdatedAt:reviewedUpdatedAt} : {}),
  };
  return complete(action,{operation:target?"update":"create",entry,clientDraft});
};
