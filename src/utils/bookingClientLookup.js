import {normalizeClientPhone} from "./clientDuplicates.js";

export const getLookupClientName = (client) => {
  if (typeof client === "string") return client;
  return client?.name || client?.client || client?.displayName || "";
};

export const normalizeBookingClientQuery = (value) =>
  String(value ?? "").toLowerCase().replace(/\s+/g, " ").trim().replaceAll("ё", "е");

export const isBookingPhoneQuery = (value) => {
  const query = String(value ?? "").trim();
  return /\d/.test(query) && /^[+\d\s().-]+$/.test(query);
};

const digits = (value) => String(value ?? "").replace(/\D/g, "");
const lookupPhoneDigits = (value) => {
  const raw = String(value ?? "").trim();
  return /[•*]/.test(raw) ? "" : digits(raw).replace(/^00/, "");
};

// A phone search finds candidates; it never links by phone automatically. This
// supports pasted international, local, spaced, and partially typed numbers.
export const matchesBookingClientLookup = (client, value) => {
  const query = normalizeBookingClientQuery(value);
  if (!query) return false;
  if (isBookingPhoneQuery(query)) {
    const queryPhone = lookupPhoneDigits(query);
    if (queryPhone.length < 3 || typeof client === "string") return false;
    const phone = lookupPhoneDigits(client?.phone);
    const exactQuery = normalizeClientPhone(value);
    return Boolean(phone && (phone.includes(queryPhone) || (exactQuery && normalizeClientPhone(client.phone) === exactQuery)));
  }
  if (typeof client === "string") return normalizeBookingClientQuery(client).includes(query);
  return normalizeBookingClientQuery([
    client?.name, client?.client, client?.displayName, client?.phone,
    client?.messageName, client?.smsName,
  ].filter(Boolean).join(" ")).includes(query);
};

// Preserve the explicitly supplied phone, including its country prefix if any.
// A partial or masked search query is never persisted as a complete number.
export const getInlineBookingClient = ({query, name, phone}) => {
  const phoneQuery = isBookingPhoneQuery(query);
  const clientName = String((phoneQuery ? name : query) ?? "").trim();
  const clientPhone = String((phoneQuery ? query : phone) ?? "").trim();
  if (!clientName || isBookingPhoneQuery(clientName)) return {error: "Укажите имя нового клиента."};
  if (clientPhone && (!isBookingPhoneQuery(clientPhone) || !normalizeClientPhone(clientPhone))) {
    return {error: "Введите полный номер телефона или оставьте поле пустым."};
  }
  return {name: clientName, phone: clientPhone};
};
