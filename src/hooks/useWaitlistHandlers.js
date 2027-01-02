import {useCallback, useRef, useState} from "react";
import {
  createWaitlistEntry,
  deleteWaitlistEntry,
  rejectWaitlistEntry,
  restoreWaitlistEntry,
  updateWaitlistEntry,
} from "../api/waitlist.js";
import {fetchClientById} from "../api/clients.js";
import {appendMissingWaitlistClients,resolveWaitlistBookingClient} from "../utils/waitlistLiveSync.js";
import {getTodayInput} from "../utils/dateHelpers.js";
import {getClientMessageName} from "../utils/clientMessageName.js";
import {resolveAutomatedMessageTemplate} from "../utils/messageTemplates.js";
import {
  buildFreedCalendarSlot,
  buildWaitlistEntry,
  defaultWaitlistOfferTemplate,
  findWaitlistMatches,
  formatWaitlistSlotLabel,
  parseWaitlistEntryDetails,
  isWaitlistEntryBookable,
  isWaitlistEntryActive,
  personalizeWaitlistOfferTemplate,
} from "../utils/waitlist.js";

const applyWaitlistUpdate = (entries, saved) => entries.map((entry) => (
  Number(entry.id) === Number(saved.id) && !(Date.parse(entry.updatedAt) > Date.parse(saved.updatedAt))
    ? saved
    : entry
));

export function useWaitlistHandlers({
  appSettings,
  clientProfiles,
  messageTemplates = [],
  openClientMessageTemplates,
  openCreateCalendarEntry,
  pushNotification,
  serviceCatalog = [],
  setWaitlistEntries,
  setClientProfiles,
  waitlistEntries,
}) {
  const [pendingFreedSlot, setPendingFreedSlot] = useState(null);
  const [waitlistModalOpen, setWaitlistModalOpen] = useState(false);
  const [editingWaitlistEntry, setEditingWaitlistEntry] = useState(null);
  const [waitlistDefaults, setWaitlistDefaults] = useState(null);
  const restoringIdsRef = useRef(new Set());
  const offeringIdsRef = useRef(new Set());

  const closeWaitlistModal = useCallback(() => {
    setWaitlistModalOpen(false);
    setEditingWaitlistEntry(null);
    setWaitlistDefaults(null);
  }, []);

  const openCreateWaitlistEntry = useCallback((defaults = null) => {
    setEditingWaitlistEntry(null);
    setWaitlistDefaults(defaults);
    setWaitlistModalOpen(true);
  }, []);

  const openEditWaitlistEntry = useCallback((entry) => {
    setEditingWaitlistEntry(entry);
    setWaitlistDefaults(null);
    setWaitlistModalOpen(true);
  }, []);

  const saveWaitlistEntry = useCallback(
    async (formValues) => {
      if (editingWaitlistEntry) {
        const nextEntry = {
          updatedAt: editingWaitlistEntry.updatedAt,
          note: formValues.note,
          preferredDate: formValues.preferredDate,
          preferredMaster: formValues.preferredMaster,
          preferredService: formValues.preferredService,
          preferredTimeFrom: formValues.preferredTimeFrom,
          preferredTimeTo: formValues.preferredTimeTo,
        };

        let savedEntry;
        try {
          const response = await updateWaitlistEntry(editingWaitlistEntry.id, nextEntry);
          savedEntry = response.data;
        } catch (error) {
          pushNotification({
            title: "Лист ожидания не обновлён",
            message: error?.message || "Backend не принял изменения",
            persist: false,
          });
          return false;
        }

        setWaitlistEntries((current) => applyWaitlistUpdate(current, savedEntry));
        pushNotification({
          title: "Лист ожидания обновлён",
          message: savedEntry.clientName,
        });
      } else {
        const nextEntry = buildWaitlistEntry({
          client: formValues.client,
          clientProfiles,
          createId: () => undefined,
          note: formValues.note,
          preferredDate: formValues.preferredDate,
          preferredMaster: formValues.preferredMaster,
          preferredService: formValues.preferredService,
          preferredTimeFrom: formValues.preferredTimeFrom,
          preferredTimeTo: formValues.preferredTimeTo,
        });

        if (!nextEntry) {
          pushNotification({
            title: "Не удалось добавить в лист",
            message: "Выберите клиента из базы",
            tone: "urgent",
          });
          return false;
        }

        let savedEntry;
        try {
          const response = await createWaitlistEntry(nextEntry);
          savedEntry = response?.data ?? nextEntry;
        } catch (error) {
          pushNotification({
            title: "Не удалось добавить в лист",
            message: error?.message || "Backend не принял запись ожидания",
            tone: "urgent",
          });
          return false;
        }

        setWaitlistEntries((current) => [savedEntry, ...current]);
        pushNotification({
          title: "Клиент добавлен в лист ожидания",
          message: savedEntry.clientName,
        });
      }

      closeWaitlistModal();
      return true;
    },
    [
      clientProfiles,
      closeWaitlistModal,
      editingWaitlistEntry,
      pushNotification,
      setWaitlistEntries,
    ],
  );

  const restoreWaitlistEntryHandler = useCallback(
    async (entryOrId) => {
      const candidate = typeof entryOrId === "object"
        ? entryOrId
        : waitlistEntries.find((item) => Number(item.id) === Number(entryOrId));
      const numericId = Number(candidate?.id ?? entryOrId);
      if (!numericId || restoringIdsRef.current.has(numericId)) return;
      restoringIdsRef.current.add(numericId);

      try {
        const response = await restoreWaitlistEntry(numericId, candidate?.updatedAt);
        const restored = response?.data;
        setWaitlistEntries((current) =>
          current.map((item) => {
            if (Number(item.id) !== numericId) return item;
            if (restored) return restored;
            const prevStatus = item.payload?.previousStatus || "active";
            const nextPayload = { ...(item.payload || {}) };
            delete nextPayload.deletedAt;
            delete nextPayload.previousStatus;
            return { ...item, status: prevStatus, payload: nextPayload };
          }),
        );
        pushNotification({
          title: "Заявка восстановлена",
          message: restored?.clientName || "Запись возвращена в очередь",
          tone: "success",
        });
      } catch (error) {
        pushNotification({
          title: "Не удалось восстановить заявку",
          message: error?.message || "Ошибка сервера",
          persist: false,
        });
      } finally {
        restoringIdsRef.current.delete(numericId);
      }
    },
    [pushNotification, setWaitlistEntries, waitlistEntries],
  );

  const removeWaitlistEntry = useCallback(
    async (entry) => {
      if (!entry?.id) return;
      const targetId = Number(entry.id);

      try {
        const response = await deleteWaitlistEntry(targetId, entry.updatedAt);
        const deletedEntry = response?.data ?? {
          ...entry,
          status: "deleted",
          payload: {
            ...(entry.payload && typeof entry.payload === "object" ? entry.payload : {}),
            deletedAt: new Date().toISOString(),
            previousStatus: entry.status || "active",
          },
        };

        setWaitlistEntries((current) =>
          current.map((item) => (Number(item.id) === targetId ? deletedEntry : item)),
        );

        pushNotification({
          title: "Заявка удалена",
          message: entry.clientName || "Заявка из очереди",
          tone: "neutral",
          actions: [
            {
              action: "undo_waitlist_delete",
              entityId: targetId,
              label: "Отменить",
              onClick: () => restoreWaitlistEntryHandler(deletedEntry),
            },
          ],
        });
      } catch (error) {
        pushNotification({
          title: "Не удалено из очереди",
          message: error?.message || "Backend не удалил запись",
          persist: false,
        });
      }
    },
    [pushNotification, restoreWaitlistEntryHandler, setWaitlistEntries],
  );

  const rejectWaitlistRequest = useCallback(async (entry) => {
    if(!entry?.id || !isWaitlistEntryBookable(entry))return false;
    try{
      const response=await rejectWaitlistEntry(entry.id,entry.updatedAt);
      setWaitlistEntries(current=>applyWaitlistUpdate(current,response.data));
      pushNotification({title:"Заявка отклонена",message:entry.clientName,tone:"neutral"});
      return true;
    }catch(error){
      pushNotification({title:"Не удалось отклонить заявку",message:error?.message||"Обновите очередь",persist:false});
      return false;
    }
  },[pushNotification,setWaitlistEntries]);

  const markWaitlistOffered = useCallback(
    async (entry, slot) => {
      if (!isWaitlistEntryActive(entry) || !isWaitlistEntryBookable(entry) || offeringIdsRef.current.has(entry.id)) return false;
      offeringIdsRef.current.add(entry.id);
      const nextEntry = {
        updatedAt: entry.updatedAt,
        lastOfferedAt: new Date().toISOString(),
        lastOfferedSlot: slot,
        status: "offered",
      };
      let savedEntry;
      try {
        ({data: savedEntry} = await updateWaitlistEntry(entry.id, nextEntry));
      } catch (error) {
        pushNotification({
          title: "Лист ожидания не обновлён",
          message: error?.message || "Backend не принял предложение слота",
          persist: false,
        });
        return false;
      } finally {
        offeringIdsRef.current.delete(entry.id);
      }

      setWaitlistEntries((current) => applyWaitlistUpdate(current, savedEntry));
      return true;
    },
    [pushNotification, setWaitlistEntries],
  );

  const closeWaitlistOffer = useCallback(() => {
    setPendingFreedSlot(null);
  }, []);

  const notifyCalendarSlotFreed = useCallback(
    (entry) => {
      if (appSettings.waitlistEnabled === false || entry?.kind !== "visit") {
        return;
      }

      const slot = buildFreedCalendarSlot(entry);
      const matches = findWaitlistMatches({
        excludeClientId: entry.clientId,
        slot,
        waitlistEntries,
      });

      if (matches.length > 0) {
        setPendingFreedSlot({matches, slot});
        return;
      }

      pushNotification({
        title: "Слот освободился",
        message: formatWaitlistSlotLabel(slot),
      });
    },
    [appSettings.waitlistEnabled, pushNotification, waitlistEntries],
  );

  const messageWaitlistClient = useCallback(
    (entry) => {
      const client = clientProfiles.find(
        (item) => String(item.id) === String(entry.clientId),
      );

      if (!client) {
        return;
      }

      // Opening the composer is not evidence that an offer was sent.
      openClientMessageTemplates(client);
      closeWaitlistOffer();
    },
    [
      clientProfiles,
      closeWaitlistOffer,
      openClientMessageTemplates,
    ],
  );

  const buildWaitlistOfferMessage = useCallback(
    (entry, slot) => {
      const client = clientProfiles.find(
        (item) => String(item.id) === String(entry.clientId),
      );

      return personalizeWaitlistOfferTemplate(
        resolveAutomatedMessageTemplate({
          appSettings,
          client,
          defaultTemplate: defaultWaitlistOfferTemplate,
          messageTemplates,
          purpose: "waitlist-offer",
        }),
        {
          clientName: getClientMessageName(client) || entry.clientName,
          master: entry.preferredMaster || slot.master,
          service: entry.preferredService || slot.service,
          slot,
          studio: appSettings.studioName || "NUARR",
        },
      );
    },
    [
      appSettings,
      clientProfiles,
      messageTemplates,
    ],
  );

  const markWaitlistBooked = useCallback(
    async (id, calendarEntry) => {
      if (!id) return;
      const numericId = Number(id);
      setWaitlistEntries((current) => current.map((item) => {
        if (Number(item.id) !== numericId ||
          Date.parse(item.updatedAt) > Date.parse(calendarEntry?.waitlistUpdatedAt)) return item;
        return {
          ...item,
          payload: {...item.payload, linkedCalendarEntryId: String(calendarEntry?.id || "")},
          status: "booked",
          updatedAt: calendarEntry?.waitlistUpdatedAt ?? item.updatedAt,
        };
      }));
    },
    [setWaitlistEntries],
  );

  const bookingRequestRef = useRef(false);
  const bookWaitlistEntryFromPanel = useCallback(
    async (entry, slot = null, confirmWaitlistRequest = false) => {
      const details = parseWaitlistEntryDetails(entry, clientProfiles);
      if (!isWaitlistEntryBookable(entry)) {
        pushNotification({title: "Заявка уже обработана", message: "Обновите очередь перед повторной записью.", persist: false});
        return false;
      }
      if(bookingRequestRef.current) return false;
      bookingRequestRef.current=true;
      let linkedClient;
      try {
        linkedClient=await resolveWaitlistBookingClient(entry,clientProfiles,fetchClientById);
      } catch {
        pushNotification({title:"Не удалось загрузить клиента",message:"Проверьте соединение и повторите запись.",persist:false});
        return false;
      } finally {bookingRequestRef.current=false;}
      if (!linkedClient?.id) {
        pushNotification({title: "Не найден профиль клиента", message: "Проверьте связь заявки с карточкой клиента перед записью.", persist: false});
        return false;
      }
      setClientProfiles?.(current=>appendMissingWaitlistClients(current,[linkedClient]));
      const requestedServiceId = entry.payload?.serviceId ?? entry.serviceId;
      const preferredService = details.preferredService || slot?.service || "";
      const cleanServiceName = preferredService.toLowerCase().trim();
      const namedServices = (serviceCatalog || []).filter((service) => String(service.name || "").trim().toLowerCase() === cleanServiceName);
      const matchedService = (serviceCatalog || []).find((service) => String(service.id) === String(requestedServiceId))
        ?? (namedServices.length === 1 ? namedServices[0] : null);

      openCreateCalendarEntry({
        amount: details.bookedPrice ?? "",
        bookingChannel: details.isSiteBooking ? "Сайт" : undefined,
        confirmWaitlistRequest,
        client: linkedClient.name,
        clientId: linkedClient.id,
        payment: "Не указано",
        date: slot?.date || entry.preferredDate || getTodayInput(),
        duration: details.durationMinutes,
        kind: "visit",
        master: slot?.master || entry.preferredMaster || "",
        note: details.clientComment ? `Заявка: ${details.clientComment}` : "",
        service: matchedService?.name || preferredService,
        serviceId: matchedService?.id || "",
        time: slot?.time || entry.preferredTimeFrom || "10:00",
        waitlistEntryId: entry.id,
        waitlistUpdatedAt: entry.updatedAt,
      });
      return true;
    },
    [clientProfiles, openCreateCalendarEntry, pushNotification, serviceCatalog,setClientProfiles],
  );

  const bookWaitlistClient = useCallback(async (entry, slot) => {
    if(await bookWaitlistEntryFromPanel(entry, slot)) closeWaitlistOffer();
  }, [bookWaitlistEntryFromPanel, closeWaitlistOffer]);

  const messageWaitlistEntryFromPanel = useCallback(
    (entry) => {
      const client = clientProfiles.find(
        (item) => String(item.id) === String(entry.clientId),
      );

      if (client) {
        openClientMessageTemplates(client);
      }
    },
    [clientProfiles, openClientMessageTemplates],
  );

  return {
    bookWaitlistClient,
    bookWaitlistEntryFromPanel,
    buildWaitlistOfferMessage,
    closeWaitlistModal,
    closeWaitlistOffer,
    editingWaitlistEntry,
    markWaitlistBooked,
    markWaitlistOffered,
    messageWaitlistClient,
    messageWaitlistEntryFromPanel,
    notifyCalendarSlotFreed,
    openCreateWaitlistEntry,
    openEditWaitlistEntry,
    pendingFreedSlot,
    removeWaitlistEntry,
    rejectWaitlistRequest,
    restoreWaitlistEntry: restoreWaitlistEntryHandler,
    saveWaitlistEntry,
    waitlistDefaults,
    waitlistModalOpen,
  };
}
