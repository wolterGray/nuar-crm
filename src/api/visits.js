import {getAuthToken, notifyAuthTokenRejected} from "../hooks/useAuth.js";
import {API_URL} from "./config.js";
import {authenticatedFetch} from "./authenticatedFetch.js";
import {getMutationKey} from "./idempotency.js";

const authHeaders = async () => {
  const token = await getAuthToken?.();
  return token ? {Authorization: `Bearer ${token}`} : {};
};

const handleResponse = async (response, label) => {
  if (!response.ok) {
    if (response.status === 401) {
      notifyAuthTokenRejected();
    }

    let message = `${label} API request failed: ${response.status}`;
    try {
      const payload = await response.json();
      message = payload?.error || payload?.message || message;
      if (response.status >= 500 && payload?.code) {
        message = `${message} (${payload.code})`;
      }
    } catch {
      // Keep the status-based message.
    }

    throw new Error(message);
  }

  return response.json();
};

export const fetchVisitState = async () => {
  const headers = await authHeaders();
  const response = await authenticatedFetch(`${API_URL}/api/visit-state`, {
    method: "GET",
    cache: "no-store",
    headers: {"Content-Type": "application/json", ...headers},
  });

  return handleResponse(response, "Visit state");
};

export const fetchCalendarReminders = async (minutes = 15) => {
  const headers = await authHeaders();
  const query = new URLSearchParams({minutes: String(minutes)});
  const response = await authenticatedFetch(`${API_URL}/api/calendar-reminders?${query}`, {
    method: "GET", cache: "no-store", headers: {...headers},
  });
  const result = await handleResponse(response, "Calendar reminders");
  return Array.isArray(result?.data) ? result.data : [];
};

export const createCalendarEntry = async (entry, {idempotencyKey} = {}) => {
  const headers = await authHeaders();
  const response = await authenticatedFetch(`${API_URL}/api/calendar-entries`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...headers,
      "Idempotency-Key": idempotencyKey || getMutationKey("POST:/api/calendar-entries", entry),
    },
    body: JSON.stringify(entry),
  });

  return handleResponse(response, "Create calendar entry");
};

export const updateCalendarEntry = async (id, entry, {idempotencyKey} = {}) => {
  const headers = await authHeaders();
  const response = await authenticatedFetch(`${API_URL}/api/calendar-entries/${id}`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      ...headers,
      "Idempotency-Key": idempotencyKey || getMutationKey(`PUT:/api/calendar-entries/${id}`, entry),
    },
    body: JSON.stringify(entry),
  });

  return handleResponse(response, "Update calendar entry");
};

export const deleteCalendarEntry = async (id, updatedAt, visitUpdatedAt) => {
  const headers = await authHeaders();
  const version = {updatedAt, visitUpdatedAt};
  const response = await authenticatedFetch(`${API_URL}/api/calendar-entries/${id}`, {
    method: "DELETE",
    headers: {
      "Content-Type": "application/json",
      ...headers,
      "Idempotency-Key": getMutationKey(`DELETE:/api/calendar-entries/${id}`, version),
      ...(updatedAt ? {"X-Expected-Updated-At": updatedAt} : {}),
      ...(visitUpdatedAt ? {"X-Expected-Visit-Updated-At": visitUpdatedAt} : {}),
    },
  });

  return handleResponse(response, "Delete calendar entry");
};

export const createVisit = async (visit) => {
  const headers = await authHeaders();
  const response = await authenticatedFetch(`${API_URL}/api/visits/journal`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...headers,
      "Idempotency-Key": getMutationKey("POST:/api/visits/journal", visit),
    },
    body: JSON.stringify(visit),
  });

  return handleResponse(response, "Create visit");
};

export const createJournalFinancialVisit = async (visit) => {
  const headers = await authHeaders();
  const response = await authenticatedFetch(`${API_URL}/api/visits/journal/financial`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...headers,
      "Idempotency-Key": getMutationKey("POST:/api/visits/journal/financial", visit),
    },
    body: JSON.stringify(visit),
  });

  return handleResponse(response, "Create journal financial visit");
};

export const completeVisit = async (payload) => {
  const headers = await authHeaders();
  const response = await authenticatedFetch(`${API_URL}/api/visits/complete`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...headers,
      "Idempotency-Key": getMutationKey("POST:/api/visits/complete", payload),
    },
    body: JSON.stringify(payload),
  });

  return handleResponse(response, "Complete visit");
};

export const revertCompletedVisit = async (payload) => {
  const headers = await authHeaders();
  const response = await authenticatedFetch(`${API_URL}/api/visits/revert-completed`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...headers,
      "Idempotency-Key": getMutationKey("POST:/api/visits/revert-completed", payload),
    },
    body: JSON.stringify(payload),
  });

  return handleResponse(response, "Revert completed visit");
};

export const deleteCompletedCalendarEntry = async (payload) => {
  const headers = await authHeaders();
  const response = await authenticatedFetch(`${API_URL}/api/calendar-entries/delete-completed`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...headers,
      "Idempotency-Key": getMutationKey("POST:/api/calendar-entries/delete-completed", payload),
    },
    body: JSON.stringify(payload),
  });

  return handleResponse(response, "Delete completed calendar entry");
};

export const updateCompletedVisit = async (payload) => {
  const headers = await authHeaders();
  const response = await authenticatedFetch(`${API_URL}/api/visits/update-completed`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...headers,
      "Idempotency-Key": getMutationKey("POST:/api/visits/update-completed", payload),
    },
    body: JSON.stringify(payload),
  });

  return handleResponse(response, "Update completed visit");
};

export const updateVisit = async (id, visit) => {
  const headers = await authHeaders();
  const response = await authenticatedFetch(`${API_URL}/api/visits/journal/${id}`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      ...headers,
      "Idempotency-Key": getMutationKey(`PUT:/api/visits/journal/${id}`, visit),
    },
    body: JSON.stringify(visit),
  });

  return handleResponse(response, "Update visit");
};

export const updateJournalFinancialVisit = async (id, visit) => {
  const headers = await authHeaders();
  const response = await authenticatedFetch(`${API_URL}/api/visits/journal/${id}/financial`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      ...headers,
      "Idempotency-Key": getMutationKey(`PUT:/api/visits/journal/${id}/financial`, visit),
    },
    body: JSON.stringify(visit),
  });

  return handleResponse(response, "Update journal financial visit");
};

export const deleteVisit = async (id, updatedAt) => {
  const headers = await authHeaders();
  const payload = {id, updatedAt: updatedAt ?? null};
  const response = await authenticatedFetch(`${API_URL}/api/visits/journal/${id}`, {
    method: "DELETE",
    headers: {
      "Content-Type": "application/json",
      ...headers,
      "Idempotency-Key": getMutationKey("DELETE:/api/visits/journal", payload),
      ...(updatedAt ? {"X-Expected-Updated-At": updatedAt} : {}),
    },
  });

  return handleResponse(response, "Delete visit");
};

export const deleteJournalFinancialVisit = async (id, updatedAt) => {
  const headers = await authHeaders();
  const payload = {id, updatedAt: updatedAt ?? null};
  const response = await authenticatedFetch(`${API_URL}/api/visits/journal/${id}/delete-financial`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...headers,
      "Idempotency-Key": getMutationKey("POST:/api/visits/journal/delete-financial", payload),
      ...(updatedAt ? {"X-Expected-Updated-At": updatedAt} : {}),
    },
  });

  return handleResponse(response, "Delete journal financial visit");
};
