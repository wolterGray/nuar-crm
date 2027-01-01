import {findBookingService, storedBookingServiceValue} from "./calendarBookingSelection.js";
import {attachClientLink,findClientById,normalizeClientName} from "./clientLinks.js";
import {computeCertificateRedemptionAmount} from "./certificates.js";
import {toDisplayDate} from "./formatters.jsx";
import {normalizeCalendarEntryTiming} from "./calendarEntryTiming.js";
import {
  getParallelParticipantCount,
  getParallelParticipantPrices,
  isParallelService,
} from "./parallelVisits.js";
import {toVisitNumber} from "./visits.jsx";

const toCalendarMinutes = (time) => {
  const [hours, minutes] = time.split(":").map(Number);

  return hours * 60 + minutes;
};

const getServiceComboItems = (service) => {
  const items = service?.comboItems ?? service?.payload?.comboItems ?? [];
  return Array.isArray(items) ? items : [];
};

export const buildCalendarEntryFromForm = (
  form,
  {
    certificates = [],
    clientPackages,
    clientProfiles,
    createLocalId,
    editingCalendarEntry,
    lockedWaitlistClientId,
    getCalendarServiceColor,
    serviceCatalog,
  },
) => {
  const kind = form.get("kind");
  const formServiceId=form.get("serviceId");
  const sameService=kind==="visit"&&editingCalendarEntry&&String(formServiceId)===storedBookingServiceValue(editingCalendarEntry);
  const service=findBookingService(serviceCatalog,formServiceId,editingCalendarEntry);
  const packageUsageId = Number(form.get("packageUsageId")) || "";
  const certificateUsageId = form.get("certificateUsageId") || "";
  const selectedCertificate = certificates.find(
    (item) => String(item.id) === String(certificateUsageId),
  );
  const startTime = String(form.get("time") ?? "00:00");
  const endTime = String(form.get("endTime") ?? "00:00");
  const duration =
    kind === "visit"
      ? Number(form.get("duration")) || 60
      : Math.max(15, toCalendarMinutes(endTime) - toCalendarMinutes(startTime));
  const serviceVariant = service?.variants?.find(
    (variant) => Number(variant.duration) === duration,
  );
  const rawAmount = String(form.get("amount") ?? "").trim();
  const rawPaidAmount = String(form.get("paidAmount") ?? "").trim();
  const rawCashAmount = String(form.get("cashAmount") ?? "").trim();
  const rawCardAmount = String(form.get("cardAmount") ?? "").trim();
  const payment = kind === "visit" ? form.get("payment") : "";
  const isMixedPayment = payment === "Наличные + карта";
  const master = String(form.get("master") ?? "").trim();
  const standbySelected = String(form.get("secondaryMaster") ?? "") === "__standby__";
  const secondaryMaster = standbySelected ? "" : String(form.get("secondaryMaster") ?? "").trim();
  const standbyRaw = String(form.get("standbyCompensation") ?? "").trim();
  const unchangedSelection=Boolean(sameService&&master===editingCalendarEntry.master&&duration===Number(editingCalendarEntry.duration)&&standbySelected===(editingCalendarEntry.secondMasterMode==="standby")&&secondaryMaster===String(editingCalendarEntry.secondaryMaster??editingCalendarEntry.parallelEmployees?.[1]?.name??""));
  const retainedParallel=unchangedSelection&&(Boolean(editingCalendarEntry.secondaryMaster)||Number(editingCalendarEntry.parallelParticipants)>1||editingCalendarEntry.parallelEmployees?.length>1);
  const isParallel = kind === "visit" && (retainedParallel||isParallelService(service));
  const comboItems = kind === "visit" ? unchangedSelection&&Array.isArray(editingCalendarEntry.comboItems)?editingCalendarEntry.comboItems:getServiceComboItems(service) : [];
  const parallelParticipants = isParallel ? retainedParallel?Math.max(2,Number(editingCalendarEntry.parallelParticipants)||editingCalendarEntry.parallelEmployees?.length||2):getParallelParticipantCount(service) : 1;
  const parallelParticipantPrices = isParallel
    ? getParallelParticipantPrices(service, duration)
    : [];
  const parallelEmployees =
    retainedParallel&&Array.isArray(editingCalendarEntry.parallelEmployees)
      ? editingCalendarEntry.parallelEmployees
      : isParallel
      ? [master, secondaryMaster]
          .filter(Boolean)
          .slice(0, parallelParticipants)
          .map((name, index) => ({
            name,
            role: index === 0 ? "primary" : "parallel",
            shareAmount: parallelParticipantPrices[index] ?? null,
          }))
      : [];
  const requestedClientId = lockedWaitlistClientId ?? form.get("clientId");
  const requestedClient = findClientById(clientProfiles,requestedClientId);
  const editedClient = findClientById(clientProfiles,editingCalendarEntry?.clientId);
  const clientId = lockedWaitlistClientId ??
    (requestedClient && normalizeClientName(requestedClient.name)===normalizeClientName(form.get("client")) ? requestedClient.id
      : editedClient && normalizeClientName(editedClient.name)===normalizeClientName(form.get("client")) ? editedClient.id : null);
  const entryDraft = {
    id: editingCalendarEntry?.id ?? createLocalId(),
    status: editingCalendarEntry?.status ?? "scheduled",
    completedAt: editingCalendarEntry?.completedAt ?? "",
    visitId: editingCalendarEntry?.visitId ?? "",
    kind,
    date: form.get("date"),
    time: startTime,
    duration,
    master,
    secondaryMaster: isParallel ? secondaryMaster : "",
    secondMasterMode: isParallel && standbySelected ? "standby" : "",
    ...(form.has("standbyCompensation") || (!standbySelected && Object.hasOwn(editingCalendarEntry ?? {}, "standbyCompensation")) ? {standbyCompensation: isParallel && standbySelected && standbyRaw !== "" ? Number(standbyRaw.replace(",", ".")) : null} : {}),
    parallelEmployees,
    parallelParticipants,
    title: kind === "visit" ? "" : String(form.get("title") ?? "").trim(),
    client: kind === "visit" ? form.get("client") : "",
    ...(kind === "visit" && clientId ? {clientId} : {}),
    serviceId: kind === "visit" ? sameService?editingCalendarEntry.serviceId??"":Number(formServiceId) : "",
    service: kind === "visit" ? sameService?editingCalendarEntry.service??service?.name??"":service?.name??"" : "",
    comboItems,
    amount:
      kind === "visit"
        ? rawAmount === ""
          ? unchangedSelection&&String(editingCalendarEntry.amount??"").trim()==="" ? editingCalendarEntry.amount??"" : toVisitNumber(serviceVariant?.price)
          : toVisitNumber(rawAmount)
        : 0,
    payment,
    packageUsageId,
    packageName:
      clientPackages.find((item) => item.id === packageUsageId)?.packageName ?? "",
    packageSessionsUsed: packageUsageId ? 1 : 0,
    certificateUsageId,
    certificateCode: selectedCertificate?.code ?? "",
    certificateAmountUsed:
      kind === "visit" && form.get("payment") === "Сертификат"
        ? computeCertificateRedemptionAmount(
            selectedCertificate,
            Math.max(0, (rawAmount === ""
              ? toVisitNumber(serviceVariant?.price)
              : toVisitNumber(rawAmount)) * (1 - toVisitNumber(form.get("discount")) / 100)),
          )
        : 0,
    tip: kind === "visit" ? toVisitNumber(form.get("tip")) : 0,
    extra: kind === "visit" ? toVisitNumber(form.get("extra")) : 0,
    debt: kind === "visit" ? toVisitNumber(form.get("debt")) : 0,
    discount: kind === "visit" ? toVisitNumber(form.get("discount")) : 0,
    cashAmount:
      kind === "visit" && isMixedPayment && rawCashAmount !== ""
        ? toVisitNumber(rawCashAmount)
        : "",
    cardAmount:
      kind === "visit" && isMixedPayment && rawCardAmount !== ""
        ? toVisitNumber(rawCardAmount)
        : "",
    paidAmount:
      kind === "visit"
        ? isMixedPayment
          ? toVisitNumber(rawCashAmount) + toVisitNumber(rawCardAmount)
          : rawPaidAmount !== ""
            ? toVisitNumber(rawPaidAmount)
            : ""
        : "",
    ...(kind === "visit" ? {
      bookingChannel: String(form.get("bookingChannel") ?? editingCalendarEntry?.bookingChannel ?? "").trim(),
      ...Object.fromEntries(["externalSource", "externalMessageId", "externalBookingId", "externalMessageIds", "externalMessageReceivedAt"].filter((key) => editingCalendarEntry?.[key] != null).map((key) => [key, editingCalendarEntry[key]])),
    } : {}),
    commissionType:
      kind === "visit"
        ? String(form.get("commissionType") ?? "Без комиссии")
        : "Без комиссии",
    color:
      kind === "visit"
        ? getCalendarServiceColor({
            kind,
            serviceId: form.get("serviceId"),
            service: sameService?editingCalendarEntry.service??service?.name:service?.name,
            color: form.get("color"),
          })
        : form.get("color") || "#748091",
    note: String(form.get("note") ?? "").trim(),
  };
  const linkedEntryDraft =
    kind === "visit" ? attachClientLink(clientProfiles, entryDraft) : entryDraft;

  return normalizeCalendarEntryTiming(linkedEntryDraft, editingCalendarEntry);
};

export const buildJournalVisitUpdateFromEntry = (
  previousVisit,
  entry,
  clientProfiles,
) =>
  attachClientLink(clientProfiles, {
    ...previousVisit,
    expectedUpdatedAt: previousVisit?.updatedAt,
    date: toDisplayDate(entry.date),
    client: entry.client,
    clientId: entry.clientId,
    master: entry.master,
    secondaryMaster: entry.secondaryMaster || "",
    secondMasterMode: entry.secondMasterMode || "",
    ...(Object.hasOwn(entry,"standbyCompensation") ? {standbyCompensation:entry.standbyCompensation ?? null} : {}),
    parallelEmployees: Array.isArray(entry.parallelEmployees) ? entry.parallelEmployees : [],
    parallelParticipants: entry.parallelParticipants || 1,
    service: entry.service,
    comboItems: Array.isArray(entry.comboItems) ? entry.comboItems : [],
    duration: entry.duration,
    amount: entry.amount,
    payment: entry.payment || "Не указано",
    packageUsageId: entry.packageUsageId || "",
    packageName: entry.packageName || "",
    packageSessionsUsed: entry.packageSessionsUsed || 0,
    certificateUsageId: entry.certificateUsageId || "",
    certificateCode: entry.certificateCode || "",
    certificateAmountUsed: entry.certificateAmountUsed || 0,
    tip: entry.tip,
    commissionType: entry.commissionType || "Без комиссии",
    bookingChannel: entry.bookingChannel ?? previousVisit?.bookingChannel,
    extra: entry.extra,
    debt: entry.debt,
    discount: entry.discount,
    paidAmount: entry.paidAmount ?? "",
    cashAmount: entry.cashAmount ?? "",
    cardAmount: entry.cardAmount ?? "",
    note: entry.note || "",
  });
