import {calendarTargetFromAlert, appointmentCalendarTarget, isCalendarRequestAlert} from "./utils/calendarDeepLink.js";
import {fetchWaitlist} from "./api/waitlist.js";
import {useCallback, useEffect, useMemo, useRef, useState} from "react";
import {createPortal} from "react-dom";
import AppGate from "./components/AppGate.jsx";
import AppShell from "./components/AppShell.jsx";
import AppNavigation from "./components/AppNavigation.jsx";
import NotificationDrawer from "./components/NotificationDrawer.jsx";
import AppModals from "./components/AppModals.jsx";
import QuickClientMessage from "./components/QuickClientMessage.jsx";
import WaitlistFreedSlotDialog from "./components/WaitlistFreedSlotDialog.jsx";
import ClientSearchDialog from "./components/ClientSearchDialog.jsx";
import ErrorBoundary from "./components/ErrorBoundary.jsx";
import ToastStack from "./components/ToastStack.jsx";
import {PageNotificationsProvider} from "./components/PageNotifications.jsx";
import "./styles/index.css";
import {
  getServiceColor,
  serviceColorPalette,
} from "./utils/serviceColors.js";
import AppRoutes, {preloadAppRoute} from "./components/AppRoutes.jsx";
import {navItems, mobileNavItems} from "./constants/navigation.js";
import {scheduleMobileRoutePreload} from "./utils/mobileRoutePreload.js";
import {
  canViewPage,
  getDefaultPageForUser,
  hasPermission,
  PERMISSIONS,
} from "./utils/permissions.js";
import {isMobileViewport} from "./constants/breakpoints.js";
import {
  ACTIVE_PAGE_STORAGE_KEY,
  ALERT_FILTER_STORAGE_KEY,
  SETTINGS_STORAGE_KEY,
} from "./constants/storageKeys.js";
import {
  DEFAULT_STATS_DATE,
  defaultAppSettings,
} from "./constants/appDefaults.js";
import {
  AUTO_COMPLETED_CALENDAR_IDS_STORAGE_KEY,
  getInitialCrmCollections,
  loadAlertSnoozes,
  clearCrmCollectionsCache,
  loadCommunicationLog,
  loadDismissedClientAlerts,
  loadNotificationInbox,
  loadStoredAlertFilter,
  loadStoredActivePage,
  loadStoredCollection,
  loadStoredEmployees,
  loadStoredMessageTemplates,
  loadStoredPackages,
  loadStoredServices,
  loadStoredSettings,
  loadStoredSmsReminderLog,
  loadStoredReviewRequestLog,
  loadStoredInactiveFollowUpLog,
  loadStoredWaitlistEntries,
  loadStoredDayCloseRecords,
  loadStoredPayrollRecords,
  normalizeStoredSettings,
  IMPORT_DOCUMENTS_STORAGE_KEY,
  IMPORTED_MAIL_IDS_STORAGE_KEY,
  SUPPLIES_STORAGE_KEY,
  TASKS_STORAGE_KEY,
} from "./utils/crmStorage.js";
import {buildPaymentRows, filterPaymentRows} from "./utils/paymentRows.js";
import {getCertificateSaleSummary} from "./utils/finance.js";
import {buildEmployeeStats} from "./utils/employeeStats.js";
import {openSupplyOrderUrl} from "./utils/supplyOrder.js";
import {resolveColorTheme} from "./utils/colorTheme.js";
import {buildClientSearchIndex} from "./utils/clientSearch.js";
import {useCloudSync} from "./hooks/useCloudSync.js";
import {useScheduleStartup} from "./hooks/useScheduleStartup.js";
import {useCloudSaveActions} from "./hooks/useCloudSaveActions.js";
import {useDataBackup} from "./hooks/useDataBackup.js";
import {useEntityDelete} from "./hooks/useEntityDelete.js";
import {useAppSettingsHandlers} from "./hooks/useAppSettingsHandlers.js";
import {useFinancialOperations} from "./hooks/useFinancialOperations.js";
import {usePaymentJournal} from "./hooks/usePaymentJournal.js";
import {useCalendarActions} from "./hooks/useCalendarActions.js";
import {useEmployeeHandlers} from "./hooks/useEmployeeHandlers.js";
import {useClientHandlers} from "./hooks/useClientHandlers.js";
import {useCertificateHandlers} from "./hooks/useCertificateHandlers.js";
import {useServiceHandlers} from "./hooks/useServiceHandlers.js";
import {useMessageTemplateHandlers} from "./hooks/useMessageTemplateHandlers.js";
import {useTaskHandlers} from "./hooks/useTaskHandlers.js";
import {useSupplyHandlers} from "./hooks/useSupplyHandlers.js";
import {useMailImport} from "./hooks/useMailImport.js";
import {
  removeImportedMailIds,
  removeImportDocumentsByIds,
} from "./utils/importDocuments.js";
import {useBooksyGmailSync} from "./hooks/useBooksyGmailSync.js";
import {useWaitlistHandlers} from "./hooks/useWaitlistHandlers.js";
import {pendingRequestCount,reconcileWaitlistSnapshot} from "./utils/waitlistLiveSync.js";
import {isWaitlistEntryBookable} from "./utils/waitlist.js";
import {useWaitlistLiveSync} from "./hooks/useWaitlistLiveSync.js";
import {useDayCloseHandlers} from "./hooks/useDayCloseHandlers.js";
import {usePayrollHandlers} from "./hooks/usePayrollHandlers.js";
import {useDailyPayrollHandlers} from "./hooks/useDailyPayrollHandlers.js";
import {useInactiveFollowUp} from "./hooks/useInactiveFollowUp.js";
import {useReviewRequests} from "./hooks/useReviewRequests.js";
import {useSmsReminders} from "./hooks/useSmsReminders.js";
import {useAppRouting} from "./hooks/useAppRouting.js";
import {useClientSearch} from "./hooks/useClientSearch.js";
import {useTelegramDigest} from "./hooks/useTelegramDigest.js";
import {useToastNotifications} from "./hooks/useToastNotifications.js";
import {useAuth} from "./hooks/useAuth.js";
import {detachWebPushOnLogout} from "./utils/webPush.js";
import {useClientAlerts} from "./hooks/useClientAlerts.js";
import {useCrmLocalPersistence} from "./hooks/useCrmLocalPersistence.js";
import {useModalScrollLock} from "./hooks/useModalScrollLock.js";
import {useBulkSms} from "./hooks/useBulkSms.js";
import {useCommunicationLog} from "./hooks/useCommunicationLog.js";
import {usePullRefresh} from "./hooks/usePullRefresh.js";
import {usePersistentState} from "./hooks/usePersistentState.js";
import {updateNotificationEvent} from "./api/notificationEvents.js";
import {fetchClients} from "./api/clients.js";
import {fetchVisitState, fetchCalendarReminders} from "./api/visits.js";
import {makeVisitPopupKey, visitPopupSignature} from "./utils/visitReminderState.js";
import {findClientById,findClientByName} from "./utils/clientLinks.js";
import {fetchPackages, fetchServices} from "./api/services.js";
import {fetchEmployees} from "./api/employees.js";
import {fetchOperationsState} from "./api/operations.js";
import {
  fetchCertificates,
  fetchClientPackages,
  fetchDayCloseRecords,
  fetchFinancialState,
} from "./api/financial.js";
import {
  fetchSystemState,
  saveSystemStateEntries,
  SYSTEM_STATE_KEYS,
} from "./api/systemState.js";
let localIdSequence = 0;
const createLocalId = () => Date.now() * 1000 + ++localIdSequence;
const BOOKSY_GMAIL_LAST_SYNC_STORAGE_KEY = "nuar-crm-booksy-gmail-last-sync";
const DEFAULT_SERVICE_CATEGORIES = ["Массаж", "Комплексы"];

const loadStoredBooksyGmailLastSyncAt = () => {
  try {
    return window.localStorage.getItem(BOOKSY_GMAIL_LAST_SYNC_STORAGE_KEY) || "";
  } catch {
    return "";
  }
};

function App() {
  const [visits, setVisits] = useState(() => getInitialCrmCollections().visits);
  const [employees, setEmployees] = useState(loadStoredEmployees);
  const [clientProfiles, setClientProfiles] = useState(
    () => getInitialCrmCollections().clients,
  );
  const [serviceCatalog, setServiceCatalog] = useState(loadStoredServices);
  const [serviceCategories, setServiceCategories] = useState(DEFAULT_SERVICE_CATEGORIES);
  const [packagesCatalog, setPackagesCatalog] = useState(loadStoredPackages);
  const [clientPackages, setClientPackages] = useState(
    () => getInitialCrmCollections().clientPackages,
  );
  const [certificates, setCertificates] = useState(
    () => getInitialCrmCollections().certificates ?? [],
  );
  const [smsReminderLog, setSmsReminderLog] = useState(loadStoredSmsReminderLog);
  const [reviewRequestLog, setReviewRequestLog] = useState(loadStoredReviewRequestLog);
  const [inactiveFollowUpLog, setInactiveFollowUpLog] = useState(
    loadStoredInactiveFollowUpLog,
  );
  const [waitlistEntries, setWaitlistEntries] = useState(loadStoredWaitlistEntries);
  const [dayCloseRecords, setDayCloseRecords] = useState(loadStoredDayCloseRecords);
  const [payrollRecords, setPayrollRecords] = useState(loadStoredPayrollRecords);
  const [pendingDayClose, setPendingDayClose] = useState(null);
  const [pendingPayrollPaid, setPendingPayrollPaid] = useState(null);
  const [messageTemplates, setMessageTemplates] = useState(
    loadStoredMessageTemplates,
  );
  const [calendarEntries, setCalendarEntries] = useState(
    () => getInitialCrmCollections().calendarEntries,
  );
  const [dismissedClientAlertIds, setDismissedClientAlertIds] = useState(
    loadDismissedClientAlerts,
  );
  const [alertSnoozes, setAlertSnoozes] = useState(loadAlertSnoozes);
  const [communicationLog, setCommunicationLog] = useState(loadCommunicationLog);
  const [notificationInbox, setNotificationInbox] = useState(loadNotificationInbox);
  const [tasks, setTasks] = useState(() => loadStoredCollection(TASKS_STORAGE_KEY));
  const [supplies, setSupplies] = useState(() => loadStoredCollection(SUPPLIES_STORAGE_KEY));
  const [importDocuments, setImportDocuments] = useState(() =>
    loadStoredCollection(IMPORT_DOCUMENTS_STORAGE_KEY),
  );
  const [importedMailIds, setImportedMailIds] = useState(() =>
    loadStoredCollection(IMPORTED_MAIL_IDS_STORAGE_KEY),
  );
  const [autoCompletedCalendarEntryIds, setAutoCompletedCalendarEntryIds] =
    useState(() => loadStoredCollection(AUTO_COMPLETED_CALENDAR_IDS_STORAGE_KEY));
  const [booksyGmailLastSyncAt, setBooksyGmailLastSyncAt] = useState(
    loadStoredBooksyGmailLastSyncAt,
  );
  const [appSettings, setAppSettings] = usePersistentState(
    SETTINGS_STORAGE_KEY,
    loadStoredSettings,
    {
      deserialize: (value) => normalizeStoredSettings(JSON.parse(value)),
    },
  );
  const [activePage, setActivePageState] = usePersistentState(
    ACTIVE_PAGE_STORAGE_KEY,
    loadStoredActivePage,
    {
      deserialize: (value) => {
        const pageExists =
          navItems.some((item) => item.page === value) || value === "site" || value === "more";
        return pageExists && value !== "home"
          ? value
          : isMobileViewport()
            ? "today"
            : "calendar";
      },
      serialize: (value) => value,
    },
  );
  const setActivePage = useAppRouting(activePage, setActivePageState);
  const initialRoutePageRef = useRef(activePage);
  const [initialRouteReady, setInitialRouteReady] = useState(false);
  useEffect(() => {
    let active = true;
    preloadAppRoute(initialRoutePageRef.current)
      .catch(() => {})
      .finally(() => {
        if (active) setInitialRouteReady(true);
      });
    return () => {
      active = false;
    };
  }, []);
  const [employeeModalOpen, setEmployeeModalOpen] = useState(false);
  const [clientModalOpen, setClientModalOpen] = useState(false);
  const [serviceModalOpen, setServiceModalOpen] = useState(false);
  const [packageModalOpen, setPackageModalOpen] = useState(false);
  const [clientPackageModalOpen, setClientPackageModalOpen] = useState(false);
  const [certificateModalOpen, setCertificateModalOpen] = useState(false);
  const [editingCertificate, setEditingCertificate] = useState(null);
  const [messageTemplateModalOpen, setMessageTemplateModalOpen] = useState(false);
  const [calendarEntryModalOpen, setCalendarEntryModalOpen] = useState(false);
  const [taskModalOpen, setTaskModalOpen] = useState(false);
  const [supplyModalOpen, setSupplyModalOpen] = useState(false);
  const [financialOperationModalOpen, setFinancialOperationModalOpen] = useState(false);
  const [clientDetailsOpen, setClientDetailsOpen] = useState(false);
  const [editingFinancialOperation, setEditingFinancialOperation] = useState(null);
  const [editingJournalVisit, setEditingJournalVisit] = useState(null);
  const [editingEmployee, setEditingEmployee] = useState(null);
  const [editingClient, setEditingClient] = useState(null);
  const [editingService, setEditingService] = useState(null);
  const [serviceCreateType, setServiceCreateType] = useState("service");
  const [editingPackage, setEditingPackage] = useState(null);
  const [editingClientPackage, setEditingClientPackage] = useState(null);
  const [editingMessageTemplate, setEditingMessageTemplate] = useState(null);
  const [editingCalendarEntry, setEditingCalendarEntry] = useState(null);
  const [editingTask, setEditingTask] = useState(null);
  const [editingSupply, setEditingSupply] = useState(null);
  const [openPaymentActionMenuId, setOpenPaymentActionMenuId] = useState(null);
  const [paymentFilters, setPaymentFilters] = useState({
    master: "",
    payment: "",
    client: "",
    date: "",
  });
  const [paymentQualityFocusToken, setPaymentQualityFocusToken] = useState(0);
  const [calendarEntryDefaults, setCalendarEntryDefaults] = useState({});
  const [clientAlertsOpen, setClientAlertsOpen] = useState(false);
  const [alertFilter, setAlertFilter] = useState(loadStoredAlertFilter);
  const [alertFocus, setAlertFocus] = useState(null);
  const [calendarFocusLoad,setCalendarFocusLoad]=useState(null);
  const [notificationSlot, setNotificationSlot] = useState(null);
  const [, setActiveClientAlertId] = useState(null);
  const [preferredMessageClientId, setPreferredMessageClientId] = useState("");
  const [quickClientMessage,setQuickClientMessage] = useState(null);
  const contentRef = useRef(null);
  const taskEditorDirtyRef = useRef(false);
  const onSessionLostRef = useRef(() => {});
  const systemStateSyncRef = useRef(null);
  const [systemStateSaveRevision, setSystemStateSaveRevision] = useState(0);
  const [sharedSettingsLoadRevision, setSharedSettingsLoadRevision] = useState(0);

  const {closeNotification, notifications, pushNotification, pushNotificationRef, pruneVisitReminders} =
    useToastNotifications({
      createLocalId,
      setNotificationInbox,
    });

  const {
    authReady,
    authSession,
    handleCancelRecovery,
    handleGoogleLogin,
    handleLogin,
    handleLogout,
    handleResetPassword,
    handleUpdatePassword,
    passwordRecovery,
    resetToken,
  } = useAuth({
    onSessionLostRef,
    pushNotification,
  });

  const {scheduleStartupStatus, reportScheduleResource} = useScheduleStartup(authSession?.user, activePage);

  useEffect(() => {
    if (!authSession?.user || !initialRouteReady || !isMobileViewport()) return undefined;
    return scheduleMobileRoutePreload({
      host: window, connection: navigator.connection,
      routes: mobileNavItems.map(item => item.page),
      initialPage: initialRoutePageRef.current,
      canView: page => canViewPage(page, authSession.user), preload: preloadAppRoute,
    });
  }, [authSession?.user, initialRouteReady]);

  const handleAppLogout = useCallback(async () => {
    setQuickClientMessage(null);
    setPreferredMessageClientId("");
    await detachWebPushOnLogout().catch(() => {});
    await handleLogout();
  }, [handleLogout]);

  // Reset/switch in-memory CRM collections on user session change to prevent data leakage
  const prevSessionIdentityRef = useRef(undefined);
  const hasSeenAuthenticatedSessionRef = useRef(false);

  useEffect(() => {
    const currentUserId = authSession?.user?.id ?? null;
    const currentUserRole = String(authSession?.user?.role || "").toLowerCase();
    const sessionIdentity = currentUserId
      ? `${currentUserId}:${currentUserRole}:${authSession?.user?.employeeId ?? "none"}`
      : null;
    const previousIdentity = prevSessionIdentityRef.current;

    const targetUser = authSession?.user;
    const isNowOwner = currentUserRole === "owner" || targetUser?.id === "local-admin";
    const shouldResetCollections = previousIdentity !== undefined && previousIdentity !== sessionIdentity && (
      !sessionIdentity ||
      !isNowOwner ||
      hasSeenAuthenticatedSessionRef.current
    );

    if (shouldResetCollections) {
      clearCrmCollectionsCache();
      queueMicrotask(() => {
        const initial = isNowOwner && targetUser
          ? getInitialCrmCollections(targetUser)
          : {visits: [], clients: [], calendarEntries: [], clientPackages: [], certificates: []};
        setVisits(initial.visits);
        setClientProfiles(initial.clients);
        setCalendarEntries(initial.calendarEntries);
        setClientPackages(initial.clientPackages);
        setCertificates(initial.certificates);
        setDayCloseRecords(isNowOwner ? loadStoredDayCloseRecords(targetUser) : []);
        setPayrollRecords(isNowOwner ? loadStoredPayrollRecords(targetUser) : []);
        setCommunicationLog(isNowOwner ? loadCommunicationLog(targetUser) : []);
        setWaitlistEntries(isNowOwner ? loadStoredWaitlistEntries(targetUser) : []);
        if (!isNowOwner) {
          setEmployees([]);
          setPackagesCatalog([]);
          setServiceCatalog([]);
          setSupplies([]);
          setTasks([]);
          setMessageTemplates([]);
        }
      });
    }

    if (sessionIdentity) hasSeenAuthenticatedSessionRef.current = true;
    prevSessionIdentityRef.current = sessionIdentity;
  }, [authSession?.user]);

  // Automatically switch to first accessible page if current activePage is forbidden
  useEffect(() => {
    if (!authSession?.user) return;
    if (!canViewPage(activePage, authSession.user)) {
      const targetPage = getDefaultPageForUser(authSession.user);
      setActivePage(targetPage);
    }
  }, [authSession?.user, activePage, setActivePage]);

  useEffect(() => {
    if (!authSession || !hasPermission(authSession.user, PERMISSIONS.CLIENTS_VIEW)) {
      return undefined;
    }

    let active = true;

    const loadBackendClients = async () => {
      try {
        const response = await fetchClients();
        if (!active) {
          return;
        }

        if (!Array.isArray(response?.data)) throw new Error("Ответ со списком клиентов неполный");
        setClientProfiles(response.data);
        reportScheduleResource("clients", true);
      } catch (error) {
        if (!active) {
          return;
        }

        reportScheduleResource("clients", false);
        pushNotification({
          title: "Клиенты не загружены",
          message: error?.message || "Не удалось загрузить клиентов из backend",
          persist: false,
        });
      }
    };

    loadBackendClients();

    return () => {
      active = false;
    };
  }, [authSession, pushNotification, reportScheduleResource]);

  useEffect(() => {
    if (!authSession) return undefined;
    const canViewCatalog = hasPermission(authSession.user, PERMISSIONS.CATALOG_VIEW);
    const canViewSalonFinances = hasPermission(
      authSession.user,
      PERMISSIONS.FINANCE_VIEW_SALON_STATS,
    );
    if (!canViewCatalog || canViewSalonFinances) return undefined;

    let active = true;
    Promise.allSettled([fetchPackages(), fetchClientPackages(), fetchCertificates()])
      .then((results) => {
        if (!active) return;
        const [packagesResult, clientPackagesResult, certificatesResult] = results;
        if (packagesResult.status === "fulfilled") {
          setPackagesCatalog(
            Array.isArray(packagesResult.value?.data) ? packagesResult.value.data : [],
          );
        }
        if (clientPackagesResult.status === "fulfilled") {
          setClientPackages(
            Array.isArray(clientPackagesResult.value?.data)
              ? clientPackagesResult.value.data
              : [],
          );
        }
        if (certificatesResult.status === "fulfilled") {
          setCertificates(
            Array.isArray(certificatesResult.value?.data)
              ? certificatesResult.value.data
              : [],
          );
        }

        const failed = results.filter((result) => result.status === "rejected");
        if (failed.length) {
          pushNotification({
            title: "Часть данных пакетов не загружена",
            message: failed[0].reason?.message || "Повторите загрузку позже",
            persist: false,
          });
        }
      });

    return () => {
      active = false;
    };
  }, [authSession, pushNotification]);

  const refreshBackendVisits = useCallback(async ({isCurrent = () => true} = {}) => {
    const canViewCalendar = authSession && (
      hasPermission(authSession.user, PERMISSIONS.CALENDAR_VIEW_ALL) ||
      hasPermission(authSession.user, PERMISSIONS.CALENDAR_VIEW_ASSIGNED)
    );
    if (!canViewCalendar) {
      return false;
    }

    try {
      const response = await fetchVisitState();
      if (!isCurrent()) {
        return false;
      }

      const data = response?.data;
      if (!Array.isArray(data?.calendarEntries) || !Array.isArray(data?.visits)) {
        throw new Error("Ответ с записями календаря неполный");
      }
      setCalendarEntries(data.calendarEntries);
      setVisits(data.visits);
      reportScheduleResource("visits", true);
      return true;
    } catch (error) {
      if (isCurrent()) {
        reportScheduleResource("visits", false);
        pushNotification({
          title: "Визиты не загружены",
          message: error?.message || "Не удалось загрузить календарь из backend",
          persist: false,
        });
      }
      return false;
    }
  }, [authSession, pushNotification, reportScheduleResource]);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      refreshBackendVisits({isCurrent: () => active});
    }, 0);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [refreshBackendVisits]);

  useEffect(() => {
    if (!authSession) {
      return undefined;
    }

    let active = true;

    const loadBackendCatalogs = async () => {
      const canViewCatalog =
        hasPermission(authSession.user, PERMISSIONS.CATALOG_VIEW) ||
        hasPermission(authSession.user, PERMISSIONS.CATALOG_MANAGE);
      const canFetchEmployees =
        hasPermission(authSession.user, PERMISSIONS.CALENDAR_VIEW_ALL) ||
        hasPermission(authSession.user, PERMISSIONS.CALENDAR_VIEW_ASSIGNED) ||
        hasPermission(authSession.user, PERMISSIONS.EMPLOYEES_MANAGE) ||
        hasPermission(authSession.user, PERMISSIONS.PAYOUTS_VIEW_OWN);

      const [servicesResult, employeesResult] = await Promise.allSettled([
        canViewCatalog ? fetchServices() : Promise.resolve(null),
        canFetchEmployees ? fetchEmployees() : Promise.resolve(null),
      ]);
      try {
        if (!active) {
          return;
        }

        if (canViewCatalog) {
          const loaded = servicesResult.status === "fulfilled" && Array.isArray(servicesResult.value?.data);
          if (loaded) setServiceCatalog(servicesResult.value.data);
          reportScheduleResource("services", loaded);
        }
        if (canFetchEmployees) {
          const loaded = employeesResult.status === "fulfilled" && Array.isArray(employeesResult.value?.data);
          if (loaded) setEmployees(employeesResult.value.data);
          reportScheduleResource("employees", loaded);
        }

        const failed = [servicesResult, employeesResult].filter(
          (result) => result.status === "rejected",
        );
        if (failed.length) throw failed[0].reason;
      } catch (error) {
        if (!active) {
          return;
        }

        pushNotification({
          title: "Каталоги не загружены",
          message: error?.message || "Не удалось загрузить услуги и мастеров из backend",
          persist: false,
        });
      }
    };

    loadBackendCatalogs();

    return () => {
      active = false;
    };
  }, [authSession, pushNotification, reportScheduleResource]);

  const reportWaitlistReady = useCallback(() => reportScheduleResource("requests", true), [reportScheduleResource]);
  const waitlistEntriesRef=useWaitlistLiveSync({user:authSession?.user,enabled:canViewPage("operations",authSession?.user),activePage,entries:waitlistEntries,setEntries:setWaitlistEntries,clientProfiles,setClientProfiles,canReadLinkedClients:canViewPage("requests",authSession?.user)&&canViewPage("clients",authSession?.user),onSnapshotReady:reportWaitlistReady});

  useEffect(() => {
    if (!authSession || !canViewPage("operations", authSession.user)) {
      return undefined;
    }

    let active = true;

    const loadBackendOperations = async () => {
      const atStart=waitlistEntriesRef.current;
      try {
        const response = await fetchOperationsState();
        if (!active) {
          return;
        }

        const data = response?.data ?? {};
        setTasks(Array.isArray(data.tasks) ? data.tasks : []);
        if (Array.isArray(data.waitlistEntries)) {
          setWaitlistEntries(current=>reconcileWaitlistSnapshot(current,data.waitlistEntries,atStart));
          reportScheduleResource("requests", true);
        } else {
          reportScheduleResource("requests", false);
        }
        setSupplies(Array.isArray(data.supplies) ? data.supplies : []);
        setMessageTemplates(
          Array.isArray(data.messageTemplates) ? data.messageTemplates : [],
        );
        setCommunicationLog(
          Array.isArray(data.communicationLog) ? data.communicationLog : [],
        );
      } catch (error) {
        if (!active) {
          return;
        }

        reportScheduleResource("requests", false);
        pushNotification({
          title: "Операции не загружены",
          message: error?.message || "Не удалось загрузить операционный блок из backend",
          persist: false,
        });
      }
    };

    loadBackendOperations();

    return () => {
      active = false;
    };
  }, [authSession, pushNotification, waitlistEntriesRef, reportScheduleResource]);

  useEffect(() => {
    if (!authSession) {
      return undefined;
    }

    let active = true;

    const loadBackendFinancialState = async () => {
      const canViewFinances = hasPermission(
        authSession.user,
        PERMISSIONS.FINANCE_VIEW_SALON_STATS,
      );
      const canCloseDay = hasPermission(authSession.user, PERMISSIONS.FINANCE_DAY_CLOSE);
      if (!canViewFinances && !canCloseDay) {
        return;
      }

      try {
        const response = await (canViewFinances ? fetchFinancialState() : fetchDayCloseRecords());
        if (!active) {
          return;
        }

        if (!canViewFinances) {
          setDayCloseRecords(Array.isArray(response?.data) ? response.data : []);
          return;
        }

        const data = response?.data ?? {};
        const loadedPackages = Array.isArray(data.packages) ? data.packages : [];
        const rawClientPackages = Array.isArray(data.clientPackages) ? data.clientPackages : [];
        const rawCertificates = Array.isArray(data.certificates) ? data.certificates : [];

        setPackagesCatalog(loadedPackages);
        setClientPackages(
          rawClientPackages.map((item) => {
            const linkedClient = clientProfiles.find(
              (client) => String(client.id) === String(item.clientId),
            );
            const clientName =
              item.client ||
              item.clientName ||
              item.payload?.client ||
              item.payload?.clientName ||
              linkedClient?.name ||
              "";
            const pkgName =
              item.packageName ||
              item.name ||
              item.payload?.packageName ||
              item.payload?.name ||
              (item.packageId ? loadedPackages.find((p) => String(p.id) === String(item.packageId))?.name : "") ||
              "";
            const serviceName =
              item.service ||
              item.payload?.service ||
              (item.packageId ? loadedPackages.find((p) => String(p.id) === String(item.packageId))?.service : "") ||
              "";
            return {
              ...item,
              client: clientName,
              clientName: clientName || item.clientName,
              packageName: pkgName,
              service: serviceName,
            };
          }),
        );
        setCertificates(
          rawCertificates.map((cert) => {
            const linkedClient = clientProfiles.find(
              (client) => String(client.id) === String(cert.clientId),
            );
            const linkedRecipient = clientProfiles.find(
              (client) => String(client.id) === String(cert.recipientId),
            );
            const clientName =
              cert.client ||
              cert.clientName ||
              cert.payload?.client ||
              cert.payload?.clientName ||
              linkedClient?.name ||
              "";
            const recipientName =
              cert.recipient ||
              cert.recipientName ||
              cert.payload?.recipient ||
              cert.payload?.recipientName ||
              linkedRecipient?.name ||
              "";
            return {
              ...cert,
              client: clientName,
              clientName: clientName || cert.clientName,
              recipient: recipientName,
              recipientName: recipientName || cert.recipientName,
            };
          }),
        );
        setDayCloseRecords(
          Array.isArray(data.dayCloseRecords) ? data.dayCloseRecords : [],
        );
        setPayrollRecords(
          Array.isArray(data.payrollRecords) ? data.payrollRecords : [],
        );
      } catch (error) {
        if (!active) {
          return;
        }

        pushNotification({
          title: "Финансы не загружены",
          message: error?.message || "Не удалось загрузить финансовый блок из backend",
          persist: false,
        });
      }
    };

    loadBackendFinancialState();

    return () => {
      active = false;
    };
  }, [authSession, clientProfiles, pushNotification]);

  useEffect(() => {
    systemStateSyncRef.current = null;
    if (!authSession || !hasPermission(authSession.user, PERMISSIONS.USERS_MANAGE)) {
      return undefined;
    }

    let active = true;

    const loadBackendSystemState = async () => {
      try {
        const response = await fetchSystemState();
        if (!active) {
          return;
        }

        const state = response?.data ?? {};
        if (state[SYSTEM_STATE_KEYS.appSettings]) {
          setAppSettings(
            normalizeStoredSettings(
              state[SYSTEM_STATE_KEYS.appSettings],
              authSession?.user,
            ),
          );
          setSharedSettingsLoadRevision((revision) => revision + 1);
        }
        if (Array.isArray(state[SYSTEM_STATE_KEYS.importDocuments])) {
          setImportDocuments(state[SYSTEM_STATE_KEYS.importDocuments]);
        }
        if (Array.isArray(state[SYSTEM_STATE_KEYS.importedMailIds])) {
          setImportedMailIds(state[SYSTEM_STATE_KEYS.importedMailIds]);
        }
        if (Array.isArray(state[SYSTEM_STATE_KEYS.dismissedClientAlertIds])) {
          setDismissedClientAlertIds(state[SYSTEM_STATE_KEYS.dismissedClientAlertIds]);
        }
        if (
          state[SYSTEM_STATE_KEYS.alertSnoozes] &&
          typeof state[SYSTEM_STATE_KEYS.alertSnoozes] === "object"
        ) {
          setAlertSnoozes(state[SYSTEM_STATE_KEYS.alertSnoozes]);
        }
        if (Array.isArray(state[SYSTEM_STATE_KEYS.inactiveFollowUpLog])) {
          setInactiveFollowUpLog(state[SYSTEM_STATE_KEYS.inactiveFollowUpLog]);
        }
        if (Array.isArray(state[SYSTEM_STATE_KEYS.reviewRequestLog])) {
          setReviewRequestLog(state[SYSTEM_STATE_KEYS.reviewRequestLog]);
        }
        if (Array.isArray(state[SYSTEM_STATE_KEYS.serviceCategories])) {
          setServiceCategories(
            state[SYSTEM_STATE_KEYS.serviceCategories]
              .map((category) => String(category ?? "").trim())
              .filter(Boolean),
          );
        }
        if (Array.isArray(state[SYSTEM_STATE_KEYS.smsReminderLog])) {
          setSmsReminderLog(state[SYSTEM_STATE_KEYS.smsReminderLog]);
        }
        if (Array.isArray(state[SYSTEM_STATE_KEYS.autoCompletedCalendarEntryIds])) {
          setAutoCompletedCalendarEntryIds(
            state[SYSTEM_STATE_KEYS.autoCompletedCalendarEntryIds],
          );
        }
        if (Array.isArray(state[SYSTEM_STATE_KEYS.notificationInbox])) {
          setNotificationInbox(state[SYSTEM_STATE_KEYS.notificationInbox]);
        }
        if (typeof state[SYSTEM_STATE_KEYS.booksyGmailLastSyncAt] === "string") {
          setBooksyGmailLastSyncAt(state[SYSTEM_STATE_KEYS.booksyGmailLastSyncAt]);
        }

        systemStateSyncRef.current = {
          session: authSession,
          versions: response?.versions ?? null,
          saved: null,
          inFlight: false,
          conflicts: new Set(),
          failedBatch: null,
        };
        setSystemStateSaveRevision((revision) => revision + 1);
      } catch (error) {
        if (!active) {
          return;
        }

        pushNotification({
          title: "Служебное состояние не загружено",
          message: error?.message || "Не удалось загрузить настройки и импорт из backend",
          persist: false,
        });
      }
    };

    loadBackendSystemState();

    return () => {
      active = false;
    };
  }, [authSession, pushNotification, setAppSettings]);

  useEffect(() => {
    const sync = systemStateSyncRef.current;
    if (!sync || sync.session !== authSession || authSession?.user?.role !== "owner" || sync.inFlight) {
      return undefined;
    }

    const entries = {
      [SYSTEM_STATE_KEYS.alertSnoozes]: alertSnoozes,
      [SYSTEM_STATE_KEYS.appSettings]: {
        ...appSettings,
        colorTheme: defaultAppSettings.colorTheme,
        theme: defaultAppSettings.theme,
        accentColor: defaultAppSettings.accentColor,
      },
      [SYSTEM_STATE_KEYS.autoCompletedCalendarEntryIds]: autoCompletedCalendarEntryIds,
      [SYSTEM_STATE_KEYS.booksyGmailLastSyncAt]: booksyGmailLastSyncAt,
      [SYSTEM_STATE_KEYS.dismissedClientAlertIds]: dismissedClientAlertIds,
      [SYSTEM_STATE_KEYS.importDocuments]: importDocuments,
      [SYSTEM_STATE_KEYS.importedMailIds]: importedMailIds,
      [SYSTEM_STATE_KEYS.inactiveFollowUpLog]: inactiveFollowUpLog,
      [SYSTEM_STATE_KEYS.notificationInbox]: notificationInbox,
      [SYSTEM_STATE_KEYS.reviewRequestLog]: reviewRequestLog,
      [SYSTEM_STATE_KEYS.serviceCategories]: serviceCategories,
      [SYSTEM_STATE_KEYS.smsReminderLog]: smsReminderLog,
    };
    const snapshot = Object.fromEntries(
      Object.entries(entries).map(([key, value]) => [key, JSON.stringify(value)]),
    );
    if (!sync.saved) {
      sync.saved = snapshot;
      return undefined;
    }

    const changedKeys = Object.keys(entries).filter((key) =>
      snapshot[key] !== undefined && snapshot[key] !== sync.saved[key] && !sync.conflicts.has(key),
    );
    if (!changedKeys.length) return undefined;
    const changes = Object.fromEntries(changedKeys.map((key) => [key, entries[key]]));
    const batch = JSON.stringify(changes);
    if (batch === sync.failedBatch) return undefined;
    const versions = sync.versions
      ? Object.fromEntries(changedKeys.map((key) => [key, sync.versions[key] ?? null]))
      : undefined;

    const timer = window.setTimeout(async () => {
      sync.inFlight = true;
      try {
        const response = await saveSystemStateEntries(changes, versions);
        Object.assign(sync.saved, Object.fromEntries(changedKeys.map((key) => [key, snapshot[key]])));
        if (response?.versions) sync.versions = {...sync.versions, ...response.versions};
        sync.failedBatch = null;
      } catch (error) {
        sync.failedBatch = batch;
        if (error.status === 409 && changedKeys.includes(error.conflictKey)) {
          sync.conflicts.add(error.conflictKey);
        }
        if (systemStateSyncRef.current === sync) {
          pushNotificationRef.current({
            title: "Служебное состояние не сохранено",
            message: error?.message || "Backend не принял настройки и журналы",
            persist: false,
          });
        }
      } finally {
        sync.inFlight = false;
        if (systemStateSyncRef.current === sync) setSystemStateSaveRevision((revision) => revision + 1);
      }
    }, 600);

    return () => window.clearTimeout(timer);
  }, [
    alertSnoozes,
    appSettings,
    authSession,
    autoCompletedCalendarEntryIds,
    booksyGmailLastSyncAt,
    dismissedClientAlertIds,
    importDocuments,
    importedMailIds,
    inactiveFollowUpLog,
    notificationInbox,
    reviewRequestLog,
    serviceCategories,
    smsReminderLog,
    pushNotificationRef,
    systemStateSaveRevision,
  ]);

  useEffect(() => {
    try {
      if (booksyGmailLastSyncAt) {
        window.localStorage.setItem(
          BOOKSY_GMAIL_LAST_SYNC_STORAGE_KEY,
          booksyGmailLastSyncAt,
        );
      }
    } catch {
      // localStorage is only a cache for the backend SystemState value.
    }
  }, [booksyGmailLastSyncAt]);

  const masters = useMemo(
    () =>
      employees
        .filter((employee) => String(employee.status ?? "").trim() !== "Архив")
        .map((employee) => employee.name),
    [employees],
  );

  const clientNames = useMemo(
    () => clientProfiles.map((client) => client.name),
    [clientProfiles],
  );

  const inactiveClientDays = Math.max(
    1,
    Number(appSettings.inactiveClientDays) || defaultAppSettings.inactiveClientDays,
  );


  const pullRefreshOnRefreshRef = useRef(async () => window.location.reload());
  useEffect(() => {
    pullRefreshOnRefreshRef.current =
      activePage === "calendar"
        ? refreshBackendVisits
        : async () => window.location.reload();
  }, [activePage, refreshBackendVisits]);

  const pullRefreshBlockedExtrasRef = useRef({
    clientSearchOpen: false,
    pendingEntityDelete: null,
    waitlistModalOpen: false,
    waitlistOfferOpen: false,
  });

  const getPullRefreshBlocked = useCallback(() => {
    const extras = pullRefreshBlockedExtrasRef.current;

    return (
      employeeModalOpen ||
      clientModalOpen ||
      serviceModalOpen ||
      packageModalOpen ||
      clientPackageModalOpen ||
      certificateModalOpen ||
      messageTemplateModalOpen ||
      Boolean(quickClientMessage) ||
      calendarEntryModalOpen ||
      taskModalOpen ||
      supplyModalOpen ||
      financialOperationModalOpen ||
      clientAlertsOpen ||
      clientDetailsOpen ||
      extras.clientSearchOpen ||
      extras.waitlistModalOpen ||
      extras.waitlistOfferOpen ||
      Boolean(extras.pendingEntityDelete)
    );
  }, [
    employeeModalOpen,
    clientModalOpen,
    serviceModalOpen,
    packageModalOpen,
    clientPackageModalOpen,
    certificateModalOpen,
    messageTemplateModalOpen,
    quickClientMessage,
    calendarEntryModalOpen,
    taskModalOpen,
    supplyModalOpen,
    financialOperationModalOpen,
    clientAlertsOpen,
    clientDetailsOpen,
  ]);

  const {
    handlePullRefreshEnd,
    handlePullRefreshMove,
    handlePullRefreshStart,
    pullRefresh,
  } = usePullRefresh({
    contentRef,
    isBlocked: getPullRefreshBlocked,
    onRefresh: () => pullRefreshOnRefreshRef.current(),
  });

  const {
    alertSummary,
    allAlerts,
    alerts,
    alertsCount,
    handleNotificationDismiss,
    handleNotificationView,
    openClientMessageTemplates,
    quietHoursActive,
    restoreAlertSnooze,
    refreshServerEvents,
    serverConnected,
    serverCounts,
    snoozeAlertDays,
    snoozeAlertReview,
    snoozeAlertToday,
    snoozeAlertWeek,
    totalAlertsCount,
    undoNotificationAction,
    urgentAlertsCount,
  } = useClientAlerts({
    alertFilter,
    alertSnoozes,
    appSettings,
    calendarEntries,
    certificates,
    clientAlertsOpen,
    clientPackages,
    clientProfiles,
    completedVisits: visits,
    defaultAppSettings,
    dismissedClientAlertIds,
    inactiveClientDays,
    notificationInbox,
    pushNotification,
    pruneVisitReminders,
    reminderUserId: authSession?.user?.id,
    notificationAuthReady: authReady,
    setActiveClientAlertId,
    setActivePage,
    setAlertSnoozes,
    setClientAlertsOpen,
    setClientPackages,
    setDismissedClientAlertIds,
    setNotificationInbox,
    setPackagesCatalog,
    setPreferredMessageClientId,
    supplies,
    tasks,
  });

  // Refresh the authoritative unread count after the pending request set changes.
  const pendingNotificationSignature = useMemo(()=>JSON.stringify(
    waitlistEntries.filter(isWaitlistEntryBookable)
      .map(entry=>[String(entry.id),String(entry.status||"active")])
      .sort((a,b)=>a[0].localeCompare(b[0]))
  ),[waitlistEntries]);
  const previousPendingNotificationSignature = useRef(null);
  useEffect(()=>{
    const previous=previousPendingNotificationSignature.current;
    previousPendingNotificationSignature.current=pendingNotificationSignature;
    if(authReady&&authSession?.user?.id&&previous!==null&&previous!==pendingNotificationSignature)void refreshServerEvents();
  },[authReady,authSession?.user?.id,pendingNotificationSignature,refreshServerEvents]);

  const serviceNames = useMemo(
    () => serviceCatalog.map((service) => service.name),
    [serviceCatalog],
  );
  const getCalendarServiceColor = useCallback(
    (entry) => {
      if (entry?.kind !== "visit") {
        return entry?.color || "#748091";
      }

      const service = serviceCatalog.find(
        (item) =>
          String(item.id) === String(entry.serviceId) ||
          item.name === entry.service ||
          String(entry.service ?? "").startsWith(item.name),
      );

      return service
        ? getServiceColor(service, serviceCatalog.indexOf(service))
        : entry.color || serviceColorPalette[0];
    },
    [serviceCatalog],
  );
  const calendarEntriesWithServiceColors = useMemo(
    () =>
      calendarEntries.map((entry) =>
        entry.kind === "visit"
          ? {...entry, color: getCalendarServiceColor(entry)}
          : entry,
      ),
    [calendarEntries, getCalendarServiceColor],
  );

  const packageSalesIncome = useMemo(
    () =>
      clientPackages.reduce(
        (sum, packageItem) => sum + (Number(packageItem.price) || 0),
        0,
      ),
    [clientPackages],
  );
  const certificateSalesSummary = useMemo(
    () => getCertificateSaleSummary(visits, certificates),
    [visits, certificates],
  );

  const paymentRows = useMemo(
    () => buildPaymentRows(calendarEntries.filter((entry) => entry.restricted !== true), visits, clientPackages),
    [calendarEntries, clientPackages, visits],
  );

  const filteredPaymentRows = useMemo(
    () => filterPaymentRows(paymentRows, paymentFilters, clientProfiles),
    [paymentFilters, paymentRows, clientProfiles],
  );

  useEffect(() => {
    window.localStorage.setItem(ALERT_FILTER_STORAGE_KEY, alertFilter);
  }, [alertFilter]);

  useCrmLocalPersistence({
    alertSnoozes,
    appSettings,
    authUser: authSession?.user,
    autoCompletedCalendarEntryIds,
    calendarEntries,
    certificates,
    clientPackages,
    clientProfiles,
    communicationLog,
    dismissedClientAlertIds,
    employees,
    importDocuments,
    importedMailIds,
    messageTemplates,
    notificationInbox,
    packagesCatalog,
    serviceCatalog,
    supplies,
    smsReminderLog,
    reviewRequestLog,
    inactiveFollowUpLog,
    waitlistEntries,
    dayCloseRecords,
    payrollRecords,
    tasks,
    visits,
  });

  useModalScrollLock(
    employeeModalOpen ||
      clientModalOpen ||
      serviceModalOpen ||
      packageModalOpen ||
      clientPackageModalOpen ||
      certificateModalOpen ||
      messageTemplateModalOpen ||
      calendarEntryModalOpen ||
      taskModalOpen ||
      supplyModalOpen ||
      financialOperationModalOpen,
  );

  const {
    cloudConflict,
    cloudHydrated,
    cloudLoadError,
    cloudSyncing,
    forceCloudSave,
    lastCloudSyncAt,
    lastCloudSyncError,
    manualCloudRestore,
    overwriteRemoteSnapshot,
    resetCloudSyncState,
  } = useCloudSync();

  useEffect(() => {
    onSessionLostRef.current = resetCloudSyncState;
  }, [resetCloudSyncState]);

  const employeeStats = useMemo(
    () => buildEmployeeStats(employees, visits),
    [employees, visits],
  );

  const backupCollections = useMemo(
    () => ({
      calendarEntries,
      certificates,
      clientPackages,
      alertSnoozes,
      clients: clientProfiles,
      communicationLog,
      dismissedClientAlertIds,
      employees,
      importDocuments,
      importedMailIds,
      messageTemplates,
      notificationInbox,
      packages: packagesCatalog,
      services: serviceCatalog,
      settings: appSettings,
      supplies,
      smsReminderLog,
      reviewRequestLog,
      inactiveFollowUpLog,
      waitlistEntries,
      dayCloseRecords,
      payrollRecords,
      tasks,
      visits,
    }),
    [
      appSettings,
      alertSnoozes,
      calendarEntries,
      certificates,
      clientPackages,
      clientProfiles,
      communicationLog,
      dismissedClientAlertIds,
      employees,
      importDocuments,
      importedMailIds,
      messageTemplates,
      notificationInbox,
      packagesCatalog,
      serviceCatalog,
      supplies,
      smsReminderLog,
      reviewRequestLog,
      inactiveFollowUpLog,
      waitlistEntries,
      dayCloseRecords,
      payrollRecords,
      tasks,
      visits,
    ],
  );

  const backupSetters = useMemo(
    () => ({
      setAppSettings,
      setCalendarEntries,
      setCertificates,
      setClientPackages,
      setClientProfiles,
      setCommunicationLog,
      setDismissedClientAlertIds,
      setAlertSnoozes,
      setEmployees,
      setImportDocuments,
      setImportedMailIds,
      setMessageTemplates,
      setNotificationInbox,
      setPackagesCatalog,
      setServiceCatalog,
      setSmsReminderLog,
      setReviewRequestLog,
      setInactiveFollowUpLog,
      setWaitlistEntries,
      setDayCloseRecords,
      setPayrollRecords,
      setSupplies,
      setTasks,
      setVisits,
    }),
    [
      setAppSettings,
      setCalendarEntries,
      setCertificates,
      setClientPackages,
      setClientProfiles,
      setCommunicationLog,
      setDismissedClientAlertIds,
      setAlertSnoozes,
      setEmployees,
      setImportDocuments,
      setImportedMailIds,
      setMessageTemplates,
      setNotificationInbox,
      setPackagesCatalog,
      setServiceCatalog,
      setSmsReminderLog,
      setReviewRequestLog,
      setInactiveFollowUpLog,
      setWaitlistEntries,
      setDayCloseRecords,
      setPayrollRecords,
      setSupplies,
      setTasks,
      setVisits,
    ],
  );

  const {
    cancelDataBackupImport,
    confirmDataBackupImport,
    exportDataBackup,
    importDataBackup,
    pendingDataBackup,
  } = useDataBackup({
    collections: backupCollections,
    defaultAppSettings,
    pushNotification,
    setters: backupSetters,
  });

  const {handleSettingsSubmit, resetSettings} = useAppSettingsHandlers({
    appSettings,
    defaultAppSettings,
    pushNotification,
    setAppSettings,
  });

  const {
    handleApplyRemoteSnapshot,
    handleForceCloudSave,
    handleOverwriteRemoteSnapshot,
  } = useCloudSaveActions({
    forceCloudSave,
    manualCloudRestore,
    overwriteRemoteSnapshot,
    pushNotification,
  });

  const smsReminders = useSmsReminders({
    appSettings,
    authSession,
    calendarEntries,
    clientProfiles,
    cloudHydrated,
    messageTemplates,
    pushNotification,
    smsReminderLog,
  });

  const reviewRequests = useReviewRequests({
    appSettings,
    authSession,
    calendarEntries,
    clientProfiles,
    cloudHydrated,
    messageTemplates,
    pushNotification,
    reviewRequestLog,
  });

  const inactiveFollowUp = useInactiveFollowUp({
    appSettings,
    authSession,
    calendarEntries,
    clientProfiles,
    cloudHydrated,
    inactiveFollowUpLog,
    messageTemplates,
    pushNotification,
    visits,
  });

  const telegramDigest = useTelegramDigest({
    appSettings,
    authSession,
    calendarEntries,
    certificates,
    clientPackages,
    clientProfiles,
    cloudHydrated,
    employees,
    pushNotification,
    visits,
  });

  const clientSearch = useClientSearch();
  const clientSearchIndex = useMemo(
    () =>
      buildClientSearchIndex({
        calendarEntries,
        clientProfiles,
        visits,
      }),
    [calendarEntries, clientProfiles, visits],
  );

  const entityDeleteHandlersRef = useRef({});
  const {
    cancelEntityDelete,
    confirmEntityDelete,
    pendingEntityDelete,
    requestEntityDelete,
  } = useEntityDelete({
    onConfirmDelete: ({type, entity}) => {
      entityDeleteHandlersRef.current[type]?.(entity);
    },
  });

  const onCalendarSlotFreedRef = useRef(() => {});
  const onWaitlistEntryBookedRef = useRef(() => {});

  const {
    cancelCalendarAction,
    cancelCalendarConflict,
    confirmCalendarAction,
    confirmCalendarConflict,
    handleCalendarEntrySubmit,
    moveCalendarEntry,
    openCreateCalendarEntry,
    openEditCalendarEntry,
    pendingCalendarAction,
    pendingCalendarConflict,
    remindCalendarClient,
    repeatClientVisit,
    requestCalendarAction,
    updateCalendarEntryStatus,
  } = useCalendarActions({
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
    onCalendarSlotFreed: (entry) => onCalendarSlotFreedRef.current(entry),
    onWaitlistEntryBooked: (entryId, calendarEntry) =>
      onWaitlistEntryBookedRef.current(entryId, calendarEntry),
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
  });

  const waitlist = useWaitlistHandlers({
    appSettings,
    clientProfiles,
    createLocalId,
    messageTemplates,
    openClientMessageTemplates,
    openCreateCalendarEntry,
    pushNotification,
    serviceCatalog,
    setWaitlistEntries,
    waitlistEntries,
  });
  useEffect(() => {
    onCalendarSlotFreedRef.current = waitlist.notifyCalendarSlotFreed;
    onWaitlistEntryBookedRef.current = waitlist.markWaitlistBooked;
  }, [waitlist.notifyCalendarSlotFreed, waitlist.markWaitlistBooked]);

  useEffect(() => {
    pullRefreshBlockedExtrasRef.current = {
      clientSearchOpen: clientSearch.isOpen,
      pendingEntityDelete,
      waitlistModalOpen: waitlist.waitlistModalOpen,
      waitlistOfferOpen: Boolean(waitlist.pendingFreedSlot),
    };
  }, [
    clientSearch.isOpen,
    pendingEntityDelete,
    waitlist.pendingFreedSlot,
    waitlist.waitlistModalOpen,
  ]);

  const dayClose = useDayCloseHandlers({
    dayCloseRecords,
    pushNotification,
    setDayCloseRecords,
  });

  const payroll = usePayrollHandlers({
    clientPackages,
    createLocalId,
    employees,
    payrollRecords,
    pushNotification,
    setPayrollRecords,
    visits,
  });

  const dailyPayroll = useDailyPayrollHandlers({
    clientPackages,
    employees,
    pushNotification,
    setVisits,
    visits,
  });

  const handleCloseDayRequest = useCallback((dayCloseData) => {
    setPendingDayClose(dayCloseData);
  }, []);

  const handleConfirmDayClose = useCallback(async () => {
    if (!pendingDayClose) return;
    await dayClose.closeDay(pendingDayClose);
    setPendingDayClose(null);
  }, [dayClose, pendingDayClose]);

  const handleCancelDayClose = useCallback(() => {
    setPendingDayClose(null);
  }, []);

  const handleMarkPayrollPaidRequest = useCallback((payrollData) => {
    const employee = employees.find(e => String(e.id) === String(payrollData.employeeId));
    setPendingPayrollPaid({
      ...payrollData,
      employeeName: employee ? employee.name : "Мастер"
    });
  }, [employees]);

  const handleConfirmPayrollPaid = useCallback(async () => {
    if (!pendingPayrollPaid) return;
    await payroll.markPayrollPaid(pendingPayrollPaid);
    setPendingPayrollPaid(null);
  }, [payroll, pendingPayrollPaid]);

  const handleCancelPayrollPaid = useCallback(() => {
    setPendingPayrollPaid(null);
  }, []);

  const {handleFinancialOperationSubmit} = useFinancialOperations({
    clientProfiles,
    createLocalId,
    editingFinancialOperation,
    pushNotification,
    setEditingFinancialOperation,
    setFinancialOperationModalOpen,
    setVisits,
  });

  const {
    cancelPaymentDelete,
    confirmPaymentDelete,
    deletePaymentRow,
    editPaymentRow,
    pendingPaymentDelete,
  } = usePaymentJournal({
    calendarEntries,
    clientProfiles,
    openEditCalendarEntry,
    pushNotification,
    serviceCatalog,
    setCalendarEntries,
    setCalendarEntryDefaults,
    setCalendarEntryModalOpen,
    setEditingCalendarEntry,
    setEditingFinancialOperation,
    setEditingJournalVisit,
    setFinancialOperationModalOpen,
    setClientPackages,
    setCertificates,
    setOpenPaymentActionMenuId,
    setVisits,
    visits,
  });

  const {
    handleEmployeeSubmit,
    openCreateEmployee,
    openEditEmployee,
    performDeleteEmployee,
    requestDeleteEmployee,
  } = useEmployeeHandlers({
    createLocalId,
    editingEmployee,
    pushNotification,
    requestEntityDelete,
    setCalendarEntries,
    setEditingEmployee,
    setEmployeeModalOpen,
    setEmployees,
    setVisits,
  });

  const {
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
  } = useClientHandlers({
    clientProfiles,
    createLocalId,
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
    setCertificates,
    setClientProfiles,
    setEditingClient,
    setEditingClientPackage,
    setVisits,
  });

  const {
    handleCertificateSubmit,
    openCreateCertificate,
    openEditCertificate,
    performDeleteCertificate,
    requestDeleteCertificate,
  } = useCertificateHandlers({
    certificates,
    clientProfiles,
    createLocalId,
    editingCertificate,
    pushNotification,
    requestEntityDelete,
    setCertificateModalOpen,
    setCertificates,
    setEditingCertificate,
    setVisits,
  });

  const {
    createServiceCategory,
    deleteServiceCategory,
    duplicateService,
    handlePackageSubmit,
    handleServiceSubmit,
    moveServiceToCategory,
    openCreatePackage,
    openCreateService,
    openEditPackage,
    openEditService,
    performDeletePackage,
    performDeleteService,
    renameServiceCategory,
    reorderServiceCatalog,
    requestDeletePackage,
    requestDeleteService,
    saveService,
    toggleServiceStatus,
  } = useServiceHandlers({
    createLocalId,
    employees,
    editingPackage,
    editingService,
    pushNotification,
    requestEntityDelete,
    serviceCatalog,
    serviceCreateType,
    setCalendarEntries,
    setClientPackages,
    setEditingPackage,
    setEditingService,
    setPackageModalOpen,
    setPackagesCatalog,
    setServiceCreateType,
    setServiceCatalog,
    setServiceCategories,
    setServiceModalOpen,
    setVisits,
  });

  const {
    handleMessageTemplateSubmit,
    openCreateMessageTemplate,
    openEditMessageTemplate,
    performDeleteMessageTemplate,
    requestDeleteMessageTemplate,
  } = useMessageTemplateHandlers({
    editingMessageTemplate,
    pushNotification,
    requestEntityDelete,
    setEditingMessageTemplate,
    setMessageTemplateModalOpen,
    setMessageTemplates,
  });

  const {
    addQuickNote,
    completeTask,
    deleteTaskTemplates,
    handleTaskSubmit,
    initializeAcquisitionPlan,
    moveTaskTemplateToArea,
    moveTaskToDate,
    undoTaskMove,
    transferChecklistItemToDate,
    openCreateTask,
    openEditTask,
    performDeleteTask,
    reorderTasks,
    requestDeleteTask,
    renameTaskArea,
    saveTaskOccurrence,
    setTaskTemplateArchived,
    setMainTask,
    updateNote,
  } = useTaskHandlers({
    createLocalId,
    editingTask,
    employees,
    pushNotification,
    requestEntityDelete,
    setEditingTask,
    setTaskModalOpen,
    setTasks,
    tasks,
  });

  useEffect(()=>{
    if(activePage!=="calendar"||alertFocus?.type!=="calendar"||!canViewPage("calendar",authSession?.user))return;
    if(!alertFocus.entityId&&!alertFocus.visitId&&!alertFocus.requestId)return;
    let active=true;
    const load=async()=>{
      let ok=false;
      try{
        if(alertFocus.requestId){
          if(!canViewPage("requests",authSession?.user))return;
          const atStart=waitlistEntriesRef.current;
          const response=await fetchWaitlist();
          if(active&&Array.isArray(response?.data)){
            setWaitlistEntries(current=>reconcileWaitlistSnapshot(current,response.data,atStart));
            ok=true;
          }
        }else ok=await refreshBackendVisits({isCurrent:()=>active});
      }finally{
        if(active)setCalendarFocusLoad({target:alertFocus,ok});
      }
    };
    void load().catch(()=>{});
    return ()=>{active=false;};
  },[activePage,alertFocus,authSession?.user,refreshBackendVisits,waitlistEntriesRef]);

  useEffect(() => {
    if(!authReady||!authSession?.user)return;
    const params = new URLSearchParams(window.location.search);
    const openNotificationId = params.get("openNotificationId") || params.get("notificationId");
    if (openNotificationId) {
      params.delete("openNotificationId");
      params.delete("notificationId");
      const numId = Number(openNotificationId);
      if (Number.isFinite(numId) && numId > 0) {
        void updateNotificationEvent(numId, {action: "view", status: "resolved"});
      }
      const query = params.toString();
      window.history.replaceState(window.history.state, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
    }

    const calendarEntryId = params.get("entry");
    const visitId = params.get("visit");
    const calendarDate = params.get("date");
    const requestId = params.get("request");
    const taskId = params.get("task");
    const bookingId = params.get("booking");
    const waitlistEntryId = params.get("waitlist");
    const supplyId = params.get("supply");
    if ((calendarEntryId || visitId || calendarDate || requestId) && window.location.pathname === "/calendar") {
      if(!canViewPage("calendar",authSession.user))return;
      if(requestId&&!canViewPage("requests",authSession.user))return;
      for(const key of ["entry","visit","date","request"])params.delete(key);
      const timer=window.setTimeout(()=>{
        setActivePage("calendar");
        setAlertFocus({date:calendarDate,entityId:calendarEntryId,type:"calendar",visitId,requestId});
        const query=params.toString();
        window.history.replaceState(window.history.state,"",`${window.location.pathname}${query?`?${query}`:""}`);
      },0);
      return ()=>window.clearTimeout(timer);
    } else if (bookingId && window.location.pathname === "/site") {
      params.delete("booking");
      const timer = window.setTimeout(() => {
        setActivePage("site");
        setAlertFocus({entityId: bookingId, type: "site-booking"});
      }, 0);
      const query = params.toString();
      window.history.replaceState(window.history.state, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
      return () => window.clearTimeout(timer);
    } else if (waitlistEntryId && ["/operations","/requests"].includes(window.location.pathname)) {
      if(!canViewPage("requests",authSession.user))return;
      params.delete("waitlist");
      const timer=window.setTimeout(()=>{
        const calendar=canViewPage("calendar",authSession.user);
        setActivePage(calendar?"calendar":"requests");
        setAlertFocus(calendar?{requestId:waitlistEntryId,type:"calendar",date:calendarDate}:{type:"waitlist",entityId:waitlistEntryId});
      },0);
      return ()=>window.clearTimeout(timer);
    } else if (supplyId && ["/operations","/inventory"].includes(window.location.pathname)) {
      params.delete("supply");
      const timer = window.setTimeout(() => {
        setActivePage("inventory");
        setAlertFocus({entityId: supplyId, section: "supplies", type: "supply"});
      }, 0);
      const query = params.toString();
      window.history.replaceState(window.history.state, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
      return () => window.clearTimeout(timer);
    } else if (taskId && window.location.pathname === "/operations") {
      const task = tasks.find((item) => String(item.id) === String(taskId));
      if (!task) return;
      params.delete("task");
      const timer = window.setTimeout(() => {
        setActivePage("operations");
        setAlertFocus({entityId: taskId, section: "tasks", type: "task"});
        openEditTask(task);
      }, 0);
      const query = params.toString();
      window.history.replaceState(window.history.state, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
      return () => window.clearTimeout(timer);
    } else {
      return;
    }
  }, [authReady, authSession?.user, calendarEntries, openEditTask, setActivePage, tasks]);

  const {
    saveInventoryMovement,
    changeSupplyStock,
    handleSupplySubmit,
    openCreateSupply,
    openEditSupply,
    performDeleteSupply,
    requestDeleteSupply,
  } = useSupplyHandlers({
    createLocalId,
    editingSupply,
    pushNotification,
    requestEntityDelete,
    setEditingSupply,
    setSupplies,
    setVisits,
    setSupplyModalOpen,
  });

  const clearAlertFocus = useCallback(() => {
    setAlertFocus(null);
  }, []);

  const resolveAlertClient = useCallback(
    (alert) => {
      if (alert.meta?.client) {
        return alert.meta.client;
      }

      if (alert.meta?.entry) {
        return clientProfiles.find(
          (item) =>
            (alert.meta.entry.clientId &&
              String(item.id) === String(alert.meta.entry.clientId)) ||
            item.name === alert.meta.entry.client,
        );
      }

      return clientProfiles.find(
        (item) =>
          String(item.id) === String(alert.entityId) ||
          item.name === alert.entityId,
      );
    },
    [clientProfiles],
  );

  const navigateFromAlert = useCallback(
    (alert) => {
      if (alert.type === "aggregate") {
        const focusChild =
          alert.children.find((child) => child.priority === "critical") ??
          alert.children[0];

        if(alert.page==="calendar"||isCalendarRequestAlert(focusChild)){
          setActivePage("calendar");setAlertFocus(calendarTargetFromAlert(focusChild));
          setClientAlertsOpen(false);setActiveClientAlertId(null);return;
        }
        const serverEvent = focusChild?.meta?.serverEvent;
        setActivePage(alert.page);
        setAlertFocus({
          entityId: focusChild?.entityId,
          section: alert.section,
          type: alert.page === "calendar" ? "calendar" : focusChild?.type ?? alert.aggregateKind,
          visitId: serverEvent?.entityType === "visit" ? serverEvent.entityId : null,
          date: serverEvent?.payload?.date || serverEvent?.payload?.newDate || null,
          open: alert.page === "calendar",
        });
        setClientAlertsOpen(false);
        setActiveClientAlertId(null);
        return;
      }

      const alertClient =
        alert.page === "clients" ||
        alert.type === "inactive" ||
        alert.type === "birthday" ||
        alert.type === "package"
          ? resolveAlertClient(alert)
          : null;

      if(alert.page==="calendar"||isCalendarRequestAlert(alert)){
        setActivePage("calendar");setAlertFocus(calendarTargetFromAlert(alert));
        setClientAlertsOpen(false);setActiveClientAlertId(null);return;
      }
      const serverEvent = alert.meta?.serverEvent;
      setActivePage(alert.page);
      setAlertFocus({
        entityId: alertClient?.id ?? alert.entityId,
        section: alert.section,
        type: alertClient ? "client" : alert.page === "calendar" ? "calendar" : alert.type,
        visitId: serverEvent?.entityType === "visit" ? serverEvent.entityId : null,
        date: serverEvent?.payload?.date || serverEvent?.payload?.newDate || null,
        open: alert.page === "calendar",
      });
      setClientAlertsOpen(false);
      setActiveClientAlertId(null);
    },
    [resolveAlertClient, setActivePage],
  );

  const openClientFromSearch = useCallback(
    (client) => {
      setActivePage("clients");
      setAlertFocus({
        entityId: client.id,
        type: "client",
      });
      clientSearch.close();
    },
    [clientSearch, setActivePage],
  );

  const messageClientFromSearch = useCallback(
    (client) => {
      openClientMessageTemplates(client);
      clientSearch.close();
    },
    [clientSearch, openClientMessageTemplates],
  );

  const handleAlertAction = useCallback(
    (alert, action) => {
      switch (action) {
        case "complete":
          if (alert.meta?.task) {
            completeTask(alert.meta.task);
          }
          break;
        case "open":
          try {
            navigateFromAlert(alert);
            handleNotificationView(alert);
          } catch (err) {
            console.error("Failed to navigate from alert:", err);
          }
          break;
        case "order":
          if (alert.meta?.item?.orderUrl) {
            openSupplyOrderUrl(alert.meta.item.orderUrl);
            snoozeAlertToday(alert);
          }
          break;
        case "stock":
          if (alert.meta?.item) {
            changeSupplyStock(alert.meta.item, 1);
          }
          break;
        case "write": {
          const client = resolveAlertClient(alert);

          if (client) {
            openClientMessageTemplates(client);

            if (alert.type === "inactive") {
              snoozeAlertDays(alert, 14);
            }
          }
          break;
        }
        case "calendar":
          setActivePage("calendar");
          setAlertFocus(calendarTargetFromAlert(alert));
          setClientAlertsOpen(false);
          setActiveClientAlertId(null);
          break;
        case "client": {
          const client = resolveAlertClient(alert);
          setActivePage("clients");
          setAlertFocus({
            entityId: client?.id ?? alert.entityId,
            type: "client",
          });
          setClientAlertsOpen(false);
          setActiveClientAlertId(null);
          break;
        }
        case "undo":
          if (alert.meta?.notification) {
            undoNotificationAction(alert.meta.notification);
          }
          break;
        case "dismiss":
          if (alert.meta?.notification) {
            setNotificationInbox((current) =>
              current.filter((item) => item.id !== alert.meta.notification.id),
            );
          }
          handleNotificationDismiss(alert);
          break;
        case "sell": {
          const client = resolveAlertClient(alert);
          if (client) {
            openCreateClientPackage(client.name);
          } else {
            openCreateClientPackage();
          }
          setClientAlertsOpen(false);
          setActiveClientAlertId(null);
          break;
        }
        default:
          break;
      }
    },
    [
      changeSupplyStock,
      completeTask,
      handleNotificationDismiss,
      handleNotificationView,
      navigateFromAlert,
      openClientMessageTemplates,
      openCreateClientPackage,
      resolveAlertClient,
      setActivePage,
      snoozeAlertDays,
      snoozeAlertToday,
      undoNotificationAction,
    ],
  );

  const openClientAppointment = useCallback(appointment=>{
    if(!canViewPage("calendar",authSession?.user))return;
    const target=appointmentCalendarTarget(appointment);
    if(target){setActivePage("calendar");setAlertFocus(target);}
  },[authSession?.user,setActivePage]);

  const openRequestHistory=useCallback(requestId=>{
    if(!canViewPage("requests",authSession?.user))return;
    setActivePage("requests");
    setAlertFocus(requestId?{type:"waitlist",entityId:requestId}:null);
  },[authSession?.user,setActivePage]);

  const openCalendarIssue = useCallback(
    (issue) => {
      setActivePage("calendar");
      setAlertFocus({
        entityId: issue?.entryId ?? issue?.entityId,
        type: "calendar",
      });
    },
    [setActivePage],
  );

  const handleToastAction = useCallback(
    async (notification, actionItem) => {
      // A stale toast can survive a transfer/cancellation on another device.
      // Validate the exact slot again before opening a message to any client.
      if (notification.meta?.visitPopupKey) {
        closeNotification(notification.id);
        try {
          const reminders = await fetchCalendarReminders(appSettings.smartVisitPopupMinutes || 15);
          const entry = reminders.find(item => makeVisitPopupKey(authSession?.user?.id,item) === notification.meta.visitPopupKey && visitPopupSignature(item) === notification.meta.visitPopupSignature);
          if (!entry) {pushNotification({title:"Запись изменилась",message:"Проверьте актуальное время в календаре.",persist:false}); return;}
          if (actionItem.action === "calendar") {
            setActivePage("calendar"); setAlertFocus({entityId:entry.id,type:"calendar"});
          } else if (actionItem.action === "write") {
            const client = entry.clientId ? findClientById(clientProfiles,entry.clientId) : findClientByName(clientProfiles,entry.client);
            if (client) openClientMessageTemplates(client);
            else pushNotification({title:"Карточка клиента не найдена",message:"Уточните клиента в записи.",persist:false});
          }
        } catch {pushNotification({title:"Не удалось проверить актуальность визита",persist:false});}
        return;
      }
      if (actionItem.action === "undo_waitlist_delete" || actionItem.action === "undo-delete-waitlist") {
        const id = actionItem.entityId || notification.meta?.entityId || notification.meta?.id;
        if (id) {
          waitlist.restoreWaitlistEntry(id);
        }
      } else if (actionItem.action === "calendar") {
        setActivePage("calendar");
        setAlertFocus({
          entityId: actionItem.entityId ?? notification.meta?.entry?.id,
          type: "calendar",
        });
      } else if (actionItem.action === "write") {
        const client = clientProfiles.find(
          (item) =>
            String(item.id) === String(actionItem.entityId) ||
            item.name === actionItem.entityId ||
            item.name === notification.meta?.entry?.client,
        );

        if (client) {
          openClientMessageTemplates(client);
        }
      }

      closeNotification(notification.id);
    },
    [appSettings.smartVisitPopupMinutes,authSession?.user?.id,clientProfiles, closeNotification, openClientMessageTemplates, pushNotification,setActivePage, waitlist],
  );

  const {applyMailImports} = useMailImport({
    calendarEntries,
    clientProfiles,
    createLocalId,
    getCalendarServiceColor,
    importDocuments,
    pushNotification,
    setCalendarEntries,
    setClientProfiles,
    setImportDocuments,
    setImportedMailIds,
  });

  const deleteImportDocuments = useCallback(
    (documentIds) => {
      const ids = (Array.isArray(documentIds) ? documentIds : [documentIds]).filter(Boolean);

      if (ids.length === 0) {
        return;
      }

      setImportDocuments((current) => removeImportDocumentsByIds(current, ids));
      setImportedMailIds((current) => removeImportedMailIds(current, ids));
      pushNotification({
        title: "Импорт Gmail",
        message:
          ids.length === 1
            ? "Документ удалён из CRM. При синхронизации письмо можно импортировать снова."
            : `Удалено документов: ${ids.length}`,
        persist: false,
      });
    },
    [pushNotification],
  );

  const booksyGmailSync = useBooksyGmailSync({
    calendarEntries,
    clientProfiles,
    createLocalId,
    employees,
    enabled: appSettings.gmailBooksySyncEnabled === true,
    getCalendarServiceColor,
    gmailAccessToken: authSession?.provider_token ?? "",
    gmailClientId: appSettings.gmailClientId,
    googleEmail: authSession?.user?.email ?? "",
    importDocuments,
    lastSyncAt: booksyGmailLastSyncAt,
    onLastSyncAtChange: setBooksyGmailLastSyncAt,
    onGoogleLogin: handleGoogleLogin,
    processedMessageIds: importedMailIds,
    pushNotification,
    services: serviceCatalog,
    setCalendarEntries,
    setClientProfiles,
    setImportDocuments,
    setProcessedMessageIds: setImportedMailIds,
  });

  const {logBulkSmsCampaign, logClientMessage} = useCommunicationLog({
    pushNotification,
    setCommunicationLog,
  });

  const bulkSms = useBulkSms({
    appSettings,
    authSession,
    calendarEntries,
    clientPackages,
    clientProfiles,
    logBulkSmsCampaign,
    pushNotification,
    visits: paymentRows,
  });

  useEffect(() => {
    entityDeleteHandlersRef.current = {
      client: performDeleteClient,
      clientPackage: performDeleteClientPackage,
      certificate: performDeleteCertificate,
      employee: performDeleteEmployee,
      messageTemplate: performDeleteMessageTemplate,
      package: performDeletePackage,
      service: performDeleteService,
      supply: performDeleteSupply,
      task: performDeleteTask,
    };
  });

  const isCalendarPage = activePage === "calendar";
  const isClientsPage = activePage === "clients";
  const isClubPage = activePage === "club";
  const isOperationsPage = ["operations","notes","inventory"].includes(activePage);
  const isPaymentsPage = activePage === "payments";
  const isServicesPage = activePage === "services";
  const isPackagesPage = activePage === "packages";
  const isEmployeesPage = activePage === "masters";
  const isTemplatesPage = activePage === "templates";
  const isImportPage = activePage === "import";
  const isStatisticsPage = activePage === "statistics";
  const isSitePage = activePage === "site";
  const isSettingsPage = activePage === "settings";
  const isTodayPage = activePage === "today";
  const colorTheme = resolveColorTheme(appSettings);
  const activeEmployees = useMemo(
    () =>
      employees.filter(
        (employee) => String(employee.status ?? "").trim() !== "Архив",
      ),
    [employees],
  );
  const activeWaitlistCount = useMemo(
    () => pendingRequestCount(waitlistEntries),
    [waitlistEntries],
  );
  const navigationBadges = useMemo(
    () => ({
      operations: canViewPage("requests",authSession?.user)?0:activeWaitlistCount,
      requests: activeWaitlistCount,
    }),
    [activeWaitlistCount,authSession],
  );

  return (
    <AppGate
      appSettings={appSettings}
      authReady={authReady}
      authSession={authSession}
      closeNotification={closeNotification}
      cloudHydrated={cloudHydrated}
      cloudLoadError={cloudLoadError}
      handleCancelRecovery={handleCancelRecovery}
      handleGoogleLogin={handleGoogleLogin}
      handleLogin={handleLogin}
      handleLogout={handleAppLogout}
      handleResetPassword={handleResetPassword}
      handleUpdatePassword={handleUpdatePassword}
      initialRouteReady={initialRouteReady}
      scheduleStartupStatus={scheduleStartupStatus}
      notifications={notifications}
      passwordRecovery={passwordRecovery}
      resetToken={resetToken}>
    <PageNotificationsProvider onSlotChange={setNotificationSlot}>
    <AppShell
      compactMode={appSettings.compactMode}
      contentRef={contentRef}
      isCalendarPage={isCalendarPage}
      isClientsPage={isClientsPage}
      isClubPage={isClubPage}
      isOperationsPage={isOperationsPage}
      isRequestsPage={activePage==="requests"}
      isMorePage={activePage==="more"}
      isPaymentsPage={isPaymentsPage}
      isServicesPage={isServicesPage}
      isPackagesPage={isPackagesPage}
      isEmployeesPage={isEmployeesPage}
      isTemplatesPage={isTemplatesPage}
      isImportPage={isImportPage}
      isStatisticsPage={isStatisticsPage}
      isSitePage={isSitePage}
      isSettingsPage={isSettingsPage}
      isTodayPage={isTodayPage}
      isMyEarningsPage={activePage === "my-earnings"}
      navigation={
        <AppNavigation
          activePage={activePage}
          authUser={authSession?.user}
          navBadges={navigationBadges}
          ownerName={appSettings.ownerName}
          sidebarVisible={appSettings.sidebarVisible}
          studioName={appSettings.studioName}
          onLogout={handleAppLogout}
          onOpenClientSearch={clientSearch.open}
          onPageChange={(page) => {
            if (taskModalOpen && editingTask?.type !== "note" && taskEditorDirtyRef.current) {
              if (!window.confirm("Перейти в другой раздел? Несохранённые изменения задачи будут потеряны.")) return;
            }
            taskEditorDirtyRef.current = false;
            setTaskModalOpen(false);
            setEditingTask(null);
            setPreferredMessageClientId("");
            setActivePage(page);
          }}
          onSidebarVisibleChange={(sidebarVisible) =>
            setAppSettings((current) => ({...current, sidebarVisible}))
          }
        />
      }
      pullRefresh={pullRefresh}
      sidebarVisible={appSettings.sidebarVisible}
      theme={colorTheme.mode}
      onShellClick={() => {
        if (clientAlertsOpen) {
          setClientAlertsOpen(false);
        }
        if (openPaymentActionMenuId) {
          setOpenPaymentActionMenuId(null);
        }
      }}
      onTouchCancel={handlePullRefreshEnd}
      onTouchEnd={handlePullRefreshEnd}
      onTouchMove={handlePullRefreshMove}
      onTouchStart={handlePullRefreshStart}
      afterMain={
        <>
          <AppModals
            canViewClientContacts={hasPermission(authSession?.user, PERMISSIONS.CLIENTS_VIEW_CONTACTS)}
            canManageEmployeeCompensation={
              hasPermission(authSession?.user, PERMISSIONS.EMPLOYEES_MANAGE) &&
              hasPermission(authSession?.user, PERMISSIONS.PAYOUTS_MANAGE)
            }
            calendarEntries={calendarEntries}
            calendarEntryDefaults={calendarEntryDefaults}
            calendarEntryModalOpen={calendarEntryModalOpen}
            certificateModalOpen={certificateModalOpen}
            certificates={certificates}
            clientModalOpen={clientModalOpen}
            clientNames={clientNames}
            clientPackageModalOpen={clientPackageModalOpen}
            clientPackages={clientPackages}
            clientProfiles={clientProfiles}
            defaultStatsDate={DEFAULT_STATS_DATE}
            editingCalendarEntry={editingCalendarEntry}
            editingClient={editingClient}
            editingClientPackage={editingClientPackage}
            editingCertificate={editingCertificate}
            editingEmployee={editingEmployee}
            editingMessageTemplate={editingMessageTemplate}
            editingPackage={editingPackage}
            editingService={editingService}
            serviceCreateType={serviceCreateType}
            editingSupply={editingSupply}
            editingTask={editingTask}
            employeeModalOpen={employeeModalOpen}
            employees={employees}
            editingFinancialOperation={editingFinancialOperation}
            editingJournalVisit={editingJournalVisit}
            financialOperationModalOpen={financialOperationModalOpen}
            masters={masters}
            messageTemplateModalOpen={messageTemplateModalOpen}
            packageModalOpen={packageModalOpen}
            packagesCatalog={packagesCatalog}
            paymentRows={paymentRows}
            pendingCalendarAction={pendingCalendarAction}
            pendingCalendarConflict={pendingCalendarConflict}
            pendingDataBackup={pendingDataBackup}
            pendingEntityDelete={pendingEntityDelete}
            pendingPaymentDelete={pendingPaymentDelete}
            pendingDayClose={pendingDayClose}
            pendingPayrollPaid={pendingPayrollPaid}
            onConfirmDayClose={handleConfirmDayClose}
            onCancelDayClose={handleCancelDayClose}
            onConfirmPayrollPaid={handleConfirmPayrollPaid}
            onCancelPayrollPaid={handleCancelPayrollPaid}
            serviceCatalog={serviceCatalog}
            serviceCategories={serviceCategories}
            serviceModalOpen={serviceModalOpen}
            serviceNames={serviceNames}
            supplyModalOpen={supplyModalOpen}
            taskModalOpen={taskModalOpen}
            onCalendarEntrySubmit={handleCalendarEntrySubmit}
            onCancelCalendarAction={cancelCalendarAction}
            onCancelCalendarConflict={cancelCalendarConflict}
            onCancelDataBackup={cancelDataBackupImport}
            onCancelEntityDelete={cancelEntityDelete}
            onCancelPaymentDelete={cancelPaymentDelete}
            onClientPackageSubmit={handleClientPackageSubmit}
            onCertificateSubmit={handleCertificateSubmit}
            onClientSubmit={handleClientSubmit}
            onCloseCalendarEntryModal={() => {
              setCalendarEntryModalOpen(false);
              setEditingCalendarEntry(null);
              setEditingJournalVisit(null);
              setCalendarEntryDefaults({});
            }}
            onCloseClientModal={() => {
              setClientModalOpen(false);
              setEditingClient(null);
            }}
            onCloseClientPackageModal={() => {
              setClientPackageModalOpen(false);
              setEditingClientPackage(null);
            }}
            onCloseCertificateModal={() => {
              setCertificateModalOpen(false);
              setEditingCertificate(null);
            }}
            onCloseEmployeeModal={() => {
              setEmployeeModalOpen(false);
              setEditingEmployee(null);
            }}
            onCloseFinancialOperationModal={() => {
              setFinancialOperationModalOpen(false);
              setEditingFinancialOperation(null);
            }}
            onCloseMessageTemplateModal={() => {
              setMessageTemplateModalOpen(false);
              setEditingMessageTemplate(null);
            }}
            onClosePackageModal={() => {
              setPackageModalOpen(false);
              setEditingPackage(null);
            }}
            onCloseServiceModal={() => {
              setServiceModalOpen(false);
              setEditingService(null);
              setServiceCreateType("service");
            }}
            onCloseSupplyModal={() => {
              setSupplyModalOpen(false);
              setEditingSupply(null);
            }}
            onCloseTaskModal={() => {
              setTaskModalOpen(false);
              setEditingTask(null);
            }}
            onConfirmCalendarAction={confirmCalendarAction}
            onConfirmCalendarConflict={confirmCalendarConflict}
            onConfirmDataBackup={confirmDataBackupImport}
            onConfirmEntityDelete={confirmEntityDelete}
            onConfirmPaymentDelete={confirmPaymentDelete}
            onCreateCalendarClient={addCalendarFormClient}
            onEmployeeSubmit={handleEmployeeSubmit}
            onFinancialOperationSubmit={handleFinancialOperationSubmit}
            onMessageTemplateSubmit={handleMessageTemplateSubmit}
            onPackageSubmit={handlePackageSubmit}
            onServiceSubmit={handleServiceSubmit}
            onSupplySubmit={handleSupplySubmit}
            waitlistModalOpen={waitlist.waitlistModalOpen}
            waitlistDefaults={waitlist.waitlistDefaults}
            editingWaitlistEntry={waitlist.editingWaitlistEntry}
            onCloseWaitlistModal={waitlist.closeWaitlistModal}
            onWaitlistSubmit={waitlist.saveWaitlistEntry}
            onTaskSubmit={handleTaskSubmit}
          />
          {quickClientMessage && hasPermission(authSession?.user,PERMISSIONS.CLIENTS_VIEW_CONTACTS) && canViewPage("templates",authSession?.user) && <QuickClientMessage
            key={`${quickClientMessage.clientId}:${quickClientMessage.appointmentId}`}
            clients={clientProfiles} calendarEntries={calendarEntries} settings={appSettings} services={serviceCatalog}
            preferredClientId={quickClientMessage.clientId} appointmentId={quickClientMessage.appointmentId}
            setMessageTemplates={setMessageTemplates} onClose={()=>setQuickClientMessage(null)}/>}
          <ClientSearchDialog
            clients={clientSearchIndex}
            isOpen={clientSearch.isOpen}
            onClose={clientSearch.close}
            onMessageClient={messageClientFromSearch}
            onOpenClient={openClientFromSearch}
          />
          {waitlist.pendingFreedSlot ? (
            <WaitlistFreedSlotDialog
              buildOfferMessage={waitlist.buildWaitlistOfferMessage}
              matches={waitlist.pendingFreedSlot.matches}
              slot={waitlist.pendingFreedSlot.slot}
              onBook={waitlist.bookWaitlistClient}
              onClose={waitlist.closeWaitlistOffer}
              onMessage={waitlist.messageWaitlistClient}
            />
          ) : null}
          <ToastStack
            notifications={notifications}
            onAction={handleToastAction}
            onClose={closeNotification}
          />
        </>
      }>
        {notificationSlot &&
          createPortal(
            <NotificationDrawer
              alertFilter={alertFilter}
              alertSummary={alertSummary}
              allAlerts={allAlerts}
              alerts={alerts}
              alertsCount={alertsCount}
              animationsEnabled={appSettings.animationsEnabled}
              isOpen={clientAlertsOpen}
              totalAlertsCount={totalAlertsCount}
              urgentAlertsCount={urgentAlertsCount}
              quietHoursActive={quietHoursActive}
              serverConnected={serverConnected}
              serverCounts={serverCounts}
              theme={colorTheme.mode}
              onAction={handleAlertAction}
              onDismissPermanent={handleNotificationDismiss}
              onFilterChange={setAlertFilter}
              onRestoreSnooze={restoreAlertSnooze}
              onSnoozeReview={snoozeAlertReview}
              onSnoozeToday={snoozeAlertToday}
              onSnoozeWeek={snoozeAlertWeek}
              onToggleOpen={() => setClientAlertsOpen((current) => !current)}
            />,
            notificationSlot,
          )}
          <ErrorBoundary>
            <AppRoutes
            activePage={activePage}
            authUser={authSession?.user}
            alertFocus={alertFocus}
            calendarFocusLoad={calendarFocusLoad}
            openClientAppointment={openClientAppointment}
            openRequestHistory={openRequestHistory}
            alertSummary={alertSummary}
            alerts={alerts}
            activeEmployees={activeEmployees}
            addClientCalendarVisit={addClientCalendarVisit}
            addQuickNote={addQuickNote}
            updateNote={updateNote}
            appSettings={appSettings}
            sharedSettingsLoadRevision={sharedSettingsLoadRevision}
            applyMailImports={applyMailImports}
            booksyGmailSync={booksyGmailSync}
            bulkSms={bulkSms}
            calendarEntries={calendarEntries}
            calendarEntriesWithServiceColors={calendarEntriesWithServiceColors}
            calendarEntryModalOpen={calendarEntryModalOpen}
            certificateSalesSummary={certificateSalesSummary}
            certificates={certificates}
            saveInventoryMovement={saveInventoryMovement}
            changeSupplyStock={changeSupplyStock}
            clearAlertFocus={clearAlertFocus}
            clearPreferredMessageClientId={() => setPreferredMessageClientId("")}
            closeTaskEditor={() => {
              taskEditorDirtyRef.current = false;
              setTaskModalOpen(false);
              setEditingTask(null);
            }}
            clientPackages={clientPackages}
            clientProfiles={clientProfiles}
            cloudConflict={cloudConflict}
            cloudEnabled={false}
            cloudHydrated={cloudHydrated}
            editingTask={editingTask}
            handleTaskSubmit={handleTaskSubmit}
            onTaskEditorDirtyChange={(dirty) => { taskEditorDirtyRef.current = dirty; }}
            taskModalOpen={taskModalOpen}
            cloudLoadError={cloudLoadError}
            cloudSyncing={cloudSyncing}
            communicationLog={communicationLog}
            completeTask={completeTask}
            deleteImportDocuments={deleteImportDocuments}
            deletePaymentRow={deletePaymentRow}
            editPaymentRow={editPaymentRow}
            employeeStats={employeeStats}
            employees={employees}
            exportDataBackup={exportDataBackup}
            filteredPaymentRows={filteredPaymentRows}
            gmailAccessToken={authSession?.provider_token ?? ""}
            handleApplyRemoteSnapshot={handleApplyRemoteSnapshot}
            handleForceCloudSave={handleForceCloudSave}
            handleGoogleLogin={handleGoogleLogin}
            handleOverwriteRemoteSnapshot={handleOverwriteRemoteSnapshot}
            handleSettingsSubmit={handleSettingsSubmit}
            importDataBackup={importDataBackup}
            importDocuments={importDocuments}
            importedMailIds={importedMailIds}
            inactiveClientDays={inactiveClientDays}
            lastCloudSyncAt={lastCloudSyncAt}
            lastCloudSyncError={lastCloudSyncError}
            logClientMessage={logClientMessage}
            masters={masters}
            messageTemplates={messageTemplates}
            moveCalendarEntry={moveCalendarEntry}
            openClientMessageTemplates={openClientMessageTemplates}
            openCreateWaitlistEntry={waitlist.openCreateWaitlistEntry}
            openEditWaitlistEntry={waitlist.openEditWaitlistEntry}
            bookWaitlistEntryFromPanel={waitlist.bookWaitlistEntryFromPanel}
            messageWaitlistEntryFromPanel={waitlist.messageWaitlistEntryFromPanel}
            markWaitlistOffered={waitlist.markWaitlistOffered}
            removeWaitlistEntry={waitlist.removeWaitlistEntry}
            rejectWaitlistRequest={waitlist.rejectWaitlistRequest}
            restoreWaitlistEntry={waitlist.restoreWaitlistEntry}
            waitlistEntries={waitlistEntries}
            closeDay={handleCloseDayRequest}
            dayCloseRecords={dayCloseRecords}
            removeDayClose={dayClose.removeDayClose}
            reopenDayClose={dayClose.reopenDayClose}
            getPayrollReport={payroll.getPayrollReport}
            markPayrollPaid={handleMarkPayrollPaidRequest}
            payrollRecords={payrollRecords}
            removePayrollRecord={payroll.removePayrollRecord}
            reopenPayrollRecord={payroll.reopenPayrollRecord}
            getDailyPayrollReport={dailyPayroll.getDailyPayrollReport}
            markAllDailyPayoutsPaid={dailyPayroll.markAllDailyPayoutsPaid}
            payrollEmployees={employees}
            setVisitMasterPayoutPaid={dailyPayroll.setVisitMasterPayoutPaid}
            openCreateCalendarEntry={openCreateCalendarEntry}
            openCreateClient={openCreateClient}
            openCreateClientPackage={openCreateClientPackage}
            openCreateCertificate={openCreateCertificate}
            openCreateEmployee={openCreateEmployee}
            openCreateMessageTemplate={openCreateMessageTemplate}
            openCreatePackage={openCreatePackage}
            openCreatePayment={() => {
              setEditingFinancialOperation(null);
              setFinancialOperationModalOpen(true);
            }}
            openCreateService={openCreateService}
            openCreateSupply={openCreateSupply}
            openCreateTask={(...args) => {
              setActivePage("operations");
              openCreateTask(...args);
            }}
            openEditClient={openEditClient}
            openEditClientPackage={openEditClientPackage}
            openEditCertificate={openEditCertificate}
            openEditEmployee={openEditEmployee}
            openEditMessageTemplate={openEditMessageTemplate}
            openEditPackage={openEditPackage}
            openEditService={openEditService}
            openEditSupply={openEditSupply}
            openEditTask={(task) => {
              setActivePage("operations");
              openEditTask(task);
            }}
            openCalendarIssue={openCalendarIssue}
            openClientFromJournal={openClientFromSearch}
            openPaymentQualityCheck={() => {
              setActivePage("payments");
              setPaymentQualityFocusToken(Date.now());
            }}
            paymentQualityFocusToken={paymentQualityFocusToken}
            openSettingsPage={() => setActivePage("settings")}
            packageSalesIncome={packageSalesIncome}
            packagesCatalog={packagesCatalog}
            paymentFilters={paymentFilters}
            paymentRows={paymentRows}
            reviewRequests={reviewRequests}
            inactiveFollowUp={inactiveFollowUp}
            smsReminders={smsReminders}
            telegramDigest={telegramDigest}
            preferredMessageClientId={preferredMessageClientId}
            pushNotification={pushNotification}
            remindCalendarClient={remindCalendarClient}
            moveTaskToDate={moveTaskToDate}
            undoTaskMove={undoTaskMove}
            transferChecklistItemToDate={transferChecklistItemToDate}
            deleteTaskTemplates={deleteTaskTemplates}
            moveTaskTemplateToArea={moveTaskTemplateToArea}
            renameTaskArea={renameTaskArea}
            initializeAcquisitionPlan={initializeAcquisitionPlan}
            reorderTasks={reorderTasks}
            saveTaskOccurrence={saveTaskOccurrence}
            setTaskTemplateArchived={setTaskTemplateArchived}
            setMainTask={setMainTask}
            reorderServices={reorderServiceCatalog}
            repeatClientVisit={repeatClientVisit}
            onClientDetailsOpenChange={setClientDetailsOpen}
            requestCalendarAction={requestCalendarAction}
            requestDeleteClient={requestDeleteClient}
            requestDeleteClientPackage={requestDeleteClientPackage}
            requestDeleteCertificate={requestDeleteCertificate}
            requestDeleteEmployee={requestDeleteEmployee}
            requestDeleteMessageTemplate={requestDeleteMessageTemplate}
            requestDeletePackage={requestDeletePackage}
            requestDeleteService={requestDeleteService}
            requestDeleteSupply={requestDeleteSupply}
            requestDeleteTask={requestDeleteTask}
            resetSettings={resetSettings}
            serviceCatalog={serviceCatalog}
            serviceCategories={serviceCategories}
            createServiceCategory={createServiceCategory}
            deleteServiceCategory={deleteServiceCategory}
            duplicateService={duplicateService}
            moveServiceToCategory={moveServiceToCategory}
            renameServiceCategory={renameServiceCategory}
            saveService={saveService}
            toggleServiceStatus={toggleServiceStatus}
            setActivePage={setActivePage}
            setOpenPaymentActionMenuId={setOpenPaymentActionMenuId}
            supplies={supplies}
            tasks={tasks}
            updateCalendarEntryStatus={updateCalendarEntryStatus}
            updateClientNote={updateClientNote}
            visits={visits}
            onPaymentFilterChange={(key, value) =>
              setPaymentFilters((current) => ({...current, [key]: value}))
            }
            onPaymentFiltersReset={() =>
              setPaymentFilters({master: "", payment: "", client: "", date: ""})
            }
            openPaymentActionMenuId={openPaymentActionMenuId}
          />
          </ErrorBoundary>
    </AppShell>
    </PageNotificationsProvider>
    </AppGate>
  );
}

export default App;
