import {shouldConfirmRequestedSlot} from "../utils/calendarRequests.js";
import {useCallback, useState} from "react";
import {attachClientLink,findClientById,findClientByName} from "../utils/clientLinks.js";
import {
  buildCalendarEntryFromForm,
  buildJournalVisitUpdateFromEntry,
} from "../utils/calendarEntryForm.js";
import {normalizeCalendarEntryTiming, shouldReopenCompletedCalendarEntry} from "../utils/calendarEntryTiming.js";
import {
  getCalendarConflicts,
  getCalendarShiftWarning,
} from "../utils/calendarConflicts.js";
import {getTodayInput} from "../utils/dateHelpers.js";
import {buildCompletionVisit, canCloseVisit} from "../utils/visitCompletion.js";
import {
  completeVisit,
  createCalendarEntry,
  deleteCompletedCalendarEntry,
  deleteCalendarEntry as deleteBackendCalendarEntry,
  revertCompletedVisit,
  updateCalendarEntry,
  updateCompletedVisit,
  updateJournalFinancialVisit,
  updateVisit,
} from "../api/visits.js";

export function useCalendarActions({
  appSettings,
  calendarEntries,
  calendarEntryDefaults = {},
  certificates,
  clientPackages,
  clientProfiles,
  createLocalId,
  editingCalendarEntry,
  editingJournalVisit,
  employees,
  getCalendarServiceColor,
  onCalendarSlotFreed,
  onWaitlistEntryBooked,
  pushNotification,
  serviceCatalog,
  setActiveClientAlertId,
  setActivePage,
  setCalendarEntries,
  setCalendarEntryDefaults,
  setCalendarEntryModalOpen,
  setClientAlertsOpen,
  setClientPackages,
  setCertificates,
  setEditingCalendarEntry,
  setEditingJournalVisit,
  setQuickClientMessage,
  setVisits,
  visits,
}) {
  const [pendingCalendarAction, setPendingCalendarAction] = useState(null);
  const [pendingCalendarConflict, setPendingCalendarConflict] = useState(null);

  const notifyCalendarConflict = useCallback(
    (conflicts, shiftWarning, title) => {
      const warningParts = [];
      const conflictCount = Array.isArray(conflicts) ? conflicts.length : 0;

      if (shiftWarning) {
        warningParts.push(shiftWarning);
      }

      if (conflictCount > 0) {
        warningParts.push(
          conflictCount === 1
            ? "Есть пересечение с другой записью"
            : `Есть пересечения с ${conflictCount} записями`,
        );
      }

      pushNotification({
        title,
        message:
          warningParts.length > 0
            ? warningParts.join(" · ")
            : "Есть конфликт расписания, проверьте запись перед сохранением",
        persist: false,
        tone: "urgent",
      });
    },
    [pushNotification],
  );

  const withReviewedVisitVersion = useCallback((entry) => {
    const visit = visits.find((item) => String(item.calendarEntryId) === String(entry.id));
    return {...entry, expectedVisitUpdatedAt: visit?.updatedAt};
  }, [visits]);

  const openEditCalendarEntry = useCallback((entry) => {
    setEditingJournalVisit(null);
    setEditingCalendarEntry(withReviewedVisitVersion(entry));
    setCalendarEntryDefaults({});
    setCalendarEntryModalOpen(true);
  }, [
    setCalendarEntryDefaults,
    setCalendarEntryModalOpen,
    setEditingCalendarEntry,
    setEditingJournalVisit,
    withReviewedVisitVersion,
  ]);

  const openCreateCalendarEntry = useCallback((defaults = {}) => {
    setEditingCalendarEntry(null);
    setEditingJournalVisit(null);
    setCalendarEntryDefaults(defaults);
    setCalendarEntryModalOpen(true);
  }, [
    setCalendarEntryDefaults,
    setCalendarEntryModalOpen,
    setEditingCalendarEntry,
    setEditingJournalVisit,
  ]);

  const saveExistingCalendarEntry = useCallback(
    async (entry, previousEntry, {allowConflict = false} = {}) => {
      const expectedUpdatedAt = previousEntry?.updatedAt;
      const requestEntry = {
        ...entry,
        ...(expectedUpdatedAt ? {expectedUpdatedAt} : {}),
        ...(allowConflict ? {allowConflict: true} : {}),
      };
      if (previousEntry?.status !== "completed" || entry.kind !== "visit") {
        const response = await updateCalendarEntry(entry.id, requestEntry);
        return response?.data ?? entry;
      }

      const previousVisit = visits.find(
        (visit) =>
          String(visit.id) === String(previousEntry.visitId) ||
          String(visit.calendarEntryId) === String(entry.id),
      );
      if(previousVisit?.packageUsageId&&previousVisit?.certificateUsageId) throw Error("Смешанное списание пакета и сертификата требует отдельной проверки. Данные не изменены.");
      const expectedVisitUpdatedAt = previousEntry.expectedVisitUpdatedAt ?? previousVisit?.updatedAt;
      const shouldReopen = shouldReopenCompletedCalendarEntry(entry, previousEntry);
      const response = shouldReopen
        ? await revertCompletedVisit({
            calendarEntryId: entry.id,
            calendarEntryPatch: requestEntry,
            expectedCalendarUpdatedAt: expectedUpdatedAt,
            expectedVisitUpdatedAt,
            visitId: previousVisit?.id ?? previousEntry.visitId,
          })
        : await updateCompletedVisit({
            calendarEntryId: entry.id,
            calendarEntry: requestEntry,
            visit: {
              ...buildJournalVisitUpdateFromEntry(previousVisit, entry, clientProfiles),
              expectedUpdatedAt: expectedVisitUpdatedAt,
            },
            visitId: previousVisit?.id ?? previousEntry.visitId,
          });
      const {
        calendarEntry,
        certificate,
        clientPackage,
        deletedVisitId,
        restoredCertificates = [],
        restoredClientPackages = [],
        visit,
      } = response.data;

      setVisits((current) => shouldReopen
        ? current.filter((item) => item.id !== deletedVisitId && item.calendarEntryId !== entry.id)
        : current.map((item) => item.id === visit.id ? visit : item),
      );
      const packagesToApply = clientPackage
        ? [...restoredClientPackages, clientPackage]
        : restoredClientPackages;
      const certificatesToApply = certificate
        ? [...restoredCertificates, certificate]
        : restoredCertificates;
      if (packagesToApply.length > 0) {
        setClientPackages((current) => packagesToApply.reduce(
          (next, saved) => next.some((item) => item.id === saved.id)
            ? next.map((item) => item.id === saved.id ? saved : item)
            : [saved, ...next],
          current,
        ));
      }
      if (certificatesToApply.length > 0) {
        setCertificates((current) => certificatesToApply.reduce(
          (next, saved) => next.some((item) => item.id === saved.id)
            ? next.map((item) => item.id === saved.id ? saved : item)
            : [saved, ...next],
          current,
        ));
      }
      return calendarEntry;
    },
    [clientProfiles, setCertificates, setClientPackages, setVisits, visits],
  );

  const saveCalendarEntry = useCallback(
    async (entry, isEditing, {allowConflict = false} = {}) => {
      let savedEntry = entry;
      try {
        if (isEditing) {
          savedEntry = await saveExistingCalendarEntry(entry, editingCalendarEntry, {allowConflict});
        } else {
          const response = await createCalendarEntry({
            ...entry,
            ...(calendarEntryDefaults?.waitlistEntryId
              ? {
                  waitlistEntryId: calendarEntryDefaults.waitlistEntryId,
                  waitlistUpdatedAt: calendarEntryDefaults.waitlistUpdatedAt,
                }
              : {}),
            ...(allowConflict ? {allowConflict: true} : {}),
          });
          savedEntry = response?.data ?? entry;
        }
      } catch (error) {
        pushNotification({
          title: isEditing ? "Календарь не обновлен" : "Запись не добавлена",
          message: error?.message || "Не удалось сохранить запись в backend",
          persist: false,
        });
        return;
      }

      setCalendarEntries((current) =>
        isEditing
          ? current.map((item) => (item.id === savedEntry.id ? savedEntry : item))
          : [...current, savedEntry],
      );
      const bookedWaitlistId = calendarEntryDefaults?.waitlistEntryId;
      if (bookedWaitlistId && !isEditing) {
        onWaitlistEntryBooked?.(bookedWaitlistId, savedEntry);
      }
      setCalendarEntryModalOpen(false);
      setEditingCalendarEntry(null);
      setCalendarEntryDefaults({});
      pushNotification({
        title: isEditing ? "Календарь обновлен" : "Добавлено в календарь",
        message:
          savedEntry.kind === "visit"
            ? `${savedEntry.client} · ${savedEntry.time}`
            : savedEntry.title,
      });
    },
    [
      editingCalendarEntry,
      calendarEntryDefaults,
      onWaitlistEntryBooked,
      pushNotification,
      saveExistingCalendarEntry,
      setCalendarEntries,
      setCalendarEntryDefaults,
      setCalendarEntryModalOpen,
      setEditingCalendarEntry,
    ],
  );

  const completeCalendarVisit = useCallback(
    async (entry, payment) => {
      if (!canCloseVisit(entry)) return false;
      const visit = attachClientLink(clientProfiles, buildCompletionVisit(entry,payment,createLocalId()));
      const existingVisit = visits.find((item) => item.calendarEntryId === entry.id);
      const hasExistingVisit = Boolean(existingVisit);
      let savedVisit = existingVisit ?? visit;

      {
        const completedAt = new Date().toISOString();
        let savedEntry = {
          ...entry,
          completedAt,
          status: "completed",
          visitId: savedVisit.id,
        };
        let completeResponse;

        try {
          completeResponse = await completeVisit({
            calendarEntryId: entry.id,
            completedAt,
            expectedCalendarUpdatedAt: entry.updatedAt,
            manualCompletion: true,
            visit,
          });
          if(!completeResponse?.data?.visit?.id || completeResponse?.data?.calendarEntry?.status!=="completed") throw Error("Сервер не подтвердил завершение. Обновите визиты перед повтором.");
          savedVisit = completeResponse.data.visit;
          savedEntry = completeResponse.data.calendarEntry;
        } catch (error) {
          pushNotification({
            title: "Визит не завершен",
            message: error?.message || "Не удалось завершить визит в backend",
            persist: false,
          });
          return false;
        }

        const savedClientPackage = completeResponse?.data?.clientPackage;
        const savedCertificate = completeResponse?.data?.certificate;

        setVisits((current) =>
          current.some((item) => item.calendarEntryId === entry.id)
            ? current.map((item) =>
                item.calendarEntryId === entry.id || item.id === savedVisit.id
                  ? savedVisit
                  : item,
              )
            : [savedVisit, ...current],
        );
        setCalendarEntries((current) =>
          current.map((item) => (item.id === entry.id ? savedEntry : item)),
        );
        if (savedClientPackage) {
          setClientPackages((current) =>
            current.some((item) => item.id === savedClientPackage.id)
              ? current.map((item) =>
                  item.id === savedClientPackage.id ? savedClientPackage : item,
                )
              : [savedClientPackage, ...current],
          );
        }
        if (savedCertificate) {
          setCertificates((current) =>
            current.some((item) => item.id === savedCertificate.id)
              ? current.map((item) =>
                  item.id === savedCertificate.id ? savedCertificate : item,
                )
              : [savedCertificate, ...current],
          );
        }

        if (!hasExistingVisit) {
          pushNotification({
            title: "Визит завершен",
            message: `${entry.client} добавлен в журнал визитов`,
          });
        }

        return true;
      }
    },
    [
      clientProfiles,
      createLocalId,
      pushNotification,
      setCalendarEntries,
      setClientPackages,
      setCertificates,
      setVisits,
      visits,
    ],
  );

  const handleCalendarEntrySubmit = useCallback(
    async (eventOrForm) => {
      if (calendarEntryDefaults.manualCompletion) {
        if (!eventOrForm.completionPayment || !editingCalendarEntry) return false;
        const success=await completeCalendarVisit(editingCalendarEntry,eventOrForm.completionPayment);
        if(success){setCalendarEntryModalOpen(false);setEditingCalendarEntry(null);setCalendarEntryDefaults({});}
        return success;
      }
      eventOrForm.preventDefault?.();
      const formElement = eventOrForm.currentTarget ?? eventOrForm;
      const form = new FormData(formElement);
      const entry = buildCalendarEntryFromForm(form, {
        lockedWaitlistClientId: calendarEntryDefaults?.waitlistEntryId ? calendarEntryDefaults.clientId : undefined,
        certificates,
        clientPackages,
        clientProfiles,
        createLocalId,
        editingCalendarEntry,
        getCalendarServiceColor,
        serviceCatalog,
      });

      if (editingJournalVisit) {
        const previousVisit = editingJournalVisit;
        if(previousVisit.packageUsageId&&previousVisit.certificateUsageId){pushNotification({title:"Нужна проверка расчёта",message:"Этот визит оплачен пакетом и сертификатом. Обычная форма не может безопасно изменить обе операции.",persist:false});return;}
        const nextVisit = buildJournalVisitUpdateFromEntry(
          previousVisit,
          entry,
          clientProfiles,
        );
        const linkedEntry = calendarEntries.find(
          (calendarEntry) =>
            String(calendarEntry.id) === String(previousVisit.calendarEntryId) ||
            String(calendarEntry.visitId) === String(previousVisit.id),
        );
        const canUseCompletedVisitEndpoint =
          Boolean(previousVisit.calendarEntryId) &&
          linkedEntry?.status === "completed";
        const previousPaymentName = String(previousVisit.payment ?? "").trim().toLowerCase();
        const nextPaymentName = String(nextVisit.payment ?? "").trim().toLowerCase();
        const previousUsesFinancialLedger =
          Boolean(previousVisit.packageUsageId) ||
          Boolean(previousVisit.certificateUsageId) ||
          Number(previousVisit.packageSessionsUsed) > 0 ||
          Number(previousVisit.certificateAmountUsed) > 0 ||
          previousPaymentName.includes("пакет") ||
          previousPaymentName.includes("pakiet") ||
          previousPaymentName.includes("package") ||
          previousPaymentName.includes("сертификат") ||
          previousPaymentName.includes("certyfikat") ||
          previousPaymentName.includes("certificate");
        const nextUsesFinancialLedger =
          Boolean(nextVisit.packageUsageId) ||
          Boolean(nextVisit.certificateUsageId) ||
          Number(nextVisit.packageSessionsUsed) > 0 ||
          Number(nextVisit.certificateAmountUsed) > 0 ||
          nextPaymentName.includes("пакет") ||
          nextPaymentName.includes("pakiet") ||
          nextPaymentName.includes("package") ||
          nextPaymentName.includes("сертификат") ||
          nextPaymentName.includes("certyfikat") ||
          nextPaymentName.includes("certificate");
        const canUseJournalFinancialEndpoint =
          !canUseCompletedVisitEndpoint &&
          !previousVisit.calendarEntryId &&
          (previousUsesFinancialLedger || nextUsesFinancialLedger);

        let savedVisit = nextVisit;
        let savedEntry = null;
        let savedClientPackage = null;
        let savedCertificate = null;
        let restoredClientPackages = [];
        let restoredCertificates = [];
        try {
          const response = canUseCompletedVisitEndpoint
            ? await updateCompletedVisit({
                calendarEntry: {
                  ...linkedEntry,
                  ...entry,
                  status: "completed",
                  visitId: previousVisit.id,
                },
                calendarEntryId: previousVisit.calendarEntryId,
                visit: nextVisit,
                visitId: previousVisit.id,
              })
            : canUseJournalFinancialEndpoint
              ? await updateJournalFinancialVisit(previousVisit.id, nextVisit)
              : await updateVisit(previousVisit.id, nextVisit);
          savedVisit = response?.data ?? nextVisit;
          if (canUseCompletedVisitEndpoint || canUseJournalFinancialEndpoint) {
            savedVisit = response?.data?.visit ?? nextVisit;
            savedEntry = response?.data?.calendarEntry ?? null;
            savedClientPackage = response?.data?.clientPackage ?? null;
            restoredClientPackages = Array.isArray(response?.data?.restoredClientPackages)
              ? response.data.restoredClientPackages
              : [];
            savedCertificate = response?.data?.certificate ?? null;
            restoredCertificates = Array.isArray(response?.data?.restoredCertificates)
              ? response.data.restoredCertificates
              : [];
          }
        } catch (error) {
          pushNotification({
            title: "Визит не обновлен",
            message: error?.message || "Не удалось обновить визит в backend",
            persist: false,
          });
          return;
        }

        setVisits((current) =>
          current.map((visit) =>
            visit.id === previousVisit.id ? savedVisit : visit,
          ),
        );
        if (savedEntry) {
          setCalendarEntries((current) =>
            current.map((calendarEntry) =>
              calendarEntry.id === savedEntry.id ? savedEntry : calendarEntry,
            ),
          );
        }
        const clientPackagesToApply = [
          ...restoredClientPackages,
          ...(savedClientPackage ? [savedClientPackage] : []),
        ];
        if (clientPackagesToApply.length > 0) {
          setClientPackages((current) =>
            clientPackagesToApply.reduce(
              (nextPackages, packageItem) =>
                nextPackages.some((item) => item.id === packageItem.id)
                  ? nextPackages.map((item) =>
                      item.id === packageItem.id ? packageItem : item,
                    )
                  : [packageItem, ...nextPackages],
              current,
            ),
          );
        }
        const certificatesToApply = [
          ...restoredCertificates,
          ...(savedCertificate ? [savedCertificate] : []),
        ];
        if (certificatesToApply.length > 0) {
          setCertificates((current) =>
            certificatesToApply.reduce(
              (nextCertificates, certificateItem) =>
                nextCertificates.some((item) => item.id === certificateItem.id)
                  ? nextCertificates.map((item) =>
                      item.id === certificateItem.id ? certificateItem : item,
                    )
                  : [certificateItem, ...nextCertificates],
              current,
            ),
          );
        }
        setCalendarEntryModalOpen(false);
        setEditingJournalVisit(null);
        setEditingCalendarEntry(null);
        setCalendarEntryDefaults({});
        pushNotification({
          title: "Визит обновлен",
          message: `${savedVisit.client} · ${savedVisit.service}`,
        });
        return;
      }

      const isEditing = Boolean(editingCalendarEntry);
      if(!isEditing&&shouldConfirmRequestedSlot(entry,calendarEntryDefaults))entry.status="confirmed";
      const conflicts = getCalendarConflicts(
        entry,
        calendarEntries,
        editingCalendarEntry?.id,
      );
      const shiftWarning = getCalendarShiftWarning(entry, {appSettings, employees});

      if (calendarEntryDefaults?.waitlistEntryId && (conflicts.length || shiftWarning)) {
        pushNotification({title:"Нельзя подтвердить заявку на это время",message:"Выберите свободное время в рабочей смене мастера.",persist:false});
        return;
      }

      if (
        appSettings.calendarConflictWarnings &&
        (conflicts.length > 0 || shiftWarning)
      ) {
        notifyCalendarConflict(
          conflicts,
          shiftWarning,
          isEditing ? "Запись требует подтверждения" : "Запись требует подтверждения",
        );
        setPendingCalendarConflict({
          entry,
          isEditing,
          conflicts,
          shiftWarning,
          type: "save",
        });
        return;
      }

      await saveCalendarEntry(entry, isEditing, {
        allowConflict: !calendarEntryDefaults?.waitlistEntryId && !appSettings.calendarConflictWarnings,
      });
    },
    [
      completeCalendarVisit,
      appSettings,
      calendarEntries,
      calendarEntryDefaults,
      certificates,
      clientPackages,
      clientProfiles,
      createLocalId,
      editingCalendarEntry,
      editingJournalVisit,
      employees,
      getCalendarServiceColor,
      pushNotification,
      saveCalendarEntry,
      serviceCatalog,
      setCalendarEntries,
      setClientPackages,
      setCalendarEntryDefaults,
      setCalendarEntryModalOpen,
      setCertificates,
      setEditingCalendarEntry,
      setEditingJournalVisit,
      setVisits,
      notifyCalendarConflict,
    ],
  );

  const deleteCalendarEntry = useCallback(
    async (entry) => {
      const linkedVisit = visits.find(
        (visit) => visit.id === entry.visitId || visit.calendarEntryId === entry.id,
      );
      const paymentName = String(linkedVisit?.payment ?? "").trim().toLowerCase();
      const usesPackage =
        Boolean(linkedVisit?.packageUsageId) ||
        Number(linkedVisit?.packageSessionsUsed) > 0 ||
        paymentName.includes("пакет") ||
        paymentName.includes("pakiet") ||
        paymentName.includes("package");
      const usesCertificate =
        Boolean(linkedVisit?.certificateUsageId) ||
        Number(linkedVisit?.certificateAmountUsed) > 0 ||
        paymentName.includes("сертификат") ||
        paymentName.includes("certyfikat") ||
        paymentName.includes("certificate");

      if (
        entry.status === "completed" &&
        linkedVisit &&
        (usesPackage || usesCertificate)
      ) {
        let response;

        try {
          response = await deleteCompletedCalendarEntry({
            calendarEntryId: entry.id,
            visitId: linkedVisit.id,
            expectedCalendarUpdatedAt: entry.updatedAt,
            expectedVisitUpdatedAt: entry.expectedVisitUpdatedAt ?? linkedVisit.updatedAt,
          });
        } catch (error) {
          pushNotification({
            title: "Запись не удалена",
            message: error?.message || "Не удалось удалить запись в backend",
            persist: false,
          });
          return;
        }

        const deletedCalendarEntryId = response?.data?.deletedCalendarEntryId ?? entry.id;
        const deletedVisitId = response?.data?.deletedVisitId ?? linkedVisit.id;
        const restoredClientPackages = Array.isArray(response?.data?.restoredClientPackages)
          ? response.data.restoredClientPackages
          : [];
        const restoredCertificates = Array.isArray(response?.data?.restoredCertificates)
          ? response.data.restoredCertificates
          : [];

        setCalendarEntries((current) =>
          current.filter((item) => item.id !== deletedCalendarEntryId),
        );
        setVisits((current) =>
          current.filter(
            (visit) =>
              visit.id !== deletedVisitId &&
              visit.id !== linkedVisit.id &&
              visit.calendarEntryId !== entry.id,
          ),
        );
        if (restoredClientPackages.length > 0) {
          setClientPackages((current) =>
            restoredClientPackages.reduce(
              (nextPackages, restoredPackage) =>
                nextPackages.some((item) => item.id === restoredPackage.id)
                  ? nextPackages.map((item) =>
                      item.id === restoredPackage.id ? restoredPackage : item,
                    )
                  : [restoredPackage, ...nextPackages],
              current,
            ),
          );
        }
        if (restoredCertificates.length > 0) {
          setCertificates((current) =>
            restoredCertificates.reduce(
              (nextCertificates, restoredCertificate) =>
                nextCertificates.some((item) => item.id === restoredCertificate.id)
                  ? nextCertificates.map((item) =>
                      item.id === restoredCertificate.id ? restoredCertificate : item,
                    )
                  : [restoredCertificate, ...nextCertificates],
              current,
            ),
          );
        }

        onCalendarSlotFreed?.(entry);
        pushNotification({
          title: entry.kind === "visit" ? "Запись отменена" : "Резерв удален",
          message: entry.kind === "visit" ? entry.client : entry.title,
        });
        return;
      }

      try {
        await deleteBackendCalendarEntry(
          entry.id,
          entry.updatedAt,
          entry.expectedVisitUpdatedAt ?? linkedVisit?.updatedAt,
        );
      } catch (error) {
        pushNotification({
          title: "Запись не удалена",
          message: error?.message || "Не удалось удалить запись в backend",
          persist: false,
        });
        return;
      }

      setCalendarEntries((current) => current.filter((item) => item.id !== entry.id));
      if (linkedVisit) {
        setVisits((current) => current.filter((visit) => visit.id !== linkedVisit.id));
      }
      onCalendarSlotFreed?.(entry);
      pushNotification({
        title: entry.kind === "visit" ? "Запись отменена" : "Резерв удален",
        message: entry.kind === "visit" ? entry.client : entry.title,
      });
    },
    [
      onCalendarSlotFreed,
      pushNotification,
      setCalendarEntries,
      setCertificates,
      setClientPackages,
      setVisits,
      visits,
    ],
  );

  const performMoveCalendarEntry = useCallback(
    async (entryId, previousEntry, movedEntry, {allowConflict = false} = {}) => {
      let savedEntry;
      try {
        savedEntry = await saveExistingCalendarEntry(movedEntry, previousEntry, {allowConflict});
      } catch (error) {
        pushNotification({
          title: "Запись не перенесена",
          message: error?.message || "Не удалось обновить календарь в backend",
          persist: false,
        });
        return;
      }

      setCalendarEntries((current) =>
        current.map((entry) => (entry.id === entryId ? savedEntry : entry)),
      );
    },
    [saveExistingCalendarEntry, setCalendarEntries, pushNotification],
  );

  const moveCalendarEntry = useCallback(
    async (entryId, nextPosition) => {
      const currentEntry = calendarEntries.find((entry) => entry.id === entryId);
      const movedEntry = currentEntry
        ? normalizeCalendarEntryTiming({...currentEntry, ...nextPosition}, currentEntry)
        : null;
      const conflicts = movedEntry
        ? getCalendarConflicts(movedEntry, calendarEntries, entryId)
        : [];
      const shiftWarning = movedEntry
        ? getCalendarShiftWarning(movedEntry, {appSettings, employees})
        : "";

      if (!movedEntry) {
        return;
      }

      if (
        appSettings.calendarConflictWarnings &&
        (conflicts.length > 0 || shiftWarning)
      ) {
        notifyCalendarConflict(
          conflicts,
          shiftWarning,
          "Перенос требует подтверждения",
        );
        setPendingCalendarConflict({
          entry: movedEntry,
          isEditing: true,
          conflicts,
          shiftWarning,
          previousEntry: withReviewedVisitVersion(currentEntry),
          type: "move",
        });
        return;
      }

      // Находим имя мастера для вывода в диалоге подтверждения
      const masterEmployee = employees.find((e) => String(e.id) === String(nextPosition.master));
      const masterName = masterEmployee ? masterEmployee.name : nextPosition.master;

      setPendingCalendarAction({
        type: "move",
        entry: currentEntry,
        previousEntry: withReviewedVisitVersion(currentEntry),
        nextPosition: { ...nextPosition, masterName },
        allowConflict: !appSettings.calendarConflictWarnings,
      });
    },
    [
      appSettings,
      calendarEntries,
      employees,
      notifyCalendarConflict,
      setPendingCalendarAction,
      withReviewedVisitVersion,
    ],
  );

  const confirmCalendarConflict = useCallback(async () => {
    if (!pendingCalendarConflict) {
      return;
    }

    const {entry, isEditing, previousEntry, type} = pendingCalendarConflict;

    if (type === "move") {
      await performMoveCalendarEntry(entry.id, previousEntry, entry, {allowConflict: true});
    } else {
      await saveCalendarEntry(entry, isEditing, {allowConflict: true});
    }

    setPendingCalendarConflict(null);
  }, [
    pendingCalendarConflict,
    saveCalendarEntry,
    performMoveCalendarEntry,
  ]);

  const performUpdateCalendarEntryStatus = useCallback(
    async (entry, status) => {
      const nextEntry = {...entry, status, expectedUpdatedAt: entry.updatedAt};
      let savedEntry = nextEntry;
      try {
        const response = await updateCalendarEntry(entry.id, nextEntry);
        savedEntry = response?.data ?? nextEntry;
      } catch (error) {
        pushNotification({
          title: "Статус не сохранен",
          message: error?.message || "Не удалось обновить календарь в backend",
          persist: false,
        });
        return;
      }

      if (["cancelled","no_show"].includes(status)) onCalendarSlotFreed?.(entry);
      setCalendarEntries((current) =>
        current.map((item) => (item.id === entry.id ? savedEntry : item)),
      );
      pushNotification({
        title: savedEntry.status === "confirmed" ? "Визит подтверждён" : "Статус визита обновлён",
        message: `${entry.client}: ${savedEntry.status === "cancelled" ? "отменён" : savedEntry.status === "confirmed" ? "подтверждён" : "обновлён"}`,
      });
    },
    [onCalendarSlotFreed, pushNotification, setCalendarEntries],
  );

  const updateCalendarEntryStatus = useCallback(
    async (entry, status) => {
      if (status === "cancelled") {
        setPendingCalendarAction({
          type: "cancel_status",
          entry,
          status,
        });
        return;
      }

      await performUpdateCalendarEntryStatus(entry, status);
    },
    [performUpdateCalendarEntryStatus],
  );

  const remindCalendarClient = useCallback(
    (entry) => {
      const client = entry.clientId ? findClientById(clientProfiles,entry.clientId) : findClientByName(clientProfiles,entry.client);

      if (!client || entry.restricted || entry.kind !== "visit" || entry.id == null) return;
      setQuickClientMessage({clientId:String(client.id),appointmentId:String(entry.id)});
      setClientAlertsOpen(false);
      setActiveClientAlertId(null);
    },
    [
      clientProfiles,
      setActiveClientAlertId,
      setClientAlertsOpen,
      setQuickClientMessage,
    ],
  );

  const repeatClientVisit = useCallback(
    (client, appointment) => {
      const repeatedService = serviceCatalog.find(
        (service) =>
          String(service.id) === String(appointment.repeatDefaults.serviceId) ||
          service.name === appointment.repeatDefaults.service,
      );

      setActivePage("calendar");
      openCreateCalendarEntry({
        amount: appointment.repeatDefaults.amount,
        bookingChannel: "Прямая повторная запись",
        client: client.name,
        clientId: client.id,
        date: getTodayInput(),
        duration: appointment.repeatDefaults.duration,
        kind: "visit",
        master: appointment.repeatDefaults.master,
        payment: appointment.repeatDefaults.payment,
        serviceId: repeatedService?.id ?? "",
        time: "10:00",
      });
    },
    [openCreateCalendarEntry, serviceCatalog, setActivePage],
  );

  const requestCalendarAction = useCallback((type, entry) => {
    if(type === "complete") {
      if(!canCloseVisit(entry)) return;
      setEditingJournalVisit(null);
      setEditingCalendarEntry(withReviewedVisitVersion(entry));
      setCalendarEntryDefaults({manualCompletion:true});
      setCalendarEntryModalOpen(true);
      return;
    }
    // Opening the form is not a write. Save/conflict and destructive actions
    // retain their existing confirmation paths.
    if (type === "edit") {
      openEditCalendarEntry(entry);
      return;
    }
    setPendingCalendarAction({type, entry: withReviewedVisitVersion(entry)});
  }, [openEditCalendarEntry, withReviewedVisitVersion,setEditingJournalVisit,setEditingCalendarEntry,setCalendarEntryDefaults,setCalendarEntryModalOpen]);

  const confirmCalendarAction = useCallback(() => {
    if (!pendingCalendarAction) {
      return;
    }

    const {type, entry} = pendingCalendarAction;

    if (type === "edit") {
      openEditCalendarEntry(entry);
    } else if (type === "delete") {
      deleteCalendarEntry(entry);
    } else if (type === "move") {
      const {allowConflict, nextPosition, previousEntry} = pendingCalendarAction;
      const movedEntry = normalizeCalendarEntryTiming({...entry, ...nextPosition}, previousEntry);
      performMoveCalendarEntry(entry.id, previousEntry, movedEntry, {allowConflict});
    } else if (type === "cancel_status") {
      const {status} = pendingCalendarAction;
      performUpdateCalendarEntryStatus(entry, status);
    }

    setPendingCalendarAction(null);
  }, [
    deleteCalendarEntry,
    openEditCalendarEntry,
    pendingCalendarAction,
    performMoveCalendarEntry,
    performUpdateCalendarEntryStatus,
  ]);


  return {
    cancelCalendarAction: () => setPendingCalendarAction(null),
    cancelCalendarConflict: () => setPendingCalendarConflict(null),
    confirmCalendarAction,
    confirmCalendarConflict,
    deleteCalendarEntry,
    handleCalendarEntrySubmit,
    moveCalendarEntry,
    onCalendarSlotFreed,
  openCreateCalendarEntry,
    openEditCalendarEntry,
    pendingCalendarAction,
    pendingCalendarConflict,
    remindCalendarClient,
    repeatClientVisit,
    requestCalendarAction,
    updateCalendarEntryStatus,
  };
}
