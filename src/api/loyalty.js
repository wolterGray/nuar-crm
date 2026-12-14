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
      // Keep status based message.
    }

    throw new Error(message);
  }

  return response.json();
};

const jsonRequest = async (
  path,
  {body, idempotent = false, label, method = "GET", publicRequest = false, updatedAt} = {},
) => {
  const headers = publicRequest ? {} : await authHeaders();
  const requestHeaders = idempotent
    ? {"Idempotency-Key": getMutationKey(`${method}:${path}`, {body, updatedAt})}
    : {};
  const response = await authenticatedFetch(`${API_URL}${path}`, {
    cache: "no-store",
    method,
    headers: {
      "Content-Type": "application/json",
      ...headers,
      ...requestHeaders,
      ...(updatedAt ? {"X-Expected-Updated-At": updatedAt} : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  return handleResponse(response, label || path);
};

export const fetchPublicLoyaltyCard = (token) =>
  jsonRequest(`/api/public/loyalty/${encodeURIComponent(token)}`, {
    label: "Public loyalty card",
    publicRequest: true,
  });

export const fetchClientLoyaltyCard = (clientId) =>
  jsonRequest(`/api/loyalty/cards/client/${clientId}`, {
    label: "Client loyalty card",
  });

export const fetchLoyaltyCards = ({page = 1, pageSize = 50, reward = "all", search = "", status = "all"} = {}) => {
  const params = new URLSearchParams({
    page: String(page),
    pageSize: String(pageSize),
    reward,
    search,
    status,
  });
  return jsonRequest(`/api/loyalty/cards?${params.toString()}`, {
    label: "Loyalty cards",
  });
};

export const createClientLoyaltyCard = (clientId, body) =>
  jsonRequest(`/api/loyalty/cards/${clientId}/create`, {
    body,
    idempotent: true,
    label: "Create loyalty card",
    method: "POST",
  });

export const fetchLoyaltyTransactions = (cardId, {page = 1, pageSize = 25} = {}) =>
  jsonRequest(`/api/loyalty/cards/${cardId}/transactions?page=${page}&pageSize=${pageSize}`, {
    label: "Loyalty transactions",
  });

export const fetchLoyaltyClubDetails = (cardId) =>
  jsonRequest(`/api/loyalty/cards/${cardId}/club`, {
    label: "Loyalty club details",
  });

export const openLoyaltyChest = (cardId, chestId) =>
  jsonRequest(`/api/loyalty/cards/${cardId}/chests/${chestId}/open`, {
    idempotent: true,
    label: "Open loyalty chest",
    method: "POST",
  });

export const fetchLoyaltyRewardTemplates = () =>
  jsonRequest("/api/loyalty/reward-templates", {
    label: "Loyalty reward templates",
  });

export const createLoyaltyRewardTemplate = (body) =>
  jsonRequest("/api/loyalty/reward-templates", {
    body,
    idempotent: true,
    label: "Create loyalty reward template",
    method: "POST",
  });

export const updateLoyaltyRewardTemplate = (templateId, body) =>
  jsonRequest(`/api/loyalty/reward-templates/${templateId}`, {
    body,
    idempotent: true,
    label: "Update loyalty reward template",
    method: "PATCH",
  });

export const deleteLoyaltyRewardTemplate = (templateId, updatedAt) =>
  jsonRequest(`/api/loyalty/reward-templates/${templateId}`, {
    idempotent: true,
    label: "Delete loyalty reward template",
    method: "DELETE",
    updatedAt,
  });

export const redeemIssuedLoyaltyReward = (rewardId, body = {}) =>
  jsonRequest(`/api/loyalty/rewards/${rewardId}/redeem`, {
    body,
    idempotent: true,
    label: "Redeem issued loyalty reward",
    method: "POST",
  });

export const earnLoyaltyStamp = (cardId, body) =>
  jsonRequest(`/api/loyalty/cards/${cardId}/earn`, {
    body,
    idempotent: true,
    label: "Earn loyalty stamp",
    method: "POST",
  });

export const redeemLoyaltyReward = (cardId, body) =>
  jsonRequest(`/api/loyalty/cards/${cardId}/redeem`, {
    body,
    idempotent: true,
    label: "Redeem loyalty reward",
    method: "POST",
  });

export const correctLoyaltyBalance = (cardId, body) =>
  jsonRequest(`/api/loyalty/cards/${cardId}/correct`, {
    body,
    idempotent: true,
    label: "Correct loyalty balance",
    method: "POST",
  });

export const reissueLoyaltyLink = (cardId) =>
  jsonRequest(`/api/loyalty/cards/${cardId}/reissue-link`, {
    idempotent: true,
    label: "Reissue loyalty link",
    method: "POST",
  });

export const updateLoyaltyCardLanguage = (cardId, body) =>
  jsonRequest(`/api/loyalty/cards/${cardId}/language`, {
    body,
    idempotent: true,
    label: "Update loyalty card language",
    method: "PATCH",
  });

export const updateLoyaltyCardStatus = (cardId, body) =>
  jsonRequest(`/api/loyalty/cards/${cardId}/status`, {
    body,
    idempotent: true,
    label: "Update loyalty card status",
    method: "PATCH",
  });

export const deleteLoyaltyCard = (cardId, updatedAt) =>
  jsonRequest(`/api/loyalty/cards/${cardId}`, {
    idempotent: true,
    label: "Delete loyalty card",
    method: "DELETE",
    updatedAt,
  });

export const awardLoyaltyGift = (cardId, body) =>
  jsonRequest(`/api/loyalty/cards/${cardId}/rewards`, {
    body,
    idempotent: true,
    label: "Award loyalty gift",
    method: "POST",
  });

export const deleteLoyaltyGift = (rewardId, updatedAt) =>
  jsonRequest(`/api/loyalty/rewards/${rewardId}`, {
    idempotent: true,
    label: "Delete loyalty gift",
    method: "DELETE",
    updatedAt,
  });
