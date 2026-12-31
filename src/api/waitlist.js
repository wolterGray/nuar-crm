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

export const fetchWaitlist = async () => {
  const headers = await authHeaders();
  const response = await authenticatedFetch(`${API_URL}/api/waitlist`, {
    method: "GET",
    cache: "no-store",
    headers: {"Content-Type": "application/json", ...headers},
  });

  return handleResponse(response, "Waitlist");
};

export const createWaitlistEntry = async (entry) => {
  const headers = await authHeaders();
  const response = await authenticatedFetch(`${API_URL}/api/waitlist`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...headers,
      "Idempotency-Key": getMutationKey("POST:/api/waitlist", entry),
    },
    body: JSON.stringify(entry),
  });

  return handleResponse(response, "Create waitlist entry");
};

export const updateWaitlistEntry = async (id, entry) => {
  const headers = await authHeaders();
  const response = await authenticatedFetch(`${API_URL}/api/waitlist/${id}`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      ...headers,
      "Idempotency-Key": getMutationKey(`PUT:/api/waitlist/${id}`, entry),
    },
    body: JSON.stringify(entry),
  });

  return handleResponse(response, "Update waitlist entry");
};

export const deleteWaitlistEntry = async (id, updatedAt) => {
  const headers = await authHeaders();
  const response = await authenticatedFetch(`${API_URL}/api/waitlist/${id}`, {
    method: "DELETE",
    headers: {
      "Content-Type": "application/json",
      ...headers,
      "Idempotency-Key": getMutationKey("DELETE:/api/waitlist", {id, updatedAt}),
      ...(updatedAt ? {"X-Expected-Updated-At": updatedAt} : {}),
    },
  });

  return handleResponse(response, "Delete waitlist entry");
};

export const restoreWaitlistEntry = async (id, updatedAt) => {
  const headers = await authHeaders();
  const response = await authenticatedFetch(`${API_URL}/api/waitlist/${id}/restore`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...headers,
      "Idempotency-Key": getMutationKey("POST:/api/waitlist/restore", {id, updatedAt}),
      ...(updatedAt ? {"X-Expected-Updated-At": updatedAt} : {}),
    },
  });

  return handleResponse(response, "Restore waitlist entry");
};


export const rejectWaitlistEntry = async (id, updatedAt) => {
  const headers=await authHeaders();
  const response=await authenticatedFetch(`${API_URL}/api/waitlist/${id}/reject`,{
    method:"POST",headers:{"Content-Type":"application/json",...headers,"Idempotency-Key":getMutationKey("POST:/api/waitlist/reject",{id,updatedAt}),...(updatedAt?{"X-Expected-Updated-At":updatedAt}:{})},
  });
  return handleResponse(response,"Reject waitlist entry");
};
