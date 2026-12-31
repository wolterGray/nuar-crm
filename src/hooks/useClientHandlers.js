import {useCallback, useRef} from "react";
import {
  attachClientLink,
  matchesClientRecord,
  remapClientRecords,
} from "../utils/clientLinks.js";
import {matchesCertificateClient} from "../utils/certificates.js";
import {resolveClientPackageStatus} from "../utils/clientPackages.js";
import {formatMoney, toDisplayDate} from "../utils/formatters.jsx";
import {toFinanceNumber} from "../utils/finance.js";
import {getPackageProgressLabel} from "../utils/packages.jsx";
import {getTodayInput} from "../utils/dateHelpers.js";
import {areAssetSaleDatesValid, parseSaleAmount} from "../utils/assetSale.js";
import {
  createClient,
  deleteClient,
  updateClient,
} from "../api/clients.js";
import {
  createClientPackage,
  deleteClientPackage,
  updateClientPackage,
} from "../api/financial.js";
import {findClientDuplicateCandidates, normalizeClientPhone} from "../utils/clientDuplicates.js";
import {getInlineBookingClient} from "../utils/bookingClientLookup.js";

export function useClientHandlers({
  clientProfiles,
  editingClient,
  editingClientPackage,
  openCreateCalendarEntry,
  packagesCatalog,
  pushNotification,
  requestEntityDelete,
  setActivePage,
  setCalendarEntries,
  setClientModalOpen,
  setClientPackageModalOpen,
  setClientPackages,
  setClientProfiles,
  setCertificates,
  setEditingClient,
  setEditingClientPackage,
  setVisits,
}) {
  const clientSubmitInFlightRef = useRef(false);
  const calendarClientSubmitInFlightRef = useRef(false);
  const openCreateClient = useCallback(
    (prefill = {}) => {
      setEditingClient(
        prefill?.name
          ? {
              name: prefill.name,
              source: "Не указано",
              messageLanguage: "Польский",
              preference: "Любой мастер",
              status: "Новый",
            }
          : null,
      );
      setClientModalOpen(true);
    },
    [setClientModalOpen, setEditingClient],
  );

  const openEditClient = useCallback(
    (client) => {
      setEditingClient(client);
      setClientModalOpen(true);
    },
    [setClientModalOpen, setEditingClient],
  );

  const updateClientNote = useCallback(
    async (client, note) => {
      const trimmedNote = String(note ?? "").trim();
      const changes = {expectedUpdatedAt: client.updatedAt, note: trimmedNote};

      try {
        const response = await updateClient(client.id, changes);
        const savedClient = response?.data ?? {...client, note: trimmedNote};
        setClientProfiles((current) =>
          current.map((item) => (item.id === client.id ? savedClient : item)),
        );
        return true;
      } catch (error) {
        pushNotification({
          title: "Заметка не сохранена",
          message: error?.message || "Не удалось обновить клиента в backend",
          persist: false,
        });
        return false;
      }
    },
    [pushNotification, setClientProfiles],
  );

  const handleClientSubmit = useCallback(
    async (eventOrForm) => {
      eventOrForm.preventDefault?.();

      if (clientSubmitInFlightRef.current) {
        return;
      }

      const formElement = eventOrForm.currentTarget ?? eventOrForm;
      const form = new FormData(formElement);
      const name = String(form.get("name") ?? "").trim();
      const previousName = editingClient?.name;

      if (!name) {
        return;
      }

      const client = {
        name,
        messageName: String(form.get("messageName") ?? "").trim(),
        birthday: String(form.get("birthday") ?? "").trim(),
        source: form.get("source"),
        messageLanguage: form.get("messageLanguage") || "Польский",
        preference: form.get("preference"),
        status: editingClient?.status || "Новый",
        tags: editingClient?.tags || "",
        note: String(form.get("note") ?? "").trim(),
      };

      for (const field of ["phone", "email", "instagram", "telegram"]) {
        if (form.has(field)) client[field] = String(form.get(field) ?? "").trim();
      }

      if (editingClient?.id) {
        client.id = editingClient.id;
        client.expectedUpdatedAt = editingClient.updatedAt;
      }

      if (!editingClient?.id) {
        const duplicateCandidate = findClientDuplicateCandidates(clientProfiles, client, {
          excludeClientId: editingClient?.id,
        }).find((candidate) => candidate.isBlocking);
        const duplicateClient = duplicateCandidate?.client;

        if (duplicateClient) {
          pushNotification({
            title: "Клиент уже есть",
            message: `${duplicateClient.name} уже в базе: ${duplicateCandidate.reasons.join(", ")}`,
            persist: false,
          });
          return;
        }
      }

      let savedClient = client;
      clientSubmitInFlightRef.current = true;
      try {
        const response = editingClient?.id
          ? await updateClient(editingClient.id, client)
          : await createClient(client);
        savedClient = response?.data ?? client;
      } catch (error) {
        pushNotification({
          title: editingClient ? "Клиент не обновлен" : "Клиент не добавлен",
          message: error?.message || "Не удалось сохранить клиента в backend",
          persist: false,
        });
        return;
      } finally {
        clientSubmitInFlightRef.current = false;
      }

      setClientProfiles((current) =>
        editingClient
          ? current.map((item) => (item.id === savedClient.id ? savedClient : item))
          : current.some((item) => String(item.id) === String(savedClient.id))
            ? current
            : [savedClient, ...current],
      );

      if (previousName && previousName !== savedClient.name) {
        const previousClient = {...savedClient, name: previousName};

        setVisits((current) =>
          remapClientRecords(current, clientProfiles, previousClient, savedClient),
        );
        setClientPackages((current) =>
          remapClientRecords(current, clientProfiles, previousClient, savedClient),
        );
        setCertificates((current) =>
          current.map((certificate) => {
            if (
              !matchesCertificateClient(certificate, clientProfiles, previousClient)
            ) {
              return certificate;
            }

            const nextCertificate = {...certificate};

            if (
              matchesClientRecord(
                {client: certificate.client, clientId: certificate.clientId},
                clientProfiles,
                previousClient,
              )
            ) {
              nextCertificate.client = savedClient.name;
              nextCertificate.clientId = savedClient.id;
            }

            if (
              certificate.recipient &&
              matchesClientRecord(
                {
                  client: certificate.recipient,
                  clientId: certificate.recipientId,
                },
                clientProfiles,
                previousClient,
              )
            ) {
              nextCertificate.recipient = savedClient.name;
              nextCertificate.recipientId = savedClient.id;
            }

            return nextCertificate;
          }),
        );
        setCalendarEntries((current) =>
          remapClientRecords(current, clientProfiles, previousClient, savedClient, {
            visitOnly: true,
          }),
        );
      }

      setClientModalOpen(false);
      setEditingClient(null);
      pushNotification({
        title: editingClient ? "Клиент обновлен" : "Клиент добавлен",
        message: `${savedClient.name} сохранен в базе клиентов`,
      });
    },
    [
      clientProfiles,
      editingClient,
      pushNotification,
      setCalendarEntries,
      setClientModalOpen,
      setClientPackages,
      setClientProfiles,
      setCertificates,
      setEditingClient,
      setVisits,
    ],
  );

  const requestDeleteClient = useCallback(
    (client) => {
      requestEntityDelete("client", client);
    },
    [requestEntityDelete],
  );

  const performDeleteClient = useCallback(
    async (client) => {
      try {
        await deleteClient(client.id, client.updatedAt);
      } catch (error) {
        pushNotification({
          title: "Клиент не удален",
          message: error?.message || "Не удалось удалить клиента в backend",
          persist: false,
        });
        return;
      }

      setClientProfiles((current) => current.filter((item) => item.id !== client.id));
      setClientPackages((current) =>
        current.filter(
          (packageItem) => !matchesClientRecord(packageItem, clientProfiles, client),
        ),
      );
      setCertificates((current) =>
        current.filter(
          (certificate) =>
            !matchesCertificateClient(certificate, clientProfiles, client),
        ),
      );
      pushNotification({
        title: "Клиент удален",
        message: `${client.name} удален из базы клиентов`,
      });
    },
    [clientProfiles, pushNotification, setCertificates, setClientPackages, setClientProfiles],
  );

  const addClientCalendarVisit = useCallback(
    (client) => {
      setActivePage("calendar");
      openCreateCalendarEntry({
        client: client.name,
        clientId: client.id,
        date: getTodayInput(),
        kind: "visit",
        time: "10:00",
      });
    },
    [openCreateCalendarEntry, setActivePage],
  );

  const addCalendarFormClient = useCallback(
    async (name, phone = "") => {
      if (calendarClientSubmitInFlightRef.current) return null;
      const draft = getInlineBookingClient({query: name, phone});
      if (draft.error) {
        pushNotification({title: "Клиент не добавлен", message: draft.error, persist: false});
        return null;
      }
      const {name: trimmedName, phone: trimmedPhone} = draft;
      const duplicates = findClientDuplicateCandidates(clientProfiles, draft).filter((candidate) => candidate.isBlocking);
      if (duplicates.length > 0) {
        const candidate = duplicates[0];
        // A same-name profile is reusable only when the submitted details
        // unambiguously agree. Never silently link a conflicting phone.
        if (duplicates.length === 1 && candidate.reasons.includes("точное имя") &&
            (!trimmedPhone || normalizeClientPhone(candidate.client.phone) === normalizeClientPhone(trimmedPhone))) {
          pushNotification({title: "Клиент уже есть", message: `${candidate.client.name} уже в базе клиентов`, persist: false});
          return candidate.client;
        }
        pushNotification({title: "Клиент уже есть", message: "Проверьте совпадение имени или телефона в разделе Клиенты.", persist: false});
        return null;
      }

      calendarClientSubmitInFlightRef.current = true;
      try {
        const response = await createClient({
          name: trimmedName,
          phone: trimmedPhone,
          email: "",
          birthday: "",
          instagram: "",
          telegram: "",
          source: "Не указано",
          messageLanguage: "Польский",
          preference: "Любой мастер",
          status: "Новый",
          tags: "",
          note: "",
        });
        const savedClient = response?.data;
        if (!savedClient) {
          pushNotification({
            title: "Клиент не добавлен",
            message: "Backend не вернул данные клиента",
            persist: false,
          });
          return null;
        }

        setClientProfiles((current) => current.some((item) => String(item.id) === String(savedClient.id)) ? current : [savedClient, ...current]);
        pushNotification({
          title: "Клиент добавлен",
          message: `${savedClient.name} теперь в базе клиентов`,
        });
        return savedClient;
      } catch (error) {
        pushNotification({
          title: "Клиент не добавлен",
          message: error?.message || "Не удалось сохранить клиента в backend",
          persist: false,
        });
        return null;
      } finally {
        calendarClientSubmitInFlightRef.current = false;
      }
    },
    [clientProfiles, pushNotification, setClientProfiles],
  );

  const openCreateClientPackage = useCallback((clientName) => {
    setEditingClientPackage(typeof clientName === "string" && clientName.trim() ? { client: clientName } : null);
    setClientPackageModalOpen(true);
  }, [setClientPackageModalOpen, setEditingClientPackage]);

  const openEditClientPackage = useCallback(
    (packageItem) => {
      setEditingClientPackage(packageItem);
      setClientPackageModalOpen(true);
    },
    [setClientPackageModalOpen, setEditingClientPackage],
  );

  const handleClientPackageSubmit = useCallback(
    async (event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      const packageTemplateId = Number(form.get("packageTemplateId"));
      const packageTemplate = packagesCatalog.find(
        (packageItem) => packageItem.id === packageTemplateId,
      );

      if (!packageTemplate && !editingClientPackage) {
        return;
      }

      const editing = Boolean(editingClientPackage?.id);
      const totalVisits = Number(form.get("totalVisits"));
      const remainingVisits = Number(form.get("remainingVisits"));
      const purchaseDate = String(form.get("purchaseDate") || "");
      const expiryDate = String(form.get("expiryDate") || "");
      const price = parseSaleAmount(form.get("price"));
      const missingHistoricalPrice = editing && (editingClientPackage.price == null || editingClientPackage.price === "") && String(form.get("price") ?? "").trim() === "";
      const dateChanged = !editing || toDisplayDate(purchaseDate) !== toDisplayDate(editingClientPackage?.purchaseDate) ||
        toDisplayDate(expiryDate) !== toDisplayDate(editingClientPackage?.expiryDate);
      if (!Number.isSafeInteger(totalVisits) || totalVisits <= 0 || !Number.isSafeInteger(remainingVisits) ||
          remainingVisits < 0 || remainingVisits > totalVisits || (price == null && !missingHistoricalPrice) ||
          (dateChanged && !areAssetSaleDatesValid(purchaseDate, expiryDate, !editing || Boolean(purchaseDate)))) {
        pushNotification({title: "Проверьте данные пакета", message: "Укажите сумму, дату продажи, корректный срок и остаток визитов.", persist: false});
        return;
      }
      const payment = String(form.get("payment") ?? "Не указано");
      const isMixedPayment = payment === "Наличные + карта";
      const cashAmount = isMixedPayment
        ? Math.max(0, toFinanceNumber(form.get("cashAmount")))
        : 0;
      const cardAmount = isMixedPayment
        ? Math.max(0, toFinanceNumber(form.get("cardAmount")))
        : 0;

      if (isMixedPayment && Math.abs(cashAmount + cardAmount - price) > 0.01) {
        pushNotification({
          title: "Оплата не сходится",
          message: `Наличные + карта должны дать ${formatMoney(price)}. Сейчас ${formatMoney(cashAmount + cardAmount)}.`,
          persist: false,
        });
        return;
      }

      const clientPackage = attachClientLink(clientProfiles, {
        ...(editingClientPackage?.id ? {id: editingClientPackage.id} : {}),
        ...(editingClientPackage?.updatedAt
          ? {expectedUpdatedAt: editingClientPackage.updatedAt}
          : {}),
        client: form.get("client"),
        packageId: packageTemplate?.id ?? editingClientPackage?.packageId,
        packageName: editing ? editingClientPackage?.packageName ?? packageTemplate?.name ?? "" : packageTemplate?.name ?? "",
        service: editing ? editingClientPackage?.service ?? packageTemplate?.service ?? "" : packageTemplate?.service ?? "",
        master: String(form.get("master") ?? ""),
        ...(editingClientPackage?.employeeId && String(form.get("master") ?? "") === (editingClientPackage.master ?? "") ? {employeeId: editingClientPackage.employeeId} : {}),
        totalVisits,
        remainingVisits,
        price,
        purchaseDate: toDisplayDate(purchaseDate),
        expiryDate: toDisplayDate(expiryDate),
        payment,
        cashAmount,
        cardAmount,
        status: remainingVisits <= 0 ? resolveClientPackageStatus(0) : String(form.get("status") || "Активен"),
      });
      let savedClientPackage;

      try {
        const response = editingClientPackage?.id
          ? await updateClientPackage(editingClientPackage.id, clientPackage)
          : await createClientPackage(clientPackage);
        savedClientPackage = response?.data ?? clientPackage;
      } catch (error) {
        pushNotification({
          title: editingClientPackage?.id ? "Остаток не обновлен" : "Пакет не продан",
          message: error?.message || "Backend не принял пакет клиента",
          persist: false,
        });
        return;
      }

      setClientPackages((current) =>
        editingClientPackage?.id
          ? current.map((item) =>
              item.id === savedClientPackage.id ? savedClientPackage : item,
            )
          : [savedClientPackage, ...current],
      );
      setClientPackageModalOpen(false);
      setEditingClientPackage(null);
      pushNotification({
        title: editingClientPackage?.id ? "Остаток обновлен" : "Пакет продан",
        message: `${savedClientPackage.client}: использовано ${getPackageProgressLabel(savedClientPackage)}`,
      });
    },
    [
      clientProfiles,
      editingClientPackage,
      packagesCatalog,
      pushNotification,
      setClientPackageModalOpen,
      setClientPackages,
      setEditingClientPackage,
    ],
  );

  const requestDeleteClientPackage = useCallback(
    (packageItem) => {
      requestEntityDelete("clientPackage", packageItem);
    },
    [requestEntityDelete],
  );

  const performDeleteClientPackage = useCallback(
    async (packageItem) => {
      try {
        await deleteClientPackage(packageItem.id, packageItem.updatedAt);
      } catch (error) {
        pushNotification({
          title: "Пакет клиента не удален",
          message: error?.message || "Backend не удалил пакет клиента",
          persist: false,
        });
        return;
      }

      setClientPackages((current) =>
        current.filter((item) => item.id !== packageItem.id),
      );
      pushNotification({
        title: "Пакет клиента удален",
        message: `${packageItem.client}: ${packageItem.packageName}`,
        undoAction: {
          type: "restore-client-package",
          payload: packageItem,
        },
      });
    },
    [pushNotification, setClientPackages],
  );

  return {
    addCalendarFormClient,
    addClientCalendarVisit,
    handleClientPackageSubmit,
    handleClientSubmit,
    openCreateClient,
    openCreateClientPackage,
    openEditClient,
    openEditClientPackage,
    performDeleteClient,
    performDeleteClientPackage,
    requestDeleteClient,
    requestDeleteClientPackage,
    updateClientNote,
  };
}
