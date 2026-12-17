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

export const fetchTasks = async () => {
  const headers = await authHeaders();
  const response = await authenticatedFetch(`${API_URL}/api/tasks`, {
    method: "GET",
    headers: {"Content-Type": "application/json", ...headers},
  });

  return handleResponse(response, "Tasks");
};

export const createTask = async (task) => {
  const headers = await authHeaders();
  const response = await authenticatedFetch(`${API_URL}/api/tasks`, {
    method: "POST",
    headers: {"Content-Type": "application/json", ...headers, "Idempotency-Key": getMutationKey("POST:/api/tasks", task)},
    body: JSON.stringify(task),
  });

  return handleResponse(response, "Create task");
};

export const updateTask = async (id, task) => {
  const headers = await authHeaders();
  const response = await authenticatedFetch(`${API_URL}/api/tasks/${id}`, {
    method: "PUT",
    headers: {"Content-Type": "application/json", ...headers, "Idempotency-Key": getMutationKey(`PUT:/api/tasks/${id}`, task)},
    body: JSON.stringify(task),
  });

  return handleResponse(response, "Update task");
};

export const syncAcquisitionPlan = async () => {
  const headers = await authHeaders();
  const path = "/api/tasks/acquisition-plan/sync";
  const response = await authenticatedFetch(`${API_URL}${path}`, {
    method: "POST",
    headers: {"Content-Type": "application/json", ...headers, "Idempotency-Key": getMutationKey(`POST:${path}`, {})},
    body: "{}",
  });

  return handleResponse(response, "Sync acquisition plan");
};

export const renameTaskArea = async (areaId, areaLabel, expectedVersions) => {
  const headers = await authHeaders();
  const body = {areaId, areaLabel, expectedVersions};
  const path = "/api/tasks/areas/rename";
  const response = await authenticatedFetch(`${API_URL}${path}`, {
    method: "PATCH",
    headers: {"Content-Type": "application/json", ...headers, "Idempotency-Key": getMutationKey(`PATCH:${path}`, body)},
    body: JSON.stringify(body),
  });

  return handleResponse(response, "Rename task area");
};

export const undoTaskMove = async (id, moveKey) => {
  const headers = await authHeaders();
  const body = {moveKey};
  const path = `/api/tasks/${id}/undo-move`;
  const response = await authenticatedFetch(`${API_URL}${path}`, {
    method: "POST",
    headers: {"Content-Type": "application/json", ...headers, "Idempotency-Key": getMutationKey(`POST:${path}`, body)},
    body: JSON.stringify(body),
  });

  return handleResponse(response, "Undo task move");
};

export const deleteTaskTemplates = async (expectedVersions) => {
  const headers = await authHeaders();
  const body = {expectedVersions};
  const path = "/api/tasks/templates/bulk-delete";
  const response = await authenticatedFetch(`${API_URL}${path}`, {
    method: "POST",
    headers: {"Content-Type": "application/json", ...headers, "Idempotency-Key": getMutationKey(`POST:${path}`, body)},
    body: JSON.stringify(body),
  });

  return handleResponse(response, "Delete task templates");
};

export const deleteTask = async (id, updatedAt) => {
  const headers = await authHeaders();
  const response = await authenticatedFetch(`${API_URL}/api/tasks/${id}`, {
    method: "DELETE",
    headers: {
      "Content-Type": "application/json",
      ...headers,
      ...(updatedAt ? {"X-Expected-Updated-At": updatedAt} : {}),
      "Idempotency-Key": getMutationKey(`DELETE:/api/tasks/${id}`, {id, updatedAt}),
    },
  });

  return handleResponse(response, "Delete task");
};

export const transferChecklistItem = async ({ sourceTaskId, sourceDate, checklistItemId, sourceUpdatedAt, targetDate }) => {
  const headers = await authHeaders();
  const payload = { sourceTaskId, sourceDate, checklistItemId, sourceUpdatedAt, targetDate };
  const response = await authenticatedFetch(`${API_URL}/api/tasks/transfer-checklist-item`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...headers,
      ...(sourceUpdatedAt ? {"X-Expected-Updated-At": sourceUpdatedAt} : {}),
      "Idempotency-Key": getMutationKey("POST:/api/tasks/transfer-checklist-item", payload),
    },
    body: JSON.stringify(payload),
  });

  return handleResponse(response, "Transfer checklist item");
};
