import {getAuthToken, notifyAuthTokenRejected} from "../hooks/useAuth.js";
import {API_URL} from "./config.js";
import {authenticatedFetch} from "./authenticatedFetch.js";
import {getMutationKey} from "./idempotency.js";

const request = async (path, options = {}) => {
  const token = getAuthToken();
  const idempotencyHeaders = options.idempotent
    ? {"Idempotency-Key": getMutationKey(`${options.method}:${path}`, options.mutationPayload ?? {})}
    : {};
  const response = await authenticatedFetch(`${API_URL}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(token ? {Authorization: `Bearer ${token}`} : {}),
      ...idempotencyHeaders,
      ...options.headers,
    },
  });
  if (response.status === 401) notifyAuthTokenRejected();
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload.success === false) {
    const error = new Error(payload.error || "Push request failed");
    error.status = response.status;
    throw error;
  }
  return payload.data;
};

export const fetchPushConfig = () => request("/api/push/config");

export const fetchPushPreferences = () => request("/api/push/preferences");

export const updatePushPreferences = (preferences) =>
  request("/api/push/preferences", {
    idempotent: true,
    method: "PUT",
    mutationPayload: preferences,
    body: JSON.stringify(preferences),
  });

export const fetchPushSubscriptionStatus = (endpoint) =>
  request("/api/push/subscription/status", {
    method: "POST",
    body: JSON.stringify({endpoint}),
  });

export const registerPushSubscription = (subscription, metadata = {}) =>
  request("/api/push/subscriptions", {
    idempotent: true,
    method: "POST",
    mutationPayload: {subscription: subscription.toJSON(), ...metadata},
    body: JSON.stringify({subscription: subscription.toJSON(), ...metadata}),
  });

export const disablePushSubscription = (endpoint) =>
  request("/api/push/subscriptions", {
    idempotent: true,
    method: "DELETE",
    mutationPayload: {endpoint},
    body: JSON.stringify({endpoint}),
  });

export const sendTestPushNotification = () =>
  request("/api/push/test", {method: "POST", body: "{}"});
