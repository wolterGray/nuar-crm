import {getAuthToken, notifyAuthTokenRejected} from "../hooks/useAuth.js";
import {API_URL} from "./config.js";
import {authenticatedFetch} from "./authenticatedFetch.js";
import {getMutationKey} from "./idempotency.js";

export const SYSTEM_STATE_KEYS = {
  alertSnoozes: "alertSnoozes",
  appSettings: "appSettings",
  autoCompletedCalendarEntryIds: "autoCompletedCalendarEntryIds",
  booksyGmailLastSyncAt: "booksyGmailLastSyncAt",
  dismissedClientAlertIds: "dismissedClientAlertIds",
  importDocuments: "importDocuments",
  importedMailIds: "importedMailIds",
  inactiveFollowUpLog: "inactiveFollowUpLog",
  notificationInbox: "notificationInbox",
  reviewRequestLog: "reviewRequestLog",
  serviceCategories: "serviceCategories",
  smsReminderLog: "smsReminderLog",
};

const authHeaders = async () => {
  const token = await getAuthToken?.();
  return token ? {Authorization: `Bearer ${token}`} : {};
};

const handleResponse = async (response, label) => {
  if (!response.ok) {
    if (response.status === 401) {
      notifyAuthTokenRejected();
    }

    const payload = await response.json().catch(() => null);
    const error = new Error(payload?.error || payload?.message || `${label} API request failed: ${response.status}`);
    error.status = response.status;
    error.conflictKey = payload?.conflictKey;
    throw error;
  }

  return response.json();
};

export const fetchSystemState = async () => {
  const headers = await authHeaders();
  const response = await authenticatedFetch(`${API_URL}/api/system-state`, {
    method: "GET",
    cache: "no-store",
    headers: {"Content-Type": "application/json", ...headers},
  });

  return handleResponse(response, "System state");
};

export const saveSystemStateEntries = async (entries, expectedVersions) => {
  const headers = await authHeaders();
  const body = {entries, expectedVersions};
  const response = await authenticatedFetch(`${API_URL}/api/system-state`, {
    method: "PUT",
    headers: {"Content-Type": "application/json", ...headers, "Idempotency-Key": getMutationKey("PUT:/api/system-state", body)},
    body: JSON.stringify(body),
  });

  return handleResponse(response, "Save system state");
};

export const saveSystemStateEntry = async (key, payload, expectedUpdatedAt) => {
  const headers = await authHeaders();
  const body = {payload, expectedUpdatedAt};
  const response = await authenticatedFetch(`${API_URL}/api/system-state/${key}`, {
    method: "PUT",
    headers: {"Content-Type": "application/json", ...headers, "Idempotency-Key": getMutationKey(`PUT:/api/system-state/${key}`, body)},
    body: JSON.stringify(body),
  });

  return handleResponse(response, `Save system state ${key}`);
};
