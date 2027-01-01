import {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from "react";
import {persistBooksyDecision} from "../utils/booksySync/persistDecision.js";
import {persistBooksyReserve} from "../utils/booksySync/reserveImport.js";
import {
  buildClientGmailConnection,
  syncBooksyGmailClient,
} from "../utils/booksySync/clientSync.js";
import {
  areBooksyGmailFunctionsAvailable,
  disconnectBooksyGmail,
  fetchBooksyGmailDashboard,
  runBooksyGmailSync,
  startBooksyGmailOAuth,
} from "../utils/booksySync/api.js";
import {reviewKindLabel} from "../utils/booksySync/matching.js";
import {
  clearStoredGmailAccessToken,
  getStoredGmailAccessToken,
  requestGmailAccessToken,
} from "../utils/gmail.js";

const LAST_SYNC_STORAGE_KEY = "nuar-crm-booksy-gmail-last-sync";

const loadLastSyncAt = () => {
  try {
    return localStorage.getItem(LAST_SYNC_STORAGE_KEY);
  } catch {
    return null;
  }
};

const saveLastSyncAt = (value) => {
  try {
    localStorage.setItem(LAST_SYNC_STORAGE_KEY, value);
  } catch {
    // ignore storage errors
  }
};

const formatEventForApply = (event, services = []) => ({
  ...event,
  id: event.id,
  gmail_message_id:
    event.gmail_message_id ?? event.sync_raw_messages?.gmail_message_id,
  subject: event.sync_raw_messages?.subject,
  received_at: event.sync_raw_messages?.received_at ?? event.received_at,
  services,
  linked_calendar_entry_id:
    event.linked_calendar_entry_id ||
    event.sync_match_candidates?.find((item) => item.is_recommended)
      ?.calendar_entry_id ||
    null,
});

export function useBooksyGmailSync({
  calendarEntries,
  clientProfiles,
  sessionIdentity,
  employees,
  enabled = true,
  getCalendarServiceColor,
  gmailAccessToken = "",
  gmailClientId = "",
  googleEmail = "",
  importDocuments = [],
  lastSyncAt: externalLastSyncAt,
  onLastSyncAtChange,
  onGoogleLogin,
  processedMessageIds = [],
  pushNotification,
  services,
  setCalendarEntries,
  setClientProfiles,
  setImportDocuments,
  setProcessedMessageIds,
}) {
  const [connection, setConnection] = useState(null);
  const decisionInFlight = useRef(false);
  const activeSessionRef = useRef(sessionIdentity);
  useLayoutEffect(() => {activeSessionRef.current = sessionIdentity;},[sessionIdentity]);
  const [isApplying, setIsApplying] = useState(false);
  const [pendingEvents, setPendingEvents] = useState([]);
  const [eventSession, setEventSession] = useState(null);
  const [parseErrors, setParseErrors] = useState([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [useServerSync, setUseServerSync] = useState(false);
  const [lastSyncAt, setLastSyncAt] = useState(
    () => externalLastSyncAt || loadLastSyncAt(),
  );
  const [localGmailToken, setLocalGmailToken] = useState(getStoredGmailAccessToken);
  const effectiveLastSyncAt = externalLastSyncAt || lastSyncAt;

  useEffect(() => {
    if (externalLastSyncAt) {
      saveLastSyncAt(externalLastSyncAt);
    }
  }, [externalLastSyncAt]);

  const effectiveGmailToken = localGmailToken || gmailAccessToken;
  const isGmailConnected = Boolean(effectiveGmailToken);

  const clientConnection = useMemo(
    () =>
      buildClientGmailConnection({
        gmailAccessToken: effectiveGmailToken,
        gmailClientId,
        googleEmail,
        lastSyncAt: effectiveLastSyncAt,
      }),
    [effectiveGmailToken, effectiveLastSyncAt, gmailClientId, googleEmail],
  );

  const activeConnection = useServerSync ? connection : clientConnection;

  const refreshClientDashboard = useCallback(() => {
    setLoadError("");
  }, []);

  const refreshDashboard = useCallback(async () => {
    setIsLoading(true);
    setLoadError("");

    try {
      if (useServerSync) {
        const data = await fetchBooksyGmailDashboard();
        setConnection(data.connection);
        setPendingEvents(data.pendingEvents ?? []);
        setParseErrors(data.parseErrors ?? []);
        return;
      }

      refreshClientDashboard();
    } catch (error) {
      refreshClientDashboard();
      setLoadError(error instanceof Error ? error.message : "Ошибка загрузки");
    } finally {
      setIsLoading(false);
    }
  }, [refreshClientDashboard, useServerSync]);

  useEffect(() => {
    let active = true;

    const init = async () => {
      if (!enabled) {
        setConnection(null);
        setPendingEvents([]);
        setParseErrors([]);
        setIsLoading(false);
        setLoadError("");
        setUseServerSync(false);
        refreshClientDashboard();
        return;
      }

      const serverReady = await areBooksyGmailFunctionsAvailable();
      if (!active) {
        return;
      }

      setUseServerSync(serverReady);

      if (serverReady) {
        setIsLoading(true);
        try {
          const data = await fetchBooksyGmailDashboard();
          if (!active) return;
          setConnection(data.connection);
          setPendingEvents(data.pendingEvents ?? []);
          setParseErrors(data.parseErrors ?? []);
        } catch (error) {
          if (!active) return;
          refreshClientDashboard();
          pushNotification({
            title: "Booksy Gmail",
            message:
              error instanceof Error
                ? error.message
                : "Не удалось загрузить серверную панель Gmail",
            persist: false,
          });
        } finally {
          if (active) setIsLoading(false);
        }
        return;
      }

      refreshClientDashboard();
    };

    void init();

    return () => {
      active = false;
    };
  }, [enabled, pushNotification, refreshClientDashboard]);

  const connectGmail = useCallback(async () => {
    if (!enabled) {
      pushNotification({
        title: "Booksy Gmail",
        message: "Импорт Booksy/Gmail выключен в настройках интеграций.",
        persist: false,
      });
      return;
    }

    if (useServerSync) {
      try {
        const authUrl = await startBooksyGmailOAuth(window.location.href);
        window.location.assign(authUrl);
        return;
      } catch {
        // fall through to client OAuth
      }
    }

    if (gmailClientId?.trim()) {
      try {
        const token = await requestGmailAccessToken(gmailClientId.trim(), {
          prompt: "consent",
        });
        setLocalGmailToken(token);
        pushNotification({
          title: "Booksy Gmail",
          message: "Gmail подключён. Можно синхронизировать письма Booksy.",
          persist: false,
        });
        return;
      } catch (error) {
        pushNotification({
          title: "Booksy Gmail",
          message: error instanceof Error ? error.message : "OAuth ошибка",
          persist: false,
        });
        return;
      }
    }

    if (onGoogleLogin) {
      onGoogleLogin();
      return;
    }

    pushNotification({
      title: "Booksy Gmail",
      message:
        "Укажите Google OAuth Client ID в настройках CRM или включите вход через Google.",
      persist: false,
    });
  }, [enabled, gmailClientId, onGoogleLogin, pushNotification, useServerSync]);

  const disconnectGmail = useCallback(async () => {
    if (useServerSync) {
      try {
        await disconnectBooksyGmail();
        await refreshDashboard();
      } catch (error) {
        pushNotification({
          title: "Booksy Gmail",
          message: error instanceof Error ? error.message : "Не удалось отключить",
          persist: false,
        });
      }
      return;
    }

    clearStoredGmailAccessToken();
    setLocalGmailToken("");
    pushNotification({
      title: "Booksy Gmail",
      message: "Локальный доступ к Gmail сброшен",
      persist: false,
    });
  }, [pushNotification, refreshDashboard, useServerSync]);

  const syncNow = useCallback(async () => {
    if (!enabled) {
      pushNotification({
        title: "Booksy Gmail Sync",
        message: "Импорт Booksy/Gmail выключен в настройках интеграций.",
        persist: false,
      });
      return;
    }

    if (!isGmailConnected) {
      pushNotification({
        title: "Booksy Gmail",
        message: "Сначала нажмите «Подключить Gmail» и разрешите доступ к почте",
        persist: false,
      });
      return;
    }

    if (!sessionIdentity) return;
    const searchSession = sessionIdentity;
    setIsSyncing(true);

    try {
      if (useServerSync) {
        const result = await runBooksyGmailSync({employees, services});
        const {data} = result || {};
        const syncError = String(result?.error ?? "").trim();
        await refreshDashboard();
        if (syncError) {
          pushNotification({
            title: "Booksy Gmail Sync",
            message: syncError,
            persist: false,
          });
          return;
        }
        pushNotification({
          title: "Booksy Gmail Sync",
          message: data?.parsed
            ? `Найдено событий: ${data.parsed}. На проверке: ${data.pending ?? 0}.`
            : "Синхронизация завершена",
          persist: false,
        });
        return;
      }

      const result = await syncBooksyGmailClient({
        calendarEntries,
        clientProfiles,
        employees,
        gmailAccessToken: effectiveGmailToken,
        gmailClientId,
        importDocuments,
        services,
        skippedMessageIds: processedMessageIds,
      });

      if (activeSessionRef.current !== searchSession) return;
      setEventSession(searchSession);
      setPendingEvents(result.pendingEvents);
      setParseErrors(result.parseErrors);

      if (result.pendingDocuments.length > 0 && setImportDocuments) {
        setImportDocuments((current) => {
          const knownIds = new Set(current.map((document) => document.id));
          const fresh = result.pendingDocuments.filter(
            (document) => !knownIds.has(document.id),
          );
          return fresh.length > 0 ? [...fresh, ...current] : current;
        });

        if (setProcessedMessageIds) {
          setProcessedMessageIds((current) => [
            ...new Set([
              ...current,
              ...result.pendingDocuments.map((document) => document.id),
            ]),
          ]);
        }
      }

      const syncedAt = new Date().toISOString();
      saveLastSyncAt(syncedAt);
      setLastSyncAt(syncedAt);
      onLastSyncAtChange?.(syncedAt);

      const parts = [];
      if (result.pendingEvents.length) {
        parts.push(`визитов: ${result.pendingEvents.length}`);
      }
      if (result.pendingDocuments.length) {
        parts.push(`фактур: ${result.pendingDocuments.length}`);
      }
      if (result.parseErrors.length) {
        parts.push(`ошибок парсинга: ${result.parseErrors.length}`);
      }

      const scannedHint = result.scanned
        ? `Просмотрено писем: ${result.scanned}.`
        : "Gmail не вернул писем за последние 365 дней.";

      pushNotification({
        title: "Booksy Gmail Sync",
        message: parts.length
          ? `Найдено ${parts.join(", ")}. ${scannedHint}`
          : `${scannedHint} Новых визитов и фактур не найдено${
              result.skippedAsProcessed
                ? ` (${result.skippedAsProcessed} уже обработаны ранее)`
                : ""
            }.`,
        persist: false,
      });
    } catch (error) {
      pushNotification({
        title: "Booksy Gmail Sync",
        message: error instanceof Error ? error.message : "Ошибка синхронизации Gmail",
        persist: false,
      });
    } finally {
      setIsSyncing(false);
    }
  }, [
    calendarEntries,
    clientProfiles,
    employees,
    enabled,
    effectiveGmailToken,
    gmailClientId,
    isGmailConnected,
    importDocuments,
    onLastSyncAtChange,
    processedMessageIds,
    pushNotification,
    refreshDashboard,
    services,
    sessionIdentity,
    setImportDocuments,
    setProcessedMessageIds,
    useServerSync,
  ]);

  const applyDecision = useCallback(
    async (event, action, linkedCalendarEntryId = null, reviewedVersion = null, commissionType = "") => {
      if (decisionInFlight.current || !enabled || !sessionIdentity || eventSession!==sessionIdentity) return;
      const isCurrent = () => activeSessionRef.current === sessionIdentity;
      let createdClient = false;
      decisionInFlight.current = true;
      setIsApplying(true);
      try {
        const formattedEvent = formatEventForApply(event, services);
        const targetId = linkedCalendarEntryId ?? formattedEvent.linked_calendar_entry_id;
        const reviewed = calendarEntries.find(item => String(item.id) === String(targetId));
        const candidate = event.sync_match_candidates?.find(item => String(item.calendar_entry_id)===String(targetId));
        const messageId = formattedEvent.gmail_message_id;
        if (!messageId) throw new Error("У письма нет идентификатора. Повторите синхронизацию.");
        if (processedMessageIds.includes(messageId)) {
          setPendingEvents(current => current.filter(item => item.id !== event.id));
          return;
        }
        const result = formattedEvent.kind==="reserved" && action!=="ignore" ?
          await persistBooksyReserve(formattedEvent,{employees,isCurrent}) :
          await persistBooksyDecision(formattedEvent,{
          action, employees, getCalendarServiceColor, commissionType, linkedCalendarEntryId:targetId,
          reviewedUpdatedAt:reviewedVersion ?? candidate?.reviewed_updated_at ?? reviewed?.updatedAt ?? null,
          isCurrent,
          onClientSaved:saved => {createdClient = true; setClientProfiles(current => current.some(item => String(item.id)===String(saved.id))
            ? current : [saved,...current]);},
        });
        if (!isCurrent()) return;
        if (result.entry && ["saved","replay"].includes(result.status)) {
          const saved = result.entry;
          setCalendarEntries(current => {
            const previous = current.find(item => String(item.id)===String(saved.id));
            if (!previous) return [...current,saved];
            if (Date.parse(previous.updatedAt)>Date.parse(saved.updatedAt)) return current;
            return current.map(item => String(item.id)===String(saved.id) ? saved : item);
          });
        }
        // Only a successful guarded server write, existing confirmed match,
        // or explicit ignore may retire the message. Failure stays retryable.
        setProcessedMessageIds?.(current => [...new Set([...current,messageId])]);
        setPendingEvents(current => current.filter(item => item.id !== event.id));
        pushNotification({
          title:"Booksy Gmail",
          message:result.status==="ignored" ? "Событие проигнорировано" :
            result.status==="link" ? "Совпадающая запись уже есть в графике" :
            result.status==="replay" ? "Письмо уже обработано" : "Изменения сохранены в графике",
          persist:false,
        });
      } catch(error) {
        if (!isCurrent()) return;
        const reason = (error?.message || "Не удалось сохранить решение. Повторите после проверки.") +
          (createdClient ? " Карточка клиента сохранена отдельно; визит ещё требует проверки." : "");
        setPendingEvents(current => current.map(item => item.id===event.id ? {...item,decision_error:reason} : item));
        pushNotification({title:"Booksy Gmail: решение не завершено",message:reason,persist:false,tone:"urgent"});
      } finally {
        decisionInFlight.current = false;
        setIsApplying(false);
      }
    },
    [calendarEntries, employees, enabled, eventSession, getCalendarServiceColor, processedMessageIds, pushNotification, services,sessionIdentity,
      setCalendarEntries,setClientProfiles,setProcessedMessageIds],
  );

  const importReserveRows = useCallback(async (rows=[]) => {
    if (decisionInFlight.current || !sessionIdentity) return rows.map(row=>({...row,error:"Импорт сейчас недоступен."}));
    decisionInFlight.current=true;
    setIsApplying(true);
    const isCurrent=()=>activeSessionRef.current===sessionIdentity;
    const results=[];
    try {
      for (const row of rows) {
        if (!isCurrent()) break;
        try {
          const result=await persistBooksyReserve(row,{employees,isCurrent});
          if(!isCurrent()) break;
          if(result.entry) setCalendarEntries(current=>current.some(item=>String(item.id)===String(result.entry.id))
            ? current.map(item=>String(item.id)===String(result.entry.id)&&Date.parse(item.updatedAt)<=Date.parse(result.entry.updatedAt)?result.entry:item)
            : [...current,result.entry]);
          results.push({...row,result:result.status});
        } catch(error) {
          results.push({...row,error:error?.message||"Не удалось сохранить резерв."});
        }
      }
      return results;
    } finally {
      decisionInFlight.current=false;
      setIsApplying(false);
    }
  },[employees,sessionIdentity,setCalendarEntries]);

  const currentEvents = useMemo(() => eventSession===sessionIdentity && sessionIdentity ? pendingEvents : [],[eventSession,sessionIdentity,pendingEvents]);
  const currentErrors = eventSession===sessionIdentity && sessionIdentity ? parseErrors : [];
  const summary = useMemo(
    () => ({
      newVisits: currentEvents.filter((item) => item.review_kind === "new_visit").length,
      duplicates: currentEvents.filter(
        (item) => item.review_kind === "possible_duplicate",
      ).length,
      updates: currentEvents.filter((item) => item.review_kind === "visit_update").length,
      cancellations: currentEvents.filter((item) => item.review_kind === "visit_cancel")
        .length,
      needsReview: currentEvents.filter((item) => item.review_kind === "needs_review")
        .length,
      parseErrors: currentErrors.length,
    }),
    [currentErrors.length, currentEvents],
  );

  return {
    connection: activeConnection,
    pendingEvents:currentEvents,
    parseErrors:currentErrors,
    isLoading,
    isSyncing,
    isApplying,
    loadError,
    summary,
    reviewKindLabel,
    connectGmail,
    disconnectGmail,
    syncNow,
    refreshDashboard,
    applyDecision,
    importReserveRows,
    isConfigured: enabled && Boolean(gmailClientId?.trim() || useServerSync),
    isGmailConnected,
    isEnabled: enabled,
    useServerSync,
  };
}
