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

export const fetchSupplies = async () => {
  const headers = await authHeaders();
  const response = await authenticatedFetch(`${API_URL}/api/supplies`, {
    method: "GET",
    headers: {"Content-Type": "application/json", ...headers},
  });

  return handleResponse(response, "Supplies");
};

export const createSupply = async (supply) => {
  const headers = await authHeaders();
  const response = await authenticatedFetch(`${API_URL}/api/supplies`, {
    method: "POST",
    headers: {"Content-Type": "application/json", ...headers, "Idempotency-Key": getMutationKey("POST:/api/supplies", supply)},
    body: JSON.stringify(supply),
  });

  return handleResponse(response, "Create supply");
};

export const updateSupply = async (id, supply) => {
  const headers = await authHeaders();
  const response = await authenticatedFetch(`${API_URL}/api/supplies/${id}`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      ...headers,
      "Idempotency-Key": getMutationKey(`PUT:/api/supplies/${id}`, supply),
    },
    body: JSON.stringify(supply),
  });

  return handleResponse(response, "Update supply");
};

export const deleteSupply = async (id, updatedAt) => {
  const headers = await authHeaders();
  const response = await authenticatedFetch(`${API_URL}/api/supplies/${id}`, {
    method: "DELETE",
    headers: {
      "Content-Type": "application/json",
      ...headers,
      ...(updatedAt ? {"X-Expected-Updated-At": updatedAt} : {}),
      "Idempotency-Key": getMutationKey(`DELETE:/api/supplies/${id}`, {id, updatedAt}),
    },
  });

  return handleResponse(response, "Delete supply");
};

export const createInventoryMovement = async (id, movement) => {
  const headers = await authHeaders();
  const response = await authenticatedFetch(`${API_URL}/api/supplies/${id}/movements`, {
    method: "POST",
    headers: {
      "Content-Type":"application/json",
      ...headers,
      "Idempotency-Key":getMutationKey(`POST:/api/supplies/${id}/movements`,movement),
    },
    body:JSON.stringify(movement),
  });
  return handleResponse(response,"Inventory movement");
};
