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

    const error = new Error(message);
    error.status = response.status;
    throw error;
  }

  return response.json();
};

export const fetchServices = async () => {
  const headers = await authHeaders();
  const response = await authenticatedFetch(`${API_URL}/api/services`, {
    method: "GET",
    cache: "no-store",
    headers: {"Content-Type": "application/json", ...headers},
  });

  return handleResponse(response, "Services");
};

export const fetchPackages = async () => {
  const headers = await authHeaders();
  const response = await authenticatedFetch(`${API_URL}/api/packages`, {
    method: "GET",
    cache: "no-store",
    headers: {"Content-Type": "application/json", ...headers},
  });

  return handleResponse(response, "Packages");
};

export const createService = async (service) => {
  const headers = await authHeaders();
  const response = await authenticatedFetch(`${API_URL}/api/services`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...headers,
      "Idempotency-Key": getMutationKey("POST:/api/services", service),
    },
    body: JSON.stringify(service),
  });

  return handleResponse(response, "Create service");
};

export const updateService = async (id, service) => {
  const headers = await authHeaders();
  const response = await authenticatedFetch(`${API_URL}/api/services/${id}`, {
    method: "PUT",
    headers: {"Content-Type": "application/json", ...headers, "Idempotency-Key": getMutationKey(`PUT:/api/services/${id}`, service)},
    body: JSON.stringify(service),
  });

  return handleResponse(response, "Update service");
};

export const reorderServices = async (ids, expectedVersions) => {
  const payload = {ids, expectedVersions};
  const headers = await authHeaders();
  const response = await authenticatedFetch(`${API_URL}/api/services/reorder`, {
    method: "PATCH",
    headers: {"Content-Type": "application/json", ...headers, "Idempotency-Key": getMutationKey("PATCH:/api/services/reorder", payload)},
    body: JSON.stringify(payload),
  });

  return handleResponse(response, "Reorder services");
};

export const updateServiceCategories = async (updates) => {
  const headers = await authHeaders();
  const response = await authenticatedFetch(`${API_URL}/api/services/categories`, {
    method: "PATCH",
    headers: {"Content-Type": "application/json", ...headers, "Idempotency-Key": getMutationKey("PATCH:/api/services/categories", {updates})},
    body: JSON.stringify({updates}),
  });

  return handleResponse(response, "Update service categories");
};

export const deleteService = async (id, updatedAt) => {
  const headers = await authHeaders();
  const response = await authenticatedFetch(`${API_URL}/api/services/${id}`, {
    method: "DELETE",
    headers: {
      "Content-Type": "application/json",
      ...headers,
      "Idempotency-Key": getMutationKey(`DELETE:/api/services/${id}`, {updatedAt}),
      ...(updatedAt ? {"X-Expected-Updated-At": updatedAt} : {}),
    },
  });

  return handleResponse(response, "Delete service");
};
