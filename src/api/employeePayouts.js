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

const request = async (path, {body, headers: requestHeaders = {}, idempotent = false, label, method = "GET"} = {}) => {
  const headers = await authHeaders();
  const idempotencyHeaders = idempotent
    ? {"Idempotency-Key": getMutationKey(`${method}:${path}`, {body, headers: requestHeaders})}
    : {};
  const response = await authenticatedFetch(`${API_URL}${path}`, {
    method,
    headers: {"Content-Type": "application/json", ...headers, ...requestHeaders, ...idempotencyHeaders},
    ...(body === undefined ? {} : {body: JSON.stringify(body)}),
  });

  return handleResponse(response, label ?? path);
};

const buildPeriodQuery = ({endDate, startDate} = {}) => {
  const params = new URLSearchParams();
  if (startDate) params.set("startDate", startDate);
  if (endDate) params.set("endDate", endDate);
  const query = params.toString();
  return query ? `?${query}` : "";
};

export const fetchEmployeeEarningsSummary = (period) =>
  request(`/api/employee-earnings/summary${buildPeriodQuery(period)}`, {
    label: "Employee earnings summary",
  });

export const fetchEmployeeEarningsDetail = (employeeId, period) =>
  request(`/api/employee-earnings/employees/${employeeId}${buildPeriodQuery(period)}`, {
    label: "Employee earnings detail",
  });

export const createEmployeePayout = (payload) =>
  request("/api/employee-payouts", {
    body: payload,
    idempotent: true,
    label: "Create employee payout",
    method: "POST",
  });

export const fetchEmployeePayouts = () =>
  request("/api/employee-payouts", {label: "Employee payouts"});

export const fetchEmployeePayout = (id) =>
  request(`/api/employee-payouts/${id}`, {label: "Employee payout"});

export const cancelEmployeePayout = (id, payload = {}, updatedAt) =>
  request(`/api/employee-payouts/${id}/cancel`, {
    body: payload,
    headers: updatedAt ? {"X-Expected-Updated-At": updatedAt} : {},
    idempotent: true,
    label: "Cancel employee payout",
    method: "POST",
  });

export const deleteEmployeePayout = (id, updatedAt) =>
  request(`/api/employee-payouts/${id}`, {
    headers: updatedAt ? {"X-Expected-Updated-At": updatedAt} : {},
    idempotent: true,
    label: "Delete employee payout",
    method: "DELETE",
  });

export const deleteEmployeePayouts = (payouts) =>
  request("/api/employee-payouts/delete-batch", {
    body: {
      payouts: payouts.map(({id, updatedAt}) => ({id, updatedAt})),
    },
    idempotent: true,
    label: "Delete employee payouts",
    method: "POST",
  });
