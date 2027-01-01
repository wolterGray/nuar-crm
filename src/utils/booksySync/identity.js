import {normalizeClientPhone} from "../clientDuplicates.js";
import {normalizeBooksyText} from "./booksyGmailParser.js";

const emailKey = (value) => {
  const email = String(value ?? "").trim().toLowerCase();
  return /^[^\s@*•]+@[^\s@*•]+\.[^\s@*•]+$/.test(email) ? email : "";
};

export const booksyClientName = (value) => normalizeBooksyText(value);

export function booksyClientIdentity(event, clients = []) {
  const name = booksyClientName(event.client_name);
  const phone = normalizeClientPhone(event.client_phone);
  const email = emailKey(event.client_email);
  const nameMatches = clients.filter(client => name && booksyClientName(client.name) === name);
  const contacts = clients.filter(client =>
    (phone && normalizeClientPhone(client.phone) === phone) ||
    (email && emailKey(client.email) === email));
  if (contacts.length !== 1) return {client: null, ambiguous: contacts.length > 1 || nameMatches.length > 0};
  const client = contacts[0];
  const savedPhone = normalizeClientPhone(client.phone);
  const savedEmail = emailKey(client.email);
  // A single matching contact is not sufficient if another supplied contact
  // or the actual name disagrees. Never silently attach a different guest.
  if (!name || booksyClientName(client.name) !== name ||
      (phone && savedPhone && savedPhone !== phone) ||
      (email && savedEmail && savedEmail !== email)) {
    return {client: null, ambiguous: true};
  }
  return {client, ambiguous: false};
}

export const hasBooksyIdentity = (entry, identity) =>
  Boolean(identity?.client?.id && String(identity.client.id) === String(entry.clientId));
