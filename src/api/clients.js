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
      // The response body is not JSON; keep the status-based message.
    }

    throw new Error(message);
  }

  return response.json();
};

export const fetchClients = async () => {
  const headers = await authHeaders();
  const response = await authenticatedFetch(`${API_URL}/api/clients`, {
    method: "GET",
    cache: "no-store",
    headers: {"Content-Type": "application/json", ...headers},
  });

  return handleResponse(response, "Clients");
};

export const fetchClientById = async (id) => {
  const headers = await authHeaders();
  const response = await authenticatedFetch(`${API_URL}/api/clients/${encodeURIComponent(String(id))}`, {
    method: "GET",cache:"no-store",
    headers: {"Content-Type": "application/json", ...headers},
  });
  return handleResponse(response, "Client");
};

export const createClient = async (client, {idempotencyKey} = {}) => {
  const headers = await authHeaders();
  const response = await authenticatedFetch(`${API_URL}/api/clients`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...headers,
      "Idempotency-Key": idempotencyKey || getMutationKey("POST:/api/clients", client),
    },
    body: JSON.stringify(client),
  });

  return handleResponse(response, "Create client");
};

export const updateClient = async (id, client) => {
  const headers = await authHeaders();
  const response = await authenticatedFetch(`${API_URL}/api/clients/${id}`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      ...headers,
      "Idempotency-Key": getMutationKey(`PUT:/api/clients/${id}`, client),
    },
    body: JSON.stringify(client),
  });

  return handleResponse(response, "Update client");
};

export const deleteClient = async (id, updatedAt) => {
  const headers = await authHeaders();
  const mutation = {id, updatedAt};
  const response = await authenticatedFetch(`${API_URL}/api/clients/${id}`, {
    method: "DELETE",
    headers: {
      "Content-Type": "application/json",
      ...headers,
      ...(updatedAt ? {"X-Expected-Updated-At": updatedAt} : {}),
      "Idempotency-Key": getMutationKey(`DELETE:/api/clients/${id}`, mutation),
    },
  });

  return handleResponse(response, "Delete client");
};

export const fetchClientMergePreview = async (targetId, sourceId) => {
  const headers = await authHeaders();
  const query = new URLSearchParams({targetId:String(targetId),sourceId:String(sourceId)});
  const response = await authenticatedFetch(`${API_URL}/api/clients/merge-preview?${query}`, {
    method:"GET", cache:"no-store", headers:{"Content-Type":"application/json",...headers},
  });
  return handleResponse(response,"Compare clients");
};

export const mergeClients = async (preview) => {
  const headers = await authHeaders();
  const body = {targetId:preview.target.id,sourceId:preview.source.id,token:preview.token,confirmed:true};
  const response = await authenticatedFetch(`${API_URL}/api/clients/merge`, {
    method:"POST", headers:{"Content-Type":"application/json",...headers,
      "Idempotency-Key":getMutationKey("POST:/api/clients/merge",body)},
    body:JSON.stringify(body),
  });
  return handleResponse(response,"Merge clients");
};
