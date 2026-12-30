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
import {useBreakpoint} from "../hooks/useBreakpoint.js";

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
const normalizeClientLookup = (value) =>
  String(value ?? "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

const getClientLookupText = (client) => {
  if (typeof client === "string") return normalizeClientLookup(client);
  if (!client || typeof client !== "object") return "";

  return normalizeClientLookup([
    client.name,
    client.client,
    client.displayName,
    client.phone,
    client.smsName,
  ].filter(Boolean).join(" "));
};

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
  const {isMobile} = useBreakpoint();
  const [clientTemplateApplied, setClientTemplateApplied] = useState(
    Boolean(initialEntry),
  );
  const [creatingClient, setCreatingClient] = useState(false);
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
  const allowAutoPricing = useCallback(() => {
    pricingTouchedRef.current = false;
  }, []);
  const markPricingTouched = useCallback(() => {
    pricingTouchedRef.current = true;
  }, []);
  const defaultTime = initialEntry?.time ?? selectedTime ?? "10:00";
  const defaultDuration = initialEntry?.duration ?? selectedDuration ?? 60;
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
      master: initialEntry?.master ?? selectedMaster ?? employees[0]?.name ?? "",
      secondaryMaster: initialEntry?.secondaryMaster ?? initialEntry?.parallelEmployees?.[1]?.name ?? "",
      title: initialEntry?.title ?? "",
      serviceId: initialEntry?.serviceId ?? selectedServiceId ?? "",
      amount: initialEntry?.amount ?? selectedAmount ?? "",
      payment: initialEntry?.payment ?? selectedPayment ?? "Наличные",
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
  const service = services.find((item) => String(item.id) === String(serviceId));
  const selectedEmployee = useMemo(
    () => employees.find((employee) => employee.name === master) ?? null,
    [employees, master],
  );
  const availableServices = useMemo(() => {
    if (kind !== "visit" || !selectedEmployee) {
      return services;
    }

    const filtered = services.filter((item) =>
      isServiceAssignedToEmployee(item, selectedEmployee),
    );

    const shouldKeepExistingEntryService =
      initialEntry &&
      String(service?.id) === String(initialEntry.serviceId) &&
      master === initialEntry.master;

    if (
      shouldKeepExistingEntryService &&
      service &&
      !filtered.some((item) => String(item.id) === String(service.id))
    ) {
      return [...filtered, service];
    }

    return filtered;
  }, [initialEntry, kind, master, selectedEmployee, service, services]);
  const isParallelVisit = kind === "visit" && isParallelService(service);
  const serviceVariant = useMemo(
    () =>
      service?.variants?.find(
        (variant) => Number(variant.duration) === Number(duration),
      ) ?? null,
    [duration, service],
  );
  const visitPricing = useMemo(() => {
    if (kind !== "visit" || !master || !date || !time || !serviceVariant?.price) {
      return null;
    }

    return calculateSiteBookingPrice({
      basePrice: serviceVariant.price,
      date,
      durationMinutes: duration,
      employee: selectedEmployee,
      time,
    });
  }, [date, duration, kind, master, selectedEmployee, serviceVariant, time]);
  useEffect(() => {
    if (kind !== "visit" || !serviceId) {
      return;
    }

    const isStillAvailable = availableServices.some(
      (item) => String(item.id) === String(serviceId),
    );

    if (!isStillAvailable) {
      allowAutoPricing();
      setFormValue("serviceId", "", {shouldValidate: false});
      setFormValue("amount", "", {shouldValidate: false});
      setFormValue("paidAmount", "", {shouldValidate: false});
    }
  }, [allowAutoPricing, availableServices, kind, serviceId, setFormValue]);
  useEffect(() => {
    if (!isParallelVisit) {
      if (secondaryMaster) {
        setFormValue("secondaryMaster", "", {shouldValidate: false});
      }
      return;
    }

    if (!secondaryMaster || secondaryMaster === master) {
      const fallbackMaster =
        employees.find((employee) => employee.name !== master)?.name ?? "";
      if (fallbackMaster && fallbackMaster !== secondaryMaster) {
        setFormValue("secondaryMaster", fallbackMaster, {shouldValidate: false});
      }
    }
  }, [employees, isParallelVisit, master, secondaryMaster, setFormValue]);

  useEffect(() => {
    if (kind !== "visit" || !visitPricing || pricingTouchedRef.current) {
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
  }, [amount, discount, kind, setFormValue, visitPricing]);
  const subtotalAmount = useMemo(() => {
    const manualAmount = toVisitNumber(amount);

    return manualAmount || visitPricing?.subtotal || 0;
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
  const clientQuery = normalizeClientLookup(client);
  const pickedProfile = findClientById(clients,pickedClientId);
  const currentProfile = pickedProfile && normalizeClientName(pickedProfile.name)===normalizeClientName(client)
    ? pickedProfile : findClientByName(clients,client);
  const clientRef = currentProfile ?? client;
  const clientMatches = useMemo(() => {
    if (!clientQuery) return [];
    return clients.filter((item) => getClientLookupText(item).includes(clientQuery));
  }, [clientQuery, clients]);
  const clientExists = useMemo(
    () =>
      Boolean(clientQuery) && clients.some(
        (item) =>
          normalizeClientLookup(item.name) === clientQuery ||
          normalizeClientLookup(item.phone) === clientQuery ||
          normalizeClientLookup(item.smsName) === clientQuery,
      ),
    [clientQuery, clients],
  );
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
      .filter(
        (visit) =>
          visit.kind !== "reserved" &&
          matchesClientRecord(visit, clients, clientName) &&
          (!initialEntry || visit.id !== initialEntry.id),
      )
      .sort((first, second) => getVisitTimestamp(second) - getVisitTimestamp(first))[0];
  const getAvailablePackagesForClient = (clientName) =>
    clientPackages.filter(
      (item) =>
        matchesClientRecord(item, clients, clientName) &&
        isRedeemableClientPackage(item, date),
    );
  const applyClientTemplate = (clientName) => {
    const previousVisit = findPreviousVisit(clientName);

    if (!previousVisit) {
      setClientTemplateApplied(true);
      return;
    }

    const previousService = findServiceByVisit(previousVisit);
    const nextDuration = getVisitDuration(previousVisit);
    const nextVariant = previousService?.variants?.find(
      (variant) => Number(variant.duration) === nextDuration,
    );
    const availablePackages = getAvailablePackagesForClient(clientName);
    const previousPackage = availablePackages.find(
      (item) => String(item.id) === String(previousVisit.packageUsageId),
    );
    const canUsePreviousPackagePayment =
      previousVisit.payment === "Пакет" && availablePackages.length > 0;

    setFormValue("serviceId", previousService?.id ?? previousVisit.serviceId ?? "");
    setFormValue("duration", String(nextDuration));
    setFormValue(
      "amount",
      previousVisit.amount === "" || previousVisit.amount === undefined
        ? nextVariant?.price ?? ""
        : previousVisit.amount,
    );
    setFormValue(
      "payment",
      canUsePreviousPackagePayment
        ? "Пакет"
        : previousVisit.payment === "Пакет"
          ? "Наличные"
          : previousVisit.payment || "Наличные",
    );
    setFormValue(
      "packageUsageId",
      canUsePreviousPackagePayment
        ? previousPackage?.id ?? availablePackages[0]?.id ?? ""
        : "",
    );
    setFormValue("commissionType", previousVisit.commissionType || "Без комиссии");
    setFormValue("tip", previousVisit.tip ?? "");
    setFormValue("extra", previousVisit.extra ?? "");
    setFormValue("debt", "");
    setFormValue("discount", previousVisit.discount ?? "");
    setFormValue("note", previousVisit.note ?? "");
    setFormValue("cashAmount", previousVisit.cashAmount ?? "");
    setFormValue("cardAmount", previousVisit.cardAmount ?? "");
    if (previousVisit.master) {
      setFormValue("master", previousVisit.master);
    }
    skipInitialPricingRef.current = true;
    setClientTemplateApplied(true);
  };
  const handleCreateClientClick = async () => {
    if (!onCreateClient || creatingClient) {
      return;
    }

    const nextClientName = String(client ?? "").trim();
    if (!nextClientName) {
      return;
    }

    setCreatingClient(true);
    try {
      const savedClient = await onCreateClient(nextClientName);
      if (savedClient?.name) {
        setFormValue("client", savedClient.name, { shouldValidate: false });
        setPickedClientId(savedClient.id);
        applyClientTemplate(savedClient);
      }
    } finally {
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
  const durationOptions = useMemo(
    () =>
      [...new Set([30, 45, 60, 75, 90, 120, ...(service?.variants ?? []).map((variant) => Number(variant.duration))])]
        .filter(Boolean)
        .sort((first, second) => first - second),
    [service],
  );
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
                    if (profile) applyClientTemplate(profile);
                  }}
                />
              )}
            />
            <FieldError message={errors.client?.message} />
          </label>
          <input type="hidden" name="clientId" value={waitlistBooking ? selectedClientId ?? "" : currentProfile?.id ?? ""}/>
          {waitlistBooking ? <p className="text-xs text-muted-foreground">Клиент связан с заявкой. После сохранения заявка станет обработанной.</p> : null}
          {!waitlistBooking && client && !clientExists && clientMatches.length === 0 && (
            <div className="flex items-center justify-between calendar-info-card calendar-info-card-error">
              <span className="calendar-info-card-title">Такого клиента нет в базе.</span>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={creatingClient}
                onClick={handleCreateClientClick}
              >
                {creatingClient ? "Добавляем..." : "Добавить клиента"}
              </Button>
            </div>
          )}
          {client && clientExists && clientTemplateApplied && !initialEntry && (
            <p className="text-2xs font-token-error font-medium px-1">
              Данные заполнены по предыдущему визиту клиента.
            </p>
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
          {kind === "visit" ? "Время и мастер" : "Время"}
        </legend>
        <div className="calendar-time-grid grid grid-cols-2 md:grid-cols-4 gap-3">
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
          {kind === "visit" ? (
            <label className="calendar-duration-field calendar-form-field">
              Длительность
              <Select
                {...register("duration")}
                aria-invalid={Boolean(errors.duration)}
                value={duration}
                className="w-full"
                onChange={(event) => {
                  const nextDuration = Number(event.target.value);
                  const nextVariant = service?.variants?.find(
                    (variant) => Number(variant.duration) === nextDuration,
                  );
                  allowAutoPricing();
                  setFormValue("duration", String(nextDuration));
                  setFormValue("paidAmount", "");
                  setFormValue("cashAmount", "");
                  setFormValue("cardAmount", "");
                  if (nextVariant) {
                    setFormValue("amount", nextVariant.price);
                  }
                }}
              >
                {durationOptions.map((value) => (
                  <option key={value} value={value}>
                    {value} мин
                  </option>
                ))}
              </Select>
              <FieldError message={errors.duration?.message} />
            </label>
          ) : (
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
          <label className="calendar-master-field calendar-form-field">
            Мастер
            <Select
              {...register("master")}
              aria-invalid={Boolean(errors.master)}
              value={master}
              className="w-full"
              onChange={(event) => setFormValue("master", event.target.value)}
            >
              {employees.map((employee) => (
                <option key={employee.id}>{employee.name}</option>
              ))}
            </Select>
            <FieldError message={errors.master?.message} />
          </label>
          {isParallelVisit ? (
            <label className="calendar-master-field calendar-form-field">
              Второй мастер
              <Select
                {...register("secondaryMaster")}
                value={secondaryMaster}
                className="w-full"
                onChange={(event) => setFormValue("secondaryMaster", event.target.value)}
              >
                <option value="">Выберите мастера</option>
                {employees
                  .filter((employee) => employee.name !== master)
                  .map((employee) => (
                    <option key={employee.id}>{employee.name}</option>
                  ))}
              </Select>
            </label>
          ) : null}
        </div>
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
          <fieldset className="calendar-payment-section calendar-form-section">
            <legend className="calendar-form-legend">Услуга и оплата</legend>
            <div className="calendar-payment-grid grid grid-cols-2 md:grid-cols-4 gap-3">
              <label className="calendar-service-field calendar-form-field col-span-2">
                Услуга
                <Select
                  {...register("serviceId")}
                  aria-invalid={Boolean(errors.serviceId)}
                  value={serviceId}
                  className="w-full"
                  onChange={(event) => {
                    const nextService = services.find(
                      (item) => String(item.id) === String(event.target.value),
                    );
                    const nextVariant =
                      nextService?.variants?.find(
                        (variant) => Number(variant.duration) === Number(duration),
                      ) ?? nextService?.variants?.[0];
                    allowAutoPricing();
                    setFormValue("serviceId", event.target.value);
                    if (nextVariant?.duration && Number(nextVariant.duration) !== Number(duration)) {
                      setFormValue("duration", String(nextVariant.duration));
                      setFormValue("endTime", toTime(toMinutes(time) + Number(nextVariant.duration)));
                    }
                    setFormValue("paidAmount", "");
                    setFormValue("cashAmount", "");
                    setFormValue("cardAmount", "");
                    setFormValue("amount", nextVariant?.price ?? "");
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
              <label className="calendar-amount-field calendar-form-field">
                <FieldLabel hint={quotedSitePrice ? "Сохранена цена из заявки. При смене услуги или длительности проверьте новую цену." : "Цена из прайса. Можно изменить вручную."}>Стоимость</FieldLabel>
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
                  К оплате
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
                  {[
                    "Наличные",
                    "Карта",
                    "Наличные + карта",
                    ...paymentMethods.filter(
                      (method) => !["Наличные", "Карта", "Наличные + карта"].includes(method),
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

          <OptionalCalendarSection mobile={isMobile} title="Дополнительные условия" description={extraSummary || "Скидка, доплата, чай, долг"} initiallyOpen={Boolean(initialEntry && [initialEntry.tip, initialEntry.extra, initialEntry.debt, initialEntry.discount].some(value => toVisitNumber(value) !== 0))}>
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
        <OptionalCalendarSection mobile={isMobile} title="Комментарий" description={note ? "Есть заметка" : "При необходимости"} initiallyOpen={Boolean(initialEntry?.note || selectedNote)}>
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
    <form className="calendar-entry-form" noValidate onSubmit={submitForm}>
      {isMobile ? <div className="calendar-mobile-fields">{formFields}</div> : formFields}
      <div className="calendar-form-actions">
        {isMobile && kind === "visit" && service && visitPricing && !isPackagePayment ? (
          <div className="calendar-mobile-total"><span>Расчётная сумма</span><strong>{formatMoney(chargedAmount)}</strong></div>
        ) : null}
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
function OptionalCalendarSection({mobile, title, description, initiallyOpen, children}) {
  const [open, setOpen] = useState(initiallyOpen);
  if (!mobile) return children;
  return (
    <details className="calendar-mobile-disclosure" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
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
