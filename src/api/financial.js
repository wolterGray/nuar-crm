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
    ...(method === "GET" ? {cache: "no-store"} : {}),
    headers: {"Content-Type": "application/json", ...headers, ...requestHeaders, ...idempotencyHeaders},
    ...(body === undefined ? {} : {body: JSON.stringify(body)}),
  });

  return handleResponse(response, label ?? path);
};

export const fetchFinancialState = () =>
  request("/api/financial-state", {label: "Financial state"});

export const fetchClientPackages = () =>
  request("/api/client-packages", {label: "Client packages"});

export const fetchCertificates = () =>
  request("/api/certificates", {label: "Certificates"});

export const createPackage = (packageItem) =>
  request("/api/packages", {
    body: packageItem,
    idempotent: true,
    label: "Create package",
    method: "POST",
  });

export const updatePackage = (id, packageItem) =>
  request(`/api/packages/${id}`, {body: packageItem, idempotent: true, label: "Update package", method: "PUT"});

export const deletePackage = (id, updatedAt) =>
  request(`/api/packages/${id}`, {
    headers: updatedAt ? {"X-Expected-Updated-At": updatedAt} : {},
    idempotent: true,
    label: "Delete package",
    method: "DELETE",
  });

export const createClientPackage = (clientPackage) =>
  request("/api/client-packages", {
    body: clientPackage,
    idempotent: true,
    label: "Create client package",
    method: "POST",
  });

export const updateClientPackage = (id, clientPackage) =>
  request(`/api/client-packages/${id}`, {
    body: clientPackage,
    idempotent: true,
    label: "Update client package",
    method: "PUT",
  });

export const deleteClientPackage = (id, updatedAt) =>
  request(`/api/client-packages/${id}`, {
    headers: updatedAt ? {"X-Expected-Updated-At": updatedAt} : {},
    idempotent: true,
    label: "Delete client package",
    method: "DELETE",
  });

export const createCertificate = (certificate) =>
  request("/api/certificates", {
    body: certificate,
    idempotent: true,
    label: "Create certificate",
    method: "POST",
  });

export const sellCertificate = (payload) =>
  request("/api/certificates/sell", {
    body: payload,
    idempotent: true,
    label: "Sell certificate",
    method: "POST",
  });

export const updateCertificate = (id, certificate) =>
  request(`/api/certificates/${id}`, {
    body: certificate,
    idempotent: true,
    label: "Update certificate",
    method: "PUT",
  });

export const deleteCertificate = (id, updatedAt) =>
  request(`/api/certificates/${id}`, {
    headers: updatedAt ? {"X-Expected-Updated-At": updatedAt} : {},
    idempotent: true,
    label: "Delete certificate",
    method: "DELETE",
  });

export const fetchDayCloseRecords = () =>
  request("/api/day-close-records", {label: "Load day close records"});

export const fetchDayClosePreview = (date) =>
  request(`/api/day-close-records/preview?${new URLSearchParams({date})}`, {label: "Load day close preview"});

export const closeDayRecord = (payload) =>
  request("/api/day-close-records/close", {
    body: payload,
    idempotent: true,
    label: "Close day",
    method: "POST",
  });

export const deleteDayCloseRecord = (id, updatedAt) =>
  request(`/api/day-close-records/${id}`, {
    headers: updatedAt ? {"X-Expected-Updated-At": updatedAt} : {},
    idempotent: true,
    label: "Delete day close record",
    method: "DELETE",
  });

export const fetchPayrollSummary = ({employeeId, endDate, startDate}) => {
  const params = new URLSearchParams({
    dateFrom: startDate,
    dateTo: endDate,
  });

  if (employeeId) {
    params.set("employeeId", String(employeeId));
  }

  return request(`/api/payroll/summary?${params.toString()}`, {
    label: "Payroll summary",
  });
};

export const markPayrollPaidRecord = (payload) =>
  request("/api/payroll/mark-paid", {
    body: payload,
    idempotent: true,
    label: "Mark payroll paid",
    method: "POST",
  });

export const fetchPayrollRecords = () =>
  request("/api/payroll-records", {
    label: "Payroll records",
  });

export const deletePayrollRecord = (id, updatedAt) =>
  request(`/api/payroll-records/${id}`, {
    headers: updatedAt ? {"X-Expected-Updated-At": updatedAt} : {},
    idempotent: true,
    label: "Delete payroll record",
    method: "DELETE",
  });
