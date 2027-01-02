import {bookingInitialMaster, bookingInitialPayment, chooseBookingDuration, getBookingDurationOptions, getLegacyPackageDuration, getEligibleBookingMasters, findBookingService, storedBookingServiceValue} from "../utils/calendarBookingSelection.js";
import {getWaitlistUrgency} from "../utils/waitlist.js";
import {BOOKING_CHANNELS, getBookingChannel, getSourceOptions} from "../utils/acquisitionSources.js";
import {useCallback, useEffect, useMemo, useRef, useState} from "react";
import {zodResolver} from "@hookform/resolvers/zod";
import {Controller, useForm, useWatch} from "react-hook-form";
import {z} from "zod";
import {getUpcomingBirthday} from "../utils/clientAlerts.js";
import {isRedeemableClientPackage} from "../utils/clientPackages.js";
import {getActiveCertificatesForClient} from "../utils/certificates.js";
import ClientAutocomplete from "./ClientAutocomplete.jsx";
import {getInlineBookingClient, isBookingPhoneQuery, matchesBookingClientLookup, normalizeBookingClientQuery} from "../utils/bookingClientLookup.js";
import {findClientDuplicateCandidates} from "../utils/clientDuplicates.js";
import {paymentMethods} from "../constants/paymentMethods.js";
import {matchesClientRecord,findClientById,findClientByName,normalizeClientName} from "../utils/clientLinks.js";
import {getPackagePlannedProgressLabel} from "../utils/packages.jsx";
import {isParallelService} from "../utils/parallelVisits.js";
import {isServiceAssignedToEmployee} from "../utils/serviceAssignments.js";
import {calculateSiteBookingPrice} from "../utils/siteBookingPricing.js";
import {FieldLabel} from "./HintIcon.jsx";
import {toVisitNumber} from "../utils/visits.jsx";
import {formatMoney, getDaysSinceDisplayDate, toDisplayDate} from "../utils/formatters.jsx";
import {Button, Input, Select, Textarea, AppIcon} from "./ui/index.js";
import QuickBookingSlots from "./QuickBookingSlots.jsx";

const DEFAULT_ENTRY_COLOR = "#748091";
const fallbackColors = ["#4f8edc", "#8b6fd6", "#45a873", "#d78a42", "#c75b78"];
const toMinutes = (time) => {
  const [hours, minutes] = String(time ?? "00:00").split(":").map(Number);
  return hours * 60 + minutes;
};
const toTime = (minutes) =>
  `${String(Math.floor(minutes / 60) % 24).padStart(2, "0")}:${String(
    minutes % 60,
  ).padStart(2, "0")}`;
const toCompactDate = (value) => {
  const [year, month, day] = String(value ?? "").split("-");

  return year && month && day ? `${day}.${month}.${year}` : "Выберите дату";
};
const toCompactTime = (value) => String(value ?? "").slice(0, 5) || "--:--";
const optionalMoneyField = z.union([z.string(), z.number(), z.literal("")]).optional();
const calendarEntrySchema = z
  .object({
    kind: z.enum(["visit", "reserved"]),
    client: z.string().optional(),
    date: z.string().min(1, "Укажите дату"),
    time: z.string().min(1, "Укажите время"),
    endTime: z.string().optional(),
    duration: z.coerce.number().min(15, "Минимум 15 минут"),
    master: z.string().min(1, "Выберите мастера"),
    secondaryMaster: z.string().optional(),
    standbyCompensation: optionalMoneyField,
    title: z.string().optional(),
    serviceId: z.union([z.string(), z.number()]).optional(),
    amount: optionalMoneyField,
    payment: z.string().optional(),
    packageUsageId: z.union([z.string(), z.number()]).optional(),
    certificateUsageId: z.union([z.string(), z.number()]).optional(),
    cashAmount: optionalMoneyField,
    cardAmount: optionalMoneyField,
    commissionType: z.string().optional(),
    bookingChannel: z.string().optional(),
    tip: optionalMoneyField,
    extra: optionalMoneyField,
    debt: optionalMoneyField,
    discount: optionalMoneyField,
    paidAmount: optionalMoneyField,
    color: z.string().optional(),
    note: z.string().optional(),
  })
  .superRefine((data, context) => {
    if (data.kind === "visit") {
      if (!String(data.client ?? "").trim()) {
        context.addIssue({
          code: "custom",
          message: "Выберите имя клиента",
          path: ["client"],
        });
      }

      if (!String(data.serviceId ?? "").trim()) {
        context.addIssue({
          code: "custom",
          message: "Выберите услугу",
          path: ["serviceId"],
        });
      }

      if (!String(data.payment ?? "").trim()) {
        context.addIssue({
          code: "custom",
          message: "Выберите оплату",
          path: ["payment"],
        });
      }

      if (data.payment === "Пакет" && !String(data.packageUsageId ?? "").trim()) {
        context.addIssue({
          code: "custom",
          message: "Выберите пакет клиента",
          path: ["packageUsageId"],
        });
      }

      if (
        data.payment === "Сертификат" &&
        !String(data.certificateUsageId ?? "").trim()
      ) {
        context.addIssue({
          code: "custom",
          message: "Выберите сертификат",
          path: ["certificateUsageId"],
        });
      }

      if (data.payment === "Наличные + карта") {
        const cashValue = toVisitNumber(data.cashAmount);
        const cardValue = toVisitNumber(data.cardAmount);

        if (cashValue + cardValue <= 0) {
          context.addIssue({
            code: "custom",
            message: "Введите суммы наличных и карты",
            path: ["cashAmount"],
          });
        }
      }
    }

    if (data.kind === "reserved") {
      if (!String(data.title ?? "").trim()) {
        context.addIssue({
          code: "custom",
          message: "Укажите причину резерва",
          path: ["title"],
        });
      }

      if (!String(data.endTime ?? "").trim()) {
        context.addIssue({
          code: "custom",
          message: "Укажите время окончания",
          path: ["endTime"],
        });
      } else if (toMinutes(data.endTime) <= toMinutes(data.time)) {
        context.addIssue({
          code: "custom",
          message: "Конец должен быть позже начала",
          path: ["endTime"],
        });
      }
    }
  });

function CalendarEntryForm({
  canViewStandbyCompensation = false,
  appSettings = {},
  waitlistEntries = [],
  canManageAllCalendar = true,
  calendarEmployeeId = null,
  initialEntry,
  calendarEntries,
  certificates = [],
  clients,
  clientPackages,
  employees,
  visits = [],
  services,
  selectedDate,
  selectedClient,
  selectedClientId,
  selectedBookingChannel,
  waitlistBooking = false,
  selectedAmount,
  selectedDuration,
  selectedKind,
  selectedMaster,
  selectedNote = "",
  selectedPayment,
  selectedServiceId,
  selectedTime,
  onCreateClient,
  onSubmit,
}) {
  const [clientTemplateApplied, setClientTemplateApplied] = useState(Boolean(initialEntry));
  const [creatingClient, setCreatingClient] = useState(false);
  const [newClientName, setNewClientName] = useState("");
  const [newClientPhone, setNewClientPhone] = useState("");
  const [newClientError, setNewClientError] = useState("");
  const creatingClientRef = useRef(false);
  const [pickedClientId,setPickedClientId] = useState(initialEntry?.clientId ?? selectedClientId ?? null);
  const [insightsNow] = useState(() => new Date());
  const quotedSitePrice = waitlistBooking && selectedBookingChannel === "Сайт" && Number(selectedAmount) > 0;
  const skipInitialPricingRef = useRef(Boolean(initialEntry));
  const pricingTouchedRef = useRef(
    Boolean(
      quotedSitePrice || initialEntry &&
        ((initialEntry.paidAmount !== undefined &&
          initialEntry.paidAmount !== null &&
          String(initialEntry.paidAmount).trim() !== "") ||
          (initialEntry.amount !== undefined &&
            initialEntry.amount !== null &&
            String(initialEntry.amount).trim() !== "")),
    ),
  );
  const [pricingEdited,setPricingEdited] = useState(false);
  const allowAutoPricing = useCallback(() => {
    pricingTouchedRef.current = false;
    setPricingEdited(false);
  }, []);
  const markPricingTouched = useCallback(() => {
    pricingTouchedRef.current = true;
    setPricingEdited(true);
  }, []);
  const defaultTime = initialEntry?.time ?? selectedTime ?? "10:00";
  const initialServiceValue=initialEntry?storedBookingServiceValue(initialEntry):selectedServiceId??"";
  const defaultService=findBookingService(services,initialServiceValue,initialEntry);
  const defaultDuration = initialEntry?.duration ?? selectedDuration ?? (defaultService?chooseBookingDuration(defaultService,60):60);
  const {
    control,
    formState: {errors},
    handleSubmit,
    register,
    setError,
    setValue,
  } = useForm({
    defaultValues: {
      kind: initialEntry?.kind ?? selectedKind ?? "visit",
      client: initialEntry?.client ?? selectedClient ?? "",
      date: initialEntry?.date ?? selectedDate,
      time: defaultTime,
      endTime: toTime(toMinutes(defaultTime) + Number(defaultDuration)),
      duration: String(defaultDuration),
      master: bookingInitialMaster(employees, defaultService, initialEntry?.master ?? selectedMaster),
      secondaryMaster: initialEntry?.secondMasterMode === "standby" ? "__standby__" : initialEntry?.secondaryMaster ?? initialEntry?.parallelEmployees?.[1]?.name ?? "",
      standbyCompensation: initialEntry?.standbyCompensation ?? "",
      title: initialEntry?.title ?? "",
      serviceId: initialServiceValue,
      amount: initialEntry?.amount ?? selectedAmount ?? "",
      payment: bookingInitialPayment(initialEntry, selectedPayment),
      packageUsageId: initialEntry?.packageUsageId ?? "",
      certificateUsageId: initialEntry?.certificateUsageId ?? "",
      cashAmount: initialEntry?.cashAmount ?? "",
      cardAmount: initialEntry?.cardAmount ?? "",
      commissionType: initialEntry?.commissionType ?? "Без комиссии",
      bookingChannel: initialEntry ? getBookingChannel(initialEntry) : selectedBookingChannel || BOOKING_CHANNELS[0],
      tip: initialEntry?.tip ?? "",
      extra: initialEntry?.extra ?? "",
      debt: initialEntry?.debt ?? "",
      discount: initialEntry?.discount ?? "",
      paidAmount: initialEntry?.paidAmount ?? "",
      color: initialEntry?.color ?? DEFAULT_ENTRY_COLOR,
      note: initialEntry?.note ?? selectedNote ?? "",
    },
    mode: "onSubmit",
    reValidateMode: "onChange",
    resolver: zodResolver(calendarEntrySchema),
  });
  const setFormValue = useCallback(
    (name, value, options = {}) =>
      setValue(name, value, {
        shouldDirty: true,
        shouldTouch: true,
        shouldValidate: true,
        ...options,
      }),
    [setValue],
  );
  const [
    kind,
    client,
    master,
    secondaryMaster,
    serviceId,
    duration,
    time,
    endTime,
    payment,
    packageUsageId,
    amount,
    commissionType,
    date,
    tip,
    extra,
    debt,
    discount,
    paidAmount,
    cashAmount,
    cardAmount,
    note,
  ] = useWatch({
    control,
    name: [
      "kind",
      "client",
      "master",
      "secondaryMaster",
      "serviceId",
      "duration",
      "time",
      "endTime",
      "payment",
      "packageUsageId",
      "amount",
      "commissionType",
      "date",
      "tip",
      "extra",
      "debt",
      "discount",
      "paidAmount",
      "cashAmount",
      "cardAmount",
      "note",
    ],
  });
  const service = useMemo(()=>findBookingService(services,serviceId,initialEntry),[services,serviceId,initialEntry]);
  const selectedEmployee = useMemo(
    () => employees.find((employee) => employee.name === master) ?? null,
    [employees, master],
  );
  const availableServices = useMemo(() => {
    const filtered=kind==="visit"&&selectedEmployee
      ? services.filter(item=>isServiceAssignedToEmployee(item,selectedEmployee)) : services;
    const keep=initialEntry&&String(service?.id)===storedBookingServiceValue(initialEntry)&&master===initialEntry.master;
    return keep&&service&&!filtered.some(item=>String(item.id)===String(service.id))
      ? [...filtered,service] : filtered;
  }, [initialEntry,kind,master,selectedEmployee,service,services]);
  const eligibleMasters = useMemo(()=>getEligibleBookingMasters(employees,kind==="visit"?service:null),[employees,kind,service]);
  const pickedProfile = findClientById(clients,pickedClientId);
  const currentProfile = pickedProfile && normalizeClientName(pickedProfile.name)===normalizeClientName(client)
    ? pickedProfile : findClientByName(clients,client);
  const clientRef = currentProfile ?? client;
  const selectedPackage = payment==="Пакет" ? clientPackages.find(item=>String(item.id)===String(packageUsageId)) : null;
  const legacyPackageDuration = !waitlistBooking && kind==="visit" ? getLegacyPackageDuration({
    service, packageItem:selectedPackage,client:currentProfile,clients,history:[...visits,...calendarEntries],date,
  }) : null;
  const keepLegacyDuration = Boolean(initialEntry && initialEntry.kind==="visit" && String(initialEntry.serviceId)===String(serviceId) && initialEntry.master===master);
  const durationOptions = useMemo(()=>{
    if(legacyPackageDuration && !initialEntry) return [legacyPackageDuration];
    const valid=getBookingDurationOptions(service);
    const allowed=[...valid];
    if(legacyPackageDuration&&!allowed.includes(legacyPackageDuration))allowed.push(legacyPackageDuration);
    if(keepLegacyDuration&&Number(initialEntry.duration)>=15&&!allowed.includes(Number(initialEntry.duration)))allowed.push(Number(initialEntry.duration));
    return allowed.sort((a,b)=>a-b);
  },[service,keepLegacyDuration,initialEntry,legacyPackageDuration]);
  useEffect(()=>{
    if(initialEntry || !legacyPackageDuration || Number(duration)===legacyPackageDuration) return;
    setFormValue("duration",String(legacyPackageDuration));
    setFormValue("endTime",toTime(toMinutes(time)+legacyPackageDuration));
    // No current catalogue price exists for this prepaid session.
    setFormValue("amount","");
    setFormValue("discount","");
    setFormValue("paidAmount","0");
  },[initialEntry,legacyPackageDuration,duration,time,setFormValue]);
  const quickBookingService = useMemo(()=>legacyPackageDuration&&service
    ? {...service,variants:[...(service.variants??[]),{duration:legacyPackageDuration,price:null}]}
    : service,[legacyPackageDuration,service]);
  const savedPair=Boolean(keepLegacyDuration&&Number(duration)===Number(initialEntry?.duration)&&(initialEntry?.secondaryMaster||initialEntry?.parallelEmployees?.length>1||Number(initialEntry?.parallelParticipants)>1));
  const isParallelVisit = kind === "visit" && (savedPair||isParallelService(service));
  const serviceVariant = useMemo(
    () =>
      service?.variants?.find(
        (variant) => Number(variant.duration) === Number(duration),
      ) ?? null,
    [duration, service],
  );
  const visitPricing = useMemo(() => {
    if (kind !== "visit" || !selectedEmployee || !date || !time || serviceVariant?.price == null || !Number.isFinite(Number(serviceVariant.price))) {
      return null;
    }

    return calculateSiteBookingPrice({
      basePrice: serviceVariant.price,
      date,
      durationMinutes: duration,
      employee: selectedEmployee,
      time,
    });
  }, [date, duration, kind, selectedEmployee, serviceVariant, time]);
  // The chosen service and master are explicit. Do not clear an already
  // prefilled request or historical record just because the catalogue changed.
  useEffect(() => {
    if (!isParallelVisit) {
      if (secondaryMaster) setFormValue("secondaryMaster","",{shouldValidate:false});
      return;
    }
    if(master && secondaryMaster === master) setFormValue("secondaryMaster","",{shouldValidate:false});
  }, [eligibleMasters,initialEntry,isParallelVisit,master,secondaryMaster,setFormValue]);

  useEffect(() => {
    if (kind !== "visit" || !visitPricing || pricingTouchedRef.current || (legacyPackageDuration && !initialEntry)) {
      return;
    }

    if (skipInitialPricingRef.current) {
      skipInitialPricingRef.current = false;
      return;
    }

    const nextAmount = visitPricing.subtotal;
    const nextDiscount = visitPricing.discountPercent;

    if (
      Number(amount) === Number(nextAmount) &&
      Number(discount) === Number(nextDiscount)
    ) {
      return;
    }

    setFormValue("amount", nextAmount, {shouldValidate: false});
    setFormValue("discount", nextDiscount, {shouldValidate: false});
  }, [amount, discount, kind, setFormValue, visitPricing, legacyPackageDuration, initialEntry]);
  const subtotalAmount = useMemo(() => {
    return String(amount??"").trim()!=="" ? Math.max(0,toVisitNumber(amount)) : visitPricing?.subtotal ?? 0;
  }, [amount, visitPricing]);
  const discountPercent = useMemo(
    () => Math.max(0, Math.min(100, toVisitNumber(discount))),
    [discount],
  );
  const discountAmount = useMemo(
    () => Math.round(subtotalAmount * (discountPercent / 100)),
    [discountPercent, subtotalAmount],
  );
  const isPackagePayment = payment === "Пакет";
  const chargedAmount = useMemo(() => {
    if (isPackagePayment) {
      return 0;
    }

    const paidValue = String(paidAmount ?? "").trim();

    if (paidValue !== "") {
      return Math.max(0, toVisitNumber(paidValue));
    }

    return Math.max(0, subtotalAmount - discountAmount);
  }, [discountAmount, isPackagePayment, paidAmount, subtotalAmount]);
  const autoFinalPrice = useMemo(() => {
    return Math.max(0, subtotalAmount - discountAmount);
  }, [discountAmount, subtotalAmount]);
  const manualDiscountAmount = useMemo(() => {
    if (String(paidAmount ?? "").trim() === "") {
      return 0;
    }

    return Math.max(0, autoFinalPrice - chargedAmount);
  }, [autoFinalPrice, chargedAmount, paidAmount]);
  const clientQuery = normalizeBookingClientQuery(client);

  const clientMatches = useMemo(() => {
    if (!clientQuery) return [];
    return clients.filter((item) => matchesBookingClientLookup(item, clientQuery));
  }, [clientQuery, clients]);
  const clientExists = Boolean(currentProfile);
  const phoneQuery = isBookingPhoneQuery(client);
  const inlineClient = getInlineBookingClient({query: client, name: newClientName, phone: newClientPhone});
  const showInlineClient = !waitlistBooking && Boolean(clientQuery) && !clientExists && clientMatches.length === 0;
  const blockingInlineDuplicate = showInlineClient && !inlineClient.error && findClientDuplicateCandidates(clients, inlineClient)
    .find((candidate) => candidate.isBlocking);
  const findServiceByVisit = (visit) =>
    services.find(
      (item) =>
        String(item.id) === String(visit.serviceId) ||
        item.name === visit.service ||
        String(visit.service ?? "").startsWith(item.name) ||
        item.variants?.some((variant) => `${item.name} ${variant.duration} min.` === visit.service),
    );
  const getVisitDuration = (visit) => {
    const durationFromField = Number(visit.duration);

    if (durationFromField) {
      return durationFromField;
    }

    const [, durationFromService] =
      String(visit.service ?? "").match(/(\d+)\s*min/i) ?? [];

    return Number(durationFromService) || Number(duration) || 60;
  };
  const getVisitTimestamp = (visit) => {
    if (visit.date?.includes(".")) {
      const [day, month, year] = String(visit.date).split(".");
      return new Date(`${year}-${month}-${day}T${visit.time || "00:00"}:00`).getTime();
    }

    return new Date(`${visit.date || "1970-01-01"}T${visit.time || "00:00"}:00`).getTime();
  };
  const findPreviousVisit = (clientName) =>
    [...visits, ...calendarEntries]
      .filter(visit => visit.kind!=="reserved" && visit.recordType!=="operation" &&
        matchesClientRecord(visit, clients, clientName) &&
        ["completed",undefined,""].includes(visit.status) &&
        getVisitTimestamp(visit)<insightsNow.getTime() &&
        (!initialEntry || visit.id !== initialEntry.id))
      .sort((first,second)=>getVisitTimestamp(second)-getVisitTimestamp(first))[0];
  const getAvailablePackagesForClient = clientName =>
    clientPackages.filter(item=>matchesClientRecord(item,clients,clientName)&&isRedeemableClientPackage(item,date));
  const repeatVisit = !initialEntry&&!waitlistBooking&&currentProfile?findPreviousVisit(clientRef):null;
  const repeatService = repeatVisit?findServiceByVisit(repeatVisit):null;
  const repeatDuration = repeatVisit?getVisitDuration(repeatVisit):null;
  const canRepeatTemplate=Boolean(repeatService&&availableServices.some(item=>String(item.id)===String(repeatService.id))&&getBookingDurationOptions(repeatService).includes(repeatDuration));
  const updateBookingSelection=(nextService,nextDuration)=>{
    if(!initialEntry)allowAutoPricing();
    setFormValue("serviceId", nextService?.id??"");
    setFormValue("duration", String(nextDuration||""));
    if(nextDuration)setFormValue("endTime",toTime(toMinutes(time)+Number(nextDuration)));
    if(!initialEntry){
      const variant=nextService?.variants?.find(item=>Number(item.duration)===Number(nextDuration));
      setFormValue("amount",variant?.price??"");
      // A deliberately selected split/package/certificate or amount is not
      // inherited from prior visits nor silently reset on service changes.
    }
    const eligible=getEligibleBookingMasters(employees,nextService);
    if(!master&&eligible.length===1)setFormValue("master",eligible[0].name);
    // Never reassign an intentionally selected slot master automatically.
  };
  const applyClientTemplate = () => {
    if(!canRepeatTemplate)return;
    updateBookingSelection(repeatService,repeatDuration);
    setClientTemplateApplied(true);
  };
  const handleCreateClientClick = async () => {
    if (!onCreateClient || creatingClientRef.current) return;
    if (inlineClient.error) {
      setNewClientError(inlineClient.error);
      return;
    }
    if (blockingInlineDuplicate) {
      setNewClientError("Такой клиент уже есть. Найдите его по имени или телефону.");
      return;
    }
    creatingClientRef.current = true;
    setCreatingClient(true);
    setNewClientError("");
    try {
      const savedClient = await onCreateClient(inlineClient.name, inlineClient.phone);
      if (savedClient?.name && savedClient.id != null) {
        setFormValue("client", savedClient.name, { shouldValidate: false });
        setPickedClientId(savedClient.id);
        setClientTemplateApplied(false);
        setNewClientName("");
        setNewClientPhone("");
      } else {
        setNewClientError("Не удалось добавить клиента. Проверьте данные и повторите попытку.");
      }
    } finally {
      creatingClientRef.current = false;
      setCreatingClient(false);
    }
  };
  const packageOptions = getAvailablePackagesForClient(clientRef);
  const certificateOptions = getActiveCertificatesForClient(
    certificates,
    clients,
    clientRef,
    date,
  );
  const isSplitPayment = payment === "Наличные + карта";
  const splitCashAmount = useMemo(() => toVisitNumber(cashAmount), [cashAmount]);
  const splitCardAmount = useMemo(() => toVisitNumber(cardAmount), [cardAmount]);
  const splitPaymentTotal = useMemo(
    () => Math.max(0, splitCashAmount + splitCardAmount),
    [splitCardAmount, splitCashAmount],
  );
  useEffect(() => {
    if (kind !== "visit" || !isSplitPayment) {
      return;
    }

    setFormValue("paidAmount", splitPaymentTotal || "");
  }, [isSplitPayment, kind, setFormValue, splitPaymentTotal]);
  const clientInsights = useMemo(() => {
    if (kind !== "visit" || !clientExists) {
      return null;
    }

    const selectedClient = currentProfile;
    const activePackages = clientPackages.filter(
      (item) =>
        matchesClientRecord(item, clients, clientRef) &&
        isRedeemableClientPackage(item, date),
    );
    const activeCertificates = getActiveCertificatesForClient(
      certificates,
      clients,
      clientRef,
      date,
    );
    const clientRecords = [...visits, ...calendarEntries].filter(
      (visit) =>
        (!waitlistBooking || String(visit.clientId ?? "") === String(selectedClientId ?? "")) &&
        visit.kind !== "reserved" &&
        matchesClientRecord(visit, clients, clientRef) &&
        (!initialEntry || visit.id !== initialEntry.id),
    );
    const pastVisits = clientRecords
      .filter((visit) => {
        const timestamp = getVisitTimestamp(visit);

        return (
          Number.isFinite(timestamp) &&
          timestamp < insightsNow.getTime() &&
          !["cancelled", "no_show"].includes(String(visit.status ?? ""))
        );
      })
      .sort((first, second) => getVisitTimestamp(second) - getVisitTimestamp(first));
    const futureVisits = calendarEntries
      .filter((entry) => {
        const timestamp = getVisitTimestamp(entry);

        return (
          entry.kind === "visit" &&
          (!waitlistBooking || String(entry.clientId ?? "") === String(selectedClientId ?? "")) &&
          matchesClientRecord(entry, clients, clientRef) &&
          (!initialEntry || entry.id !== initialEntry.id) &&
          Number.isFinite(timestamp) &&
          timestamp > insightsNow.getTime() &&
          !["completed", "cancelled", "no_show"].includes(String(entry.status ?? ""))
        );
      })
      .sort((first, second) => getVisitTimestamp(first) - getVisitTimestamp(second));
    const lastVisit = pastVisits[0] ?? null;
    const lastVisitDisplay = lastVisit ? toDisplayDate(lastVisit.date) : "";
    const daysSinceLastVisit = lastVisitDisplay
      ? getDaysSinceDisplayDate(lastVisitDisplay)
      : null;
    const birthdayInfo = getUpcomingBirthday(selectedClient?.birthday, insightsNow);

    return {
      activeCertificates,
      activePackages,
      birthdayInfo,
      daysSinceLastVisit,
      futureVisit: futureVisits[0] ?? null,
      hasPhone: Boolean(String(selectedClient?.phone ?? "").trim()),
      lastVisitDisplay,
      selectedClient,
    };
  }, [
    calendarEntries,
    certificates,
    clientRef,
    currentProfile,
    clientExists,
    clientPackages,
    clients,
    date,
    initialEntry,
    insightsNow,
    kind,
    selectedClientId,
    waitlistBooking,
    visits,
  ]);
  const getPlannedPackageLabel = (packageItem) =>
    getPackagePlannedProgressLabel(
      packageItem,
      {
        date,
        id: initialEntry?.id ?? "new-calendar-entry",
        kind: "visit",
        packageSessionsUsed: initialEntry?.packageSessionsUsed ?? 1,
        packageUsageId: packageItem.id,
        status: initialEntry?.status ?? "scheduled",
        time,
      },
      calendarEntries,
    );
  const extraSummary = [
    toVisitNumber(discount) ? `Скидка ${toVisitNumber(discount)}%` : "",
    toVisitNumber(extra) ? `Доплата ${formatMoney(toVisitNumber(extra))}` : "",
    toVisitNumber(tip) ? `Чай ${formatMoney(toVisitNumber(tip))}` : "",
    toVisitNumber(debt) ? `Долг ${formatMoney(toVisitNumber(debt))}` : "",
  ].filter(Boolean).join(" · ");
  const submitForm = (event) => {
    const form = event.currentTarget;
    handleSubmit((values) => {
      if (waitlistBooking && getWaitlistUrgency({status: "active", preferredDate: values.date, preferredTimeFrom: values.time, payload: {source:"site-booking"}})?.rank === 0) {
        setError("time", {type:"manual", message:"Этот срок уже прошёл. Выберите новые дату и время."});
        return;
      }
      if(values.kind==="visit"){
        if (creatingClientRef.current) {
          setError("client", {type:"manual", message:"Дождитесь сохранения клиента."}); return;
        }
        if (!waitlistBooking && !currentProfile && (phoneQuery || newClientPhone.trim() || newClientName.trim())) {
          setError("client", {type:"manual", message:"Выберите клиента из списка или сначала добавьте его в базу."}); return;
        }
        const retainedHistoricalService=initialEntry&&storedBookingServiceValue(initialEntry)===String(values.serviceId)&&initialEntry.master===values.master;
        if(!service||(!retainedHistoricalService&&(service.historical||!availableServices.some(item=>String(item.id)===String(values.serviceId))))){
          setError("serviceId",{type:"manual",message:"Выберите доступную услугу для мастера."});return;
        }
        if(!retainedHistoricalService&&!eligibleMasters.some(employee=>employee.name===values.master)){
          setError("master",{type:"manual",message:"Выберите мастера, который оказывает услугу."});return;
        }
        if(isParallelVisit){
          const savedSecondary=initialEntry?.secondaryMaster??initialEntry?.parallelEmployees?.[1]?.name??"";
          const retainedPair=retainedHistoricalService&&String(savedSecondary)===String(values.secondaryMaster)&&Boolean(savedSecondary)&&values.secondaryMaster!==values.master;
          if(values.secondaryMaster !== "__standby__" && !retainedPair&&(!values.secondaryMaster||values.secondaryMaster===values.master||!eligibleMasters.some(employee=>employee.name===values.secondaryMaster))){
            setError("secondaryMaster",{type:"manual",message:"Выберите второго мастера, который оказывает услугу."});return;
          }
        }
        if(canViewStandbyCompensation && values.secondaryMaster === "__standby__" && String(values.standbyCompensation??"").trim() !== "" && !/^\d+(?:[.,]\d{1,2})?$/.test(String(values.standbyCompensation).trim())) {
          setError("standbyCompensation",{type:"manual",message:"Укажите корректную сумму в PLN."});return;
        }
        if(!durationOptions.includes(Number(values.duration))){
          setError("duration",{type:"manual",message:"Выберите длительность из вариантов услуги."});return;
        }
      }
      if (values.kind === "visit" && !waitlistBooking && !currentProfile && clients.filter(c=>normalizeClientName(c.name)===normalizeClientName(values.client)).length>1) {
        setError("client",{type:"manual",message:"Есть несколько клиентов с таким именем. Выберите нужную карточку из списка."});
        return;
      }
      if (values.kind === "visit" && values.payment === "Пакет" &&
          !packageOptions.some((item) => String(item.id) === String(values.packageUsageId)) &&
          !(initialEntry?.status === "completed" && String(initialEntry.packageUsageId) === String(values.packageUsageId))) {
        setError("packageUsageId", {type: "manual", message: "Выберите действующий пакет со свободным остатком."}); return;
      }
      if (values.kind === "visit" && values.payment === "Сертификат" &&
          !certificateOptions.some((item) => String(item.id) === String(values.certificateUsageId)) &&
          !(initialEntry?.status === "completed" && String(initialEntry.certificateUsageId) === String(values.certificateUsageId))) {
        setError("certificateUsageId", {type: "manual", message: "Выберите действующий сертификат."}); return;
      }
      onSubmit(form);
    })(event);
  };

  const formFields = (
    <>
      {!initialEntry && !waitlistBooking && (
        <div className="calendar-kind-switch">
          <Button
            className={`calendar-kind-option ${kind === "visit" ? "is-active" : ""}`}
            size="sm"
            type="button"
            variant={kind === "visit" ? "primary" : "ghost"}
            onClick={() => setFormValue("kind", "visit")}
          >
            Клиент
          </Button>
          <Button
            className={`calendar-kind-option ${kind === "reserved" ? "is-active" : ""}`}
            size="sm"
            type="button"
            variant={kind === "reserved" ? "primary" : "ghost"}
            onClick={() => setFormValue("kind", "reserved")}
          >
            Резерв
          </Button>
        </div>
      )}
      <input {...register("kind")} type="hidden" />
      {kind === "visit" && (
        <fieldset className="calendar-client-section calendar-form-section">
          <legend className="calendar-form-legend">Клиент</legend>
          <label className="calendar-form-field">
            <span className="calendar-client-field-label">Клиент</span>
            <Controller
              control={control}
              name="client"
              render={({field}) => waitlistBooking ? (
                <Input name={field.name} value={field.value ?? ""} readOnly aria-label="Клиент из заявки" />
              ) : (
                <ClientAutocomplete
                  clients={clients}
                  distinguishClients
                  disabled={creatingClient}
                  id="calendar-client-options"
                  name={field.name}
                  required
                  value={field.value ?? ""}
                  onChange={(event) => {
                    const nextClient = event.target.value;
                    field.onChange(nextClient);
                    const profile = findClientById(clients,event.target.clientId) ?? findClientByName(clients,nextClient);
                    setPickedClientId(profile?.id ?? null);
                    setClientTemplateApplied(false);
                    setNewClientError("");
                    if (profile) {
                      setNewClientName("");
                      setNewClientPhone("");
                    }
                  }}
                />
              )}
            />
            <FieldError message={errors.client?.message} />
          </label>
          <input type="hidden" name="clientId" value={waitlistBooking ? selectedClientId ?? "" : currentProfile?.id ?? ""}/>
          {waitlistBooking ? <p className="text-xs text-muted-foreground">Клиент связан с заявкой. После сохранения заявка станет обработанной.</p> : null}
          {showInlineClient && (
            <div className="flex flex-col gap-2 calendar-info-card">
              <strong className="calendar-info-card-title">Новый клиент</strong>
              {phoneQuery ? (
                <label className="calendar-form-field">
                  <span>Имя нового клиента</span>
                  <Input value={newClientName} disabled={creatingClient} placeholder="Имя и фамилия" autoComplete="off"
                    onChange={(event) => {setNewClientName(event.target.value); setNewClientError("");}} />
                </label>
              ) : (
                <label className="calendar-form-field">
                  <span>Телефон (необязательно)</span>
                  <Input value={newClientPhone} disabled={creatingClient} type="tel" autoComplete="tel" placeholder="+48 000 000 000"
                    onChange={(event) => {setNewClientPhone(event.target.value); setNewClientError("");}} />
                </label>
              )}
              {blockingInlineDuplicate && <p className="calendar-info-card-text font-token-warning" role="status">Похожая карточка уже есть: {blockingInlineDuplicate.client.name} ({blockingInlineDuplicate.reasons.join(", ")}). Найдите её в списке клиентов.</p>}
              <FieldError message={newClientError} />
              <Button type="button" size="sm" variant="secondary" disabled={creatingClient || Boolean(blockingInlineDuplicate)} onClick={handleCreateClientClick}>
                {creatingClient ? "Добавляем..." : "Добавить клиента"}
              </Button>
            </div>
          )}
          {canRepeatTemplate&&!serviceId&&!clientTemplateApplied&&(
            <Button className="calendar-repeat-template" type="button" size="sm" variant="ghost" leftIcon="rotateCcw" onClick={applyClientTemplate}>
              Повторить: {repeatService.name}, {repeatDuration} мин
            </Button>
          )}
          {clientInsights && (
            <div className="grid grid-cols-2 gap-2 mt-1">
              {!clientInsights.hasPhone ? (
                <article className="calendar-info-card calendar-info-card-error">
                  <strong className="block font-bold font-token-error">Нет телефона</strong>
                  <span className="block calendar-info-card-text">SMS-напоминание клиенту не уйдёт.</span>
                </article>
              ) : null}
              {clientInsights.futureVisit ? (
                <article className="calendar-info-card calendar-info-card-error col-span-2">
                  <strong className="block font-bold font-token-error">Уже есть будущая запись</strong>
                  <span className="block calendar-info-card-text">
                    {toDisplayDate(clientInsights.futureVisit.date)} ·{" "}
                    {clientInsights.futureVisit.time} ·{" "}
                    {clientInsights.futureVisit.service || "визит"}
                  </span>
                </article>
              ) : null}
              {clientInsights.daysSinceLastVisit !== null &&
              clientInsights.daysSinceLastVisit >= 45 ? (
                <article className="calendar-info-card">
                  <strong className="block font-bold font-token-error">Вернулся после паузы</strong>
                  <span className="block calendar-info-card-text">
                    Не был {clientInsights.daysSinceLastVisit} дн. · последний визит{" "}
                    {clientInsights.lastVisitDisplay}
                  </span>
                </article>
              ) : null}
              {clientInsights.birthdayInfo?.daysLeft <= 7 ? (
                <article className="calendar-info-card">
                  <strong className="block font-bold font-token-warning">День рождения</strong>
                  <span className="block calendar-info-card-text">
                    {clientInsights.birthdayInfo.label} ·{" "}
                    {clientInsights.birthdayInfo.date}
                  </span>
                </article>
              ) : null}
              {clientInsights.activePackages.length > 0 && payment !== "Пакет" ? (
                <article className="calendar-info-card col-span-2 flex items-center justify-between">
                  <div>
                    <strong className="block font-bold font-token-error">Есть активный пакет</strong>
                    <span className="block calendar-info-card-text">
                      {clientInsights.activePackages[0].packageName || "Пакет"} ·{" "}
                      {clientInsights.activePackages[0].remainingVisits} сеанс. осталось
                    </span>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setFormValue("payment", "Пакет");
                      setFormValue("packageUsageId", clientInsights.activePackages[0].id);
                      setFormValue("paidAmount", "0");
                    }}
                  >
                    Использовать
                  </Button>
                </article>
              ) : null}
              {clientInsights.activeCertificates.length > 0 &&
              payment !== "Сертификат" ? (
                <article className="calendar-info-card col-span-2 flex items-center justify-between">
                  <div>
                    <strong className="block font-bold font-token-error">Есть сертификат</strong>
                    <span className="block calendar-info-card-text">
                      {clientInsights.activeCertificates[0].code || "Сертификат"} ·{" "}
                      {formatMoney(clientInsights.activeCertificates[0].remainingBalance)}
                    </span>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setFormValue("payment", "Сертификат");
                      setFormValue(
                        "certificateUsageId",
                        clientInsights.activeCertificates[0].id,
                      );
                    }}
                  >
                    Использовать
                  </Button>
                </article>
              ) : null}
            </div>
          )}
        </fieldset>
      )}
      <fieldset className="calendar-time-section calendar-form-section">
        <legend className="calendar-form-legend">
          {kind === "visit" ? "Запись" : "Время"}
        </legend>
        <div className="calendar-time-grid grid grid-cols-2 md:grid-cols-4 gap-3">
          {kind==="visit"&&(
              <label className="calendar-service-field calendar-form-field">
                Услуга
                <Select
                  {...register("serviceId")}
                  aria-invalid={Boolean(errors.serviceId)}
                  value={serviceId}
                  className="w-full"
                  onChange={event=>{
                    const next=findBookingService(services,event.target.value,initialEntry);
                    updateBookingSelection(next,chooseBookingDuration(next,duration));
                  }}
                >
                  <option value="">Выберите услугу</option>
                  {availableServices.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </Select>
                <FieldError message={errors.serviceId?.message} />
              </label>
          )}
          {kind==="visit"&&(
          <label className="calendar-master-field calendar-form-field">
            Мастер
            <Select
              {...register("master")}
              aria-invalid={Boolean(errors.master)}
              value={master}
              className="w-full"
              onChange={(event) => setFormValue("master", event.target.value)}
            >
              <option value="">Выберите мастера</option>
              {master&&!eligibleMasters.some(employee=>employee.name===master)&&<option value={master}>{master} (сохранён)</option>}
              {eligibleMasters.map((employee) => (
                <option key={employee.id}>{employee.name}</option>
              ))}
            </Select>
            <FieldError message={errors.master?.message} />
          </label>
          )}
          {kind === "visit" ? (
            <label className="calendar-duration-field calendar-form-field">
              Длительность
              <Select
                {...register("duration")}
                aria-invalid={Boolean(errors.duration)}
                value={service&&durationOptions.includes(Number(duration))?duration:""}
                disabled={!service}
                className="w-full"
                onChange={event=>updateBookingSelection(service,event.target.value?Number(event.target.value):"")}
              >
                <option value="">{service?"Выберите длительность":"Сначала услуга"}</option>
                {durationOptions.map((value) => (
                  <option key={value} value={value}>
                    {value} мин{value===legacyPackageDuration ? " · по пакету" : ""}
                  </option>
                ))}
              </Select>
              <FieldError message={errors.duration?.message} />
            </label>
          ) : null}
          {isParallelVisit ? (
            <>
            <label className="calendar-master-field calendar-form-field">
              Второй мастер
              <Select
                {...register("secondaryMaster")}
                value={secondaryMaster}
                aria-invalid={Boolean(errors.secondaryMaster)}
                className="w-full"
                onChange={(event) => setFormValue("secondaryMaster", event.target.value)}
              >
                <option value="">Выберите мастера</option>
                <option value="__standby__">Мастер на подхвате (вне CRM)</option>
                {secondaryMaster!=="__standby__"&&secondaryMaster&&secondaryMaster!==master&&!eligibleMasters.some(employee=>employee.name===secondaryMaster)&&<option value={secondaryMaster}>{secondaryMaster} (сохранён)</option>}
                {eligibleMasters
                  .filter((employee) => employee.name !== master)
                  .map((employee) => (
                    <option key={employee.id}>{employee.name}</option>
                  ))}
              </Select>
              <FieldError message={errors.secondaryMaster?.message}/>
            </label>
            {canViewStandbyCompensation && secondaryMaster === "__standby__" && <label className="calendar-form-field">
              Выплата мастеру на подхвате (PLN)
              <Input {...register("standbyCompensation")} inputMode="decimal" placeholder="Уточнить до расчёта" aria-invalid={Boolean(errors.standbyCompensation)}/>
              <FieldError message={errors.standbyCompensation?.message}/>
            </label>}
            </>
          ) : null}
          <label className="calendar-date-field calendar-form-field">
            Дата
            <span className="calendar-date-control">
              <span className="calendar-date-display-value" aria-hidden="true">
                {toCompactDate(date)}
              </span>
              <Input
                {...register("date")}
                aria-invalid={Boolean(errors.date)}
                aria-label="Дата"
                type="date"
                className="calendar-native-date-input w-full"
              />
            </span>
            <FieldError message={errors.date?.message} />
          </label>
          <label className="calendar-start-field calendar-form-field">
            Время
            <span className="calendar-time-control">
              <span className="calendar-time-display-value" aria-hidden="true">
                {toCompactTime(time)}
              </span>
              <Input
                {...register("time")}
                aria-invalid={Boolean(errors.time)}
                aria-label="Время"
                type="time"
                step="900"
                value={time}
                className="calendar-native-time-input w-full"
                onChange={(event) => {
                  const nextTime = event.target.value;
                  const currentDuration = Math.max(15, toMinutes(endTime) - toMinutes(time));
                  setFormValue("time", nextTime);
                  setFormValue("endTime", toTime(toMinutes(nextTime) + currentDuration));
                }}
              />
            </span>
            <FieldError message={errors.time?.message} />
          </label>
          {kind!=="visit"&&(
            <label className="calendar-end-field calendar-form-field">
              Конец
              <span className="calendar-time-control">
                <span className="calendar-time-display-value" aria-hidden="true">
                  {toCompactTime(endTime)}
                </span>
                <Input
                  {...register("endTime")}
                  aria-invalid={Boolean(errors.endTime)}
                  aria-label="Конец"
                  type="time"
                  step="900"
                  value={endTime}
                  className="calendar-native-time-input w-full"
                  onChange={(event) => setFormValue("endTime", event.target.value)}
                />
              </span>
              <FieldError message={errors.endTime?.message} />
            </label>
          )}
          {kind!=="visit"&&(
          <label className="calendar-master-field calendar-form-field">
            Мастер
            <Select
              {...register("master")}
              aria-invalid={Boolean(errors.master)}
              value={master}
              className="w-full"
              onChange={(event) => setFormValue("master", event.target.value)}
            >
              <option value="">Выберите мастера</option>
              {master&&!eligibleMasters.some(employee=>employee.name===master)&&<option value={master}>{master} (сохранён)</option>}
              {eligibleMasters.map((employee) => (
                <option key={employee.id}>{employee.name}</option>
              ))}
            </Select>
            <FieldError message={errors.master?.message} />
          </label>
          )}
        </div>
        {kind === "visit" && !initialEntry && !waitlistBooking && service && !service.historical && durationOptions.includes(Number(duration)) &&
          (canManageAllCalendar || (calendarEmployeeId != null && (!secondaryMaster||secondaryMaster==="__standby__"))) &&
          <QuickBookingSlots
            service={quickBookingService} duration={duration} date={date} time={time}
            master={master} secondaryMaster={secondaryMaster}
            employees={employees} calendarEntries={calendarEntries} waitlistEntries={waitlistEntries}
            services={services} appSettings={appSettings}
            onlyEmployeeId={canManageAllCalendar?null:calendarEmployeeId}
            showPrices={!pricingEdited&&!["Пакет","Сертификат","Бартер"].includes(payment)}
            onSelect={(slot)=>{
              setFormValue("date",slot.date);
              setFormValue("time",slot.time);
              setFormValue("endTime",slot.endTime);
              setFormValue("master",slot.master);
            }}
          />}
      </fieldset>

      {kind !== "visit" ? (
        <>
          <label className="calendar-reserve-field calendar-form-field">
            Причина
            <Textarea
              {...register("title")}
              aria-invalid={Boolean(errors.title)}
              placeholder="Причина"
              rows="3"
              className="w-full"
            />
            <FieldError message={errors.title?.message} />
          </label>
          <input {...register("color")} type="hidden" value={initialEntry?.color ?? DEFAULT_ENTRY_COLOR} />
        </>
      ) : (
        <>
          <OptionalCalendarSection title="Оплата и источник" description={payment==="Не указано"?"Не указано · можно выбрать после визита":payment||"Выберите оплату"} initiallyOpen={Boolean(initialEntry&&initialEntry.payment&&initialEntry.payment!=="Не указано")||Boolean(selectedPayment&&selectedPayment!=="Не указано")} forceOpen={isSplitPayment||payment==="Пакет"||payment==="Сертификат"||Boolean(errors.payment||errors.cashAmount||errors.cardAmount||errors.packageUsageId||errors.certificateUsageId)}>
          <fieldset className="calendar-payment-section calendar-form-section">
            <legend className="calendar-form-legend">Оплата и источник</legend>
            <div className="calendar-payment-grid grid grid-cols-2 md:grid-cols-4 gap-3">
              <label className="calendar-amount-field calendar-form-field">
                <FieldLabel hint={quotedSitePrice ? "Сохранена цена из заявки. При смене услуги или длительности проверьте новую цену." : initialEntry ? "Сохранённая стоимость. При смене услуги или длительности проверьте её." : "Цена из прайса. Можно изменить вручную."}>Стоимость</FieldLabel>
                <Input
                  {...register("amount")}
                  value={amount}
                  className="w-full"
                  onChange={(event) => {
                    markPricingTouched();
                    setFormValue("amount", event.target.value);
                  }}
                  placeholder="0"
                />
              </label>
              <label className="calendar-paid-field calendar-form-field">
                <FieldLabel hint="Фактическая сумма от клиента. Если пусто, считается автоматически по прайсу и скидке.">
                  {initialEntry?.status === "completed" ? "Фактически получено" : "К оплате"}
                </FieldLabel>
                <Input
                  {...register("paidAmount")}
                  readOnly={isSplitPayment || isPackagePayment}
                  value={isSplitPayment ? splitPaymentTotal : isPackagePayment ? "0" : paidAmount}
                  className="w-full"
                  onChange={(event) => {
                    markPricingTouched();
                    setFormValue("paidAmount", event.target.value);
                  }}
                  placeholder="авто"
                />
              </label>
              <label className="calendar-payment-method-field calendar-form-field">
                Оплата
                <Select
                  {...register("payment")}
                  aria-invalid={Boolean(errors.payment)}
                  value={payment}
                  className="w-full"
                  onChange={(event) => {
                    const nextPayment = event.target.value;
                    setFormValue("payment", nextPayment);
                    if (nextPayment !== "Пакет") {
                      setFormValue("packageUsageId", "");
                      if (payment === "Пакет") {
                        setFormValue("paidAmount", "");
                      }
                    } else if (packageOptions.length === 1) {
                      setFormValue("packageUsageId", packageOptions[0].id);
                      setFormValue("paidAmount", "0");
                    } else if (nextPayment === "Пакет") {
                      setFormValue("paidAmount", "0");
                    }
                    if (nextPayment !== "Сертификат") {
                      setFormValue("certificateUsageId", "");
                    } else if (certificateOptions.length === 1) {
                      setFormValue("certificateUsageId", certificateOptions[0].id);
                    }
                    if (nextPayment === "Наличные + карта") {
                      setFormValue("cashAmount", paidAmount || amount || "");
                      setFormValue("cardAmount", "");
                      setFormValue("paidAmount", paidAmount || amount || "");
                    } else {
                      setFormValue("cashAmount", "");
                      setFormValue("cardAmount", "");
                    }
                  }}
                >
                  {payment&&!paymentMethods.includes(payment)&&<option value={payment}>{payment}</option>}
                  {[
                    "Не указано",
                    "Наличные",
                    "Карта",
                    "Наличные + карта",
                    ...paymentMethods.filter(
                      (method) => !["Не указано","Наличные", "Карта", "Наличные + карта"].includes(method),
                    ),
                  ].map((method) => (
                    <option key={method}>{method}</option>
                  ))}
                </Select>
                <FieldError message={errors.payment?.message} />
              </label>
              {isSplitPayment && (
                <>
                  <label className="calendar-form-field">
                    Наличные
                    <Input
                      {...register("cashAmount")}
                      value={cashAmount}
                      className="w-full"
                      onChange={(event) => setFormValue("cashAmount", event.target.value)}
                      placeholder="0"
                    />
                    <FieldError message={errors.cashAmount?.message} />
                  </label>
                  <label className="calendar-form-field">
                    Карта
                    <Input
                      {...register("cardAmount")}
                      value={cardAmount}
                      className="w-full"
                      onChange={(event) => setFormValue("cardAmount", event.target.value)}
                      placeholder="0"
                    />
                    <FieldError message={errors.cardAmount?.message} />
                  </label>
                </>
              )}
              <label className="calendar-booking-channel-field calendar-form-field col-span-2">
                <FieldLabel hint="Через какой канал записались на этот визит. Не изменяет первичный источник клиента. Комиссия Booksy 45% учитывается как Boost.">Канал записи</FieldLabel>
                <Select {...register("bookingChannel")} className="w-full">
                  {getSourceOptions(BOOKING_CHANNELS, initialEntry ? getBookingChannel(initialEntry) : selectedBookingChannel).map((channel) => (
                    <option key={channel} value={channel}>{channel}</option>
                  ))}
                </Select>
              </label>
              <label className="calendar-commission-field calendar-form-field">
                Комиссия
                <Select
                  {...register("commissionType")}
                  value={commissionType}
                  className="w-full"
                  onChange={(event) => setFormValue("commissionType", event.target.value)}
                >
                  <option>Без комиссии</option>
                  <option>Booksy 45%</option>
                </Select>
              </label>
              {payment === "Пакет" && (
                <label className="calendar-package-field calendar-form-field col-span-2 md:col-span-4">
                  Пакет клиента
                  <Select {...register("packageUsageId")} aria-invalid={Boolean(errors.packageUsageId)} className="w-full">
                    <option value="">Выберите пакет</option>
                    {initialEntry?.status === "completed" && initialEntry.packageUsageId && !packageOptions.some((item) => String(item.id) === String(initialEntry.packageUsageId)) ? <option value={initialEntry.packageUsageId}>Пакет завершённого визита</option> : null}
                    {packageOptions.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.packageName} · будет {getPlannedPackageLabel(item)}
                      </option>
                    ))}
                  </Select>
                  <FieldError message={errors.packageUsageId?.message} />
                </label>
              )}
              {payment === "Сертификат" && (
                <label className="calendar-certificate-field calendar-form-field col-span-2 md:col-span-4">
                  Сертификат
                  <Select {...register("certificateUsageId")} aria-invalid={Boolean(errors.certificateUsageId)} className="w-full">
                    <option value="">Выберите сертификат</option>
                    {initialEntry?.status === "completed" && initialEntry.certificateUsageId && !certificateOptions.some((item) => String(item.id) === String(initialEntry.certificateUsageId)) ? <option value={initialEntry.certificateUsageId}>Сертификат завершённого визита</option> : null}
                    {certificateOptions.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.code} · остаток {item.remainingBalance} zł
                      </option>
                    ))}
                  </Select>
                  <FieldError message={errors.certificateUsageId?.message} />
                </label>
              )}
            </div>
          </fieldset>
          </OptionalCalendarSection>

          <OptionalCalendarSection title="Дополнительные условия" description={extraSummary || "Скидка, доплата, чай, долг"} initiallyOpen={Boolean(initialEntry && [initialEntry.tip, initialEntry.extra, initialEntry.debt, initialEntry.discount].some(value => toVisitNumber(value) !== 0))}>
          <fieldset className="calendar-extra-section calendar-form-section">
            <legend className="calendar-form-legend">Дополнительно</legend>
            <div className="calendar-extra-grid grid grid-cols-2 md:grid-cols-4 gap-3">
              <label className="calendar-form-field">
                Чай
                <Input
                  {...register("tip")}
                  value={tip}
                  className="w-full"
                  onChange={(event) => setFormValue("tip", event.target.value)}
                  placeholder="0"
                />
              </label>
              <label className="calendar-form-field">
                Доп сумма
                <Input
                  {...register("extra")}
                  value={extra}
                  className="w-full"
                  onChange={(event) => setFormValue("extra", event.target.value)}
                  placeholder="0"
                />
              </label>
              <label className="calendar-form-field">
                Долг
                <Input
                  {...register("debt")}
                  value={debt}
                  className="w-full"
                  onChange={(event) => setFormValue("debt", event.target.value)}
                  placeholder="0"
                />
              </label>
              <label className="calendar-form-field">
                Скидка %
                <Input
                  {...register("discount")}
                  value={discount}
                  className="w-full"
                  onChange={(event) => {
                    markPricingTouched();
                    setFormValue("discount", event.target.value);
                  }}
                  placeholder="0"
                />
              </label>
            </div>
            {visitPricing && !isPackagePayment ? (
              <div className="calendar-pricing-card">
                <h4 className="font-bold calendar-info-card-title">Расчёт стоимости</h4>
                <table className="calendar-pricing-table">
                  <tbody>
                    <tr>
                      <th>Базовая цена</th>
                      <td>{visitPricing.basePrice} zł</td>
                    </tr>
                    {visitPricing.premiumPercent > 0 ? (
                      <tr>
                        <th>Премиум +{visitPricing.premiumPercent}%</th>
                        <td>+{visitPricing.premiumAmount} zł</td>
                      </tr>
                    ) : null}
                    <tr>
                      <th>Сумма до скидки</th>
                      <td>{subtotalAmount} zł</td>
                    </tr>
                    {discountPercent > 0 ? (
                      <tr>
                        <th>Скидка −{discountPercent}%</th>
                        <td>−{discountAmount} zł</td>
                      </tr>
                    ) : null}
                    {manualDiscountAmount > 0 ? (
                      <tr>
                        <th>Индивидуальная скидка</th>
                        <td>−{manualDiscountAmount} zł</td>
                      </tr>
                    ) : null}
                    <tr className="calendar-pricing-total">
                      <th className="font-token-error font-bold">К оплате</th>
                      <td className="font-token-error font-bold">{chargedAmount} zł</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            ) : null}
          </fieldset>
          </OptionalCalendarSection>
          <input
            {...register("color")}
            type="hidden"
            value={
              service?.color ??
              fallbackColors[Math.max(0, services.indexOf(service)) % fallbackColors.length]
            }
          />
        </>
      )}
      {kind === "visit" && (
        <OptionalCalendarSection title="Комментарий" description={note ? "Есть заметка" : "При необходимости"} initiallyOpen={Boolean(initialEntry?.note || selectedNote)}>
        <label className="calendar-note-field calendar-form-field">
          Комментарий
          <Textarea
            {...register("note")}
            value={note}
            onChange={(event) => setFormValue("note", event.target.value)}
            rows="2"
            className="w-full"
          />
        </label>
        </OptionalCalendarSection>
      )}
    </>
  );

  return (
    <form className="calendar-entry-form fast-booking-form" noValidate onSubmit={submitForm}>
      <div className="calendar-mobile-fields">{formFields}</div>
      <div className="calendar-form-actions">
        {kind==="visit"&&master&&service&&durationOptions.includes(Number(duration))&&(isPackagePayment||visitPricing||String(amount??"").trim()!=="")?(
          <div className="calendar-mobile-total" aria-live="polite"><span>{isPackagePayment?"Оплата пакетом":initialEntry?.status==="completed"?"Сумма по визиту":"К оплате по записи"}</span><strong>{formatMoney(chargedAmount)}</strong></div>
        ):null}
        <Button
          className="calendar-submit-button inline-flex items-center gap-1.5 min-h-[38px] px-5 py-2 rounded-lg text-xs font-semibold cursor-pointer transition-all w-full md:w-auto justify-center"
          size="md"
          type="submit"
          variant="primary"
        >
          {initialEntry || kind !== "visit" ? "Сохранить" : "Добавить в календарь"}
        </Button>
      </div>
    </form>
  );

}

// Keep the same mounted inputs and React Hook Form values whether expanded or not.
function OptionalCalendarSection({title, description, initiallyOpen,forceOpen=false, children}) {
  const [open, setOpen] = useState(Boolean(initiallyOpen));
  return (
    <details className="calendar-mobile-disclosure" open={open||forceOpen} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary><span><strong>{title}</strong><small>{description}</small></span><AppIcon name="chevronDown" size="sm" /></summary>
      <div className="calendar-mobile-disclosure-body">{children}</div>
    </details>
  );
}

function FieldError({message}) {
  return (
    <small
      aria-hidden={message ? undefined : true}
      className={`calendar-field-error ${message ? "" : "is-empty"}`.trim()}>
      {message || "\u00A0"}
    </small>
  );
}

export default CalendarEntryForm;
