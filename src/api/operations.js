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
    } catch {
      // Keep the status-based message.
    }

    throw new Error(message);
  }

  return response.json();
};

const request = async (path, {body, idempotent = false, idempotencyKey, label, method = "GET", updatedAt} = {}) => {
  const headers = await authHeaders();
  const response = await authenticatedFetch(`${API_URL}${path}`, {
    method,
    ...(method === "GET" ? {cache: "no-store"} : {}),
    headers: {
      "Content-Type": "application/json",
      ...headers,
      ...(updatedAt ? {"X-Expected-Updated-At": updatedAt} : {}),
      ...(idempotent ? {"Idempotency-Key": idempotencyKey || getMutationKey(`${method}:${path}`, body ?? {updatedAt})} : {}),
    },
    ...(body === undefined ? {} : {body: JSON.stringify(body)}),
  });

  return handleResponse(response, label ?? path);
};

export const fetchOperationsState = () =>
  request("/api/operations-state", {label: "Operations state"});

export const fetchMessageTemplates = () =>
  request("/api/message-templates", {label: "Message templates"});

export const createMessageTemplate = (template) =>
  request("/api/message-templates", {
    body: template,
    idempotent: true,
    label: "Create message template",
    method: "POST",
  });

export const updateMessageTemplate = (id, template) =>
  request(`/api/message-templates/${id}`, {
    body: template,
    idempotent: true,
    label: "Update message template",
    method: "PUT",
  });

export const deleteMessageTemplate = (id, updatedAt) =>
  request(`/api/message-templates/${id}`, {
    idempotent: true,
    label: "Delete message template",
    method: "DELETE",
    updatedAt,
  });

export const createCommunicationLogEntry = (entry, idempotencyKey) =>
  request("/api/communication-log", {
    body: entry,
    idempotent: true,
    idempotencyKey,
    label: "Create communication log entry",
    method: "POST",
  });

export const updateCommunicationLogEntry = (id, entry) =>
  request(`/api/communication-log/${id}`, {
    body: entry,
    idempotent: true,
    label: "Update communication log entry",
    method: "PUT",
  });

export const deleteCommunicationLogEntry = (id, updatedAt) =>
  request(`/api/communication-log/${id}`, {
    idempotent: true,
    label: "Delete communication log entry",
    method: "DELETE",
    updatedAt,
  });
